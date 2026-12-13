// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * search.js: when Lights looks for the car's ambient lights (lights.js find() does the looking).
 *
 * - No lights known: at once, then every AGAIN_MS until some answer, only while may() says so (someone is in the car).
 * - Lights known from an earlier start: after SETTLE_MS, so the first colour goes out before the slow reads take the link.
 * - HANGS searches in a row whose reads hung: the next starts with the write test and leaves the reads out (lights.js,
 *   writeFirst). The count is kept in the settings, a search that reads lights sets it back to 0.
 * - A light read as faulty: read once more FAULT_MS after a colour of ours is on, since some read faulty with the car off.
 * - again(): now, reads included (the Look again button).
 *
 *   const s = new Search({ lights, log, may: () => bool, hangs: n, keep: (n) => {} });   s.tick() every second or so
 */
const AGAIN_MS = 120000, SETTLE_MS = 5000, FAULT_MS = 30000, HANGS = 3;

class Search {
    constructor(o) {
        this.lights = o.lights; this.log = o.log; this.may = o.may; this.keep = o.keep || (() => {}); this.now = o.now || Date.now;
        this.hangs = o.hangs > 0 ? o.hangs : 0;
        this.busy = false; this.due = this.now() + (this.lights.lights.length ? SETTLE_MS : 0);
        this.oursAt = null; this.reread = false;
    }
    tick() {
        if (this.busy) return null;
        const l = this.lights, t = this.now();
        this.oursAt = l.state === 'ours' ? (this.oursAt === null ? t : this.oursAt) : null;
        if (this.due !== null) return t >= this.due && this.may() ? this._look() : null;
        if (!this.reread && !l.blind && this.oursAt !== null && t - this.oursAt >= FAULT_MS && l.lights.some((x) => x.fault) && this.may()) {
            this.reread = true;
            this.log.info('lights: a light read as faulty, read once more with our colour on');
            return this._look();
        }
        return null;
    }
    /** Now, with the reads. -> a promise, or null when a search is under way or nothing may be sent. */
    again() { return this.busy || !this.may() ? null : this._look({ force: true }); }
    async _look(opts) {
        const l = this.lights;
        this.busy = true;
        l.writeFirst = this.hangs >= HANGS;
        try { await l.find(opts); } catch (e) { this.log.warn('lights: ' + e); }
        this.busy = false;
        const n = l.readFail ? Math.min(99, this.hangs + 1) : l.lights.length && !l.blind ? 0 : this.hangs;
        if (n !== this.hangs) { this.hangs = n; this.keep(n); }
        this.due = l.lights.length ? null : this.now() + AGAIN_MS;
    }
}

module.exports = { Search, AGAIN_MS, SETTLE_MS, FAULT_MS, HANGS };
