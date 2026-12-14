// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * Datalog's home-screen widget (T45, D38): the safe rev limit now, what holds it and when full revs come. Every number
 * comes from the Warm-up page's own call, m.warmup() (lib/warmup.js, D34); the widget keeps no numbers of its own.
 *
 *   const WG = require('./widget');
 *   WG.state(m)                  // -> { title, line, sub, progress, rpm, ... } what both widget sizes show
 *   WG.cells(m)                  // the small widget's text cells (the car draws its layout)
 *   WG.draw(cv, m, [w, h])       // the big widget's picture on a ScaledCanvas
 *
 * No car, or no temperature yet: no number, never a guessed limit (D26). A car with no engine says so: a widget the
 * driver placed cannot hide itself. Data colours are fixed (green warm, amber cold, red not allowed yet), never C.accent.
 */
function lib() {
    try { return require('./garage_ui'); }
    catch (e) { return require('../../lib/ui'); }
}
const UI = lib();
const C = UI.C;

const HOLDS = { oil: 'the engine oil', gearbox: 'the gearbox oil', coolant: 'the coolant' };
const isNum = (x) => typeof x === 'number' && isFinite(x);
const rpmText = (r) => String(Math.round(r / 50) * 50).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');

/** Minutes until full revs, as the Warm-up page counts them: the oils (or the coolant without them); null not known. */
function fullRevsIn(st) {
    const parts = st.parts || {}, eta = st.eta || {};
    const gates = ['oil', 'gearbox'].filter((k) => parts[k]), gk = gates.length ? gates : ['coolant'].filter((k) => parts[k]);
    const cold = gk.filter((k) => !parts[k].warm), left = cold.map((k) => eta[k]);
    if (!cold.length || left.some((e) => !isNum(e))) return null;
    return Math.max.apply(null, left);
}

/**
 * What the widget shows now. kind: 'wait' (no car), 'none' (no engine on this car), 'unknown' (no temperature yet),
 * 'cold' or 'warm'. progress: the limit as a share of the redline (0 without a limit).
 */
function state(m) {
    const demo = m.isDemo(), title = demo ? 'Warm-up (demo)' : 'Warm-up';
    const out = { title: title, demo: demo, kind: 'wait', line: 'Waiting for the car', sub: '', progress: 0, rpm: null, redline: null };
    if (!m.isLive()) return out;
    const p = m.car() || {};
    if (p.engine === false) return Object.assign(out, { kind: 'none', line: 'No engine warm-up on this car' });
    const st = m.warmup();
    if (st.known === false) return Object.assign(out, { kind: 'unknown', line: 'No engine temperature yet' });
    out.rpm = st.rpm; out.redline = st.redline;
    out.progress = st.redline > 0 ? Math.max(0, Math.min(1, st.rpm / st.redline)) : 0;
    if (!st.cold) return Object.assign(out, { kind: 'warm', line: 'Full revs ' + rpmText(st.redline) + ' rpm', sub: 'Everything warm', progress: 1 });
    const mins = fullRevsIn(st);
    out.kind = 'cold';
    out.line = 'Safe now ' + rpmText(st.rpm) + ' rpm';
    out.held = st.by ? 'Held by ' + HOLDS[st.by] + '.' : '';
    out.eta = mins == null ? 'Full revs: not known yet' : 'Full revs in about ' + mins + ' min';
    out.sub = (out.held ? out.held + ' ' : '') + out.eta;
    return out;
}

/** The small widget's cells (BMW's Drive Recorder widget layout, as Health's); the big one gets only the picture. */
function cells(m, big) {
    const s = state(m);
    return { Title: [big ? '' : s.title, 'Text'], TextRecordings: [big ? '' : s.line, 'Text'], TextCam: [big ? '' : s.sub, 'Text'],
        ProgressbarVisible: [!big, 'Bool'], Progress: [big ? 0 : s.progress, 'Float'] };
}

/** The big widget's picture, in Health's widget layout (apps/p96_health/main.js renderWidget). */
function draw(cv, m, size) {
    const s = state(m), w = size[0], h = size[1];
    const x0 = Math.round(w * 0.14), y0 = Math.round(h * 0.2), x1 = w - x0, bw = x1 - x0;
    cv.text('WARM-UP', x0, y0 + 14, 16, C.orange, { font: 'bold', spacing: 1.5 });
    if (s.demo) cv.text(UI.DEMO_MARK, x1, y0 + 14, 16, C.amber, { font: 'bold', align: 'right', spacing: 1, literal: true });
    const col = s.kind === 'warm' ? C.green : C.amber;
    if (s.rpm == null) {
        cv.text('--', x0, y0 + 76, 56, C.text, { font: 'num', literal: true });
        cv.roundRect(x0, y0 + 90, bw, 8, 4, C.track);
        cv.text(s.line, x0, y0 + 126, 16, C.dim, { literal: true });
        return cv;
    }
    const num = rpmText(s.rpm);
    cv.text(num, x0, y0 + 76, 56, C.text, { font: 'num', literal: true });
    cv.text('rpm', x0 + cv.textWidth(num, 56, { font: 'num' }) + 8, y0 + 74, 18, col, { font: 'bold', literal: true });
    // the bar up to the redline: the safe part, and the red part not allowed yet
    const lw = Math.max(8, Math.round(bw * s.progress));
    cv.roundRect(x0, y0 + 90, bw, 8, 4, s.kind === 'cold' ? UI.withAlpha(C.red, 0.55) : C.track);
    cv.roundRect(x0, y0 + 90, lw, 8, 4, col);
    const lines = s.kind === 'warm' ? [s.sub] : [s.held, s.eta].filter(Boolean);
    lines.forEach((ln, i) => cv.text(ln, x0, y0 + 126 + i * 24, 16, i === 0 ? col : C.soft, { literal: true }));
    return cv;
}

module.exports = { state, cells, draw, fullRevsIn };
