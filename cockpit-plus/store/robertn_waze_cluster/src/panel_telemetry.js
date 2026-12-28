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
        // With optional instruments off, still observe speed for navigation
        // freshness. Do not start unrelated Vehicle2 fields on that proxy.
        if (this.callsOnly && !handlers.aggregatedCallState && !handlers.statusCarSpeed2) return null;
        const rule = allow[iface], route = this.route, b = route.builders;
        if (!rule || rule.inst !== inst || !b || !b.buildTypedProxy) return null;
        const names = Object.keys(handlers).filter(n => rule.attrs[n] &&
            (!this.callsOnly || n === 'aggregatedCallState' || n === 'statusCarSpeed2'));
        if (!names.length) return null;
        const priority = options && options.priority;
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
            a.retries.forEach(clearTimeout);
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
            if (options && options.onLost) options.onLost();
            retry = setTimeout(connect, priority || names.includes('statusCarSpeed2') ? 1100 : 30000);
        }
        async function listen(a, n, backoff = 1100) {
            const field = a.p[n], speed = n === 'statusCarSpeed2';
            if (!field) { if (speed || (priority && names.length === 1)) lost(a); return; }
            let rev = 0, busy = false, missed = 0, subscribed = false, expired = false;
            const update = value => {
                if (expired || !valid(a)) return;
                rev++; missed = 0;
                try {
                    if (handlers[n](value) !== false && priority) a.lastGood = mono();
                } catch (_) { /* malformed optional field */ }
            };
            const poll = () => {
                if (busy || !valid(a)) return;
                busy = true;
                const since = rev;
                const current = options && options.generation;
                const generation = current && current();
                get(a, n).then(v => {
                    busy = false;
                    if (rev === since && (!current || generation === current())) update(v);
                }, () => {
                    busy = false;
                    if (rev === since && ++missed >= 3 && (speed || !subscribed || priority) &&
                        !(priority && names.length > 1 && a.lastGood && mono() - a.lastGood < 5500)) lost(a);
                });
            };
            if (rule.attrs[n].includes('s') && typeof field.subscribe === 'function') {
                try {
                    const id = await timed(() => Promise.resolve(field.subscribe(update)).then(id => {
                        if (expired || !valid(a)) { if (id != null) safe(() => field.unsubscribe(id)); return null; }
                        return id;
                    }));
                    if (!valid(a)) return;
                    subscribed = true;
                    if (id != null) a.unsub.push(() => field.unsubscribe(id));
                } catch (_) { expired = rule.attrs[n] === 's'; }
            }
            if (!valid(a)) return;
            if (rule.attrs[n].includes('r') && field.getValue) {
                if (!rev) poll();
                const ms = priority ? (subscribed ? 2000 : 350) : speed ? (subscribed ? 750 : 150) : (options && options.pollMs) || (!subscribed ? 4000 : 0);
                if (ms) a.timers.push(setInterval(poll, ms));
            } else if (priority && !subscribed && typeof field.subscribe === 'function') {
                // Door and ignition events on G30 have no getter. Retry just
                // the failed notifier, keeping the other power feed live.
                const timer = setTimeout(() => {
                    a.retries.delete(timer);
                    if (valid(a)) listen(a, n, Math.min(30000, backoff * 2)).catch(() => lost(a));
                }, backoff);
                a.retries.add(timer);
            } else if (!subscribed && (speed || (priority && names.length === 1))) lost(a);
        }
        async function connect() {
            if (stopped) return;
            const a = attempt = { timers: [], retries: new Set(), unsub: [] };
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
                if (priority && !names.some(n => a.p[n] && (rule.attrs[n].includes('r') ||
                    typeof a.p[n].subscribe === 'function'))) return lost(a);
                for (const n of names) { if (valid(a)) await listen(a, n); }
            } catch (_) { lost(a); }
        }
        // Speed first. Stagger the other bindings so 20 unavailable optional
        // services cannot queue in front of guidance or each other at boot.
        retry = setTimeout(connect, priority || names.includes('statusCarSpeed2') ? 0 : 70 * this.subs.size);
        return sub;
    }
    close() { this.subs.forEach(s => s.shutdown()); }
}

// Only the cluster yields. Never reset CarPlay, the HUD or the route
// tracker to remove a map from BMW's Check Control / welcome scene.
const VIEWS = ['AUS', 'TAFELANSICHT', 'KARTENANSICHT', 'FAHRZEUGUMGEBUNG'];
const CONDITIONS = { PARKEN_BN_NIO:1, PARKEN_BN_IO:2, STANDFUNKTIONEN_KUNDE_NICHT_IM_FZG:3,
    WOHNEN:5, PRUEFEN_ANALYSE_DIAGNOSE:7, FAHRBEREITSCHAFT_HERSTELLEN:8,
    FAHREN:10, FAHRBEREITSCHAFT_BEENDEN:12 };
const BOOT = ['statusContactBootLid', 'statusContactBootLid2', 'statusContactRearScreenLocal'];
const SWITCHES = ['DRD','PSD','DRDR','PSDR'].map(k => 'statusDoorSwitch' + k).concat(BOOT);
// FES is read every 2 s even if subscribed. Never infer Comfort from a
// missing response, the instrument theme, or a previous ignition cycle.
const MODE_FRESH_MS = 5500;
function contactOpen(raw) {
    if (raw === true || raw === 1 || raw === '1') return true;
    if (raw === false || raw === 0 || raw === '0') return false;
    if (typeof raw !== 'string') return null;
    const value = raw.trim().toUpperCase();
    if (/(?:^|_)(NOT|NICHT)_/.test(value)) return null;
    if (/(?:^|_)(OFFEN|GEOEFFNET|OPEN|OPENED|AUF)$/.test(value)) return true;
    if (/(?:^|_)(GESCHLOSSEN|CLOSED|ZU)$/.test(value)) return false;
    return null;
}

class PanelPriority {
    constructor(route, refresh, now) {
        this.now = now || mono;
        this.readers = new PanelReaders(route, false);
        this.refresh = refresh;
        this.contacts = new Set();
        this.modeAt = -Infinity;
        this.cycle = 0;
        this.until = 0;
        this.primaryAt = -Infinity;
    }
    start() {
        const route = this.readers.route;
        if (!route.builders || !route.builders.buildTypedProxy) return;
        // A short quiet period covers an already running application at wake.
        this.until = this.now() + 2100;
        const read = (iface, fields, opts) => this.readers.watch('de.bmw.' + iface, '1', fields, null,
            Object.assign({priority:true}, opts));
        read('infotainment.drivingexcitement.FES', {
            statusFESVehicleDynamicSwitchHMI: v => this.mode(v)
        }, {onLost: () => this.mode(null), generation: () => this.cycle});
        read('infotainment.KombiIF', { statusConfigurationKombi5: v => this.view(v) });
        read('body.DoorsWindowsRoofMirrors', { CentralLockingSystemAndPanelStatus: v => this.door(v) });
        read('infrastructure.VehicleCondition', {
            VehicleCondition: v => this.condition(v, true), vehicleConditionNoCrc: v => this.condition(v, false)
        });
    }
    hold(ms) { this.until = Math.max(this.until, this.now() + ms); }
    view(v) {
        if (!v) return;
        const raw = v.statusNavigationDisplayType;
        const n = typeof raw === 'string' && !/^[0-3]$/.test(raw)
            ? VIEWS.findIndex(k => raw === 'ANZEIGE_RADIOBUTTON_' + k + '_AKTIV')
            : (typeof raw === 'number' || typeof raw === 'string' ? Number(raw) : -1);
        // 14 is “no change” and 15 is “not filled”.
        if (!Number.isInteger(n) || n < 0 || n >= VIEWS.length || n === this.selection) return;
        this.selection = n;
        this.refresh();
    }
    mode(v) {
        const raw = v && typeof v === 'object' ? v.actualValueModeDrivingExperience : v;
        const value = typeof raw === 'string' ? raw.trim().toUpperCase() : raw;
        const before = this.modeReason();
        // BMW wire enum 4 only. Plus (5), Individual (6) and Adaptive (10)
        // are independent modes even on a cluster with identical dials.
        this.comfort = value === 4 || value === '4' || value === 'COMFORT';
        const code = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value;
        const valid = typeof code === 'string' ? !!code && code !== 'SIGNAL_UNBEFUELLT'
            : Number.isInteger(code) && code > 0 && code < 61;
        this.modeAt = valid ? this.now() : -Infinity;
        if (before !== this.modeReason()) this.refresh();
    }
    modeReason() {
        const age = this.now() - this.modeAt;
        if (age < 0 || age >= MODE_FRESH_MS) return 'modeUnknown';
        return this.comfort ? '' : 'driveMode';
    }
    contactReason() {
        if (BOOT.some(k => this.contacts.has(k))) return 'trunk';
        return this.contacts.size ? 'door' : '';
    }
    door(v) {
        if (!v) return;
        // The notifier can send a partial update. Neither a lock command,
        // another closed contact nor an unfilled signal clears an open lid.
        const before = this.contactReason();
        SWITCHES.forEach(k => {
            const open = contactOpen(v[k]);
            if (open === true) this.contacts.add(k);
            if (open === false) this.contacts.delete(k);
        });
        const after = this.contactReason();
        if (before === after) return;
        if (!after) this.hold(1250);
        this.refresh();
    }
    condition(v, primary) {
        if (!v) return false;
        const raw = v.statusConditionVehicle;
        if (typeof raw !== 'number' && typeof raw !== 'string') return false;
        const n = typeof raw === 'number' || /^\d+$/.test(raw) ? Number(raw) : CONDITIONS[raw];
        if (![1,2,3,5,7,8,10,12].includes(n)) {
            if (primary && (raw === 15 || raw === 'SIGNAL_UNBEFUELLT')) this.primaryAt = -Infinity;
            return false;
        }
        if (primary) this.primaryAt = this.now();
        // Do not delay a safety transition reported first on the second
        // feed. Only a fresh primary reply can override it until timeout.
        else if ((n === 7 || n === 10) && this.now() - this.primaryAt < 2500) return;
        if (n === this.power) return;
        const old = this.power;
        this.power = n;
        const active = n === 7 || n === 10;
        if (!active || (old !== undefined && old !== 10 && old !== 7)) {
            // Discard even a successful FES getter started before wake.
            this.cycle++;
            this.modeAt = -Infinity;
            if (active) this.hold(2100);
        }
        this.refresh();
    }
    reason() {
        const contact = this.contactReason();
        if (contact) return contact;
        if (this.selection !== undefined && this.selection !== 2) return 'bmwView';
        if ([1,2,3,5,8,12].includes(this.power)) return 'vehicle';
        return this.now() < this.until ? 'starting' : this.modeReason();
    }
    close() { this.readers.close(); }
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
                if (typeof route.observeSpeed === 'function') route.observeSpeed(value);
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
    stop() {
        this.readers.close();
        this.hub.stop();
        if (typeof this.route.observeSpeed === 'function') this.route.observeSpeed(null);
    }
}
module.exports = { PanelReaders, PanelPriority, PanelTelemetry };
