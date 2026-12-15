// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * Health's pages, drawn with the Paget96 Garage UI (lib/ui.js, shipped as garage_ui.js). draw() takes the data (S),
 * where the user is (V) and the actions (A, called by the touch and knob targets), and records one frame.
 *
 *   S  model state, built by main.js (live) or demo.js: units, log, battery, cbs, pressures, ...
 *   V  { page, mode: 'main' | 'help' | 'settings', mem, unit, first, detail, histSel, dialog, helpSel, values }
 *   A  { tab, mem, unit, scroll, detail, back, save, askClear, askReset, askDone, togglePart, addPart, help, settings,
 *        setting, helpTopic }
 *
 * Data colours are fixed (green ok, amber warm, red bad, blue info, orange data); only the chrome follows the ambient
 * light (UI.C.accent). Every card has an (i): its info popup (UI.overlay) shows an animation and plain words.
 */
function need(local, repo) {
    try { return require(local); } catch (e) { if (e.code !== 'MODULE_NOT_FOUND') throw e; return require(repo); }
}
const UI = need('./garage_ui', '../../lib/ui');
const M = require('./model');
const T = require('./texts');
const MF = require('./misfires');
const CHGV = require('./charging');
const NetIp = require('./netip');
const E = need('./garage_engine', '../../lib/engine');
const UNITS = need('./garage_units', '../../lib/units');
const { artFor, setEngine } = require('./art');
const QR = need('./kit/qr', '../../kit/runtime/qr');
const C = UI.C, TOP = UI.CONTENT_TOP, X0 = UI.MARGIN, X1 = UI.W - UI.MARGIN;

const TABS = ['Overview', 'Faults', 'Battery', 'Service', 'Tyres', 'Fluids', 'History', 'Share', 'Engine', 'Drive check', 'Events', 'Charging'];
const COLK = { ok: 'green', warm: 'amber', bad: 'red', info: 'blue', dim: 'dim', accent: 'orange' };
// a status by name in the theme's colour now (light has deeper shades)
const col = (c) => (COLK[c] ? C[COLK[c]] : c || C.text);
// the shared control face of the OS X pass (lib/ui.js: buttons, pickers, inset fields)
const ctlFace = UI.ctlFace;

/* ---------- info popups: texts.INFO plus the animation ---------- */
const infos = {};
function info(key) {
    if (!infos[key]) {
        const i = T.INFO[key] || { label: key, title: key, text: '' };
        infos[key] = Object.assign({}, i, { draw: artFor(key, i) });
    }
    return infos[key];
}

/* ---------- small parts ---------- */

/** A thin divider inside a card. */
const rule = (cv, x, y, w) => cv.fillRect(x, y, w, 1, C.hair);
/** Text that never runs past maxW: shortened with "..." (cached per string by the UI's wrap). */
function fit(cv, s, size, maxW, font) {
    // never cut (owner 2026-12-01 22:12): the whole text, every time; fitText() makes it fit
    return String(s);
}
/** A filled pill with dark text, or a tinted one (UI.pill), right aligned at `right`. */
function pillRight(cv, right, y, text, color, filled) {
    const w = Math.ceil(cv.textWidth(text, 15, { font: 'bold' })) + 28;
    UI.pill(cv, right - w, y, text, color, filled);
    return w;
}
/** A pick mark as OS X draws it (UI rework 2026-12-11): a ring, filled pale with a tick when on (the same as UI.pick). */
function checkBox(cv, x, y, on) {
    const cx = x + 13, cy = y + 13;
    if (on) { cv.circle(cx, cy, 13, UI.pale()); cv.stroke([[cx - 6, cy], [cx - 1.5, cy + 4.5], [cx + 6, cy - 4.5]], 2.4, UI.look.theme === 'light' ? '#ffffff' : '#06203c'); }
    else cv.arc(cx, cy, 11.5, 13, 0, 360, UI.withAlpha(C.text, 0.6));
}
/** A round-ended chevron, for "more" and the list arrows. */
function chev(cv, x, y, s, dir, c) {
    if (dir === 'up' || dir === 'down') {
        const k = dir === 'up' ? -1 : 1;
        cv.stroke([[x - s * 0.5, y - k * s * 0.3], [x, y + k * s * 0.3], [x + s * 0.5, y - k * s * 0.3]], 3, c);
    } else {
        const k = dir === 'left' ? -1 : 1;
        cv.stroke([[x - k * s * 0.3, y - s * 0.5], [x + k * s * 0.3, y], [x - k * s * 0.3, y + s * 0.5]], 3, c);
    }
}

/* ---------- the page frame ---------- */

function frame(cv, S, V, A) {
    UI.background(cv);
    const pages = M.pagesFor(S.caps, S);
    UI.tabs(cv, pages.map((i) => TABS[i]), pages.indexOf(V.page), { onSelect: (i) => A.tab(pages[i]) });
    UI.title(cv, 'HEALTH');
    const st = S.reading ? ['SCAN', 'info'] : S.live || S.demo ? ['LIVE', 'ok'] : ['WAIT', 'dim'];
    UI.header(cv, { status: st[0], statusColor: st[1], demo: !!S.demo, onDemo: A.demoOff, onHelp: A.help, onSettings: A.settings });
}

/* ---------- Overview ---------- */

/** A check card: label and (i), a dot, a big value with a word after it, an optional bar, a coloured line at the bottom. */
/** The picture of each Overview tile (the car's line icons). */
const CARD_ICON = { faults: 'alert', volts: 'battery', oilLevel: 'temp', cbs: 'wrench', tpms: 'tyre', cc: 'car', vanos: 'engine' };
/**
 * One Overview check as the car's cockpit tile (OS X, the owner's M Cockpit photos 2026-12-01 20:50): its name small
 * at the top, a picture in light lines with a soft glow in the middle, the value large under it, a thin bar where
 * the value is a level, the verdict in its colour at the bottom.
 */
function checkCard(cv, x, y, w, h, c) {
    const en = UI.enter(x, y);
    y += en.dy;
    if (en.a < 1) cv.alpha(en.a);
    checkFace(cv, x, y, w, h, c);
    if (en.a < 1) cv.alpha(1);
}
/** One Overview check open on the page (no tile), laid out as Exhaust's values. */
function checkOpen(cv, x, y, w, h, c) {
    // the block stands in the middle of its cell: name, value, bar and verdict together
    const vs0 = Math.round(Math.max(36, Math.min(52, h * 0.3))), block = 34 + vs0 + (c.frac != null ? 46 : 30);
    y += Math.max(0, Math.round((h - block) / 2) - 6);
    const en = UI.enter(x, y);
    y += en.dy;
    if (en.a < 1) cv.alpha(en.a);
    const color = col(c.color), ic = UI.mix(color, '#ffffff', UI.look.theme === 'light' ? 0 : 0.25);
    // the name with its icon, the DEMO mark and the (i) on the right, as every value block
    for (let k = 3; k >= 1; k--) cv.circle(x + 13, y + 14, 6 + k * 5, UI.withAlpha(color, 0.06));
    UI.drawIcon(cv, CARD_ICON[c.cap] || 'check', x + 13, y + 14, 24, ic, ic);
    UI.fitText(cv, c.label, x + 38, y + 21, 18, C.dim, { font: 'label', literal: true }, w - 38 - 64);
    UI.demoTag(cv, x, y - 11, w + 6, info(c.info));
    if (info(c.info)) UI.infoIcon(cv, x + w - 14, y + 15);
    UI.infoTarget(cv, x + w - 64, y - 8, 64, 48, info(c.info), UI.disc(x + w - 14, y + 15, 13.6));
    // the value large, its unit small beside it
    const vs = vs0, vy = y + 34 + vs;
    const vw = cv.text(c.value, x - 2, vy, vs, c.value === '--' ? C.dim : C.strong, { font: 'light', literal: true });
    if (c.unit) cv.text(c.unit, x + vw + 8, vy, 18, C.dim, { font: 'label', literal: true });
    let sy = vy + 30;
    if (c.frac != null) { UI.bar(cv, x, vy + 16, Math.min(w, 220), 6, c.frac, c.barColor || c.color, 'ov|' + c.info); sy = vy + 46; }
    if (c.sub) UI.fitText(cv, c.sub, x, Math.min(sy, y + h - 2), 17, color, { font: 'label', literal: true }, w);
    if (en.a < 1) cv.alpha(1);
}
function checkFace(cv, x, y, w, h, c) {
    UI.tileFace(cv, x, y, w, h);
    UI.card(cv, x, y, w, h, c.label, { info: info(c.info) });
    // laid out from the bottom up, so the verdict, the bar and the value never run into each other on a short card
    const subY = y + h - 14, barY = subY - 27, vs = Math.round(Math.min(34, h * 0.17)), vy = c.frac != null ? barY - 9 : subY - 30;
    const cx = x + w / 2, s = Math.min(56, h * 0.24, vy - vs - y - 44), iy = (y + 44 + vy - vs) / 2;
    for (let k = 4; k >= 1; k--) cv.circle(cx, iy, s * (0.3 + k * 0.12), UI.withAlpha(col(c.color), 0.05));
    const ic = UI.mix(col(c.color), '#ffffff', 0.25);
    UI.drawIcon(cv, CARD_ICON[c.cap] || 'check', cx, iy, s * 0.62, ic, ic);      // the verdict's colour, all of it
    const vw = cv.textWidth(c.value, vs, { font: 'bold', literal: true }), uw = c.unit ? cv.textWidth(c.unit, 15, { literal: true }) + 6 : 0;
    cv.text(c.value, cx - (vw + uw) / 2, vy, vs, c.value === '--' ? C.dim : C.strong, { font: 'bold', literal: true });
    if (c.unit) cv.text(c.unit, cx - (vw + uw) / 2 + vw + 6, vy, 15, C.soft, { literal: true });
    if (c.frac != null) UI.bar(cv, x + w * 0.2, barY, w * 0.6, 6, c.frac, c.barColor || c.color, 'ov|' + c.info);
    if (c.sub) UI.fitText(cv, c.sub, cx, subY, 15, col(c.color), { align: 'center', literal: true }, w - 30);
}

function overview(cv, S, V, A, t) {
    const sc = S.score;
    const ringInfo = info('score');
    // the ring left, three columns of cards filling the rest (their width from the page's, W logical px)
    // the verdict as one large faint word behind the ring, as Exhaust's flap mode (owner 2026-12-11 02:57)
    if (sc.value != null && sc.word) UI.watermark(cv, sc.word, X0 + 172, TOP + 226, 104, { align: 'center' });
    UI.ring(cv, X0 + 172, TOP + 176, 130, { value: sc.value, min: 0, max: 100, text: sc.value == null ? '--' : null, unit: 'of 100',
        color: sc.color, scale: [0, 25, 50, 75, 100], info: ringInfo });
    cv.text(sc.word, X0 + 172, TOP + 348, 22, col(sc.color), { font: 'bold', align: 'center', spacing: 1, literal: true });
    cv.text(S.checkedText || '', X0 + 172, TOP + 376, 15, C.dim, { align: 'center', literal: true });
    // the six checks open on the page, as Exhaust's values (owner 2026-12-11: the cards did not belong here): thin
    // lines between them, each its icon in the verdict's colour with a soft glow, the value large, a level bar, the verdict
    const x = X0 + 360, cw = Math.floor((X1 - x) / 3), ch = Math.floor(UI.hh() / 2);
    UI.hline(cv, x, TOP + ch, X1 - x);
    [1, 2].forEach((k) => cv.fillRect(Math.round(x + k * cw), TOP + 12, 1, UI.hh() - 24, C.hair));
    S.cards.forEach((c, i) => {
        const cx = x + (i % 3) * cw, cy = TOP + Math.floor(i / 3) * ch, to = CARD_PAGE[c.cap];
        // a tap on a check opens its page, so nobody looks for it in the menu (owner, 2026-12-01 19:01)
        checkOpen(cv, cx + (i % 3 ? 26 : 0), cy + (i >= 3 ? 18 : 0), cw - (i % 3 ? 26 : 0) - 18, ch - 18, c);
        // after the card, so its (i) is found first and still opens the info
        if (to != null && A.tab && cv.target) cv.target(cx, cy, cw, ch, () => A.tab(to), 'ovgo|' + c.cap, 18);
    });
}
/** Which page each Overview card opens (TABS index). */
const CARD_PAGE = { faults: 1, volts: 2, cbs: 3, tpms: 4, oilLevel: 5, cc: 5 };

/** The six Overview cards from the state. */
function overviewCards(S) {
    const sc = {}; (S.score.checks || []).forEach((c) => { sc[c.key] = c; });
    const fl = M.listOf(S.units, 'fault').concat(M.listOf(S.units, 'perm'));
    const act = fl.filter((d) => d.status & 1).length;
    const b = S.battery || {}, bv = M.batteryVerdict(b.rest, S.values && S.values.batteryWarn);
    const svc = (S.service || [])[0];
    const ty = S.tyres || {};
    const oil = S.fluids || {};
    if (!S.caps) S.caps = M.ALL_CAPS;
    const pr = S.pressures || {};
    const low = ty.leak || ty.low;
    const cp = S.caps, has = (k) => M.has(cp, k);
    return [
        { cap: 'faults', label: 'Faults', info: 'faults', color: sc.faults ? sc.faults.color : 'dim', value: S.units ? String(fl.length) : '--',
            unit: act ? 'всего' : 'в памяти', sub: S.ready && S.ready.mil ? 'the engine light is on' : !S.units ? 'not read yet' : act ? act + ' failing now' : fl.length ? 'none active, nothing urgent' : 'all clear' },
        { cap: 'volts', label: '12 V battery', info: 'battery12', color: bv.color, value: b.rest != null ? b.rest.toFixed(1) : '--', unit: 'V resting',
            frac: b.rest != null ? M.restCharge(b.rest) / 100 : null, sub: b.rest != null ? 'about ' + M.restCharge(b.rest) + ' % charged' : bv.word.toLowerCase() },
        { cap: 'oilLevel', label: 'Уровень масла', info: 'oil', color: oil.oilCl == null ? 'dim' : oil.oilCl < 20 ? 'bad' : 'ok', value: oil.oilCl == null ? '--' : oil.oilCl < 20 ? 'LOW' : 'OK',
            unit: '', frac: oil.oilCl == null ? null : Math.min(1, oil.oilCl / 100),
            sub: has('oilTemp') && oil.oilTemp != null ? Math.round(UNITS.of((S.values || {}).units).temp(oil.oilTemp)) + ' ' + UNITS.of((S.values || {}).units).tempU + ', ' + (oil.oilTemp >= 80 ? 'warm' : 'warming up') : 'level from the engine unit' },
        { cap: 'cbs', label: 'Service', info: 'service', color: svc ? svc.color : 'dim', value: svc ? (svc.kmLeft != null ? M.fmtThousands(UNITS.of((S.values || {}).units).dist(svc.kmLeft)) : String(svc.monthsLeft)) : '--',
            unit: svc ? (svc.kmLeft != null ? UNITS.of((S.values || {}).units).distU : 'months') : '', frac: svc ? svc.frac : null, sub: svc ? svc.name.toLowerCase() + ' is next' : 'no service list yet' },
        { cap: 'tpms', label: 'Tyres', info: 'tyres', color: ty.color || 'dim', value: low || (ty.color === 'ok' ? 'OK' : '--'),
            unit: low ? (pr[low] != null && ty.lowBy ? ty.lowByText + ' low' : 'losing air') : '',
            sub: low ? 'others fine' : ty.color === 'ok' ? 'all four hold' : 'no pressures yet' },
        { cap: 'cc', label: 'Check Control', info: 'cc', color: S.cc == null ? 'dim' : S.cc ? 'warm' : 'ok', value: S.cc == null ? '--' : String(S.cc), unit: '',
            sub: S.cc == null ? 'not heard yet' : S.cc ? 'see the cluster' : 'dashboard is clear' },
    ].filter((c) => has(c.cap));
}

/* ---------- Faults ---------- */

const MEMS = [['fault', 'Fault memory'], ['info', 'Info memory'], ['perm', 'Permanent'], ['history', 'History'], ['ready', 'Readiness']];
/** The memories this car answers (history goes with the fault memory; Readiness only when the engine unit answers 01 01). */
const memsFor = (S) => MEMS.filter((m) => M.has(S.caps, m[0] === 'perm' ? 'perm' : m[0] === 'info' ? 'info' : m[0] === 'ready' ? 'readiness' : 'faults'));

function memTabs(cv, x, y, S, V, A) {
    const opts = memsFor(S).map((m) => [m[0], m[1] + (m[0] === 'history' || m[0] === 'ready' ? '' : ' (' + M.listOf(S.units, m[0]).length + ')')]);
    // segmented() is right aligned: its width is the labels' (bold 16) plus 40 each, plus 8
    const w = opts.reduce((a, o) => a + Math.ceil(cv.textWidth(o[1], 16, { font: 'bold' })) + 40, 8);
    return UI.segmented(cv, x + w, y, opts, V.mem, A.mem, 'memtabs');
}

function faults(cv, S, V, A, t) {
    if (V.mem === 'history') return faultHistory(cv, S, V, A, t);
    // by unit
    const lw = UI.pw(420);
    UI.card(cv, X0, TOP, lw, UI.hh(), 'By unit', { info: info('byUnit') });
    const rows = M.byUnit(S.units).slice(0, 6);
    rows.forEach((r, i) => {
        const yy = TOP + 50 + i * 52, sel = V.unit === r.addr;
        if (sel) UI.listBand(cv, X0 + 16, yy - 4, lw - 24, 48);
        UI.fitText(cv, r.name, X0 + 20, yy + 26, 19, C.text, { literal: true }, 230);
        cv.text(r.text, X0 + lw - 20, yy + 26, 16, col(r.color), { font: 'bold', align: 'right', literal: true });
        if (i < rows.length - 1) rule(cv, X0 + 20, yy + 46, lw - 40);
        if (cv.target) cv.target(X0 + 8, yy - 4, lw - 16, 48, () => A.unit(r.addr), 'unit|' + r.addr, 14);
    });
    if (!rows.length) cv.text(S.units ? 'No unit answered' : 'Scanning when the page opens', X0 + 20, TOP + 80, 17, C.dim, { literal: true });
    // the list
    const rx = X0 + lw + 14, rw = X1 - rx;
    UI.card(cv, rx, TOP, rw, UI.hh(), '', { info: info(V.mem === 'ready' ? 'readiness' : 'memories') });
    if (V.detail) return faultDetail(cv, S, V, A, t, rx, rw);
    memTabs(cv, rx + 20, TOP + 34, S, V, A);
    if (V.mem === 'ready') return readinessView(cv, S, V, A, t, rx, rw);
    // Save report and Clear faults at the card's bottom right (the memory tabs take the top row's whole width)
    const by = TOP + UI.hh() - 64;
    let bx = X1 - 20;
    const clearW = UI.dialogButton(cv, bx, by, V.mem === 'info' ? 'Clear info...' : 'Clear faults...', 'bad');
    if (cv.target) cv.target(bx - clearW, by, clearW, 48, A.askClear, 'clear', 8);
    bx -= clearW + 8;
    const saveW = UI.dialogButton(cv, bx, by, 'Save report', null);
    if (cv.target) cv.target(bx - saveW, by, saveW, 48, A.save, 'save', 8);
    let list = M.listOf(S.units, V.mem);
    if (V.unit != null) list = list.filter((d) => d.addr === V.unit);
    // a fault without its words: they can come from the internet (owner 2026-12-09 05:34), only on a tap
    if (!S.demo && A.describe && list.some((d) => !T.known(d.code, d.addr))) {
        bx -= saveW + 8;
        const dw = UI.dialogButton(cv, bx, by, 'Describe faults...', 'primary');
        if (cv.target) cv.target(bx - dw, by, dw, 48, A.describe, 'describe', 8);
    }
    // the list scrolls with a finger, as the side menu (owner 2026-12-09 05:03)
    const ly = TOP + 76, lh = by - 34 - ly, sc = UI.scroller(cv, 'faults|' + V.mem + '|' + V.unit, rx + 14, ly, rw - 22, lh, list.length * 138 - 14);
    sc.begin();
    list.forEach((d, i) => {
        const yy = ly + 4 + i * 138 - sc.off;
        if (sc.shows(yy, 124)) faultRow(cv, S, d, rx + 20, yy, rw - 48, 124, A);
    });
    sc.end();
    if (!list.length) cv.text(S.units ? (V.mem === 'fault' ? 'No faults stored' : V.mem === 'info' ? 'Nothing in the info memory' : 'No permanent emission faults')
        + (V.unit != null ? ' in ' + M.unitName(V.unit) : '') : 'Reading the fault memories...', rx + 20, TOP + 120, 19, C.dim, { literal: true });
    // above the buttons, never under them (it stood at a fixed height and ran into Save report)
    UI.fitText(cv, S.faultMsg || 'Fault memory: real faults. Info memory: notes the units keep, not faults. Permanent: emission faults only the car can clear.',
        rx + 20, by - 14, 14, S.faultMsgColor ? col(S.faultMsgColor) : C.dim, { literal: true }, rw - 40);
}

/** One fault in the list: code, words, unit and how often, its state as a pill, and the way into its details. */
function faultRow(cv, S, d, x, y, w, h, A) {
    const state = d.mem === 'info' ? 'info' : d.mem === 'perm' ? 'perm' : M.faultState(d.status);
    const c = state === 'active' ? 'bad' : state === 'info' ? 'info' : 'warm';
    ctlFace(cv, x, y, w, h, 'ctl');
    // its state's colour (D14) as a faint rim, in the theme's shade
    cv.strokeRoundRect(x, y, w, h, 8, 1.5, UI.withAlpha(state === 'info' ? C.blue : state === 'active' ? C.red : C.amber, 0.4));
    cv.text(d.code, x + 20, y + 30, 16, C.dim, { font: 'bold', spacing: 1, literal: true });
    UI.fitText(cv, T.faultText(d.code, M.unitName(d.addr), S.demo, d.addr), x + 20, y + 63, 22, C.text, { font: 'bold', literal: true }, w - 200);
    const seen = S.seen && S.seen[d.code];
    const how = state === 'info' ? 'kept by the unit for its makers, not a fault' : seen
        ? 'seen ' + (seen.count === 1 ? 'once' : seen.count + ' times') + ', ' + (seen.lastDays != null ? (seen.lastDays === 0 ? 'today' : seen.lastDays + ' days ago') : '') + (seen.km != null ? ', ' + M.distText(seen.km, (S.values || {}).units) : '')
        : M.statusWords(d.status).slice(0, 2).join(', ').toLowerCase();
    const fc = M.faultCost(d), pts = Math.round(fc.cost);
    cv.text(M.unitName(d.addr) + '   .   ' + how + '   .   ' + (state === 'info' ? 'no effect on the score' : pts ? '-' + pts + ' score' : 'no effect on the score'), x + 20, y + 93, 16, C.dim, { literal: true });
    pillRight(cv, x + w - 20, y + 14, { active: 'ACTIVE', stored: 'STORED', pending: 'PENDING', history: 'HISTORY', info: 'INFO', perm: 'PERMANENT' }[state], c, false);
    cv.text('details, freeze frame  >', x + w - 20, y + h - 14, 15, C.orange, { align: 'right', literal: true });
    if (cv.target) cv.target(x, y, w, h, () => A.detail(d), 'fault|' + d.addr + '|' + d.code + '|' + d.mem, 18);
}

/** A fault opened: what it means, its status bits, the freeze frame the unit kept and its events. */
function faultDetail(cv, S, V, A, t, rx, rw) {
    const d = V.detail, x = rx + 20;
    const bw = Math.ceil(cv.textWidth('Back to the list', 18, { font: 'bold' })) + 76;
    ctlFace(cv, x, TOP + 14, bw, 48, 'ctl');
    chev(cv, x + 26, TOP + 38, 16, 'left', C.accent);
    cv.text('Back to the list', x + 46, TOP + 45, 18, C.text, { font: 'bold', literal: true });
    if (cv.target) cv.target(x, TOP + 14, bw, 48, A.back, 'detailback', 8);
    cv.text(d.code + '   ' + M.unitName(d.addr), x, TOP + 92, 16, C.dim, { font: 'bold', spacing: 1, literal: true });
    UI.fitText(cv, T.faultText(d.code, M.unitName(d.addr), S.demo, d.addr), x, TOP + 124, 24, C.text, { font: 'bold', literal: true }, rw - 60);
    const fcd = M.faultCost(d), ptsd = Math.round(fcd.cost);
    UI.fitText(cv, (ptsd ? 'Takes ' + ptsd + ' off the score: ' : 'No effect on the score: ') + fcd.why, x, TOP + 150, 16, ptsd ? C.dim : C.green, { literal: true }, rw - 60);
    // status
    cv.text('STATUS', x, TOP + 178, 14, C.dim, { font: 'bold', spacing: 1, literal: true });
    M.statusWords(d.status).slice(0, 4).forEach((s, i) => { cv.circle(x + 6, TOP + 202 + i * 28, 5, i ? C.dim : C.amber); cv.text(s, x + 20, TOP + 208 + i * 28, 17, C.text, { literal: true }); });
    // freeze frame
    const fx = x + 270;
    cv.text('FREEZE FRAME (WHEN IT WAS STORED)', fx, TOP + 178, 14, C.dim, { font: 'bold', spacing: 1, literal: true });
    const snap = (S.snapshots || {})[d.code] || (V.context && V.context.rows ? V.context : null);
    if (V.context && V.context.reading) cv.text('Reading from ' + M.unitName(d.addr) + '...', fx, TOP + 208, 17, C.dim, { literal: true });
    else if (snap && snap.wide && snap.rows.length) {
        // every record the unit kept, one per line (I414): four lines fit, the rest counted on the last
        const ww = X1 - 24 - fx, rows = snap.rows.length > 4 ? snap.rows.slice(0, 3).concat([['and ' + (snap.rows.length - 3) + ' more records', '']]) : snap.rows;
        rows.forEach((r, i) => {
            const cy = TOP + 210 + i * 34, vw = r[1] ? Math.ceil(cv.textWidth(r[1], 17, { font: 'bold' })) : 0;
            UI.fitText(cv, r[0], fx, cy, 16, C.dim, { literal: true }, Math.max(80, ww - vw - 16));
            if (r[1]) cv.text(r[1], fx + ww, cy, 17, C.text, { font: 'bold', align: 'right', literal: true });
        });
    } else if (snap && snap.rows && snap.rows.length) {
        snap.rows.slice(0, 8).forEach((r, i) => {
            const cw = (X1 - 24 - fx) / 2, cx = fx + (i % 2) * cw, cy = TOP + 210 + Math.floor(i / 2) * 34;
            cv.text(r[0], cx, cy, 16, C.dim, { literal: true });
            cv.text(r[1], cx + cw - (i % 2 ? 0 : 24), cy, 17, C.text, { font: 'bold', align: 'right', literal: true });
        });
    } else cv.text(d.mem === 'perm' ? 'Permanent faults carry no freeze frame here.' : V.context && V.context.failed ? 'Not read: no answer. Open it again to retry.' : 'The unit kept no freeze frame for it.', fx, TOP + 208, 17, C.dim, { literal: true });
    // events
    const f = S.log && S.log.faults && S.log.faults[M.fkey(d.addr, d)];
    const evs = f ? f.events.slice(-3) : [];
    cv.text(evs.length ? evs.map((e) => M.EVENT_WORDS[e.kind] + ' ' + M.dayMonth(e.t) + (e.km != null ? ' (' + M.distText(e.km, (S.values || {}).units) + ')' : '')).join('   .   ') : 'First seen at this scan',
        x, TOP + 372, 15, C.dim, { literal: true });
}

/** Faults, History tab: one row per fault with bars between its events over 8 weeks, the selected fault's timeline. */
function faultHistory(cv, S, V, A, t) {
    const lw = UI.pw(1100), now = S.at;
    UI.card(cv, X0, TOP, lw, UI.hh(), '', { info: info('timeline') });
    memTabs(cv, X0 + 20, TOP + 34, S, V, A);
    const rows = M.historyRows(S.log, 4);
    const px = X0 + UI.pw(300), pw = lw - 330, span = 8 * M.WEEK;
    const xAt = (tt) => px + pw * Math.max(0, Math.min(1, 1 - (now - tt) / span));
    for (let w = 0; w <= 8; w++) {
        const gx = px + pw * w / 8;
        cv.fillRect(Math.round(gx), TOP + 74, 1, 280, C.hair);
        cv.text(w === 8 ? 'now' : w === 0 ? '-8 w' : w === 7 ? '-1 w' : String(w - 8), gx, TOP + 370, 13, C.dim, { align: 'center', literal: true });
    }
    const KC = { first: C.red, again: C.amber, gone: C.green, cleared: C.blue };
    const sel = Math.min(V.histSel || 0, Math.max(0, rows.length - 1));
    rows.forEach((f, i) => {
        const yy = TOP + 76 + i * 64;
        if (i === sel) UI.listBand(cv, X0 + 20, yy - 4, lw - 32, 54);
        cv.text(f.code, X0 + 28, yy + 18, 15, C.dim, { font: 'bold', spacing: 1, literal: true });
        UI.fitText(cv, T.faultShort(f.code, S.demo, f.addr), X0 + 28, yy + 40, 17, C.text, { literal: true }, 230);
        const by = yy + 24;
        // bars: amber while it is there, green from gone or cleared to the next event (or to now, when it is still gone)
        f.events.forEach((e, k) => {
            const nx = k + 1 < f.events.length ? f.events[k + 1].t : now;
            const there = e.kind === 'first' || e.kind === 'again';
            if (there || k + 1 < f.events.length) {
                const x1 = xAt(e.t), x2 = xAt(nx);
                if (x2 - x1 > 2) cv.roundRect(x1, by - 7, x2 - x1, 14, 7, there ? C.amber : C.green);
            }
        });
        f.events.forEach((e, k) => {
            const ex = xAt(e.t), mid = k > 0 && e.kind === 'again';
            cv.circle(ex, by, 8, C.bgBottom);
            cv.circle(ex, by, 6, mid ? C.amber : KC[e.kind]);
            if (mid) cv.circle(ex, by, 3, C.bgBottom);
        });
        if (cv.target) cv.target(X0 + 12, yy - 4, lw - 24, 54, () => A.histSel(i), 'hist|' + i, 14);
    });
    if (!rows.length) cv.text('No fault history yet: every scan from now on is kept.', X0 + 28, TOP + 120, 18, C.dim, { literal: true });
    [['first seen', C.red], ['seen again', C.amber], ['gone by itself', C.green], ['cleared', C.blue]].forEach((l, i) => {
        cv.circle(px + 8 + i * 190, TOP + 386, 6, l[1]);
        cv.text(l[0], px + 20 + i * 190, TOP + 391, 14, C.dim, { literal: true });
    });
    // the selected one's timeline
    const rx = X0 + lw + 14, rw = X1 - rx, f = rows[sel];
    UI.card(cv, rx, TOP, rw, UI.hh(), f ? f.code + ' timeline' : 'Timeline', { info: info('timeline') });
    if (f) {
        const evs = f.events.slice(-4);
        evs.forEach((e, i) => {
            const yy = TOP + 62 + i * 70, c = KC[e.kind];
            cv.circle(rx + 26, yy + 8, 6, c);
            if (i < evs.length - 1 || f.present) cv.line(rx + 26, yy + 22, rx + 26, yy + 60, 2, C.hair);
            cv.text(M.dayMonth(e.t) + (e.km != null ? ', ' + M.distText(e.km, (S.values || {}).units) : ''), rx + 48, yy + 13, 15, C.dim, { literal: true });
            const nth = f.events.slice(0, f.events.indexOf(e) + 1).filter((q) => q.kind === 'first' || q.kind === 'again').length;
            cv.text(M.EVENT_WORDS[e.kind] + (e.kind === 'again' && nth > 2 ? ', ' + nth + (nth === 3 ? 'rd' : 'th') + ' time' : ''), rx + 48, yy + 40, 19, C.text, { literal: true });
        });
        cv.text('Every scan is kept, so a fault that comes', rx + 20, TOP + 362, 14, C.dim, { literal: true });
        cv.text('and goes still shows when and how often.', rx + 20, TOP + 382, 14, C.dim, { literal: true });
    }
}

/** Faults, Readiness tab (I22): the engine light and each emission monitor the car has, ready or not, read only. */
function readinessView(cv, S, V, A, t, rx, rw) {
    const r = S.ready;
    if (!r) { cv.text('Reading the readiness from the engine unit...', rx + 20, TOP + 120, 19, C.dim, { literal: true }); return; }
    // left: the summary and the engine light
    const sx = rx + 20, sw = 300;
    cv.text('READY SINCE THE LAST CLEAR', sx, TOP + 96, 14, C.dim, { font: 'bold', spacing: 1, literal: true });
    const big = cv.text(String(r.ready), sx, TOP + 152, 52, C.text, { font: 'num', literal: true });
    cv.text('of ' + r.total, sx + big + 12, TOP + 150, 20, C.dim, { literal: true });
    cv.text(r.word, sx, TOP + 186, 20, col(r.color), { font: 'bold', spacing: 1, literal: true });
    UI.bar(cv, sx, TOP + 200, sw - 40, 10, r.total ? r.ready / r.total : 0, r.color, 'ready|bar');
    // the engine light: an engine glyph, lit amber when on
    const ly = TOP + 252, lc = r.mil ? C.amber : C.dead;
    cv.strokeRoundRect(sx, ly - 18, 46, 30, 8, 3, lc);
    cv.line(sx + 46, ly - 3, sx + 54, ly - 3, 3, lc);
    cv.line(sx + 12, ly - 18, sx + 12, ly - 26, 3, lc);
    cv.line(sx + 6, ly - 26, sx + 22, ly - 26, 3, lc);
    cv.text('Engine light ' + (r.mil ? 'ON' : 'off'), sx + 70, ly + 4, 19, r.mil ? C.amber : C.text, { font: 'bold', literal: true });
    cv.text(r.dtcCount ? r.dtcCount + (r.dtcCount === 1 ? ' emission fault' : ' emission faults') + ' stored' : 'no emission fault stored', sx + 70, ly + 30, 15, C.dim, { literal: true });
    UI.wrap(cv, r.text, 15, sw - 20).forEach((ln, i) => cv.text(ln, sx, TOP + 312 + i * 21, 15, C.dim, { literal: true }));
    // right: the monitors in two columns
    const mx = rx + sw + 20, mw = rx + rw - 56 - mx, colW = Math.floor((mw - 20) / 2);
    const rows = r.rows, per = Math.ceil(rows.length / 2), rh = Math.min(66, Math.floor((UI.hh() - 160) / Math.max(1, per)));
    cv.text('MONITOR', mx, TOP + 96, 14, C.dim, { font: 'bold', spacing: 1, literal: true });
    rows.forEach((m, i) => {
        const cx = mx + (i < per ? 0 : colW + 20), yy = TOP + 110 + (i % per) * rh;
        const c = m.complete ? 'ok' : 'warm';
        ctlFace(cv, cx, yy, colW, rh - 8, 'field');
        cv.circle(cx + 20, yy + (rh - 8) / 2, 7, col(c));
        UI.fitText(cv, m.name, cx + 38, yy + (rh - 8) / 2 - 3, 18, C.text, { font: 'bold', literal: true }, colW - 46);
        // ready or not and this drive in one line under the name: no mark beside it that takes the name's room
        const say = !r.drive ? '' : m.continuous ? ', checked all the time' : { done: ', done this drive', running: ', running this drive', off: ', not run this drive' }[m.drive];
        UI.fitText(cv, (m.complete ? 'ready' : 'not ready') + say, cx + 38, yy + (rh - 8) / 2 + 19, 14, m.complete ? C.green : C.amber, { literal: true }, colW - 46);
    });
    cv.text('Read only, from the engine unit (OBD, SAE J1979). A clear of the engine unit sets these back to not ready.', rx + 20, TOP + UI.hh() - 18, 14, C.dim, { literal: true });
}

/**
 * The Clear faults dialog (D19, I22): every unit with a fault in its fault memory with a tick, the engine unit unticked
 * until the user ticks it, and the readiness warning only while it is ticked.
 * units: [{ addr, dtcs }] with faults; ticked: addresses; h: { tick(addr), all(), cancel(), run() }.
 */
function clearDialog(units, ticked, h, mem) {
    const info = mem === 'info', m = info ? 'info' : 'fault', one = info ? ' note' : ' fault', many = info ? ' notes' : ' faults';
    const n = units.filter((u) => ticked.indexOf(u.addr) >= 0)
        .reduce((a, u) => a + u.dtcs.filter((d) => d.mem === m).length, 0);
    const k = ticked.length, warning = info ? null : M.clearWarning(ticked);
    const d = { label: info ? 'Clear info memory' : 'Clear fault memory', labelColor: 'bad', w: 1240, h: 480, ticked: ticked, warning: warning,
        title: k ? 'Clear ' + n + (n === 1 ? one : many) + ' in ' + k + (k === 1 ? ' unit?' : ' units?') : 'Tick the units to clear',
        buttons: [{ label: 'Cancel', run: h.cancel }, k ? { label: 'Yes, clear', kind: 'bad', run: h.run } : { label: 'Yes, clear', kind: null, run: null }] };
    d.body = (cv, x, y, w, hh) => {
        // left: the units
        const lw = UI.pw(470);
        cv.text(info ? 'UNITS WITH NOTES' : 'UNITS WITH FAULTS', x, y + 14, 14, C.dim, { font: 'bold', spacing: 1, literal: true });
        const aw = Math.ceil(cv.textWidth('All but the engine', 15, { font: 'bold' })) + 30;
        ctlFace(cv, x + lw - aw, y - 6, aw, 30, 'ctl');
        cv.text('All but the engine', x + lw - aw / 2, y + 14, 15, C.accent, { font: 'bold', align: 'center', literal: true });
        if (cv.target) cv.target(x + lw - aw, y - 6, aw, 30, h.all, 'clearall', 8);
        // every unit, in a list a finger scrolls (an info memory is kept by many units)
        const sc = UI.scroller(cv, 'clearunits|' + m, x - 4, y + 30, lw + 8, hh - 64, units.length * 46);
        sc.begin();
        units.forEach((u, i) => {
            const yy = y + 34 + i * 46 - sc.off, on = ticked.indexOf(u.addr) >= 0, eng = M.isEngine(u.addr);
            if (!sc.shows(yy, 40)) return;
            ctlFace(cv, x, yy, lw, 40, 'ctl');
            checkBox(cv, x + 10, yy + 7, on);
            const nf = u.dtcs.filter((q) => q.mem === m).length;
            cv.text(M.unitName(u.addr), x + 48, yy + 27, 18, on ? C.text : C.dim, { font: on ? 'bold' : 'label', literal: true });
            cv.text(eng && !on ? 'needs its own tick' : nf + (nf === 1 ? one : many), x + lw - 14, yy + 26, 15, eng ? C.amber : C.dim, { align: 'right', literal: true });
            if (cv.target) cv.target(x, yy, lw, 40, () => h.tick(u.addr), 'tick|' + u.addr, 8);
        });
        sc.end();
        // kept under the unit list: it ran on under the engine warning box (UI pass 2026-12-10); the last line on the foot
        const safe = UI.wrap(cv, 'Only with the engine off and the ignition on. Never while driving.', 15, lw);
        safe.forEach((ln, i) => cv.text(ln, x, y + hh - 4 - (safe.length - 1 - i) * 19, 15, C.amber, { literal: true }));
        // right: what happens, and the engine warning while the engine unit is ticked
        const rx = x + lw + 36, rw = w - lw - 36;
        UI.wrap(cv, info ? 'Health saves the full report first (Share keeps it). Only the info memory of the ticked units is cleared: notes the units keep for their makers, not faults. Many come back after a few drives; that is normal. A unit that has no way to clear it says so.'
            : 'Health saves the full report first (Share keeps it). Only the fault memory of the ticked units is cleared; a fault that is still there comes back at once.', 16, rw)
            .forEach((ln, i) => cv.text(ln, rx, y + 14 + i * 24, 16, C.soft, { literal: true }));
        const by = y + 92, bh = hh - 92;
        if (warning) {
            cv.roundRect(rx, by, rw, bh, 16, [255, 186, 70, 22]);
            cv.strokeRoundRect(rx, by, rw, bh, 16, 1.5, [255, 186, 70, 120]);
            cv.text('ENGINE UNIT TICKED: READINESS GOES BACK TO NOT READY', rx + 18, by + 28, 14, C.amber, { font: 'bold', spacing: 1, literal: true });
            UI.wrap(cv, warning, 15, rw - 36).forEach((ln, i) => cv.text(ln, rx + 18, by + 54 + i * 21, 15, C.text, { literal: true }));
        } else if (!info && units.some((u) => M.isEngine(u.addr))) {
            UI.wrap(cv, 'The engine unit is not ticked: its faults, freeze frames and the emission readiness stay as they are.', 15, rw)
                .forEach((ln, i) => cv.text(ln, rx, by + 24 + i * 21, 15, C.dim, { literal: true }));
        }
    };
    return d;
}

/** The words after a clear: what came back, what was refused, and (engine unit cleared) that the readiness was reset. */
function clearedText(back, failed, engine) {
    let t = back.length ? 'Back at once: ' + back.map(M.unitName).join(', ') + '. ' + (back.length === 1 ? 'Its' : 'Their') + ' cause is still there: have it looked at.' : 'Nothing came back.';
    if (failed && failed.length) t += '\n\nNot cleared: ' + failed.map((f) => M.unitName(f.addr) + ' (' + f.why + ')').join(', ') + '.';
    if (engine) t += '\n\nThe engine unit was cleared, so its emission readiness is reset: the monitors show not ready until a drive cycle has run them again. Faults, Readiness shows each one, and History notes when they are ready again.';
    return t;
}

/* ---------- Battery ---------- */

function battery(cv, S, V, A, t) {
    const b = S.battery || {}, warn = (S.values && S.values.batteryWarn) || 12.4, cp = S.caps;
    const volts = M.has(cp, 'volts'), soc = M.has(cp, 'soc');
    const nights = (b.nights || []).map((p) => p[1]), starts = (b.starts || []).map((p) => p[1]);
    const bv = M.batteryVerdict(b.rest, warn), sv = M.startVerdict(b.startMin);
    // the cards this car has, side by side over the width
    const cards = [];
    // no resting voltage yet: the engine-off voltage now, said as such (owner 2026-12-10: it showed only --)
    const offV = b.rest == null && b.offNow != null ? CHGV.verdict(b.offNow, false) : null;
    if (volts) cards.push((x, w) => UI.stat(cv, x, TOP, w, ch, { label: 'Resting voltage', value: b.rest != null ? b.rest : b.offNow, decimals: 2, unit: 'V',
        sub: b.rest != null ? 'after the night, ' + bv.word.toLowerCase() : offV ? 'now, engine off: ' + offV.word.toLowerCase() : 'not yet: open Health before you start, after 3 h parked',
        color: offV ? offV.color : bv.color, history: nights, slots: 14, minSpan: 2, spanLabel: '-14 d', nowLabel: 'today', info: info('rest') }));
    if (volts && b.startMin != null) cards.push((x, w) => UI.stat(cv, x, TOP, w, ch, { label: 'Lowest at start', value: b.startMin, decimals: 1, unit: 'V', sub: sv.text, color: sv.color,
        history: starts, slots: 14, minSpan: 2, spanLabel: '-14 d', nowLabel: 'today', info: info('start') }));
    if (soc) cards.push((x, w) => UI.stat(cv, x, TOP, w, ch, { label: 'Charge (car)', value: b.soc, decimals: 0, unit: '%', sub: 'what the car reports', color: b.soc == null ? 'dim' : b.soc >= 70 ? 'ok' : 'warm',
        history: b.socHist, slots: 12, minSpan: 4, spanLabel: '-12 h', nowLabel: 'now', info: info('charge') }));
    if (volts) cards.push((x, w) => {
        UI.card(cv, x, TOP, w, ch, 'Verdict', { info: info('verdict') });
        cv.text(bv.word, x + 20, TOP + 84, 36, col(bv.color), { font: 'bold', literal: true });
        UI.wrap(cv, bv.text, 16, w - 40).forEach((ln, i) => cv.text(ln, x + 20, TOP + 116 + i * 24, 16, C.dim, { literal: true }));
    });
    const gap = 14, cw = Math.floor((X1 - X0 - gap * (cards.length - 1)) / Math.max(1, cards.length));
    const ch = volts ? Math.round(UI.hh() * 0.46) : UI.hh();
    cards.forEach((f, i) => f(X0 + i * (cw + gap), i === cards.length - 1 ? X1 - X0 - i * (cw + gap) : cw));
    if (!volts) return;
    const n = Math.max(2, nights.length);
    UI.chart(cv, X0, TOP + ch + 14, X1 - X0, UI.hh() - ch - 14, [
        { name: 'resting voltage', color: 'ok', values: nights.length ? nights : [null, null] },
        { name: warn.toFixed(1) + ' V: charge it', color: 'warm', values: new Array(n).fill(warn) },
    ], { label: 'Resting voltage, last 14 nights', info: info('nights'), min: 12.0, max: 12.8, yTicks: 4, yUnit: 'V', legend: 'right', fill: false,
        xLabels: ['-14 d', '-12', '-10', '-8', '-6', '-4', '-2', 'today'] });
}

/* ---------- Charging (owner 2026-12-10) ---------- */
/*
 * How the battery is charged: the voltage on a ring with what it says, the battery's current, the alternator's, the
 * battery's temperature and charge (only what the car answered), the averages standing and driving per mode, and the
 * tips with the problems first (charging.js).
 */
const MODE_WORD = { comfort: 'Comfort', sport: 'Sport', eco: 'Eco Pro' };
function chargingPage(cv, S, V, A, t) {
    const c = S.charging || {}, n = c.now, cp = c.caps || {}, gap = 14, hh = UI.hh();
    const U = UNITS.of((S.values || {}).units);
    const v = n ? n.volts : null, vd = CHGV.verdict(v, n ? n.running : false);
    // the ring: the voltage now
    const w1 = 330;
    UI.card(cv, X0, TOP, w1, hh, n && n.running ? 'Charging now' : 'Battery now', { info: info('charging') });
    UI.ring(cv, X0 + w1 / 2, TOP + 178, 112, { value: v, min: 11.5, max: 15.5, decimals: 2, unit: 'V', color: vd.color === 'bad' ? 'warm' : vd.color, scale: [12, 13, 14, 15], target: 13.6 });
    cv.text(vd.word, X0 + w1 / 2, TOP + 330, 24, col(vd.color), { font: 'bold', align: 'center', literal: true });
    UI.wrap(cv, n ? vd.text : 'Waiting for the engine unit.', 14, w1 - 40).slice(0, 2).forEach((ln, i) => cv.text(ln, X0 + w1 / 2, TOP + 354 + i * 19, 14, C.dim, { align: 'center', literal: true }));
    // the values beside it, only those the car gave
    const tiles = [];
    if (cp.current) tiles.push(['Battery current', n && n.current != null ? (n.batt != null ? Math.abs(n.batt).toFixed(1) : Math.abs(n.current).toFixed(1)) : '--', 'A',
        n && n.batt != null ? (n.batt > 0.5 ? 'into the battery' : n.batt < -0.5 ? 'out of the battery' : 'about nothing') : 'direction: learning', n && n.batt != null && n.batt < -0.5 && n.running ? C.amber : C.text, 'chgcurrent']);
    if (cp.alt) tiles.push(['Alternator', n && n.alt != null ? n.alt.toFixed(0) : '--', 'A', n && n.running ? 'for the car and the battery' : 'engine off', C.text, 'chgalt']);
    if (cp.temp) tiles.push(['Battery temperature', n && n.temp != null ? String(Math.round(U.temp(n.temp))) : '--', U.tempU, n && n.temp != null && n.temp >= 55 ? 'hot' : n && n.temp != null && n.temp <= 0 ? 'cold' : 'normal', n && n.temp != null && (n.temp >= 55 || n.temp <= 0) ? C.amber : C.text, 'charge']);
    if (c.soc != null) tiles.push(['Charge (car)', String(Math.round(c.soc)), '%', c.soc >= 70 ? 'normal: kept below full' : 'low: it charges all the time', c.soc >= 70 ? C.text : C.amber, 'charge']);
    const x2 = X0 + w1 + gap, w2 = tiles.length ? 290 : 0, th = tiles.length ? Math.floor((hh - gap * (tiles.length - 1)) / tiles.length) : 0;
    tiles.forEach((tl, i) => {
        const y = TOP + i * (th + gap);
        UI.card(cv, x2, y, w2, th, tl[0], { info: info(tl[5]) });
        const vw = cv.text(tl[1], x2 + 20, y + th - 22, Math.min(40, th - 44), tl[4], { font: 'num', literal: true });
        cv.text(tl[2], x2 + 28 + vw, y + th - 24, 16, C.dim, { literal: true });
        UI.fitText(cv, tl[3], x2 + w2 - 20, y + th - 24, 14, C.dim, { align: 'right', literal: true }, w2 - 60 - vw);
    });
    // standing and driving, per mode
    const x3 = x2 + (w2 ? w2 + gap : 0), w3 = X1 - x3, h3 = 176;
    UI.card(cv, x3, TOP, w3, h3, 'Standing and driving', { info: info('chgtable') });
    const tb = c.table || { idle: {}, drive: {} }, cols = ['comfort', 'sport', 'eco'], cw = Math.floor((w3 - 150) / 3);
    cols.forEach((m, i) => cv.text(MODE_WORD[m] + (c.mode === m ? '  now' : ''), x3 + 150 + i * cw, TOP + 66, 14, c.mode === m ? C.text : C.dim, { font: 'bold', literal: true }));
    [['idle', 'Standing'], ['drive', 'Driving']].forEach((r, j) => {
        const y = TOP + 104 + j * 46;
        cv.text(r[1], x3 + 20, y, 17, C.text, { font: 'bold', literal: true });
        cols.forEach((m, i) => {
            const x = tb[r[0]][m];
            if (!x) { cv.text('--', x3 + 150 + i * cw, y, 17, C.dim, { literal: true }); return; }
            const vc = x.v > CHGV.HIGH || x.v < CHGV.HOLD ? C.amber : C.green;
            const vw = cv.text(x.v.toFixed(1) + ' V', x3 + 150 + i * cw, y, 17, vc, { font: 'bold', literal: true });
            if (x.a != null) cv.text((x.a >= 0 ? '+' : '') + x.a.toFixed(0) + ' A', x3 + 160 + i * cw + vw, y, 14, C.dim, { literal: true });
        });
        if (j === 0) rule(cv, x3 + 20, y + 20, w3 - 40);
    });
    // what it says
    const y4 = TOP + h3 + gap, h4 = hh - h3 - gap;
    UI.card(cv, x3, y4, w3, h4, 'What it says', { info: info('chgtips') });
    let yy = y4 + 62;
    (c.tips || []).forEach((tp) => {
        const lines = UI.wrap(cv, tp.text, 14, w3 - 70);
        if (yy + (lines.length - 1) * 18 > y4 + h4 - 12) return;
        const k = tp.state === 'bad' ? C.red : tp.state === 'watch' ? C.amber : tp.state === 'ok' ? C.green : C.blue;
        cv.circle(x3 + 28, yy - 5, 5, k);
        lines.forEach((ln, i) => cv.text(ln, x3 + 44, yy + i * 18, 14, tp.state === 'tip' ? C.soft : C.text, { literal: true }));
        yy += lines.length * 18 + 10;
    });
}

/* ---------- Service ---------- */

function service(cv, S, V, A, t) {
    // the columns this car has: the car's list (CBS), our intervals, the parts (always)
    const carCol = M.has(S.caps, 'cbs'), oursCol = (S.ours || []).length > 0, gap = 14;
    const w1 = carCol ? (oursCol ? 620 : 900) : 0, w2 = oursCol ? (carCol ? 450 : 760) : 0;
    const w3 = X1 - X0 - w1 - w2 - gap * ((carCol ? 1 : 0) + (oursCol ? 1 : 0));
    if (carCol) serviceCar(cv, S, A, X0, w1);
    if (oursCol) serviceOurs(cv, S, A, X0 + (carCol ? w1 + gap : 0), w2);
    serviceParts(cv, S, A, X1 - w3, w3);
}
// the icon a service item shows (OS X tiles, UI rework 2026-12-11)
function serviceIcon(name) {
    const n = String(name).toLowerCase();
    return /brake fluid|oil|gearbox/.test(n) ? 'drop' : /brake|pad|disc/.test(n) ? 'wrench' : /spark|plug/.test(n) ? 'engine' : /filter/.test(n) ? 'filter'
        : /coolant/.test(n) ? 'temp' : /check|inspection/.test(n) ? 'check' : 'wrench';
}
const TILE_H = 52, TILE_Y = 48;
// rows share the card's room: up to 60 apart, closer on a short page, the line under them still inside the card
let TILE_P = 60;
const fitRows = (n) => { TILE_P = Math.max(TILE_H + 6, Math.min(64, Math.floor((UI.hh() - TILE_Y - 34) / Math.max(1, n)))); };
// how many rows the card holds whole, with the line under them
const rowsFit = () => Math.max(1, Math.floor((UI.hh() - TILE_Y - 34) / (TILE_H + 6)));
// the line under a list: right below its last row, so it never lands on one
const footY = (n) => TOP + TILE_Y + Math.max(1, n) * TILE_P + 18;
function serviceCar(cv, S, A, X0, w1) {
    // the car's: one OS X tile per item, its time left as the second line, a Drift bar of how much is left
    UI.card(cv, X0, TOP, w1, UI.hh(), 'The car recommends', { info: info('cbs') });
    const items = (S.service || []).slice(0, Math.min(5, rowsFit()));
    fitRows(items.length);
    items.forEach((it, i) => UI.rowTile(cv, X0 + 16, TOP + TILE_Y + i * TILE_P, w1 - 32, TILE_H, {
        icon: serviceIcon(it.name), title: it.name, sub: it.left, subColor: it.color, part: it.frac == null ? 0 : it.frac, partColor: it.color,
        key: 'cbs|' + it.id, onPress: it.resettable ? () => A.askReset(it) : null }));
    if (!items.length) UI.explain(cv, X0 + 24, TOP + 80, w1 - 48, 'Waiting for the car\'s service list');
    const canReset = (S.service || []).some((it) => it.resettable);
    const msg = S.serviceMsg || (canReset ? 'Tap an item to reset it after the work.' : 'From the car (CBS).');
    if (S.serviceMsgColor) cv.text(msg, X0 + 24, footY(items.length), 17, col(S.serviceMsgColor), { font: 'label', literal: true });
    else UI.explain(cv, X0 + 24, footY(items.length), w1 - 48, msg);
}
function serviceOurs(cv, S, A, ox, w2) {
    UI.card(cv, ox, TOP, w2, UI.hh(), 'Your intervals', { info: info('ours') });
    const nO = Math.min(5, rowsFit(), (S.ours || []).length);
    fitRows(nO);
    (S.ours || []).slice(0, nO).forEach((o, i) => UI.rowTile(cv, ox + 16, TOP + TILE_Y + i * TILE_P, w2 - 32, TILE_H, {
        icon: serviceIcon(o.name), title: o.name, sub: String(o.everyText || '').split(',')[0], value: o.leftText, part: o.frac == null ? 0 : o.frac, partColor: o.color,
        key: 'ours|' + o.key, onPress: () => A.askDone(o) }));
    UI.explain(cv, ox + 24, footY(nO), w2 - 48, 'Tap one to change it or mark it done.');
}
function serviceParts(cv, S, A, px, w3) {
    UI.card(cv, px, TOP, w3, UI.hh(), 'Parts', { info: info('parts') });
    const parts = (S.parts || []).map((p) => [p, true]).concat((S.partsOff || []).map((p) => [p, false])).slice(0, Math.max(1, Math.min(5, Math.floor((UI.hh() - 120) / 52))));
    parts.forEach((p, i) => {
        const cy = TOP + 82 + i * 52;
        if (i) cv.fillRect(px + 24, cy - 26, w3 - 48, 1, UI.withAlpha(C.text, 0.1));
        UI.pick(cv, px + 24, cy, p[1], p[0], () => A.togglePart(p[0]), 'part|' + p[0]);
    });
    if (!parts.length) UI.explain(cv, px + 24, TOP + 80, w3 - 48, 'Nothing planned yet');
    UI.textAction(cv, px + 24, TOP + 82 + Math.max(1, parts.length) * 52 + 4, '+', 'Add a part', A.addPart, 'addpart');
}

/** The body of the Add a part dialog: three columns of parts to pick. */
function addPartBody(S, V, A) {
    return (cv, x, y, w, h) => {
        const PARTS = M.partsFor(S.engine), groups = Object.keys(PARTS), cw = Math.floor((w - 40) / 3);
        groups.forEach((g, gi) => {
            const gx = x + gi * (cw + 20);
            cv.text(g.toUpperCase(), gx, y + 12, 14, C.dim, { font: 'bold', spacing: 1, literal: true });
            PARTS[g].forEach((p, i) => {
                const yy = y + 24 + i * 36, on = (V.dialog.pick || []).indexOf(p) >= 0, had = (S.parts || []).indexOf(p) >= 0;
                ctlFace(cv, gx, yy, cw - 40, 30, on ? 'primary' : 'ctl');
                cv.text(p + (had ? '  (on the list)' : ''), gx + 16, yy + 21, 16, on ? C.onAccent : had ? C.dim : C.soft, { font: on ? 'bold' : 'label', literal: true });
                if (cv.target && !had) cv.target(gx, yy, cw - 40, 30, () => A.pick(p), 'pick|' + p, 8);
            });
        });
        cv.text('Picked parts show on the Service page and in the report you share with your mechanic.', x, y + h + 34, 14, C.dim, { literal: true });
    };
}

/* ---------- Tyres ---------- */

function tyres(cv, S, V, A, t) {
    const lw = UI.pw(700), pr = S.pressures || {}, ty = S.tyres || {}, u = UNITS.of((S.values || {}).units);
    UI.card(cv, X0, TOP, lw, UI.hh(), 'Pressure now' + (S.coldNow ? ' (cold)' : ''), { info: info('pressure') });
    const cx = X0 + lw / 2, cy = TOP + Math.round(UI.hh() / 2) + 8, ck = Math.min(1.5, (UI.hh() - 60) / 310), cols = {};
    const tyc = (w) => (pr[w] == null ? 'dim' : ty.leak === w || ty.low === w ? 'warm' : 'ok');
    M.WHEELS.forEach((w) => { cols[w] = col(tyc(w)); });
    UI.carWithTyres(cv, cx, cy, ck, cols);
    [['FL', -1, -1], ['FR', 1, -1], ['RL', -1, 1], ['RR', 1, 1]].forEach((q) => {
        const w = q[0], v = pr[w], ty0 = cy + q[2] * 92 * ck;
        const v2 = v == null ? null : UI.glide('tyre|' + w, v, null, 10);
        const ax = cx + q[1] * 112 * ck, al = q[1] < 0 ? 'right' : 'left';
        cv.text(v2 == null ? '--' : u.press(v2).toFixed(u.pressD) + ' ' + u.pressU, ax, ty0 - 2, 26, C.text, { font: 'bold', align: al, literal: true });
        // under it the tyre's temperature from the same sensor, where the car sends it
        const tt = (S.tyreTemps || {})[w];
        cv.text((tt == null ? '' : Math.round(u.temp(tt)) + ' ' + u.tempU + '  ') + w, ax, ty0 + 28, 16, C.dim, { align: al, literal: true });
    });
    // the trend of the wheel that matters (the leaking or low one, else rear left), with the others' mean
    const rx = X0 + lw + 14, rw = X1 - rx, w = ty.leak || ty.low || 'RL';
    const cold = S.cold || {}, mine = (cold[w] || []).map((p) => u.press(p[1]));
    const others = (cold.FL || []).map((p, i) => {
        const o = M.WHEELS.filter((q) => q !== w).map((q) => cold[q] && cold[q][i] ? cold[q][i][1] : null).filter((x) => x != null);
        return o.length ? u.press(o.reduce((a, b) => a + b, 0) / o.length) : null;
    });
    UI.chart(cv, rx, TOP, rw, 268, [
        { name: M.WHEEL_NAMES[w].toLowerCase(), color: ty.leak === w || ty.low === w ? 'warm' : 'ok', values: mine.length ? mine : [null, null] },
        { name: 'the other three', color: '#8c94a0', values: others.length ? others : [null, null] },
    ], { label: M.WHEEL_NAMES[w] + ', last 4 weeks', info: info('trend'), yTicks: 3, yUnit: u.pressU, xLabels: ['-4 w', '-3 w', '-2 w', '-1 w', 'now'], fill: false, legend: 'right' });
    UI.card(cv, rx, TOP + 282, rw, 110, 'What it means', { info: info('tyres') });
    cv.text(ty.text || 'Waiting for the tyre pressure sensors', rx + 20, TOP + 348, 19, col(ty.color === 'ok' ? 'ok' : ty.color || 'dim'), { font: 'bold', literal: true });
    cv.text(ty.hint || '', rx + 20, TOP + 376, 16, C.dim, { literal: true });
}

/* ---------- Fluids ---------- */

function fluids(cv, S, V, A, t) {
    let lw = UI.pw(760);
    const fl = S.fluids || {};
    const fluid = (S.service || []).filter((s) => s.id === 0x03)[0];
    const cp = S.caps;
    const rows = [
        M.has(cp, 'oilLevel') && ['Engine oil level', fl.oilCl == null ? null : Math.min(1, fl.oilCl / 100), fl.oilCl == null ? 'not read yet' : fl.oilCl < 20 ? 'low, top up now' : 'OK, ' + (fl.oilCl / 100).toFixed(2) + ' l above min', fl.oilCl == null ? 'dim' : fl.oilCl < 20 ? 'bad' : 'ok'],
        M.has(cp, 'cc') && ['Coolant level', fl.coolantLow == null ? null : 1, fl.coolantLow == null ? 'no word from the car' : fl.coolantLow ? 'low: the car warns' : 'OK, no warning', fl.coolantLow ? 'bad' : fl.coolantLow == null ? 'dim' : 'ok'],
        M.has(cp, 'cc') && ['Washer fluid', fl.washerLow == null ? null : fl.washerLow ? 0.15 : 1, fl.washerLow == null ? 'no word from the car' : fl.washerLow ? 'low, top up soon' : 'OK, no warning', fl.washerLow ? 'warm' : fl.washerLow == null ? 'dim' : 'ok'],
        fluid && ['Brake fluid', fluid ? fluid.frac : null, fluid ? 'due in ' + fluid.left.replace(' left', '') : 'from the service list', fluid ? fluid.color : 'dim'],
    ];
    const shownRows = rows.filter(Boolean);
    const warmCol = M.has(cp, 'oilTemp') || M.has(cp, 'coolantTemp');
    if (!shownRows.length) lw = X1 - X0;
    if (!warmCol) lw = X1 - X0;
    if (shownRows.length) UI.card(cv, X0, TOP, lw, UI.hh(), 'Levels', { info: info('levels') });
    shownRows.forEach((r, i) => {
        const yy = TOP + 52 + i * Math.min(76, (UI.hh() - 56) / shownRows.length);
        cv.text(r[0], X0 + 20, yy + 26, 20, C.text, { font: 'bold', literal: true });
        cv.text(r[2], X0 + lw - 20, yy + 24, 17, col(r[3]), { align: 'right', literal: true });
        UI.bar(cv, X0 + 20, yy + 44, lw - 40, 12, r[1] == null ? 0 : r[1], r[3], 'lvl|' + i);
    });
    if (!warmCol) return;
    const wx = shownRows.length ? X0 + lw + 14 : X0;
    const wu = S.warm || {}, n = Math.max(2, (wu.oil || []).length), mins = wu.minutes || 10, u = UNITS.of((S.values || {}).units);
    const xl = []; for (let k = 0; k <= 5; k++) xl.push(k === 5 ? Math.round(mins) + ' min' : String(Math.round(mins * k / 5)));
    const temps = (a) => (a && a.length > 1 ? a.map(u.temp) : new Array(n).fill(null));
    UI.chart(cv, wx, TOP, X1 - wx, UI.hh(), [
        M.has(cp, 'oilTemp') && { name: 'Масло', color: 'ok', values: temps(wu.oil) },
        M.has(cp, 'coolantTemp') && { name: 'ОЖ', color: 'info', values: temps(wu.coolant) },
    ].filter(Boolean), { label: 'Warm-up, ' + (wu.when || 'today'), info: info('warmup'), min: u.imperial ? 32 : 0, max: u.imperial ? 248 : 120, yTicks: 6, yUnit: u.tempU, xLabels: xl, fill: false });
}

/* ---------- Engine (per cylinder) ---------- */

/** The per-cylinder views this car has, in order: misfires, rough running, ignition angle (petrol only). */
const CYL_VIEWS = [['misfire', 'Misfires'], ['rough', 'Rough running'], ['ignition', 'Ignition']];
const CYL_FMT = {
    // every value says what it is measured in (owner, 2026-11-27 00:02 and 00:04): the unit is in the title too
    misfire: { label: 'Misfires per cylinder (count)', lo: 0, hi: 40, unit: 'misfires', unitLong: 'count since cleared', means: 'times it did not fire, since cleared', decimals: 0, info: 'misfire' },
    rough: { label: 'Rough running per cylinder (rad/s²)', lo: -6, hi: 6, mid: 0, unit: 'rad/s²', unitLong: 'rad/s², 0 is even', means: 'how unevenly it turns the crank, 0 is even', decimals: 1, info: 'rough' },
    ignition: { label: 'Ignition angle per cylinder (° before top dead centre)', lo: -10, hi: 40, mid: 0, unit: '° BTDC', unitLong: '° before top dead centre', means: 'when the spark comes, ° before the top', short: '°', decimals: 1, info: 'ignition' },
};
/** "The engine unit (DME) stopped answering", from lib/live.js unitName (T51). */
function quietWords(name) { const s = String(name); return s.charAt(0).toUpperCase() + s.slice(1) + ' stopped answering'; }
function engine(cv, S, V, A, t) {
    const cp = S.caps, p = S.engine || E.profile({}), ev = S.eng || {}, cyl = ev.cyl || {};
    // the standard monitors' counts (monitors.js) where the unit has no counter of BMW's own
    const byDrive = !!(cp && cp.misfire !== true && cp.misfireWay);
    const views = CYL_VIEWS.filter((k) => (M.has(cp, k[0]) || (k[0] === 'misfire' && byDrive)) && (k[0] !== 'ignition' || p.ignition));
    const right = [];
    if (M.has(cp, 'knock') && p.knock) right.push({ label: 'Knock control', value: ev.knock, decimals: 1, unit: '° crank', sub: ev.knock == null ? 'not read yet' : Math.abs(ev.knock) < 0.5 ? 'no timing pulled back' : 'timing pulled back, average', color: ev.knock == null ? 'dim' : Math.abs(ev.knock) < 2 ? 'ok' : 'warm', info: 'knock' });
    if (M.has(cp, 'vanos')) right.push({ label: 'VANOS · Впуск', value: ev.vanosIn, decimals: 1, unit: '° crank', sub: ev.vanosEx == null ? 'intake camshaft' : 'Выпуск ' + ev.vanosEx.toFixed(1).replace('.', ',') + '°', color: 'dim', info: 'vanos' });
    if (M.has(cp, 'lambda')) right.push({ label: 'Lambda', value: ev.lambda, decimals: 3, unit: '', sub: ev.lambda == null ? 'not read yet' : p.diesel ? 'lean, as a diesel runs' : Math.abs(ev.lambda - 1) < 0.03 ? 'right at 1: clean burn' : ev.lambda < 1 ? 'rich: more fuel (full load, cooling)' : 'lean', color: 'ok', info: 'lambda' });
    const railOnly = M.has(cp, 'rail') && right.length === 0;
    // the rail in the driver's Units (bar or psi, lib/units.js); every limit stays in bar
    const u = UNITS.of((S.values || {}).units), rp = (b) => Math.round(u.press(b));
    if (M.has(cp, 'rail') && !railOnly) right.push({ label: 'Fuel rail pressure', value: u.press(ev.rail), decimals: 0, unit: u.pressU, sub: 'Ориентир ' + rp(E.railRange(p, ev.rail)[0]) + '–' + rp(E.railRange(p, ev.rail)[1]) + (u.psi ? ' psi' : ' бар'), color: 'dim', info: 'rail' });
    const hasRight = right.length || railOnly;
    if (!views.length && !hasRight) {
        // the engine unit has not answered yet: say so, never a blank page (owner 2026-11-27 12:01: it did nothing on tap)
        UI.card(cv, X0, TOP, X1 - X0, UI.hh(), 'Engine', { info: info('knock') });
        cv.text(S.engineQuiet ? quietWords(S.engineQuiet) : 'Waiting for the engine unit', X0 + 24, TOP + 92, 24, S.engineQuiet ? C.amber : C.text, { font: 'bold', literal: true });
        UI.wrap(cv, 'Health asks it with the engine running, while Health is open, and again every minute. ' +
            'Misfires, rough running, ignition per cylinder, knock control, VANOS, lambda and the fuel rail show here as soon as it answers. ' +
            'If nothing comes, this engine unit does not give these values to Health.', 18, X1 - X0 - 48).forEach((ln, i) => cv.text(ln, X0 + 24, TOP + 132 + i * 26, 18, C.dim, { literal: true }));
        return;
    }
    // On the short screen four stacked stats lose their captions. Reserve a 2 x 2 grid instead.
    const grid = right.length > 2 && UI.hh() < 370;
    const lw = views.length ? (hasRight ? X1 - X0 - (grid ? 562 : 354) : X1 - X0) : 0;
    const rx = X0 + (lw ? lw + 14 : 0), rw = X1 - rx;
    if (views.length) {
        // one value at a time, as a bar per cylinder (owner 2026-12-11: with more cylinders the bands of numbers were
        // crowded and the driver could not tell what he was looking at): a choice of the value at the top, one line of
        // what stands out, then the cylinders as the engine has them (bank by bank), the normal band shaded behind them
        const H = UI.hh(), kind = views.some((vw) => vw[0] === V.cyl) ? V.cyl : views[0][0], f = CYL_FMT[kind], vals = cyl[kind] || {};
        UI.card(cv, X0, TOP, lw, H, 'Per cylinder', { info: info(f.info) });
        if (views.length > 1) UI.segmented(cv, X0 + lw - 64, TOP + 34, views, kind, A.cyl, 'cylview');
        const banks = E.cylinderBanks(p), nums = [].concat.apply([], banks.map((b) => b.cylinders)), n = Math.max(1, nums.length);
        const rank = { dim: 0, ok: 1, warm: 2, bad: 3 }, worst = {}, why = {};
        // what is normal for this engine's misfire counters (I55): an estimate per family, none when the family is not known
        const norm = byDrive ? M.DRIVE_NORM : M.misfireNorm(p), normOf = (k) => (k === 'misfire' ? norm : null);
        views.forEach((vw) => {
            const k = vw[0], vs = cyl[k] || {};
            nums.forEach((c) => {
                const st = M.cylStatus(k, vs[c], vs, normOf(k));
                if ((rank[st] || 0) > (rank[worst[c]] || 0)) worst[c] = st;
                if (st === 'warm' || st === 'bad') (why[c] = why[c] || []).push(k === 'misfire' ? 'пропусков ' + vs[c] : k === 'rough' ? 'неровная работа' : 'поздняя искра');
            });
        });
        // what stands out, over every value (not only the one shown), so nothing hides behind the choice
        const odd = nums.filter((c) => why[c]);
        const say = S.engineQuiet ? quietWords(S.engineQuiet) + ': Health asks it again. These are the last values it gave.'
            : !Object.keys(worst).some((c) => worst[c] !== 'dim') ? 'Not read yet: the values come once the engine runs.'
            : !odd.length ? 'All cylinders in step: none fires, turns or sparks differently from the others.'
            : odd.slice(0, 3).map((c) => 'Цил. ' + c + ' — ' + why[c].join(', ')).join(' · ');
        UI.fitText(cv, say, X0 + 24, TOP + 84, 17, odd.length || S.engineQuiet ? C.amber : C.green, { font: 'bold', literal: true }, lw - 48);
        // the chart: a gutter for the scale at the left, then a slot per cylinder, the banks apart
        const all = nums.map((c) => vals[c]).filter((v) => typeof v === 'number');
        const mean = all.length ? all.reduce((a, b) => a + b, 0) / all.length : 0;
        const shown = (v) => (v == null ? null : kind === 'ignition' ? v - mean : v);       // the ignition angle against the others
        const big = Math.max.apply(null, all.map((v) => Math.abs(shown(v))).concat([0]));
        const lo = kind === 'misfire' ? 0 : -Math.max(kind === 'rough' ? 6 : 8, Math.ceil(big * 1.15));
        const hi = kind === 'misfire' ? Math.max(byDrive ? 120 : 10, norm ? norm.max * 3 : 0, Math.ceil(big * 1.15)) : -lo;
        const band = kind === 'misfire' ? (norm ? [0, norm.max] : null) : kind === 'rough' ? [-2, 2] : [-3, 3];
        const gx = X0 + 24, gw = 92, cx0 = gx + gw, cx1 = X0 + lw - 24, gapB = banks.length > 1 ? 44 : 0;
        const slot = (cx1 - cx0 - gapB) / n, cxOf = (i) => cx0 + i * slot + (banks.length > 1 && i >= banks[0].cylinders.length ? gapB : 0) + slot / 2;
        const ct = TOP + 136, cb = TOP + H - (banks.length > 1 ? 92 : 56), yOf = (q) => cb - (cb - ct) * Math.max(0, Math.min(1, (q - lo) / (hi - lo))), base = yOf(lo < 0 ? 0 : lo);
        if (band) cv.roundRect(cx0 - 8, yOf(band[1]), cx1 - cx0 + 16, Math.max(2, yOf(band[0]) - yOf(band[1])), 6, UI.withAlpha(C.green, 0.1));
        cv.fillRect(cx0 - 8, Math.round(base), cx1 - cx0 + 16, 1, UI.ink(70));
        // the scale: its top, its zero (or the others' average) and its bottom, each in the value's unit
        const fmt = (q) => (q > 0 && lo < 0 ? '+' : '') + q.toFixed(kind === 'misfire' ? 0 : 1);
        const unitS = kind === 'misfire' ? (byDrive ? 'this drive' : 'since cleared') : f.unit;
        cv.text(fmt(hi), gx, ct + 6, 14, C.dim, { font: 'num', literal: true });
        cv.text(kind === 'ignition' ? 'average' : kind === 'rough' ? '0 even' : '0', gx, base + 5, 14, C.dim, { literal: true });
        if (kind === 'ignition') cv.text(mean.toFixed(1) + ' °', gx, base + 23, 14, C.dim, { font: 'num', literal: true });
        if (lo < 0) cv.text(fmt(lo), gx, cb + 6, 14, C.dim, { font: 'num', literal: true });
        const bw = Math.min(54, slot * 0.56), vs = n > 8 ? 15 : 18;
        nums.forEach((c, i) => {
            const cx = cxOf(i), v = vals[c], q = shown(v), st = M.cylStatus(kind, v, vals, normOf(kind));
            const col = st === 'bad' ? C.red : st === 'warm' ? C.amber : st === 'ok' ? UI.withAlpha(C.green, 0.7) : C.dim;
            if (q != null) {
                const h = UI.glide('hcyl|' + kind + '|' + c, yOf(q) - base, null, 10), y0 = Math.min(base, base + h), bh = Math.max(3, Math.abs(h));
                cv.roundRect(cx - bw / 2, h < 0 ? base - bh : y0, bw, bh, Math.min(6, bw / 4), col);
            }
            // the value at the end of its bar, in its unit (the angle itself, not the difference)
            const vy = q == null ? base - 10 : q >= 0 ? yOf(q) - 10 : yOf(q) + 22;
            cv.text(v == null ? '--' : v.toFixed(f.decimals) + (f.short || ''), cx, Math.max(ct - 4, Math.min(cb + 22, vy)), vs, v == null ? C.dim : st === 'warm' ? C.amber : st === 'bad' ? C.red : C.text, { font: 'num', align: 'center', literal: true });
            cv.text(String(c), cx, cb + 40, vs, st === 'warm' || st === 'bad' ? (st === 'bad' ? C.red : C.amber) : C.text, { font: 'bold', align: 'center', literal: true });
            if (cv.target) cv.target(cx - slot / 2, ct - 20, slot, cb - ct + 70, () => A.cylPick && A.cylPick(c), 'cyl|' + c, 10);
        });
        // the banks, named under their cylinders
        if (banks.length > 1) banks.forEach((b, k) => {
            const i0 = nums.indexOf(b.cylinders[0]), i1 = nums.indexOf(b.cylinders[b.cylinders.length - 1]), a = cxOf(i0) - slot / 2 + 6, z = cxOf(i1) + slot / 2 - 6;
            cv.fillRect(a, cb + 52, z - a, 1, UI.ink(50));
            cv.text('Ряд ' + b.bank, (a + z) / 2, cb + 72, 14, C.dim, { align: 'center', literal: true });
        });
        // what the value is, in words, and what the shaded band means
        const words = (kind === 'misfire' ? 'Misfires, ' + M.misfireNormWords(norm) : kind === 'rough' ? 'Rough running in ' + f.unitLong + ', within 2 is normal' : 'Ignition angle in ' + f.unitLong + ', bars against the average')
            + (band ? '. The shaded band is normal.' : '.');
        UI.fitText(cv, words, X0 + 24, TOP + 112, 14, C.dim, { literal: true }, lw - 48);
    }
    if (railOnly) {
        UI.card(cv, rx, TOP, rw, UI.hh(), 'Fuel rail pressure', { info: info('rail') });
        const railTop = E.limits(p, (k) => S.values && S.values[k], { rail: ev.rail }).rail, diesel = p.diesel || E.railRange(p, ev.rail) === E.RAIL.diesel;
        UI.ring(cv, rx + rw / 2, TOP + 210, 110, { value: u.press(ev.rail), min: 0, max: u.press(railTop), decimals: 0, unit: u.pressU, color: 'ok',
            scale: { step: (p.diesel ? 500 : 50) * (u.psi ? 10 : 1) } });
        cv.text((diesel ? 'common rail' : 'direct injection') + ': scale to ' + rp(railTop) + ' ' + u.pressU, rx + rw / 2, TOP + 378, 15, C.dim, { align: 'center', literal: true });
        return;
    }
    if (!right.length) return;
    // two columns only where a card stays wide enough for its label and value
    const cols = right.length > 2 && rw >= 540 ? 2 : 1, rows = Math.ceil(right.length / cols), gap = 14;
    const cw = (rw - gap * (cols - 1)) / cols, ch = (UI.hh() - gap * (rows - 1)) / rows;
    right.forEach((c, i) => {
        const x = rx + (i % cols) * (cw + gap), y = TOP + Math.floor(i / cols) * (ch + gap);
        UI.stat(cv, x, y, cw, ch, { label: c.label, value: c.value, decimals: c.decimals, unit: c.unit, sub: c.sub, color: S.engineQuiet || c.value == null ? 'dim' : c.color, info: info(c.info) });
    });
}

/* ---------- Drive check (T35) ---------- */

const DC_GROUPS = [['engine', 'Engine'], ['fuel', 'Fuel and air'], ['electric', 'Electrics'], ['cooling', 'Cooling'], ['mechanics', 'Mechanics']];
// read when drawn: the palette changes in place with the theme
const dcCol = (s) => ({ ok: C.green, watch: C.amber, out: C.red, nodata: C.dead })[s];
/**
 * What must agree, checked while the car drives (owner, 2026-11-27 02:44 and 02:49): left, every check in its group
 * with a dot (green in step, amber seen once or twice, red out of step, grey not reported by this car); right, what
 * was found, in words with its evidence, and the drives before.
 */
function driveCheck(cv, S, V, A, t) {
    const d = S.dc || { checks: [], findings: [], drives: [] }, lw = UI.pw(1000), top = TOP;
    UI.card(cv, X0, top, lw, UI.hh(), 'Drive check: what must agree', { info: info('driveCheck') });
    const head = d.readings ? (d.driving ? 'This drive: ' : 'Last drive: ') + d.minutes + ' min, ' + d.readings + ' readings, compared in like conditions'
        : 'Starts when the engine runs, while Health is open: reads only, nothing is sent';
    cv.text(head, X0 + 24, top + 62, 15, C.dim, { literal: true });
    const gw = (lw - 48) / DC_GROUPS.length, gy = top + 80;
    DC_GROUPS.forEach((g, i) => {
        const gx = X0 + 24 + i * gw, rows = d.checks.filter((c) => c.group === g[0]);
        const worst = rows.some((c) => c.state === 'out') ? 'out' : rows.some((c) => c.state === 'watch') ? 'watch' : rows.some((c) => c.state === 'ok') ? 'ok' : 'nodata';
        cv.roundRect(gx, gy, gw - 14, 34, 17, worst === 'out' ? [255, 70, 60, 50] : worst === 'watch' ? [255, 176, 0, 40] : worst === 'ok' ? [70, 210, 130, 32] : C.row);
        cv.text(g[1], gx + 16, gy + 23, 16, worst === 'nodata' ? C.dim : C.text, { font: 'bold', literal: true });
        cv.circle(gx + gw - 34, gy + 17, 6, dcCol(worst));
        let y = gy + 58;
        rows.forEach((c) => {
            const ls = UI.wrap(cv, c.label, 14, gw - 36);
            cv.circle(gx + 8, y - 5, 5, dcCol(c.state));
            ls.forEach((ln, j) => cv.text(ln, gx + 22, y + j * 19, 14, c.state === 'nodata' ? C.dim : c.state === 'out' ? C.red : C.text, { literal: true }));
            y += ls.length * 19 + 9;
        });
    });
    // what was found, and the drives before
    const rx = X0 + lw + 14, rw = X1 - rx;
    UI.card(cv, rx, top, rw, UI.hh(), 'Found', { info: info('driveFound') });
    let y = top + 60;
    // each unit Health reads from, in a plain sentence: answers in time, values that make sense (T55)
    (d.units || []).slice(0, 3).forEach((u) => {
        const lines = UI.wrap(cv, u.words, 15, rw - 84).slice(0, 3);
        cv.circle(rx + 26, y + 9, 6, u.state === 'out' ? C.red : u.state === 'watch' ? C.amber : C.green);
        lines.forEach((ln, j) => cv.text(ln, rx + 42, y + 14 + j * 20, 15, u.state === 'ok' ? C.dim : C.text, { literal: true }));
        y += lines.length * 20 + 16;
    });
    if (!d.findings.length) {
        cv.text(d.readings ? 'Nothing out of step' : 'Nothing yet', rx + 20, y + 14, 22, d.readings ? C.green : C.dim, { font: 'bold', literal: true });
        y += 40;
    }
    d.findings.slice(0, 3).forEach((f) => {
        const lines = UI.wrap(cv, f.words, 16, rw - 84);   // room for the bold first line
        cv.circle(rx + 26, y + 10, 6, C.red);
        lines.forEach((ln, j) => cv.text(ln, rx + 42, y + 15 + j * 21, 16, C.text, { font: j ? null : 'bold', literal: true }));
        cv.text(f.evidence, rx + 42, y + 17 + lines.length * 21, 13, C.amber, { literal: true });
        y += lines.length * 21 + 38;
    });
    const dr = (d.drives || []).slice(0, Math.max(0, Math.floor((top + UI.hh() - 20 - y - 30) / 24)));
    if (dr.length) {
        cv.text('Drives before', rx + 20, y + 14, 14, C.dim, { literal: true });
        dr.forEach((q, i) => {
            const yy = y + 40 + i * 24;
            cv.text(M.ago(q.at, S.at) + ', ' + q.minutes + ' min', rx + 20, yy, 14, C.text, { literal: true });
            cv.text(q.findings.length ? q.findings.length + (q.findings.length === 1 ? ' finding' : ' findings') : 'all in step', rx + rw - 20, yy, 14, q.findings.length ? C.amber : C.green, { align: 'right', literal: true });
        });
    }
}

/* ---------- Misfires: every one seen, over many drives (misfires.js) ---------- */

const gearWord = (g) => (g == null ? null : g > 0 ? 'gear ' + g : g < 0 ? 'reverse' : null);
/** What the engine was doing: '4 210 rpm, 78 % load, gear 3, 92 °C'. */
function misfireAt(e, U) {
    if (e.away) return 'while Health was closed';
    const b = [];
    if (e.rpm != null) b.push(String(e.rpm).replace(/(\d)(\d{3})$/, '$1 $2') + ' rpm');
    if (e.load != null) b.push(e.load + ' % load');
    if (gearWord(e.gear)) b.push(gearWord(e.gear));
    if (e.coolant != null) b.push('coolant ' + Math.round(U.temp(e.coolant)) + ' ' + U.tempU);
    return b.join(', ') || 'conditions not known';
}
/* ---------- Events: what happened to the engine, one after the other (owner 2026-12-11) ---------- */

const EV_KIND = { misfire: 'Misfire', knock: 'Knock control', lean: 'Running lean', rich: 'Running rich', rough: 'Rough running', rail: 'Fuel rail low', hot: 'Running hot' };
/** An event's title: 'Misfire, cylinder 3, 2 times'. */
function eventTitle(e) {
    return (EV_KIND[e.kind] || e.kind) + (e.cyl ? ', cylinder ' + e.cyl : '') + (e.n > 1 ? ', ' + e.n + ' times' : '') +
        (e.kind === 'knock' && e.at && e.at.knock != null ? ', ' + e.at.knock.toFixed(1) + ' ° back' : '');
}
function eventsPage(cv, S, V, A, t) {
    const U = UNITS.of((S.values || {}).units), list = S.events || [], H = UI.hh(), lw = UI.pw(600);
    // the list, newest first: a mark in the colour of how bad it was, what, when, and the revs, load and gear of that moment
    UI.card(cv, X0, TOP, lw, H, 'What happened, newest first', { info: info('events') });
    // under the list, what the misfires of the last 90 days have in common (misfires.js), when there were any
    const mp = (S.misfires || []).length ? MF.pattern(S.misfires, S.at) : null, foot = mp ? 58 : 0;
    const per = Math.max(1, Math.floor((H - 64 - foot) / 64)), more = list.length > per, rows = more ? per - 1 : per;
    const off = Math.max(0, Math.min(V.evOff || 0, Math.max(0, list.length - rows))), sel = Math.max(off, Math.min(list.length - 1, V.evSel || 0));
    if (!list.length) UI.wrap(cv, 'Nothing yet. While Health is open and the car drives, every misfire, knock and lean or rich moment is kept here with the values of that moment.', 17, lw - 48).forEach((ln, i) => cv.text(ln, X0 + 24, TOP + 92 + i * 25, 17, C.dim, { literal: true }));
    const shown = list.slice(off, off + rows);
    shown.forEach((e, k) => {
        const i = off + k, y = TOP + 58 + k * 64, on = i === sel, col = e.level === 'bad' ? C.red : C.amber;
        if (on) cv.roundRect(X0 + 12, y - 4, lw - 24, 60, 10, UI.ink(16));
        cv.circle(X0 + 32, y + 15, 6, col);
        if (k < shown.length - 1) cv.line(X0 + 32, y + 27, X0 + 32, y + 66, 2, UI.ink(40));
        UI.fitText(cv, eventTitle(e), X0 + 50, y + 20, 18, C.text, { font: 'bold', literal: true }, lw - 230);
        cv.text(M.ago(e.t, S.at) + ', ' + UI.T.hhmm(e.t), X0 + lw - 28, y + 20, 15, C.dim, { align: 'right', literal: true });
        UI.fitText(cv, misfireAt(e.at || {}, U), X0 + 50, y + 43, 15, C.dim, { literal: true }, lw - 90);
        if (cv.target) cv.target(X0 + 12, y - 4, lw - 24, 60, () => A.evSel(i), 'hev|' + i, 10);
    });
    if (more) {
        const by = TOP + 58 + rows * 64 + 4;
        if (off > 0) UI.button(cv, X0 + 20, by, 'Newer', () => A.events(Math.max(0, off - rows)), { key: 'hevnew' });
        if (off + rows < list.length) UI.button(cv, X0 + lw - 130, by, 'Older', () => A.events(off + rows), { key: 'hevold' });
    }
    if (mp) {
        cv.fillRect(X0 + 20, TOP + H - foot, lw - 40, 1, UI.ink(30));
        UI.wrap(cv, 'Misfires, 90 days: ' + mp.total + (mp.cyl ? '. ' + mp.words : '. ' + mp.words.charAt(0).toLowerCase() + mp.words.slice(1)), 14, lw - 48).slice(0, 2)
            .forEach((ln, i) => cv.text(ln, X0 + 24, TOP + H - foot + 22 + i * 19, 14, mp.cyl ? C.amber : C.dim, { literal: true }));
    }
    const e = list[sel], rx = X0 + lw + 14, rw = X1 - rx;
    UI.card(cv, rx, TOP, rw, H, e ? eventTitle(e) : 'The moment', { info: info('events') });
    if (!e) return;
    const a = e.at || {};
    // the values of that moment, each in its unit
    const cells = [['Revs', a.rpm, 0, 'rpm'], ['Load', a.load, 0, '%'], ['Gear', a.gear, 0, ''], ['Speed', a.speed == null ? null : U.speed ? U.speed(a.speed) : a.speed, 0, U.speedU || 'km/h'],
        ['Coolant', a.coolant == null ? null : U.temp(a.coolant), 0, U.tempU], ['Knock', a.knock, 1, '° back'], ['Lambda', a.lambda, 2, ''],
        ['Fuel rail', a.rail == null ? null : U.press(a.rail), 0, U.pressU], ['Boost', a.boost == null ? null : U.press(a.boost), 1, U.pressU], ['Intake air', a.intake == null ? null : U.temp(a.intake), 0, U.tempU]]
        .filter((c) => c[1] != null);
    const cols = 5, cw = (rw - 40) / cols;
    cells.forEach((c, i) => {
        const x = rx + 20 + (i % cols) * cw, y = TOP + 70 + Math.floor(i / cols) * 58;
        cv.text(c[0], x, y, 13, C.dim, { literal: true });
        const vw = cv.text(String(c[1].toFixed ? c[1].toFixed(c[2]) : c[1]).replace(/(\d)(\d{3})$/, '$1 $2'), x, y + 26, 22, C.text, { font: 'num', literal: true });
        if (c[3]) cv.text(c[3], x + vw + 5, y + 26, 13, C.dim, { literal: true });
    });
    // what led to it: the 20 s before, revs and load (and knock or lambda when that was the event), the moment at the right
    const b = e.before || [], gx = rx + 20, gw = rw - 40, gy = TOP + 252, gh = Math.max(90, TOP + H - 46 - gy);
    cv.text('What led to it, the 20 s before', gx, gy - 14, 15, C.text, { font: 'bold', literal: true });
    cv.fillRect(gx, gy + gh, gw, 1, UI.ink(50));
    const third = e.kind === 'knock' || (b[0] && b[0].knock != null) ? ['knock', 'Knock, ° back', 0, 6, C.amber] : b[0] && b[0].lambda != null ? ['lambda', 'Lambda', 0.85, 1.15, C.amber] : null;
    const lines = [['rpm', 'Revs', 0, 7000, C.text], ['load', 'Load', 0, 100, C.blue]].concat(third ? [third] : []);
    const X = (dt) => gx + gw * (dt + 20) / 20;
    lines.forEach((ln) => {
        const pts = b.filter((s) => s[ln[0]] != null).map((s) => [X(s.dt), gy + gh - gh * Math.max(0, Math.min(1, (s[ln[0]] - ln[2]) / (ln[3] - ln[2])))]);
        if (pts.length > 1) cv.polyline(pts, 3, ln[4]);
    });
    cv.fillRect(Math.round(X(0)) - 1, gy - 2, 2, gh + 4, e.level === 'bad' ? C.red : C.amber);
    cv.text('-20 s', gx, gy + gh + 18, 13, C.dim, { literal: true });
    cv.text('-10 s', X(-10), gy + gh + 18, 13, C.dim, { align: 'center', literal: true });
    cv.text('the moment', X(0), gy + gh + 18, 13, e.level === 'bad' ? C.red : C.amber, { align: 'right', literal: true });
    // the legend; what Health makes of it, in words, sits above the chart
    let lx = gx + 270;
    lines.forEach((ln) => { cv.roundRect(lx, gy - 21, 14, 4, 2, ln[4]); const w = cv.text(ln[1], lx + 20, gy - 14, 13, C.dim, { literal: true }); lx += 20 + w + 22; });
    UI.wrap(cv, e.words || '', 16, rw - 40).slice(0, 2).forEach((ln, i) => cv.text(ln, rx + 20, TOP + 186 + i * 22, 16, e.level === 'bad' ? C.amber : C.text, { literal: true }));
    void t;
}

/* ---------- History ---------- */

function history(cv, S, V, A, t) {
    const lw = UI.pw(1000), wk = M.weekly(S.scores || [], S.at, 12);
    UI.chart(cv, X0, TOP, lw, UI.hh(), [{ name: '', color: 'ok', values: wk.some((v) => v != null) ? wk : [null, null] }],
        { label: 'Health score, last 12 weeks', info: info('hist'), min: 60, max: 100, yTicks: 4, yUnit: 'pts', xLabels: ['-12 w', '-9 w', '-6 w', '-3 w', 'now'] });
    const rx = X0 + lw + 14, rw = X1 - rx;
    UI.card(cv, rx, TOP, rw, UI.hh(), 'What changed', { info: info('changes') });
    const ch = (S.changes || []).slice(0, 4);
    ch.forEach((c, i) => {
        const yy = TOP + 62 + i * 74;
        cv.circle(rx + 26, yy + 8, 6, col(c.kind));
        if (i < ch.length - 1) cv.line(rx + 26, yy + 22, rx + 26, yy + 62, 2, C.hair);
        cv.text(M.ago(c.t, S.at), rx + 48, yy + 13, 15, C.dim, { literal: true });
        UI.fitText(cv, c.text, rx + 48, yy + 40, 19, C.text, { literal: true }, rw - 70);
    });
    if (!ch.length) cv.text('Nothing yet: changes show here as they happen.', rx + 20, TOP + 80, 17, C.dim, { literal: true });
    const first = wk.filter((v) => v != null)[0], last = wk.filter((v) => v != null).pop();
    if (first != null && last != null) {
        const d = Math.round(last - first);
        const why = d < -1 ? 'Slowly down ' + -d + ' points in 12 weeks' + (S.downBecause ? ': ' + S.downBecause : '.') : d > 1 ? 'Up ' + d + ' points in 12 weeks.' : 'Steady over 12 weeks.';
        UI.wrap(cv, why, 15, rw - 40).forEach((ln, i, a) => cv.text(ln, rx + 20, TOP + 378 - (a.length - 1 - i) * 21, 15, C.dim, { literal: true }));
    }
}

/* ---------- Share ---------- */

let qrCache = { text: null, q: null };
function share(cv, S, V, A, t) {
    const lw = UI.pw(560);
    UI.card(cv, X0, TOP, lw, UI.hh(), 'Scan with your phone', { info: info('qr') });
    const text = S.report || '';
    if (qrCache.text !== text) {
        let q = null;
        try { q = QR.encode(Buffer.from(text, 'utf8'), { ecl: 'L' }); } catch (e) { q = null; }
        qrCache = { text: text, q: q };
    }
    const q = qrCache.q, box = 320, bx = X0 + (lw - box) / 2, by = TOP + 52;
    cv.roundRect(bx, by, box, box, 18, '#f0f0f0');
    if (q) {
        const m = Math.floor((box - 36) / q.size), ox = bx + Math.floor((box - m * q.size) / 2), oy = by + Math.floor((box - m * q.size) / 2);
        // one rectangle per run of dark modules in a row: far fewer draw calls than one per module
        for (let yy = 0; yy < q.size; yy++) {
            let run = -1;
            for (let xx = 0; xx <= q.size; xx++) {
                const dark = xx < q.size && q.get(xx, yy);
                if (dark && run < 0) run = xx;
                if (!dark && run >= 0) { cv.fillRect(ox + run * m, oy + yy * m, (xx - run) * m, m, '#141414'); run = -1; }
            }
        }
    }
    const rx = X0 + lw + 14, rw = X1 - rx;
    UI.card(cv, rx, TOP, rw, UI.hh(), 'What the report says', { info: info('qr') });
    const lines = text.split('\n').slice(1);
    // the head unit's own address for SSH users: on screen only, never in the report or its QR code (T551, Q62)
    const ipLine = NetIp.line(S.ip);
    // the report's lines share the room above the notes at the bottom: closer together when there are many
    const last = TOP + (ipLine ? 322 : 340), step = lines.length > 1 ? Math.min(30, Math.floor((last - (TOP + 66)) / (lines.length - 1))) : 30;
    lines.forEach((ln, i) => UI.fitText(cv, ln, rx + 20, TOP + 66 + i * step, step < 24 ? 15 : 17, C.text, { literal: true }, rw - 40));
    if (ipLine) UI.fitText(cv, ipLine + ' (on screen only, not in the report)', rx + 20, TOP + 346, 15, C.dim, { literal: true }, rw - 40);
    cv.text(S.savedText || 'Plain text: any phone camera reads it, no app needed. Show it to your mechanic.', rx + 20, TOP + 370, 16, C.dim, { literal: true });
}

/* ---------- How to use, Settings ---------- */

let topics = null;
function helpTopics() {
    if (!topics) topics = T.TOPICS.map((tp) => Object.assign({}, tp, { draw: artFor(tp.art, { art: tp.art }) })).concat([UI.DEMO_TOPIC, UI.REPORT_TOPIC, UI.DATA_TOPIC]);
    return topics;
}

/** Health's own Settings rows (after the Display block, which is the same in every app). */
const APP_ROWS = [
    { key: 'nightly', label: 'Nightly battery check', hint: 'Reads the 12 V resting voltage after the car sleeps', type: 'choice', default: 'on', options: [['on', 'On'], ['off', 'Off']] },
    { key: 'batteryWarn', label: 'Battery warning at', hint: 'Warn when resting voltage stays below', type: 'number', default: 12.4, steps: [11.8, 11.9, 12.0, 12.1, 12.2, 12.3, 12.4, 12.5, 12.6], decimals: 2, unit: 'V' },
    { key: 'tyreWarn', label: 'Tyre warning at', hint: 'Warn when a tyre is this much lower than the others', type: 'number', default: 0.1, steps: [0.05, 0.1, 0.15, 0.2, 0.25, 0.3], decimals: 2, unit: 'bar',
        // shown and stepped in psi when the Units say so, stored in bar (lib/units.js rowIn, T524)
        measure: 'press', shown: { decimals: 1 } },
    E.LIMIT_ROWS.railMax,
    // the one Units choice of every Garage app (lib/units.js, T52)
    UNITS.ROW,
    { key: 'intervals', label: 'Our intervals', hint: 'Oil, plugs, air filter, gearbox oil, coolant', type: 'choice', default: 'strict', options: [['strict', 'Strict'], ['car', 'As the car']] },
];

/** Health's settings rows this car has a use for. */
function appRowsFor(S) {
    const cp = S.caps;
    // Demo car only while the demo is on (D26): with the demo off the car's own engine is used
    return (S.demo ? [E.DEMO_ROW] : []).concat(APP_ROWS.filter((r) => (r.key === 'nightly' || r.key === 'batteryWarn' ? M.has(cp, 'volts') : r.key === 'tyreWarn' ? M.has(cp, 'tpms')
        : r.key === 'intervals' ? M.has(cp, 'speed') || M.has(cp, 'oilKm') || M.has(cp, 'plugKm') : true)));
}

/* ---------- one frame ---------- */

const PAGES = [overview, faults, battery, service, tyres, fluids, history, share, engine, driveCheck, eventsPage, chargingPage];

/** Records one frame of Health on cv. t: seconds (for the animations). */
function draw(cv, S, V, A, t) {
    setEngine(S.engine);
    if (V.mode === 'help') {
        UI.howToUse(cv, helpTopics(), V.helpSel || 0, t, { title: 'HEALTH RU', onSelect: A.helpTopic, onBack: A.back, onSettings: A.settings });
    } else if (V.mode === 'settings' && V.report && V.report.active()) {
        UI.reportPage(cv, V.report, t, { title: 'HEALTH RU', onHelp: () => { V.report.close(); A.help(); } });
    } else if (V.mode === 'settings') {
        UI.settingsPage(cv, appRowsFor(S), V.values || {}, A.setting, { title: 'HEALTH RU', appLabel: 'Health RU', onBack: A.back, onHelp: A.help,
            onReport: V.report ? () => V.report.open() : null, onLog: V.report ? () => V.report.openLog() : null });
    } else {
        if (!S.caps) S.caps = M.ALL_CAPS;
        if (!S.cards) S.cards = overviewCards(S);
        if (M.pagesFor(S.caps, S).indexOf(V.page) < 0) V.page = 0;
        if (V.page === 1 && V.mem && !memsFor(S).some((m) => m[0] === V.mem)) V.mem = 'fault';
        frame(cv, S, V, A);
        PAGES[V.page || 0](cv, S, V, A, t);
    }
    if (V.dialog) UI.dialog(cv, V.dialog.d, t, { a: V.dialog.a == null ? 1 : V.dialog.a });
    UI.overlay(cv, t);
}

module.exports = { draw, TABS, APP_ROWS, appRowsFor, overviewCards, addPartBody, clearDialog, clearedText, info, helpTopics, MEMS };
