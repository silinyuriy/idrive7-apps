// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * Electric's illustrations for the info popups and How to use: each is draw(cv, x, y, w, h, t), t in seconds, drawn
 * every frame so they move. Own drawings only (no BMW artwork). Every end is round. Data colours are the fixed ones.
 */
function ui() {
    try { return require('./garage_ui'); }
    catch (e) { return require('../../lib/ui'); }
}
const UI = ui();
const C = UI.C;
const K = { get DARK() { return UI.tint('#2a3f63'); }, get GREY() { return UI.tint('#9fb0c8'); } };
const lit = { align: 'center', literal: true };
const ease = (p) => p * p * (3 - 2 * p);
const tri = (t, period) => { const p = (t / period) % 1; return p < 0.5 ? p * 2 : 2 - p * 2; };
/** The shared Units choice (lib/units.js of(), pages.js sets it each frame): distances drawn in it. */
const UNITS = (function () { try { return require('./garage_units'); } catch (e) { return require('../../lib/units'); } })();
let UNIT = UNITS.of();
function setUnits(u) { UNIT = u && u.dist ? u : UNITS.of(u); }

/** A battery pack seen from the side: the charge fills it, the engine start mark under the bottom. */
function pack(cv, x, y, w, h, frac, col, mark) {
    cv.strokeRoundRect(x, y, w, h, 12, 4, K.GREY);
    cv.roundRect(x + w, y + h * 0.32, 12, h * 0.36, 4, K.GREY);
    const f = Math.max(0, Math.min(1, frac));
    if (f > 0.02) cv.roundRect(x + 8, y + 8, (w - 16) * f, h - 16, 7, col);
    if (mark != null) {
        const mx = x + 8 + (w - 16) * mark;
        cv.line(mx, y - 8, mx, y + h + 8, 3, C.amber);
    }
}

function packArt(cv, x, y, w, h, t) {
    const p = ease(tri(t, 6)), cx = x + w / 2, pw = Math.min(360, w - 120);
    pack(cv, cx - pw / 2, y + 70, pw, 110, 0.15 + 0.8 * p, C.green, 0.11);
    cv.text(Math.round(15 + 80 * p) + ' %', cx, y + 52, 32, C.text, { font: 'bold', align: 'center', literal: true });
    cv.text('the engine starts at the amber line', cx, y + 220, 16, C.amber, lit);
    cv.text('only the charge above it is electric range', cx, y + h - 26, 15, C.dim, lit);
}

function rangeArt(cv, x, y, w, h, t) {
    const cx = x + w / 2, p = (t % 8) / 8, road = y + 150;
    cv.line(x + 40, road, x + w - 40, road, 4, K.DARK);
    const bands = ['town', 'country', 'motorway'], bw = (w - 80) / 3;
    bands.forEach((b, i) => {
        const on = Math.floor(p * 3) === i;
        cv.text(b, x + 40 + bw * (i + 0.5), road + 34, 16, on ? C.text : C.dim, lit);
        cv.line(x + 50 + bw * i, road - 10, x + 30 + bw * (i + 1), road - 10, 6, on ? C.green : K.DARK);
    });
    const km = [44, 36, 26][Math.floor(p * 3)];
    cv.text(Math.round(UNIT.dist(km)) + ' ' + UNIT.distU, cx, y + 90, 40, C.text, { font: 'bold', align: 'center', literal: true });
    cv.text('learned per speed: faster costs more per ' + (UNIT.miles ? 'mile' : 'km'), cx, y + h - 26, 15, C.dim, lit);
}

function climateArt(cv, x, y, w, h, t) {
    const cx = x + w / 2, p = tri(t, 5);
    for (let i = 0; i < 3; i++) {
        const xx = cx - 60 + i * 60, pts = [];
        for (let k = 0; k <= 12; k++) pts.push([xx + 10 * Math.sin(k / 2 + t * 3 + i), y + 170 - k * 9]);
        cv.stroke(pts, 5, UI.withAlpha(C.orange, 0.4 + 0.6 * p));
    }
    cv.text((0.8 + 1.6 * p).toFixed(1) + ' kW', cx, y + 220, 30, C.text, { font: 'bold', align: 'center', literal: true });
    cv.text('heating costs range by the hour: more of it in slow traffic', cx, y + h - 26, 15, C.dim, lit);
}

function flowArt(cv, x, y, w, h, t) {
    const p = (t % 6) / 6, regen = p > 0.6, cy = y + 120, bx = x + 80, wx = x + w - 120;
    pack(cv, bx, cy - 35, 120, 70, 0.6, C.green);
    cv.circle(wx, cy, 38, K.DARK); cv.circle(wx, cy, 18, K.GREY);
    const n = 5;
    for (let i = 0; i < n; i++) {
        let q = ((t * 0.8 + i / n) % 1);
        if (regen) q = 1 - q;
        const px = bx + 140 + (wx - 60 - bx - 140) * q;
        cv.circle(px, cy, 7, regen ? C.blue : C.orange);
    }
    cv.text(regen ? 'regen: braking energy back into the battery' : 'driving: the battery feeds the motor', x + w / 2, y + 220, 17, regen ? C.blue : C.orange, lit);
    cv.text('+ the battery gives power, - it takes it', x + w / 2, y + h - 26, 15, C.dim, lit);
}

function cellsArt(cv, x, y, w, h, t) {
    const n = 24, bw = (w - 100) / n, base = y + 200;
    let lo = 0, hi = 0;
    const v = [];
    for (let i = 0; i < n; i++) { v.push(0.5 + 0.12 * Math.sin(i * 1.7 + t) - (i === 9 ? 0.25 : 0)); }
    v.forEach((q, i) => { if (q < v[lo]) lo = i; if (q > v[hi]) hi = i; });
    v.forEach((q, i) => {
        const col = i === lo ? C.amber : i === hi ? C.green : K.GREY;
        cv.roundRect(x + 50 + i * bw + 2, base - q * 140, bw - 4, q * 140, (bw - 4) / 2, col);
    });
    cv.text('lowest in amber, highest in green: the spread between them', x + w / 2, y + h - 26, 15, C.dim, lit);
}

function plugArt(cv, x, y, w, h, t) {
    const p = ease((t % 6) / 6), cx = x + w / 2, pw = Math.min(300, w - 160);
    pack(cv, cx - pw / 2 + 30, y + 80, pw, 90, 0.3 + 0.5 * p, C.green);
    const px = cx - pw / 2 - 40, py = y + 125;
    cv.roundRect(px - 22, py - 18, 44, 36, 8, K.GREY);
    cv.line(px - 8, py - 18, px - 8, py - 34, 5, K.GREY); cv.line(px + 8, py - 18, px + 8, py - 34, 5, K.GREY);
    cv.line(px + 22, py, cx - pw / 2 + 30, py, 4, UI.withAlpha(C.green, 0.5 + 0.5 * tri(t, 1)));
    cv.text(Math.round(30 + 50 * p) + ' %, ' + Math.round(55 - 50 * p) + ' min to 80 %', cx, y + 220, 18, C.text, lit);
    cv.text('from the power going in now', cx, y + h - 26, 15, C.dim, lit);
}

function shareArt(cv, x, y, w, h, t) {
    const p = ease(tri(t, 7)), bw = w - 120, x0 = x + 60, yy = y + 110;
    cv.roundRect(x0, yy, bw, 26, 13, C.amber);
    cv.roundRect(x0, yy, Math.max(26, bw * (0.3 + 0.6 * p)), 26, 13, C.green);
    cv.text('electric', x0, yy + 60, 17, C.green, { literal: true });
    cv.text('engine', x0 + bw, yy + 60, 17, C.amber, { align: 'right', literal: true });
    cv.text(Math.round(30 + 60 * p) + ' % electric', x + w / 2, yy - 24, 28, C.text, { font: 'bold', align: 'center', literal: true });
    cv.text(UNIT.distU + ' with the engine stopped against ' + UNIT.distU + ' with it running', x + w / 2, y + h - 26, 15, C.dim, lit);
}

function b48Art(cv, x, y, w, h, t) {
    const cx = x + w / 2, p = tri(t, 4);
    pack(cv, cx - 200, y + 80, 130, 70, 0.6, C.green);
    pack(cv, cx + 70, y + 90, 90, 50, 0.8, C.blue);
    cv.text('48 V', cx - 135, y + 180, 18, C.text, lit); cv.text('12 V', cx + 115, y + 180, 18, C.text, lit);
    for (let i = 0; i < 4; i++) cv.circle(cx - 50 + i * 30 + 30 * ((t * 0.7) % 1), y + 115, 6, UI.withAlpha(C.orange, 0.4 + 0.6 * p));
    cv.text('the converter charges the 12 V battery from the 48 V one', cx, y + h - 26, 15, C.dim, lit);
}

function modeArt(cv, x, y, w, h, t) {
    const names = ['Electric', 'Hybrid', 'Sport'], i = Math.floor(t / 2) % 3, cx = x + w / 2;
    names.forEach((n, k) => cv.text(n, cx + (k - 1) * 160, y + 120, k === i ? 26 : 20, k === i ? C.text : C.dim, { font: k === i ? 'bold' : 'label', align: 'center', literal: true }));
    cv.line(cx + (i - 1) * 160 - 40, y + 138, cx + (i - 1) * 160 + 40, y + 138, 4, C.green);
    cv.text(['the engine starts only when it has to', 'the car mixes engine and motor', 'the engine runs, the motor helps'][i], cx, y + 200, 17, C.text, lit);
    cv.text('the mode the car reports, set with its own buttons', cx, y + h - 26, 15, C.dim, lit);
}

module.exports = { packArt, rangeArt, climateArt, flowArt, cellsArt, plugArt, shareArt, b48Art, modeArt, pack, setUnits };
