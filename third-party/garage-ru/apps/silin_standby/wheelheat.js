// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * Steering wheel heating from a favourite button (T329, I158, D70 point 28). Off by default: Settings, "When Standby
 * opens". Put Standby on a favourite button; with the setting on, one press opens Standby and switches the heating.
 * Made for a car that has the heated wheel but no switch for it (a retrofitted wheel), and handy on any car that has one.
 *
 * One request per press, through the head unit's own services:
 *   1. the climate service (ClimateMaster.requestSteeringWheelHeating { clientGroupId 0, steeringWheelHeating level,
 *      saveLUM false }), the way the voice command switches it, only where that service says the wheel heating is
 *      available (statusAvailableSteeringWheelHeating); level = the top of its range for on, the bottom for off;
 *   2. else, or when it is turned down, the wheel's own service (SteeringWheelClimate.requestHeating { requestor,
 *      heating }), which gives no answer.
 * Then the state the car reports is awaited for 3 s: "on", "off", or "asked, the car has not said yet". Nothing is
 * sent again by itself. Nothing at all while the setting is Off, or on a car that reports no wheel heating.
 * Node 8.
 */
const CLIMATE = 'de.bmw.infotainment.climate.climatemaster.ClimateMaster';
const BODY = 'de.bmw.body.steeringwheelcomfort.SteeringWheelClimate';
const OK = ['IS_ACCEPTED', 'NO_CHANGES', 1, 0];
const CONFIRM_MS = 3000;

const isNum = (x) => typeof x === 'number' && isFinite(x);
/** The struct that holds key, however the binding wraps it (plain, in the field's name, in a one-entry list). */
function find(v, key, depth) {
    if (!v || typeof v !== 'object' || (depth || 0) > 4) return null;
    if (key in v) return v;
    const ks = Object.keys(v);
    for (let i = 0; i < ks.length; i++) { const h = find(v[ks[i]], key, (depth || 0) + 1); if (h) return h; }
    return null;
}
/** The method's answer: a name or a number, plain or in a struct. */
function answerOf(r) {
    let v = r;
    if (v && typeof v === 'object') { const k = Object.keys(v); v = 'accepted' in v ? v.accepted : k.length ? v[k[0]] : undefined; }
    return v === undefined || v === null ? null : v;
}

class WheelHeat {
    /** o: { signals (ctx.signals), log, now } */
    constructor(o) {
        this.o = o;
        this.climate = { sub: null, level: null, range: null, available: null };
        this.body = { sub: null, heating: null };
        this.busy = null;
    }
    log(t) { if (this.o.log) this.o.log.info('wheel heating: ' + t); }
    /** Handlers for the two watches (main.js adds them to its own): they keep the state the car reports. */
    handlers() {
        return {
            climate: {
                statusSteeringWheelHeating: (v) => {
                    const s = find(v, 'configuredIntensityLevel') || find(v, 'actualIntensityLevel'); if (!s) return;
                    const lv = isNum(s.configuredIntensityLevel) ? s.configuredIntensityLevel : s.actualIntensityLevel;
                    if (isNum(lv)) this.climate.level = lv;
                    const r = s.availableRange; if (r && isNum(r.minValue) && isNum(r.maxValue) && r.maxValue > r.minValue) this.climate.range = { min: r.minValue, max: r.maxValue };
                },
                statusAvailableSteeringWheelHeating: (v) => {
                    const s = find(v, 'steeringWheelHeatingAvailable'); if (s && typeof s.steeringWheelHeatingAvailable === 'boolean') this.climate.available = s.steeringWheelHeatingAvailable;
                },
            },
            body: { heatingState: (v) => { const s = find(v, 'heating'); if (s && typeof s.heating === 'boolean') this.body.heating = s.heating; } },
        };
    }
    attach(kind, sub) { if (kind === 'climate') this.climate.sub = sub; else this.body.sub = sub; }
    range() { return this.climate.range || { min: 0, max: 1 }; }
    /** On (true), off (false), or null while the car has not said. */
    isOn() {
        if (isNum(this.climate.level)) return this.climate.level > this.range().min;
        return typeof this.body.heating === 'boolean' ? this.body.heating : null;
    }
    /** The car reports wheel heating at all: only then is the setting shown and anything sent. */
    has() { return this.climate.available === true || typeof this.body.heating === 'boolean' || isNum(this.climate.level); }

    /** One press: mode 'toggle' or 'on'. Resolves { ok, on, text }. */
    press(mode) {
        if (this.busy) return this.busy;
        this.busy = this.run(mode).catch((e) => ({ ok: false, text: 'Not switched: ' + (e && e.message || e) }))
            .then((r) => { this.busy = null; this.log(r.text); return r; });
        return this.busy;
    }
    async run(mode) {
        if (!this.has()) return { ok: false, text: 'This car reports no steering wheel heating' };
        const before = this.isOn(), want = mode === 'on' ? true : before === null ? true : !before;
        if (mode === 'on' && before === true) return { ok: true, on: true, text: 'Steering wheel heating is on' };
        const S = this.o.signals;
        let sent = false;
        const c = this.climate.sub;
        if (c && c.proxy && c.available && this.climate.available === true && S.call) {
            const lv = want ? this.range().max : this.range().min;
            let a = null;
            try { a = answerOf(await S.call(c.proxy, 'requestSteeringWheelHeating', { clientGroupId: 0, steeringWheelHeating: lv, saveLUM: false }, 3000)); } catch (e) { a = 'ERROR ' + (e && e.message || e); }
            this.log('climate service, level ' + lv + ': ' + a);
            sent = OK.indexOf(a) >= 0;
        }
        const b = this.body.sub;
        if (!sent && b && b.proxy && b.available && S.call) {
            try { await S.call(b.proxy, 'requestHeating', { requestor: [0, 0, 0, 0, 0], heating: want }, 3000); sent = true; } catch (e) { this.log('wheel service: ' + (e && e.message || e)); }
        }
        if (!sent) return { ok: false, text: 'Not switched: the car did not take the request' };
        const until = this.o.now() + CONFIRM_MS;
        while (this.o.now() < until) {
            if (this.isOn() === want) return { ok: true, on: want, text: 'Steering wheel heating ' + (want ? 'on' : 'off') };
            await new Promise((r) => setTimeout(r, 300));
        }
        return { ok: true, on: null, text: 'Steering wheel heating ' + (want ? 'on' : 'off') + ' asked, the car has not said yet' };
    }
}

module.exports = { WheelHeat, CLIMATE, BODY, find, answerOf };
