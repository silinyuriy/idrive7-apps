// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * Exhaust's pages, drawn with the Paget96 Garage UI (lib/ui.js, shipped as garage_ui.js). draw() takes the data (S),
 * where the user is (V) and the actions (A, called by the touch and knob targets), and records one frame.
 *
 *   S  { at, demo, live, caps, v (live values), hist, flap { mode, sides, views, decided, armed }, rules, held, active,
 *        flapLog, regen, regens, loads, loadsKm, drives, ash, kmNow, warm, lightOffs, starts, setup, setupFound, values }
 *   V  { page, mode: 'main' | 'help' | 'settings', side, ruleFirst, dialog, helpSel, edit, editPart, values }
 *   A  { tab, help, settings, back, helpTopic, setting, flapMode, flapSide, ruleToggle, ruleOpen, ruleScroll, setup,
 *        and the rule dialog's: kind, op, step, action, flap, addAnd, dropAnd, part }
 *
 * Only what the car reports is drawn (M.has(caps, ...)); data colours are fixed, only the chrome follows the ambient
 * light (UI.C.accent). Every card has an (i).
 */
function need(local, repo) {
    try { return require(local); } catch (e) { if (e.code !== 'MODULE_NOT_FOUND') throw e; return require(repo); }
}
const UI = need('./garage_ui', '../../lib/ui');
const M = require('./model');
const R = require('./rules');
const F = require('./flap');
const T = require('./texts');
const ART = require('./art');
const E = need('./garage_engine', '../../lib/engine');
const UNITS = need('./garage_units', '../../lib/units');
// the same size as every other app (owner 2026-12-01 22:46: one look; it was 1.5 times bigger)
const C = UI.C, TOP = UI.CONTENT_TOP, X0 = UI.MARGIN, X1 = UI.W - UI.MARGIN;

const COLK = { ok: 'green', warm: 'amber', bad: 'red', info: 'blue', dim: 'dim', accent: 'orange' };
// a status by name in the theme's colour now (light has deeper shades)
const col = (c) => (COLK[c] ? C[COLK[c]] : c || C.text);
const ACT_COL = { OPEN: 'ok', CLOSED: 'warm', OEM: 'dim' };
// the shared control face of the OS X pass (lib/ui.js: buttons, pickers, inset fields)
const ctlFace = UI.ctlFace;
const has = (S, k) => M.has(S.caps, k);
const num = (v, d) => (v == null ? '--' : d ? v.toFixed(d) : R.thousands(v));
// the shared Units choice (lib/units.js, T52), set each frame: values stay metric, only the screen converts
let U = UNITS.of('metric');
/** A temperature for the screen: "412 °C" or "774 °F". */
const deg = (c) => Math.round(U.temp(c)) + ' ' + U.tempU;
/** A distance for the screen: "1 200 km" or "746 mi"; step: rounded to it (10: "750 mi"). */
const dist = (km, step) => { const d = U.dist(km); return R.thousands(step ? Math.round(d / step) * step : d) + ' ' + U.distU; };
/** A list of temperatures for a chart or a stat's history. */
const temps = (a) => (a ? a.map((x) => (x == null ? null : U.temp(x))) : a);

/* ---------- info popups ---------- */
const infos = {};
/** The engine the texts are for (set each frame): the filter is the OPF on a petrol, the DPF on a diesel. */
let ENG = null;
const fname = () => { const n = E.filterName(ENG && ENG.fuel ? ENG : { filter: 'opf' }); return n === 'filter' ? 'OPF' : n; };
/** A text for this engine: OPF named as this car's filter, the petrol words for a diesel's. */
function forEngine(str) {
    if (!str || fname() === 'OPF') return str;
    return String(str).replace(/OPF/g, 'DPF').replace(/petrol particulate filter/g, 'diesel particulate filter');
}
function info(key) {
    const k = key + '|' + fname();
    if (!infos[k]) {
        const i = T.INFO[key] || { label: key, title: key, text: '' };
        infos[k] = Object.assign({}, i, { label: forEngine(i.label), title: forEngine(i.title), text: forEngine(i.text), note: forEngine(i.note), draw: ART.artFor(i.art || key) });
        if (key === 'opfLoad' && ENG && ENG.filter === 'dpf') infos[k].note = 'A diesel filter holds far more soot than a petrol one: the engine unit burns it off with extra fuel near the mark, on a longer drive at steady speed (an estimate, BMW gives no figures).';
    }
    return infos[k];
}

/* ---------- small parts ---------- */
const rule = (cv, x, y, w) => cv.fillRect(x, y, w, 1, C.hair);
function fit(cv, s, size, maxW, font) {
    // never cut (owner 2026-12-01 22:12): the whole text, every time; fitText() makes it fit
    return String(s);
}
function pillRight(cv, right, y, text, color, filled) {
    const w = Math.ceil(cv.textWidth(text, 15, { font: 'bold' })) + 28;
    UI.pill(cv, right - w, y, text, color, filled);
    return w;
}
function chev(cv, x, y, s, dir, c) {
    const k = dir === 'up' ? -1 : 1;
    cv.stroke([[x - s * 0.5, y - k * s * 0.3], [x, y + k * s * 0.3], [x + s * 0.5, y - k * s * 0.3]], 3, c);
}
/** A choice button: filled in `fill` when on (dark text), glass when off. Returns its rect and adds a target. */
function choice(cv, x, y, w, h, label, on, fill, run, key, size) {
    size = size || 17;
    // the shared control face (OS X pass): the chosen one the main action's face, or its flap colour (D14) when the
    // choice means a state (open green, closed amber, the car's own grey)
    if (on && fill && fill !== C.accent) cv.roundRect(x, y, w, h, Math.min(8, h / 2), fill);
    else ctlFace(cv, x, y, w, h, on ? 'primary' : 'ctl');
    cv.text(label, x + w / 2, y + h / 2 + size * 0.36, size, on ? C.onAccent : (run ? C.text : C.dim), { font: 'bold', align: 'center', literal: true });
    if (run && cv.target) cv.target(x, y, w, h, run, key, Math.min(8, h / 2));
}
/** Cards side by side over the width: fns are (x, w) => draw; their count decides the width. */
function row(cv, y, fns, x0, x1) {
    x0 = x0 == null ? X0 : x0; x1 = x1 == null ? X1 : x1;
    const gap = 14, n = fns.length, w = Math.floor((x1 - x0 - gap * (n - 1)) / Math.max(1, n));
    fns.forEach((f, i) => f(x0 + i * (w + gap), i === n - 1 ? x1 - x0 - i * (w + gap) : w));
}
const actionWord = (a) => R.ACTION_WORD[a] || a;

/* ---------- the frame ---------- */
function frame(cv, S, V, A) {
    UI.background(cv);
    ENG = S.engine || null;
    ART.setEngine(ENG);
    const pages = M.pagesFor(S.caps, S.engine), names = M.tabsFor(S.engine);
    UI.tabs(cv, pages.map((i) => names[i]), pages.indexOf(V.page), { onSelect: (i) => A.tab(pages[i]) });
    UI.title(cv, 'EXHAUST');
    const st = S.live || S.demo ? ['LIVE', 'ok'] : ['WAIT', 'dim'];
    UI.header(cv, { status: st[0], statusColor: st[1], demo: !!S.demo, onDemo: A.demoOff, onHelp: A.help, onSettings: A.settings });
}

/* ---------- Now ---------- */
function flapShown(S, i) {
    const f = S.flap || {}, v = f.views && f.views[f.sides ? f.sides[i || 0] || f.sides[0] : 'both'];
    return v ? (v.confirmed !== 'UNKNOWN' ? v.confirmed : v.requested) : 'OEM';
}
/** An electric car: no exhaust, nothing to read (owner rule 2026-11-26 19:03: the app says so). */
function noExhaust(cv, S, t) {
    UI.card(cv, X0, TOP, X1 - X0, UI.hh(), 'This car', { info: info('noEngine') });
    const cx = (X0 + X1) / 2;
    ART.ART.noEngine(cv, X0 + 40, TOP + 40, X1 - X0 - 80, 230, t);
    cv.text('No exhaust on an electric car', cx, TOP + 300, 30, C.text, { font: 'bold', align: 'center', literal: true });
    cv.text('Exhaust shows the flap, the particulate filter and the sound of a car with an engine. This car has none, so there is nothing to show.', cx, TOP + 340, 17, C.dim, { align: 'center', literal: true });
}
function now(cv, S, V, A, t) {
    const v = S.v || {};
    if (S.engine && S.engine.engine === false) return noExhaust(cv, S, t);
    const two = ART.pipeRows(S.engine, S.setup) === 2;
    UI.card(cv, X0, TOP, X1 - X0, Math.round(UI.hh() * 0.5), two ? 'Exhaust now: engine to the two tail pipes' : 'Exhaust now: engine to tail pipe', { info: info('path') });
    const fs = flapShown(S), ang = UI.glide('ex|flapangle', fs === 'OPEN' ? 0 : fs === 'CLOSED' ? 90 : 45, null, 10);
    const fs2 = flapShown(S, 1), ang2 = UI.glide('ex|flapangle2', fs2 === 'OPEN' ? 0 : fs2 === 'CLOSED' ? 90 : 45, null, 10);
    ART.exhaustPath(cv, X0 + 50, X1 - 20, TOP + Math.round(UI.hh() * 0.29), { setup: S.setup, engine: S.engine, temps: { cat: has(S, 'catT1') && v.catT1 != null ? v.catT1 : has(S, 'egt') ? v.egt : null, opf: has(S, 'pfTemp') ? v.pfTemp : null },
        flap: has(S, 'flap') ? fs : 'OEM', flapAngle: ang, flap2: has(S, 'flap2') ? fs2 : null, flapAngle2: ang2, t: t, rpm: v.rpm == null ? null : v.rpm, boost: v.boost, key: 'ex|now' });
    const h = S.hist || {}, y = TOP + Math.round(UI.hh() * 0.5) + 14, ch = UI.hh() - Math.round(UI.hh() * 0.5) - 14;
    const cards = [];
    // every exhaust temperature the car reports, each named for what it is (owner 2026-12-11: "temperatura cega?"):
    // the catalyst's own (OBD 01 3C, 3D: T33), the gas after it (the engine unit's model) and the particulate filter
    if (has(S, 'catT1') && v.catT1 != null) cards.push((x, w) => UI.stat(cv, x, y, w, ch, { label: 'Catalyst', value: U.temp(v.catT1), decimals: 0, unit: U.tempU,
        sub: has(S, 'catT2') && v.catT2 != null ? 'bank 2 ' + deg(v.catT2) : 'its own temperature', color: 'warm', info: info('catTemp') }));
    if (has(S, 'egt')) cards.push((x, w) => UI.stat(cv, x, y, w, ch, { label: 'Exhaust after cat', value: U.temp(v.egt), decimals: 0, unit: U.tempU, sub: 'gas, the engine unit\'s model',
        color: 'warm', history: temps(h.egt), minSpan: U.dtemp(20), seq: h.seq, every: 1000, info: info('egt') }));
    if (has(S, 'pfTemp')) cards.push((x, w) => UI.stat(cv, x, y, w, ch, { label: fname() + ' temperature', value: U.temp(v.pfTemp), decimals: 0, unit: U.tempU,
        sub: 'at the particulate filter', color: 'warm', info: info('pfTemp') }));
    if (has(S, 'load')) cards.push((x, w) => UI.stat(cv, x, y, w, ch, { label: fname() + ' load', value: v.load, decimals: 0, unit: '%',
        sub: (v.soot != null ? 'soot ' + v.soot.toFixed(1) + ' g' : '') + (has(S, 'ash') && v.ash != null ? ', ash ' + Math.round(v.ash) + ' g' : ''),
        color: v.load != null && v.load >= 80 ? 'warm' : 'ok', history: h.load, minSpan: 4, seq: h.seq, every: 1000, info: info('opfLoad') }));
    else if (has(S, 'soot')) cards.push((x, w) => UI.stat(cv, x, y, w, ch, { label: fname() + ' soot', value: v.soot, decimals: 1, unit: 'g', sub: 'in the particulate filter', color: 'ok', info: info('opfLoad') }));
    // the AdBlue tank in %, with how far it lasts where the car says so; a car that says only that shows the distance
    const left = has(S, 'adblueKm') ? v.adblueKm : null, level = M.adblueLevel(v.adblue, left), low = level !== 'ok';
    if (has(S, 'adblue') || has(S, 'adblueKm')) {
        const pct = has(S, 'adblue'), tell = level === 'now' ? 'top up now' : 'top up soon';
        const sub = v.adblue == null && left == null ? 'reading' : pct && left != null ? 'for about ' + dist(left, 10) + (low ? ', ' + tell : '') : low ? 'low: ' + tell : 'for the SCR catalyst';
        cards.push((x, w) => UI.stat(cv, x, y, w, ch, { label: pct ? 'AdBlue tank' : 'AdBlue lasts', value: pct ? v.adblue : left == null ? null : U.dist(left), decimals: 0, unit: pct ? '%' : U.distU,
            sub: sub, color: level === 'now' ? 'bad' : low ? 'warm' : 'info', info: info('adblue') }));
    }
    if (has(S, 'noxOut')) cards.push((x, w) => UI.stat(cv, x, y, w, ch, { label: 'NOx after the SCR', value: v.noxOut == null ? null : Math.max(0, v.noxOut), decimals: 0, unit: 'ppm',
        sub: v.noxOut == null ? 'the sensor is warming up' : (has(S, 'noxIn') && v.noxIn != null ? 'before it ' + Math.round(Math.max(0, v.noxIn)) : '') + (has(S, 'scrClean') && v.scrClean != null ? (has(S, 'noxIn') && v.noxIn != null ? ', ' : '') + 'cleans ' + Math.round(v.scrClean) + ' % on average' : ''),
        color: 'ok', info: info('nox') }));
    // the flap has its own card on Home
    if (has(S, 'rpm')) cards.push((x, w) => UI.stat(cv, x, y, w, ch, { label: 'Engine', value: v.rpm, decimals: 0, unit: 'rpm', smooth: true,
        sub: has(S, 'engLoad') && v.engLoad != null ? 'load ' + Math.round(v.engLoad) + ' %' : (v.gear ? 'gear ' + v.gear : ''), color: '#ecf0f5', history: h.rpm, minSpan: 200, seq: h.seq, every: 1000, info: info('engine') }));
    row(cv, y, cards);
}

/** cv drawn k times smaller around (ox, oy): the few calls the flap picture uses. */
function scaledAt(cv, ox, oy, k) {
    const X = (x) => ox + (x - ox) * k, Y = (y) => oy + (y - oy) * k, P = (pts) => pts.map((q) => [X(q[0]), Y(q[1])]);
    return {
        roundRect: (x, y, w, h, r, c) => cv.roundRect(X(x), Y(y), w * k, h * k, r * k, c),
        strokeRoundRect: (x, y, w, h, r, lw, c) => cv.strokeRoundRect(X(x), Y(y), w * k, h * k, r * k, lw * k, c),
        fill: (pts, c) => cv.fill(P(pts), c),
        line: (xa, ya, xb, yb, lw, c) => cv.line(X(xa), Y(ya), X(xb), Y(yb), lw * k, c),
        circle: (x, y, r, c) => cv.circle(X(x), Y(y), r * k, c),
        arc: (x, y, r0, r1, a0, a1, c, o) => cv.arc(X(x), Y(y), r0 * k, r1 * k, a0, a1, c, o),
    };
}
/**
 * The car's rear, a G20 seen from behind, with its tail pipes and the flaps in them (owner, 2026-11-26 22:21 and 23:45;
 * back on Home 2026-11-27 22:38): drawn 500 px wide around (cx, cy), k times that.
 */
function carRear(cv0, f, cx, cy, k, t) {
    const cv = scaledAt(cv0, cx, cy, k), two = f.sides.length > 1;
    const ang = (s) => { const vv = f.views[s], sh = vv.confirmed !== 'UNKNOWN' ? vv.confirmed : vv.requested; return UI.glide('ex|flap|' + s, sh === 'OPEN' ? 0 : sh === 'CLOSED' ? 90 : 45, null, 10); };
    cv.roundRect(cx - 250, cy + 48, 500, 16, 8, [0, 0, 0, 110]);
    [-1, 1].forEach((q) => cv.roundRect(cx + q * 196 - 26, cy + 20, 52, 40, 10, '#0c0d10'));
    cv.roundRect(cx - 240, cy - 64, 480, 118, 40, '#2a2e35');
    cv.roundRect(cx - 236, cy - 60, 472, 40, 30, '#343942');
    cv.strokeRoundRect(cx - 240, cy - 64, 480, 118, 40, 2.5, '#8a929c');
    cv.fill([[cx - 168, cy - 86], [cx + 168, cy - 86], [cx + 196, cy - 62], [cx - 196, cy - 62]], '#30353d');
    cv.line(cx - 166, cy - 86, cx + 166, cy - 86, 3, '#9aa2ac');
    [-1, 1].forEach((q) => {
        const o = cx + q * 232, i = cx + q * 140;
        cv.line(o, cy - 50, i, cy - 50, 12, [255, 40, 30, 50]);
        cv.line(o, cy - 50, i, cy - 50, 5, '#ff3b2f');
        cv.line(o, cy - 50, o - q * 6, cy - 24, 5, '#ff3b2f');
        cv.line(i, cy - 50, i - q * 22, cy - 50, 3, '#ffb3a8');
    });
    cv.roundRect(cx - 70, cy - 42, 140, 38, 8, '#1f2228');
    cv.roundRect(cx - 60, cy - 36, 120, 26, 4, '#d7dde4');
    cv.roundRect(cx - 60, cy - 36, 14, 26, 3, '#2a5bd7');
    cv.fill([[cx - 214, cy + 12], [cx + 214, cy + 12], [cx + 192, cy + 52], [cx - 192, cy + 52]], '#111318');
    for (let q = -2; q <= 2; q++) cv.line(cx + q * 26, cy + 16, cx + q * 30, cy + 50, 3, '#1d2026');
    [-1, 1].forEach((q) => {
        const tx = cx + q * 150, ty = cy + 32, s = two ? (q < 0 ? 'left' : 'right') : 'both', hasFlap = two || q > 0;
        cv.circle(tx, ty, 32, '#0a0b0d');
        cv.arc(tx, ty, 22, 30, 0, 360, '#9aa2ac');
        cv.arc(tx, ty, 25, 29, 200, 340, '#eef2f6', { round: true });
        cv.circle(tx, ty, 22, '#050607');
        if (!hasFlap || !f.views[s]) return;
        const vv = f.views[s], sh = vv.confirmed !== 'UNKNOWN' ? vv.confirmed : vv.requested, a = ang(s) * Math.PI / 180;
        const col = sh === 'OPEN' ? C.green : sh === 'CLOSED' ? C.amber : '#9aa1ad', ry = Math.max(2, 20 * Math.sin(a));
        const disc = [];
        for (let n = 0; n < 28; n++) { const th = n / 28 * Math.PI * 2; disc.push([tx + Math.cos(th) * 20, ty + Math.sin(th) * ry]); }
        cv.fill(disc, col);
        cv.line(tx - 25, ty, tx + 25, ty, 2.5, '#5c636f');
        // gas leaving an open pipe
        if (sh === 'OPEN') for (let n = 0; n < 3; n++) {
            const p = (t * 1.2 + n / 3) % 1, al = Math.round(180 * (1 - p));
            cv.arc(tx, ty + 6 + p * 30, 18 + p * 14, 21 + p * 14, 120, 240, [70, 210, 130, al], { round: true });
        }
    });
}

/**
 * The car's rear as a line drawing (D30: the car's newest system draws the car in thin light lines), with its tail
 * lights and the tail pipes, each pipe in the flap's colour (green open, amber closed, grey the car's own) with a soft
 * glow, and the gas leaving an open one. About 300 x 110 around (cx, cy), k times that.
 */
function rearLines(cv, f, cx, cy, k, t) {
    const two = f.sides.length > 1, line = '#a9bfdf', lw = 2 * k;
    const body = [];
    for (let i = 0; i <= 24; i++) { const a = Math.PI + Math.PI * i / 24; body.push([cx + Math.cos(a) * 140 * k, cy - 10 * k + Math.sin(a) * 50 * k]); }
    cv.stroke(body.concat([[cx + 140 * k, cy + 38 * k], [cx - 140 * k, cy + 38 * k], [cx - 140 * k, cy - 10 * k]]), lw, line);
    [-1, 1].forEach((q) => cv.strokeRoundRect(cx + q * 88 * k - 25 * k, cy - 36 * k, 50 * k, 16 * k, 8 * k, lw, '#ff6a6a'));
    [-1, 1].forEach((q) => {
        const tx = cx + q * 70 * k, ty = cy + 42 * k, s = two ? (q < 0 ? 'left' : 'right') : 'both', hasFlap = two || q > 0;
        const vv = hasFlap ? f.views[s] : null, sh = vv ? (vv.confirmed !== 'UNKNOWN' ? vv.confirmed : vv.requested) : 'OEM';
        const col = !vv || (sh !== 'OPEN' && sh !== 'CLOSED') ? C.dim : sh === 'OPEN' ? C.green : C.amber;
        for (let g = 3; g >= 1; g--) cv.fill(ellipse(tx, ty, (18 + g * 3) * k, (8 + g * 2) * k), UI.withAlpha(col, 0.07));
        cv.stroke(ellipse(tx, ty, 18 * k, 8 * k).concat([ellipse(tx, ty, 18 * k, 8 * k)[0]]), lw, col);
        if (vv) {
            const ang = UI.glide('ex|rear|' + s, sh === 'OPEN' ? 0 : sh === 'CLOSED' ? 90 : 45, null, 10) * Math.PI / 180;
            cv.fill(ellipse(tx, ty, 13 * k, Math.max(1.5, 5 * k * Math.sin(ang))), UI.withAlpha(col, 0.8));
            if (sh === 'OPEN') for (let n = 0; n < 3; n++) {
                const p = (t * 1.2 + n / 3) % 1, al = Math.round(150 * (1 - p));
                cv.arc(tx, ty + 4 * k + p * 26 * k, (14 + p * 12) * k, (16 + p * 12) * k, 120, 240, [70, 210, 130, al], { round: true });
            }
        }
    });
}
function ellipse(cx, cy, rx, ry) {
    const pts = [];
    for (let i = 0; i < 28; i++) { const a = Math.PI * 2 * i / 28; pts.push([cx + Math.cos(a) * rx, cy + Math.sin(a) * ry]); }
    return pts;
}

/*
 * Exhaust smoke at the tail pipes (owner 2026-12-01 22:32): flap shut, the gas leaves by the one pipe without a flap;
 * open, by both; Auto, by the engine: one pipe at low revs, both once the revs are up (where the flap opens by rule),
 * more and faster with the revs. Soft puffs that grow, drift out and fade.
 */
const SMOKE = { flap: 0, other: 0, t: null };
function exhaustSmoke(cv, car, shown, rpm, t) {
    if (!car || !car.at) return;
    // the pipes from the render (tipL, tipR); an older pack: from the wheels, roughly
    // the flap sits in the right pipe: shut, the gas leaves by the left one only (owner 2026-12-04 03:10, his car)
    let pf = car.at('tipR'), po = car.at('tipL');
    if (!pf || !po) {
        const ex = car.at('exhaust'), hl = car.at('RL'), hr = car.at('RR');
        if (!ex || !hl || !hr) return;
        pf = { x: ex.x + (hr.x - ex.x) * 0.62, y: ex.y + 6 }; po = { x: ex.x + (hl.x - ex.x) * 0.62, y: ex.y + 6 };
    }
    // no engine running (no revs, or under 300: the signal reads ~160 with the engine off), no gas, no smoke
    // (owner 2026-12-02 02:36); the pipes and the flap's ring stay
    const running = typeof rpm === 'number' && rpm >= 300;
    const r = Math.max(0, Math.min(1, ((rpm || 900) - 700) / 5000));
    // the flap's pipe carries gas when the flap is open (by hand, or by a rule, or the car's own above 3 000 rpm);
    // the other pipe always. A flap that moves fades its smoke in or out over about a second, as a real one swings
    const open = shown === 'OPEN' || (shown !== 'CLOSED' && (rpm || 0) > 3000);
    const dt = SMOKE.t == null ? 0 : Math.max(0, Math.min(0.2, t - SMOKE.t));
    SMOKE.t = t;
    SMOKE.flap += ((open && running ? 1 : 0) - SMOKE.flap) * Math.min(1, dt * 2.2);
    SMOKE.other += ((running ? 1 : 0) - SMOKE.other) * Math.min(1, dt * 2.2);
    if (SMOKE.flap < 0.02 && !running) SMOKE.flap = 0;
    if (SMOKE.other < 0.02 && !running) SMOKE.other = 0;
    const speed = 0.3 + r * 0.8, amt = 0.55 + r * 0.45, n = 14;
    const puffs = (tp, level, dir, seed) => {
        if (level < 0.02) return;
        for (let i = 0; i < n; i++) {
            const p = (t * speed + i / n + seed) % 1, life = Math.sin(Math.PI * Math.min(1, p * 1.15));
            const a = life * (1 - p * 0.6) * 0.55 * amt * level;
            if (a < 0.01) continue;
            const wob = Math.sin(t * 1.7 + i * 2.3 + seed * 9) * 6 * p;
            const x = tp.x + dir * p * 34 + wob, y = tp.y + 2 + p * 16 - p * p * 34, rad = 5 + p * 26 * (0.75 + r * 0.5);
            cv.circle(x, y, rad * 1.35, [205, 214, 224, Math.round(255 * a * 0.35)]);
            cv.circle(x, y, rad, [228, 234, 242, Math.round(255 * a * 0.6)]);
            cv.circle(x - rad * 0.2, y - rad * 0.2, rad * 0.55, [245, 248, 252, Math.round(255 * a * 0.5)]);
        }
    };
    puffs(po, SMOKE.other, po.x >= pf.x ? 1 : -1, 0);
    puffs(pf, SMOKE.flap, pf.x > po.x ? 1 : -1, 0.37);
    // the flap's pipe ringed in its state's colour (open green, shut amber); the other pipe is a plain pipe
    const col = open ? C.green : C.amber, hx = (c) => { const v = parseInt(String(c).slice(1), 16); return [(v >> 16) & 255, (v >> 8) & 255, v & 255]; };
    const cc = hx(col);
    [[9, 0.18], [5.5, 0.35]].forEach((q) => cv.circle(pf.x, pf.y, q[0], cc.concat([Math.round(255 * q[1])])));
}
/* ---------- Home: the page the app opens on ---------- */
/**
 * The flap in the car's own way (D30, mockup 1): its state in words with the same word large and faint behind the page,
 * the car's rear drawn in lines, AUTO / OPEN / CLOSE as one choice field, and three values flat on the page.
 * Without a flap the exhaust path takes its place.
 */
function car3d() { try { return require('./garage_car3d'); } catch (e) { return require('../../lib/car3d'); } }
function home(cv, S, V, A, t) {
    const v = S.v || {};
    if (S.engine && S.engine.engine === false) return noExhaust(cv, S, t);
    if (!has(S, 'flap')) return now(cv, S, V, A, t);
    const H = UI.hh(), f = S.flap || {}, fs = flapShown(S), two = has(S, 'flap2');
    const word = fs === 'OEM' ? 'Car decides' : fs === 'CLOSED' ? 'Closed' : 'Open';
    const big = H >= 300, ws = big ? 42 : 34, wy = TOP + (big ? 26 : 16);
    // the chosen mode (AUTO, OPEN, CLOSE) as one large faint word behind the page (owner 2026-12-11 02:57: "definitivno must"), drawn first so
    // every line of the page lies over it
    UI.watermark(cv, f.mode === 'OPEN' ? 'Open' : f.mode === 'CLOSED' ? 'Close' : 'Auto', X0 + 40, wy + ws + (big ? 30 : 10), big ? 140 : 90);
    cv.text(two ? 'Flaps' : 'Flap', X0, wy + 4, 18, C.dim, { font: 'label', literal: true });
    cv.text(word, X0 - 2, wy + 6 + ws, ws, C.strong, { font: 'light', literal: true });
    const d = f.decided && f.decided[f.sides[0]], vw = f.views[f.sides[0]];
    const why = f.mode === 'AUTO' ? (d && d.rule ? 'by rule: ' + d.rule.name : (d && d.reason) || 'automatic') : 'set by hand';
    // what the car itself says about it: a controlled flap's position, or that the car is off and the wish waits
    const says = !vw || vw.simulated ? '' : vw.rest ? ', waits until the car is on' : vw.pos && fs !== 'OEM' ? ', the car reads it at ' + Math.round(vw.pos[0]) + ' %' : '';
    UI.fitText(cv, why + says + (vw && vw.simulated ? ', demo' : ''), X0, wy + ws + 34, 16, C.dim, { literal: true }, 480);
    UI.infoTarget(cv, X0, TOP, 520, wy + ws + 12 - TOP, info('flapCard'));
    // the reason line opens the rules
    // the car, from behind and a little to the side, right of the words: the same rendered G20 as in every app
    // (owner 2026-12-01 20:01: "ovo isto model auta"); its tail pipes lit in the flap's colour, green open, amber shut
    const cw = X1 - X0 - 540;
    if (cw > 260) {
        const fs2 = flapShown(S);
        // the car large, right of the choice field, its rear close (owner 2026-12-11: "auto si previse smanjio, zumiran
        // toliko da se bas lepo vidi zadnji deo"): the box tall enough for the large picture, its floor light spreading
        // down behind the values row; the body itself ends above the values' labels
        const bx = X0 + (big ? 720 : 560), vTop = wy + ws + (big ? 96 : 66) + (big ? 56 : 36);
        // (owner 2026-12-11 02:54, his drawing: "jos uvecaj auto da bude dosta vece"): the picture drawn up to a third
        // over its size (fit), roof just under the page's top, wheels just over the values' labels
        const ch = vTop - TOP, bh = Math.max(120, Math.round(ch * (big ? 1.85 : 1.3)));
        // the box about the car's middle, wider than the page's room: the picture's own margins are see-through
        const mid = (bx - 60 + X1) / 2 + (big ? 34 : 0), bw = Math.max(X1 - bx + 60, bh * 839 / 372);
        const box = { x: Math.round(mid - bw / 2), y: Math.round(TOP + ch / 2 - bh / 2 - (big ? 88 : 0)), w: Math.round(bw), h: bh };
        // a finger turns the car only right of the choice field and above the values (the picture's box is wider)
        carBox.box = { x: bx, y: TOP, w: X1 - bx, h: Math.max(40, vTop - TOP - 8) };
        // from lower down the car is flatter in its picture: set lower in the box, so its wheels stand where they stood
        const car = car3d().drawCar(cv, box, (V && V.carView) || { yaw: 2.5, pitch: 70 },
            { low: true, lift: Math.round(bh * 0.08), fit: true, maxFit: 1.45, spread: big ? [1.4, 2] : [1.3, 1.6],
                // on the light page a paler pool, so the values' labels in it keep their contrast
                floor: UI.look.theme === 'light' && UI.floorLight ? UI.floorLight([70, 210, 230]).map((c) => Math.round(c * 0.55 + 255 * 0.2)) : undefined });
        exhaustSmoke(cv, car, fs2, v.rpm, t);
    }
    // AUTO, OPEN, CLOSE: every flap together (owner 2026-11-27 22:37)
    const fy = wy + ws + (big ? 96 : 66), lit = f.mode === 'OEM' ? 'AUTO' : f.mode;
    UI.optionField(cv, X0, fy, [['AUTO', 'Auto'], ['OPEN', 'Open'], ['CLOSED', 'Close']], lit, (m) => A.flapMode(m),
        { key: 'mode', keyOf: (m) => 'mode|' + m, upper: true, size: big ? 21 : 18, h: big ? 64 : 50, minW: big ? 170 : 130, pad: 18, gap: 24 });
    // three values flat on the page, thin lines between
    const tiles = [];
    if (has(S, 'egt')) tiles.push({ label: 'Exhaust temperature', icon: 'temp', value: U.temp(v.egt), decimals: 0, unit: U.tempU, sub: v.egt == null ? '' : v.egt > 500 ? 'hot, driving' : v.egt >= 250 ? 'warm' : 'warming up', info: info('egt'), go: () => A.tab(0) });
    if (has(S, 'load')) tiles.push({ label: fname() + ' load', icon: 'filter', value: v.load, decimals: 0, unit: '%', sub: v.load == null ? '' : v.load >= 80 ? 'regeneration soon' : 'no regeneration needed', color: v.load != null && v.load >= 80 ? 'warm' : 'dim', info: info('opfLoad'), go: () => A.tab(3) });
    else if (has(S, 'soot')) tiles.push({ label: fname() + ' soot', icon: 'filter', value: v.soot, decimals: 1, unit: 'g', info: info('opfLoad'), go: () => A.tab(3) });
    if (has(S, 'rpm')) tiles.push({ label: 'Engine', icon: 'gauge', value: v.rpm, decimals: 0, unit: 'rpm', smooth: true, sub: has(S, 'engLoad') && v.engLoad != null ? 'load ' + Math.round(v.engLoad) + ' %' : '', info: info('engine'), go: () => A.tab(0) });
    // the values, then the rules under them (owner 2026-12-01 22:53: the rules on Home, not a page of the menu)
    const vy = fy + (big ? 56 : 36), hasRules = has(S, 'flap'), vh = hasRules ? Math.min(TOP + H - vy, 118) : TOP + H - vy;
    if (vh > 40) UI.values(cv, X0, vy, X1 - X0, vh, tiles);
    if (hasRules && TOP + H - (vy + vh + 14) >= 100) {
        // a heading for each, so a driver sees both are here: the rules (left) and the flap's log (right, with its
        // newest change; tapped, the log opens a level down and the < comes back to Home)
        const hy = vy + vh + 12, last = (S.flapLog || [])[0];
        cv.text('Rules', X0, hy + 18, 18, C.sub, { font: 'label', literal: true });
        // All rules: every rule on a page of its own
        const rw0 = cv.textWidth('Rules', 18, { font: 'label' }), ax = X0 + rw0 + 26, aw = cv.textWidth('All rules', 17, { font: 'label' });
        cv.text('All rules', ax, hy + 18, 17, C.accent, { font: 'label', literal: true });
        cv.stroke([[ax + aw + 8, hy + 8], [ax + aw + 15, hy + 13], [ax + aw + 8, hy + 18]], 2.2, C.accent);
        if (cv.target) cv.target(ax - 10, hy - 6, aw + 36, 36, () => A.tab(1), 'go|allrules', 8);
        const lt = 'Flap log' + (last ? ': ' + M.clock(last.t) + ' ' + actionWord(last.action).toLowerCase() + (last.rule || last.reason ? ', ' + (last.rule || last.reason) : '') : ''), lw2 = cv.textWidth(lt, 17, { font: 'label' });
        cv.text(lt, X1 - 26, hy + 18, 17, C.accent, { font: 'label', align: 'right', literal: true });
        cv.stroke([[X1 - 16, hy + 8], [X1 - 9, hy + 13], [X1 - 16, hy + 18]], 2.2, C.accent);
        if (cv.target) cv.target(X1 - lw2 - 40, hy - 6, lw2 + 44, 36, () => { V.logFromHome = true; A.tab(2); }, 'go|flaplog', 8);
        rulesCard(cv, S, V, A, X0, X1 - X0, hy + 40, TOP + H - (hy + 40));
    }
}

/* ---------- Flap ---------- */
function flapPage(cv, S, V, A, t) {
    // every rule on one page, opened from Home's All rules (a level down: the < goes back to Home)
    if (UI.setUp) UI.setUp(() => A.tab(M.HOME), 'All rules');
    rulesCard(cv, S, V, A, X0, X1 - X0);
}

const KIND_ICON = { rpm: 'gauge', speed: 'gauge', load: 'gauge', gear: 'engine', mode: 'gauge', coolant: 'temp', egt: 'temp', time: 'clock' };
/**
 * The rules as the car's store lists things (D30, mockup 2): a tile per rule in two columns, its icon, name and what
 * it does, a switch, and a square button that opens it; the rule holding now lit. "Add a rule" last, as an outlined
 * tile. More rules than fit page with an up and a down button.
 */
const RPAGE = { dir: {} };
/** Home's rules: as many whole rows as fit, never a scroll; Add a rule last, or "N more rules" when they do not fit. */
function homeRules(cv, S, A, x, TOP, H, list, active, th, gy, gx, cols, cw) {
    const rows = Math.max(1, Math.floor((H + gy) / (th + gy))), slots = rows * cols;
    const all = list.length + 1 <= slots, shown = all ? list.length : Math.max(0, slots - 1);
    const at = (k) => ({ x: x + (k % cols) * (cw + gx), y: TOP + Math.floor(k / cols) * (th + gy) });
    list.slice(0, shown).forEach((r, k) => {
        const p = at(k), lit = S.flap.mode === 'AUTO' && Object.keys(active).some((s2) => active[s2] === r.id);
        UI.rowTile(cv, p.x, p.y, cw, th, { icon: KIND_ICON[r.when && r.when.kind] || 'flap', title: (k + 1) + '  ' + r.name,
            // on Home the lit tile and its green line say it holds now: no "active now:" taking a line of its own
            sub: R.describe(r), subColor: lit ? 'ok' : null, lit: lit,
            on: r.on, onToggle: () => A.ruleToggle(r.id), onAction: () => A.ruleOpen(r.id), onPress: () => A.ruleOpen(r.id), key: 'rule|' + r.id });
    });
    const ap = at(shown);
    if (all) UI.rowTile(cv, ap.x, ap.y, cw, th, { icon: '+', outline: true, title: 'Add a rule', sub: list.length ? 'the top rule that matches wins' : 'no rules yet: the car decides', onPress: () => A.ruleOpen(null), key: 'addrule' });
    else {
        const more = list.length - shown, on = list.slice(shown).filter((r) => r.on).length;
        UI.rowTile(cv, ap.x, ap.y, cw, th, { icon: 'flap', outline: true, title: more + ' more rule' + (more === 1 ? '' : 's'),
            sub: (on ? on + ' on, ' : '') + 'every rule and Add a rule are on All rules', onPress: () => A.tab(1), key: 'morerules' });
    }
}
function rulesCard(cv, S, V, A, x, w, top, hgt) {
    const TOP = top == null ? UI.CONTENT_TOP : top, H = hgt == null ? UI.hh() : hgt, list = S.rules || [], active = S.active || {};
    const onHome = top != null, th = onHome ? 88 : 88, gy = onHome ? 10 : 12, gx = 18, cols = onHome && w >= 1100 ? 3 : w >= 760 ? 2 : 1, cw = Math.floor((w - gx * (cols - 1)) / cols);
    // all the rules in a list a finger scrolls, as the side menu (owner 2026-12-09 05:03: no buttons to page a list)
    // on All rules Add a rule is a button under the list, always in reach; on Home the list's last tile
    // Home never scrolls (owner 2026-12-09 17:38, photo from the car: "U ovom delu ne sme biti skrola"): it shows the
    // rows that fit whole; when the rules do not all fit, the last slot says how many more wait on All rules
    if (onHome) return homeRules(cv, S, A, x, TOP, H, list, active, th, gy, gx, cols, cw);
    const listH = H - 64, rowsT = Math.ceil(list.length / cols);
    const sc = UI.scroller(cv, 'rules|p', x - 6, TOP, w + 12, listH, rowsT * (th + gy) - gy);
    const at = (k) => ({ x: x + (k % cols) * (cw + gx), y: TOP + Math.floor(k / cols) * (th + gy) - sc.off });
    sc.begin();
    list.forEach((r, k) => {
        const p = at(k), lit = S.flap.mode === 'AUTO' && Object.keys(active).some((s2) => active[s2] === r.id);
        if (!sc.shows(p.y, th)) return;
        UI.rowTile(cv, p.x, p.y, cw, th, { icon: KIND_ICON[r.when && r.when.kind] || 'flap', title: (k + 1) + '  ' + r.name,
            sub: (lit ? 'active now: ' : '') + R.describe(r), subColor: lit ? 'ok' : null, lit: lit,
            on: r.on, onToggle: () => A.ruleToggle(r.id), onAction: () => A.ruleOpen(r.id), onPress: () => A.ruleOpen(r.id), key: 'rule|' + r.id });
    });
    sc.end();
    // the page's (i): what the rules are (on All rules; Home has no room under the tiles)
    const aw = UI.dialogButton(cv, x + w, TOP + H - 52, '+  Add a rule', null);
    if (cv.target) cv.target(x + w - aw, TOP + H - 52, aw, 48, () => A.ruleOpen(null), 'addrule', 8);
    UI.infoTarget(cv, x, TOP + H - 44, Math.min(320, w / 3), 44, info('rules'));
    cv.text('How rules work', x + 30, TOP + H - 16, 15, C.dim, { literal: true });
    UI.drawIcon(cv, 'help', x + 8, TOP + H - 21, 22, C.dim);
}

/** The body of the rule dialog: what, above or below what value, and then what the flap does. */
function ruleBody(S, V, A) {
    return (cv, x, y, w, h) => {
        // Cancel and Save clear V.edit while the dialog still fades out for 200 ms: draw nothing then (it threw)
        if (!V.edit) return;
        const d = V.edit, part = V.editPart === 'and' && d.and ? 'and' : 'when', c = d[part];
        const kinds = M.kindsFor(S.caps), cw = Math.floor((w - 3 * 14) / 4);
        if (d.and) UI.segmented(cv, x + w, y - 30, [['when', 'When'], ['and', 'and ...']], part, A.part, 'rulepart');
        kinds.forEach((k, i) => choice(cv, x + (i % 4) * (cw + 14), y + Math.floor(i / 4) * 44, cw, 36, R.KINDS[k].label, c.kind === k, C.accent, () => A.kind(k), 'kind|' + k, 16));
        const ry = y + Math.ceil(kinds.length / 4) * 44 + 6, K = R.KINDS[c.kind];
        if (c.kind === 'mode') {
            cv.text('is', x, ry + 28, 18, C.dim, { literal: true });
            K.choices.forEach((m, i) => choice(cv, x + 34 + i * 160, ry + 2, 150, 40, m[1], c.value === m[0], C.accent, () => A.modeValue(m[0]), 'modev|' + m[0], 16));
        } else if (c.kind === 'time') {
            cv.text('from', x, ry + 28, 18, C.dim, { literal: true });
            UI.stepper(cv, x + 220, ry + 22, null, { text: R.hhmm(c.value[0]), key: 'tfrom', onMinus: () => A.step(-1, 0), onPlus: () => A.step(1, 0) });
            cv.text('to', x + 244, ry + 28, 18, C.dim, { literal: true });
            UI.stepper(cv, x + 440, ry + 22, null, { text: R.hhmm(c.value[1]), key: 'tto', onMinus: () => A.step(-1, 1), onPlus: () => A.step(1, 1) });
        } else {
            cv.text('is', x, ry + 28, 18, C.dim, { literal: true });
            choice(cv, x + 34, ry + 2, 110, 40, 'above', c.op === 'above', C.accent, () => A.op('above'), 'op|above', 16);
            choice(cv, x + 154, ry + 2, 110, 40, 'below', c.op === 'below', C.accent, () => A.op('below'), 'op|below', 16);
            UI.stepper(cv, x + 500, ry + 22, null, { text: R.valueText(c), key: 'cval', onMinus: () => A.step(-1), onPlus: () => A.step(1) });
            const h1 = R.hystOf(c);
            if (h1) cv.text('back after it ' + (c.op === 'above' ? 'drops ' : 'rises ') + R.amountText(c.kind, h1, true) + ' (no flapping)', x + 530, ry + 28, 15, C.dim, { literal: true });
        }
        // then the flap
        const ty = ry + 54;
        cv.text('... then the flap', x, ty + 22, 24, C.text, { font: 'bold', literal: true });
        [['OPEN', 'OPEN', C.green], ['CLOSED', 'CLOSE', C.amber], ['OEM', 'CAR DECIDES', C.dim]].forEach((a, i) =>
            choice(cv, x + 230 + i * 180, ty, 170, 38, a[1], d.action === a[0], a[2], () => A.action(a[0]), 'act|' + a[0], 16));
        if (S.flap && S.flap.sides.length > 1) UI.segmented(cv, x + w, ty + 19, [['both', 'Both flaps'], ['left', 'Left'], ['right', 'Right']], d.flap || 'both', A.flapOf, 'ruleflap');
        // the "and"
        const ay = ty + 50;
        const s = d.and ? 'and ' + R.condText(d.and, true) + '   (remove)' : '+ Add an "and" condition, for example: and in Sport mode.';
        cv.text(s, x, ay + 16, 15, d.and ? C.soft : C.accent, { literal: true });
        if (cv.target) cv.target(x, ay - 6, Math.ceil(cv.textWidth(s, 15, { literal: true })) + 10, 30, d.and ? A.dropAnd : A.addAnd, 'and', 12);
    };
}
/** The rule dialog for the rule being edited (V.edit). */
function ruleDialog(S, V, A, index) {
    const isNew = V.edit.id == null, buttons = [];
    if (!isNew) buttons.push({ label: 'Delete', kind: 'bad', run: A.ruleDelete });
    if (!isNew && index > 0) buttons.push({ label: 'Move up', run: A.ruleUp });
    buttons.push({ label: 'Cancel', run: A.closeDialog }, { label: isNew ? 'Save rule' : 'Save', kind: 'primary', run: A.ruleSave });
    return { label: isNew ? 'New rule' : 'Rule ' + (index + 1) + ': ' + V.edit.name, labelColor: 'dim', title: 'When ...', w: 1180, h: 480, body: ruleBody(S, V, A), buttons: buttons };
}

/* ---------- Flap log ---------- */
function flapLog(cv, S, V, A, t) {
    // opened from Home (it is not in the menu): a level down, the < goes back to Home
    if (UI.setUp) UI.setUp(() => { V.logFromHome = false; A.tab(M.HOME); }, 'Flap log');
    const lw = UI.pw(620), wk = M.flapWeek(S.flapWeekLog || S.flapLog, S.at);
    UI.card(cv, X0, TOP, lw, UI.hh(), 'This week', { info: info('week') });
    const bx = X0 + 20, bw = lw - 40, segs = [['OPEN', C.green, 'Open'], ['CLOSED', C.amber, 'Closed'], ['OEM', C.dim, 'Car decides']];
    let xx = bx;
    if (wk.total > 0) segs.forEach((s) => {
        const ww = UI.glide('ex|wk|' + s[0], bw * wk.ms[s[0]] / wk.total, null, 10);
        if (ww > 12) cv.roundRect(xx, TOP + 64, ww - 6, 32, 16, s[1]);
        xx += ww;
    });
    else cv.roundRect(bx, TOP + 64, bw, 32, 16, C.track);
    segs.forEach((s, i) => {
        const yy = TOP + 132 + i * 40;
        cv.circle(bx + 6, yy - 6, 6, s[1]);
        cv.text(s[2], bx + 24, yy, 18, C.text, { literal: true });
        cv.text(wk.total ? M.hm(wk.ms[s[0]]) + '  (' + Math.round(100 * wk.ms[s[0]] / wk.total) + ' %)' : '--', bx + bw, yy, 17, C.text, { align: 'right', literal: true });
    });
    cv.text('By rule', bx, TOP + 272, 15, C.dim, { font: 'bold', literal: true });
    const top = wk.rules.slice(0, 4), max = top.length ? top[0].ms : 1;
    top.forEach((r, i) => {
        const yy = TOP + 298 + i * 24;
        // name, bar, time: the bar takes what the name and the time leave
        const nw = Math.round(bw * 0.38), tw = 90;
        UI.fitText(cv, r.name, bx, yy, 15, C.text, { literal: true }, nw - 10);
        UI.bar(cv, bx + nw, yy - 9, bw - nw - tw, 8, r.ms / max * 0.9, C.orange, 'wkr|' + i);
        cv.text(M.hm(r.ms), bx + bw, yy, 15, C.dim, { align: 'right', literal: true });
    });
    if (!top.length) cv.text('No rule held the flap this week.', bx, TOP + 300, 15, C.dim, { literal: true });
    const rx = X0 + lw + 14, rw = X1 - rx;
    UI.card(cv, rx, TOP, rw, UI.hh(), 'Last changes', { info: info('changes') });
    const ch = (S.flapLog || []).slice(0, 5);
    ch.forEach((c, i) => {
        const yy = TOP + 48 + i * 62;
        cv.text(M.clock(c.t), rx + 20, yy + 30, 17, C.dim, { font: 'bold', literal: true });
        UI.pill(cv, rx + 98, yy + 12, actionWord(c.action), ACT_COL[c.action], false);
        UI.fitText(cv, c.rule || c.reason, rx + 218, yy + 24, 19, C.text, { font: 'bold', literal: true }, rw - 260);
        if (c.detail) UI.fitText(cv, c.detail, rx + 218, yy + 46, 15, C.dim, { literal: true }, rw - 260);
        if (i < ch.length - 1) rule(cv, rx + 20, yy + 58, rw - 40);
    });
    if (!ch.length) cv.text('No change yet: every change shows here, with why.', rx + 20, TOP + 90, 17, C.dim, { literal: true });
}

/* ---------- OPF ---------- */
/** A regeneration in one line: when, how long, what it took off. */
function regenLine(r, now) { return M.ago(r.start, now) + (r.unseen ? ', with the app closed' : ', ' + r.mins + ' min' + (M.burntText(r) ? ', ' + M.burntText(r) : '')); }
function opf(cv, S, V, A, t) {
    // where the third card's four columns do not fit, the last regenerations stay on History: two cards share the width
    const v = S.v || {}, third = X1 - X0 >= 1260, w1 = third ? Math.round((X1 - X0 - 28) * 0.28) : Math.round((X1 - X0 - 14) * 0.42), w2 = third ? Math.round((X1 - X0 - 28) * 0.33) : X1 - X0 - 14 - w1;
    UI.card(cv, X0, TOP, w1, UI.hh(), ENG && ENG.filter === 'dpf' ? 'Diesel particulate filter' : 'Particulate filter', { info: info('opf') });
    const cx = X0 + w1 / 2;
    if (has(S, 'load')) {
        UI.ring(cv, cx, TOP + 178, 92, { value: v.load, min: 0, max: 100, decimals: 0, unit: '% full', color: v.load != null && v.load >= 80 ? 'warm' : 'ok', scale: [0, 25, 50, 75, 100], target: S.mark || 80 });
    } else cv.text(num(v.soot, 1) + ' g soot', cx, TOP + 190, 40, C.text, { font: 'bold', align: 'center', literal: true });
    const bits = [];
    if (v.soot != null) bits.push('soot ' + v.soot.toFixed(1) + ' g');
    if (has(S, 'ash') && v.ash != null) bits.push('ash ' + Math.round(v.ash) + ' g');
    if (has(S, 'pfTemp') && v.pfTemp != null) bits.push(deg(v.pfTemp));
    cv.text(bits.join('   .   '), cx, TOP + 328, 15, C.dim, { align: 'center', literal: true });
    // the pressure across the filter (OBD 01 7A, 7B: T33), per bank on a car with two
    if (has(S, 'dp1') && v.dp1 != null) cv.text('pressure across it ' + Math.round(v.dp1) + ' mbar' + (has(S, 'dp2') && v.dp2 != null ? ', bank 2 ' + Math.round(v.dp2) + ' mbar' : ''), cx, TOP + 300, 15, C.text, { align: 'center', literal: true });
    if (has(S, 'load')) UI.fitText(cv, 'the mark: it regenerates near ' + (S.mark || 80) + ' % (estimate)', cx, TOP + 356, 14, C.amber, { align: 'center', literal: true }, w1 - 24);
    // the regeneration
    const mx = X0 + w1 + 14;
    UI.card(cv, mx, TOP, w2, UI.hh(), 'Regeneration', { info: info('regen') });
    const rn = S.regen, bx = mx + 20, bw = w2 - 40;
    if (rn) {
        cv.roundRect(bx, TOP + 52, bw, 78, 4, [255, 128, 40, 40]);
        cv.text('REGENERATING NOW', bx + 20, TOP + 88, 22, C.orange, { font: 'bold', literal: true });
        UI.fitText(cv, 'filter at ' + deg(rn.temp) + (rn.from != null && rn.to != null ? ', soot burning off: ' + rn.from.toFixed(1) + ' g to ' + rn.to.toFixed(1) + ' g' : ''), bx + 20, TOP + 114, 15, C.text, { literal: true }, bw - 40);
    } else if (M.regenAsked(v.regenState)) {
        cv.roundRect(bx, TOP + 52, bw, 78, 4, [255, 186, 70, 34]);
        cv.text('Regeneration asked for', bx + 20, TOP + 88, 22, C.amber, { font: 'bold', literal: true });
        UI.fitText(cv, 'the car starts it when the drive allows: a steady 15 minutes helps', bx + 20, TOP + 114, 15, C.text, { literal: true }, bw - 40);
    } else {
        cv.roundRect(bx, TOP + 52, bw, 78, 4, [70, 210, 130, 30]);
        cv.text('Not regenerating', bx + 20, TOP + 88, 22, C.green, { font: 'bold', literal: true });
        const u = S.until;
        cv.text(u ? 'next one in about ' + Math.round(u.left) + ' % more load' : 'watching the filter', bx + 20, TOP + 114, 15, C.text, { literal: true });
    }
    const pairs = [];
    if (rn) {
        // the burn rate from the soot of the last minutes (model.js Regen.now); on a diesel progress and time left too (I131)
        const rate = rn.calibrating ? ', rate: calibrating' : rn.rate != null ? ', ' + rn.rate.toFixed(2) + ' g a minute' : '';
        pairs.push(['Running for', rn.mins + ' min'], ['Soot burnt so far', (rn.burnt == null ? '--' : rn.burnt.toFixed(1) + ' g') + rate]);
        if (rn.target != null) {
            const left = rn.calibrating ? 'calibrating: a minute of samples first' : rn.minsLeft != null ? 'about ' + Math.max(1, Math.round(rn.minsLeft)) + ' min' + (rn.kmLeft != null ? ', about ' + dist(Math.max(1, rn.kmLeft)) : '') + ' (estimate)' : 'the soot is not falling now';
            pairs.push(['Left, down to about ' + rn.target + ' g' + (rn.progress != null ? ': ' + Math.round(rn.progress * 100) + ' % done' : ''), left]);
            pairs.push(['Do not', 'switch off now if you can avoid it: keep driving steadily, above 2 000 rpm']);
            if (rn.progress != null) UI.bar(cv, bx, TOP + 138, bw, 8, rn.progress, 'warm', 'ex|regenbar');
        } else pairs.push(['Keep driving', '10 to 15 more minutes, steady, above 2 000 rpm'], ['Do not', 'switch off now if you can avoid it']);
    } else {
        const u = S.until, last = (S.regens || [])[0], gap = M.averageGap(S.regens), byCar = M.untilByAverage(v.sinceKm, v.gapKm);
        pairs.push(['Until the next one', byCar != null ? (byCar ? 'about ' + dist(byCar) + ', by the car\'s own average' : 'due, by the car\'s own average') : u && u.km != null ? 'about ' + dist(u.km) + ', if you drive like the last weeks' : u ? 'about ' + Math.round(u.left) + ' % more load' : '--']);
        pairs.push(['Last one', v.sinceKm != null ? dist(v.sinceKm) + ' ago, counted by the car' : last ? regenLine(last, S.at) : 'none seen yet']);
        pairs.push(['Average gap', v.gapKm != null ? 'about ' + dist(v.gapKm, 10) + ', counted by the car' : gap ? 'every ' + Math.round(gap.days) + ' days' + (gap.km != null ? ', about ' + dist(gap.km, 10) : '') : 'after two, here']);
        pairs.push(['Helps it finish', '15 min of steady driving, above 2 000 rpm']);
    }
    pairs.forEach((p, i) => {
        const yy = TOP + 168 + i * 56;
        cv.text(p[0], bx, yy, 15, C.dim, { literal: true });
        UI.fitText(cv, p[1], bx, yy + 24, 18, C.text, { font: 'bold', literal: true }, bw);
    });
    // the last five
    if (!third) return;
    const tx = mx + w2 + 14, tw = X1 - tx;
    UI.card(cv, tx, TOP, tw, UI.hh(), 'Last 5 regenerations', { info: info('regens') });
    const cols = [tx + 20, tx + 226, tx + 330, tx + 402];
    ['when', 'load', 'time', 'peak'].forEach((h, i) => cv.text(h, cols[i], TOP + 62, 14, C.dim, { font: 'bold', literal: true }));
    (S.regens || []).slice(0, 5).forEach((r, i) => {
        const yy = TOP + 92 + i * 58;
        UI.fitText(cv, M.ago(r.start, S.at) + (r.km != null && S.kmNow != null ? ', ' + dist(Math.max(0, S.kmNow - r.km)) + ' ago' : ''), cols[0], yy, 16, C.text, { literal: true }, 196);
        if (!r.unseen) {
            UI.fitText(cv, M.burntText(r).replace(/ (%|g) to /, ' > ') || '--', cols[1], yy, 16, C.text, { literal: true }, 96);
            cv.text(r.mins + ' min', cols[2], yy, 16, C.text, { literal: true });
            cv.text(deg(r.peak), cols[3], yy, 16, C.text, { literal: true });
        }
        cv.text(r.unseen ? 'complete, with the app closed: noticed by the car\'s counter' : r.cut ? 'cut short: engine switched off, finished later' : 'complete', cols[0], yy + 20, 13, r.cut ? C.amber : C.green, { literal: true });
        if (i < 4) rule(cv, tx + 20, yy + 32, tw - 40);
    });
    if (!(S.regens || []).length) cv.text('None seen yet: the app keeps every one it sees.', cols[0], TOP + 100, 16, C.dim, { literal: true });
}

/* ---------- Filter care ---------- */
/*
 * Care (owner 2026-12-10 01:36: "strasno kako prosto izgleda ... vise informacija, sve sto je jako bitno za care"): the
 * week's drives and the ash on top, and under them what keeps the filter healthy, each judged from what the app saw
 * (M.care): long enough drives, a steady drive a week, regenerations that finish, the ash, short cold starts, the oil.
 */
const careCol = (st) => (st === 'ok' ? C.green : st === 'watch' ? C.amber : st === 'tip' ? C.blue : C.dim);
function care(cv, S, V, A, t) {
    const dv = M.drives(S.drives, S.at), withAsh = has(S, 'ash'), gap = 14, hh = UI.hh();
    const lw = Math.round((X1 - X0 - gap) * 0.42), h1 = withAsh ? Math.round((hh - gap) / 2) : hh;
    // the week's drives by length
    UI.card(cv, X0, TOP, lw, h1, 'Your drives this week', { info: info('drives') });
    const bx = X0 + 20, bw = lw - 40, warn = dv.warn;
    cv.text(!dv.total ? 'none yet' : dv.short + ' of ' + dv.total + ' under 10 min', bx, TOP + 74, 16, !dv.total ? C.dim : warn ? C.amber : C.green, { font: 'bold', literal: true });
    const max = Math.max(1, Math.max.apply(null, dv.counts)), cw = Math.floor(bw / 5), base = TOP + h1 - 34, top = TOP + 96, bh = base - top - 20;
    dv.counts.forEach((n, i) => {
        const h = UI.glide('ex|drv|' + i, n / max * bh, null, 10), x = bx + i * cw;
        if (h > 4) cv.roundRect(x + 16, base - h, cw - 32, h, 10, i < 2 ? C.amber : C.green);
        cv.text(String(n), x + cw / 2, base - h - 8, 15, n ? C.text : C.dim, { font: 'bold', align: 'center', literal: true });
        cv.text(dv.labels[i], x + cw / 2, base + 22, 14, C.dim, { align: 'center', literal: true });
    });
    cv.fillRect(bx, base, bw, 1, C.hair);
    if (withAsh) ashCard(cv, S, X0, TOP + h1 + gap, lw, hh - h1 - gap);
    // what keeps it healthy, each with how it stands now (M.care)
    const items = M.care({ drives: S.drives, regens: S.regens, ash: S.ash, starts: S.starts, now: S.at, withAsh: withAsh });
    const rx = X0 + lw + gap, rw = X1 - rx, row = Math.floor((hh - 66) / items.length);
    UI.card(cv, rx, TOP, rw, hh, 'What keeps the ' + fname() + ' healthy', { info: info('drives') });
    items.forEach((it, i) => {
        const y = TOP + 58 + i * row, col = careCol(it.state), mark = it.state === 'ok' ? 'v' : it.state === 'watch' ? '!' : it.state === 'tip' ? 'i' : '-';
        cv.circle(rx + 34, y + 16, 12, col);
        cv.text(mark, rx + 34, y + 21, 14, C.dark, { font: 'bold', align: 'center', literal: true });
        cv.text(it.title, rx + 58, y + 22, 18, C.text, { font: 'bold', literal: true });
        cv.text(it.word, rx + rw - 24, y + 22, 16, col, { font: 'bold', align: 'right', literal: true });
        UI.fitText(cv, it.detail, rx + 58, y + 44, 14, C.soft, { literal: true }, rw - 82);
        if (i < items.length - 1) rule(cv, rx + 58, y + row - 5, rw - 82);
    });
}
/** The ash over km, the line to "about full" (an estimate), and how long until full. */
function ashCard(cv, S, rx, ry, rw, rh) {
    const af = M.ashFuture(S.ash, M.ASH_FULL);
    UI.card(cv, rx, ry, rw, rh, fname() + ' life (ash)', { info: info('ash') });
    const px = rx + 56, pw = rw - 300, py = ry + 58, ph = rh - 100, hi = 60, kmMax = Math.max(1000, S.kmNow || 1000);
    for (let g = 0; g <= 60; g += 30) {
        const yy = py + ph - g / hi * ph;
        cv.fillRect(px, Math.round(yy), pw, 1, C.hair);
        cv.text(g + (g === 60 ? ' g' : ''), px - 10, yy + 5, 13, C.dim, { align: 'right', literal: true });
    }
    const fy = py + ph - M.ASH_FULL / hi * ph;
    cv.line(px, fy, px + pw, fy, 2, C.red);
    cv.text('about full, ' + M.ASH_FULL + ' g (an estimate)', px + 6, fy - 8, 13, C.red, { literal: true });
    for (let k = 0; k <= 4; k += 2) cv.text(k === 4 ? R.thousands(U.dist(kmMax) / 1000) + 'k ' + U.distU : R.thousands(U.dist(kmMax * k / 4) / 1000) + (k ? 'k' : ''), px + pw * k / 4, py + ph + 22, 13, C.dim, { align: 'center', literal: true });
    const pts = (S.ash || []).map((p) => [px + pw * Math.min(1, p[0] / kmMax), py + ph - Math.min(hi, p[1]) / hi * ph]);
    if (pts.length > 1) UI.curve(cv, pts, 3, '#9fb0c8');
    if (af && af.kmLeft != null && pts.length) {
        const end = pts[pts.length - 1];
        for (let i = 1; i <= 6 && end[0] + i * 10 <= px + pw; i++) cv.circle(end[0] + i * 10, end[1] - i * 1.2, 2.5, C.green);
    }
    const tx = px + pw + 30, tw = rx + rw - 20 - tx;
    cv.text(af ? Math.round(af.now) + ' g now' : '--', tx, ry + 84, 24, C.text, { font: 'bold', literal: true });
    if (af) UI.bar(cv, tx, ry + 98, tw, 8, Math.min(1, af.now / M.ASH_FULL), af.now >= M.ASH_FULL * 0.75 ? 'warm' : 'ok', 'ex|ashbar');
    if (af && af.per1000 != null) UI.fitText(cv, '+' + (af.per1000 / U.dist(1)).toFixed(1) + ' g per 1 000 ' + U.distU, tx, ry + 128, 14, C.dim, { literal: true }, tw);
    cv.text('Full of ash in', tx, ry + 154, 14, C.dim, { literal: true });
    UI.fitText(cv, af && af.kmLeft != null ? 'about ' + dist(af.kmLeft) : 'not known yet', tx, ry + 178, 20, af && af.kmLeft != null ? C.green : C.dim, { font: 'bold', literal: true }, tw);
}

/* ---------- Cold start ---------- */
/** The warm-up chart's top: 500 °C, or higher to hold the hottest value (a catalyst runs 620 to 800 °C, F68). */
function warmTop(vals) {
    const hi = (vals || []).reduce((m, v) => (typeof v === 'number' && v > m ? v : m), 0);
    return Math.max(500, Math.ceil(hi / 100) * 100 + (hi % 100 > 60 ? 100 : 0));
}
function cold(cv, S, V, A, t) {
    const lw = UI.pw(1000), warm = S.warm || [], lo = M.lightOff(warm.map((p) => [p[0], p[1]]));
    const egtS = warm.map((p) => p[1]), clS = warm.map((p) => p[2]);
    const series = [];
    if (has(S, 'egt')) series.push({ name: 'exhaust after cat', color: 'warm', values: egtS.length > 1 ? temps(egtS) : [null, null] });
    if (has(S, 'coolant')) series.push({ name: 'coolant', color: 'info', values: clS.length > 1 ? temps(clS) : [null, null] });
    const mins = warm.length ? Math.round(warm[warm.length - 1][0] / 60) : 5;
    const xl = ['start']; for (let k = 1; k <= mins; k++) xl.push(k + ' min');
    UI.chart(cv, X0, TOP, lw, UI.hh(), series, { label: (S.warmWhen || 'Last cold start') + ': catalyst warm-up', info: info('warmup'), min: U.temp(0), max: U.temp(warmTop(egtS)), yTicks: 5, yUnit: U.tempU,
        xLabels: xl, fill: false, legend: 'right',
        note: lo != null ? 'Catalyst working after ' + Math.floor(lo / 60) + ' min ' + (lo % 60) + ' s (about ' + deg(M.LIGHT_OFF) + '). Until then the engine runs a bit richer and louder.' : 'Waiting for a cold start.' });
    const rx = X0 + lw + 14, rw = X1 - rx, offs = (S.lightOffs || []).map((s) => s / 60);
    if (has(S, 'egt')) UI.stat(cv, rx, TOP, rw, Math.floor((UI.hh() - 14) / 2), { label: 'Catalyst ready in', value: lo != null ? Math.floor(lo / 60) + ':' + ('0' + (lo % 60)).slice(-2) : null, unit: 'min',
        sub: (S.warmWhen || '').toLowerCase() + (S.warmOutside != null ? ', outside ' + deg(S.warmOutside) : ''), color: 'ok', history: offs, minSpan: 1, spanLabel: '-' + offs.length + ' starts', nowLabel: 'last', info: info('ready') });
    const cw = M.coldWeek(S.starts, S.at), cy = has(S, 'egt') ? TOP + Math.floor((UI.hh() - 14) / 2) + 14 : TOP, chh = has(S, 'egt') ? UI.hh() - Math.floor((UI.hh() - 14) / 2) - 14 : UI.hh();
    UI.card(cv, rx, cy, rw, chh, 'Cold starts', { info: info('coldstarts') });
    const vw = cv.text(String(cw.count), rx + 20, cy + 98, 48, C.text, { font: 'num', literal: true });
    cv.text('this week', rx + 32 + vw, cy + 94, 18, C.dim, { literal: true });
    cv.text(cw.short ? cw.short + ' of them under 5 min' : 'none of them under 5 min', rx + 20, cy + chh - 18, 16, cw.short ? C.amber : C.green, { literal: true });
}

/* ---------- Sound ---------- */
function soundPage(cv, S, V, A, t) {
    UI.card(cv, X0, TOP, X1 - X0, UI.hh(), 'How the sound is made, and what damps it', { info: info('sound') });
    const fs = flapShown(S), lv = M.sound(S.setup, has(S, 'flap') ? fs : 'OEM', S.v && S.v.load != null && S.v.load < 25, S.engine);
    const parts = ART.exhaustPath(cv, X0 + 50, X1 - 20, TOP + 214, { setup: S.setup, flap: has(S, 'flap') ? fs : 'OEM', t: t, labels: true, numbers: false,
        temps: { cat: S.v && S.v.egt, opf: S.v && S.v.pfTemp }, rpm: S.v && S.v.rpm != null ? S.v.rpm : null, boost: S.v && S.v.boost, key: 'ex|sound' });
    parts.forEach((p) => {
        const lvl = M.levelAt(lv, p.key), l = lvl != null ? UI.glide('ex|lvl|' + p.key, lvl, null, 8) : 0;
        ART.wave(cv, p.x, TOP + 104, 100, l, t);
        cv.text(Math.round(l * 100) + ' %', p.x, TOP + 56, 15, C.text, { font: 'bold', align: 'center', literal: true });
    });
    const foot = UI.wrap(cv, 'Each cylinder fires a pressure pulse. The turbo and the filters smooth the pulses, the silencers take most of the loudness. The flap in the rear silencer: closed, through the silencer; open, the shortest way out. ' +
        'The percentages illustrate each part, following your Setup page: not a measurement.', 15, X1 - X0 - 40);
    foot.forEach((ln, i) => cv.text(ln, X0 + 20, TOP + UI.hh() - 16 - (foot.length - 1 - i) * 21, 15, C.dim, { literal: true }));
}

/* ---------- Better sound ---------- */
function better(cv, S, V, A, t) {
    const v = S.v || {}, tp = M.tips({ engine: S.engine, hasFlap: has(S, 'flap') && (S.setup || {}).flaps !== 'removed', hasOpf: has(S, 'load') && (S.setup || {}).opf !== 'none', flap: has(S, 'flap') ? flapShown(S) : null,
        egt: has(S, 'egt') ? v.egt : null, deg: deg, load: has(S, 'load') ? v.load : null, rpm: has(S, 'rpm') ? v.rpm : null, mode: has(S, 'mode') ? v.mode : null });
    const lw = UI.pw(960);
    UI.card(cv, X0, TOP, lw, UI.hh(), 'Better sound, no changes to the car', { info: info('tips') });
    tp.list.forEach((x, i) => {
        const yy = TOP + 72 + i * 64, c = x.ok === true ? C.green : x.ok === false ? C.amber : C.dim;
        cv.circle(X0 + 32, yy, 13, c);
        cv.text(x.ok === true ? 'v' : x.ok === false ? '!' : '?', X0 + 32, yy + 6, 15, C.dark, { font: 'bold', align: 'center', literal: true });
        cv.text(x.title, X0 + 60, yy + 7, 21, C.text, { font: 'bold', literal: true });
        UI.fitText(cv, x.text, X0 + 60, yy + 31, 16, C.dim, { literal: true }, lw - 100);
    });
    const rx = X0 + lw + 14, rw = X1 - rx;
    UI.card(cv, rx, TOP, rw, UI.hh(), 'Sound score now', { info: info('score') });
    UI.ring(cv, rx + rw / 2, TOP + 200, 100, { value: tp.score, min: 0, max: 100, decimals: 0, text: tp.score == null ? '--' : null,
        unit: tp.ready + ' of ' + tp.list.length + ' ready', color: 'accent', scale: [0, 25, 50, 75, 100] });
    cv.text('An estimate from the conditions on the left, not a measurement.', rx + rw / 2, TOP + UI.hh() - 24, 14, C.dim, { align: 'center', literal: true });
}

/* ---------- History ---------- */
function history(cv, S, V, A, t) {
    const lw = UI.pw(1000), days = M.loadDays(S.loads, S.at, 56), mark = S.mark || 80;
    // a car that reports soot in g and no load: the soot's own weeks, with no mark (none is known in g)
    const soots = has(S, 'load') ? null : M.loadDays(S.soots, S.at, 56);
    if (soots) UI.chart(cv, X0, TOP, lw, UI.hh(), [{ name: 'soot', color: 'ok', values: soots.some((x) => x != null) ? soots : [null, null] }],
        { label: 'Soot in the filter, last 8 weeks', info: info('hist'), min: 0, max: Math.max(20, Math.ceil(Math.max.apply(null, soots.map((x) => x || 0)) / 20) * 20), yTicks: 4, yUnit: 'g', xLabels: ['-8 w', '-6 w', '-4 w', '-2 w', 'now'], fill: false });
    else UI.chart(cv, X0, TOP, lw, UI.hh(), [
        { name: 'filter load', color: 'ok', values: days.some((x) => x != null) ? days : [null, null] },
        { name: 'regeneration mark (estimate)', color: 'warm', values: [mark, mark] },
    ], { label: 'Filter load, last 8 weeks', info: info('hist'), min: 0, max: 100, yTicks: 4, yUnit: '%', xLabels: ['-8 w', '-6 w', '-4 w', '-2 w', 'now'], fill: false });
    const rx = X0 + lw + 14, rw = X1 - rx, list = (S.regens || []).slice(0, 4);
    UI.card(cv, rx, TOP, rw, UI.hh(), 'Regenerations', { info: info('regenList') });
    list.forEach((r, i) => {
        const yy = TOP + 62 + i * 76;
        cv.circle(rx + 26, yy + 8, 6, r.cut ? C.amber : C.green);
        if (i < list.length - 1) cv.line(rx + 26, yy + 22, rx + 26, yy + 66, 2, C.hair);
        cv.text(M.ago(r.start, S.at) + (r.cut ? ', cut short' : ''), rx + 48, yy + 13, 15, C.dim, { literal: true });
        UI.fitText(cv, r.unseen ? 'complete, with the app closed' : (M.burntText(r) ? M.burntText(r) + ', ' : '') + r.mins + ' min, ' + deg(r.peak), rx + 48, yy + 40, 19, C.text, { literal: true }, rw - 70);
    });
    if (!list.length) cv.text('None seen yet.', rx + 20, TOP + 80, 17, C.dim, { literal: true });
    const gap = M.averageGap(S.regens), af = M.ashFuture(S.ash);
    const sum = (S.regens || []).length + ' regenerations' + (gap ? ', every ' + Math.round(gap.days) + ' days' : '') + (af && af.per1000 ? '. Ash grows about ' + (af.per1000 / U.dist(1)).toFixed(1) + ' g per 1 000 ' + U.distU + '.' : '.');
    UI.wrap(cv, sum, 14, rw - 40).forEach((ln, i, a) => cv.text(ln, rx + 20, TOP + UI.hh() - 18 - (a.length - 1 - i) * 20, 14, C.dim, { literal: true }));
}

/* ---------- Setup ---------- */
const SETUP_ICON = { cat: 'filter', opf: 'filter', mid: 'sound', rear: 'sound', flapPos: 'flap', flaps: 'flap' };
// the words on the choice fields, short as the car's own (INDIVIDUAL setup)
const SETUP_SHORT = { highflow: 'High flow', none: 'None', aftermarket: 'Aftermarket', valved: 'Valved', after: 'After silencer', before: 'Before it',
    removed: 'Removed', '0': 'None', '1': 'One', '2': 'Two' };
/**
 * The parts of the exhaust as the car's INDIVIDUAL setup (D30, mockup 3): a row per part with its icon and name, the
 * choices in a dark field with the fitted one lit, and in green what the engine unit reports. More parts than fit
 * page with an up and a down button.
 */
function setupPage(cv, S, V, A, t) {
    const fd = S.setupFound || {}, s = Object.assign({}, M.SETUP_DEFAULT, S.setup || {}), H = UI.hh();
    const rh = 56, foot = 34, lw = UI.pw(470);
    // the parts in a list a finger scrolls (owner 2026-12-09 05:03)
    const sc = UI.scroller(cv, 'setup', X0 - 6, TOP + 40, X1 - X0 + 12, H - foot - 50, M.SETUP.length * rh);
    sc.begin();
    UI.infoTarget(cv, X0, TOP, lw - 20, 40, info('setup'));
    M.SETUP.forEach((p, k) => {
        const cy = TOP + 40 + k * rh + rh / 2 - sc.off;
        if (!sc.shows(cy - rh / 2, rh)) return;
        UI.drawIcon(cv, SETUP_ICON[p.key] || 'pipe', X0 + 14, cy, 22, C.soft);
        UI.fitText(cv, p.name, X0 + 40, cy + 7, 19, C.text, { literal: true }, lw - 60);
        const auto = p.key === 'opf' ? fd.opf : p.key === 'cat' ? fd.cat : p.key === 'flaps' ? fd.flaps != null : false;
        const opts = p.choices.map((c) => [c[0], SETUP_SHORT[c[0]] || c[1]]);
        const r = UI.optionField(cv, X0 + lw, cy, opts, s[p.key], (v) => A.setup(p.key, v), { key: 'setup|' + p.key, upper: true, size: 15, h: 50, minW: 92, pad: 12, gap: 12 });
        const tag = auto ? (p.key === 'flaps' ? 'engine unit: ' + fd.flaps + ' answer' + (fd.flaps === 1 ? 's' : '') : p.key === 'opf' ? 'engine unit reports soot' : 'engine unit reports it') : '';
        if (tag && r.x + r.w + 20 + cv.textWidth(tag, 15) <= X1) cv.text(tag, r.x + r.w + 20, cy + 6, 15, C.green, { literal: true });
    });
    sc.end();
    UI.fitText(cv, 'The drawing, the Sound page and the tips follow what you set here. The app only records it; it never advises removing a part.', X0, TOP + H - 10, 14, C.dim, { literal: true }, X1 - X0);
}

/* ---------- How to use, Settings ---------- */
let topics = null;
let topicsFor = null;
function helpTopics() {
    if (!topics || topicsFor !== fname()) {
        topicsFor = fname();
        topics = T.TOPICS.map((tp) => Object.assign({}, tp, { title: forEngine(tp.title), text: forEngine(tp.text), draw: ART.artFor(tp.art) })).concat([UI.DEMO_TOPIC]);
        topics.push({ title: 'Which cars', art: 'path', text: T.WORKS_WITH, draw: ART.artFor('path'), wide: true });
        topics.push(UI.REPORT_TOPIC, UI.DATA_TOPIC);
    }
    return topics;
}
/** Exhaust's own Settings rows (after the Display block). */
const APP_ROWS = [
    { key: 'hold', group: 'Flap control', label: 'Hold OPEN and CLOSE', hint: 'Sent again every 15 s; off: the car takes it back after 20 s', type: 'bool', default: true },
    // MHD's own flap control (exlink.js REQ.mhd): held while driving on a car with an MHD map; off until turned on (D69)
    { key: 'mhdFlap', group: 'Flap control', label: 'Through an MHD map', hint: 'With an MHD map the flap stays as set while driving. Without MHD the car\'s own control, as before', type: 'choice', default: 'off',
        options: [['off', 'Off'], ['on', 'On']] },
    { key: 'closeLimit', group: 'Flap control', label: 'Keep CLOSED up to', hint: 'Above this engine speed the car gets the flap back and opens it under load (less back pressure). Never: stays closed', type: 'choice', default: '4000',
        options: [['3000', '3 000'], ['4000', '4 000'], ['5000', '5 000'], ['0', 'Never']] },
    // a favourite button (or anything that opens the app) as the flap's own button (owner 2026-11-27 22:20)
    { key: 'openAction', group: 'When the app opens', label: 'When the app opens', hint: 'Put Exhaust on a favourite button: one press does this', type: 'choice', default: 'none',
        options: [['none', 'Nothing'], ['open', 'Open'], ['toggle', 'Open / auto'], ['close', 'Close']] },
    { key: 'leftIs', group: 'Flap control', label: 'Left flap is', hint: 'Which engine unit drives the left flap (check by ear)', type: 'choice', default: '1', options: [['1', 'Bank 1'], ['2', 'Bank 2']] },
    // the one Units choice of every Garage app (lib/units.js, T52)
    // a diesel's regeneration: the soot it is taken to end near, for its progress and time left (I131; 6 g from one upstream app)
    { key: 'regenEnd', group: 'Particulate filter', label: 'Regeneration ends near', hint: 'The soot a diesel\'s regeneration is taken to end at: its progress and time left', type: 'choice', default: '6',
        options: [['3', '3 g'], ['6', '6 g'], ['9', '9 g'], ['12', '12 g']] },
    UNITS.ROW,
];
function appRowsFor(S) {
    return (S.demo ? [E.DEMO_ROW] : []).concat(APP_ROWS.filter((r) => (r.key === 'regenEnd' ? !!(S.engine && S.engine.filter === 'dpf') : r.key === 'leftIs' ? has(S, 'flap2') : r.key === 'arm' || r.key === 'hold' || r.key === 'mhdFlap' || r.key === 'closeLimit' || r.key === 'openAction' ? has(S, 'flap') : true)));
}

/* ---------- one frame ---------- */
const PAGES = [now, flapPage, flapLog, opf, care, cold, soundPage, better, history, setupPage, home];

function draw(cv, S, V, A, t) {
    ENG = S.engine || null;
    ART.setEngine(ENG);
    U = UNITS.of((V.values || {}).units);
    ART.setUnits(U);
    R.setUnits(U);
    if (V.mode === 'help') {
        UI.howToUse(cv, helpTopics(), V.helpSel || 0, t, { title: 'EXHAUST RU', onSelect: A.helpTopic, onBack: A.back, onSettings: A.settings });
    } else if (V.mode === 'settings' && V.report && V.report.active()) {
        UI.reportPage(cv, V.report, t, { title: 'EXHAUST RU', onHelp: () => { V.report.close(); A.help(); } });
    } else if (V.mode === 'settings') {
        UI.settingsPage(cv, appRowsFor(S), V.values || {}, A.setting, { car: true, title: 'EXHAUST RU', appLabel: 'Exhaust RU', appIcon: 'flap', onBack: A.back, onHelp: A.help,
            onReport: V.report ? () => V.report.open() : null, onLog: V.report ? () => V.report.openLog() : null });
    } else {
        if (M.pagesFor(S.caps, S.engine).indexOf(V.page) < 0) V.page = M.HOME;
        frame(cv, S, V, A);
        PAGES[V.page == null ? M.HOME : V.page](cv, S, V, A, t);
    }
    if (V.dialog) UI.dialog(cv, V.dialog.d, t, { a: V.dialog.a == null ? 1 : V.dialog.a });
    UI.overlay(cv, t);
}

const carBox = { box: null };
module.exports = { carBox, draw, APP_ROWS, appRowsFor, ruleDialog, info, helpTopics, PAGES };
