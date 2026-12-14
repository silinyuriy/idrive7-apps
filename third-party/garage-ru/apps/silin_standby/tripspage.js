// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/** The Trips page: the drives, the months and since the last refuelling (trips.js). make(tools) -> { page, art }. */
const UI = (function () { try { return require('./garage_ui'); } catch (e) { return require('../../lib/ui'); } })();
const M = require('./model');
const C = UI.C, lit = { literal: true }, bold = { font: 'bold', literal: true };
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const f1 = (v) => v.toFixed(1);
let first = 0;       // the first row shown, 0 the newest

/** Bars with their value on top and a name under each; vals as shown. */
function bars(cv, x, y, w, h, vals, names) {
    const top = Math.max.apply(null, vals.concat([1])), slot = w / vals.length, bw = Math.min(54, slot * 0.6), ph = h - 50;
    vals.forEach((v, i) => {
        const cx = x + slot * (i + 0.5), bh = v > 0 ? Math.max(4, v / top * ph) : 0, now = i === vals.length - 1;
        cv.fillRect(cx - bw / 2, y + 24 + ph, bw, 1, C.hair);
        if (bh) cv.roundRect(cx - bw / 2, y + 24 + ph - bh, bw, bh, Math.min(6, bh / 2), now ? C.accent : UI.withAlpha(C.accent, 0.45));
        cv.text(v > 0 ? String(Math.round(v)) : '0', cx, y + 16 + ph - bh, 15, now ? C.text : C.dim, { align: 'center', font: 'bold', literal: true });
        cv.text(names[i], cx, y + h - 4, 15, now ? C.text : C.dim, { align: 'center', literal: true });
    });
}

/**
 * o: { x0, x1, y, h, info: { list, month, fuel }, U (units), hm (minutes in words), carTime, time (ms -> "18:50") }
 */
function draw(cv, v, st, o) {
    const b = v.book, gap = 14, lw = Math.round((o.x1 - o.x0) * 0.54), rx = o.x0 + lw + gap, rw = o.x1 - rx, now = st.now;
    const dist = (km, d) => o.U.dist(km).toFixed(d) + ' ' + o.U.distU;
    const cur = v.drives && v.drives.cur && v.drives.cur.km >= 0.05 ? v.drives.cur : null, liveKm = cur ? cur.km : 0;
    const off = st.settings.trips === false;
    UI.card(cv, o.x0, o.y, lw, o.h, 'Trips', { info: o.info.list });
    const rows = (cur && !off ? [{ s: cur.start, e: Math.max(cur.end, cur.start), km: cur.km, l: null, live: true }] : []).concat(b ? b.list.slice().reverse() : []);
    if (!rows.length) {
        const cx = o.x0 + lw / 2, cy = o.y + o.h / 2;
        cv.text(off ? 'The trip book is off' : 'No trips yet', cx, cy - 10, 28, C.dim, { font: 'bold', align: 'center', literal: true });
        cv.text(off ? 'Settings: Trip book' : 'Every drive is written down by itself.', cx, cy + 24, 16, C.dim, { align: 'center', literal: true });
    } else {
        // the trips scroll with a finger, as the side menu (owner 2026-12-09 05:03)
        const pitch = 46, top = o.y + 50, sc = UI.scroller(cv, 'sbtrips', o.x0 + 14, top, lw - 22, o.h - 62, rows.length * pitch + 12), y0 = top + 28 - sc.off;
        sc.begin();
        const X = [o.x0 + 22, o.x0 + lw * 0.28, o.x0 + lw * 0.6, o.x0 + lw * 0.8, o.x0 + lw - 22];
        const today = o.carTime(now), same = (a, q) => a.getFullYear() === q.getFullYear() && a.getMonth() === q.getMonth() && a.getDate() === q.getDate();
        rows.forEach((r, i) => {
            const y = y0 + i * pitch, d = o.carTime(r.s), col = r.live ? C.accent : C.text;
            if (!sc.shows(y - 28, pitch - 6)) return;
            if (i) cv.fillRect(o.x0 + 22, y - 30, lw - 44, 1, C.hair);
            cv.text(same(d, today) ? 'Today' : DAY[d.getDay()] + ' ' + d.getDate() + ' ' + MON[d.getMonth()], X[0], y, 18, r.live ? C.accent : C.dim, lit);
            cv.text(o.time(r.s) + (r.live ? ', driving' : ' to ' + o.time(r.e)), X[1], y, 18, col, lit);
            cv.text(dist(r.km, r.km < 100 ? 1 : 0), X[2] + 20, y, 20, col, { font: 'bold', align: 'right', literal: true });
            cv.text(o.hm((r.e - r.s) / 60000), X[3] + 10, y, 18, col, { align: 'right', literal: true });
            // whole litres only, and only from 2 on: one litre up or down is the slope the car stands on
            cv.text(r.l !== null && r.l >= 2 ? 'about ' + Math.round(r.l) + ' l' : '', X[4], y, 18, C.dim, { align: 'right', literal: true });
        });
        sc.end();
    }
    // the months; a car without a tank has no second card and gives them the whole height
    const tank = !!(b && b.tank), mh = tank ? Math.round((o.h - gap) * 0.58) : o.h;
    UI.card(cv, rx, o.y, rw, mh, 'By month, ' + o.U.distU, { info: o.info.month });
    const ms = b ? b.months(now, 6) : [], m = ms[ms.length - 1];
    if (m) {
        bars(cv, rx + 14, o.y + 48, rw - 28, mh - 92, ms.map((q, i) => o.U.dist(q.km + (i === ms.length - 1 ? liveKm : 0))), ms.map((q) => MON[q.key % 100 - 1]));
        UI.fitText(cv, 'This month: ' + m.n + (m.n === 1 ? ' drive, ' : ' drives, ') + o.hm(m.min) + (m.per100 !== null ? ', about ' + f1(m.per100) + ' l/100 km' : ''), rx + 20, o.y + mh - 16, 16, C.dim, lit, rw - 40);
    }
    if (!tank) return;
    const fy = o.y + mh + gap, fh = o.h - mh - gap, s = b.since(liveKm);
    UI.card(cv, rx, fy, rw, fh, 'Since refuelling', { info: o.info.fuel });
    if (!s) {
        cv.text('Counts from the next time you refuel', rx + rw / 2, fy + fh / 2 + 20, 18, C.dim, { align: 'center', literal: true });
        return;
    }
    const t = dist(s.km, 0).split(' '), big = fy + Math.min(112, fh - 60);
    cv.text(t[0], rx + 20, big, 46, C.text, bold);
    cv.text(t[1], rx + 28 + cv.textWidth(t[0], 46, { font: 'bold' }), big, 20, C.dim, lit);
    cv.text(s.per100 !== null ? 'about ' + f1(s.per100) + ' l/100 km' : 'l/100 km from 5 litres on', rx + rw - 20, big, s.per100 !== null ? 22 : 16, s.per100 !== null ? C.text : C.dim, { font: s.per100 !== null ? 'bold' : undefined, align: 'right', literal: true });
    const d = o.carTime(s.t);
    UI.fitText(cv, 'since ' + DAY[d.getDay()] + ' ' + d.getDate() + ' ' + MON[d.getMonth()] + ', ' + Math.round(s.l) + ' l used, ' + s.filled + ' l filled', rx + 20, fy + fh - 18, 16, C.dim, lit, rw - 40);
}

/** The popup's drawing: drives written into a list one by one, their km growing the month's bar. */
function art(cv, x, y, w, h, t) {
    const km = [14, 6, 22, 31], n = Math.min(4, Math.floor((t % 6) / 1.2) + 1), bx = x + w - 130, base = y + h - 60;
    let sum = 0;
    km.slice(0, n).forEach((k, i) => {
        sum += k;
        cv.circle(x + 60, y + 60 + i * 44, 6, C.accent);
        cv.text(k + ' km', x + 84, y + 67 + i * 44, 22, C.text, bold);
    });
    const bh = (h - 130) * sum / 73;
    cv.roundRect(bx, base - bh, 64, bh, 8, C.accent);
    cv.text(String(sum), bx + 32, base - bh - 12, 22, C.text, { font: 'bold', align: 'center', literal: true });
    cv.text('this month', bx + 32, base + 26, 15, C.dim, { align: 'center', literal: true });
}

module.exports = { draw, art, reset: () => { first = 0; } };
