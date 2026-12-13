// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * slots.js - BMW colours only: the car's own colour menu, numbered places 1 to 12 (FARBAUSWAHL_1..12 on the bus; which
 * colour a number is depends on the car and its coding). Lights writes no colour of its own then and only moves the car
 * to another place of its menu, so the car's own light does the rest (the white entry light, the reading light, sleep).
 *
 * ComfortFunctionIuK.statusAmbientLightInteriorColour says which place is on; ambientLightInteriorColour sets one. A set
 * names only the place and leaves every other field "not filled", so the brightness and the light's other modes stay
 * as they are (the same struct as idrive7-apps' Ambient config, which uses it on the car).
 *
 * The backup comes first: the place the car was on before the first write is kept (o.keep), and back() puts it on
 * again. No write before the car has said its place, so there is always one to go back to. One write at a time, at
 * most one each MIN_GAP_MS, and only a place the car does not show already. o.may() -> null, or why not now.
 *
 *   const s = new Slots({ set: (struct) => Promise, may, keep: (n | null) => {}, before, log });
 *   s.heard(status)     the car's statusAmbientLightInteriorColour
 *   s.slot -> 1..12 | null      s.before -> the backup | null      s.error -> the last write's refusal | null
 *   s.pick(n) -> null, or why it is not sent       s.back() -> the same
 */
const SLOTS = 12;
const MIN_GAP_MS = 1500;
const UNFILLED = 'SIGNAL_UNBEFUELLT';

/** FARBAUSWAHL_n, n, or the status struct holding it -> n (1..SLOTS), or null. */
function slotOf(raw) {
    if (raw && typeof raw === 'object') raw = raw.statusMenuAmbientePanoramicRoofInteriorLighting;
    if (raw === undefined || raw === null || raw === '') return null;
    const m = /^FARBAUSWAHL_(\d+)$/.exec(String(raw));
    const n = m ? Number(m[1]) : /^\d+$/.test(String(raw)) ? Number(raw) : NaN;
    return n >= 1 && n <= SLOTS && Math.floor(n) === n ? n : null;
}

/** The ambientLightInteriorColour struct that sets place n and nothing else. */
function request(n) {
    return {
        controlMenuAmbientePanoramicRoofInteriorLighting: 'FARBAUSWAHL_' + n,
        controlModeAmbientePanoramicRoofInteriorLighting: UNFILLED,
        controlDynamicInteriorLighting: UNFILLED,
        controlDynamicAmbienteInteriorLighting: UNFILLED,
        controlHueInteriorLighting: 4095,
        controlHueValueLayer1IndividualGroup: 255,
        controlHueValueLayer2IndividualGroup: 255,
        controlHueValueLayer3IndividualGroup: 255,
        controlBrightnessValueBrightnessOffsetAmbientePanoramicRoofInteriorLighting: 255,
    };
}

class Slots {
    constructor(o) {
        this._set = o.set;
        this._may = o.may || (() => null);
        this._keep = o.keep || (() => {});
        this.log = o.log || { info() {}, warn() {} };
        this.now = o.now || Date.now;
        this.before = slotOf(o.before);
        this.slot = null;
        this.error = null;
        this.busy = false;
        this._want = null;
        this._back = false;            // the write under way is Back to
        this._last = -Infinity;
        this._timer = null;
    }

    heard(v) {
        const n = slotOf(v);
        if (n === null || n === this.slot) return;
        this.slot = n;
        // the car shows the backup again (back(), or the driver in BMW's own menu): nothing left to go back to
        if (n === this.before && this._want === null && !this.busy && this._back) this._forget();
    }

    /** Place n of the car's menu: null when it is on its way, else why not. */
    pick(n) {
        if (!(n >= 1 && n <= SLOTS && Math.floor(n) === n)) return 'no such colour';
        const no = this._may();
        if (no) return no;
        if (this.slot === null) return 'the car has not said its colour yet';
        if (this.before === null) {
            this.before = this.slot;
            this._keep(this.before);
            this.log.info('lights: BMW colours, the car\'s own colour ' + this.before + ' kept to go back to');
        }
        this._back = false;
        this._want = n;
        this._next();
        return null;
    }

    /** The place the car had before the first write, again. */
    back() {
        if (this.before === null) return 'nothing to go back to';
        const no = this._may();
        if (no) return no;
        this._back = true;
        if (this.slot === this.before) { this._forget(); return null; }
        this._want = this.before;
        this._next();
        return null;
    }

    _forget() {
        this.log.info('lights: BMW colours, back on the car\'s own colour ' + this.before);
        this.before = null;
        this._back = false;
        this._keep(null);
    }

    _next() {
        if (this.busy || this._want === null) return;
        const wait = this._last + MIN_GAP_MS - this.now();
        if (wait > 0) {
            if (!this._timer) this._timer = setTimeout(() => { this._timer = null; this._next(); }, wait);
            return;
        }
        const n = this._want;
        this._want = null;
        if (n === this.slot) { if (this._back && n === this.before) this._forget(); return; }
        this.busy = true;
        this._last = this.now();
        this.log.info('lights: BMW colours, setting the car\'s colour ' + n);
        Promise.resolve().then(() => this._set(request(n)))
            .then(() => { this.error = null; if (this._back && n === this.before) this._forget(); },
                (e) => { this.error = String((e && e.message) || e).slice(0, 80); this.log.warn('lights: BMW colours, colour ' + n + ' not taken: ' + this.error); })
            .then(() => { this.busy = false; this._next(); });
    }

    stop() { clearTimeout(this._timer); this._timer = null; this._want = null; }
}

module.exports = { Slots, slotOf, request, SLOTS, MIN_GAP_MS };
