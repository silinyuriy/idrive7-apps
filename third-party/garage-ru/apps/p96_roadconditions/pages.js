// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * Road Conditions' pages: pure drawing from the values, no car wiring, so the same code draws the head unit's screen
 * and the screenshots on a PC. The ice risk from the outside temperature and its last 30 minutes, and how gusty the
 * side wind is on straight roads at speed (an estimate from the steering corrections; the car has no wind sensor).
 *
 *   draw(cv, v, st, t, act)
 *     v:   { outside, speed, night, temps: [{ t, c }], points: [{ t, straight, steerSd, latSd }], has(key) }
 *     st:  { page: 'main' | 'help' | 'settings', tab, topic, settings, status, statusColor, demo, now, report (lib/report.js Flow) }
 *     act: { tab(i), help(), settings(), back(), topic(i), set(key, v), demoOff() }
 *     t:   seconds, for the illustrations
 */
const UI = (function () { try { return require('./garage_ui'); } catch (e) { return require('../../lib/ui'); } })();
const UNITS = (function () { try { return require('./garage_units'); } catch (e) { return require('../../lib/units'); } })();
const Ice = (function () { try { return require('./garage_ice'); } catch (e) { return require('../../lib/ice'); } })();
const M = require('./model');
let U = UNITS.of();      // the shared Units choice, set each frame by draw(): values stay metric, only the screen converts
const C = UI.C, T = UI.CONTENT_TOP, L = UI.MARGIN, R = UI.W - UI.MARGIN;
const TITLE = 'ROAD CONDITIONS RU';
const TABS = ['Now', 'Ice risk', 'Side wind'];
const isNum = M.isNum;
const lit = { literal: true };
const WATCH = 3;         // GETTING COLD: this close above the ice line and falling
const valueRu = s => s.replace('.', ',');
const deg = (c, d) => (isNum(c) ? U.temp(c).toFixed(d == null ? 1 : d) : '--') + ' ' + U.tempU;
const fast = () => Math.round(U.speed(M.FAST)) + ' ' + U.speedU;
const lineOf = (s) => { const v = (s || {}).iceAt, n = Number(v); return v === undefined || v === null || v === '' || !(n >= 0) ? Ice.LINE : n; };
let ICE_AT = Ice.LINE;   // the ice line of this frame (Settings), for the illustrations

/* ---------- the words ---------- */

const change = (tr) => { const d = U.dtemp(tr.d); return (d >= 0 ? '+' : '') + valueRu(d.toFixed(1)) + ' ' + U.tempU + ' in ' + tr.min + ' min'; };
function ice(temp, tr, at) {
    const risk = Ice.risk(temp, at);
    if (!risk) return { state: 'unknown', word: 'WAITING', color: 'dim', why: 'Waiting for the outside temperature from the car.' };
    if (risk === 'likely') return { state: 'ice', word: 'ICE RISK', color: 'bad', why: deg(temp) + ' outside, at or below freezing: wet patches can freeze. Bridges, overpasses and shade first.' };
    if (risk === 'possible') return { state: 'ice', word: 'ICE RISK', color: 'warm', why: deg(temp) + ' outside, close to freezing: bridges and shaded stretches can be icy.' };
    if (temp <= at + WATCH && tr && tr.d <= -1) return { state: 'watch', word: 'GETTING COLD', color: 'info', why: deg(temp) + ' and falling (' + change(tr) + '): close to the ice line.' };
    return { state: 'clear', word: 'NO ICE WARNING', color: 'ok', why: deg(temp) + ' outside, above the ice line. The road itself can still be colder than the air.' };
}
const WIND = { gusty: ['GUSTY', 'warm'], breezy: ['BREEZY', 'info'], calm: ['STEADY', 'ok'], unknown: ['NOT KNOWN', 'dim'] };
function windWhy(wd) {
    const seen = wd.by === 'steer' ? ' steering corrections' : ' sideways movement';
    if (wd.state === 'gusty') return (wd.by === 'steer' ? 'Many small' : 'Much') + seen + ' on a straight road: this looks like side gusts. Hold the wheel firmly on bridges and open stretches.';
    if (wd.state === 'breezy') return 'Some' + seen + ' on a straight road: perhaps a little side wind.';
    if (wd.state === 'calm') return (wd.by === 'steer' ? 'Few' : 'Little') + seen + ' on a straight road: no side gusts noticed.';
    return 'Not enough straight driving above ' + fast() + ' in the last 2 minutes to tell.';
}
/** The one word of the Now page. NO WARNING only with a temperature; what is not known is said. */
function overall(ic, wd) {
    if (ic.state === 'ice') return ic;
    if (wd.state === 'gusty') return { word: 'GUSTY', color: 'warm', why: wd.why };
    if (ic.state === 'watch') return ic;
    if (ic.state === 'unknown') return { word: 'WAITING', color: 'dim', why: ic.why + (wd.state === 'unknown' ? '' : ' No side gusts noticed.') };
    return { word: 'NO WARNING', color: 'ok', why: (wd.state === 'unknown' ? 'Above the ice line. Side wind is not known: it needs straight driving above ' + fast() + '.' : 'Above the ice line and no side gusts noticed.') +
        ' This reads the air temperature and your steering, not the road itself.' };
}
/** Everything a page needs, from the values and the settings. */
function evaluate(v, now, s) {
    const at = lineOf(s), tr = M.trend(v.temps || [], now), ic = ice(v.has('outside') ? v.outside : null, tr, at), wd = M.wind(v.points || [], now);
    wd.why = windWhy(wd);
    return { at: at, tr: tr, ic: ic, wd: wd, ov: overall(ic, wd), stats: M.windStats(v.points || []) };
}

/* ---------- the illustrations (draw(cv, x, y, w, h, t), t in seconds) ---------- */

const tri = (t, p) => { const q = (t / p) % 1; return q < 0.5 ? q * 2 : 2 - q * 2; };
const ctr = { align: 'center', literal: true };
/** A thermometer falling past the ice line and 0 °C, frost growing on a bridge beside it. */
function iceArt(cv, x, y, w, h, t) {
    const temp = 9 - tri(t, 8) * 12, narrow = w < 520, cx = x + (narrow ? 60 : 150), top = y + 40, bot = y + h - 90, lo = -4, hi = 10;
    const Y = (c) => bot - (c - lo) / (hi - lo) * (bot - top), col = temp <= 0 ? C.red : temp <= ICE_AT ? C.amber : C.green;
    cv.line(cx, top, cx, bot, 22, '#2a3f63');
    cv.line(cx, bot, cx, Y(temp), 12, col);
    cv.circle(cx, bot + 8, 20, col);
    (ICE_AT < 2 ? [[ICE_AT, ICE_AT ? C.amber : C.red, 'ice line ' + deg(ICE_AT, 0)]] : [[ICE_AT, C.amber, 'ice line ' + deg(ICE_AT, 0)], [0, C.red, 'freezing ' + deg(0, 0)]]).forEach((q) => {
        cv.line(cx + 22, Y(q[0]), cx + 60, Y(q[0]), 2.5, q[1]);
        cv.text(q[2], cx + 70, Y(q[0]) + 5, 15, q[1], lit);
    });
    const bk = narrow ? 0.62 : 1, bx = x + w - (narrow ? 176 : 300), by = y + h / 2 + 30, g = temp <= 0 ? 1 : temp <= ICE_AT ? 0.5 : 0;
    cv.stroke([[bx, by + 40], [bx + 60 * bk, by], [bx + 200 * bk, by], [bx + 260 * bk, by + 40]], 8, '#8c94a0');
    if (g) for (let i = 0; i < 9; i++) cv.circle(bx + (70 + i * 15) * bk, by - 6, 3 + 2 * g, [160, 210, 255, Math.round(255 * g)]);
    cv.text(valueRu(deg(temp)), bx + 130 * bk, by + 90, 26, C.text, Object.assign({ font: 'num' }, ctr));
    cv.text(g ? 'bridges freeze first' : 'above the ice line', bx + 130 * bk, by + 118, 15, col, ctr);
}
/** The last 30 minutes: a line falling into the shaded ice band. */
function chartArt(cv, x, y, w, h, t) {
    const px = x + 40, pw = w - 80, top = y + 50, ph = h - 130, Y = (c) => top + (8 - c) / 10 * ph, p = Math.min(1, (t % 6) / 4);
    cv.fillRect(px, Y(ICE_AT), pw, Y(0) - Y(ICE_AT), UI.withAlpha(C.amber, 0.3));
    cv.fillRect(px, Y(0), pw, Y(-2) - Y(0), UI.withAlpha(C.red, 0.3));
    const pts = [];
    for (let i = 0; i <= 40 * p; i++) pts.push([px + pw * i / 40, Y(6.5 - 6 * i / 40 + 0.3 * Math.sin(i))]);
    if (pts.length > 1) cv.stroke(pts, 4, C.orange);
    cv.text('-30 min', px, top + ph + 24, 14, C.dim, lit);
    cv.text('now', px + pw, top + ph + 24, 14, C.dim, { align: 'right', literal: true });
    cv.text('close to the ice line and falling: GETTING COLD', x + w / 2, y + h - 26, 15, C.dim, ctr);
}
/** A car on a straight road, gusts from the side, the steering wheel correcting a little, again and again. */
function windArt(cv, x, y, w, h, t) {
    const gust = 0.5 + 0.5 * Math.sin(t * 0.9), cx = x + w / 2 - 80, cy = y + h / 2 - 10;
    cv.fillRect(cx - 70, y + 30, 140, h - 100, '#2a3036');
    for (let i = 0; i < 5; i++) cv.fillRect(cx - 3, y + 40 + ((i * 70 + t * 120) % (h - 140)), 6, 30, '#8c94a0');
    const dx = Math.sin(t * 7) * 6 * gust;
    cv.roundRect(cx - 28 + dx, cy - 50, 56, 100, 16, C.orange);
    for (let i = 0; i < 3; i++) { const ax = x + 40 + ((t * 160 + i * 60) % 120), ay = cy - 50 + i * 50; cv.line(ax, ay, ax + 50 * gust + 10, ay, 4, UI.withAlpha(C.blue, 0.4 + 0.6 * gust)); }
    const wx = x + w - 130, wy = cy, a = Math.sin(t * 7) * 18 * gust * Math.PI / 180;
    cv.arc(wx, wy, 52, 60, 0, 360, '#9fb0c8');
    [Math.PI / 2, Math.PI * 7 / 6, -Math.PI / 6].forEach((q) => cv.line(wx, wy, wx + 54 * Math.cos(q + a), wy + 54 * Math.sin(q + a), 6, '#9fb0c8'));
    cv.text('small corrections', wx, wy + 92, 15, C.dim, ctr);
    cv.text('an estimate: the car has no wind sensor', x + w / 2, y + h - 26, 15, C.dim, ctr);
}
/** The steering corrections over time: straight stretches count, curves and town are gaps. */
function windChartArt(cv, x, y, w, h, t) {
    const px = x + 40, pw = w - 140, base = y + h - 90, sc = Math.min(50, (h - 130) / 4), Y = (v) => base - v * sc;
    const sh = (t * 30) % 40;
    for (let i = 0; i < 40; i++) {
        const k = (i + Math.floor(sh)) % 40, gap = k > 14 && k < 20;
        if (gap) continue;
        const v = 1 + 0.4 * M.wob(k) + (k > 24 && k < 32 ? 2.2 : 0), bx = px + i * pw / 40;
        cv.roundRect(bx, Y(v), pw / 40 - 4, v * sc, 3, UI.withAlpha(C.orange, 0.8));
    }
    [[M.STEER.b, C.blue, 'breezy'], [M.STEER.g, C.amber, 'gusty']].forEach((q) => { cv.line(px, Y(q[0]), px + pw, Y(q[0]), 2, q[1]); cv.text(q[2], px + pw + 10, Y(q[0]) + 5, 14, q[1], { font: 'bold', literal: true }); });
    cv.text('gaps: curves, town, under ' + fast(), x + w / 2, y + h - 26, 15, C.dim, ctr);
}
/** The word cycling: ICE RISK, GUSTY, GETTING COLD, NO WARNING. */
function verdictArt(cv, x, y, w, h, t) {
    const k = Math.floor(t / 2) % 4, words = [['ICE RISK', C.amber], ['GUSTY', C.amber], ['GETTING COLD', C.blue], ['NO WARNING', C.green]];
    cv.roundRect(x + 60, y + h / 2 - 60, 8, 100, 4, words[k][1]);
    cv.text(words[k][0], x + 90, y + h / 2 + 10, 52, words[k][1], { font: 'bold', literal: true });
    cv.text('the most important one shows, in this order', x + w / 2, y + h - 26, 15, C.dim, ctr);
}
/** Rain: the app has no signal for it. */
function wetArt(cv, x, y, w, h, t) {
    for (let i = 0; i < 14; i++) { const dx = x + 40 + (i * 47) % (w - 80), dy = y + 30 + ((t * 140 + i * 53) % (h - 120)); cv.line(dx, dy, dx - 4, dy + 16, 3, UI.withAlpha(C.blue, 0.7)); }
    cv.text('?', x + w / 2, y + h / 2 + 30, 110, C.dim, Object.assign({ font: 'bold' }, ctr));
    cv.text('the app reads no rain or wiper signal', x + w / 2, y + h - 26, 15, C.dim, ctr);
}

/* ---------- the info popups, one per card ---------- */

const INFO = {
    verdict: { label: 'Right now', title: 'One word for what the car can tell', draw: verdictArt,
        text: 'The most important of the readings in one word: ICE RISK first, then GUSTY, then GETTING COLD. NO WARNING means only that neither the outside temperature nor your steering shows anything; it does not mean the road is safe.\n\n' +
            'Under it: the outside temperature, your speed and day or night, each when the car sends it.' },
    ice: { label: 'Ice', title: 'Ice risk from the outside temperature', draw: iceArt,
        text: 'At the ice line and below (3 °C unless you change it in Settings) the app says ICE RISK: water on bridges and in shade can freeze while the air is still above zero. At 0 °C and below the word turns red.\n\n' +
            'The bar shows the reading against the freezing band and the ice band. Under it, how much the temperature changed in the last 30 minutes, or in as many as there are.',
        note: 'The car measures the air, not the road. Black ice can form without a warning here.' },
    outside: { label: 'Outside temperature', title: 'Where the number comes from', draw: iceArt,
        text: 'The car\'s own outside temperature, the one the dashboard shows. In the sun and in slow traffic it can read a few degrees high.\n\n' +
            'Bridges and overpasses lose heat from above and below and freeze first. Shade, forest roads and the north side of hills stay icy longer. On clear, still nights the road can be colder than the air.' },
    iceChart: { label: 'The last 30 minutes', title: 'Is it getting colder?', draw: chartArt,
        text: 'One reading every 30 seconds, the last 30 minutes. The amber band is the ice band (0 °C to the ice line), the red band below 0 °C.\n\n' +
            'When the temperature is within 3 °C above the ice line and has fallen 1 °C or more over the readings kept, the app says GETTING COLD. The trend needs 10 minutes of readings.' },
    wind: { label: 'Side wind (estimate)', title: 'Side wind, read from your steering', draw: windArt,
        text: 'The car has no wind sensor. On a straight road above 80 km/h, side gusts make you correct the wheel a little, again and again. The app measures that every 10 seconds and shows the largest of the last 2 minutes.\n\n' +
            'Steady under 1.5 degrees, breezy from 1.5, gusty from 3. Without a steering signal it uses how much the car moves sideways instead.',
        note: 'An estimate. A rutted road or a tired driver also shows as corrections.' },
    windChart: { label: 'The last 30 minutes', title: 'When it was gusty', draw: windChartArt,
        text: 'Each point is 10 seconds of straight driving above 80 km/h. Curves, town and slower driving are left out, so they show as gaps.\n\n' +
            'The blue line is breezy, the amber line gusty. On the left card: how many minutes counted, how many were gusty, and the strongest.' },
};

/* ---------- the parts ---------- */

/** A temperature bar from -10 to 15 °C: the freezing band red, the ice band amber, the reading as a white mark. */
function tempScale(cv, x, y, w, temp, at, big) {
    const lo = -10, hi = 15, X = (c) => x + (Math.max(lo, Math.min(hi, c)) - lo) / (hi - lo) * w, h = big ? 16 : 10;
    cv.roundRect(x, y, w, h, h / 2, C.track);
    cv.roundRect(x, y, X(0) - x, h, h / 2, UI.withAlpha(C.red, 0.6));
    cv.fillRect(X(0), y, X(at) - X(0), h, UI.withAlpha(C.amber, 0.6));
    for (let c = lo; c <= hi; c += 5) cv.text(Math.round(U.temp(c)) + (c === hi ? ' ' + U.tempU : ''), X(c), y + h + 20, 13, C.dim, { align: c === hi ? 'right' : 'center', literal: true });
    if (big) {
        cv.text('freezing', (x + X(0)) / 2, y - 10, 14, C.red, { align: 'center', font: 'bold', literal: true });
        if (at >= 2) cv.text('ice band', (X(0) + X(at)) / 2, y - 10, 14, C.amber, { align: 'center', font: 'bold', literal: true });
    }
    if (isNum(temp)) { const m = X(UI.glide('rc|scale|' + x + '|' + y, temp, {})); cv.roundRect(m - 3, y - 7, 6, h + 14, 3, C.text); }
}
/** Steady, breezy, gusty as three segments with their names under them, a white mark at the value. */
function windMeter(cv, x, y, w, wd, big) {
    const l = M.limits(wd.by), top = l.g * 1.7, X = (v) => x + Math.max(0, Math.min(1, v / top)) * w, h = big ? 16 : 10;
    cv.roundRect(x, y, X(l.b) - x - 2, h, h / 2, UI.withAlpha(C.green, 0.55));
    cv.fillRect(X(l.b), y, X(l.g) - X(l.b) - 2, h, UI.withAlpha(C.blue, 0.55));
    cv.roundRect(X(l.g), y, x + w - X(l.g), h, h / 2, UI.withAlpha(C.amber, 0.55));
    [['steady', x, X(l.b), C.green], ['breezy', X(l.b), X(l.g), C.blue], ['gusty', X(l.g), x + w, C.amber]].forEach((q) =>
        cv.text(q[0], (q[1] + q[2]) / 2, y + h + 20, 13, q[3], { align: 'center', font: 'bold', literal: true }));
    if (isNum(wd.value)) { const m = X(UI.glide('rc|wind|' + wd.by + '|' + x + '|' + y, wd.value, {})); cv.roundRect(m - 3, y - 7, 6, h + 14, 3, C.text); }
}
const windText = (wd) => (!isNum(wd.value) ? '--' : wd.by === 'steer' ? '+/- ' + wd.value.toFixed(1) + ' deg' : wd.value.toFixed(3) + ' g sideways');
function trendText(tr) {
    if (!tr) return 'the trend shows after 10 min of readings';
    return (tr.d > 0.2 ? 'rising, ' : tr.d < -0.2 ? 'falling, ' : 'steady, ') + change(tr);
}
function lines(cv, s, x, y, size, col, w, lh, max) {
    UI.wrap(cv, s, size, w).slice(0, max || 9).forEach((ln, i) => cv.text(ln, x, y + i * lh, size, col, lit));
}
/** An axis' top without steps of 2.5: their labels are rounded (2.5 reads 3), beside the ice line that would be wrong. */
function axisTop(lo, hi) {
    const s = UI.niceRange(lo, hi, 4).step, m = s / Math.pow(10, Math.floor(Math.log10(s) + 1e-9));
    return Math.abs(m - 2.5) < 1e-6 ? lo + 4.04 * s : hi;
}
/** Where a value sits on a UI.chart card with a label and x labels, for the bands and lines over it. */
function chartGeo(cv, x, y, w, h, lo, hi, unit) {
    const r = UI.niceRange(lo, hi, 4), yl = [];
    for (let i = 0; i <= r.n; i++) yl.push(UI.fmtTick(r.hi - i * r.step, r.step) + (i === 0 && unit ? ' ' + unit : ''));
    const px = Math.ceil(20 + Math.max.apply(null, yl.map((s) => cv.textWidth(s, 13, lit))) + 12), top = 62, ph = h - top - 34;
    return { r: r, x0: x + px, x1: x + w - 24, Y: (v) => y + top + (r.hi - Math.max(r.lo, Math.min(r.hi, v))) / (r.hi - r.lo) * ph };
}
/** A reading with none beside it is no line: a dot, so it shows. */
function dots(cv, g, rs) {
    rs.forEach((r) => { const k = r.filter(isNum); if (k.length === 1) { const i = r.indexOf(k[0]); cv.circle(g.x0 + (g.x1 - g.x0) * i / (r.length - 1), g.Y(k[0]), 3, C.orange); } });
}
const series = (rs) => (rs.length ? rs.map((r) => ({ values: r, color: C.orange })) : [{ values: [], color: C.orange }]);
const X_LABELS = ['-30 min', '-20 min', '-10 min', 'now'];

/* ---------- Now ---------- */

function pageNow(cv, v, st, e) {
    const lw = UI.pw(700), H = UI.hh(), ox = L + lw + 14, ow = R - ox, oh = Math.floor((H - 14) / 2);
    UI.card(cv, L, T, lw, H, 'Right now', { info: INFO.verdict });
    const col = UI.STATUS[e.ov.color];
    // Keep a single headline above the explanation even for the longest RU verdict.
    const compact = oh < 182, title = { font: 'bold', literal: true };
    let size = compact ? 50 : 68;
    while (size > 22 && cv.textWidth(e.ov.word, size, title) > lw - 70) size--;
    const top = compact ? 54 : 66, height = compact ? 60 : 84;
    cv.roundRect(L + 20, T + top, 8, height, 4, col);
    cv.text(e.ov.word, L + 44, T + top + height / 2 + size * 0.36, size, col, title);
    lines(cv, e.ov.why, L + 20, T + (compact ? 145 : 190), compact ? 18 : 19, C.text, lw - 40, compact ? 24 : 28, 4);
    const items = [];
    if (v.has('outside')) items.push([valueRu(deg(v.outside)), 'outside']);
    if (v.has('speed')) items.push([Math.round(U.speed(v.speed)) + ' ' + U.speedU, 'speed']);
    if (v.has('night')) items.push([v.night ? 'night' : 'day', 'light']);
    items.forEach((it, i) => {
        const ix = L + 20 + i * (lw - 40) / 3;
        cv.text(it[0], ix, T + H - 44, 30, C.text, { font: 'num', literal: true });
        cv.text(it[1], ix, T + H - 18, 15, C.dim, lit);
    });
    // Ice
    UI.card(cv, ox, T, ow, oh, 'Ice', { info: INFO.ice });
    const pillY = compact ? 42 : 56, meterY = compact ? 83 : 104;
    // On the shorter display keep the number to the left of the help icon.
    const valueX = ox + ow - (compact ? 64 : 24), valueY = compact ? 70 : 84;
    UI.pill(cv, ox + 20, T + pillY, e.ic.word, e.ic.color);
    cv.text(v.has('outside') ? valueRu(deg(v.outside)) : '--', valueX, T + valueY, 32, C.text, { font: 'num', align: 'right', literal: true });
    tempScale(cv, ox + 20, T + meterY, ow - 44, v.has('outside') ? v.outside : null, e.at, false);
    const footY = oh - (compact ? 9 : 13);
    cv.text(trendText(e.tr), ox + 20, T + footY, 15, C.dim, lit);
    // Side wind
    const wy = T + oh + 14, ww = WIND[e.wd.state];
    UI.card(cv, ox, wy, ow, oh, 'Side wind (estimate)', { info: INFO.wind });
    UI.pill(cv, ox + 20, wy + pillY, ww[0], ww[1]);
    cv.text(windText(e.wd), valueX, wy + valueY, 24, C.text, { align: 'right', literal: true });
    windMeter(cv, ox + 20, wy + meterY, ow - 44, e.wd, false);
    cv.text(e.wd.state === 'unknown' ? 'needs straight driving above ' + fast() : 'straight stretches above ' + fast() + ', the last 2 minutes', ox + 20, wy + footY, 15, C.dim, lit);
}

/* ---------- Ice risk ---------- */

function pageIce(cv, v, st, e) {
    const lw = UI.pw(560), H = UI.hh(), ox = L + lw + 14, ow = R - ox, has = v.has('outside');
    UI.card(cv, L, T, lw, H, 'Outside temperature', { info: INFO.outside });
    const col = UI.STATUS[e.ic.color];
    const vw = cv.text(has ? valueRu(U.temp(UI.glide('rc|big', v.outside, {})).toFixed(1)) : '--', L + 20, T + 112, 64, C.text, { font: 'num', literal: true });
    cv.text(U.tempU, L + 30 + vw, T + 106, 22, C.dim, lit);
    cv.text(e.ic.word, L + lw - 24, T + 82, 20, col, { font: 'bold', align: 'right', literal: true });
    cv.text(trendText(e.tr), L + lw - 24, T + 110, 15, C.dim, { align: 'right', literal: true });
    tempScale(cv, L + 28, T + 176, lw - 56, has ? v.outside : null, e.at, true);
    let y = T + 250;
    ['Bridges and overpasses freeze first.', 'Shade and forest roads stay icy longer.', 'On clear, still nights the road can be colder than the air.'].forEach((s) => {
        cv.circle(L + 28, y - 6, 4, C.amber);
        lines(cv, s, L + 42, y, 16, C.text, lw - 70, 22, 2);
        y += 40;
    });
    // the chart, with the ice band and the freezing band over it
    const cs = (v.temps || []).map((x) => x.c);
    const lo = Math.min(-2, Math.floor((cs.length ? Math.min.apply(null, cs) : 0) - 2)), hi = Math.max(e.at + 4, Math.ceil((cs.length ? Math.max.apply(null, cs) : 0) + 2));
    const ylo = U.temp(lo), yhi = axisTop(ylo, U.temp(hi));
    const rs = M.runs(v.temps || [], st.now, M.TEMP_MS, (x) => U.temp(x.c));
    UI.chart(cv, ox, T, ow, H, series(rs), { label: 'The last 30 minutes', info: INFO.iceChart, min: ylo, max: yhi, yUnit: U.tempU, xLabels: X_LABELS, slots: M.KEEP / M.TEMP_MS, fill: false });
    const g = chartGeo(cv, ox, T, ow, H, ylo, yhi, U.tempU), yi = g.Y(U.temp(e.at)), y0 = g.Y(U.temp(0));
    dots(cv, g, rs);
    cv.fillRect(g.x0, yi, g.x1 - g.x0, y0 - yi, UI.withAlpha(C.amber, 0.13));
    cv.fillRect(g.x0, y0, g.x1 - g.x0, g.Y(g.r.lo) - y0, UI.withAlpha(C.red, 0.17));
    cv.text('ice line ' + deg(e.at, 0), g.x1 - 8, yi - 6, 13, C.amber, { align: 'right', literal: true });
    if (e.at >= 2) cv.text('freezing', g.x1 - 8, y0 - 6, 13, C.red, { align: 'right', literal: true });
    if (!rs.length) cv.text('Collecting: one reading every 30 s', ox + ow / 2, T + H / 2, 18, C.dim, ctr);
}

/* ---------- Side wind ---------- */

function pageWind(cv, v, st, e) {
    const lw = UI.pw(560), H = UI.hh(), ox = L + lw + 14, ow = R - ox, ww = WIND[e.wd.state], s = e.stats, steer = s.by === 'steer';
    UI.card(cv, L, T, lw, H, 'Side wind now (estimate)', { info: INFO.wind });
    UI.fitText(cv, ww[0], L + 20, T + 112, 56, UI.STATUS[ww[1]], { font: 'bold', literal: true }, lw - 40);
    cv.text(steer ? 'steering corrections ' + windText(e.wd) : windText(e.wd), L + 20, T + 146, 17, C.text, lit);
    windMeter(cv, L + 28, T + 178, lw - 56, e.wd, true);
    [['straight, ' + fast() + ' and more', s.fastMin, ' min', s.fastMin < 10 ? 1 : 0], ['gusty', s.gustyMin, ' min', 1], ['strongest', s.worst, steer ? ' deg' : ' g', steer ? 1 : 3]].forEach((q, i) => {
        const ix = L + 20 + (i ? 60 : 0) + i * Math.floor((lw - 100) / 3);
        cv.text(isNum(q[1]) ? q[1].toFixed(q[3]) + q[2] : '--', ix, T + 258, 26, C.text, { font: 'num', literal: true });
        cv.text(q[0], ix, T + 280, 14, C.dim, lit);
    });
    lines(cv, e.wd.why, L + 20, T + 318, 16, C.text, lw - 40, 23, 3);
    // the chart: straight stretches only, each run its own line so curves and town stay gaps
    const l = M.limits(s.by), unit = steer ? 'deg' : 'g', rs = M.runs(v.points || [], st.now, M.WIN, (p) => (p.straight ? M.valOf(p, s.by) : null));
    const top = axisTop(0, steer ? Math.max(5, Math.ceil((s.worst || 0) + 1)) : Math.max(0.08, (s.worst || 0) * 1.2));
    UI.chart(cv, ox, T, ow, H, series(rs), { label: (steer ? 'Steering corrections' : 'Sideways movement') + ', the last 30 minutes', info: INFO.windChart,
        min: 0, max: top, yUnit: unit, xLabels: X_LABELS, slots: M.KEEP / M.WIN, fill: false });
    const g = chartGeo(cv, ox, T, ow, H, 0, top, unit);
    dots(cv, g, rs);
    [[l.b, C.blue, 'breezy'], [l.g, C.amber, 'gusty']].forEach((q) => {
        cv.line(g.x0, g.Y(q[0]), g.x1, g.Y(q[0]), 1.5, UI.withAlpha(q[1], 0.8));
        cv.text(q[2], g.x1 - 8, g.Y(q[0]) - 6, 13, q[1], { align: 'right', literal: true });
    });
    if (!rs.length) cv.text('Only straight stretches above ' + fast() + ' count: none yet', ox + ow / 2, T + H / 2, 18, C.dim, ctr);
}

/* ---------- How to use and Settings ---------- */

const TOPICS = [
    { title: 'What it shows', draw: verdictArt,
        text: 'Road Conditions reads two things the car already sends and says what they suggest: the outside temperature (ice risk) and your steering on straight roads (side wind, an estimate).\n\n' +
            'Now gives the one word that matters most. Ice risk and Side wind show the last 30 minutes. It never says the road is safe: only what these readings show.' },
    { title: 'Ice risk', draw: iceArt,
        text: 'At the ice line and below (Settings, 3 °C unless you change it) the app says ICE RISK. Water on bridges, overpasses and in shade can freeze while the air is still above zero. At 0 °C and below the word turns red.\n\n' +
            'The car measures the air, not the road. Black ice can form without any warning here.' },
    { title: 'Getting colder', draw: chartArt,
        text: 'The app keeps the last 30 minutes of the outside temperature. When it is within 3 °C above the ice line and has fallen 1 °C or more, it says GETTING COLD, before the ice line is reached. It needs 10 minutes of readings for that.' },
    { title: 'Side wind, an estimate', draw: windArt,
        text: 'The car has no wind sensor. On straight roads above 80 km/h, side gusts make you correct the wheel a little, again and again. The app measures that from the steering angle; without a steering signal it uses how much the car moves sideways.\n\n' +
            'Curves, town and slower driving are left out. A rutted road can also show as corrections.' },
    { title: 'Wet road', draw: wetArt,
        text: 'Road Conditions has no rain, wiper or humidity signal, so it cannot tell when the road is wet and does not guess. In rain: leave more distance and brake earlier.' },
    { title: 'Read only', draw: windChartArt,
        text: 'Road Conditions only reads what the car sends anyway: the outside temperature, the speed, the steering angle, the sideways acceleration and day or night. It asks no control unit anything and changes nothing in the car.\n\n' +
            'It starts with the car and keeps the last 30 minutes in memory, so the charts are there when you open it. They are not saved: after a restart they begin again.' },
    // the shared topic without its Demo car line: the demo here is the same for every engine
    Object.assign({}, UI.DEMO_TOPIC, { text: UI.DEMO_TOPIC.text.replace(/ Demo car, in Settings[^.]*\./, '') }),
];
const HELP_TOPICS = TOPICS.concat([UI.REPORT_TOPIC, UI.DATA_TOPIC]);

const APP_ROWS = [
    { key: 'iceAt', label: 'Ice risk at and below', hint: 'The ice line: ICE RISK from this outside temperature down', type: 'choice', default: Ice.LINE,
        options: [[0, '0 °C'], [1, '1 °C'], [2, '2 °C'], [3, '3 °C'], [4, '4 °C'], [5, '5 °C'], [6, '6 °C']] },
    // the one Units choice of every Garage app (lib/units.js, T52)
    UNITS.ROW,
];

/* ---------- the frame ---------- */

/** Three tabs: the bar hugs them (I18), no arrows or dots. */
function tabsWidth(cv) { return TABS.reduce((s, x) => s + Math.ceil(cv.textWidth(x, 20, { font: 'bold' })) + 64, 0) - 8 + 20; }
const PAGES = [pageNow, pageIce, pageWind];
function draw(cv, v, st, t, act) {
    U = UNITS.of((st.settings || {}).units);
    ICE_AT = lineOf(st.settings);
    if (st.page === 'help') {
        UI.howToUse(cv, HELP_TOPICS, st.topic || 0, t, { title: TITLE, onSelect: act.topic, onBack: act.back, onSettings: act.settings });
    } else if (st.page === 'settings' && st.report && st.report.active()) {
        UI.reportPage(cv, st.report, t, { title: TITLE, onHelp: () => { st.report.close(); act.help(); } });
    } else if (st.page === 'settings') {
        UI.settingsPage(cv, APP_ROWS, st.settings, act.set, { title: TITLE, appLabel: 'Road Conditions RU', onBack: act.back, onHelp: act.help,
            onReport: st.report ? () => st.report.open() : null, onLog: st.report ? () => st.report.openLog() : null });
    } else {
        UI.background(cv);
        UI.tabs(cv, TABS, st.tab || 0, { w: tabsWidth(cv), onSelect: act.tab });
        UI.title(cv, TITLE, null, null, { clock: false });
        // the small clock under the name, on the app's own time; in the Standard layout the car's own clock shows instead
        if (UI.clock && !(UI.standard && UI.standard(cv))) UI.clock(cv, UI.MARGIN, UI.CLOCK_CY, st.now);
        UI.header(cv, { status: st.status, statusColor: st.statusColor, demo: !!st.demo, onDemo: act.demoOff, onHelp: act.help, onSettings: act.settings });
        PAGES[st.tab || 0](cv, v, st, evaluate(v, st.now, st.settings));
    }
    UI.overlay(cv, t);
}

/** Every setting's default: the Display block and the app's own rows. */
const DEFAULTS = {};
UI.DISPLAY_SETTINGS.concat(APP_ROWS).forEach((r) => { DEFAULTS[r.key] = r.default; });

module.exports = { draw, evaluate, TABS, TOPICS, APP_ROWS, INFO, DEFAULTS, TITLE };
