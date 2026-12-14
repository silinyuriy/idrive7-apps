// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * The pages of the lap timer (laps.js): Laps while driving (the track with the car on it, the lap, how far ahead or
 * behind the best one) and Lap times (the best lap's speed round the track, every lap of the session with its sectors).
 *
 *   pageLaps(cv, m, { U, info }), pageTimes(cv, m, { U, info })      U: the units, info: INFO
 *   newSession(m)                                                    the question before the laps are cleared
 */
function lib() { try { return require('./garage_ui'); } catch (e) { return require('../../lib/ui'); } }
const UI = lib(), C = UI.C, N = require('./laps').N;
const isNum = (x) => typeof x === 'number' && isFinite(x);
const two = (n) => (n < 10 ? '0' : '') + n;
/** 102.87 -> 1:42.87 (d decimals, cut and not rounded up while a lap runs). */
function lapTime(s, d, cut) {
    if (!isNum(s)) return '--';
    const k = Math.pow(10, d), n = cut ? Math.floor(s * k + 1e-6) : Math.round(s * k), m = Math.floor(n / k / 60), r = n - m * 60 * k;
    return m + ':' + two(Math.floor(r / k)) + (d ? '.' + String(Math.round(r % k) + k).slice(1) : '');
}
const gap = (x, d) => { const v = x.toFixed(d); return Number(v) === 0 ? (0).toFixed(d) : x > 0 ? '+' + v : v; };
/** A lap's gap to the best as the two times are shown, so the three numbers always add up. */
const behind = (a, b) => gap((Math.round(a * 100) - Math.round(b * 100)) / 100, 2);
const lit = { literal: true };

/** A place for points in metres (x east, y north): as large as they fit the box, turned a quarter when that is larger. */
function fit(pts, x, y, w, h) {
    let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity;
    pts.forEach((p) => { a = Math.min(a, p[0]); c = Math.max(c, p[0]); b = Math.min(b, p[1]); d = Math.max(d, p[1]); });
    const pw = Math.max(50, c - a), ph = Math.max(50, d - b), up = Math.min(w / pw, h / ph), side = Math.min(w / ph, h / pw), turn = side > up * 1.15, k = turn ? side : up;
    const mx = (a + c) / 2, my = (b + d) / 2, cx = x + w / 2, cy = y + h / 2;
    return turn ? (p) => [cx + (p[1] - my) * k, cy + (p[0] - mx) * k] : (p) => [cx + (p[0] - mx) * k, cy - (p[1] - my) * k];
}
/* ---------- the road while the track is learned: the last few hundred metres round the car, the way it goes up ---------- */

const VIEW_M = 420;               // metres of road from the top of the box to its bottom
const cam = { x: 0, y: 0, a: 0, t: 0, of: null };
/** The part of a to b inside the box [x0, y0, x1, y1], or null. */
function inside(a, b, q) {
    let u = 0, v = 1;
    const dx = b[0] - a[0], dy = b[1] - a[1];
    for (const e of [[-dx, a[0] - q[0]], [dx, q[2] - a[0]], [-dy, a[1] - q[1]], [dy, q[3] - a[1]]]) {
        if (e[0] === 0) { if (e[1] < 0) return null; continue; }
        const r = e[1] / e[0];
        if (e[0] < 0) u = Math.max(u, r); else v = Math.min(v, r);
        if (u > v) return null;
    }
    return [[a[0] + dx * u, a[1] + dy * u], [a[0] + dx * v, a[1] + dy * v], v < 1];
}
/** The pieces of a line of screen points that lie in the box. */
function pieces(line, q) {
    const out = [];
    let run = null;
    for (let i = 1; i < line.length; i++) {
        const s = inside(line[i - 1], line[i], q);
        if (!s) { run = null; continue; }
        if (!run) { run = [s[0]]; out.push(run); }
        run.push(s[1]);
        if (s[2]) run = null;
    }
    return out;
}
/** Which way the car goes: over the last 12 m or more, so a position that is a little off does not turn the road. */
function heading(pts) {
    const e = pts[pts.length - 1];
    for (let i = pts.length - 2; i >= 0; i--) {
        const dx = e[0] - pts[i][0], dy = e[1] - pts[i][1];
        if (dx * dx + dy * dy >= 144 || i === 0) return Math.atan2(dx, dy);
    }
    return 0;
}
function drawRoad(cv, l, car, x, y, w, h) {
    const pts = l.path.map((q) => [q.x, q.y]), now = Date.now(), at = car || pts[pts.length - 1], dir = heading(car ? pts.concat([car]) : pts);
    // between two positions the road glides on
    const f = cam.of === l && now - cam.t < 1000 ? 1 - Math.exp(-(now - cam.t) / 250) : 1, turn = Math.atan2(Math.sin(dir - cam.a), Math.cos(dir - cam.a));
    cam.x += (at[0] - cam.x) * f; cam.y += (at[1] - cam.y) * f; cam.a += turn * f; cam.t = now; cam.of = l;
    const k = h / VIEW_M, cx = x + w / 2, cy = y + h * 0.3, c = Math.cos(cam.a), s = Math.sin(cam.a);
    const to = (p) => { const u = p[0] - cam.x, v = p[1] - cam.y; return [cx + (u * c - v * s) * k, cy - (u * s + v * c) * k]; };
    const line = pieces(pts.concat(car ? [car] : []).map(to), [x, y, x + w, y + h]);
    line.forEach((r) => UI.curve(cv, r, 17, '#0b2a5c'));
    line.forEach((r) => UI.curve(cv, r, 6, C.accent));
    if (car) carDot(cv, to(car));
    if (Math.abs(at[0] - cam.x) + Math.abs(at[1] - cam.y) > 0.5 || Math.abs(turn) > 0.01) UI.motion();
    // the whole way so far, small
    if (l.run - (l.path[0].run || 0) > VIEW_M) {
        const mw = Math.min(170, w * 0.28), mh = mw * 0.75, mx = x + w - mw, small = fit(pts, mx + 12, y + 12, mw - 24, mh - 24), n = Math.max(1, Math.ceil(pts.length / 120));
        cv.roundRect(mx, y, mw, mh, 10, UI.withAlpha(C.text, 0.07));
        UI.curve(cv, pts.filter((q, i) => i % n === 0 || i === pts.length - 1).map(small), 3, C.soft);
        const e = small(at); cv.circle(e[0], e[1], 6, C.accent);
    }
}
/** The track from u to v (0 to 1 of the lap) as points on the screen. */
function piece(tr, to, u, v) {
    const out = [], i0 = Math.ceil(u * N - 1e-6), i1 = Math.floor(v * N + 1e-6), q = (f) => { const i = Math.min(N - 1, Math.floor(f)), g = f - i, a = tr.pts[i], b = tr.pts[i + 1]; return to([a[0] + (b[0] - a[0]) * g, a[1] + (b[1] - a[1]) * g]); };
    if (i0 - u * N > 1e-6) out.push(q(u * N));
    for (let i = i0; i <= i1; i += i + 2 <= i1 ? 2 : 1) out.push(to(tr.pts[i]));
    if (v * N - i1 > 1e-6) out.push(q(v * N));
    return out;
}
function place(tr, to, u) { const f = Math.max(0, Math.min(1, u)) * N, i = Math.min(N - 1, Math.floor(f)), a = tr.pts[i], b = tr.pts[i + 1]; return to([a[0] + (b[0] - a[0]) * (f - i), a[1] + (b[1] - a[1]) * (f - i)]); }
/** parts: [[from, to, colour]]; the rest of the track stays plain. */
function drawTrack(cv, tr, to, parts, rest) {
    const run = (u, v, w, col) => { const p = piece(tr, to, u, v); if (p.length > 1) UI.curve(cv, p, w, col); };
    run(0, 1, 15, '#0b2a5c');
    if (rest) run(0, 1, 5, rest);
    parts.forEach((p) => run(p[0], p[1], 5, p[2]));
    // the start line: a short line across
    const s = to(tr.pts[0]), e = to(tr.pts[2]), dx = e[0] - s[0], dy = e[1] - s[1], k = 15 / Math.max(0.001, Math.sqrt(dx * dx + dy * dy));
    cv.line(s[0] - dy * k, s[1] + dx * k, s[0] + dy * k, s[1] - dx * k, 4, C.text);
}
const carDot = (cv, p) => { cv.circle(p[0], p[1], 18, UI.withAlpha(C.accent, 0.25)); cv.circle(p[0], p[1], 10, C.accent); };
const length = (U, m) => (U.imp ? (m / 1609.344).toFixed(2) + ' mi' : (m / 1000).toFixed(2) + ' km');

function lines(cv, str, x, y, w, col) { UI.wrap(cv, str, 18, w).forEach((ln, i) => cv.text(ln, x, y + i * 26, 18, col || C.dim, lit)); }

function pageLaps(cv, m, o) {
    const T = UI.CONTENT_TOP, L = UI.MARGIN, R = UI.W - UI.MARGIN, h = UI.hh(), lw = UI.pw(744), x = L + lw + 14, w = R - x, U = o.U, I = o.info, l = m.laps(), v = l.view(m.lapNow());
    UI.card(cv, L, T, lw, h, 'Track', { info: I.lapTrack });
    const box = [L + 40, T + 66, lw - 80, h - 150], by = T + h - 60;
    if (l.state === 'off') {
        lines(cv, 'Start a session, then drive one lap: Datalog learns the track from it and times every lap after that.', L + 22, T + 84, lw - 44);
        UI.button(cv, L + 22, by, 'Start a session', () => l.begin(false), { key: 'dllapstart', filled: true });
    } else if (l.state === 'learn') {
        const p = l.path;
        if (p.length > 2) drawRoad(cv, l, v.car, box[0], box[1], box[2], box[3] - 20);
        else lines(cv, v.fresh ? 'Drive on. The track shows here as you drive it.' : 'Waiting for the car\'s position.', L + 22, T + 84, lw - 44);
        const bw = UI.button(cv, L + 22, by, 'Start line here', () => l.lineHere(), { key: 'dllapline', disabled: !v.fresh || !l.back });
        UI.button(cv, L + 36 + bw, by, 'Stop', () => l.stop(), { key: 'dllapstop' });
        const run = p.length > 1 ? l.run - (p[0].run || 0) : 0;
        cv.text('learning, ' + length(U, run), L + lw - 22, T + h - 32, 22, C.soft, { align: 'right', literal: true });
    } else {
        const to = fit(l.track.pts, box[0], box[1], box[2], box[3]), plain = '#7fa3cf';
        // the roads round it (lapmap.js, I95), under the track, only inside the box; the map's credit while it shows
        const roads = m.setting('lapMap') === 'on' && m.lapMap && !m.isDemo() ? m.lapMap.roads(l.origin, l.track) : null;
        if (roads && roads.length) {
            const inBox = (p) => p[0] >= box[0] - 20 && p[0] <= box[0] + box[2] + 20 && p[1] >= box[1] - 20 && p[1] <= box[1] + box[3] + 20;
            roads.forEach((r) => { for (let i = 1; i < r.length; i++) { const p = to(r[i - 1]), q = to(r[i]); if (inBox(p) && inBox(q)) cv.line(p[0], p[1], q[0], q[1], 3, UI.withAlpha(C.dim, 0.45)); } });
            cv.text('Map data (c) OpenStreetMap contributors', L + lw - 22, T + 40, 14, C.dim, { align: 'right', literal: true });
        }
        drawTrack(cv, l.track, to, v.parts.map((p) => [p[0], p[1], p[2] === null ? C.accent : p[2] <= 0 ? C.green : C.amber]), plain);
        if (v.ghost !== null) { const b = place(l.track, to, v.ghost); cv.circle(b[0], b[1], 8, UI.withAlpha(C.dim, 0.9)); }
        if (v.running) carDot(cv, place(l.track, to, v.s / l.track.len)); else if (v.car && !v.lost) carDot(cv, to(v.car));
        cv.text(length(U, l.track.len) + ', learned on your first lap', L + 22, T + h - 18, 22, C.soft, lit);
    }
    // the lap going on
    const h1 = Math.min(258, Math.round(h * 0.55)), k = h1 / 216;
    UI.card(cv, x, T, w, h1, v.running ? 'Lap ' + v.n : 'Lap', { info: I.lapNow });
    const cut = v.running ? lapTime(v.time, 1, true) : '--', by1 = T + 158 * k;
    cv.text(cut, x + 22, by1, Math.round(118 * k), v.running ? C.text : C.dim, { font: 'num', literal: true });
    const right = x + w - 26, ahead = isNum(v.delta) ? UI.glide('dllapd', v.delta) : null, level = ahead !== null && Math.abs(ahead) < 0.005, good = ahead !== null && ahead <= 0, dcol = level ? C.text : good ? C.green : C.amber;
    if (ahead !== null) {
        cv.text(gap(ahead, 2), right, T + 122 * k, Math.round(72 * k), dcol, { font: 'num', align: 'right', literal: true });
        cv.text(level ? 'level with your best' : good ? 'ahead of your best' : 'behind your best', right, T + 156 * k, 18, C.dim, { align: 'right', literal: true });
    } else {
        const say = l.state === 'off' ? 'no session' : l.state === 'learn' ? 'learning the track' : !v.fresh ? 'no position' : v.far ? 'away from the track' : !v.running ? 'starts at the line' : 'no best lap yet';
        cv.text(say, right, T + 156 * k, 18, C.dim, { align: 'right', literal: true });
    }
    // a second behind (left) to a second ahead (right)
    const bx = x + 22, bw = w - 44, mid = bx + bw / 2, yb = T + 186 * k;
    cv.roundRect(bx, yb, bw, 10, 5, UI.withAlpha(C.text, 0.12));
    if (ahead !== null) { const f = Math.max(-1, Math.min(1, -ahead)) * bw / 2; if (Math.abs(f) > 3) cv.roundRect(Math.min(mid, mid + f), yb, Math.abs(f), 10, 5, good ? C.green : C.amber); }
    cv.fillRect(mid - 1, yb - 6, 2, 22, C.text);
    // best, last, what it could be
    const cy = T + h1 + 14, ch = h - h1 - 14, cw = (w - 28) / 3, B = l.best, last = l.laps[l.laps.length - 1], could = l.couldBe();
    [['Best lap', B && B.time, B ? 'lap ' + B.n : '', C.green, I.lapBest], ['Last lap', last && last.time, !last ? '' : last.n === B.n ? 'your best' : behind(last.time, B.time), last && last.n === B.n ? C.green : C.amber, I.lapBest],
        ['Could be', could, could ? 'your best sectors' : 'from two laps on', C.dim, I.lapCould]].forEach((q, i) => {
        const cx = x + i * (cw + 14);
        UI.card(cv, cx, cy, cw, ch, q[0], { info: q[4] });
        cv.text(lapTime(q[1], 2), cx + 20, cy + ch - 56, 44, isNum(q[1]) ? C.text : C.dim, { font: 'num', literal: true });
        UI.fitText(cv, q[2], cx + 20, cy + ch - 24, 18, q[3], lit, cw - 30);
    });
}

function pageTimes(cv, m, o) {
    const T = UI.CONTENT_TOP, L = UI.MARGIN, R = UI.W - UI.MARGIN, h = UI.hh(), lw = UI.pw(624), x = L + lw + 14, w = R - x, U = o.U, I = o.info, l = m.laps(), B = l.best;
    UI.card(cv, L, T, lw, h, 'Best lap, speed', { info: I.lapSpeed });
    if (B && l.track) {
        const lo = Math.min.apply(null, B.v), hi = Math.max.apply(null, B.v), parts = [], K = 60;
        for (let i = 0; i < K; i++) parts.push([i / K, Math.min(1, (i + 1.15) / K), UI.mix(C.red, C.green, hi > lo ? (B.v[Math.round((i + 0.5) * N / K)] - lo) / (hi - lo) : 0.5)]);
        drawTrack(cv, l.track, fit(l.track.pts, L + 34, T + 70, lw - 68, h - 170), parts);
        const sw = cv.textWidth('slow', 16, lit);
        cv.text('slow', L + 22, T + h - 22, 16, C.red, lit); cv.text('fast', L + 42 + sw, T + h - 22, 16, C.green, lit);
        cv.text(Math.round(U.speed(lo)) + ' to ' + Math.round(U.speed(hi)) + ' ' + U.speedU, L + lw - 22, T + h - 22, 18, C.text, { font: 'bold', align: 'right', literal: true });
    } else lines(cv, 'Your fastest lap shows here, coloured by how fast you were at each place.', L + 22, T + 84, lw - 44);
    const n = l.laps.length;
    UI.card(cv, x, T, w, h, n ? 'Session, ' + n + (n === 1 ? ' lap' : ' laps') : 'Session', { info: I.lapList });
    if (l.state === 'off') UI.button(cv, x + 22, T + h - 58, 'Start a session', () => l.begin(false), { key: 'dllapstart2', filled: true });
    else UI.button(cv, x + 22, T + h - 58, 'New session', () => { m.ui.lapnew = true; }, { key: 'dllapnew' });
    if (!n) { lines(cv, l.state === 'off' ? 'No session yet.' : 'No whole lap yet.', x + 22, T + 84, w - 44); return; }
    const X = [22, 0.168 * w, 0.427 * w, 0.608 * w, 0.789 * w], pitch = 38, rows = Math.max(3, Math.floor((h - 158) / pitch)), sec = l.bestSec(), same = (a, b) => Math.abs(a - b) < 1e-9;
    ['Lap', 'Time', 'Sector 1', 'Sector 2', 'Sector 3'].forEach((q, i) => cv.text(q, x + X[i], T + 78, 16, C.dim, lit));
    // the newest laps; the best one first when it is not among them
    let list = l.laps.slice(-rows);
    if (list.every((q) => q.n !== B.n)) { const b = l.laps.filter((q) => q.n === B.n)[0]; if (b) list = [b].concat(list.slice(1)); }
    list.forEach((q, i) => {
        const y = T + 114 + i * pitch, best = q.n === B.n;
        cv.fillRect(x + 22, y - 27, w - 44, 1, C.hair);
        cv.text(String(q.n), x + X[0], y, 20, best ? C.green : C.dim, lit);
        cv.text(lapTime(q.time, 2), x + X[1], y, 24, best ? C.green : C.text, { font: 'bold', literal: true });
        q.sec.forEach((s, j) => cv.text(s.toFixed(1), x + X[2 + j], y, 20, same(s, sec[j]) ? C.green : C.text, lit));
        cv.text(best ? 'best' : behind(q.time, B.time), x + w - 24, y, 20, best ? C.green : C.dim, { align: 'right', literal: true });
    });
    const could = l.couldBe();
    if (could) cv.text('could be ' + lapTime(could, 2) + ' with your best sectors', x + w - 24, T + h - 30, 18, C.dim, { align: 'right', literal: true });
}

function newSession(m) {
    const close = () => { m.ui.lapnew = false; }, l = m.laps(), go = (keep) => () => { l.begin(keep); close(); };
    return { label: 'Laps', labelColor: 'warm', h: 360, title: 'Start a new session?',
        text: 'The laps of this session are cleared.\n\n' + (l.track ? 'Same track keeps the track and its start line. ' : '') +
            'New track learns the next one from your first lap there. End stops the lap timer and forgets the track.',
        buttons: [{ label: 'Cancel', run: close }, { label: 'End', run: () => { l.stop(); close(); } }, { label: 'New track', run: go(false) }].concat(l.track ? [{ label: 'Same track', kind: 'primary', run: go(true) }] : []) };
}

/** The picture of the info popups and How to use: a car going round, its best lap just behind or ahead. */
const ART = [[0.06, 0.5], [0.12, 0.16], [0.36, 0.1], [0.5, 0.36], [0.7, 0.34], [0.86, 0.1], [0.96, 0.44], [0.8, 0.78], [0.5, 0.68], [0.24, 0.9]];
function trackArt(cv, x, y, w, h, t) {
    const n = ART.length, q = (u) => {
        const f = ((u % 1) + 1) % 1 * n, i = Math.floor(f), g = f - i, k = (j) => ART[(i + j + n) % n], a = k(-1), b = k(0), c = k(1), d = k(2);
        const s = (m) => 0.5 * (2 * b[m] + (c[m] - a[m]) * g + (2 * a[m] - 5 * b[m] + 4 * c[m] - d[m]) * g * g + (3 * b[m] - a[m] - 3 * c[m] + d[m]) * g * g * g);
        return [x + w * (0.08 + 0.84 * s(0)), y + h * (0.12 + 0.6 * s(1))];
    };
    const line = (a, b, lw, col) => { const p = []; for (let i = 0; i <= 60; i++) p.push(q(a + (b - a) * i / 60)); UI.curve(cv, p, lw, col); };
    const u = (t / 9) % 1, off = 0.025 * Math.sin(t * 0.7);
    line(0, 1, 13, '#0b2a5c'); line(0, 1, 4, '#7fa3cf');
    if (u > 0.02) line(0, u, 5, off > 0 ? C.amber : C.green);
    const s = q(0), e = q(0.006), dx = e[0] - s[0], dy = e[1] - s[1], k = 13 / Math.sqrt(dx * dx + dy * dy);
    cv.line(s[0] - dy * k, s[1] + dx * k, s[0] + dy * k, s[1] - dx * k, 4, C.text);
    const g = q(u + off); cv.circle(g[0], g[1], 7, UI.withAlpha(C.dim, 0.9));
    const c = q(u); cv.circle(c[0], c[1], 15, UI.withAlpha(C.accent, 0.25)); cv.circle(c[0], c[1], 8, C.accent);
    cv.text(lapTime(u * 96, 1, true), x + w / 2, y + h - 22, 34, C.text, { font: 'num', align: 'center', literal: true });
}

module.exports = { pageLaps, pageTimes, newSession, trackArt, lapTime, fit, pieces, heading };
