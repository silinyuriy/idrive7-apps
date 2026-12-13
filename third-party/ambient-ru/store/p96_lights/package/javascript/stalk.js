// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/*
 * stalk.js - Lights: the high beam flashes started from the stalk, parked only (owner yes 2026-12-08, Q21 item 2).
 *
 * N quick pulls of the flasher (2 to 5) while parked start the Flash show; holding the stalk 2 s while it flashes
 * stops it. The input is the car's own status of the flasher (Vehicle2 statusLightStatus.statusMainBeam_headlightFlasher,
 * on 1, off 0), fed here as it comes; nothing here writes.
 *   - a pull is on for at most PULL_MS; a longer one is the beam held, not a pull, and resets the count
 *   - the first pull of a set needs the beam off for QUIET_MS before it; each next one starts within GAP_MS of the last
 *   - nothing counts for COOL_MS after a set or after a run ends
 *   - while flashing the signal follows the flashes, so the stop is the stalk held HOLD_MS, or three times the longest
 *     the flashes alone kept it on, whichever is longer
 *
 *   const s = new Stalk({ pulls: 3 });
 *   s.feed(on, t)       -> 'start' when a set is complete, 'stop' while running when the stalk is held, else null
 *   s.running(on, t)    tell it a run started (true) or ended (false)
 */
const PULL_MS = 1500, QUIET_MS = 1000, GAP_MS = 1200, COOL_MS = 2000, HOLD_MS = 2000;

class Stalk {
    constructor(o) {
        o = o || {};
        this.pulls = Math.max(2, Math.min(5, o.pulls || 3));
        this.on = false; this.since = null;      // the flasher's state and when it changed
        this.n = 0; this.lastEnd = null;         // pulls counted, when the last one ended
        this.coolUntil = 0; this.run = false; this.longestFlash = 0;
    }
    running(on, t) {
        this.run = !!on; this.n = 0; this.longestFlash = 0;
        if (!on) this.coolUntil = t + COOL_MS;
    }
    feed(on, t) {
        on = !!on;
        if (on === this.on) {
            // held on while a run flashes: long enough is the driver asking it to stop
            if (on && this.run && this.since != null && t - this.since >= Math.max(HOLD_MS, 3 * this.longestFlash)) { this.since = t; return 'stop'; }
            return null;
        }
        const was = this.since, prev = this.on;
        this.on = on; this.since = t;
        if (this.run) {
            if (!on && prev && was != null) this.longestFlash = Math.max(this.longestFlash, Math.min(t - was, HOLD_MS));
            return null;
        }
        if (t < this.coolUntil) { this.n = 0; return null; }
        if (on) {
            // the start of a pull: the first needs quiet before it, the next ones come soon after the last
            // (was: when the beam went off; null: off since we started listening, which counts as quiet)
            if (this.n > 0 && (this.lastEnd == null || t - this.lastEnd > GAP_MS)) this.n = 0;
            this.pullFrom = this.n === 0 && was != null && t - was < QUIET_MS ? null : t;
            return null;
        }
        // the end of a pull
        if (this.pullFrom == null || t - this.pullFrom > PULL_MS) { this.n = 0; this.lastEnd = null; return null; }
        this.n++; this.lastEnd = t;
        if (this.n >= this.pulls) { this.n = 0; this.lastEnd = null; this.coolUntil = t + COOL_MS; return 'start'; }
        return null;
    }
}

module.exports = { Stalk, PULL_MS, QUIET_MS, GAP_MS, COOL_MS, HOLD_MS };
