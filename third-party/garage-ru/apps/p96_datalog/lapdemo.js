// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * The lap timer's demo: a car going round an invented track of 3.4 km, slower in the corners, every lap a little
 * different. The first laps are already driven when the demo starts.
 *
 *   const d = new LapDemo(laps, t);    laps: a Laps without a file
 *   d.tick(t)                          the positions up to t
 */
const P = [[0.10, 0.62], [0.12, 0.34], [0.24, 0.16], [0.42, 0.20], [0.50, 0.36], [0.62, 0.40], [0.70, 0.22], [0.84, 0.14], [0.94, 0.30], [0.88, 0.52], [0.72, 0.60], [0.66, 0.76], [0.50, 0.88], [0.34, 0.80], [0.22, 0.86]];
const STEP = 330, SCALE = [1601, 770], N = 720, SEED = 4;
// how much slower than its best the car drives each third of the lap, lap by lap (the first once, the others again and again)
const FORM = [[1.07, 1.06, 1.06], [1.016, 1.012, 1.02], [1.004, 1.002, 1], [1.008, 0.994, 1.012], [0.99, 1.006, 1.006]];

/** The invented track as N points, metres, with the metres from its start and the speed there in m/s. */
const ROAD = (function () {
    const n = P.length, pts = [];
    for (let j = 0; j < N; j++) {
        const f = j / N * n, i = Math.floor(f), t = f - i, q = (k) => P[(i + k + n) % n], a = q(-1), b = q(0), c = q(1), d = q(2);
        const s = (m) => 0.5 * (2 * b[m] + (c[m] - a[m]) * t + (2 * a[m] - 5 * b[m] + 4 * c[m] - d[m]) * t * t + (3 * b[m] - a[m] - 3 * c[m] + d[m]) * t * t * t);
        pts.push([s(0) * SCALE[0], -s(1) * SCALE[1]]);
    }
    const g = (j) => pts[(j + N) % N], d = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]), run = [0], ds = [], v = [];
    for (let j = 0; j < N; j++) {
        ds.push(d(g(j), g(j + 1))); run.push(run[j] + ds[j]);
        // the corner's radius from three points: 1.1 g sideways, 52 m/s at most
        const a = g(j - 5), b = g(j), c = g(j + 5), area = Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])) / 2;
        v.push(Math.min(52, Math.sqrt(10.8 * (area > 0.01 ? d(a, b) * d(b, c) * d(a, c) / (4 * area) : 1e5))));
    }
    // braking 9 m/s², accelerating 3.5 m/s²; twice round, so the end meets the start
    for (let j = 2 * N; j > 0; j--) v[(j - 1) % N] = Math.min(v[(j - 1) % N], Math.sqrt(v[j % N] * v[j % N] + 18 * ds[(j - 1) % N]));
    for (let j = 0; j < 2 * N; j++) v[(j + 1) % N] = Math.min(v[(j + 1) % N], Math.sqrt(v[j % N] * v[j % N] + 7 * ds[j % N]));
    return { pts: pts, run: run, v: v, len: run[N] };
})();

class LapDemo {
    constructor(laps, t) {
        this.laps = laps; this.s = ROAD.len * 0.9; this.lap = 0;
        laps.begin(false);
        // the laps before the demo started, at their own times; then half a lap more
        let back = 0;
        const probe = { s: this.s, lap: 0 };
        while (probe.lap < SEED + 1 || probe.s < ROAD.len * 0.5) { this._step(probe, STEP); back += STEP; }
        this.t = t - back;
        this.tick(t);
    }
    _at(s) {
        s = ((s % ROAD.len) + ROAD.len) % ROAD.len;
        let a = 0, b = N;
        while (b - a > 1) { const m = (a + b) >> 1; if (ROAD.run[m] <= s) a = m; else b = m; }
        const f = (s - ROAD.run[a]) / (ROAD.run[a + 1] - ROAD.run[a]), p = ROAD.pts[a], q = ROAD.pts[(a + 1) % N];
        return { x: p[0] + (q[0] - p[0]) * f, y: p[1] + (q[1] - p[1]) * f, v: ROAD.v[a] + (ROAD.v[(a + 1) % N] - ROAD.v[a]) * f };
    }
    _step(o, ms) {
        for (let left = ms; left > 0; left -= 30) {
            const u = o.s / ROAD.len, form = FORM[o.lap ? 1 + (o.lap - 1) % (FORM.length - 1) : 0][Math.min(2, Math.floor(u * 3))];
            // faster here and slower there within a third, as a driver is
            o.kmh = this._at(o.s).v * 3.6 / form * (1 + 0.012 * Math.sin(u * 40 + o.lap * 2.1));
            o.s += o.kmh / 3.6 * Math.min(left, 30) / 1000;
            if (o.s >= ROAD.len) { o.s -= ROAD.len; o.lap++; }
        }
    }
    tick(t) {
        if (t - this.t > 600000) this.t = t - STEP;          // the app was asleep
        while (this.t + STEP <= t) {
            this.t += STEP;
            this._step(this, STEP);
            const p = this._at(this.s);
            this.laps.wall = () => this.t;
            this.laps.speed(this.t, this.kmh);
            // (a place in the Atlantic: the demo's track is nowhere)
            this.laps.position(this.t, 30 + p.y / 111194.93, -40 + p.x / (111194.93 * Math.cos(30 * Math.PI / 180)));
        }
    }
}

module.exports = { LapDemo, ROAD };
