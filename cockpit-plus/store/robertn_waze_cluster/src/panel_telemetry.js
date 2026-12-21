// SPDX-License-Identifier: GPL-3.0-only
'use strict';
const { allow, scaling } = require('./panel_inputs.js');
const { SignalHub } = require('./panel_signals.js');
const { VehicleProfile } = require('./panel_vehicle_profile.js');
const { EfficiencyTracker } = require('./panel_efficiency.js');
const { metres, mono } = require('./redline_nav.js');

// Use the existing serial native queue only for setup. Waits and optional
// vehicle attributes must never hold up the HUD's next maneuver query.
class PanelReaders {
    constructor(route, callsOnly) { this.route = route; this.callsOnly = callsOnly; this.subs = new Set(); }
    watch(iface, inst, handlers, log, options) {
        if (this.callsOnly && !handlers.aggregatedCallState) return null;
        const rule = allow[iface], route = this.route, b = route.builders;
        if (!rule || rule.inst !== inst || !b || !b.buildTypedProxy) return null;
        const names = Object.keys(handlers).filter(n => rule.attrs[n]);
        if (!names.length) return null;
        let retry, attempt, stopped = false;
        const valid = a => a && a === attempt && !stopped;
        const safe = fn => Promise.resolve().then(fn).catch(() => {});
        const timed = fn => route._within(Promise.resolve().then(fn));
        const get = (a, n) => timed(() => {
            if (!valid(a) || !a.p || !rule.attrs[n] || !rule.attrs[n].includes('r')) throw Error('unavailable');
            return a.p[n].getValue();
        });
        function release() {
            const a = attempt;
            attempt = null;
            if (!a) return;
            a.timers.forEach(clearInterval);
            const pending = a.unsub.map(fn => timed(fn).catch(() => {}));
            Promise.all(pending).then(() => { if (a.p) safe(() => a.p.shutdown()); });
        }
        const shutdown = () => {
            stopped = true;
            clearTimeout(retry);
            this.subs.delete(sub);
            release();
        };
        const sub = { shutdown, proxy: { getValue: n => get(attempt, n) } };
        this.subs.add(sub);
        function lost(a) {
            if (!valid(a)) return;
            release();
            retry = setTimeout(connect, names.includes('statusCarSpeed2') ? 1100 : 30000);
        }
        async function listen(a, n) {
            const field = a.p[n], speed = n === 'statusCarSpeed2';
            if (!field) { if (speed) lost(a); return; }
            let rev = 0, busy = false, missed = 0, subscribed = false;
            const update = value => {
                if (!valid(a)) return;
                rev++; missed = 0;
                try { handlers[n](value); } catch (_) { /* malformed optional field */ }
            };
            const poll = () => {
                if (busy || !valid(a)) return;
                busy = true;
                const since = rev;
                get(a, n).then(v => {
                    busy = false;
                    if (rev === since) update(v);
                }, () => {
                    busy = false;
                    if (rev === since && ++missed >= 3 && (speed || !subscribed)) lost(a);
                });
            };
            if (rule.attrs[n].includes('s') && typeof field.subscribe === 'function') {
                try {
                    const id = await timed(() => Promise.resolve(field.subscribe(update)).then(id => {
                        if (!valid(a)) { if (id != null) safe(() => field.unsubscribe(id)); return null; }
                        return id;
                    }));
                    if (!valid(a)) return;
                    subscribed = true;
                    if (id != null) a.unsub.push(() => field.unsubscribe(id));
                } catch (_) { /* try attribute reads below */ }
            }
            if (!valid(a)) return;
            if (rule.attrs[n].includes('r') && field.getValue) {
                if (!rev) poll();
                const ms = speed ? (subscribed ? 750 : 150) : (options && options.pollMs) || (!subscribed ? 4000 : 0);
                if (ms) a.timers.push(setInterval(poll, ms));
            } else if (speed && !subscribed) lost(a);
        }
        async function connect() {
            if (stopped) return;
            const a = attempt = { timers: [], unsub: [] };
            try {
                await route._native(async () => {
                    if (!valid(a)) return;
                    const p = await b.buildTypedProxy(iface, inst);
                    if (valid(a)) a.p = p;
                    else if (p) safe(() => p.shutdown());
                });
                if (!valid(a)) return;
                await route._native(() => valid(a) && a.p.init());
                if (!valid(a)) return;
                await timed(() => a.p.waitUntilAvailable(route.readMs));
                for (const n of names) { if (valid(a)) await listen(a, n); }
            } catch (_) { lost(a); }
        }
        // Speed first. Stagger the other bindings so 20 unavailable optional
        // services cannot queue in front of guidance or each other at boot.
        retry = setTimeout(connect, names.includes('statusCarSpeed2') ? 0 : 70 * this.subs.size);
        return sub;
    }
    close() { this.subs.forEach(s => s.shutdown()); }
}

class PanelTelemetry {
    constructor(route, navigation, values, log, refresh) {
        this.now = mono;
        this.route = route;
        this.navigation = navigation;
        this.at = -Infinity;
        this.speed = null;
        this.instruments = values.instruments && values.mapHostMode !== 'native';
        this.readers = new PanelReaders(route, !this.instruments);
        this.profile = new VehicleProfile();
        this.eff = new EfficiencyTracker();
        this.values = values;
        this.hub = new SignalHub({
            log, spec: { config: { scaling } }, signals: this.readers,
            settings: { values, get: k => values[k] },
            speed: value => {
                const prev = this.fresh() && this.speed;
                this.speed = value;
                this.at = this.now();
                if (value !== prev) refresh(value);
            }
        });
        this.hub.onCallStateChange = () => refresh(null);
    }
    start() { this.hub.start(!this.instruments); }
    fresh() {
        const age = this.now() - this.at;
        return Number.isFinite(this.speed) && this.speed >= 0 && this.speed <= 400 && age >= 0 && age < 2300;
    }
    model(now) {
        const t = this.hub.snapshot(now), units = this.hub.resolvedUnits();
        t.speedKmh = this.fresh() ? this.speed : null;
        const profile = this.profile.evaluate(t, this.values, units, now);
        const efficiency = this.eff.update(Object.assign({}, t, {engineOn:profile.engineOn}), now);
        const eta = this.route.snapshot();
        const show = this.navigation && this.navigation.guidance();
        t.navRouteActive = !!(eta || show);
        t.hudNav = { routeActive: t.navRouteActive, show, turnDistMeters: metres(show),
            eta: eta && { text: eta.arrival, duration: eta.duration, distance: eta.distance } };
        return { telemetry: t, units, profile, efficiency };
    }
    stop() { this.readers.close(); this.hub.stop(); }
}
module.exports = { PanelReaders, PanelTelemetry };
