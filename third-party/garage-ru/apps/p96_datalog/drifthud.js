// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * The Drift page: the live scene (driftscene.js) with the numbers (slide.js) round it, the list of slides, and a slide
 * played again from any side, slowly if wanted.
 *
 *   pageDrift(cv, m, { U, info, when })      U: the units, info: INFO, when(ms): a time as text
 *   m.ui.drift: null (live), 'list', or the slide's time while it is played (number)
 */
function lib() { try { return require('./garage_ui'); } catch (e) { return require('../../lib/ui'); } }
function car3d() { try { return require('./garage_car3d'); } catch (e) { return require('../../lib/car3d'); } }
const UI = lib(), C = UI.C, RAD = Math.PI / 180;
const S = require('./slide');
const { Scene, TRAIL_N } = require('./driftscene');
const L = require('./driftlight');
const isNum = (x) => typeof x === 'number' && isFinite(x);
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const out3 = (u) => 1 - Math.pow(1 - clamp(u, 0, 1), 3);
const lit = { literal: true };

/** The angle's colour, the same on the ground, the marks and the numbers: the accent, orange round 32, red from 55. */
const HOT = '#ffab1f', TOP = '#ff3b2f';
function colour(a) {
    return a < 16 ? C.accent : a < 24 ? UI.mix(C.accent, HOT, (a - 16) / 8) : a < 36 ? HOT : a < 55 ? UI.mix(HOT, TOP, (a - 36) / 19) : TOP;
}
const thousands = (n) => String(Math.round(n)).replace(/(\d)(?=(\d{3})+$)/g, '$1 ');

/* ---------- what the page keeps between two frames ---------- */
const live = { scene: new Scene(), seen: null, toasts: [], end: null, pop: 0, shown: 0, src: null };
const play = { at: null, scene: new Scene(), ms: 0, last: 0, run: true, speed: 1, view: 0, turn: 0, over: false };

function dataOf(m) {
    const s = m.slide(), v = m.v, n = s.now;
    return { angle: n ? n.angle : 0, heading: s.heading, road: n ? n.road : (isNum(v.steer) ? v.steer / s.ratio : 0), kmh: isNum(v.speed) ? v.speed : 0, rear: n ? n.rear : 0, brake: isNum(v.gLong) && v.gLong < -0.2, wheels: v.wheels };
}
/** New events of the slide: what comes in, pulses and the result. */
function events(s, now) {
    if (live.src !== s) { live.src = s; live.seen = s.eventN; live.toasts = []; live.end = null; live.shown = 0; live.scene.reset(); }
    s.events.forEach((e) => {
        if (e.n <= live.seen) return;
        live.seen = e.n;
        if (e.kind === 'start') { live.end = null; live.toasts = []; live.shown = 0; }
        if (e.kind === 'bonus') { live.toasts.unshift({ t: now, text: e.text, points: e.points }); live.toasts.length = Math.min(4, live.toasts.length); live.scene.pulse(C.accent); }
        if (e.kind === 'step') { live.pop = now; live.scene.pulse(HOT); }
        if (e.kind === 'end' || e.kind === 'spin') live.end = { t: now, e: e };
    });
}

/* ---------- parts ---------- */

/** The multiplier: its number in a ring that fills up to the next step, with its own light. */
function multRing(cv, cx, cy, mult, fill, hot) {
    const u = clamp(hot, 0, 1), r = 28 + 7 * u, col = mult >= 4 ? TOP : mult >= 2 ? HOT : C.accent;
    L.glow(cv, cx, cy, r * 2.1, r * 2.1, col, 0.4 + 0.5 * u);
    cv.circle(cx, cy, r + 1, UI.look.theme === 'light' ? [255, 255, 255, 235] : [5, 12, 26, 235]);
    cv.arc(cx, cy, r - 4, r, 0, 360, UI.withAlpha(C.text, 0.14));
    if (fill > 0.01) cv.arc(cx, cy, r - 4, r, 0, 360 * clamp(fill, 0, 1), col, { round: true });
    cv.text('x' + mult, cx, cy + 8 + 2 * u, 24 + 6 * u, mult > 1 ? col : C.text, { font: 'bold', align: 'center', literal: true });
}
function star(cv, cx, cy, r, col) {
    const p = [];
    for (let i = 0; i < 10; i++) { const a = i * 36 * RAD, q = i % 2 ? r * 0.44 : r; p.push([cx + Math.sin(a) * q, cy - Math.cos(a) * q]); }
    cv.fill(p, col);
}
/** A thin bar with a lit end. */
function bar(cv, x, y, w, part, col) {
    const f = w * clamp(part, 0, 1);
    cv.roundRect(x, y, w, 4, 2, UI.withAlpha(C.text, 0.13));
    if (f < 2) return;
    cv.roundRect(x, y, Math.max(4, f), 4, 2, col);
    L.glow(cv, x + f, y + 2, 22, 13, col, 0.7);
    cv.roundRect(x + f - 2, y - 3, 3, 10, 1.5, UI.mix(col, '#ffffff', 0.6));
}
/** Name, number and a bar of how much of the most it is. */
function meter(cv, x, y, w, name, value, unit, part, col, d) {
    cv.text(name, x, y, 15, C.sub, { font: 'label', literal: true });
    const t = isNum(value) ? value.toFixed(d || 0) : '--';
    cv.text(t + unit, x + w, y, 20, C.strong, { font: 'bold', align: 'right', literal: true });
    bar(cv, x, y + 10, w, part, col || C.accent);
}
/** Half a dial round the number: 0 in the middle, 90 at each end, the best slide's angle marked both ways. */
function dial(cv, cx, cy, r, angle, best, col) {
    const p = (d) => -clamp(d, -90, 90), th = 9, at = (d, q) => { const a = d * RAD; return [cx + Math.sin(a) * q, cy - Math.cos(a) * q]; };
    const tick = (d, r0, r1, w, c) => { const a = at(d, r0), b = at(d, r1); cv.line(a[0], a[1], b[0], b[1], w, c); };
    cv.arc(cx, cy, r - th, r, -90, 90, UI.withAlpha(C.text, 0.11));
    cv.arc(cx, cy, r - th - 14, r - th - 13, -90, 90, UI.withAlpha(C.text, 0.16));
    [-1, 1].forEach((s) => cv.arc(cx, cy, r - 2, r, Math.min(s * 55, s * 90), Math.max(s * 55, s * 90), UI.withAlpha(TOP, 0.75)));
    for (let d = -90; d <= 90; d += 10) {
        const big = d % 30 === 0, on = Math.abs(angle) > 0.8 && (angle > 0 ? d <= 0 && d >= p(angle) : d >= 0 && d <= p(angle));
        tick(d, r + 4, r + (big ? 12 : 8), big ? 2 : 1.3, on ? col : UI.withAlpha(C.text, big ? 0.6 : 0.28));
        if (big && d && Math.abs(d) < 90) { const q = at(d, r + 22); cv.text(String(Math.abs(d)), q[0], q[1] + 4, 13, on ? col : C.soft, { font: 'label', align: 'center', literal: true }); }
    }
    if (Math.abs(angle) > 0.8) {
        const a0 = Math.min(0, p(angle)), a1 = Math.max(0, p(angle)), e = at(p(angle), r - th / 2);
        for (let i = 5; i > 0; i--) cv.arc(cx, cy, r - th - 2.4 * i, r + 2.4 * i, a0, a1, UI.withAlpha(col, 0.05));
        cv.arc(cx, cy, r - th, r, a0, a1, col);
        cv.arc(cx, cy, r - 2.5, r, a0, a1, UI.mix(col, '#ffffff', 0.45));
        L.glow(cv, e[0], e[1], 30, 30, col, 0.8);
    }
    if (isNum(best) && best > 0) [-1, 1].forEach((s) => tick(s * Math.min(90, best), r - th - 4, r + 3, 2, C.green));
    tick(p(angle), r - th - 13, r + 7, 3.5, C.text);
}
/** The last seconds of the angle: the nose to the left up, to the right down, newest at the right. */
function trace(cv, x, y, w, h, trail) {
    const n = TRAIL_N, bw = w / n, mid = y + h / 2, from = n - trail.length;
    cv.line(x, mid, x + w, mid, 1, UI.withAlpha(C.text, 0.2));
    trail.forEach((q, i) => {
        const a = Math.abs(q[1]), t = clamp(a / 60, 0, 1) * h / 2;
        if (t < 1) return;
        const k = 0.25 + 0.75 * (from + i) / n;
        cv.roundRect(x + (from + i) * bw, q[1] > 0 ? mid - t : mid, Math.max(1.5, bw - 1), t, 0.8, UI.withAlpha(colour(a), k));
    });
}

/*
 * What the car sends as it is, while the angle cannot be worked out: the page showed nothing at all until the first corners
 * were learned, no speed either (owner 2026-12-09 03:22). Without any of it: null.
 */
function plain(v, trail) {
    const d = { angle: null, front: null, rear: null, counter: null, steady: 0, trail: trail, turn: isNum(v.yaw) ? v.yaw : null, g: isNum(v.gLat) ? v.gLat : null, kmh: isNum(v.speed) ? v.speed : null, road: isNum(v.steer) ? v.steer : null };
    return [d.turn, d.g, d.kmh, d.road].some(isNum) ? d : null;
}
/** What the angle still needs from the car, in words; null when it has all. */
function lacks(v) {
    const no = [['speed', 'speed'], ['yaw', 'turn rate'], ['gLat', 'sideways g'], ['steer', 'steering wheel angle']].filter((q) => !isNum(v[q[0]]) && !(q[0] === 'yaw' && v.speed < 0.5)).map((q) => q[1]);
    return no.length ? no.join(', ').replace(/, ([^,]*)$/, ' and $1') : null;
}
/** Left and right of the scene. d: { angle, front, rear, counter, turn, g, steady, kmh, trail } or null. */
function sides(cv, o, d, best, B) {
    const U = o.U, w = B.side, T = B.T, H = B.H, X = B.L, R = B.R, pad = 20, iw = w - 2 * pad, known = !!d && isNum(d.angle), a = known ? Math.abs(d.angle) : 0, col = colour(a), dash = '--';
    UI.card(cv, X, T, w, H, 'Angle', { info: o.info.slip });
    const cx = X + w / 2, r = Math.min(w / 2 - 40, (H - 190) * 0.5), cy = T + 72 + r;
    if (a > 3) L.glow(cv, cx, cy - 18, r * 1.15, r * 0.9, col, clamp(a / 60, 0.1, 0.5));
    dial(cv, cx, cy, r, known ? d.angle : 0, best ? best.peak : null, col);
    cv.text(known ? a.toFixed(0) + '°' : dash, cx + (known ? 7 : 0), cy + 4, Math.min(64, r * 0.74), known ? (a >= S.ON_DEG ? UI.mix(col, '#ffffff', UI.look.theme === 'light' ? 0 : 0.35) : C.strong) : C.dim, { font: 'num', align: 'center', literal: true });
    cv.text(!d ? 'no signal' : !known ? 'not known yet' : a < 3 ? 'straight' : d.angle > 0 ? 'nose left' : 'nose right', cx, cy + 27, 15, C.soft, { align: 'center', font: 'label', literal: true });
    // three numbers side by side
    const y0 = cy + 62, cw = iw / 3;
    [known || !d ? ['Counter', known ? d.counter.toFixed(0) + '°' : dash] : ['Steering', isNum(d.road) ? Math.abs(d.road).toFixed(0) + '°' : dash], ['Turn °/s', d && isNum(d.turn) ? Math.abs(d.turn).toFixed(0) : dash], ['Side g', d && isNum(d.g) ? Math.abs(d.g).toFixed(2) : dash]].forEach((q, i) => {
        const mx = X + pad + cw * (i + 0.5);
        UI.fitText(cv, q[0], mx, y0, 14, C.sub, { font: 'label', align: 'center', literal: true }, cw - 6);
        cv.text(q[1], mx, y0 + 27, 24, C.strong, { font: 'bold', align: 'center', literal: true });
        if (i) cv.line(X + pad + cw * i, y0 - 10, X + pad + cw * i, y0 + 28, 1, UI.withAlpha(C.text, 0.18));
    });
    const ty = y0 + 46, th = T + H - 18 - ty;
    if (th > 30) trace(cv, X + pad, ty, iw, Math.min(130, th), d && d.trail || []);
    // right
    const x = R - w, sp = d && isNum(d.kmh) ? U.speed(d.kmh) : null, tx = isNum(sp) ? sp.toFixed(0) : dash;
    UI.card(cv, x, T, w, H, 'Speed', { info: o.info.slipTyres });
    const nw = cv.textWidth(tx, 70, { font: 'num', literal: true });
    cv.text(tx, x + pad, T + 104, 70, C.strong, { font: 'num', literal: true });
    cv.text(U.speedU, x + pad + nw + 8, T + 104, 18, C.soft, lit);
    bar(cv, x + pad, T + 120, iw, d ? d.kmh / 140 : 0, C.accent);
    const ry = T + 160, rs = Math.min(48, (H - 260) / 3);
    meter(cv, x + pad, ry, iw, 'Front tyres slip', d ? d.front : null, '°', d ? d.front / 60 : 0, colour(d ? d.front * 1.6 : 0));
    meter(cv, x + pad, ry + rs, iw, 'Rear tyres slip', d ? d.rear : null, '°', d ? d.rear / 60 : 0, col);
    const sy = ry + 2 * rs, n = 12, bw = (iw - (n - 1) * 4) / n, on = d ? Math.round(d.steady * n) : 0;
    cv.text('Held steady', x + pad, sy, 15, C.sub, { font: 'label', literal: true });
    if (on) L.glow(cv, x + pad + on * (bw + 4) / 2, sy + 15, on * (bw + 4) * 0.62, 18, C.accent, 0.35);
    for (let i = 0; i < n; i++) cv.roundRect(x + pad + i * (bw + 4), sy + 9, bw, 12, 2, i < on ? UI.mix(C.accent, C.green, i / n) : UI.withAlpha(C.text, 0.12));
    return { x: x + pad, w: iw, y: sy + 46, bottom: T + H };
}
/** The points, the multiplier and what is coming in, over the car. */
function score(cv, cx, y, points, mult, fill, pop, toasts, now, right) {
    const tx = thousands(points), size = 66 + 8 * pop, w = cv.textWidth(tx, size, { font: 'num', literal: true }), col = mult >= 4 ? TOP : mult >= 2 ? HOT : C.accent, lw = Math.max(150, w / 2 + 50);
    cv.text(tx, cx, y + 50, size, C.text, { font: 'num', align: 'center', literal: true });
    multRing(cv, cx + w / 2 + 48, y + 27, mult, fill, pop);
    cv.text('points', cx - w / 2 - 14, y + 48, 16, C.soft, { font: 'label', align: 'right', literal: true });
    // a line of light under them, in the multiplier's colour
    L.glow(cv, cx, y + 66, lw * 1.1, 20, col, 0.6 + 0.4 * pop);
    for (let i = 0; i < 8; i++) { const h = lw * (1 - i * 0.11); cv.roundRect(cx - h, y + 65, 2 * h, 2, 1, UI.withAlpha(col, 0.22)); }
    toasts.forEach((q, i) => {
        const u = (now - q.t) / 2200;
        if (u >= 1) return;
        const a = Math.min(1, u * 10) * clamp((1 - u) * 4, 0, 1) * (1 - i * 0.18), dx = (1 - out3(u * 7)) * 70, ty = y + 22 + i * 32;
        const t1 = q.text, t2 = '+' + thousands(q.points), w1 = cv.textWidth(t1, 18, { font: 'label', literal: true }), w2 = cv.textWidth(t2, 18, { font: 'bold', literal: true }), x0 = right - w1 - 12 - w2 + dx - 10;
        cv.roundRect(x0 - 14, ty - 19, w1 + w2 + 36, 27, 4, UI.look.theme === 'light' ? [255, 255, 255, Math.round(170 * a)] : [4, 12, 28, Math.round(150 * a)]);
        cv.roundRect(x0 - 14, ty - 19, 3, 27, 1.5, UI.withAlpha(HOT, a));
        cv.text(t1, x0, ty, 18, UI.withAlpha(C.text, a), { font: 'label', literal: true });
        cv.text(t2, x0 + w1 + 12, ty, 18, UI.withAlpha(C.amber, a), { font: 'bold', literal: true });
    });
}
/** What the slide was worth, for a few seconds after it. */
const END_MS = 5200;
function result(cv, cx, y, e, U, u) {
    const q = e.slide, spin = e.kind === 'spin', g = S.gradeOf(e.points), a = Math.min(1, u * 12) * clamp((1 - u) * 8, 0, 1), k = out3(u * 9), w = 470, h = 136, x = cx - w / 2, yy = y + (1 - k) * -24;
    cv.alpha(a);
    cv.roundRect(x, yy, w, h, 16, UI.look.theme === 'light' ? [255, 255, 255, 225] : [6, 16, 34, 205]);
    cv.strokeRoundRect(x, yy, w, h, 16, 1.5, UI.withAlpha(spin ? C.red : C.accent, 0.6));
    cv.text(spin ? 'Spin' : q.record ? 'New best: ' + g.name.toLowerCase() : g.name, cx, yy + 34, 23, spin ? C.red : q.record ? C.green : C.text, { font: 'bold', align: 'center', literal: true });
    if (spin) cv.text('No points for this one.', cx, yy + 72, 18, C.soft, { font: 'label', align: 'center', literal: true });
    else {
        for (let i = 0; i < 5; i++) { const s = out3((u * END_MS - 250 - i * 130) / 260), on = i < g.stars; star(cv, x + 60 + i * 34, yy + 68, 13 * (on ? 0.3 + 0.7 * s : 0.8), on && s > 0 ? C.amber : UI.withAlpha(C.text, 0.16)); }
        cv.text(thousands(e.points * out3(u * END_MS / 900)), x + w - 36, yy + 80, 40, C.strong, { font: 'num', align: 'right', literal: true });
    }
    // a slide whose numbers cannot be trusted (slide.js T416) says why instead of its changes of side: it is never a best
    const doubt = !spin && q.doubt && q.doubt.length ? S.DOUBT[q.doubt[0]] + ', no best' : null;
    const bits = [Math.round(q.peak) + '° ' + (q.left ? 'left' : 'right'), q.secs.toFixed(1) + ' s', U.imp ? Math.round(q.metres * 3.28084) + ' ft' : q.metres + ' m', doubt || (q.links === 1 ? '1 change of side' : q.links + ' changes of side')];
    cv.text(bits.join('   '), cx, yy + h - 17, 16, C.soft, { font: 'label', align: 'center', literal: true });
    cv.alpha(1);
}

const boxOf = () => { const T = UI.CONTENT_TOP, H = UI.hh(), L = UI.MARGIN, R = UI.W - UI.MARGIN; return { T: T, H: H, L: L, R: R, side: UI.pw(290), cx: (L + R) / 2, cy: T + H * 0.53 }; };
const stage = (B) => ({ left: B.L + B.side - 40, right: B.R - B.side + 40, top: B.T - 6, bottom: B.T + B.H, paint: car3d().paint(), colour: colour });

/* ---------- DSC and DTC (stability.js) ---------- */

const DSC = [['on', 'DSC on'], ['dtc', 'DTC'], ['off', 'DSC off']];
/** The three buttons under the car, the mode the car is in filled; before they are turned on, one button that asks. */
function dscButtons(cv, m, B, now) {
    const ds = m.ds, y = B.T + B.H - 50, gap = 10, wide = (t) => Math.ceil(cv.textWidth(t, 17, { font: 'label' })) + 48;
    if (!ds) return;
    if (m.setting('dscButtons') !== true) { UI.button(cv, B.cx - wide('DSC and DTC') / 2, y, 'DSC and DTC', () => { m.ui.dwarn = true; }, { key: 'dlddsc' }); return; }
    const v = ds.view(now), still = v.can.dtc && v.can.off;
    const text = v.text || (!v.mode ? 'The car does not say how its DSC stands.' : still ? '' : 'DTC and DSC off: only while the car stands still.');
    if (text) {
        const w = cv.textWidth(text, 16, { font: 'label', literal: true }) + 28;
        cv.roundRect(B.cx - w / 2, y - 38, w, 30, 15, UI.look.theme === 'light' ? [255, 255, 255, 200] : [6, 16, 34, 190]);
        cv.text(text, B.cx, y - 17, 16, v.bad ? C.amber : C.soft, { font: 'label', align: 'center', literal: true });
    }
    let x = B.cx - (DSC.reduce((s, q) => s + wide(q[1]), 0) + 2 * gap) / 2;
    DSC.forEach((q) => { x += UI.button(cv, x, y, q[1], () => ds.press(q[0], Date.now()), { key: 'dlddsc' + q[0], filled: v.mode === q[0], disabled: !v.can[q[0]] && v.mode !== q[0] }) + gap; });
}

/* ---------- live ---------- */

function pageLive(cv, m, o) {
    const B = boxOf(), s = m.slide(), now = Date.now(), sc = live.scene, st = stage(B);
    events(s, now);
    sc.step(now, dataOf(m));
    sc.draw(cv, B.cx, B.cy, st);
    const n = s.now, g = (k, v) => UI.glide('dldh|' + k, v);
    const d = n ? { angle: sc.beta, front: g('f', n.front), rear: g('r', n.rear), counter: g('c', n.counter), turn: g('t', n.turn), g: g('g', n.g), steady: g('s', n.steady), kmh: sc.kmh, trail: sc.trail } : plain(m.v, sc.trail), no = lacks(m.v);
    const at = sides(cv, o, d, s.best, B), on = s.live, pop = clamp(1 - (now - live.pop) / 450, 0, 1);
    const e = live.end && (now - live.end.t) / END_MS;
    if (on) {
        live.shown += (on.points - live.shown) * 0.22;
        score(cv, B.cx, B.T, live.shown, on.mult, on.mult >= S.MULT_MAX ? 1 : on.fill - Math.floor(on.fill), pop, live.toasts, now, B.R - B.side - 26);
    } else if (live.end && e < 1) result(cv, B.cx, B.T, live.end.e, o.U, e);
    else {
        const line = no ? 'The car does not send its ' + no + ' now. Without it there is no angle.' : !s.ready ? 'Drive a few normal corners first: Datalog learns which way this car counts its sensors.'
            : s.list.length ? 'Ready. A slide counts from ' + S.ON_DEG + '°. Only on a closed course.'
                : 'A slide counts from ' + S.ON_DEG + '° at ' + Math.round(o.U.speed(S.MIN_KMH)) + ' ' + o.U.speedU + ' or more. Only on a closed course, never on the road.';
        UI.wrap(cv, line, 17, B.R - B.L - 2 * B.side - 80).slice(0, 2).forEach((ln, i) => cv.text(ln, B.cx, B.T + 26 + i * 23, 17, s.ready && !no ? C.soft : C.amber, { font: 'label', align: 'center', literal: true }));
    }
    // the best slide and the way to all of them
    const best = s.best;
    if (at.bottom - at.y > 96) {
        cv.text('Best', at.x, at.y + 6, 15, C.sub, { font: 'label', literal: true });
        cv.text(best ? thousands(best.points) : '--', at.x + at.w, at.y + 6, 22, best ? C.green : C.dim, { font: 'bold', align: 'right', literal: true });
    }
    UI.button(cv, at.x, at.bottom - 62, 'Slides', () => { m.ui.drift = 'list'; }, { key: 'dldslides' });
    dscButtons(cv, m, B, now);
    if (sc.lively || live.end && e < 1) UI.motion();
}

/* ---------- the list ---------- */

function pageList(cv, m, o) {
    const B = boxOf(), s = m.slide(), U = o.U, w = B.R - B.L, best = s.best;
    UI.card(cv, B.L, B.T, w, B.H, 'Slides and their points', { info: o.info.slides });
    const cols = [0.02, 0.13, 0.25, 0.34, 0.43, 0.6, 0.73].map((c) => B.L + Math.round(c * w)), top = B.T + 74, pitch = 50, n = Math.max(1, Math.floor((B.H - 130) / pitch));
    const rows = (best ? [best] : []).concat(s.list.slice().reverse().filter((q) => q !== best)).slice(0, n);
    if (!rows.length) cv.text('No slide yet.', B.L + 22, top + 10, 18, C.dim, { font: 'label', literal: true });
    rows.forEach((q, i) => {
        const y = top + i * pitch, by = y + 12, cell = (t, k, c, f) => UI.fitText(cv, t, cols[k], by, 19, c || C.text, { font: f || 'label', literal: true }, (cols[k + 1] || B.R - 130) - cols[k] - 10);
        if (q === best) UI.listBand(cv, B.L + 12, y - 16, w - 24, 44);
        cell(q === best ? 'Best' : o.when(q.at), 0, q === best ? C.green : C.soft);
        cell(Math.round(q.peak) + '° ' + (q.left ? 'left' : 'right'), 1, null, 'bold'); cell(q.secs.toFixed(1) + ' s', 2);
        cell(U.imp ? Math.round(q.metres * 3.28084) + ' ft' : q.metres + ' m', 3);
        const doubt = !q.spin && q.doubt && q.doubt.length ? S.DOUBT[q.doubt[0]] : null;
        cell(q.spin ? 'spin' : doubt || (q.links ? q.links + (q.links === 1 ? ' change of side' : ' changes of side') : 'one side'), 4, q.spin ? C.red : doubt ? C.amber : C.soft);
        if (!q.spin) { const g = S.gradeOf(q.points); for (let k = 0; k < 5; k++) star(cv, cols[5] + 10 + k * 24, y + 6, 9, k < g.stars ? C.amber : UI.withAlpha(C.text, 0.15)); }
        cv.text(thousands(q.points), cols[6] + 96, by, 22, q === best ? C.green : C.text, { font: 'bold', align: 'right', literal: true });
        if (s.tape(q.at)) UI.button(cv, B.R - 130, y - 16, 'Play', () => { open(m, q.at); }, { key: 'dldplay' + i });
    });
    UI.button(cv, B.L + 22, B.T + B.H - 58, 'Live', () => { m.ui.drift = null; }, { key: 'dldlive', filled: true });
}

/* ---------- a slide played again ---------- */

const VIEWS = [['Behind', 0], ['Side', 75], ['Front', 160], ['Round', null]], SPEEDS = [[1, '1x'], [0.5, '1/2'], [0.25, '1/4']];
function open(m, at) { m.ui.drift = at; play.at = at; play.run = true; play.speed = 1; play.turn = 0; seek(m.slide().tape(at), m.slide().tape(at).rows[0][0]); }
const tapeData = (q) => ({ angle: q.angle, heading: q.heading, road: q.road, kmh: q.kmh, rear: q.rear, brake: false });
/** To ms: the scene is played up to it from a few seconds before, so the marks and the smoke are there. */
function seek(tape, ms) {
    const first = tape.rows[0][0], sc = play.scene;
    sc.reset(); play.ms = ms; play.last = 0; play.over = false;
    for (let t = Math.max(first, ms - 5000); t < ms; t += 33) sc.advance(0.033, tapeData(S.tapeAt(tape, t)));
    sc.advance(0, tapeData(S.tapeAt(tape, ms)));
}
function pagePlay(cv, m, o) {
    const s = m.slide(), tape = s.tape(m.ui.drift), q = s.list.filter((x) => x.at === m.ui.drift)[0];
    if (!tape || !q) { m.ui.drift = 'list'; pageList(cv, m, o); return; }
    if (play.at !== m.ui.drift) open(m, m.ui.drift);
    const B = boxOf(), now = Date.now(), first = tape.rows[0][0], end = tape.rows[tape.rows.length - 1][0], sc = play.scene;
    const real = play.last ? clamp(now - play.last, 0, 100) : 0, dt = play.run ? real * play.speed : 0;
    play.last = now;
    if (dt > 0) {
        play.ms = Math.min(end, play.ms + dt);
        sc.advance(dt / 1000, tapeData(S.tapeAt(tape, play.ms)));
        if (play.ms >= end) { play.run = false; play.over = true; }
    }
    const V = VIEWS[play.view], d = S.tapeAt(tape, play.ms);
    if (V[1] === null) { if (play.run) play.turn += real * 0.024; } else { let g = V[1] - play.turn % 360; g = ((g + 540) % 360) - 180; play.turn += g * (1 - Math.exp(-real / 180)); if (Math.abs(g) > 0.3) UI.motion(); }
    const st = stage(B);
    st.view = play.turn;
    st.low = B.T + B.H - 108;
    B.cy -= 46;
    sc.draw(cv, B.cx, B.cy, st);
    // how fast it turned: the heading's own slope
    const b0 = S.tapeAt(tape, play.ms - 60), b1 = S.tapeAt(tape, play.ms + 60), way = Math.sign(d.angle) || 1;
    const at = sides(cv, o, { angle: sc.beta, front: d.front, rear: d.rear, counter: Math.max(0, -way * d.road), turn: (b1.heading - b0.heading) / 0.12, g: d.g, steady: steadyAt(tape, play.ms), kmh: d.kmh, trail: sc.trail }, q, B);
    score(cv, B.cx, B.T, d.points, Math.max(1, Math.round(d.mult)), 1, 0, [], now, 0);
    // the time line: the angle over the whole slide, left up and right down
    const x = B.L + B.side + 24, w = B.R - B.L - 2 * B.side - 48, y = B.T + B.H - 88, top = Math.max(30, q.peak), px = (ms) => x + w * (ms - first) / Math.max(1, end - first);
    cv.roundRect(x - 8, y - 24, w + 16, 48, 8, UI.look.theme === 'light' ? [255, 255, 255, 150] : [4, 12, 28, 150]);
    const N = 72;
    for (let i = 0; i < N; i++) {
        const ms = first + (end - first) * (i + 0.5) / N, a = S.tapeAt(tape, ms).angle, h = clamp(Math.abs(a) / top, 0, 1) * 19, past = ms <= play.ms;
        cv.roundRect(x + w * i / N + 1, a > 0 ? y - h : y, w / N - 2, Math.max(1.5, h), 1, past ? colour(Math.abs(a)) : UI.withAlpha(C.text, 0.24));
    }
    cv.roundRect(px(play.ms) - 1.5, y - 24, 3, 48, 1.5, C.text);
    if (cv.target) for (let i = 0; i < 24; i++) cv.target(x + w * i / 24, y - 26, w / 24, 52, () => seek(tape, first + (end - first) * (i + 0.5) / 24), 'p96rowdldseek' + i);
    const by = B.T + B.H - 50;
    let bx = x - 8;
    const press = (t, fn, key, on) => { bx += UI.button(cv, bx, by, t, fn, { key: key, filled: on }) + 10; };
    press(play.over ? 'Again' : play.run ? 'Pause' : 'Play', () => { if (play.over) { seek(tape, first); play.run = true; } else play.run = !play.run; }, 'dldrun', !play.run);
    const si = SPEEDS.map((z) => z[0]).indexOf(play.speed);
    press('Speed ' + SPEEDS[si][1], () => { play.speed = SPEEDS[(si + 1) % SPEEDS.length][0]; }, 'dldspeed');
    press('From: ' + V[0].toLowerCase(), () => { play.view = (play.view + 1) % VIEWS.length; }, 'dldview');
    if (at.bottom - at.y > 96) { cv.text(q === s.best ? 'Best slide' : o.when(q.at), at.x, at.y + 6, 16, C.soft, { font: 'label', literal: true }); }
    UI.button(cv, at.x, at.bottom - 62, 'Slides', () => { m.ui.drift = 'list'; play.at = null; }, { key: 'dldslides' });
    if (play.run) UI.motion();
}
/** As slide.js has it live: how little the angle moved over the 1.2 s before ms. */
function steadyAt(tape, ms) {
    let lo = 999, hi = -999;
    for (let i = 0; i <= 8; i++) { const a = S.tapeAt(tape, ms - i * 150).angle; lo = Math.min(lo, a); hi = Math.max(hi, a); }
    return Math.abs(S.tapeAt(tape, ms).angle) < S.ON_DEG ? 0 : clamp(1 - ((hi - lo) / 2 - 1.5) / 10.5, 0, 1);
}

function pageDrift(cv, m, o) {
    if (m.ui.drift === 'list') pageList(cv, m, o);
    else if (isNum(m.ui.drift)) pagePlay(cv, m, o);
    else pageLive(cv, m, o);
}

module.exports = { pageDrift, colour, thousands };
