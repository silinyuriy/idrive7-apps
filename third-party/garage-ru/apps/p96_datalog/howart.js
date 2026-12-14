// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * How to use pictures for the pages that had none of their own: Drift (the page's own scene), Cockpit sets, Clips and
 * Bottleneck. Each is draw(cv, x, y, w, h, t), t in seconds; they show what to tap and what happens then.
 */
function lib() { try { return require('./garage_ui'); } catch (e) { return require('../../lib/ui'); } }
function car3d() { try { return require('./garage_car3d'); } catch (e) { return require('../../lib/car3d'); } }
const UI = lib(), C = UI.C;
const { Scene } = require('./driftscene');
const { colour, thousands } = require('./drifthud');
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const ease = (u) => { u = clamp(u, 0, 1); return u * u * (3 - 2 * u); };
const words = (cv, s, cx, y, c, size, bold) => cv.text(s, cx, y, size || 16, c || C.soft, { align: 'center', font: bold ? 'bold' : 'label', literal: true });
const face = (cv, x, y, w, h, on) => { cv.roundRect(x, y, w, h, 10, UI.withAlpha(C.text, on ? 0.13 : 0.07)); if (on) cv.strokeRoundRect(x, y, w, h, 10, 2, C.accent); };
/** A finger on the screen: a ring that closes as it presses. */
function finger(cv, x, y, down) {
    cv.circle(x, y, 13, UI.withAlpha(C.text, 0.25 + 0.4 * down));
    cv.arc(x, y, 19 - 4 * down, 21 - 4 * down, 0, 360, UI.withAlpha(C.text, 0.8));
}

/* ---------- Drift: the page's own scene, left and right and straight again ---------- */

const LOOP = 8;
const drift = { scene: new Scene(), t: null, heading: 0, points: 0 };
function driftArt(cv, x, y, w, h, t) {
    const D = drift, dt = D.t === null || t < D.t || t - D.t > 0.5 ? 0 : t - D.t, p = t % LOOP;
    const angle = p < 1 ? 0 : p < 4 ? 34 * ease((p - 1) / 0.9) * (1 - ease((p - 3.2) / 0.8)) : -36 * ease((p - 4) / 0.7) * (1 - ease((p - 6.2) / 0.9));
    if (D.t === null || dt === 0 && Math.abs(t - D.t) > 0.5) D.scene.reset();
    if (p < 1) D.points = 0;
    D.t = t; D.heading += angle * 0.9 * dt; D.points += Math.abs(angle) > 10 ? Math.abs(angle) * 14 * dt : 0;
    D.scene.advance(Math.min(dt, 0.1), { angle: angle, heading: D.heading, road: -angle * 0.8, kmh: 50, rear: Math.abs(angle), brake: false });
    const cx = x + w / 2, a = Math.abs(D.scene.beta);
    D.scene.draw(cv, cx, y + h * 0.54, { small: true, left: x - 6, right: x + w - 4, top: y + 46, bottom: y + h - 96, paint: car3d().paint(), colour: colour });
    words(cv, thousands(D.points) + ' points', cx, y + 34, C.text, 26, true);
    words(cv, a < 3 ? 'straight' : a.toFixed(0) + '° ' + (D.scene.beta > 0 ? 'nose left' : 'nose right'), cx, y + h - 16, a >= 10 ? colour(a) : C.soft, 20, true);
}

/* ---------- DSC and DTC: standing still, DTC with one press, DSC off with two, DSC on again at any speed ---------- */

function dscArt(cv, x, y, w, h, t) {
    const p = t % 11, cx = x + w / 2, mode = p < 2 ? 0 : p < 5.2 ? 1 : p < 9.4 ? 2 : 0, moving = p > 6.6, armed = p >= 4 && p < 5.2;
    const kmh = !moving ? 0 : Math.round(46 * ease((p - 6.6) / 1.4)), names = ['DSC on', 'DTC', 'DSC off'], gap = 10, bw = (w - 24 - 2 * gap) / 3, by = y + h * 0.56, bh = 56;
    words(cv, String(kmh), cx - 16, y + h * 0.26, C.text, 64, true);
    words(cv, 'km/h', cx + 18 + cv.textWidth(String(kmh), 64, { font: 'bold', literal: true }) / 2, y + h * 0.26, C.soft, 18);
    words(cv, moving ? 'driving' : 'standing still', cx, y + h * 0.26 + 34, moving ? C.soft : C.green, 18, true);
    const at = (i) => x + 12 + i * (bw + gap);
    names.forEach((s, i) => {
        const on = i === mode, dim = moving && i > 0 && !on;
        cv.roundRect(at(i), by, bw, bh, 12, on ? C.accent : UI.withAlpha(C.text, dim ? 0.04 : 0.1));
        words(cv, s, at(i) + bw / 2, by + 35, on ? C.onAccent : dim ? C.dim : C.text, 19, on);
    });
    // the presses: DTC at 2, DSC off at 4 and 5.2, DSC on at 9.4
    [[2, 1], [4, 2], [5.2, 2], [9.4, 0]].forEach((q) => { const d = p - q[0]; if (d > -0.5 && d < 0.4) finger(cv, at(q[1]) + bw * 0.72, by + bh * 0.72, 1 - clamp(Math.abs(d) * 3, 0, 1)); });
    words(cv, armed ? 'press it again' : p >= 9.4 ? 'DSC on: always, also while driving' : moving ? 'DTC and DSC off wait until you stop' : mode === 2 ? 'nothing catches a slide now' : mode === 1 ? 'the wheels may slip more' : 'as the car starts', cx, y + h - 22, armed ? C.amber : C.soft, 17, true);
}

/* ---------- Cockpit sets: hold the name, drag a tile onto the cockpit ---------- */

function cockpitArt(cv, x, y, w, h, t) {
    const p = t % 7, tw = Math.min(124, (w - 44) / 3), th = Math.min(78, (h - 150) / 3), x0 = x + (w - 3 * tw - 24) / 2, y0 = y + 62;
    const at = (i) => [x0 + (i % 3) * (tw + 12), y0 + Math.floor(i / 3) * (th + 12)];
    const tile = (q, name, value, on) => { face(cv, q[0], q[1], tw, th, on); cv.text(name, q[0] + 12, q[1] + 22, 13, C.sub, { font: 'label', literal: true }); cv.text(value, q[0] + 12, q[1] + th - 14, 24, C.text, { font: 'num', literal: true }); };
    // the sets' names over it
    const hold = p < 1.2;
    face(cv, x0, y, tw, 38, true); words(cv, 'Track', x0 + tw / 2, y + 25, C.accent, 16, true);
    face(cv, x0 + tw + 12, y, tw, 38, false); words(cv, 'City', x0 + tw * 1.5 + 12, y + 25, C.soft, 16);
    face(cv, x0 + 2 * (tw + 12), y, 44, 38, false); words(cv, '+', x0 + 2 * (tw + 12) + 22, y + 26, C.soft, 20);
    const mv = ease((p - 2) / 1.5), dropped = p >= 3.6, from = at(6), to = at(4), hole = !dropped;
    [['Boost', (1.1 + 0.1 * Math.sin(t * 2)).toFixed(1)], ['Speed', String(Math.round(84 + 6 * Math.sin(t)))], ['Oil', '98°'], ['Power', String(Math.round(212 + 20 * Math.sin(t * 1.3)))], null, ['Tyres', '2.4']].forEach((q, i) => {
        const b = at(i);
        if (q) { tile(b, q[0], q[1], false); return; }
        if (hole) cv.strokeRoundRect(b[0], b[1], tw, th, 10, 1.5, UI.withAlpha(C.accent, p > 1.2 ? 0.8 : 0.3));
        else tile(b, 'g', '0.4', p < 4.6);
    });
    // the tiles to choose from, one of them carried up
    if (p > 1.2 && p < 6.6) {
        [['g', '0.4'], ['Gear', '4'], ['Altitude', '120']].forEach((q, i) => { if (i || !(p > 2)) tile(at(6 + i), q[0], q[1], false); });
    }
    if (p > 2 && !dropped) tile([from[0] + (to[0] - from[0]) * mv, from[1] + (to[1] - from[1]) * mv], 'g', '0.4', true);
    if (hold) finger(cv, x0 + tw / 2, y + 22, ease(p * 3));
    else if (p < 3.9) finger(cv, from[0] + (to[0] - from[0]) * mv + tw * 0.62, from[1] + (to[1] - from[1]) * mv + th * 0.6, p > 1.8 ? 1 : 0.3);
    words(cv, hold ? 'hold the name to arrange' : dropped ? 'kept on this set' : 'drag a tile onto the cockpit', x + w / 2, y + h - 14, dropped ? C.green : C.soft, 17, true);
}

/* ---------- Clips: the last minute runs along, a hard stop saves it ---------- */

function clipsArt(cv, x, y, w, h, t) {
    const p = t % 8, px = x + 16, pw = w - 32, ph = Math.min(130, h * 0.36), py = y + 52, base = py + ph, hit = 3.2, lim = 0.8;
    const g = (s) => { const u = s - hit, q = Math.abs(u) < 0.5 ? Math.cos(u * Math.PI) : 0; return clamp(0.16 + 0.1 * Math.sin(s * 5) + 0.06 * Math.sin(s * 11) + q * 0.82, 0.02, 1.1); };
    const now = Math.min(p, 4.4), ty = base - ph * lim / 1.15, saved = p > 4.4;
    cv.roundRect(px - 8, py - 8, pw + 16, ph + 16, 10, UI.withAlpha(C.text, 0.06));
    if (saved) cv.roundRect(px - 8, py - 8, pw + 16, ph + 16, 10, UI.withAlpha(C.green, 0.12 * clamp((p - 4.4) * 3, 0, 1)));
    for (let X = 0; X < pw; X += 16) cv.line(px + X, ty, px + X + 7, ty, 1.5, UI.withAlpha(C.amber, 0.8));
    const pts = [];
    for (let i = 0; i <= 70; i++) { const s = now - 4 + i / 70 * 4; pts.push([px + pw * i / 70, base - ph * g(s) / 1.15]); }
    UI.curve(cv, pts, 3.5, C.accent);
    const hard = now - hit;
    if (hard > 0) { const hx = px + pw * (1 - hard / 4); cv.circle(hx, base - ph * g(hit) / 1.15, 7, C.red); }
    words(cv, hard > -0.1 ? 'hard braking' : 'the last minute, in memory only', x + w / 2, y + 28, hard > -0.1 ? C.amber : C.soft, 18, true);
    const ry = base + 34, rh = 54, k = ease((p - 4.4) / 0.6);
    if (k > 0) {
        cv.alpha(k);
        face(cv, px - 8, ry + (1 - k) * 18, pw + 16, rh, true);
        cv.text('18:40', px + 8, ry + (1 - k) * 18 + 34, 19, C.text, { font: 'bold', literal: true });
        cv.text('84 km/h   1.0 g', px + 76, ry + (1 - k) * 18 + 34, 16, C.soft, { font: 'label', literal: true });
        // the play mark, then the clip running
        const bx = px + pw - 24, by = ry + (1 - k) * 18 + rh / 2;
        cv.fill([[bx - 7, by - 10], [bx + 11, by], [bx - 7, by + 10]], C.accent);
        if (p > 5.6) cv.roundRect(px + 4, ry + rh - 7, (pw - 8) * clamp((p - 5.6) / 2.2, 0, 1), 4, 2, C.accent);
        cv.alpha(1);
        if (p > 5 && p < 5.9) finger(cv, bx, by, ease((p - 5) * 2.5));
    }
    words(cv, p > 5.6 ? 'played back' : saved ? 'saved by itself' : 'past the line it is saved', x + w / 2, y + h - 14, saved ? C.green : C.soft, 17, true);
}

/* ---------- Bottleneck: a pull, every part judged, the one that holds the car back on top ---------- */

const PARTS = [['Turbo and boost', 0], ['Charge air', 2], ['Spark', 1], ['Fuel', 0], ['Exhaust', 0]];
function bottleneckArt(cv, x, y, w, h, t) {
    const p = t % 9, px = x + 12, pw = w - 24, pull = clamp(p / 2.6, 0, 1), rh = Math.min(48, (h - 130) / 5), y0 = y + 84;
    cv.text('full throttle, 3rd gear', px, y + 24, 16, C.soft, { font: 'label', literal: true });
    cv.text(Math.round(2500 + 4000 * ease(pull)) + ' rpm', px + pw, y + 24, 20, C.text, { font: 'bold', align: 'right', literal: true });
    cv.roundRect(px, y + 38, pw, 10, 5, C.track);
    cv.roundRect(px, y + 38, Math.max(10, pw * ease(pull)), 10, 5, pull > 0.9 ? C.green : C.accent);
    // judged one after the other, then the worst goes up
    const sort = ease((p - 5.2) / 0.8), place = [2, 0, 1, 3, 4];
    PARTS.forEach((q, i) => {
        const seen = p > 2.8 + i * 0.42, ry = y0 + (i + (place[i] - i) * sort) * rh, col = !seen ? C.dim : [C.green, C.amber, C.red][q[1]], top = q[1] === 2 && sort > 0.9;
        face(cv, px, ry, pw, rh - 7, top);
        cv.circle(px + 20, ry + (rh - 7) / 2, 7, seen ? col : C.track);
        cv.text(q[0], px + 38, ry + (rh - 7) / 2 + 6, 17, C.text, { font: top ? 'bold' : 'label', literal: true });
        if (seen) cv.text(['fine', 'a little', 'too hot'][q[1]], px + pw - 14, ry + (rh - 7) / 2 + 6, 16, col, { font: 'bold', align: 'right', literal: true });
    });
    words(cv, p < 2.8 ? 'one hard pull' : sort < 0.9 ? 'every part is judged' : 'start here: a better intercooler', x + w / 2, y + h - 12, sort < 0.9 ? C.soft : C.amber, 17, true);
}

module.exports = { driftArt, dscArt, cockpitArt, clipsArt, bottleneckArt };
