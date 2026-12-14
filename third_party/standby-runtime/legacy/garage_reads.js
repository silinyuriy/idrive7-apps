// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * reads.js - the one way a Paget96 Garage app reads identifiers (UDS 22) from the car's units (F110).
 *
 * One request per identifier is slow and costs the head unit's CPU: a page of 30 engine values took 30 requests, each
 * waiting its turn, and a missed one showed a dash. The car's units answer several identifiers in one request
 * (62 <id> <data> <id> <data> ...), but the reply carries no lengths, so it can be taken apart only once each
 * identifier's length is known. So the Reader:
 *
 *   - reads an identifier it has not seen on its own first, and keeps the length of its reply (62 <id> <data>);
 *   - then asks up to MAX_IDS (8, the kit's limit) known identifiers of one unit in one request, and splits the reply;
 *   - a unit that refuses several in one request (twice, never once accepted) is read one identifier at a time;
 *   - an identifier a unit leaves out of a shared reply is read on its own again (twice left out: always on its own);
 *   - an identifier the unit refuses (7F 22 31) is kept as refused and asked again only every refuseMs;
 *   - units take turns, one request at a time, a small gap between two, each unit's round at most every periodMs;
 *   - a unit that stops answering is held back (1 s, doubling up to 8 s) and woken in the kit before it is tried again;
 *   - nothing is asked that no page wants: no wants and no read() waiting, no requests.
 * Values the car pushes on its own (lib/bus.js) never come through here.
 *
 *   const Reads = require('./garage_reads');
 *   const r = new Reads.Reader(link, opts);  link: { read(unit, id, ms), readMany(unit, ids, ms), wake(unit)?, cancel()? }
 *                                            (a kit ReadOnlyDiag, or an app's own link that passes reads through)
 *   r.want(key, unit, ids)       what one page or check needs, kept read in turn until want(key, unit, []) or drop(key)
 *   r.drop(key)                  that need is gone
 *   r.read(unit, ids)            one round now: Promise of { id: reply } (62 <id> <data>, a refusal 7F 22 .., or null)
 *   r.get(unit, id)              the last value: { reply, bytes, at, age, old } until it is gone (lib/live.js), or null
 *   r.refused(unit, id)          the unit said it has no such identifier
 *   r.stop()                     every need dropped, every read() answered with what it has
 *
 * opts: { units: a lib/live.js Units (shared with the app, so its quiet-unit words stay right), onAsked(unit, t, ms,
 * reply, ids) for every request, gapMs (default 30), periodMs (default 250), timeoutMs (default 1500), refuseMs
 * (default 30000), oldMs and goneMs (lib/live.js Values), now() and sleep(ms) for the tests }. Node 8.
 */
const Live = (function () { try { return require('./garage_live'); } catch (e) { if (e.code !== 'MODULE_NOT_FOUND') throw e; return require('./live'); } })();

const MAX_IDS = 8;                    // identifiers in one 22 request (kit/runtime/readonly-diag.js MAX_DIDS)
const GAP_MS = 30;
const PERIOD_MS = 250;
const TIMEOUT_MS = 1500;
const REFUSE_MS = 30000;
const HOLD_MS = 1000, HOLD_MAX_MS = 8000, MISSES_TO_HOLD = 3;
/** The refusals that say "not several in one request" (length, out of range, too long, not supported this way). */
const MULTI_NRC = [0x12, 0x13, 0x14, 0x31];

const isArr = (x) => Array.isArray(x) && x.length > 0;
const keyOf = (unit, id) => unit + ':' + id;

class Reader {
    constructor(link, opts) {
        const o = opts || {};
        this.link = link;
        this.o = o;
        this.now = o.now || Date.now;
        this.sleep = o.sleep || ((ms) => new Promise((res) => setTimeout(res, ms)));
        this.gapMs = o.gapMs != null ? o.gapMs : GAP_MS;
        this.periodMs = o.periodMs != null ? o.periodMs : PERIOD_MS;
        this.timeoutMs = o.timeoutMs || TIMEOUT_MS;
        this.refuseMs = o.refuseMs || REFUSE_MS;
        this.units = o.units || new Live.Units();
        this.vals = new Live.Values({ oldMs: o.oldMs, goneMs: o.goneMs });
        this.wants = {};              // key -> { unit, ids }
        this.waiting = [];            // read() calls: { unit, left: { id: true }, n, out, done }
        this.u = {};                  // unit -> what is known about it (_of)
        this.replies = {};            // 'unit:id' -> the last reply (62 <id> <data>)
        this.turn = 0;
        this.running = false;
        this.gen = 0;
        this.stats = { requests: 0, ids: 0, multi: 0 };
    }

    _of(unit) {
        return this.u[unit] || (this.u[unit] = {
            len: {},          // id -> data length learned from a reply of its own
            refused: {},      // id -> { t, reply }
            leftOut: {},      // id -> times a shared reply left it out
            single: {},       // id -> ask it on its own in this round
            multi: null,      // true once a shared request worked, false when the unit takes one at a time
            multiFails: 0,
            round: [],        // ids still to ask in this round
            next: 0,          // the earliest start of the next round
            misses: 0, hold: 0, holdMs: HOLD_MS,
        });
    }

    /* ---------- what is wanted ---------- */

    want(key, unit, ids) {
        const list = (ids || []).filter((x, i, a) => Number.isInteger(x) && a.indexOf(x) === i);
        if (!list.length) { delete this.wants[key]; return; }
        this.wants[key] = { unit: unit, ids: list };
        this._kick();
    }
    drop(key) { delete this.wants[key]; }

    /** One round of these ids now (asked first, shared requests where the lengths are known). */
    read(unit, ids) {
        const list = (ids || []).filter((x, i, a) => Number.isInteger(x) && a.indexOf(x) === i);
        const out = {};
        if (!list.length) return Promise.resolve(out);
        const s = this._of(unit), t = this.now();
        return new Promise((resolve) => {
            const w = { unit: unit, left: {}, n: 0, out: out, done: resolve };
            list.forEach((id) => {
                const rf = s.refused[id];
                if (rf && t - rf.t < this.refuseMs) { out[id] = rf.reply; return; }
                out[id] = null;
                w.left[id] = true; w.n++;
            });
            if (!w.n) { resolve(out); return; }
            this.waiting.push(w);
            // asked first: to the front of this unit's round
            const front = list.filter((id) => w.left[id]);
            s.round = front.concat(s.round.filter((id) => front.indexOf(id) < 0));
            this._kick();
        });
    }

    get(unit, id) {
        const k = keyOf(unit, id), t = this.now(), st = this.vals.state(k, t);
        if (st !== 'fresh' && st !== 'old') return null;
        const r = this.replies[k];
        return { reply: r, bytes: r.slice(3), at: t - this.vals.age(k, t), age: this.vals.age(k, t), old: st === 'old' };
    }
    refused(unit, id) { const s = this.u[unit]; return !!(s && s.refused[id]); }

    stop() {
        this.wants = {};
        this.gen++;
        this.running = false;
        const w = this.waiting; this.waiting = [];
        w.forEach((x) => x.done(x.out));
        Object.keys(this.u).forEach((k) => { this.u[k].round = []; this.u[k].single = {}; });
    }

    /* ---------- the loop ---------- */

    _wanted(unit) {
        const out = [];
        Object.keys(this.wants).forEach((k) => { const w = this.wants[k]; if (w.unit === unit) w.ids.forEach((id) => { if (out.indexOf(id) < 0) out.push(id); }); });
        this.waiting.forEach((w) => { if (w.unit === unit) Object.keys(w.left).forEach((id) => { id = Number(id); if (out.indexOf(id) < 0) out.push(id); }); });
        return out;
    }
    _unitList() {
        const out = [];
        Object.keys(this.wants).forEach((k) => { if (out.indexOf(this.wants[k].unit) < 0) out.push(this.wants[k].unit); });
        this.waiting.forEach((w) => { if (out.indexOf(w.unit) < 0) out.push(w.unit); });
        return out.sort((a, b) => a - b);
    }
    _pending(unit) { return this.waiting.some((w) => w.unit === unit); }

    /** A read() answer for one id (reply, or null when none came). */
    _cover(unit, id, reply) {
        this.waiting = this.waiting.filter((w) => {
            if (w.unit !== unit || !w.left[id]) return true;
            delete w.left[id]; w.n--;
            w.out[id] = reply;
            if (w.n > 0) return true;
            w.done(w.out);
            return false;
        });
    }
    /** Every read() of a unit that cannot be asked now gets what it has. */
    _release(unit) {
        this.waiting = this.waiting.filter((w) => { if (w.unit !== unit) return true; w.done(w.out); return false; });
    }

    _kick() {
        if (this.running) return;
        this.running = true;
        const gen = this.gen;
        Promise.resolve().then(() => this._loop(gen)).catch(() => { if (gen === this.gen) this.running = false; });
    }

    async _loop(gen) {
        while (gen === this.gen) {
            const job = this._next();
            if (!job) break;
            if (job.wait) { await this.sleep(Math.min(job.wait, 250)); continue; }
            await this._ask(job.unit, job.ids, gen);
            if (gen !== this.gen) return;
            if (this.gapMs) await this.sleep(this.gapMs);
        }
        if (gen === this.gen) this.running = false;
    }

    /** The next request: { unit, ids }, { wait: ms } until a round may start, or null when nothing is wanted. */
    _next() {
        const units = this._unitList();
        if (!units.length) return null;
        const t = this.now();
        let wait = Infinity;
        for (let n = 0; n < units.length; n++) {
            const unit = units[(this.turn + n) % units.length], s = this._of(unit);
            const wanted = this._wanted(unit);
            if (!wanted.length) continue;
            if (s.hold > t) { this._release(unit); wait = Math.min(wait, s.hold - t); continue; }
            const quiet = this.units.quiet(unit, t);
            if (quiet && !this.units.due(unit, t)) { this._release(unit); wait = Math.min(wait, this.units.reaskMs); continue; }
            // what is no longer wanted leaves the round; refused ones wait for refuseMs
            s.round = s.round.filter((id) => wanted.indexOf(id) >= 0 && !this._stillRefused(s, unit, id, t));
            if (!s.round.length) {
                if (!this._pending(unit) && t < s.next) { wait = Math.min(wait, s.next - t); continue; }
                s.round = wanted.filter((id) => !this._stillRefused(s, unit, id, t));
                s.next = t + this.periodMs;
                if (!s.round.length) continue;
            }
            if (quiet || s.misses) { if (this.link.wake) this.link.wake(unit); }
            this.turn = (this.turn + n + 1) % units.length;
            return { unit: unit, ids: this._take(s) };
        }
        return wait < Infinity ? { wait: wait } : null;
    }
    /** A refused id still inside refuseMs: its read() gets the refusal, and it is not asked. */
    _stillRefused(s, unit, id, t) {
        const rf = s.refused[id];
        if (!rf || t - rf.t >= this.refuseMs) return false;
        this._cover(unit, id, rf.reply);
        return true;
    }
    _batchable(s, id) { return s.multi !== false && s.len[id] != null && !s.single[id] && (s.leftOut[id] || 0) < 2; }
    /** The next request from the round: up to MAX_IDS known ids together, or one on its own. */
    _take(s) {
        const first = s.round[0];
        if (!this._batchable(s, first)) { s.round.shift(); delete s.single[first]; return [first]; }
        const ids = [];
        s.round = s.round.filter((id) => { if (ids.length < MAX_IDS && this._batchable(s, id)) { ids.push(id); return false; } return true; });
        return ids;
    }

    async _ask(unit, ids, gen) {
        const s = this._of(unit), t0 = this.now();
        let r;
        try { r = ids.length === 1 ? await this.link.read(unit, ids[0], this.timeoutMs) : await this.link.readMany(unit, ids, this.timeoutMs); } catch (e) { r = null; }
        if (gen !== this.gen) return;
        if (r === undefined) { ids.forEach((id) => this._cover(unit, id, null)); return; }       // dropped before it went (cancel)
        const t = this.now();
        this.stats.requests++; this.stats.ids += ids.length; if (ids.length > 1) this.stats.multi++;
        this.units.asked(unit, t, r);
        if (this.o.onAsked) { try { this.o.onAsked(unit, t, t - t0, r, ids); } catch (e) { /* the app's own trouble */ } }
        if (!isArr(r)) {
            s.misses++;
            if (s.misses >= MISSES_TO_HOLD) { s.hold = t + s.holdMs; s.holdMs = Math.min(HOLD_MAX_MS, s.holdMs * 2); }
            ids.forEach((id) => this._cover(unit, id, null));
            return;
        }
        s.misses = 0; s.holdMs = HOLD_MS; s.hold = 0;
        if (ids.length === 1) return this._one(unit, s, ids[0], r, t);
        if (r[0] === 0x7F) {
            if (MULTI_NRC.indexOf(r[2]) >= 0 && s.multi !== true && ++s.multiFails >= 2) s.multi = false;
            this._again(s, ids);
            return;
        }
        const got = split(r, s.len, ids);
        if (Object.keys(got).length) s.multi = true;
        const missed = [];
        ids.forEach((id) => {
            if (got[id]) { s.leftOut[id] = 0; this._put(unit, id, got[id], t); this._cover(unit, id, this.replies[keyOf(unit, id)]); }
            else { s.leftOut[id] = (s.leftOut[id] || 0) + 1; missed.push(id); }
        });
        this._again(s, missed);
    }
    /** These ids again in this round, each on its own (the shared request did not give them). */
    _again(s, ids) {
        ids.forEach((id) => { s.single[id] = true; });
        s.round = ids.concat(s.round.filter((id) => ids.indexOf(id) < 0));
    }
    _one(unit, s, id, r, t) {
        if (r[0] === 0x62 && ((r[1] << 8) | r[2]) === id && r.length >= 4) {
            s.len[id] = r.length - 3;
            delete s.refused[id];
            this._put(unit, id, r.slice(3), t);
            this._cover(unit, id, this.replies[keyOf(unit, id)]);
            return;
        }
        if (r[0] === 0x7F && r[2] !== 0x21 && r[2] !== 0x78) s.refused[id] = { t: t, reply: r.slice() };
        this._cover(unit, id, r[0] === 0x7F ? r.slice() : null);
    }
    _put(unit, id, data, t) {
        const k = keyOf(unit, id);
        this.replies[k] = [0x62, (id >> 8) & 0xFF, id & 0xFF].concat(data);
        this.vals.put(k, data.length, t);
    }
}

/**
 * A shared reply (62 <id> <data> <id> <data> ...) split with the learned lengths: { id: data bytes } for the ids asked
 * whose data is all there. It stops at an id it was not asked for or does not know the length of.
 */
function split(r, len, ids) {
    const out = {};
    if (!isArr(r) || r[0] !== 0x62) return out;
    let i = 1;
    while (i + 2 <= r.length) {
        const id = (r[i] << 8) | r[i + 1], n = len[id];
        if (ids.indexOf(id) < 0 || n == null || i + 2 + n > r.length) break;
        out[id] = r.slice(i + 2, i + 2 + n);
        i += 2 + n;
    }
    return out;
}

module.exports = { Reader, split, MAX_IDS, GAP_MS, PERIOD_MS, REFUSE_MS };
