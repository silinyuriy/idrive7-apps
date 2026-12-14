// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * The Drift page's scene: the car (driftcar.js) on the ground of a closed course, seen from behind the way it goes. The
 * ground runs under it at its real speed, the rear tyres leave marks and smoke, the headlights show where the nose points,
 * and the angle lies on the ground as light between the way the car goes and its nose, inside a whole ring round the car. Light in the
 * accent runs out from under it. Our own drawings.
 *
 *   const s = new Scene();
 *   s.step(now, d)                 d: { angle, heading, road, kmh, rear, brake } as slide.js has them (degrees, + left),
 *                                  wheels: { FL, FR, RL, RR } km/h each when the car tells them, else they roll at kmh
 *   s.draw(cv, cx, cy, o)          cx, cy: where the car stands on the page; o: { paint, colour(angle), view (degrees the
 *                                  camera stands round the car), left, right, top, bottom: what may be drawn on }
 *   s.pulse(colour)                a ring runs out over the ground (a bonus)
 *   s.reset()
 *
 * The world: metres, x to the right and y ahead of where the car first stood; an angle turns to the left. The camera is the
 * one the car's pictures were taken with, so the ground lies exactly under its wheels.
 */
function lib() { try { return require('./garage_ui'); } catch (e) { return require('../../lib/ui'); } }
function car3d() { try { return require('./garage_car3d'); } catch (e) { return require('../../lib/car3d'); } }
const REC = (function () { try { return require('./kit/record'); } catch (e) { return require('../../kit/runtime/record'); } })();
const UI = lib(), C = UI.C, RAD = Math.PI / 180;
const DC = require('./driftcar');
const L = require('./driftlight');
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const REAR_Y = -1.32, TRACK = 0.76, RING = 3.35, MARK_S = 6, MARKS = 150, PUFFS = 72, TRAIL_N = 64;
// without the pack the car's picture is the one every app has; its camera stands lower, the scene keeps this one
const CAM = { elev: 27, dist: 9, target: 0.62, pxm: 112, w: 840, h: 560 };

/* a tyre mark's ribbons, from the halo to the middle: half the width in metres, the strength, 1: the hot colour */
const TRAIL = [[0.460, 0.001], [0.414, 0.003], [0.368, 0.009], [0.322, 0.024], [0.276, 0.053], [0.230, 0.103], [0.184, 0.177], [0.138, 0.267], [0.092, 0.349], [0.046, 0.333, 1]];

/** The outline round points on the screen, in one direction. */
function hull(pts) {
    const q = pts.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]), half = (list) => {
        const h = [];
        list.forEach((p) => { while (h.length > 1 && (h[h.length - 1][0] - h[h.length - 2][0]) * (p[1] - h[h.length - 2][1]) - (h[h.length - 1][1] - h[h.length - 2][1]) * (p[0] - h[h.length - 2][0]) <= 0) h.pop(); h.push(p); });
        h.pop(); return h;
    };
    return half(q).concat(half(q.slice().reverse()));
}

/* ---------- smoke: four puffs, made once, drawn as strong as they are ---------- */
const PUFF = 96, SHAPES = 4, PUFF_ID = 0x6a20cf00;
let puffs = false;
function makePuffs() {
    if (puffs) return;
    puffs = true;
    let seed = 41;
    const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    for (let s = 0; s < SHAPES; s++) {
        // a cloud: soft balls round a middle one, then squeezed to 0..1
        const balls = [[0, 0, 0.62, 1]];
        for (let i = 0; i < 13; i++) { const a = rnd() * 6.283, d = 0.2 + rnd() * 0.36; balls.push([Math.cos(a) * d, Math.sin(a) * d, 0.2 + rnd() * 0.24, 0.35 + rnd() * 0.5]); }
        const v = new Float32Array(PUFF * PUFF);
        let top = 0;
        for (let y = 0; y < PUFF; y++) for (let x = 0; x < PUFF; x++) {
            const px = (x + 0.5) / PUFF * 2 - 1, py = (y + 0.5) / PUFF * 2 - 1, edge = clamp((1 - Math.hypot(px, py)) / 0.45, 0, 1);
            let q = 0;
            balls.forEach((b) => { const d = Math.hypot(px - b[0], py - b[1]) / b[2]; if (d < 1) { const f = 1 - d * d; q += f * f * b[3]; } });
            v[y * PUFF + x] = q * edge * edge * (3 - 2 * edge); top = Math.max(top, v[y * PUFF + x]);
        }
        const px = new Uint8Array(PUFF * PUFF * 4);
        for (let i = 0, o = 0; i < v.length; i++, o += 4) {
            const q = Math.pow(v[i] / top, 0.8), y = Math.floor(i / PUFF) / PUFF, lit = 1 - 0.3 * y;
            px[o] = 214 * q * lit; px[o + 1] = 224 * q * lit; px[o + 2] = 240 * q * lit; px[o + 3] = 255 * q;
        }
        REC.setImage(PUFF_ID + s, PUFF, PUFF, px);
    }
}

/*
 * The wheels. At speed a real one turns further from one picture to the next than the spokes are apart and would seem to stand
 * or run backwards, as in films: above SEEN degrees a second the picture turns slower than the wheel, always forwards, and the
 * rest of the speed shows as blur.
 */
const TYRE = 0.336, SEEN = 600;
const turnRate = (kmh) => kmh / 3.6 / TYRE / RAD;
const shownRate = (r) => (r < SEEN ? r : SEEN + (r - SEEN) * 0.15);
const blurOf = (kmh) => Math.min(50, turnRate(kmh) / 120);      // what a shutter open for half of a 60th sees

class Scene {
    constructor() { this.reset(); }
    reset() {
        this.t = null; this.lean = 0; this.x = 0; this.y = 0; this.psi = null; this.beta = 0; this.cam = null; this.road = 0; this.kmh = 0; this.slip = 0; this.brake = 0;
        this.marks = [[], []]; this.mark = 0; this.smoke = []; this.due = 0; this.seed = 7; this.pulses = []; this.run = 0; this.moved = 0; this.front = { kmh: 0, deg: 0 }; this.back = { kmh: 0, deg: 0 }; this.clock = 0; this.trail = [];
    }
    rnd() { this.seed = (this.seed * 16807) % 2147483647; return this.seed / 2147483647; }
    get lively() { return this.kmh > 1 || this.smoke.length > 0 || this.pulses.length > 0; }
    pulse(col) { this.pulses.push({ t: this.clock, col: col }); if (this.pulses.length > 4) this.pulses.shift(); }

    step(now, d) {
        // the time between two pictures, at most 0.5 s: at 0.1 s the car eased 2.5 times too slowly at 4 pictures a
        // second (F229); from 1 s on it is a gap, and the marks and smoke start again
        const dt = this.t === null ? 0 : clamp((now - this.t) / 1000, 0, 0.5), gap = this.t !== null && now - this.t > 1000;
        this.t = now;
        if (gap) { this.marks = [[], []]; this.smoke = []; }
        this.advance(dt, d);
    }
    advance(dt, d) {
        // the values come 20 times a second, the picture 60 times: everything eases to them
        const ease = (k) => 1 - Math.exp(-k * dt);
        this.clock += dt;
        if (this.psi === null || Math.abs(d.heading - this.psi) > 120) this.psi = d.heading;
        this.psi += (d.heading - this.psi) * ease(14);
        this.beta += (d.angle - this.beta) * ease(14);
        this.road += (d.road - this.road) * ease(12);
        this.kmh += (d.kmh - this.kmh) * ease(10);
        this.slip += ((d.rear || 0) - this.slip) * ease(10);
        this.brake += ((d.brake ? 1 : 0) - this.brake) * ease(16);
        const ws = d.wheels;
        [[this.front, 'FL', 'FR'], [this.back, 'RL', 'RR']].forEach((q) => {
            const w = q[0];
            w.kmh += ((ws ? (ws[q[1]] + ws[q[2]]) / 2 : d.kmh) - w.kmh) * ease(10);
            // never more than a third of a spoke's way between two pictures
            w.deg = (w.deg + Math.min(24, shownRate(turnRate(Math.max(0, w.kmh))) * dt)) % 360;
        });
        const way = this.psi - this.beta, v = this.kmh / 3.6, a = way * RAD;
        if (this.cam === null) this.cam = way;
        this.lean += (clamp(this.beta, -60, 60) - this.lean) * ease(3.5);
        // the camera follows the way the car goes a little late, so a change of side swings through the picture
        this.cam += (way - this.cam) * ease(5);
        this.x -= Math.sin(a) * v * dt; this.y += Math.cos(a) * v * dt; this.run += v * dt;
        this._marks(dt, v); this._smoke(dt, v, a);
        // the angle over the last seconds, for the card's trace
        const n = Math.floor(this.clock * 10), tr = this.trail;
        if (!tr.length || tr[tr.length - 1][0] !== n) { tr.push([n, this.beta]); if (tr.length > TRAIL_N) tr.shift(); }
        this.pulses = this.pulses.filter((p) => this.clock - p.t < 0.9);
    }
    /** A point of the car (metres to its right, ahead of its middle) in the world. */
    at(r, f) { const p = this.psi * RAD, c = Math.cos(p), s = Math.sin(p); return [this.x + r * c - f * s, this.y + r * s + f * c]; }
    _marks(dt, v) {
        const b = Math.abs(this.beta), want = v > 2.5 ? clamp((b - 5) / 9, 0, 1) : 0;
        // comes quickly, goes slowly: a change of side does not cut the marks
        this.mark += (want - this.mark) * (1 - Math.exp(-(want > this.mark ? 9 : 1.6) * dt));
        [-1, 1].forEach((s, i) => {
            const q = this.marks[i], last = q[q.length - 1], p = this.at(s * TRACK, REAR_Y);
            if (this.mark > 0.04) {
                const far = last && !last.end ? Math.hypot(p[0] - last.x, p[1] - last.y) : 0;
                // a point every 0.4 m, also when frames come slowly: longer pieces would fade in steps
                if (!last || last.end) q.push({ x: p[0], y: p[1], t: this.clock, k: this.mark, a: b, end: false });
                else if (far > 0.4) for (let n = Math.min(20, Math.max(1, Math.round(far / 0.45))), j = 1; j <= n; j++) {
                    const u = j / n, f = (m, w) => m + (w - m) * u;
                    q.push({ x: f(last.x, p[0]), y: f(last.y, p[1]), t: f(last.t, this.clock), k: f(last.k, this.mark), a: f(last.a, b), end: false });
                }
            }
            else if (last) last.end = true;
            while (q.length > MARKS || (q.length && this.clock - q[0].t > MARK_S)) q.shift();
        });
    }
    _smoke(dt, v, a) {
        const b = Math.abs(this.beta), k = clamp((b - 9) / 28, 0, 1) * clamp((v - 3) / 4, 0, 1) * (0.5 + 0.5 * clamp(this.slip / 30, 0, 1));
        this.due += k * 44 * dt;
        while (this.due >= 1) {
            this.due -= 1;
            const p = this.at((this.rnd() < 0.5 ? -1 : 1) * TRACK + (this.rnd() - 0.5) * 0.25, REAR_Y - 0.15 - this.rnd() * 0.25), keep = 0.5 + this.rnd() * 0.28;
            if (this.smoke.length >= PUFFS) this.smoke.shift();
            this.smoke.push({ x: p[0], y: p[1], z: 0.15, vx: -Math.sin(a) * v * keep + (this.rnd() - 0.5) * 1.7, vy: Math.cos(a) * v * keep + (this.rnd() - 0.5) * 1.7, vz: 0.35 + this.rnd() * 0.6,
                age: 0, life: 1.1 + this.rnd() * 1.1, r: 0.28 + this.rnd() * 0.2, s: (this.rnd() * SHAPES) | 0, k: 0.45 + 0.55 * k });
        }
        this.smoke.forEach((q) => {
            const f = Math.exp(-0.9 * dt);
            q.age += dt; q.vx *= f; q.vy *= f; q.vz *= Math.exp(-0.7 * dt);
            q.x += q.vx * dt; q.y += q.vy * dt; q.z += q.vz * dt;
        });
        this.smoke = this.smoke.filter((q) => q.age < q.life);
    }

    /* ---------- drawing ---------- */

    draw(cv, cx, cy, o) {
        if (this.psi === null) return;
        const K = DC.ready() ? DC.cam() : CAM, zk = cv.__zk || 1, e = K.elev * RAD, ce = Math.cos(e), se = Math.sin(e), f = K.pxm * K.dist / zk, D = K.dist;
        // in a slide the camera stands a little to the side: the car shows its flank, the marks run across the picture
        const cam = this.cam - 0.4 * this.lean + (o.view || 0), cc = Math.cos(cam * RAD), cs = Math.sin(cam * RAD), self = this;
        // a point of the world on the page: [x, y, depth], null behind the camera
        const P = (wx, wy, wz) => {
            const dx = wx - self.x, dy = wy - self.y, X = dx * cc + dy * cs, Y = dy * cc - dx * cs, h = (wz || 0) - K.target - D * se, d = (Y + D * ce) * ce - h * se;
            return d < 1.6 ? null : [cx + f * X / d, cy - f * ((Y + D * ce) * se + h * ce) / d, d];
        };
        const inside = (p) => p && p[0] > o.left && p[0] < o.right && p[1] > o.top && p[1] < o.bottom + 30;
        // towards the page's edges everything fades, so the scene has no frame
        const edge = (p) => clamp((p[0] - o.left) / 90, 0, 1) * clamp((o.right - p[0]) / 90, 0, 1) * clamp((p[1] - o.top) / 70, 0, 1) * clamp((o.bottom + 40 - p[1]) / 40, 0, 1);
        this._ground(cv, P, inside, edge);
        if (!o.small) this._beams(cv, P);         // in a small picture they would run out of its frame
        this._under(cv, P, f, o);
        this._fan(cv, P, o);
        this._drawMarks(cv, P, inside, o);
        this._pulses(cv, P, o);
        const far = [], near = [];
        this.smoke.forEach((q) => { const p = P(q.x, q.y, q.z); if (p) (p[2] > D + 0.4 ? far : near).push([p, q]); });
        // where the rear tyres burn
        if (this.mark > 0.1) [-1, 1].forEach((s) => { const a = this.at(s * TRACK, REAR_Y), p = P(a[0], a[1]); if (p) L.glow(cv, p[0], p[1], 1.05 * f / p[2], 0.62 * f / p[2], o.colour(Math.abs(this.beta)), 0.75 * this.mark); });
        this._puffs(cv, far, f, o);
        const yaw = this.psi - cam;
        this._tail(cv, P, f);
        if (!DC.draw(cv, cx, cy, yaw, { steer: this.road, brake: this.brake, paint: o.paint,
            turn: { front: [this.front.deg, blurOf(this.front.kmh)], rear: [this.back.deg, blurOf(this.back.kmh)] } })) {
            car3d().drawCar(cv, { x: cx - 230, y: cy - 110, w: 460, h: 220 }, { yaw: yaw, pitch: 70 }, { floor: false, warm: false });
        }
        this._puffs(cv, near, f, o);
    }
    _ground(cv, P, inside, edge) {
        const R = 26, st = 2, x0 = Math.ceil((this.x - R) / st) * st, y0 = Math.ceil((this.y - R) / st) * st, light = UI.look.theme === 'light', dot = light ? [30, 60, 100] : [175, 215, 255];
        // lines 4 m apart, each third one stronger, in pieces that fade
        const line = (ax, ay, bx, by, major) => {
            const n = 10;
            let a = P(ax, ay);
            for (let i = 1; i <= n; i++) {
                const b = P(ax + (bx - ax) * i / n, ay + (by - ay) * i / n);
                if (a && b && (inside(a) || inside(b))) {
                    const k = clamp(1 - ((a[2] + b[2]) / 2 - 7) / 26, 0, 1) * Math.min(edge(a), edge(b));
                    if (k > 0.03) cv.line(a[0], a[1], b[0], b[1], major ? 1.8 : 1.2, dot.concat([Math.round((major ? 60 : 24) * k)]));
                }
                a = b;
            }
        };
        for (let x = Math.ceil((this.x - R) / 4) * 4; x <= this.x + R; x += 4) line(x, this.y - R, x, this.y + R, x % 12 === 0);
        for (let y = Math.ceil((this.y - R) / 4) * 4; y <= this.y + R; y += 4) line(this.x - R, y, this.x + R, y, y % 12 === 0);
        // a stud in the middle of every square; at speed it runs out to a streak along the way the car goes
        const way = (this.psi - this.beta) * RAD, run = Math.min(2.2, this.kmh / 3.6 * 0.055), sx = -Math.sin(way) * run, sy = Math.cos(way) * run;
        for (let x = x0; x <= this.x + R; x += st) for (let y = y0; y <= this.y + R; y += st) {
            if (x % 4 === 0 || y % 4 === 0) continue;
            const p = P(x, y);
            if (!inside(p)) continue;
            const k = clamp(1 - (p[2] - 6) / 20, 0, 1) * edge(p);
            if (k < 0.05) continue;
            const w = clamp(24 / p[2], 1.2, 3.4), q = run > 0.12 ? P(x + sx, y + sy) : null;
            if (q) cv.line(p[0], p[1], q[0], q[1], w * 0.8, dot.concat([Math.round(96 * k / (1 + 0.5 * run))]));
            else cv.roundRect(p[0] - w, p[1] - w * 0.4, w * 2, w * 0.8, w * 0.4, dot.concat([Math.round(130 * k)]));
        }
    }
    /** The light from under the car: three soft pools along its length, in the accent, towards the angle's colour in a slide. */
    _under(cv, P, f, o) {
        const b = Math.abs(this.beta), col = b > 12 ? UI.mix(C.accent, o.colour(b), clamp((b - 12) / 20, 0, 0.6)) : C.accent;
        [-1.45, 0, 1.45].forEach((y) => {
            const a = this.at(0, y), p = P(a[0], a[1]);
            if (p) L.glow(cv, p[0], p[1], 2.5 * f / p[2], 1.35 * f / p[2], L.deep(col), 0.7);
        });
    }
    /** The headlights on the ground ahead of the nose, fading along their way and to their sides. */
    _beams(cv, P) {
        const light = UI.look.theme === 'light', N = 12, from = 2.6, len = 9;
        for (let w = 0; w < 4; w++) {
            const L = [], R = [];
            for (let i = 0; i <= N; i++) {
                const u = i / N, half = (0.62 + u * 2.5) * (1 - w * 0.2), a = this.at(-half, from + u * len), b = this.at(half, from + u * len), p = P(a[0], a[1]), q = P(b[0], b[1]);
                if (!p || !q) break;
                L.push(p); R.push(q);
            }
            for (let i = 0; i + 1 < L.length; i++) {
                const k = Math.pow(1 - i / N, 1.5);
                cv.fill([L[i], L[i + 1], R[i + 1], R[i]], [225, 238, 255, Math.max(1, Math.round((light ? 26 : 15) * k))]);
            }
        }
    }
    /** The tail lamps on the ground behind the car, much brighter while it brakes. */
    _tail(cv, P, f) {
        const a = this.at(0, -2.75), p = P(a[0], a[1]);
        if (p) L.glow(cv, p[0], p[1], 1.9 * f / p[2], 0.8 * f / p[2], [255, 26, 20], 0.2 + 0.7 * this.brake);
    }
    /** The angle on the ground: a scale round the car with 0 where it goes, filled up to its nose. */
    _fan(cv, P, o) {
        const way = this.psi - this.beta, b = this.beta, ab = Math.abs(b), col = o.colour(ab), ink = C.text, low = o.low || o.bottom + 30;
        const seen = (p) => (p ? clamp((p[0] - o.left - 46) / 50, 0, 1) * clamp((o.right - 46 - p[0]) / 50, 0, 1) * clamp((low - p[1]) / 40, 0, 1) : 0);
        const g = (deg, r) => { const a = deg * RAD; return P(this.x - Math.sin(a) * r, this.y + Math.cos(a) * r); };
        const arc = (from, to, r, w, c) => {
            const n = Math.max(2, Math.ceil(Math.abs(to - from) / 4)), O = [], I = [];
            for (let i = 0; i <= n; i++) { const d = way + from + (to - from) * i / n; O.push(g(d, r + w)); I.push(g(d, r)); }
            const k = O.map((p, i) => Math.min(seen(p), seen(I[i])));
            if (k.every((x) => x === 1)) { cv.fill(O.concat(I.slice().reverse()), c, true); return; }
            // near a card or the buttons it fades, piece by piece
            for (let i = 0; i < n; i++) { const a = Math.min(k[i], k[i + 1]); if (a > 0.04) cv.fill([O[i], O[i + 1], I[i + 1], I[i]], UI.withAlpha(c, a * (c.length > 3 ? c[3] / 255 : 1)), true); }
        };
        // a number the car would cut in half is left out: its body as a box on the screen, a little larger than it is
        const turn = this.psi * RAD, body = [];
        [[-0.95, -2.35, 0.2], [0.95, -2.35, 0.2], [-0.95, 2.35, 0.2], [0.95, 2.35, 0.2], [-0.75, -1.9, 1.5], [0.75, -1.9, 1.5], [-0.75, 1, 1.5], [0.75, 1, 1.5]].forEach((c) => {
            const p = P(this.x + c[0] * Math.cos(turn) - c[1] * Math.sin(turn), this.y + c[0] * Math.sin(turn) + c[1] * Math.cos(turn), c[2]);
            if (p) body.push(p);
        });
        const edge = hull(body), behind = (n) => edge.length > 2 && edge.every((p, i) => {
            const q = edge[(i + 1) % edge.length], l = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1;
            return ((q[0] - p[0]) * (n[1] - p[1]) - (q[1] - p[1]) * (n[0] - p[0])) / l > -14;
        });
        // the ring, whole: a fine line, and a fainter one inside it
        [[RING, 1.8, 0.42], [RING - 0.3, 1, 0.16]].forEach((z) => {
            let was = g(way - 180, z[0]);
            for (let d = -175; d <= 180; d += 5) { const p = g(way + d, z[0]), k = Math.min(seen(was), seen(p)); if (k > 0.05) cv.line(was[0], was[1], p[0], p[1], z[1], UI.withAlpha(ink, z[2] * k)); was = p; }
        });
        for (let d = -175; d <= 180; d += 5) {
            const big = d % 30 === 0, mid = d % 10 === 0, front = Math.abs(d) <= 90, lit = ab > 1.5 && (b > 0 ? d >= 0 && d <= b : d <= 0 && d >= b);
            if (!front && !mid) continue;
            const p = g(way + d, RING + 0.07), q = g(way + d, RING + (big ? 0.40 : mid ? 0.24 : 0.15)), k = Math.min(seen(p), seen(q));
            if (k < 0.05) continue;
            cv.line(p[0], p[1], q[0], q[1], big ? 2.6 : 1.5, lit ? UI.withAlpha(UI.mix(col, '#ffffff', 0.35), k) : UI.withAlpha(ink, (big ? 0.7 : 0.34) * (front ? 1 : 0.5) * k));
            if (big && d && front) { const n = g(way + d, RING + 0.74); if (seen(n) > 0.6 && !behind(n)) cv.text(String(Math.abs(d)), n[0], n[1] + 5, 15, lit ? col : C.soft, { align: 'center', font: 'label', literal: true }); }
        }
        if (ab > 1.5) {
            // the angle: light that gathers towards the ring, in steps too small to see
            for (let i = 0; i < 12; i++) { const r = 0.3 + 0.057 * i; arc(0, b, RING * r, RING * (1 - r), UI.withAlpha(col, 0.035 + 0.006 * i)); }
            // and runs out past it
            for (let i = 6; i > 0; i--) arc(0, b, RING, 0.19 * i, UI.withAlpha(col, 0.05));
            // its rim: a halo either side of a bright line
            for (let i = 4; i > 0; i--) arc(0, b, RING - 0.075 * i, 0.06 + 0.15 * i, UI.withAlpha(col, 0.11));
            arc(0, b, RING - 0.035, 0.11, col);
            arc(0, b, RING, 0.035, UI.mix(col, '#ffffff', 0.65));
        }
        // the nose: a white needle on the ring with its own light
        const n0 = g(this.psi, RING - 0.42), n1 = g(this.psi, RING + 0.52), n2 = g(this.psi, RING), nk = Math.min(seen(n0), seen(n1));
        if (nk > 0.05) {
            if (n2) L.glow(cv, n2[0], n2[1], 46, 30, ab > 3 ? col : C.accent, 0.8 * nk);
            cv.line(n0[0], n0[1], n1[0], n1[1], 4.5, UI.withAlpha(C.text, nk));
        }
        // the way the car goes: solid arrows that run with it, the furthest the faintest
        for (let i = 0; i < 3; i++) {
            const u = this.kmh > 1 ? (i + (this.run * 0.35) % 1) / 3 : i / 3, r = RING + 0.75 + u * 1.9, k = Math.sin(Math.PI * clamp(u, 0.08, 0.94)), a = way * RAD;
            const pt = (s, fw) => P(this.x - Math.sin(a) * (r + fw) + Math.cos(a) * s, this.y + Math.cos(a) * (r + fw) + Math.sin(a) * s);
            const q = [pt(-0.42, -0.1), pt(0, 0.34), pt(0.42, -0.1), pt(0.42, 0.12), pt(0, 0.56), pt(-0.42, 0.12)];
            const see = Math.min.apply(null, q.map(seen));
            if (see > 0.05) { cv.fill([q[0], q[1], q[4], q[5]], UI.withAlpha(C.accent, 0.95 * k * see), true); cv.fill([q[1], q[2], q[3], q[4]], UI.withAlpha(C.accent, 0.95 * k * see), true); }
        }
    }
    /*
     * The marks as light, the way OS X shades its lines (owner 2026-12-08 19:35): no edge, a wide faint halo that
     * gathers to a bright middle, hottest at the tyre and dying away behind. The renderer has no blur, so each mark is
     * a few ribbons on top of each other; each ribbon runs on where the last piece ended, so no seam shows.
     */
    _drawMarks(cv, P, inside, o) {
        const colour = o.colour;
        this.marks.forEach((q) => {
            for (let i = 0, step = 1; i < q.length - 1; i += step) {
                // close to the camera a short piece is long on the screen: one at a time there, two further away
                const d = P(q[i].x, q[i].y);
                step = d && d[2] > 11 ? 2 : 1;
                const piece = q.slice(i, i + step + 1), C0 = [], N = [];
                let ok = piece.length > 1, see = false, fade = 0;
                for (let j = 0; ok && j < piece.length; j++) {
                    // the direction from the points around this one in the whole mark, so two pieces meet at the same edge
                    const k = i + j, m = piece[j], a = k > 0 && !q[k - 1].end ? q[k - 1] : m, b = k < q.length - 1 && !m.end ? q[k + 1] : m, l = Math.hypot(b.x - a.x, b.y - a.y) || 1;
                    const p = P(m.x, m.y), n = P(m.x - (b.y - a.y) / l * 0.1, m.y + (b.x - a.x) / l * 0.1);
                    if (!p || !n || (m.end && j < piece.length - 1)) { ok = false; break; }
                    if (inside(p)) see = true;
                    fade += clamp((p[0] - o.left) / 160, 0, 1) * clamp((o.right - p[0]) / 160, 0, 1) / piece.length;
                    C0.push(p); N.push([(n[0] - p[0]) * 10, (n[1] - p[1]) * 10]);
                }
                if (!ok || !see || fade <= 0) continue;
                const m = piece[piece.length >> 1], age = (this.clock - m.t) / MARK_S, k = m.k * fade * Math.pow(clamp(1 - age, 0, 1), 1.5);
                if (k < 0.03) continue;
                const col = colour(m.a), hot = UI.mix(col, '#ffffff', 0.3 * Math.pow(clamp(1 - age * 3, 0, 1), 2));
                TRAIL.forEach((z) => {
                    const w = z[0];
                    cv.fill(C0.map((p, j) => [p[0] + N[j][0] * w, p[1] + N[j][1] * w]).concat(C0.map((p, j) => [p[0] - N[j][0] * w, p[1] - N[j][1] * w]).reverse()),
                        UI.withAlpha(z[2] ? hot : col, z[1] * k), true);
                });
            }
        });
    }
    /** A ring of light that runs out over the ground: no edge, it gathers to a fine bright line. */
    _pulses(cv, P, o) {
        const N = 64, low = o.low || o.bottom + 30;
        this.pulses.forEach((p) => {
            const u = (this.clock - p.t) / 0.9, r = RING + (1 - Math.pow(1 - u, 3)) * 1.5, w = 0.1 + 0.34 * (1 - u);
            const round = (at) => { const out = []; for (let i = 0; i <= N; i++) { const g = i / N * 6.28319; out.push(P(this.x + Math.sin(g) * at, this.y + Math.cos(g) * at)); } return out; };
            [[1, 0.12], [0.6, 0.16], [0.28, 0.22], [0.08, 0.5]].forEach((z) => {
                const a = round(r + w * z[0]), b = round(r - w * z[0]);
                const k = a.map((q, i) => (q && b[i] ? Math.round(8 * clamp((q[0] - o.left - 40) / 90, 0, 1) * clamp((o.right - 40 - q[0]) / 90, 0, 1) * clamp((low - q[1]) / 60, 0, 1)) / 8 : 0));
                // pieces as strong as each other are one shape, so no seam shows
                for (let i = 0, j; i < N; i = j) {
                    for (j = i + 1; j < N && k[j] === k[i]; j++);
                    if (k[i] > 0.05 && a[j] && b[j]) cv.fill(a.slice(i, j + 1).concat(b.slice(i, j + 1).reverse()), UI.withAlpha(p.col, z[1] * k[i] * (1 - u)), true);
                }
            });
        });
    }
    _puffs(cv, list, f, o) {
        if (!list.length) return;
        makePuffs();
        list.sort((a, b) => b[0][2] - a[0][2]);
        list.forEach((z) => {
            const p = z[0], q = z[1], u = q.age / q.life, r = (q.r + 1.5 * Math.pow(u, 0.65)) * f / p[2];
            // up close it thins out instead of covering the page
            const k = Math.min(1, u * 9) * Math.pow(1 - u, 1.4) * q.k * clamp((p[2] - 2.6) / 3, 0, 1);
            if (k < 0.05 || p[0] < o.left - 30 || p[0] > o.right + 30 || p[1] < o.top || p[1] > o.bottom + r * 0.4) return;
            UI.faded(cv, k * 0.5, () => cv.image(PUFF_ID + q.s, p[0] - r, p[1] - r, 2 * r, 2 * r));
        });
    }
}

module.exports = { Scene, RING, TRAIL_N };
