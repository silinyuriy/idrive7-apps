// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * The HUD's own timers, guarded (F286). An error thrown in a timer ends the app, and on the head unit an app's first
 * crash wipes its data folder (the learned rev limit, the engine, the maps) and the second uninstalls it. The car's
 * signals and samples are already guarded by the kit; the timers of main.js were not.
 *
 * An error is logged with its place the first time, then at most one line a minute per timer with the count. Five
 * errors in 10 s of the timers that draw on the car's glass (kill) stop everything we put on the HUD and the cluster,
 * and the page says so; the app keeps running. It is tried again when the driver turns Show on the HUD off and on, or
 * at the next start.
 *
 *   const g = new Guard(log);
 *   const tick = g.wrap('glass', fn, true)    fn guarded; true: its errors count towards stopping
 *   g.tripped()                               true while the glass and the cluster stay off
 *   g.reset()                                 the driver turned it off: the next try starts clean
 */
const LOG_EVERY_MS = 60000, TRIP_N = 5, TRIP_MS = 10000;
const clock = () => { const h = process.hrtime(); return h[0] * 1e3 + h[1] / 1e6; };

/** The error in one line, with the first place in the app's files (as the crash report does). */
function words(e) {
    const m = String(e && e.message || e);
    const at = /([A-Za-z0-9_-]+\.js):(\d+)/.exec(String(e && e.stack || ''));
    return at ? m + ' (' + at[1] + ':' + at[2] + ')' : m;
}

class Guard {
    constructor(log, now) {
        this.log = log || { warn() {} };
        this.now = now || clock;
        this.seen = {};          // timer -> { n, loggedAt, quiet }
        this.recent = [];        // times of the errors that count towards stopping
        this.stop = false;
    }
    wrap(name, fn, kill) {
        return function () {
            let r;
            try { r = fn.apply(this, arguments); } catch (e) { this.fail(name, e, kill); return undefined; }
            // an async body: its rejection is caught the same way (unhandled, a newer node ends the app)
            if (r && typeof r.then === 'function') r.then(null, (e) => this.fail(name, e, kill));
            return r;
        }.bind(this);
    }
    fail(name, e, kill) {
        const t = this.now(), s = this.seen[name] || (this.seen[name] = { n: 0, loggedAt: null, quiet: 0 });
        s.n++;
        if (s.loggedAt === null || t - s.loggedAt >= LOG_EVERY_MS) {
            this.log.warn('hud: ' + name + ' failed' + (s.quiet ? ' (' + s.quiet + ' more since the last line)' : '') + ': ' + words(e));
            s.loggedAt = t; s.quiet = 0;
        } else s.quiet++;
        if (!kill || this.stop) return;
        this.recent = this.recent.filter((x) => t - x < TRIP_MS && x <= t);
        this.recent.push(t);
        if (this.recent.length >= TRIP_N) {
            this.stop = true;
            this.log.warn('hud: ' + TRIP_N + ' errors in ' + TRIP_MS / 1000 + ' s, nothing more goes on the HUD or the cluster until Show on the HUD is turned off and on');
        }
    }
    tripped() { return this.stop; }
    reset() { if (this.stop) this.log.warn('hud: turned off by the driver, the next try starts clean'); this.stop = false; this.recent = []; }
}

module.exports = { Guard, words, TRIP_N, TRIP_MS, LOG_EVERY_MS };
