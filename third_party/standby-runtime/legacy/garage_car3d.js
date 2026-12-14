// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * car3d.js - the car as BMW Operating System X shows its cars (the owner's reference photos, 2026-12-01: a real car
 * on a glowing floor, never a line drawing, and every model turns with a finger; "pravis model da izgleda kao bmw
 * g20, samo bez logoa, stavis samo krug").
 *
 * The car is a real G20 rendered in Blender (tools/car/render.py, model credit in NOTICE) from 72 sides, every 5
 * degrees, from 14 degrees up (side), and from straight above (top); the roundels are plain circles.
 * tools/pack_car.py packs the frames into garage_car.bin (renderer/prebuilt/), each set cut to one size, premultiplied
 * RGBA, with where the lamps, hubs and the exhaust land on every frame. Only the frame on show is unpacked and sent:
 * one picture per size, overwritten as the car turns (the renderer then only replaces its pixels). The frames carry
 * a mask of the paint and the light of each lamp cluster (left and right headlamp and tail lamp, the exhaust tips),
 * so the colour and the lamps are mixed in here, before the picture is sent.
 *
 *   drawCar(cv, box, view, opts)     view = { yaw, pitch } in degrees (pitch below 35: from above); opts:
 *       colour   the paint, rgb (default: the theme's accent, deepened; owner 2026-12-01 20:24 "boja modela ... moze
 *                da prati temu"). The render's paint is grey and comes with its mask, so any colour keeps its shading
 *       lamps    { fn: rgb or rgba } lamps lit (high, fog, parkL/R, cornL/R, indL/R, brake, reverse, rearFog): the
 *                lamp cluster's own rendered light, in that colour, plus a soft bloom
 *       tips     rgba: the exhaust tips lit from inside (Exhaust: the flap open)
 *       lit      { group: rgba } groups lit as they are (cabin: its ambient regions)
 *       cabin    the cabin from above with the roof cut away, nose left
 *       floor    the floor's glow, rgb (default cyan); false: none
 *       tyres    { FL, FR, RL, RR: rgb } a glow at each wheel in that colour (Health, Datalog)
 *       mark     [[point name, rgb, alpha]] a glow on a named point (see POINTS), e.g. ['exhaust', [80, 220, 255]]
 *       size     'L' or 'S' (default: the one that fits box)
 *       fit      fill the box (the picture made bigger, up to a third, or smaller); without it only made smaller
 *       up       with pitch under 35: the car from above with its nose up (a tall picture); cabin: its roof off
 *       oneRearFog  only the left rear fog lit (the European rule)
 *   Returns { x, y, w, h, at(name) } where the car was drawn and where a named point is (null when hidden).
 *   Turner()                         a finger turns it, it carries on and settles (see Turner)
 *
 * yaw 0 shows the car from behind; a larger yaw turns its nose to the left of the screen.
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const REC = (function () { try { return require('./kit/record'); } catch (e) { return require('../kit/runtime/record'); } })();

const BLUE = [46, 92, 214];
// named points: rendered objects of the model (meta.json) by what they are
const POINTS = {
    headL: ['headlight_l'], headR: ['headlight_r'], tailL: ['taillight_l', 'taillight_l.001'], tailR: ['taillight_r', 'taillight_r.001'],
    indFL: ['indicator_lf'], indFR: ['indicator_rf'], indRL: ['indicator_lr'], indRR: ['indicator_rr'],
    brakeL: ['brakelight_l'], brakeR: ['brakelight_r'], brakeM: ['brakelight_m'], revL: ['reversinglight_l'], revR: ['reversinglight_r'],
    fogL: ['extralight_1'], fogR: ['extralight_2'], drl: ['daylight1'], exhaust: ['misc_b'],
    lowL: ['headlight_l'], lowR: ['headlight_r'], highL: ['headlight_l'], highR: ['headlight_r'], drlL: ['headlight_l'], drlR: ['headlight_r'], boot: ['boot'], bonnet: ['bonnet'],
    FL: ['hub_lf'], FR: ['hub_rf'], RL: ['hub_lr'], RR: ['hub_rr'], ground: ['ground'],
};
// lamp functions (as the Lights app names them) on those points; the rear of a parking pair glows red
// lamp functions (as the Lights app names them) on the model's own lamps, each side apart (owner 2026-12-01 22:07: the DRL
// icons, the low beam projector, the high beam, the indicator strip, the rear L, brake, reverse, each where the car has it)
const LAMPS = {
    // each function only the lamps it switches on the car (owner 2026-12-02 00:20: a show lit every light): the high
    // beam its own units, the fog lights their own (fogF*: the M Sport bumper's outer intakes; fogR*: the inner tail
    // light on the boot lid, owner 2026-12-02 00:30; their passes come with the next render; until then
    // OLD_GROUP stands in), the rear fog never the reversing lights
    high: ['highL', 'highR'], low: ['lowL', 'lowR'], drl: ['drlL', 'drlR'], parkL: ['drlL', 'tailL'], parkR: ['drlR', 'tailR'],
    cornL: ['lowL'], cornR: ['lowR'], fog: ['fogFL', 'fogFR'],
    indL: ['indFL', 'indRL'], indR: ['indFR', 'indRR'], brake: ['brakeL', 'brakeR', 'brakeM', 'tailL', 'tailR'], reverse: ['revL', 'revR'], rearFog: ['fogRL', 'fogRR'],
};
// the lamps of each function as points of the model (o.dots, the 2D drawing's way): the side lamps of a parking pair,
// front and rear; the indicator front and rear on its side; fogL / fogR worked out under the headlights (dotAt)
const DOTS = { high: ['extralight_1', 'extralight_2'], cornL: ['headlight_l'], cornR: ['headlight_r'], fog: ['fogL', 'fogR'],
    parkL: ['headlight_l', 'taillight_l'], parkR: ['headlight_r', 'taillight_r'], indL: ['indicator_lf', 'indicator_lr'], indR: ['indicator_rf', 'indicator_rr'],
    brake: ['brakelight_l', 'brakelight_r'], reverse: ['reversinglight_l', 'reversinglight_r'], rearFog: ['taillight_l.001'] };
// the third brake light sits on the roof's edge, which the see-through cabin cuts away: shown only on the whole car
const DOTS_ROOF = { brake: ['brakelight_m'] };
const REAR = { tailL: 1, tailR: 1, brakeL: 1, brakeR: 1, brakeM: 1, revL: 0, revR: 0, fogRL: 1, fogRR: 1 };
// each lamp is its own rendered pass (tools/car/render.py LAMPS2); a pack from before them has one pass per cluster
const GROUP_OF = { lowL: 'lowL', lowR: 'lowR', highL: 'highL', highR: 'highR', drlL: 'drlL', drlR: 'drlR', indFL: 'indFL', indFR: 'indFR',
    tailL: 'tailL', tailR: 'tailR', indRL: 'indRL', indRR: 'indRR', brakeL: 'brakeL', brakeR: 'brakeR', brakeM: 'brakeM', revL: 'revL', revR: 'revR',
    headL: 'lowL', headR: 'lowR', fogL: 'lowL', fogR: 'lowR', fogFL: 'fogFL', fogFR: 'fogFR', fogRL: 'fogRL', fogRR: 'fogRR' };
const OLD_GROUP = { lowL: 'headL', lowR: 'headR', highL: 'headL', highR: 'headR', drlL: 'headL', drlR: 'headR', indFL: 'headL', indFR: 'headR',
    indRL: 'tailL', indRR: 'tailR', brakeL: 'tailL', brakeR: 'tailR', brakeM: 'tailL', revL: 'tailL', revR: 'tailR',
    fogFL: 'lowL', fogFR: 'lowR', fogRL: 'tailL', fogRR: 'tailR' };
/**
 * The car's paint from the theme: the accent's hue as a deep metallic (a car in the accent's own light colour looks
 * washed out; OS X paints its car a rich blue). Light theme: a little lighter.
 */
// a paint's own colour through the render's light comes out lighter: the table's colours scaled to land near it
const PAINT_K = 0.62;
function themePaint() {
    let C = null, light = false;
    try { const U = require('./garage_ui'); C = U.C; light = U.look && U.look.theme === 'light'; } catch (e) { try { const U = require('./ui'); C = U.C; light = U.look && U.look.theme === 'light'; } catch (e2) { C = null; } }
    // the car's own paint when Settings names its code (lib/paints.js)
    try { const U = (function () { try { return require('./garage_ui'); } catch (e) { return require('./ui'); } })(); if (U.look && U.look.carPaint) return U.look.carPaint.map((v) => Math.round(v * PAINT_K)); } catch (e) { /* no ui */ }
    const hex = C && typeof C.accent === 'string' ? C.accent : '#2e5cd6';
    const n = parseInt(hex.slice(1), 16), r = ((n >> 16) & 255) / 255, g = ((n >> 8) & 255) / 255, b = (n & 255) / 255;
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
    let h = 0;
    if (d) h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
    h = (h * 60 + 360) % 360;
    // cyan accents (OS X's own) give BMW's blue: the hue pulled towards 215
    if (h > 170 && h < 205) h = 212;
    const S = 0.82, V = light ? 0.7 : 0.62, c = V * S, x = c * (1 - Math.abs(((h / 60) % 2) - 1)), m = V - c;
    const [rr, gg, bb] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
    return [Math.round((rr + m) * 255), Math.round((gg + m) * 255), Math.round((bb + m) * 255)];
}
let PACK = null;
// why the pack did not load, one line per place tried (packTrouble; the apps log it, so a car's report shows it)
const TROUBLE = [];
function pack() {
    if (PACK) return PACK;
    // beside the app (the emulator and old packages), then the one copy p96-renderd installs for every app on the car
    // (owner 2026-12-03: the copy inside each app package never reached the car), then the repo
    const files = [path.join(__dirname, 'garage_car.bin'), '/var/opt/p96-renderd/current/garage_car.bin',
        path.join(__dirname, '..', 'renderer', 'prebuilt', 'garage_car.bin')];
    for (const f of files) {
        try {
            const fd = fs.openSync(f, 'r'), head = Buffer.alloc(12);
            fs.readSync(fd, head, 0, 12, 0);
            if (head.toString('latin1', 0, 8) !== 'G20CAR04') { fs.closeSync(fd); TROUBLE.push(f + ': not a car pack'); continue; }
            const n = head.readUInt32LE(8), ib = Buffer.alloc(n);
            fs.readSync(fd, ib, 0, n, 12);
            TROUBLE.length = 0;
            PACK = { fd: fd, base: 12 + n, index: JSON.parse(ib.toString('utf8')), cache: new Map() };
            return PACK;
        } catch (e) { TROUBLE.push(f + ': ' + (e && e.code ? e.code : e && e.message ? e.message : e)); }
    }
    PACK = { none: true };
    return PACK;
}
/**
 * Premultiplied RGBA from sw x sh to dw x dh: each new pixel the average of the old ones under it (smaller), or blended
 * from its four neighbours (bigger), so edges stay smooth at any size.
 */
function resize(src, sw, sh, dw, dh) {
    const out = new Uint8Array(dw * dh * 4), fx = sw / dw, fy = sh / dh;
    if (fx >= 1 && fy >= 1) {
        for (let y = 0; y < dh; y++) {
            const y0 = Math.floor(y * fy), y1 = Math.max(y0 + 1, Math.floor((y + 1) * fy));
            for (let x = 0; x < dw; x++) {
                const x0 = Math.floor(x * fx), x1 = Math.max(x0 + 1, Math.floor((x + 1) * fx));
                let r = 0, g = 0, b = 0, a = 0;
                for (let yy = y0; yy < y1; yy++) for (let xx = x0, i = (yy * sw + x0) * 4; xx < x1; xx++, i += 4) { r += src[i]; g += src[i + 1]; b += src[i + 2]; a += src[i + 3]; }
                const n = (y1 - y0) * (x1 - x0), o = (y * dw + x) * 4;
                out[o] = r / n; out[o + 1] = g / n; out[o + 2] = b / n; out[o + 3] = a / n;
            }
        }
        return out;
    }
    for (let y = 0; y < dh; y++) {
        const sy = Math.min(sh - 1.001, Math.max(0, (y + 0.5) * fy - 0.5)), y0 = Math.floor(sy), ty = sy - y0;
        for (let x = 0; x < dw; x++) {
            const sx = Math.min(sw - 1.001, Math.max(0, (x + 0.5) * fx - 0.5)), x0 = Math.floor(sx), tx = sx - x0;
            const i00 = (y0 * sw + x0) * 4, i01 = i00 + 4, i10 = i00 + sw * 4, i11 = i10 + 4, o = (y * dw + x) * 4;
            for (let c = 0; c < 4; c++) out[o + c] = (src[i00 + c] * (1 - tx) + src[i01 + c] * tx) * (1 - ty) + (src[i10 + c] * (1 - tx) + src[i11 + c] * tx) * ty;
        }
    }
    return out;
}
/** One packed part: inflated, then the Sub filter undone (each byte plus the one left of it, rows `rw` bytes long). */
function blob(o, rw, bpp) {
    const P = pack(), b = Buffer.alloc(o[1]);
    const got = fs.readSync(P.fd, b, 0, o[1], P.base + o[0]);
    // a short read is a cut-off file (an install that ran out of room): said once, then the frame fails as before
    if (got !== o[1] && !P.short) { P.short = true; TROUBLE.push('garage_car.bin: cut off, ' + got + ' of ' + o[1] + ' bytes at ' + (P.base + o[0])); }
    const u = new Uint8Array(zlib.inflateSync(b));
    for (let r = 0; r < u.length; r += rw) for (let i = r + bpp, e = r + rw; i < e; i++) u[i] = (u[i] + u[i - bpp]) & 255;
    return u;
}
/** A frame's unpacked parts (picture, paint mask, lamp lights), kept while recently shown. */
function parts(fr, S) {
    const P = pack(), key = fr.b[0];
    let v = P.cache.get(key);
    if (v) { P.cache.delete(key); P.cache.set(key, v); return v; }
    // the lamp passes are unpacked only when a lamp is lit (lamp() below): unpacking all twenty of them for every frame,
    // eight frames kept, ran the head unit's app out of memory on Lights' Outside page (owner 2026-12-03 22:29: black
    // screen, then out of the app, each time)
    v = { b: blob(fr.b, S.w * 4, 4), m: fr.m ? blob(fr.m, S.w, 1) : null, o: {}, fr: fr, w: S.w };
    P.cache.set(key, v);
    if (P.cache.size > 3) P.cache.delete(P.cache.keys().next().value);
    return v;
}
/**
 * The picture as shown: the grey paint in `paint` (rgb), each lit group's light added in its colour (lit: { group:
 * [r, g, b, strength] }). The paint keeps the render's shading: its brightness times the colour, the highlights
 * staying white where the studio lights glance off it. Premultiplied RGBA, like the picture.
 */
const K_PAINT = 2.6;
function compose(fr, S, paint, lit, hard) {
    const v = parts(fr, S), b = v.b, n = b.length, out = new Uint8Array(n), m = v.m;
    const pr = paint[0] / 255 * K_PAINT, pg = paint[1] / 255 * K_PAINT, pb = paint[2] / 255 * K_PAINT;
    for (let i = 0, j = 0; i < n; i += 4, j++) {
        let r = b[i], g = b[i + 1], bl = b[i + 2];
        const a0 = b[i + 3];
        // from above (hard): the floor's shadow is a dark field the picture's edge would cut; none at all there
        if (hard && a0 < 200) { out[i] = out[i + 1] = out[i + 2] = out[i + 3] = 0; continue; }
        const a = a0, mk = m ? m[j] : 0;
        if (mk && a) {
            const lum = 0.299 * r + 0.587 * g + 0.114 * bl, f = mk / 255;
            let hl = (lum / a - 0.55) / 0.45;
            hl = hl <= 0 ? 0 : hl >= 1 ? 1 : Math.pow(hl, 1.3);
            const tr = Math.min(a, lum * pr), tg = Math.min(a, lum * pg), tb = Math.min(a, lum * pb);
            r += ((tr * (1 - hl) + lum * hl) - r) * f; g += ((tg * (1 - hl) + lum * hl) - g) * f; bl += ((tb * (1 - hl) + lum * hl) - bl) * f;
        }
        out[i] = r; out[i + 1] = g; out[i + 2] = bl; out[i + 3] = a;
    }
    Object.keys(lit || {}).forEach((gname) => {
        const c = lit[gname];
        if (!c) return;
        let o = v.o[gname];
        if (o === undefined) o = v.o[gname] = fr.o && fr.o[gname] ? blob(fr.o[gname], S.w, 1) : null;
        if (!o) return;
        const s = c[3] == null ? 1 : c[3], cr = c[0] / 255 * s, cg = c[1] / 255 * s, cb = c[2] / 255 * s;
        for (let i = 0, j = 0; i < n; i += 4, j++) {
            const q = o[j];
            if (!q) continue;
            out[i] = Math.min(255, out[i] + q * cr); out[i + 1] = Math.min(255, out[i + 1] + q * cg); out[i + 2] = Math.min(255, out[i + 2] + q * cb);
        }
    });
    return out;
}
/** src (premultiplied RGBA sw x sh) turned by deg round its middle and scaled by sc into a picture dw x dh (bilinear). */
function rotate(src, sw, sh, deg, sc, dw, dh) {
    const out = new Uint8Array(dw * dh * 4), a = -deg * Math.PI / 180, ca = Math.cos(a) / sc, sa = Math.sin(a) / sc;
    const cx = sw / 2, cy = sh / 2, ox = dw / 2, oy = dh / 2;
    for (let y = 0; y < dh; y++) {
        const dy = y + 0.5 - oy;
        for (let x = 0; x < dw; x++) {
            const dx = x + 0.5 - ox, fx = dx * ca - dy * sa + cx - 0.5, fy = dx * sa + dy * ca + cy - 0.5;
            if (fx < -1 || fy < -1 || fx > sw || fy > sh) continue;
            const x0 = Math.floor(fx), y0 = Math.floor(fy), tx = fx - x0, ty = fy - y0, o = (y * dw + x) * 4;
            for (let c = 0; c < 4; c++) {
                const g = (xx, yy) => (xx < 0 || yy < 0 || xx >= sw || yy >= sh ? 0 : src[(yy * sw + xx) * 4 + c]);
                out[o + c] = (g(x0, y0) * (1 - tx) + g(x0 + 1, y0) * tx) * (1 - ty) + (g(x0, y0 + 1) * (1 - tx) + g(x0 + 1, y0 + 1) * tx) * ty;
            }
        }
    }
    return out;
}
const IMG_ID = { sideL: 0x6a20c4a0, sideS: 0x6a20c4a1, topL: 0x6a20c4a2, topS: 0x6a20c4a3, topvL: 0x6a20c4a4, topvS: 0x6a20c4a5, cabinL: 0x6a20c4a6, cabinS: 0x6a20c4a7,
    cab30L: 0x6a20c4a8, cab30S: 0x6a20c4a9, cab45L: 0x6a20c4aa, cab45S: 0x6a20c4ab, cab60L: 0x6a20c4ac, cab60S: 0x6a20c4ad,
    cab75L: 0x6a20c4ae, cab75S: 0x6a20c4af };
// the sets seen from the side or at a slant (not from straight above): the floor's light and the lamps as from the side
const SLANT = new Set([IMG_ID.sideL, IMG_ID.sideS, IMG_ID.cab30L, IMG_ID.cab30S, IMG_ID.cab45L, IMG_ID.cab45S, IMG_ID.cab60L, IMG_ID.cab60S, IMG_ID.cab75L, IMG_ID.cab75S]);
const shown = {};      // image id -> frame offset now in it
const moving = {};     // image id -> { yaw last drawn (tenths), until: ms it counts as turning }
// composed pictures kept by what they show (frame, size, paint, lamps): a finger turning the car comes back to the
// same frames, and composing one (every pixel painted, then fitted) is the slow part on the head unit
// at most 24 MB of made pictures: the app on the head unit was restarted while the car turned (owner 2026-12-03 22:28)
// 8 MB (was 24): the angles of a turn now stay in the renderer (slots), these are only the ones being made
const made = new Map(), MADE_MAX = 12, MADE_BYTES = 8 << 20;
let madeBytes = 0;
// a turn never waits for a picture (owner 2026-12-03 22:27, Lights on the car: "jako laguje, ne moze da se lepo rotira"):
// at most one picture is made every MAKE_GAP ms; in between the one on screen stays, and the next frame tries again
const MAKE_GAP = 90;
let lastMake = 0;
// pictures of a turn, each in a pixmap of its own: a finger coming back over the same angles draws a picture the
// renderer already holds, with nothing made or sent (owner 2026-12-04 03:09: it still lags when the car turns).
// SLOTS pixmaps of about 340 kB each; the one used longest ago is taken for a new angle
const SLOT_BASE = 0x6a20c500, SLOTS = 10, slots = new Map();   // key -> id, oldest first
let slotNext = 0;
function slotGet(key) { const id = slots.get(key); if (id != null) { slots.delete(key); slots.set(key, id); } return id; }
function slotPut(key) {
    let id;
    if (slotNext < SLOTS) id = SLOT_BASE + slotNext++;
    else { const k = slots.keys().next().value; id = slots.get(k); slots.delete(k); }
    slots.set(key, id);
    return id;
}
const lastTurn = {};    // image id of the large set -> slot shown last while it turned
function madeGet(sig) { const v = made.get(sig); if (v) { made.delete(sig); made.set(sig, v); } return v; }
function madePut(sig, px) {
    made.set(sig, px); madeBytes += px.length;
    while (made.size > MADE_MAX || madeBytes > MADE_BYTES) { const k = made.keys().next().value; madeBytes -= made.get(k).length; made.delete(k); }
}

function frameFor(view, size, box, o) {
    const P = pack();
    if (P.none) return null;
    const pitch = view && view.pitch != null ? view.pitch : 70, sets = P.index.sets;
    // from above: nose up (o.up: a tall picture) or across; the cabin with its roof off (o.cabin)
    // o.cabin with view.elev: the cabin at a slant, roof cut away, from the nearest of the heights rendered (30, 45, 60, 75)
    const slant = o && o.cabin && view && view.elev != null ? ['cab30', 'cab45', 'cab60', 'cab75'].filter((n) => sets[n]) : [];
    const near = slant.length ? slant.reduce((a, b) => (Math.abs(+b.slice(3) - view.elev) < Math.abs(+a.slice(3) - view.elev) ? b : a)) : null;
    const sname = near || (o && o.cabin && sets.cabin ? 'cabin' : pitch < 35 && o && o.up && sets.topv ? 'topv' : pitch < 35 && sets.top ? 'top' : 'side');
    const set = P.index.sets[sname];
    const yaw = ((((view && view.yaw) || 0) % 360) + 360) % 360;
    const i = Math.round(yaw / set.step) % set.L.frames.length;
        let sz = size;
    if (!sz) sz = box && box.w >= set.L.w * 0.7 && (!box.h || box.h >= set.L.h * 0.7) ? 'L' : 'S';
    const F = { set: set[sz], fr: set[sz].frames[i % set[sz].frames.length], id: IMG_ID[sname + sz], elev: set.elev };
    // the large picture's small twin of the same angle (drawCar shows it while the car turns)
    if (sz === 'L' && set.S && IMG_ID[sname + 'S']) F.small = { set: set.S, fr: set.S.frames[i % set.S.frames.length], id: IMG_ID[sname + 'S'] };
    return F;
}

function drawCar(cv, box, view, opts) {
    const o = opts || {}, k = cv.__zk || 1;
    const F = frameFor(view, o.size, { w: box.w * k, h: box.h * k }, o);
    if (!F) return { x: box.x, y: box.y, w: 0, h: 0, at: () => null };
    const S = F.set, fr = F.fr;
    // one screen pixel per picture pixel; a picture bigger than the box is made smaller to fit it (and o.fit fills the
    // box, up to a third bigger), worked out here once per size, so the renderer still draws it pixel for pixel
    const fitK = Math.min((box.w * k) / S.w, (box.h * k) / S.h);
    let sc = o.fit ? Math.min(1.33, fitK) : Math.min(1, fitK);
    if (Math.abs(sc - 1) < 0.03) sc = 1;
    const pw = Math.max(1, Math.round(S.w * sc)), ph = Math.max(1, Math.round(S.h * sc)), q = pw / S.w;
    const w = pw / k, h = ph / k;
    const gx = (fr.p.ground ? fr.p.ground[0] : S.cx) * q / k, gy = (fr.p.ground ? fr.p.ground[1] : S.cy) * q / k;
    // the car stands with its middle at the box's middle (OS X leaves air above the roof)
    const x = Math.round((box.x + box.w / 2 - S.cx * q / k) * k) / k;
    const y = Math.round((box.y + box.h * 0.5 - S.cy * q / k + (o.lift || 0)) * k) / k;
    const at = (name) => {
        const ns = POINTS[name] || [name];
        for (const n of ns) { const p = fr.p[n]; if (p) return { x: x + p[0] * q / k, y: y + p[1] * q / k, seen: !!p[2] }; }
        return null;
    };
    // the floor: light under the car, wider than it, fading out (OS X stands its cars on light)
    if (o.floor !== false) {
        // the floor's light turns with the page when it follows the ambient light (lib/ui.js tint)
        let fc = o.floor || [70, 210, 230];
        if (!o.floor) { try { const U = (function () { try { return require('./garage_ui'); } catch (e) { return require('./ui'); } })(); if (U.tint) fc = U.tint(fc); } catch (e) { /* no ui */ } }
        const g = { x: x + gx, y: y + gy };
        const top = !SLANT.has(F.id);
        const rx = S.pxm * q / k * (top ? 1.9 : 2.9), ry = top ? rx * 0.62 : rx * 0.36;
        // many thin steps, so no ring shows
        for (let i = 28; i >= 1; i--) {
            const f = 0.55 + i * 0.04, pts = [];
            for (let a = 0; a < 64; a++) { const q = a / 64 * Math.PI * 2; pts.push([g.x + Math.cos(q) * rx * f, g.y + Math.sin(q) * ry * f]); }
            cv.fill(pts, fc.concat([Math.round(3 + 0.55 * (28 - i))]));
        }
    }
    // the paint (the theme's car colour unless the app names one) and the lamp clusters lit, mixed into the picture
    const paint = o.colour || themePaint();
    const lit = {}, lamps = o.lamps || {};
    Object.keys(lamps).forEach((fn) => {
        const c = lamps[fn];
        (LAMPS[fn] || []).forEach((pn) => {
            let g = GROUP_OF[pn];
            if (g && S.groups && S.groups.indexOf(g) < 0) g = OLD_GROUP[g] || g;
            if (!g || (fn === 'rearFog' && o.oneRearFog && pn === 'fogRR')) return;
            // no rear fog pass yet: not the tail lights' pass (that is a different lamp); drawn on the boot lid below
            if (fn === 'rearFog' && !(S.groups && S.groups.indexOf('fogRL') >= 0)) return;
            const rc = REAR[pn] || fn === 'rearFog' || fn === 'brake' ? [255, 34, 30, c[3] == null ? 1 : c[3]] : c;
            const was = lit[g];
            if (!was || (rc[3] == null ? 1 : rc[3]) > (was[3] == null ? 1 : was[3])) lit[g] = rc;
            // a lamp's own pass is a small light: twice as strong, so a lit lamp reads as lit at a glance
            if (lit[g] === rc && S.groups && S.groups.indexOf('lowL') >= 0) lit[g] = rc.slice(0, 3).concat([(rc[3] == null ? 1 : rc[3]) * 4]);
        });
    });
    if (o.tips) lit.tips = o.tips;
    // groups lit by name as they are (the cabin's ambient regions: dash, frontDoors, rearDoors, pockets, handles,
    // console, seatBacks, bPillars)
    Object.keys(o.lit || {}).forEach((g) => { if (o.lit[g]) lit[g] = o.lit[g]; });
    const sig = fr.b[0] + '|' + pw + 'x' + ph + '|' + paint.join(',') + '|' + JSON.stringify(lit);
    const lsig = '|' + paint.join(',') + '|' + JSON.stringify(lit), now = Date.now();
    // while it turns (a finger, carried on, a tour) the small picture of the same angle stands in, drawn at full size by
    // the renderer: a quarter of the work per angle (owner 2026-12-03 22:30: Exhaust, Health and Lights "ekstremno
    // laguju" on the head unit); the sharp one is made once it rests
    const yawNow = view && view.yaw != null ? Math.round(view.yaw * 10) : 0, mv = moving[F.id] || (moving[F.id] = { yaw: yawNow, until: 0 });
    if (mv.yaw !== yawNow) { mv.yaw = yawNow; mv.until = now + 350; }
    const turning = now < mv.until && !!F.small;
    let drawId = F.id;
    const make = (id, key, fn) => {
        // one picture made every MAKE_GAP ms at most; meanwhile the one on screen stays (the page never stalls)
        if (shown[id] === key) return true;
        let out = madeGet(key);
        if (!out && shown[id] && now - lastMake < MAKE_GAP) { moved(); return true; }
        if (!out) { out = fn(); madePut(key, out); lastMake = now; }
        const d = id === F.id ? [pw, ph] : [F.small.set.w, F.small.set.h];
        REC.setImage(id, d[0], d[1], out);
        shown[id] = key; shown[id + '|px'] = out;
        return true;
    };
    if (turning) {
        const sm = F.small, sS = sm.set, key = sm.fr.b[0] + '|s' + lsig;
        let sid = slotGet(key);
        if (sid == null) {
            let out = madeGet(key);
            if (!out && lastTurn[F.id] != null && now - lastMake < MAKE_GAP) sid = lastTurn[F.id];   // the last one meanwhile
            else {
                if (!out) { out = compose(sm.fr, sS, paint, lit, !SLANT.has(F.id)); madePut(key, out); lastMake = now; }
                sid = slotPut(key);
                REC.setImage(sid, sS.w, sS.h, out);
            }
        }
        drawId = lastTurn[F.id] = sid;
        moved();
    } else {
        make(F.id, sig, () => { const px = compose(fr, S, paint, lit, !SLANT.has(F.id)); return pw === S.w && ph === S.h ? px : resize(px, S.w, S.h, pw, ph); });
        // the sharp one not made yet this frame: the picture already in it stays (drawn at this size); the small set's
        // own image is never filled any more (a turn uses the slots), so pointing at it drew nothing (Datalog's Tyres
        // empty on the car, owner 2026-12-04 04:12)
    }
    if (o.warm !== false && F.small && Date.now() - lastMake >= MAKE_GAP) {
        // nothing new this frame: the next angles' small pictures ahead, one at a time (a finger then finds them ready)
        const sS = F.small.set, fs2 = sS.frames, i = fs2.indexOf(F.small.fr);
        for (const d of [1, -1, 2, -2, 3, -3, 4, -4]) {
            const nf = fs2[(i + d + fs2.length) % fs2.length];
            const nk = nf && nf.b[0] + '|s' + lsig;
            if (!nf || slots.has(nk)) continue;
            let px = madeGet(nk);
            if (!px) { px = compose(nf, sS, paint, lit, !SLANT.has(F.id)); madePut(nk, px); }
            REC.setImage(slotPut(nk), sS.w, sS.h, px);
            lastMake = Date.now();
            break;
        }
    }
    if (o.cabin && o.spin != null && !SLANT.has(F.id)) {
        // the cabin seen from straight above turns in the picture's plane: the same picture, turned (Ambient, owner
        // 2026-12-01 22:04: "model mora da moze da se rotira prstom"), in 2 degree steps, kept like the others
        const ang = Math.round((((o.spin % 360) + 360) % 360) / 2) * 2, ra = ang * Math.PI / 180;
        const bw = Math.abs(pw * Math.cos(ra)) + Math.abs(ph * Math.sin(ra)), bh = Math.abs(pw * Math.sin(ra)) + Math.abs(ph * Math.cos(ra));
        const sf = Math.min(1, (box.w * k) / bw, (box.h * k) / bh), dw = Math.max(1, Math.round(bw * sf)), dh = Math.max(1, Math.round(bh * sf));
        const rsig = sig + '|r' + ang + '|' + dw + 'x' + dh, RID = F.id + 0x100;
        if (shown[RID] !== rsig) {
            let rot = madeGet(rsig);
            if (!rot) { const base = madeGet(sig) || shown[F.id + '|px']; if (base) { rot = rotate(base, pw, ph, ang, sf, dw, dh); madePut(rsig, rot); } }
            if (rot) { REC.setImage(RID, dw, dh, rot); shown[RID] = rsig; }
        }
        if (shown[RID] === rsig) {
            const cxp = x + w / 2, cyp = y + h / 2;
            cv.image(RID, cxp - dw / k / 2, cyp - dh / k / 2, dw / k, dh / k);
            return { x: cxp - dw / k / 2, y: cyp - dh / k / 2, w: dw / k, h: dh / k, at: () => null };
        }
    }
    // o.dots (Lights' Shows on the see-through cabin, owner 2026-12-02 02:56: the 2D car did it right): the lamps as the
    // 2D drawing showed them, a halo with a hot centre at every lamp of each lit function, the far side fainter, so the
    // whole show reads from above at once; their light on the floor too
    const dotsOf = (fn) => (DOTS[fn] || []).concat(fn === 'rearFog' && !o.oneRearFog ? ['taillight_r.001'] : [], !o.cabin && DOTS_ROOF[fn] ? DOTS_ROOF[fn] : []);
    const dotAt = (name) => {
        if (name === 'fogL' || name === 'fogR') {
            // the front fogs sit in the bumper's outer intakes, about 0.35 m under the headlights (until the slanted
            // sets get their own fog passes)
            const h = at(name === 'fogL' ? 'headlight_l' : 'headlight_r');
            return h ? { x: h.x, y: h.y + S.pxm * q / k * 0.35 * Math.cos((F.elev || 45) * Math.PI / 180), seen: h.seen } : null;
        }
        return at(name);
    };
    if (o.dots) {
        const gy0 = y + gy, rp = S.pxm * q / k;
        Object.keys(o.dots).forEach((fn) => dotsOf(fn).forEach((nm) => {
            const p = dotAt(nm), c0 = o.dots[fn];
            if (!p || !c0) return;
            const red = /^(taillight|brakelight)/.test(nm) || fn === 'brake' || fn === 'rearFog';
            const c = red ? [255, 34, 30] : c0, a = Math.min(1, c0[3] == null ? 1 : c0[3]);
            if (a < 0.03 || !o.pools) return;
            const rx = rp * (fn === 'high' ? 1.1 : /^ind/.test(fn) ? 0.5 : 0.75), ry = rx * 0.32, py = gy0 + (p.y - gy0) * 0.15;
            for (let i = 20; i >= 1; i--) {
                const f = 0.3 + i * 0.035, pts = [];
                for (let k2 = 0; k2 < 40; k2++) { const t2 = k2 / 40 * Math.PI * 2; pts.push([p.x + Math.cos(t2) * rx * f, py + Math.sin(t2) * ry * f]); }
                cv.fill(pts, [c[0], c[1], c[2], Math.round((2 + (20 - i) * 2.4) * a * (p.seen ? 1 : 0.5))]);
            }
        }));
    }
    // o.pools (Lights' Shows, owner 2026-12-02 02:16: the preview must show what the show does): each lit lamp throws its
    // light on the floor: white in front, red behind, amber at an indicator, drawn under the car so the flow of a show
    // reads at a glance from any side
    if (o.pools) {
        const gy0 = y + gy, rp = S.pxm * q / k;
        Object.keys(lit).forEach((g) => {
            const p = at('L:' + g), c = lit[g];
            if (!p || /^(dash|frontDoors|rearDoors|pockets|handles|console|seatBacks|roof|bPillars|tips)$/.test(g)) return;
            const a = Math.min(1, (c[3] == null ? 1 : c[3]) / 2), big = /^(high|low)/.test(g) ? 1.25 : /^ind/.test(g) ? 0.6 : 0.85;
            const rx = rp * big, ry = rx * 0.32, px = p.x, py = gy0 + (p.y - gy0) * 0.15;
            for (let i = 10; i >= 1; i--) {
                const f = 0.35 + i * 0.07, pts = [];
                for (let k2 = 0; k2 < 40; k2++) { const t2 = k2 / 40 * Math.PI * 2; pts.push([px + Math.cos(t2) * rx * f, py + Math.sin(t2) * ry * f]); }
                cv.fill(pts, [c[0], c[1], c[2], Math.round((6 + (10 - i) * 7) * a)]);
            }
        });
    }
    if (drawId !== F.id && F.small) {
        // the small picture at the car's own scale (pixels per metre) about its own middle: its frame is not the large
        // one's shape (side: 420x201 against 839x372), so stretched into the large box the car went flat while it turned
        // and long again when it stopped (owner 2026-12-04 04:57)
        const sS = F.small.set, r = S.pxm / sS.pxm * q / k;
        cv.image(drawId, x + S.cx * q / k - sS.cx * r, y + S.cy * q / k - sS.cy * r, sS.w * r, sS.h * r);
    } else cv.image(drawId, x, y, w, h);
    // what glows over it: a soft bloom on each lit lamp (its light is in the picture already), tyres, marks
    const r0 = S.pxm * q / k * 0.09;
    const glow = (p, c, a, core) => {
        if (!p) return;
        // a lamp out of sight gives no bloom: hidden behind the car it floated in the air beside it (owner 2026-12-01
        // 23:46); its light on the body is in the rendered pass already
        const f = (p.seen ? 1 : core ? 0.3 : 0) * (a == null ? 1 : a);
        if (f < 0.03) return;
        // a real lamp is a small hot centre with a short halo, not a wide haze (owner 2026-12-02 02:19: "mutno sve")
        [[1.7, 0.1], [1.05, 0.26], [0.6, 0.5]].forEach(([m, al]) => cv.circle(p.x, p.y, r0 * m, [c[0], c[1], c[2], Math.round(255 * al * f)]));
        if (core) cv.circle(p.x, p.y, r0 * 0.32, [255, Math.min(255, c[1] + 120), Math.min(255, c[2] + 110), Math.round(240 * f)]);
    };
    // with a rendered pass per lamp the light is in the picture where the lamp is: no bloom over it (the lamps' points
    // are the middle of each unit's whole mesh and put a bloom beside the lamp)
    const perLamp = !!(S.groups && S.groups.indexOf('lowL') >= 0);
    if (!perLamp) Object.keys(lamps).forEach((fn) => {
        const c = lamps[fn];
        (LAMPS[fn] || []).forEach((pn) => {
            if (fn === 'rearFog' && o.oneRearFog && pn === 'fogRR') return;
            const rc = REAR[pn] || fn === 'rearFog' || fn === 'brake' ? [255, 40, 36, c[3]] : c;
            glow(at(pn), rc, (rc[3] == null ? 1 : rc[3]) * 0.6, false);
        });
    });
    // per lamp passes: a soft bloom where each lit lamp's light is brightest in its pass (packed as L:<group>)
    if (perLamp) Object.keys(lit).forEach((g) => {
        const p = at('L:' + g), c = lit[g];
        // a lit lamp: its hot centre where its pass is brightest, as bright as a lamp at night in a show (o.pools); only
        // where the lamp itself faces us (a pass also lights the body round the corner: its centre then floats beside
        // the car)
        const own = at(g), faces = !!(p && p.seen && (!own || own.seen));
        // elsewhere the rendered pass is the lamp: no circles over it, they read as a blur (02:19)
        if (p && faces && o.pools) glow(p, c, c[3] == null ? 1 : c[3], true);
    });
    // the rear fog light is the inner light on the boot lid (owner 2026-12-02 00:30), left only unless both are coded:
    // until the pack has its own pass, its light drawn there, a bright red over the tail lights (02:19: it showed
    // nothing, the tail lights were lit anyway)
    if (lamps.rearFog && !(S.groups && S.groups.indexOf('fogRL') >= 0)) {
        const c = lamps.rearFog, a = c[3] == null ? 1 : c[3];
        ['taillight_l.001'].concat(o.oneRearFog ? [] : ['taillight_r.001']).forEach((pn) => {
            const fp = fr.p[pn];
            if (!fp || !fp[2]) return;
            const p = { x: x + fp[0] * q / k, y: y + fp[1] * q / k, seen: true };
            // a small hot lamp with a short red halo, not a ball
            cv.circle(p.x, p.y, r0 * 0.75, [255, 30, 24, Math.round(80 * Math.min(1, a))]);
            cv.circle(p.x, p.y, r0 * 0.4, [255, 40, 30, Math.round(230 * Math.min(1, a))]);
            cv.circle(p.x, p.y, r0 * 0.2, [255, 190, 180, Math.round(240 * Math.min(1, a))]);
        });
    }
    if (o.dots) Object.keys(o.dots).forEach((fn) => dotsOf(fn).forEach((nm) => {
        const p = dotAt(nm), c0 = o.dots[fn];
        if (!p || !c0) return;
        const red = /^(taillight|brakelight)/.test(nm) || fn === 'brake' || fn === 'rearFog';
        const c = red ? [255, 34, 30] : c0, a = Math.min(1, c0[3] == null ? 1 : c0[3]) * (p.seen ? 1 : 0.4);
        if (a < 0.03) return;
        // as big against the car as the 2D drawing's glows (24, 14 and 8 px round a 4 px centre on a 4.7 m car)
        [[4.2, 0.12], [2.4, 0.28], [1.35, 0.55]].forEach(([m, al]) => cv.circle(p.x, p.y, r0 * m, [c[0], c[1], c[2], Math.round(255 * al * a)]));
        cv.circle(p.x, p.y, r0 * 0.65, [255, red ? 200 : 255, red ? 190 : 255, Math.round(240 * a)]);
    }));
    Object.keys(o.tyres || {}).forEach((wn) => glow(at(wn), o.tyres[wn], 0.9, true));
    (o.mark || []).forEach((m) => glow(at(m[0]), m[1] || [80, 220, 255], m[2], true));
    return { x: x, y: y, w: w, h: h, at: at };
}

/**
 * A finger turns the car (OS X: every model turns): down(x, y), move(x, y), up() from the app's touch handler, and
 * view(t) each frame. Let go, it carries on and slows; after `rest` ms untouched it drifts back to `home` slowly.
 */
let UIM = null;
function moved() {
    if (UIM === null) { try { UIM = require('./garage_ui'); } catch (e) { try { UIM = require('./ui'); } catch (e2) { UIM = false; } } }
    if (UIM && UIM.motion) UIM.motion();
}
function Turner(home, opts) {
    const o = opts || {}, h = Object.assign({ yaw: 30, pitch: 18, roll: 0 }, home || {});
    const st = { yaw: h.yaw, pitch: h.pitch, vy: 0, drag: null, held: 0, last: 0 };
    const maxP = o.maxPitch == null ? 75 : o.maxPitch, minP = o.minPitch == null ? 0 : o.minPitch, rest = o.rest == null ? 8000 : o.rest;
    // o.yawSpan: the car turns only so far either side of home (Exhaust: 60, a 120 degree arc behind the car)
    const span = o.yawSpan, clampY = (y) => { if (span == null) return y % 360; const d = ((y - h.yaw + 540) % 360) - 180; return h.yaw + Math.max(-span, Math.min(span, d)); };
    return {
        down(x, y, t) { st.drag = { x: x, y: y, t: t || Date.now() }; st.vy = 0; st.tour = null; },
        move(x, y, t) {
            const d = st.drag; if (!d) return;
            t = t || Date.now();
            const dt = Math.max(1, t - d.t), dx = x - d.x, dy = y - d.y;
            st.yaw = clampY(st.yaw + dx * 0.45);
            st.pitch = Math.max(minP, Math.min(maxP, st.pitch - dy * 0.3));
            st.vy = st.vy * 0.5 + (dx * 0.45 / dt * 1000) * 0.5;
            st.drag = { x: x, y: y, t: t };
        },
        up(t) { const d = st.drag; if (!d) return; t = t || Date.now(); if (t - d.t > 120) st.vy = 0; st.vy = Math.max(-720, Math.min(720, st.vy)); st.drag = null; st.held = t; },
        dragging() { return !!st.drag; },
        view(t) {
            t = t || Date.now();
            const dt = st.last ? Math.min(0.1, (t - st.last) / 1000) : 0;
            st.last = t;
            if (!st.drag) {
                const ny = clampY(st.yaw + st.vy * dt);
                if (span != null && Math.abs(ny - (st.yaw + st.vy * dt)) > 1e-6) st.vy = 0;
                st.yaw = ny;
                st.vy *= Math.pow(0.08, dt);
                if (o.tour && span == null && Math.abs(st.vy) < 2 && t - st.held > rest) {
                    // o.tour (owner 2026-12-01 23:48): left alone for `rest` ms, it turns once all the way round from
                    // where it stands, easing in and out, then waits again (it never swings back to a pose of its own)
                    if (!st.tour) st.tour = { from: st.yaw, t0: t };
                    const p = Math.min(1, (t - st.tour.t0) / o.tour), e = p * p * (3 - 2 * p);
                    st.yaw = (st.tour.from + 360 * e) % 360;
                    if (p >= 1) { st.tour = null; st.held = t; }
                } else if (!o.tour && Math.abs(st.vy) < 2 && t - st.held > rest) {
                    const dy = ((h.yaw - st.yaw + 540) % 360) - 180;
                    st.yaw += dy * Math.min(1, dt * 0.8); st.pitch += (h.pitch - st.pitch) * Math.min(1, dt * 0.8);
                }
            }
            // a car that turns on its own (carried on, drifting home, its tour) asks for 60 a second (UI frameFps)
            if (st.drag || Math.abs(st.yaw - (st.pyaw == null ? st.yaw : st.pyaw)) > 0.05 || Math.abs(st.pitch - (st.ppitch == null ? st.pitch : st.ppitch)) > 0.05) moved();
            st.pyaw = st.yaw; st.ppitch = st.pitch;
            return { yaw: st.yaw, pitch: st.pitch, roll: 0 };
        },
        set(v) { if (v.yaw != null) st.yaw = v.yaw; if (v.pitch != null) st.pitch = v.pitch; },
    };
}

/** Whether the packed car has a set (side, top, topv, cabin). */
function hasSet(name) { const P = pack(); return !P.none && !!P.index.sets[name]; }
/** Why the car pack is not shown (null when it loaded and read whole so far): the places tried and what failed. */
function packTrouble() { pack(); return TROUBLE.length ? TROUBLE.join('; ') : null; }
module.exports = { packTrouble, drawCar, Turner, POINTS, LAMPS, BLUE, frameFor, hasSet };
