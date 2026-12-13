// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
// The M Drive signal and its values are the ones Redline of idrive7-apps reads (Copyright (c) 2026 cauliflowermossgrape,
// MIT License); see NOTICE.
'use strict';
/*
 * drivemode.js - Paget96 Garage: the driving mode, for every app that goes by it. An M car has two: the usual driving
 * mode (FES statusFESVehicleDynamicSwitchHMI), which can stay at Comfort, and M Drive's own engine setting (MDrive
 * controlDisplayMSystems, controlDisplayEngineMode). The one that changed last counts.
 *
 * What each sends first is no change, only where it stands. Until one changes, M Drive counts only when it says Sport
 * or Sport plus: a car that sends a Comfort there without having M Drive keeps its usual driving mode.
 *
 *   const d = new DriveMode();
 *   d.fromCar(raw, known)   the usual mode, a name or a number; known: the app knows it (switching off and on sends
 *                           others in between, which are no change)
 *   d.fromM(value)          the whole controlDisplayMSystems value -> true when it names a setting
 *   modeClass(raw)          'sport', 'comfort', 'eco' or null
 *   d.now()                 the mode to go by, always as the usual signal writes it (M Drive's as 4, 1 or 2), or null
 */
// M Drive's engine setting -> the usual signal's number: Comfort 4, Sport 1, Sport plus 2
const ENGINE = { 1: 4, KOMFORT: 4, 2: 1, SPORT: 1, 3: 2, SPORT_PLUS: 2 };
const COMFORT = 4;

function engineOf(value) {
    let x = value && typeof value === 'object' ? value.controlDisplayEngineMode : undefined;
    if (x && typeof x === 'object') x = x.name === undefined ? x.value : x.name;
    return (typeof x === 'number' || typeof x === 'string') && Object.prototype.hasOwnProperty.call(ENGINE, x) ? ENGINE[x] : null;
}

class DriveMode {
    constructor() {
        this.raw = null;                    // what the usual signal sent last, known or not
        this.car = { v: null, n: 0 };       // the last known one, and when it changed (a count, 0: not since the start)
        this.m = { v: null, n: 0 };
        this.n = 0;
    }
    _set(s, v) {
        if (s.v !== null && String(s.v) !== String(v)) s.n = ++this.n;
        s.v = v;
    }
    fromCar(raw, known) {
        if (raw === undefined || raw === null || raw === '') return;
        this.raw = raw;
        if (known) this._set(this.car, raw);
    }
    fromM(value) {
        const e = engineOf(value);
        if (e === null) return false;
        this._set(this.m, e);
        return true;
    }
    now() {
        const m = this.m, c = this.car;
        if (m.v !== null && (this.raw === null || m.n > c.n || (m.n === c.n && m.v !== COMFORT))) return m.v;
        return this.raw;
    }
}

// statusFESVehicleDynamicSwitchHMI.actualValueModeDrivingExperience: the plug-in hybrids' own numbers
const PHEV = { 15: 'sport', 16: 'sport', 23: 'sport', 28: 'sport', 17: 'comfort', 19: 'comfort', 18: 'eco', 20: 'eco', 21: 'eco' };
/** The driving mode (name or number) as one of three: 'sport', 'comfort', 'eco', or null (starting up, unknown). */
function modeClass(raw) {
    if (raw === undefined || raw === null) return null;
    const n = Number(raw);
    if (!isNaN(n) && String(raw).trim() !== '') {
        if (n >= 1 && n <= 3) return 'sport';
        if (n >= 4 && n <= 6) return 'comfort';
        if (n >= 7 && n <= 9) return 'eco';
        if (n === 10) return 'comfort';             // Adaptive
        return PHEV[n] || null;
    }
    const s = String(raw).toUpperCase();
    if (/SPORT|BOOST/.test(s)) return 'sport';
    if (/ECO|ELECTRIC|ELEKTR/.test(s)) return 'eco';
    if (/COMFORT|ADAPTIVE|TRAFFIC|HYBRID/.test(s)) return 'comfort';
    return null;
}

module.exports = { DriveMode, engineOf, modeClass };
