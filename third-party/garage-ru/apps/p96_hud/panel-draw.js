// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * panel-draw.js - the instrument cluster's own picture (I96 and I276, D71): our theme, or the centre tile page between
 * the speedometer and the rev counter, drawn as three pictures for cluster-render's 'panel' target (iDrive 7, 1920 x 720).
 * panel.js sends them; this file only draws.
 *
 * BMW's own places stay free (I96 notes): the lamps along the top (730,0 460x128) and the bottom (560,652 960x68) are
 * BMW's and drawn over ours; the gear (1410,262 252x192) and the Check Control window (740,570 580x150) are cut out of
 * every layer (panel.js), so BMW's show through there. Nothing is drawn under the hood's corners.
 * Owner 2026-12-10 (D71): nothing very small on the cluster: text at least 24 px, lines at least 3 px.
 *
 *   REGIONS                         { left, centre, right }: { x, y, w, h } on the panel
 *   draw(name, cv, f)               one region's picture on a canvas of its size
 *   f = { look: 'theme' | 'tiles', speed, speedUnit, limit, rpm, max, redline, cold: null | { rpm }, oil, coolant,
 *         outside, tempUnit, mode, tiles: [{ label, value, unit, warn, kind: 'arc' | 'bar' | 'num', k }], tyres }
 *         tyres: { p, target, unit, lowBy, temps: null | { FL, FR, RL, RR, unit } (shown in place of the pressures) }
 *   A value of null is not known: its row or tile is not drawn, never a made-up number.
 *
 * Node 8: no optional chaining, no object spread, no class fields.
 */

const PANEL = { w: 1920, h: 720 };
const REGIONS = {
    left: { x: 80, y: 40, w: 624, h: 660 },        // the speedometer, its middle at 400,380
    centre: { x: 704, y: 112, w: 512, h: 456 },    // between them, over the Check Control window
    right: { x: 1216, y: 20, w: 650, h: 660 },     // the rev counter round BMW's gear, its middle at 1536,358
};
const CUTS = [
    { id: 1, x: 1410, y: 262, w: 252, h: 192 },    // BMW's gear
    { id: 2, x: 740, y: 570, w: 580, h: 150 },     // BMW's Check Control messages
];
const MIN_TEXT = 24, MIN_LINE = 3;

const BLACK = [0, 0, 0, 255], ICE = [232, 241, 255, 255], DIM = [127, 147, 174, 255], FAINT = [42, 54, 72, 255];
const GLAC = [108, 203, 255, 255], EMB = [255, 154, 60, 255], RED = [255, 59, 48, 255], CARD = [11, 20, 32, 255];
const A = (c, a) => [c[0], c[1], c[2], Math.round(a * 255)];
const P = (cx, cy, r, a) => { const t = (a - 90) * Math.PI / 180; return [cx + r * Math.cos(t), cy + r * Math.sin(t)]; };
const num = (x) => typeof x === 'number' && isFinite(x);
const T = (cv, s, x, y, size, c, o) => cv.text(String(s), x, y, Math.max(MIN_TEXT, size), c, Object.assign({ literal: true }, o || {}));
const L = (cv, a, b, w, c) => cv.line(a[0], a[1], b[0], b[1], Math.max(MIN_LINE, w), c);

/** A faint pool of light behind a dial, on black: drawn once for each size and copied in after (it costs most of a frame). */
const BASES = {};
function pool(cv, cx, cy, r) {
    const k = cv.w + 'x' + cv.h + ':' + cx + ',' + cy + ',' + r;
    if (!BASES[k]) {
        const C = cv.constructor, b = new C(cv.w, cv.h);
        b.clear(BLACK);
        for (let i = 0; i < 12; i++) b.circle(cx, cy, r * (1 - i / 14), A([14, 27, 44], 0.09));
        BASES[k] = b.d;
    }
    cv.d.set(BASES[k]);
}

/* ---------- the speedometer: one sweep of light from 0 to the speed ---------- */
function left(cv, f) {
    const cx = 320, cy = 340, r = 292, a0 = -135, a1 = 135, unitMph = f.speedUnit === 'mph', max = unitMph ? 160 : 260;
    const step = unitMph ? 10 : 20, label = unitMph ? 20 : 40, v = num(f.speed) ? Math.max(0, f.speed) : null;
    const at = (k) => a0 + (a1 - a0) * Math.min(1, k / max);
    pool(cv, cx, cy, 340);
    for (let k = 0; k <= max; k += step / 2) {
        const big = k % step === 0, on = v !== null && k <= v;
        L(cv, P(cx, cy, r - (big ? 30 : 18), at(k)), P(cx, cy, r - 8, at(k)), big ? 4 : 3, on ? ICE : FAINT);
        if (k % label === 0) { const t = P(cx, cy, r - 60, at(k)); T(cv, k, t[0], t[1] + 9, 26, on ? ICE : DIM, { align: 'center', font: 'num' }); }
    }
    cv.arc(cx, cy, r + 5, r + 8, a0, a1, [17, 26, 39, 255]);
    if (v !== null) {
        const av = at(v);
        if (av > a0 + 0.5) cv.arc(cx, cy, r + 2, r + 12, a0, av, GLAC, { ramp: [A(GLAC, 0.06), A(GLAC, 0.95)], rampFrom: a0, rampTo: av });
        const t0 = P(cx, cy, r - 40, av), t1 = P(cx, cy, r + 18, av);
        L(cv, t0, t1, 22, A(GLAC, 0.12)); L(cv, t0, t1, 12, A(GLAC, 0.3)); L(cv, t0, t1, 4, [255, 255, 255, 255]);
        T(cv, Math.round(v), cx, cy + 40, 168, ICE, { align: 'center', font: 'num' });
    } else T(cv, '--', cx, cy + 40, 168, DIM, { align: 'center', font: 'num' });
    T(cv, unitMph ? 'mph' : 'km/h', cx, cy + 84, 26, DIM, { align: 'center' });
    if (f.limit && num(f.limit.value)) {
        const ly = cy + 176;
        cv.circle(cx, ly, 36, [244, 246, 248, 255]); cv.arc(cx, ly, 28, 36, 0, 360, [224, 36, 27, 255]);
        T(cv, f.limit.value, cx, ly + 11, 31, [16, 20, 24, 255], { align: 'center', font: 'bold' });
    }
}

/* ---------- the rev counter round BMW's gear: lamps of light; while the oil is cold its limit glows amber and moves ---------- */
function right(cv, f) {
    const cx = 320, cy = 338, r = 284, a0 = -135, a1 = 135, max = num(f.max) && f.max > 0 ? f.max : 7000, n = 70;
    const red = num(f.redline) ? f.redline : max, cold = f.cold && num(f.cold.rpm) ? f.cold.rpm : null, rpm = num(f.rpm) ? f.rpm : 0;
    const at = (k) => a0 + (a1 - a0) * Math.min(1, k / max);
    pool(cv, cx, cy, 330);
    for (let i = 0; i < n; i++) {
        const k0 = i / n * max, k1 = (i + 0.78) / n * max;
        let c = FAINT;
        if (k0 < rpm) c = cold !== null && k0 >= cold ? EMB : ICE;
        else if (k0 >= red) c = A(RED, 0.75);
        else if (cold !== null && k0 >= cold) c = A(EMB, 0.3);
        cv.arc(cx, cy, r - 6, r + 12, at(k0), at(k1), c);
    }
    if (rpm > 0) { cv.arc(cx, cy, r - 10, r + 16, a0, at(rpm), A(GLAC, 0.1)); cv.arc(cx, cy, r - 14, r + 20, a0, at(rpm), A(GLAC, 0.06)); }
    for (let k = 0; k <= max; k += 1000) {
        const t = P(cx, cy, r - 38, at(k));
        T(cv, k / 1000, t[0], t[1] + 9, 26, k >= red ? RED : k < rpm ? ICE : DIM, { align: 'center', font: 'num' });
    }
    if (cold !== null) {
        const a = at(cold), m0 = P(cx, cy, r + 20, a), m1 = P(cx, cy, r + 42, a - 2.6), m2 = P(cx, cy, r + 42, a + 2.6);
        cv.convex([m0, m1, m2], EMB);
    }
    T(cv, 'x1000 rpm', cx, cy + 126, 24, DIM, { align: 'center' });
}

/* ---------- the centre: our theme's temperatures, or the tile page ---------- */
function centreTheme(cv, f) {
    const x = 38, w = 436, rows = [];
    if (num(f.oil)) rows.push(['Oil', f.oil, f.cold ? 'warming up' : '', f.cold ? EMB : GLAC, Math.max(0.04, Math.min(1, (f.oil - 20) / 110))]);
    if (num(f.coolant)) rows.push(['Coolant', f.coolant, '', GLAC, Math.max(0.04, Math.min(1, (f.coolant - 20) / 100))]);
    if (f.mode) T(cv, f.mode, 256, 66, 26, GLAC, { align: 'center' });
    rows.forEach((q, i) => {
        const y = 140 + i * 104, warm = q[3] === EMB;
        T(cv, q[0], x, y, 26, DIM);
        if (q[2]) T(cv, q[2], x + 150, y, 24, EMB);
        const u = f.tempUnit || '°C', uw = cv.textWidth(u, 24, { literal: true });
        T(cv, u, x + w, y + 2, 24, DIM, { align: 'right' });
        T(cv, Math.round(q[1]), x + w - uw - 6, y + 4, 44, warm ? EMB : ICE, { align: 'right', font: 'num' });
        cv.roundRect(x, y + 22, w, 6, 3, [22, 32, 46, 255]); cv.roundRect(x, y + 22, Math.round(w * q[4]), 6, 3, q[3]);
    });
    if (num(f.outside)) {
        T(cv, 'Outside', 256 - 6, 404, 26, DIM, { align: 'right' });
        T(cv, Math.round(f.outside) + ' ' + (f.tempUnit || '°C'), 256 + 6, 404, 30, ICE, { font: 'num' });
    }
}
function centreTiles(cv, f) {
    const tw = 164, th = 128, g = 10, x0 = 0, y0 = 20, list = (f.tiles || []).filter((q) => q && num(q.value)).slice(0, 6);
    list.forEach((q, i) => {
        const x = x0 + (i % 3) * (tw + g), y = y0 + Math.floor(i / 3) * (th + g), c = q.warn ? EMB : GLAC;
        cv.roundRect(x, y, tw, th, 16, q.warn ? [38, 26, 14, 255] : CARD);
        cv.strokeRoundRect(x, y, tw, th, 16, MIN_LINE, q.warn ? A(EMB, 0.75) : [26, 36, 50, 255]);
        T(cv, q.label, x + 16, y + 34, 24, q.warn ? EMB : DIM);
        const s = q.decimals ? q.value.toFixed(q.decimals) : String(Math.round(q.value)), sw = cv.textWidth(s, 44, { literal: true, font: 'num' });
        T(cv, s, x + 16, y + 86, 44, q.warn ? EMB : ICE, { font: 'num' });
        if (q.unit) T(cv, q.unit, x + 22 + sw, y + 86, 24, DIM);
        const k = num(q.k) ? Math.max(0, Math.min(1, q.k)) : null;
        if (q.kind === 'arc' && k !== null) { const ax = x + tw - 32, ay = y + 32; cv.arc(ax, ay, 15, 21, -135, 135, [28, 40, 56, 255], { round: true }); if (k > 0.01) cv.arc(ax, ay, 15, 21, -135, -135 + 270 * k, c, { round: true }); }
        if (q.kind === 'bar' && k !== null) { cv.roundRect(x + 16, y + 104, tw - 32, 6, 3, [28, 40, 56, 255]); cv.roundRect(x + 16, y + 104, Math.max(6, (tw - 32) * k), 6, 3, c); }
        if (q.warn && q.note) T(cv, q.note, x + 16, y + 118, 24, EMB);
    });
    const ty = f.tyres;
    if (!ty || !ty.p) return;
    const cx = 256, cy = 360, p = ty.p, low = (w) => num(p[w]) && ty.target && num(ty.target[w]) && p[w] < ty.target[w] - (num(ty.lowBy) ? ty.lowBy : 0.2);
    if (!['FL', 'FR', 'RL', 'RR'].some((w) => num(p[w]))) return;
    cv.roundRect(cx - 82, cy - 30, 164, 60, 26, [18, 28, 42, 255]); cv.strokeRoundRect(cx - 82, cy - 30, 164, 60, 26, MIN_LINE, [40, 52, 68, 255]);
    cv.roundRect(cx - 34, cy - 22, 62, 44, 12, [10, 17, 27, 255]);
    [['FL', -56, -36], ['FR', 56, -36], ['RL', -56, 36], ['RR', 56, 36]].forEach((w) => cv.roundRect(cx + w[1] - 16, cy + w[2] - 7, 32, 14, 6, low(w[0]) ? EMB : [92, 111, 136, 255]));
    // every 4 s the tyres' temperatures in place of the pressures (main.js), where the car sends them
    const tt = ty.temps, showT = !!(tt && ['FL', 'FR', 'RL', 'RR'].some((w) => num(tt[w])));
    [['FL', -100, -14], ['FR', 100, -14], ['RL', -100, 54], ['RR', 100, 54]].forEach((w) => {
        const v = showT ? tt[w[0]] : p[w[0]];
        if (!num(v)) return;
        const s = showT ? String(Math.round(v)) : v.toFixed(1), unit = showT ? tt.unit || '°C' : ty.unit || 'bar', o = w[1] < 0 ? 'right' : 'left', c = !showT && low(w[0]) ? EMB : ICE;
        if (o === 'right') { const uw = cv.textWidth(unit, 24, { literal: true }); T(cv, unit, cx + w[1], cy + w[2], 24, DIM, { align: 'right' }); T(cv, s, cx + w[1] - uw - 6, cy + w[2], 34, c, { align: 'right', font: 'num' }); }
        else { const sw = cv.textWidth(s, 34, { literal: true, font: 'num' }); T(cv, s, cx + w[1], cy + w[2], 34, c, { font: 'num' }); T(cv, unit, cx + w[1] + sw + 6, cy + w[2], 24, DIM); }
    });
}
function centre(cv, f) {
    cv.clear(BLACK);
    if (f.look === 'tiles') centreTiles(cv, f); else centreTheme(cv, f);
}

function draw(name, cv, f) {
    if (name === 'left') left(cv, f); else if (name === 'right') right(cv, f); else centre(cv, f);
    return cv;
}

module.exports = { draw, REGIONS, CUTS, PANEL, MIN_TEXT, MIN_LINE };
