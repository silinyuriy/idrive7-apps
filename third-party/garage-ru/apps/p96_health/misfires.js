// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * misfires.js - every misfire Health saw, over many drives, with what the engine was doing at that moment, so a weak coil
 * or plug shows as a pattern (always cylinder 3, always at high revs) before it becomes a fault. Pure logic.
 *
 *   const ml = new MisfireLog(saved);   ml.feed(sample)   a Drive check sample (drivecheck.js), also gear and drive (its start)
 *   ml.save()     -> { list, last } to keep (JSON)
 *   ml.list       -> newest first: { t, cyl, n, drive, rpm, load, gear, speed, coolant }, or { t, cyl, n, away: true }
 *   pattern(list, now, cylinders) -> { total, by: { cyl: n }, drives, days, cyl, words }
 *
 * The engine unit only counts; a count that grew between two samples is an event, in the conditions of the later one.
 * What the count gained while Health was closed is kept as "away": how many, not when or how. An engine unit that starts
 * its count again (at a start, or cleared) is no event.
 * Node 8: no optional chaining, no object spread.
 */
const DAY = 86400000;
const KEEP = 400;               // events kept
const JOIN_MS = 12000;          // the same cylinder again this soon: the same event, its count grows
const FRESH_MS = 30000;         // samples further apart than this: the moment between them is not known
const MAX_STEP = 1000;          // a jump this large is a wrong reading, not misfires
const WINDOW = 90 * DAY;        // what pattern() looks at

const num = (v) => typeof v === 'number' && isFinite(v);
const round = (v) => (num(v) ? Math.round(v) : null);

class MisfireLog {
    constructor(saved) {
        this.list = saved && Array.isArray(saved.list) ? saved.list : [];
        this.last = saved && saved.last && typeof saved.last === 'object' ? saved.last : {};     // cylinder -> its last count
        this.t = {};                                                        // cylinder -> when it was read, this start
    }
    save() { return { list: this.list, last: this.last }; }
    /** true when something new was logged or a count changed (then it is worth saving). */
    feed(s) {
        if (!s || !num(s.t) || !Array.isArray(s.misfire)) return false;
        let changed = false;
        for (let i = 0; i < s.misfire.length; i++) {
            const v = s.misfire[i], cyl = i + 1;
            if (!num(v)) continue;
            const was = this.last[cyl], seen = this.t[cyl], add = num(was) ? v - was : 0;
            this.t[cyl] = s.t;
            if (v !== was) { this.last[cyl] = v; changed = true; }
            if (add <= 0 || add >= MAX_STEP) continue;
            if (seen == null || s.t - seen > FRESH_MS) { this._push({ t: s.t, cyl: cyl, n: add, away: true }); continue; }
            const e = this.list.filter((x) => x.cyl === cyl && !x.away)[0];
            if (e && e.drive === s.drive && s.t - (e.end || e.t) <= JOIN_MS) { e.n += add; e.end = s.t; continue; }
            this._push({ t: s.t, cyl: cyl, n: add, drive: s.drive, rpm: round(s.rpm), load: round(s.load), gear: num(s.gear) ? s.gear : null,
                speed: round(s.speed), coolant: round(s.coolant) });
        }
        return changed;
    }
    _push(e) { this.list.unshift(e); if (this.list.length > KEEP) this.list.length = KEEP; }
}

/** Most of these counts (a share of 0.7) hold fn. */
const mostly = (list, fn) => {
    const known = list.filter((e) => fn(e) !== null), all = known.reduce((a, e) => a + e.n, 0);
    return all > 0 && known.length >= 3 && known.filter((e) => fn(e)).reduce((a, e) => a + e.n, 0) >= 0.7 * all;
};
/**
 * What the last 90 days have in common. words name a cylinder only when it has most of at least 5 misfires in at least 3
 * moments, and a condition only when most of them share it; an estimate, never a diagnosis.
 */
function pattern(list, now) {
    const l = (list || []).filter((e) => now - e.t <= WINDOW), by = {}, drives = {}, total = l.reduce((a, e) => a + e.n, 0);
    l.forEach((e) => { by[e.cyl] = (by[e.cyl] || 0) + e.n; if (e.drive != null) drives[e.drive] = true; });
    const out = { total: total, by: by, drives: Object.keys(drives).length, cyl: null, words: '' };
    if (!total) return Object.assign(out, { words: 'No misfire seen in the last 90 days.' });
    const top = Object.keys(by).sort((a, b) => by[b] - by[a])[0], mine = l.filter((e) => String(e.cyl) === top);
    if (total < 5 || mine.length < 3 || by[top] < 0.7 * total) {
        return Object.assign(out, { words: total < 5 ? 'Too few to say anything: a few are normal, most of all after a cold start.' : 'Spread over the cylinders: no single plug or coil stands out.' });
    }
    const seen = mine.filter((e) => !e.away), at = [];
    if (mostly(seen, (e) => (num(e.coolant) ? e.coolant < 60 : null))) at.push('with a cold engine');
    if (mostly(seen, (e) => (num(e.rpm) ? e.rpm < 1000 : null))) at.push('at idle');
    else if (mostly(seen, (e) => (num(e.rpm) ? e.rpm >= 3500 : null))) at.push('above 3 500 rpm');
    if (mostly(seen, (e) => (num(e.load) ? e.load >= 60 : null))) at.push('at high load');
    out.cyl = Number(top);
    out.words = 'Mostly cylinder ' + top + (at.length ? ', ' + at.join(', ') : '') + ': have its plug and coil looked at first.';
    return out;
}

module.exports = { MisfireLog, pattern, KEEP };
