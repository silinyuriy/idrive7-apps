// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * sleep.js - lets a parked car sleep: once it is locked and left, no app asks or tells its control units anything.
 *
 * The car says what it is doing in VehicleCondition.statusConditionVehicle, as a name or a number:
 *   1 to 3   parked, nobody in it       5  someone in it, ignition off      7  ignition on
 *   8        getting ready to drive     10 ready to drive                   12 drive ended
 * It comes in two fields, VehicleCondition and vehicleConditionNoCrc, and a car may send only one of them, so both
 * are watched; the newest known state counts.
 *
 *   const g = Sleep.of(ctx.signals, log);     // one for the app, however many diagnostic links it opens
 *   g.held()       true when the car has said "parked" for GRACE_MS without a break: nothing may be sent
 *   g.parked()     true as soon as it says so
 *   g.ignition()   true from 7 up, false below, null when the car has not said
 *   g.onWake(fn)   called when the car is no longer parked after it was held
 *
 * The grace is for handing things back (lights, the flap) after the car is left. A car that never says anything is
 * never held: the app then works as it did without this. kit/runtime/diag.js asks held() before every request.
 * An app with a diagnostic link lists both fields in its app.json (tests/signals.test.js checks it).
 */
const IFACE = 'de.bmw.infrastructure.VehicleCondition';
const FIELDS = ['VehicleCondition', 'vehicleConditionNoCrc'];
const GRACE_MS = 60000;
const STATES = { PARKEN_BN_NIO: 1, PARKEN_BN_IO: 2, STANDFUNKTIONEN_KUNDE_NICHT_IM_FZG: 3, WOHNEN: 5, PRUEFEN_ANALYSE_DIAGNOSE: 7,
    FAHRBEREITSCHAFT_HERSTELLEN: 8, FAHREN: 10, FAHRBEREITSCHAFT_BEENDEN: 12 };

/** The state 1 to 12 in a field's value, or null ("no value", a name not known). */
function stateOf(v) {
    const raw = v && typeof v === 'object' ? v.statusConditionVehicle : undefined;
    const n = typeof raw === 'number' ? raw : STATES[raw];
    return n >= 1 && n <= 12 ? n : null;
}

class Guard {
    constructor(log, now) {
        this.log = log; this.now = now || Date.now;
        this.state = null; this.since = 0;      // since: when the car began to say parked
        this.kept = 0;                          // requests not sent while held
        this.told = false; this.waiting = [];
    }
    feed(v) {
        const n = stateOf(v);
        if (n === null) return;
        const was = this.parked(), held = this.held();
        this.state = n;
        if (this.parked()) { if (!was) this.since = this.now(); return; }
        this.since = 0;
        if (!held) return;
        if (this.log) this.log.info('the car is in use again (' + n + '): ' + this.kept + ' requests were not sent while it was parked');
        this.kept = 0; this.told = false;
        this.waiting.forEach((fn) => { try { fn(); } catch (e) { if (this.log) this.log.warn('after parking: ' + e); } });
    }
    parked() { return this.state !== null && this.state <= 3; }
    held() { return this.parked() && this.now() - this.since >= GRACE_MS; }
    ignition() { return this.state === null ? null : this.state >= 7; }
    onWake(fn) { this.waiting.push(fn); }
    /** A request that was not sent. */
    skip() {
        this.kept++;
        if (!this.told) { this.told = true; if (this.log) this.log.info('the car is parked and left: nothing is sent to it'); }
    }
}

const GUARDS = new WeakMap();      // the app's signals -> its Guard
function of(signals, log) {
    let g = GUARDS.get(signals);
    if (g) return g;
    g = new Guard(log);
    GUARDS.set(signals, g);
    if (signals && typeof signals.watch === 'function') {
        const h = {};
        FIELDS.forEach((f) => { h[f] = (v) => g.feed(v); });
        Promise.resolve().then(() => signals.watch(IFACE, '1', h, log)).catch(() => { /* not on this car: never held */ });
    }
    return g;
}

module.exports = { of, Guard, stateOf, IFACE, FIELDS, GRACE_MS };
