// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * The lap timer: learns a track from the first lap driven on it, then times every lap, its three sectors, and how far
 * ahead or behind the best lap the car is at the same place. No list of tracks is needed.
 *
 *   const l = new Laps({ file, log, wall });
 *   l.begin(keep)                 a new session; keep: on the track already learned, else the next lap is learned
 *   l.lineHere()                  the start line across the road where the car is now (and the track learned from there)
 *   l.stop()                      no session: positions are not looked at any more
 *   l.speed(t, kmh)               the car's speed
 *   l.position(t, lat, lon)       the car's position in degrees, about three a second; t in ms on a clock that only goes forward
 *   l.state                       off | learn | lap
 *   l.track                       { pts: N + 1 points [x, y] in metres (x east, y north) the same way apart, len: metres }
 *   l.laps                        [{ n, at, time, sec: [3] }] in seconds, at: the wall clock at its end
 *   l.best                        { n, time, t: seconds at each point, v: km/h at each point }
 *   l.view(t)                     what the page shows now: { running, n, time, delta, s, car, ghost, parts, lost, far }
 *
 * The moment the line is crossed is worked out between two positions. With three positions a second and a position that
 * is right to a metre or two, a lap time is good to a few hundredths of a second, not to a thousandth.
 *
 * The position stays on the head unit: it is never logged and never in a report; a new track replaces the one kept.
 * Node 8. No car and no screen in here.
 */
const fs = require('fs');
const N = 300;                    // the track and a lap's profile are kept at this many steps
const STEP_M = 4;                 // a position nearer than this to the last is not a new point of the path
const GAP_MS = 5000, STAY_M = 40;  // positions missing for longer: the lap does not count, unless the car stayed about where it was
const MIN_LAP_M = 400, MAX_LAP_M = 30000;
const SAME_M = 15, SAME_DEG = 35, SAME_N = 3;      // the car is back on its own path: this near, this way, so many times in a row
const LINE_M = 25;                // the start line reaches this far to each side
const OFF_M = 45, OFF_MS = 3000;  // this far from the track for this long: left it (the pits, the way home)
const FAR_M = 2000;
const KEEP = 60, PARTS = 16;
const RAD = Math.PI / 180, EARTH = 6371008.8;
const isNum = (x) => typeof x === 'number' && isFinite(x);
const dist = (a, b) => Math.sqrt((a.x - b.x) * (a.x - b.x) + (a.y - b.y) * (a.y - b.y));

/** Where a to b crosses the line from its back to its front, 0 to 1 of the way, or null. */
function crossing(line, a, b) {
    const al = (p) => (p.x - line.x) * line.dx + (p.y - line.y) * line.dy, ac = (p) => -(p.x - line.x) * line.dy + (p.y - line.y) * line.dx;
    const a0 = al(a), a1 = al(b);
    if (!(a0 < 0 && a1 >= 0)) return null;
    const f = a0 / (a0 - a1);
    return Math.abs(ac(a) + (ac(b) - ac(a)) * f) <= LINE_M ? f : null;
}
const between = (a, b, f) => ({ x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f, t: a.t + (b.t - a.t) * f, v: a.v + (b.v - a.v) * f });
/** The value of a list of N + 1 steps at u, 0 to 1. */
function at(list, u) {
    const f = Math.max(0, Math.min(1, u)) * N, i = Math.min(N - 1, Math.floor(f));
    return list[i + 1] === undefined ? list[i] : list[i] + (list[i + 1] - list[i]) * (f - i);      // (a lap going on ends where the car is)
}

class Laps {
    constructor(o) {
        this.o = o || {};
        this.wall = this.o.wall || Date.now;
        this.origin = null; this.kmh = 0; this.kmhT = -Infinity;
        this._clear();
        this.state = 'off';
        if (this.o.file) this._load();
    }
    _clear() {
        this.track = null; this.line = null; this.laps = []; this.best = null;
        this._fresh();
    }
    _fresh() { this.path = []; this.run = 0; this.same = null; this.last = null; this.cur = null; this.lost = false; this.offT = null; this.far = false; this.n = 0; }

    begin(keep) {
        const track = keep ? this.track : null, line = keep ? this.line : null;
        this._clear();
        this.track = track; this.line = line;
        if (!track) this.origin = null;
        this.state = track ? 'lap' : 'learn';
        this._save();
    }
    stop() { this._clear(); this.origin = null; this.state = 'off'; this._save(); }
    /** The line where the car is, across the way it goes; false while that way is not known. */
    lineHere() {
        const b = this.last, a = this.back;
        if (this.state === 'off' || !b || !a || dist(a, b) < 1) return false;
        const d = dist(a, b), line = { x: b.x, y: b.y, dx: (b.x - a.x) / d, dy: (b.y - a.y) / d };
        this._clear();
        this.state = 'learn';
        this.line = line;
        this.last = b; this.back = a;
        this.path = [b]; this.run = 0;
        this._save();
        return true;
    }

    speed(t, kmh) { if (isNum(kmh) && kmh >= 0 && kmh < 450) { this.kmh = kmh; this.kmhT = t; } }

    position(t, lat, lon) {
        if (this.state === 'off' || !isNum(lat) || !isNum(lon) || Math.abs(lat) > 89 || Math.abs(lon) > 180 || (lat === 0 && lon === 0)) return;
        if (!this.origin) this.origin = { lat: lat, lon: lon };
        const o = this.origin, p = { t: t, x: (lon - o.lon) * RAD * EARTH * Math.cos(o.lat * RAD), y: (lat - o.lat) * RAD * EARTH, v: 0 };
        const was = this.last;
        if (was && t <= was.t) { if (was.t - t > 1000) this.last = null; return; }      // the same again, or a clock set back
        const d = was ? dist(was, p) : 0, gap = !was || (t - was.t > GAP_MS && d > STAY_M) || d > 120 * (t - was.t) / 1000 + 40;
        p.v = t - this.kmhT < 1500 ? this.kmh : was && !gap ? d / (t - was.t) * 3600 : 0;
        this.last = p;
        if (was && !gap && d >= 1) this.back = was;
        if (this.state === 'learn') this._learn(p, was, gap); else this._drive(p, was, gap);
    }

    /* ---------- learning: the path until the car is back on it ---------- */

    _learn(p, was, gap) {
        if (gap) { this.path = this.line && !was ? this.path : []; this.run = 0; this.same = null; }
        if (this.line && was && !gap) {
            // a line set by hand: the track is what lies between two crossings
            const f = crossing(this.line, was, p);
            if (f !== null) {
                const c = between(was, p, f), whole = this.path.length > 3 && this.run + dist(this.path[this.path.length - 1], c) >= MIN_LAP_M;
                if (whole) { this._learned(this.path.concat([c]), [c, p]); return; }
                this.path = [c]; this.run = 0;
            }
            if (!this.path.length) return;
        }
        const end = this.path[this.path.length - 1];
        if (end) {
            const d = dist(end, p);
            if (d < STEP_M) return;
            this.run += d;
        }
        p.run = this.run;
        this.path.push(p);
        while (this.run - this.path[0].run > MAX_LAP_M) { this.path.shift(); if (this.same) { this.same.from--; this.same.to--; } }
        if (!this.line) this._backOnPath();
    }
    /** Is the car driving where it already was, the same way? Three points in a row, then the first of them is the line. */
    _backOnPath() {
        const P = this.path, k = P.length - 1, p = P[k];
        if (k < 2) return;
        const dir = (i) => Math.atan2(P[i].y - P[i - 1].y, P[i].x - P[i - 1].x), h = dir(k);
        let hit = -1, near = SAME_M;
        for (let i = 1; i < k && p.run - P[i].run >= MIN_LAP_M; i++) {
            const d = dist(P[i], p);
            if (d >= near + 30) continue;
            // the distance to the path between its points, not to the points alone
            const a = P[i - 1], b = P[i], l2 = (b.x - a.x) * (b.x - a.x) + (b.y - a.y) * (b.y - a.y);
            const f = l2 ? Math.max(0, Math.min(1, ((p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y)) / l2)) : 0, q = dist(between(a, b, f), p);
            const turn = Math.abs(Math.atan2(Math.sin(dir(i) - h), Math.cos(dir(i) - h))) / RAD;
            if (q < near && turn < SAME_DEG) { near = q; hit = i; }
        }
        if (hit < 0) { this.same = null; return; }
        if (!this.same) { this.same = { from: hit, to: k, count: 1 }; return; }
        this.same.count++;
        if (this.same.count < SAME_N) return;
        const i = this.same.from, d = dist(P[i - 1], P[i]), line = { x: P[i].x, y: P[i].y, dx: (P[i].x - P[i - 1].x) / d, dy: (P[i].y - P[i - 1].y) / d };
        for (let j = Math.max(i + 2, this.same.to - 2); j < k; j++) {
            const f = crossing(line, P[j], P[j + 1]);
            if (f === null) continue;
            const c = between(P[j], P[j + 1], f);
            this.line = line;
            this._learned(P.slice(i, j + 1).concat([c]), [c].concat(P.slice(j + 1)));
            return;
        }
    }
    /** lap: the first whole lap from the line to the line; rest: the positions since then. */
    _learned(lap, rest) {
        const n = lap.length, run = [0];
        for (let i = 1; i < n; i++) run.push(run[i - 1] + dist(lap[i - 1], lap[i]));
        const len = run[n - 1], ex = lap[0].x - lap[n - 1].x, ey = lap[0].y - lap[n - 1].y, pts = [], t = [], v = [];
        for (let k = 0, i = 0; k <= N; k++) {
            const s = len * k / N;
            while (i < n - 2 && run[i + 1] < s) i++;
            const q = between(lap[i], lap[i + 1], run[i + 1] > run[i] ? (s - run[i]) / (run[i + 1] - run[i]) : 0);
            // the two ends lie a few metres apart (another line through the corner): closed evenly over the lap
            pts.push([q.x + ex * k / N, q.y + ey * k / N]); t.push((q.t - lap[0].t) / 1000); v.push(q.v);
        }
        this.track = { pts: pts, len: len };
        this.path = []; this.same = null; this.state = 'lap'; this.n = 1;
        this._count({ t: t, v: v });
        this._from(rest[0]);
        for (let i = 1; i < rest.length; i++) this._drive(rest[i], rest[i - 1], false);
    }

    /* ---------- laps ---------- */

    _from(c) {
        this.n++;
        this.cur = { t0: c.t, s: 0, k: 0, t: [0], v: [c.v], lastT: c.t, lastV: c.v, seenT: c.t, ok: true };
        this.lost = false; this.offT = null;
    }
    _count(p) {
        const time = p.t[N], sec = [at(p.t, 1 / 3), at(p.t, 2 / 3) - at(p.t, 1 / 3), time - at(p.t, 2 / 3)], lap = { n: this.n, at: this.wall(), time: time, sec: sec };
        this.laps.push(lap);
        if (!this.best || time < this.best.time) this.best = { n: lap.n, time: time, sec: sec, t: p.t, v: p.v };
        while (this.laps.length > KEEP) this.laps.splice(this.laps[0].n === this.best.n ? 1 : 0, 1);
        this._save();
    }
    /** The place on the track nearest to p between the steps from and to: { s: metres from the line, off: metres beside it }. */
    _near(p, from, to) {
        const P = this.track.pts;
        let off = Infinity, s = 0;
        for (let i = Math.max(0, from); i < Math.min(N, to); i++) {
            const a = P[i], b = P[i + 1], ux = b[0] - a[0], uy = b[1] - a[1], l2 = ux * ux + uy * uy;
            const f = l2 ? Math.max(0, Math.min(1, ((p.x - a[0]) * ux + (p.y - a[1]) * uy) / l2)) : 0;
            const d = Math.sqrt(Math.pow(p.x - a[0] - ux * f, 2) + Math.pow(p.y - a[1] - uy * f, 2));
            if (d < off) { off = d; s = (i + f) * this.track.len / N; }
        }
        return { s: s, off: off };
    }
    _fill(c, s, t, v) {
        if (s <= c.s) return;
        const L = this.track.len;
        while (c.k < N && (c.k + 1) * L / N <= s + 1e-6) {
            c.k++;
            const f = Math.max(0, Math.min(1, (c.k * L / N - c.s) / (s - c.s)));
            c.t[c.k] = (c.lastT + (t - c.lastT) * f - c.t0) / 1000; c.v[c.k] = c.lastV + (v - c.lastV) * f;
        }
        c.s = s; c.lastT = t; c.lastV = v;
    }
    _drive(p, was, gap) {
        const L = this.track.len, all = this._near(p, 0, N);
        let c = this.cur;
        this.far = all.off > FAR_M;
        if (c && gap) c.ok = false;
        const f = was && !gap ? crossing(this.line, was, p) : null;
        // (a car that rolls back and forth over the line right after it is not a lap)
        if (f !== null && !(c && c.ok && c.s < Math.min(200, 0.2 * L))) {
            const x = between(was, p, f);
            if (c && c.ok && c.s >= 0.9 * L) { this._fill(c, L, x.t, x.v); if (c.k === N) this._count(c); }
            this._from(x);
            c = this.cur;
        }
        if (!c) return;
        // only ahead of where the car was: two parts of a track beside each other are not mixed up
        const step = L / N, ahead = Math.max(120, (p.t - c.seenT) / 1000 * 110), q = this._near(p, Math.floor((c.s - 60) / step), Math.ceil((c.s + ahead) / step));
        if (q.off > OFF_M) {
            if (this.offT === null) this.offT = p.t;
            if (p.t - this.offT > OFF_MS) { c.ok = false; this.lost = true; }
            return;
        }
        this.offT = null; c.seenT = p.t;
        if (c.ok) this._fill(c, Math.min(q.s, L - 0.01), p.t, p.v);
    }

    /* ---------- for the page ---------- */

    /** Your three best sectors together, once there are two laps. */
    couldBe() {
        if (this.laps.length < 2) return null;
        return this.bestSec().reduce((a, b) => a + b, 0);
    }
    bestSec() { return [0, 1, 2].map((i) => Math.min.apply(null, this.laps.map((l) => l.sec[i]).concat(this.best ? [this.best.sec[i]] : []))); }
    view(t) {
        const c = this.cur, B = this.best, L = this.track ? this.track.len : 0, p = this.last;
        // a car that stands may send no position, because it stays the same
        const stands = t - this.kmhT < 1500 && this.kmh < 3, fresh = !!p && (t - p.t < GAP_MS || stands);
        const o = { running: !!(c && c.ok && fresh), n: this.n, time: null, delta: null, s: null, car: fresh && !this.far ? [p.x, p.y] : null, ghost: null, parts: [], lost: this.lost, far: this.far, fresh: fresh };
        if (!o.running) return o;
        o.time = Math.max(0, (t - c.t0) / 1000); o.s = c.s;
        if (B && c.s > 0) {
            o.delta = (c.lastT - c.t0) / 1000 - at(B.t, c.s / L);
            let k = 0;
            while (k < N && B.t[k + 1] < o.time) k++;
            if (o.time < B.time) o.ghost = (k + Math.max(0, Math.min(1, (o.time - B.t[k]) / Math.max(0.001, B.t[k + 1] - B.t[k])))) / N;
        }
        // the part driven, in pieces: gained or lost there against the best lap (null: no best lap to compare with)
        for (let i = 0; i < PARTS; i++) {
            const a = i / PARTS, b = Math.min((i + 1) / PARTS, c.k / N);
            if (b <= a) break;
            o.parts.push([a, b, B ? at(c.t, b) - at(c.t, a) - (at(B.t, b) - at(B.t, a)) : null]);
        }
        return o;
    }

    /* ---------- kept on the head unit ---------- */

    _save() {
        if (!this.o.file) return;
        const r = (x, k) => Math.round(x * k) / k, B = this.best;
        try {
            if (this.state === 'off') { fs.writeFileSync(this.o.file, JSON.stringify({ v: 1, state: 'off' })); return; }
            fs.writeFileSync(this.o.file, JSON.stringify({ v: 1, state: this.state, origin: this.origin, line: this.line, n: this.n, laps: this.laps,
                track: this.track ? { len: this.track.len, pts: this.track.pts.map((p) => [r(p[0], 10), r(p[1], 10)]) } : null,
                best: B ? { n: B.n, time: B.time, sec: B.sec, t: B.t.map((x) => r(x, 1000)), v: B.v.map((x) => r(x, 10)) } : null }));
        } catch (e) { if (this.o.log) this.o.log.warn('laps: ' + e.message); }
    }
    _load() {
        let d;
        try { d = JSON.parse(fs.readFileSync(this.o.file, 'utf8')); } catch (e) { return; }
        if (!d || d.state === 'off') return;
        const list = (a) => Array.isArray(a) && a.length === N + 1, nums = (o, ks) => !!o && ks.every((k) => isNum(o[k]));
        if (!nums(d.origin, ['lat', 'lon'])) { if (d.state === 'learn') this.state = 'learn'; return; }
        if (!nums(d.line, ['x', 'y', 'dx', 'dy'])) d.line = null;
        const ok = d.state === 'lap' && d.line && d.track && isNum(d.track.len) && d.track.len > 0 && list(d.track.pts) && d.track.pts.every((p) => Array.isArray(p) && isNum(p[0]) && isNum(p[1]));
        // learning when the app went: it starts again, the line set by hand stays
        this.origin = d.origin; this.line = d.line;
        if (!ok) { this.state = 'learn'; return; }
        this.state = 'lap'; this.track = d.track;
        const lap = (l) => nums(l, ['n', 'time']) && Array.isArray(l.sec) && l.sec.length === 3 && l.sec.every(isNum);
        this.best = lap(d.best) && list(d.best.t) && list(d.best.v) && d.best.t.every(isNum) && d.best.v.every(isNum) ? d.best : null;
        this.laps = this.best && Array.isArray(d.laps) ? d.laps.filter(lap) : [];
        this.n = isNum(d.n) ? d.n : this.laps.length;
    }
}

module.exports = { Laps, N, PARTS, at, crossing };
