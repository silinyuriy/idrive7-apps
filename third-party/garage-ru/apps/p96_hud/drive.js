// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * May the HUD picture be on the glass in this vehicle state? (F193) The renderer counts a drop of the car's display soon
 * after a picture was put on the HUD as a strike, and two strikes turn the HUD off for good. Such drops come at switch-off,
 * 1.5 to 2 s after a picture went up, so the picture follows the car's own vehicle state (VehicleCondition):
 *
 *   - taken down at once when drive readiness ends (12) or the car is at 5 or lower (someone in it, ignition off, parked);
 *   - none put up while the car gets ready (8), ends (12) or says a state not known (15, a name not known);
 *   - put up only after it was wanted WANT_MS without a break, and BACK_MS after the state took it down.
 *
 * A car that never says its state is not held back (beyond WANT_MS). A picture already up stays while the car gets ready.
 *
 *   const g = new DriveGate();
 *   g.feed(v)              a VehicleCondition or vehicleConditionNoCrc value
 *   g.step(want, now)      true when the picture may be on the glass now (now: ms, a clock that is never set)
 *   g.holds()              why it is held, or '' ('switching off' | 'starting')
 */
const STATES = { PARKEN_BN_NIO: 1, PARKEN_BN_IO: 2, STANDFUNKTIONEN_KUNDE_NICHT_IM_FZG: 3, WOHNEN: 5, PRUEFEN_ANALYSE_DIAGNOSE: 7,
    FAHRBEREITSCHAFT_HERSTELLEN: 8, FAHREN: 10, FAHRBEREITSCHAFT_BEENDEN: 12 };
const UNKNOWN = 15;
const WANT_MS = 1200, BACK_MS = 8000;
const clock = () => { const h = process.hrtime(); return h[0] * 1e3 + h[1] / 1e6; };

/** The state in a field's value: 1 to 12, UNKNOWN for "no value" or a name not known, null when the value says nothing. */
function stateOf(v) {
    const raw = v && typeof v === 'object' ? v.statusConditionVehicle : v;
    if (raw === undefined || raw === null || raw === '') return null;
    const n = typeof raw === 'number' ? raw : STATES[raw];
    return typeof n === 'number' && n >= 1 && n <= 12 ? n : UNKNOWN;
}

class DriveGate {
    constructor() { this.state = null; this.up = false; this.wantSince = null; this.downAt = null; this.why = ''; }
    feed(v) { const n = stateOf(v); if (n !== null) this.state = n; }
    /** The state takes the picture down now. */
    down() { const s = this.state; return s !== null && (s <= 5 || s === 12); }
    /** A new picture may go up in this state: a car that never said its state counts as ready. */
    fresh() { const s = this.state; return s === null || s === 7 || s === 10; }
    holds() { return this.why; }
    step(want, now) {
        if (now === undefined) now = clock();
        this.why = '';
        if (this.down()) {
            if (this.up) this.downAt = now;
            this.up = false; this.wantSince = null;
            if (want) this.why = 'switching off';
            return false;
        }
        if (!want) { this.up = false; this.wantSince = null; return false; }
        if (this.up) return true;
        if (!this.fresh()) { this.wantSince = null; this.why = this.state === 8 ? 'starting' : 'switching off'; return false; }
        if (this.wantSince === null) this.wantSince = now;
        if (now - this.wantSince < WANT_MS) return false;
        if (this.downAt !== null && now - this.downAt < BACK_MS && now >= this.downAt) { this.why = 'starting'; return false; }
        this.up = true; this.downAt = null;
        return true;
    }
}

module.exports = { DriveGate, stateOf, WANT_MS, BACK_MS, UNKNOWN };
