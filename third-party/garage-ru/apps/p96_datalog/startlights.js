// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * Start lights for a standing start: five red lights come on one after another, stay on for a time nobody knows, then
 * all turn green. Measured from the green: when the driver pressed the accelerator (you) and when the car moved.
 *
 *   const s = new StartLights({ rand });
 *   s.arm(t)                  the car stands READY: the lights start
 *   s.tick(t, ready, pedal)   every 50 ms; ready: the run timer is armed; pedal in % or undefined
 *   s.drawn(t)                the first frame that shows the green (the time counts from what the driver could see)
 *   s.launch(t)               the car moved at t -> the response in seconds, null when the lights were not used
 *   s.phase                   off, count, hold, go, done, early, missed     s.lit: red lights on, 0 to 5
 *   s.result                  { total, you, car, early } in seconds (you and car null when the pedal tells nothing)
 *
 * Node 8. Only times, no car and no screen in here.
 */
const N = 5, FIRST_MS = 700, STEP_MS = 800, HOLD_MIN = 900, HOLD_MAX = 2800, WAIT_MS = 8000;
const PRESSED = 12;          // % accelerator that counts as pressed
const DRAW_LATE_MS = 400;    // a green drawn later than this was not on the screen: the planned time counts

class StartLights {
    constructor(o) { this.rand = (o && o.rand) || Math.random; this.cancel(); this.result = null; }
    cancel() { this.phase = 'off'; this.lit = 0; this.greenAt = null; this.pedalAt = null; this.preload = false; this.seen = false; }
    get busy() { return this.phase === 'count' || this.phase === 'hold' || this.phase === 'go'; }
    arm(t) {
        this.cancel();
        this.result = null;
        this.phase = 'count'; this.t0 = t;
        this.holdFrom = t + FIRST_MS + (N - 1) * STEP_MS;
        this.green = this.holdFrom + HOLD_MIN + this.rand() * (HOLD_MAX - HOLD_MIN);
    }
    tick(t, ready, pedal) {
        if (!this.busy) return;
        if (!ready) { this.cancel(); return; }        // (a launch was already taken by launch())
        if (t >= this.green) {
            if (this.phase !== 'go') {
                this.phase = 'go'; this.lit = N; this.greenAt = this.green;
                this.preload = typeof pedal === 'number' && pedal >= PRESSED;      // already on the gas (launch control)
            } else if (!this.preload && this.pedalAt === null && typeof pedal === 'number' && pedal >= PRESSED) this.pedalAt = t;
            if (t - this.green > WAIT_MS) { this.phase = 'missed'; this.lit = 0; }
            return;
        }
        this.lit = Math.max(0, Math.min(N, 1 + Math.floor((t - this.t0 - FIRST_MS) / STEP_MS)));
        this.phase = t >= this.holdFrom ? 'hold' : 'count';
    }
    drawn(t) {
        if (this.phase !== 'go' || this.seen) return;
        this.seen = true;
        if (t > this.green && t - this.green <= DRAW_LATE_MS) this.greenAt = t;
    }
    launch(t) {
        if (!this.busy) return null;
        const s = (t - (this.greenAt === null ? this.green : this.greenAt)) / 1000;
        if (s < 0) { this.phase = 'early'; this.result = { total: null, you: null, car: null, early: -s }; return null; }
        const you = this.pedalAt === null || this.pedalAt > t ? null : Math.max(0, (this.pedalAt - this.greenAt) / 1000);
        this.phase = 'done';
        this.result = { total: s, you: you, car: you === null ? null : s - you, early: 0 };
        return s;
    }
}

module.exports = { StartLights, N, PRESSED };
