// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * Road Conditions' model: plain logic with no drawing and no car wiring, so the tests run it on a PC.
 *
 *   Tracker    fed once a second with what the car sends; keeps the last 30 minutes in memory: the outside temperature
 *              every 30 s and, every 10 s, how much the steering (or the car, sideways) moved around its average
 *   trend()    how much the outside temperature changed, and over how many minutes
 *   wind()     steady, breezy or gusty from the straight stretches of the last 2 minutes
 *   Demo       sample values: a cold evening on the motorway
 *
 * Readings sit on a fixed time grid (every 30 s, every 10 s of the clock), so a chart finds each one in its own slot.
 *
 * Node 8: no optional chaining, no object spread, no class fields.
 */
const isNum = (v) => typeof v === 'number' && isFinite(v);

const KEEP = 30 * 60000, RECENT = 2 * 60000;
const TEMP_MS = 30000, WIN = 10000;
const TREND_MIN = 10 * 60000;          // the trend needs this much time between its first and last reading
const FAST = 80;                        // km/h
const STEER = { b: 1.5, g: 3 };         // degrees: breezy from, gusty from
const LAT = { b: 0.02, g: 0.04 };       // g, where the car sends no steering angle
const PAUSE = 5000;                     // no sample for longer: the open 10 seconds are dropped

const mean = (a) => a.reduce((s, x) => s + x, 0) / a.length;
function sd(a) {
    if (a.length < 3) return null;
    const m = mean(a);
    return Math.sqrt(mean(a.map((x) => (x - m) * (x - m))));
}

/**
 * Ten seconds of samples as one point. straight: at least 80 % of the samples at 80 km/h or more, and no curve, seen
 * from the sideways acceleration (and the steering); a car that sends only the steering angle has a tighter limit.
 */
function point(w, t) {
    const fast = w.n >= 5 && w.fast >= 0.8 * w.n;
    let straight = false;
    if (fast && w.lat.length >= 3) straight = Math.abs(mean(w.lat)) < 0.06 && (w.steer.length < 3 || Math.abs(mean(w.steer)) < 10);
    else if (fast && w.steer.length >= 3) straight = Math.abs(mean(w.steer)) < 3;
    return { t: t, straight: straight, steerSd: sd(w.steer), latSd: sd(w.lat) };
}

class Tracker {
    constructor() { this.clear(); }
    clear() { this.temps = []; this.points = []; this.win = null; this.last = null; }
    /** One sample: s = { outside (°C), speed (km/h), steer (degrees), lat (g) }, each a number or null. */
    sample(now, s) {
        // the head unit's clock was set back: the kept times no longer mean anything
        if (this.last !== null && now < this.last - 2000) this.clear();
        if (this.last !== null && now - this.last > PAUSE) this.win = null;
        this.last = now;
        const slot = Math.floor(now / WIN);
        if (this.win && slot !== this.win.slot) {
            if (slot === this.win.slot + 1) this.points.push(point(this.win, slot * WIN));
            this.win = null;
        }
        if (!this.win) this.win = { slot: slot, n: 0, fast: 0, steer: [], lat: [] };
        const w = this.win;
        w.n++;
        if (isNum(s.speed) && s.speed >= FAST) w.fast++;
        if (isNum(s.steer)) w.steer.push(s.steer);
        if (isNum(s.lat)) w.lat.push(s.lat);
        const t = Math.floor(now / TEMP_MS) * TEMP_MS, lt = this.temps[this.temps.length - 1];
        if (isNum(s.outside) && (!lt || t > lt.t)) this.temps.push({ t: t, c: s.outside });
        while (this.temps.length && now - this.temps[0].t >= KEEP) this.temps.shift();
        while (this.points.length && now - this.points[0].t >= KEEP) this.points.shift();
    }
}

/**
 * The change of the outside temperature: { d (°C), min } or null: under 10 minutes of readings, none lately, or more
 * than half of them missing (the clock was set, the car slept).
 */
function trend(temps, now) {
    const l = temps.filter((x) => now - x.t < KEEP);
    if (l.length < 2) return null;
    const a = l[0], b = l[l.length - 1], span = b.t - a.t;
    if (span < TREND_MIN || now - b.t > 3 * TEMP_MS || l.length < span / TEMP_MS / 2) return null;
    return { d: b.c - a.c, min: Math.round(span / 60000) };
}

const limits = (by) => (by === 'steer' ? STEER : LAT);
const level = (v, by) => (v >= limits(by).g ? 'gusty' : v >= limits(by).b ? 'breezy' : 'calm');
const valOf = (p, by) => (by === 'steer' ? p.steerSd : p.latSd);
/** What the estimate goes by: the steering where the car sends it, else how much the car moves sideways. */
function byOf(points) { return points.some((p) => p.straight && !isNum(p.steerSd) && isNum(p.latSd)) && !points.some((p) => p.straight && isNum(p.steerSd)) ? 'lat' : 'steer'; }
const straightVals = (points, by) => points.filter((p) => p.straight).map((p) => valOf(p, by)).filter(isNum);

/** The last 2 minutes: { state: 'unknown' | 'calm' | 'breezy' | 'gusty', value (the largest), by }. */
function wind(points, now) {
    const by = byOf(points), vals = straightVals(points.filter((p) => now - p.t <= RECENT), by);
    if (!vals.length) return { state: 'unknown', value: null, by: by };
    const value = Math.max.apply(null, vals);
    return { state: level(value, by), value: value, by: by };
}
/** All of the kept minutes: how many counted, how many were gusty, the strongest. */
function windStats(points) {
    const by = byOf(points), vals = straightVals(points, by);
    return { by: by, fastMin: vals.length * WIN / 60000, gustyMin: vals.filter((v) => level(v, by) === 'gusty').length * WIN / 60000,
        worst: vals.length ? Math.max.apply(null, vals) : null };
}

/**
 * The last 30 minutes for a chart: runs of readings, each run an array of all slots with nulls around it, so a pause
 * stays a gap. list: [{ t }] on the step's grid; get(x): the number, or null to leave it out.
 */
function runs(list, now, step, get) {
    const n = KEEP / step, t1 = Math.floor(now / step) * step, out = [];
    const vals = new Array(n).fill(null);
    list.forEach((x) => { const i = n - 1 - Math.round((t1 - x.t) / step), v = get(x); if (i >= 0 && i < n && isNum(v)) vals[i] = v; });
    let cur = null;
    vals.forEach((v, i) => {
        // the slot of this very moment may not be filled yet
        if (v === null) { cur = null; return; }
        if (!cur) { cur = new Array(n).fill(null); out.push(cur); }
        cur[i] = v;
    });
    return out;
}

/** The car's day / night value (a name or its number) as true (night), false (day) or null. */
function nightOf(v) {
    const x = v && typeof v === 'object' ? v.dayNightChangeOver : v;
    const n = typeof x === 'string' ? { TAG: 1, NACHT: 2 }[x] : x;
    return n === 2 ? true : n === 1 ? false : null;
}

/* ---------- demo data (Settings, Demo data On only) ---------- */

const wob = (n) => { const x = Math.sin(n * 12.9898) * 43758.5453; return x - Math.floor(x); };
const demoTemp = (m) => 3.4 + 2.2 * Math.cos(m / 19) + 0.08 * Math.sin(m * 0.6);
function demoPoint(t) {
    const m = t / 60000, k = Math.floor(t / WIN), cy = m % 30, curve = (cy > 10 && cy < 12.5) || (cy > 25 && cy < 26);
    const gust = cy > 7 && cy < 10 ? 2.4 + 1.6 * Math.sin((cy - 7) / 3 * Math.PI) : cy > 18 && cy < 20 ? 2.1 : cy > 28.2 ? 3.3 : 0;
    const steerSd = 0.75 + 0.45 * wob(k) + gust * (0.75 + 0.4 * wob(k + 7));
    return { t: t, straight: !curve, steerSd: steerSd, latSd: steerSd * 0.012 };
}
const Demo = {
    /** A cold evening on the motorway, from the time, so it moves smoothly and is the same at the same moment. */
    values(now) {
        const v = { temps: [], points: [], speed: 112 + 6 * Math.sin(now / 7000), night: true };
        for (let t = Math.floor(now / TEMP_MS) * TEMP_MS - KEEP + TEMP_MS; t <= now; t += TEMP_MS) v.temps.push({ t: t, c: demoTemp(t / 60000) });
        for (let t = Math.floor(now / WIN) * WIN - KEEP + WIN; t <= now; t += WIN) v.points.push(demoPoint(t));
        v.outside = v.temps[v.temps.length - 1].c;
        return v;
    },
};

module.exports = { isNum, wob, KEEP, RECENT, TEMP_MS, WIN, FAST, STEER, LAT, sd, point, Tracker, trend, limits, level, valOf, wind, windStats, runs, nightOf, Demo };
