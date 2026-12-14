// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * The car of the Drift scene (driftscene.js): real pictures of it from a chase camera, every 2.5 degrees all round, its
 * wheels on their own so they turn and the front ones steer, its tail and brake lamps on their own so they light up. One pack for every
 * app, garage_drift.bin, installed with the renderer (made by tools/car/render_drift.py and pack_drift.py).
 *
 *   DC.ready()                      the pack is there
 *   DC.cam()                        { elev, dist, target, pxm, w, h }: the camera the pictures were taken with
 *   DC.draw(cv, cx, cy, yaw, o)     cx, cy: where the camera's target lies on the page. yaw: 0 from behind, + the nose to
 *                                   the left. o: { steer (degrees, + left), brake 0..1, paint [r, g, b],
 *                                   turn: { front, rear: [degrees rolled, degrees of blur] } }.
 *                                   Returns { yaw } as drawn (a step of 2.5), or null without the pack.
 *
 * The wheels are packed blurred over a whole spoke, only the light on them; spokes() puts the spokes in, rolled as far as the
 * wheel has and blurred as its speed asks. A pack without them (an older one) leaves the wheels as they are.
 *
 * Only half a turn is packed, the other half is its mirror image. Nothing heavy happens in a frame (lib/car3d.js bake): an
 * angle is made beside the frames, two thirds of its size (softs() of them stay, the furthest goes first), the
 * nearest one there is shown until it comes, and the ones round it are made ahead, so a slide finds them ready. An angle
 * held for SHARP_MS gets its picture in full size (SHARP of them). The wheels, the spokes and the brake lamps are small and
 * change all the time: two pictures each that take turns.
 * Before (owner 2026-12-08: the animation lags): each new angle was made and sent in full size in the frame that needed it,
 * 30 MB a second in a slide, and the 270 pictures it came to were more than the 64 the renderer holds.
 */
const fs = require('fs');
const path = require('path');
const REC = (function () { try { return require('./kit/record'); } catch (e) { return require('../../kit/runtime/record'); } })();
const C3 = (function () { try { return require('./garage_car3d'); } catch (e) { return require('../../lib/car3d'); } })();
const UI = (function () { try { return require('./garage_ui'); } catch (e) { return require('../../lib/ui'); } })();

// small angles kept, and made ahead either way: 60 degrees, or 110 where the renderer holds them (lib/render.js holds())
const roomy = () => !!(UI.holds && UI.holds() >= 200), softs = () => (roomy() ? 96 : 52), ahead = () => (roomy() ? 44 : 24);
const BASE = 0x6a20d000, SHARP = 4, SHARP_MS = 120, KITS = 120, PIECE = 8192;
let PACK = null;
function pack() {
    if (PACK) return PACK;
    const files = [path.join(__dirname, 'garage_drift.bin'), '/var/opt/p96-renderd/current/garage_drift.bin',
        path.join(__dirname, '..', '..', 'renderer', 'prebuilt', 'garage_drift.bin')];
    for (const f of files) {
        try {
            const fd = fs.openSync(f, 'r'), head = Buffer.alloc(12);
            fs.readSync(fd, head, 0, 12, 0);
            if (head.toString('latin1', 0, 8) !== 'G20DRV01') { fs.closeSync(fd); continue; }
            const n = head.readUInt32LE(8), ib = Buffer.alloc(n);
            fs.readSync(fd, ib, 0, n, 12);
            PACK = { fd: fd, base: 12 + n, ix: JSON.parse(ib.toString('utf8')) };
            return PACK;
        } catch (e) { /* the next place */ }
    }
    PACK = { none: true };
    return PACK;
}
const ready = () => !pack().none;
const cam = () => pack().ix;

/** One packed picture, a step of a job. q: [offset, length, x, y, w, h]. */
function blob(q, bpp) { const P = pack(); return C3.unpack(P.fd, P.base + q[0], q[1], q[4] * bpp, bpp, () => { throw new Error('garage_drift.bin: cut off'); }); }
function mirror(src, w, h) {
    const a = new Uint32Array(src.buffer, src.byteOffset, w * h), out = new Uint32Array(w * h);
    for (let y = 0, r = 0; y < h; y++, r += w) for (let x = 0; x < w; x++) out[r + x] = a[r + w - 1 - x];
    return new Uint8Array(out.buffer);
}
/** The body in its paint: the grey render's light times the colour, its highlights staying white; the tail lamps lit. */
function* body(f, paint) {
    const px = yield* blob(f.b, 4), m = yield* blob(f.m, 1);
    for (let j = 0; j < m.length; j += PIECE) { paintPiece(px, m, j, Math.min(m.length, j + PIECE), paint); yield; }
    if (f.t) {
        const t = yield* blob(f.t, 1), q = f.t, b = f.b;
        for (let y = 0; y < q[5]; y++) for (let x = 0; x < q[4]; x++) {
            const v = t[y * q[4] + x], bx = x + q[2] - b[2], by = y + q[3] - b[3];
            if (!v || bx < 0 || by < 0 || bx >= b[4] || by >= b[5]) continue;
            const i = (by * b[4] + bx) * 4;
            px[i] = Math.min(255, px[i] + v * 0.95); px[i + 1] = Math.min(255, px[i + 1] + v * 0.1); px[i + 2] = Math.min(255, px[i + 2] + v * 0.08);
        }
    }
    return px;
}
function paintPiece(px, m, j0, j1, paint) {
    const K = 2.15 / 255, pr = paint[0] * K, pg = paint[1] * K, pb = paint[2] * K;
    for (let j = j0, i = j0 * 4; j < j1; j++, i += 4) {
        const k = m[j];
        if (!k) continue;
        let l = 0.3 * px[i] + 0.59 * px[i + 1] + 0.11 * px[i + 2];
        // the planes between the lit edges deeper, as polished paint at night
        if (l < 150) l *= 0.5 + l / 300;
        let hl = (l - 150) / 105;
        hl = hl <= 0 ? 0 : hl * hl;
        const kf = k / 255, add = l * hl * 0.8;
        px[i] += (Math.min(255, l * pr * (1 - hl) + add + l * hl * 0.2) - px[i]) * kf;
        px[i + 1] += (Math.min(255, l * pg * (1 - hl) + add + l * hl * 0.2) - px[i + 1]) * kf;
        px[i + 2] += (Math.min(255, l * pb * (1 - hl) + add + l * hl * 0.2) - px[i + 2]) * kf;
    }
}
/** src at two thirds: every three pixels become two, each the mean of what lies under it. Returns { w, h, px }. */
function* shrink(src, sw, sh) {
    const nx = Math.ceil(sw / 3), ny = Math.ceil(sh / 3), w = nx * 2, h = ny * 2, px = new Uint8Array(w * h * 4);
    for (let y = 0; y < ny; y += 8) { shrinkRows(src, sw, sh, nx, w, px, y, Math.min(ny, y + 8)); yield; }
    return { w: w, h: h, px: px };
}
function shrinkRows(src, sw, sh, nx, w, px, from, to) {
    for (let y = from; y < to; y++) for (let k = 0; k < 2; k++) {
        // two parts of the outer row, one of the middle one
        const y0 = y * 3 + (k ? 2 : 0), y1 = y * 3 + 1;
        if (y0 >= sh && y1 >= sh) continue;
        const a = y0 < sh ? y0 * sw * 4 : -1, b = y1 < sh ? y1 * sw * 4 : -1;
        let o = (y * 2 + k) * w * 4;
        for (let x = 0; x < nx; x++) {
            const i0 = x * 12, in1 = x * 3 + 1 < sw, in2 = x * 3 + 2 < sw;
            for (let c = 0; c < 4; c++, o++) {
                const p = a >= 0 ? a + i0 + c : -1, q = b >= 0 ? b + i0 + c : -1;
                const l = (p >= 0 ? 2 * src[p] : 0) + (q >= 0 ? src[q] : 0), m = in1 ? (p >= 0 ? 2 * src[p + 4] : 0) + (q >= 0 ? src[q + 4] : 0) : 0, r = in2 ? (p >= 0 ? 2 * src[p + 8] : 0) + (q >= 0 ? src[q + 8] : 0) : 0;
                px[o] = (2 * l + m) / 9; px[o + 4] = (2 * r + m) / 9;
            }
            o += 4;
        }
    }
}
/** Light as a picture: no cover, only colour added to what is under it. */
function* glow(q, rgb) {
    const g = yield* blob(q, 1), out = new Uint8Array(g.length * 4);
    for (let j = 0, i = 0; j < g.length; j++, i += 4) { out[i] = g[j] * rgb[0]; out[i + 1] = g[j] * rgb[1]; out[i + 2] = g[j] * rgb[2]; }
    return out;
}

/* ---------- the pictures ---------- */
// key -> { id, w, h (pixels), x, y, dw, dh (where, in the full size) }, the one used longest ago first
const soft = new Map(), sharp = new Map(), kits = new Map();
let nextId = BASE;
const freeIds = [];
function hold(map, most, key, it, px) {
    if (map.has(key)) return map.get(key);
    while (map.size >= most) {
        // the small ones: the one furthest from where the car turns about, so the ones made ahead stay
        let k = map.keys().next().value;
        if (map === soft) { let far = -1; map.forEach((v, q) => { const d = farOff(q, key); if (d > far) { far = d; k = q; } }); }
        freeIds.push(map.get(k).id); map.delete(k);
    }
    it.id = freeIds.length ? freeIds.shift() : nextId++;
    map.set(key, it);
    REC.setImage(it.id, it.w, it.h, px);
    return it;
}
function use(map, key) { const it = map.get(key); if (it) { map.delete(key); map.set(key, it); } return it; }
/** One of the two pictures of a part (a wheel, its spokes, the lamps) with what key says in it. */
const pairs = new Map();
function pairOf(part, key, it, make) {
    let p = pairs.get(part);
    if (!p) { p = [{ id: nextId++, key: null }, { id: nextId++, key: null }]; pairs.set(part, p); }
    if (p[0].key !== key) { p.reverse(); if (p[0].key !== key) { p[0].key = key; REC.setImage(p[0].id, it.w, it.h, make()); } }
    it.id = p[0].id;
    return it;
}

/** The frame of a yaw in steps: { f, flip }. */
function frameOf(i) {
    const ix = pack().ix, half = ix.frames.length - 1, n = half * 2, j = ((i % n) + n) % n;
    return j <= half ? { f: ix.frames[j], flip: false, j: j } : { f: ix.frames[n - j], flip: true, j: j };
}
const placed = (q, flip) => ({ w: q[4], h: q[5], x: flip ? pack().ix.w - q[2] - q[4] : q[2], y: q[3], dw: q[4], dh: q[5] });
const about = { i: 0 };       // the angle the window of small pictures lies round (ahead() either way)
const apart = (a, b) => { const n = (pack().ix.frames.length - 1) * 2, d = (((a - b) % n) + n) % n; return Math.min(d, n - d); };
/** How far the picture of key q is from that angle; in another paint than like: furthest of all. */
function farOff(q, like) { const c = q.indexOf('|'); return q.slice(c) !== like.slice(like.indexOf('|')) ? 1e6 : apart(Number(q.slice(0, c)), about.i); }
const keyOf = (i, paint) => frameOf(i).j + '|' + paint.join();
let last = { key: null, px: null };         // the body made last: the sharp one often follows the soft one
function* bodyOf(h, paint) {
    const key = h + '|' + paint.join();
    if (last.key === key) return last.px;
    const px = yield* body(pack().ix.frames[h], paint);
    last = { key: key, px: px };
    return px;
}
/** An angle of the packed half and its mirror image, both small, and its rear wheels; its front ones as the car steers now. */
function* softJob(h, paint) {
    const ix = pack().ix, f = ix.frames[h], half = ix.frames.length - 1, q = f.b;
    // (the first one of all without its wheels: draw() asks for those once the body is on show)
    if (soft.size) {
        yield* kitJob('r' + h, f.r, 0, ix.axles[1], h);
        const s = steerOf(h, steering);
        yield* kitJob('w' + h + '|' + s, f.w[s], ix.steers[s], ix.axles[0], h);
    }
    const z = yield* shrink(yield* bodyOf(h, paint), q[4], q[5]), dw = z.w * 1.5, dh = z.h * 1.5, out = [];
    out.push([h, { w: z.w, h: z.h, x: q[2], y: q[3], dw: dw, dh: dh }, z.px]);
    if (h > 0 && h < half) { yield; out.push([2 * half - h, { w: z.w, h: z.h, x: ix.w - q[2] - dw, y: q[3], dw: dw, dh: dh }, mirror(z.px, z.w, z.h)]); }
    return out;
}
const failed = (e) => { if (!C3.bake.live()) throw e; PACK = { none: true, why: e.message }; C3.bake.wake(); };
function askSoft(i, paint, front, then) {
    const ix = pack().ix, half = ix.frames.length - 1, j = frameOf(i).j, h = j <= half ? j : 2 * half - j;
    C3.bake.ask('drift' + h + '|' + paint.join(), () => softJob(h, paint), (out) => {
        // the mirror image only where the car may turn to soon
        out.forEach((z) => { if (z[0] === j || apart(z[0], about.i) <= ahead()) hold(soft, softs(), z[0] + '|' + paint.join(), z[1], z[2]); });
        if (then) then();
    }, front, failed);
}
function askSharp(i, paint) {
    const F = frameOf(i), half = pack().ix.frames.length - 1, h = F.flip ? 2 * half - F.j : F.j, it = placed(F.f.b, F.flip);
    C3.bake.ask('driftsharp', function* () { const px = yield* bodyOf(h, paint); yield; return F.flip ? mirror(px, it.w, it.h) : new Uint8Array(px); },
        (px) => { const b = hold(sharp, SHARP, keyOf(i, paint), it, px); UI.upload(b.id); C3.bake.wake(); }, false, failed);
}
let warming = null;         // { i, paint, at }: the angles round i (about.i) are being made, one after the other, while the page is drawn
function warm(w) {
    for (let a = 0; a <= ahead(); a++) for (const d of a ? [a, -a] : [0]) {
        if (soft.has(keyOf(w.i + d, w.paint))) continue;
        askSoft(w.i + d, w.paint, false, () => {
            if (!C3.bake.live()) return;
            if (warming === w && Date.now() - w.at < 2000) warm(w); else if (warming === w) warming = null;
        });
        return;
    }
    w.done = true;
}

/* ---------- the spokes ---------- */
const RAD = Math.PI / 180, BLURS = [2, 8, 18, 32, 50], GAIN = 2.8, ROLL = 48;
let GAINS = null;
/** For each blur: how much brighter or darker than the blurred wheel, by radius and angle (one spoke wide). */
function* gains() {
    if (GAINS) return GAINS;
    const ix = pack().ix.rim, q = ix.p, A = q[4], R = q[5], t = yield* blob(q, 1), wide = 360 / ix.n, tab = [];
    for (const deg of BLURS) {
        const half = Math.max(1, Math.round(deg / wide * A / 2)), out = new Float32Array(A * R);
        for (let r = 0; r < R; r++) {
            let mean = 0;
            const lin = (a) => { const v = t[r * A + ((a % A) + A) % A] / 255; return v * v; };
            for (let a = 0; a < A; a++) mean += lin(a) / A;
            for (let a = 0; a < A; a++) {
                let s = 0;
                for (let k = -half; k <= half; k++) s += lin(a + k);
                out[r * A + a] = Math.min(GAIN, Math.pow(s / (2 * half + 1) / Math.max(1e-4, mean), 1 / 2.2));
            }
            yield;
        }
        tab.push(out);
    }
    GAINS = { A: A, R: R, tab: tab };
    return GAINS;
}
/**
 * Where the face of one wheel lies in its axle's picture q: the pixels, and for each its radius and angle on the rim. The same
 * camera as the render, turned round: from the pixel along its ray to the wheel's face. side -1 left, 1 right; steer in degrees.
 */
function* spotsOf(q, px, yaw, steer, axleY, side) {
    const ix = pack().ix, g = yield* gains(), rim = ix.rim, e = ix.elev * RAD, ce = Math.cos(e), se = Math.sin(e), f = ix.pxm * ix.dist, D = ix.dist;
    const cy = Math.cos(yaw * RAD), sy = Math.sin(yaw * RAD), cs = Math.cos(steer * RAD), ss = Math.sin(steer * RAD), hx = side * ix.track;
    // a direction or a point of the world, in the wheel's own directions
    const toWheel = (x, y, at) => { const a = x * cy + y * sy - (at ? hx : 0), b = y * cy - x * sy - (at ? axleY : 0); return [a * cs + b * ss, b * cs - a * ss]; };
    const o = toWheel(0, -D * ce, true), oz = ix.target + D * se - ix.hub;
    let it = { n: 0 };
    if (o[0] * side > 0.15) {
        // the hub on the picture, and a box round it
        const X = hx * cy - axleY * sy, Y = hx * sy + axleY * cy, h = ix.hub - ix.target - D * se, d = (Y + D * ce) * ce - h * se, half = Math.ceil(rim.r * 1.25 * f / d);
        const mx = ix.w / 2 + f * X / d - q[2], my = ix.h / 2 - f * ((Y + D * ce) * se + h * ce) / d - q[3];
        const x0 = Math.max(0, Math.floor(mx - half)), x1 = Math.min(q[4], Math.ceil(mx + half)), y0 = Math.max(0, Math.floor(my - half)), y1 = Math.min(q[5], Math.ceil(my + half));
        if (x1 > x0 && y1 > y0) {
            const w = x1 - x0, hh = y1 - y0, at = new Int32Array(w * hh), ring = new Int32Array(w * hh), ang = new Uint16Array(w * hh), base = new Uint8Array(w * hh * 4);
            let n = 0;
            for (let y = y0; y < y1; y++) { if (!(y & 7)) yield; for (let x = x0; x < x1; x++) {
                const s = (y * q[4] + x) * 4;
                if (!px[s + 3]) continue;
                const a = (x + q[2] + 0.5 - ix.w / 2) / f, b = -(y + q[3] + 0.5 - ix.h / 2) / f, v = toWheel(a, ce + b * se, false), vz = b * ce - se;
                let r = rim.r * 0.6, wy = 0, wz = 0;
                for (let k = 0; k < 3; k++) {
                    const u = Math.min(15.99, r / rim.r * 16), i = u | 0, deep = rim.deep[i] + (rim.deep[i + 1] - rim.deep[i]) * (u - i), t = (side * deep - o[0]) / v[0];
                    wy = o[1] + v[1] * t; wz = oz + vz * t; r = Math.sqrt(wy * wy + wz * wz);
                }
                if (r >= rim.r) continue;
                const turn = Math.atan2(wz, wy) / (2 * Math.PI) * rim.n, c = turn - Math.floor(turn), j = (y - y0) * w + x - x0;
                at[n] = j * 4; ring[n] = Math.min(g.R - 1, (r / rim.r * g.R) | 0) * g.A; ang[n] = Math.min(g.A - 1, (c * g.A) | 0); n++;
                base[j * 4] = px[s]; base[j * 4 + 1] = px[s + 1]; base[j * 4 + 2] = px[s + 2]; base[j * 4 + 3] = px[s + 3];
            } }
            it = { n: n, q: [0, 0, q[2] + x0, q[3] + y0, w, hh], at: at, ring: ring, ang: ang, base: base };
        }
    }
    return it;
}
/** An axle of a packed angle: its picture and where the faces of its wheels lie, kept as key. */
function* kitJob(key, q, steer, axleY, h) {
    if (kits.has(key)) return;
    const it = { q: q, px: null, side: [null, null] };
    if (q) {
        it.px = yield* blob(q, 4);
        if (pack().ix.rim) for (let s = 0; s < 2; s++) it.side[s] = yield* spotsOf(q, it.px, h * pack().ix.step, steer, axleY, s ? 1 : -1);
    }
    while (kits.size >= KITS) kits.delete(kits.keys().next().value);
    kits.set(key, it);
}
let steering = 0;           // degrees, + left, as the car steers now
/** The packed steering nearest to st (the mirror image steers the other way, so st is turned round for it). */
function steerOf(h, st) { const a = pack().ix.steers; let s = 0; for (let q = 1; q < a.length; q++) if (Math.abs(a[q] - st) < Math.abs(a[s] - st)) s = q; return s; }
/** The face of a wheel with its spokes: step of ROLL rolled, blur one of BLURS. */
function spokes(it, step, blur) {
    const g = GAINS, tab = g.tab[blur], out = new Uint8Array(it.base), off = Math.round(step / ROLL * g.A);
    for (let i = 0; i < it.n; i++) {
        const j = it.at[i], k = tab[it.ring[i] + (it.ang[i] + off) % g.A], a = out[j + 3];
        out[j] = Math.min(a, out[j] * k); out[j + 1] = Math.min(a, out[j + 1] * k); out[j + 2] = Math.min(a, out[j + 2] * k);
    }
    return out;
}

/** A pack that cannot be read (cut off, broken) is no pack: the page goes on with the other drawing. */
function draw(cv, cx, cy, yaw, o) {
    if (!ready()) return null;
    try { return drawCar(cv, cx, cy, yaw, o); } catch (e) { PACK = { none: true, why: e.message }; return null; }
}
const now = { i: null, since: 0 };
/** The angle there is a picture of, the nearest to i. */
function nearest(i, paint) {
    const n = (pack().ix.frames.length - 1) * 2;
    for (let a = 0; a <= n / 2; a++) for (const d of a ? [a, -a] : [0]) if (soft.has(keyOf(i + d, paint))) return i + d;
    return null;
}
function drawCar(cv, cx, cy, yaw, o) {
    const ix = pack().ix, k = cv.__zk || 1, want = Math.round(yaw / ix.step), paint = o.paint, t = Date.now(), half = ix.frames.length - 1;
    // on whole screen pixels: the renderer draws a full size picture pixel for pixel
    const zy = cv.__zy || 0, left = Math.round(cx * k - ix.w / 2), top = Math.round(zy + (cy - zy) * k - ix.h / 2);
    const put = (it) => cv.image(it.id, (left + it.x) / k, zy + (top + it.y - zy) / k, it.dw / k, it.dh / k);
    steering = frameOf(want).flip ? -(o.steer || 0) : o.steer || 0;
    if (now.i !== want) { now.i = want; now.since = t; }
    // a slide swings to both sides of where the car goes: the window stays until the car leaves it
    if (apart(want, about.i) > ahead() - 6) about.i = want;
    const there = soft.has(keyOf(want, paint));
    if (!there) askSoft(want, paint, true, C3.bake.wake);
    const i = nearest(want, paint);
    const lit = C3.arrive('drift', i !== null);
    if (i === null) return { yaw: want * ix.step };          // the first one is on its way
    C3.shade(cv, lit, () => {
        const F = frameOf(i), h = F.flip ? 2 * half - F.j : F.j, key = keyOf(i, paint);
        if (!sharp.has(key) && i === want && (t - now.since >= SHARP_MS || !C3.bake.live())) askSharp(i, paint);
        const small = use(soft, key);
        put(use(sharp, key) || small);
        // an axle: its wheels, then the spokes of the one whose face is in sight, rolled forwards (the picture's angle grows with it)
        const axle = (name, kit, turn) => {
            if (!kit || !kit.q) return;
            const q = kit.q, part = name[0], flip = F.flip, at = name + (flip ? 'm' : '');
            put(pairOf(part, at, placed(q, flip), () => (flip ? mirror(kit.px, q[4], q[5]) : kit.px)));
            if (!ix.rim || !turn) return;
            const one = 360 / ix.rim.n, step = Math.floor(((turn[0] % one) + one) % one / one * ROLL) % ROLL;
            let b = 0;
            for (let n = 1; n < BLURS.length; n++) if (Math.abs(BLURS[n] - turn[1]) < Math.abs(BLURS[b] - turn[1])) b = n;
            kit.side.forEach((it, side) => {
                if (!it || !it.n) return;
                put(pairOf(part + side, at + '|' + step + '|' + b, placed(it.q, flip), () => { const px = spokes(it, step, b); return flip ? mirror(px, it.q[4], it.q[5]) : px; }));
            });
        };
        const turn = o.turn || { front: [0, 0], rear: [0, 0] }, st = F.flip ? -(o.steer || 0) : o.steer || 0, s = steerOf(h, st);
        const rear = 'r' + h, name = (n) => 'w' + h + '|' + n;
        // wheels steered otherwise stand in until these are made
        if (!kits.has(rear)) C3.bake.ask('kit' + rear, () => kitJob(rear, F.f.r, 0, ix.axles[1], h), C3.bake.wake, true, failed);
        if (!kits.has(name(s))) C3.bake.ask('kit' + name(s), () => kitJob(name(s), F.f.w[s], ix.steers[s], ix.axles[0], h), C3.bake.wake, true, failed);
        let front = null;
        for (let a = 0; a < ix.steers.length && front === null; a++) for (const d of [a, -a]) if (front === null && kits.has(name(s + d))) front = name(s + d);
        axle(rear, use(kits, rear), turn.rear);
        if (front) axle(front, use(kits, front), turn.front);
        if (o.brake > 0.3 && F.f.k) {
            const q = F.f.k, kk = 'k' + h;
            if (!kits.has(kk)) C3.bake.ask('kit' + kk, function* () { const px = yield* glow(q, [1, 0.16, 0.12]); kits.set(kk, { q: q, px: px, side: [null, null] }); }, C3.bake.wake, true, failed);
            const kit = use(kits, kk);
            if (kit) put(pairOf('k', kk + (F.flip ? 'm' : ''), placed(q, F.flip), () => (F.flip ? mirror(kit.px, q[4], q[5]) : kit.px)));
        }
    });
    // the angles round this one ahead
    if (there || C3.bake.live()) {
        let w = warming;
        if (!w || w.paint.join() !== paint.join() || !C3.bake.live()) w = warming = { i: about.i, paint: paint, start: true };
        if (w.i !== about.i) { w.i = about.i; if (w.done) { w.done = false; w.start = true; } }
        w.at = t;
        if (w.start) { w.start = false; warm(w); }
        // the next ones either way are with the renderer before the car gets there
        for (let a = 1, n = 0; a <= 4 && n < 1; a++) for (const d of [a, -a]) { const it = soft.get(keyOf(want + d, paint)); if (it && UI.upload(it.id)) n++; }
    }
    return { yaw: i * ix.step };
}

module.exports = { ready, cam, draw, frameOf };
