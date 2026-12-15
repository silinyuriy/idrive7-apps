// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * Paget96 Garage UI - the one look every Garage app uses (owner, 2026-11-26, layout B "top tabs").
 * Reference picture: docs/design/ui-B-toptabs.png. Rules: docs/DESIGN.md.
 *
 * Built only on upstream's kit (canvas.js / record.js / gauges.js), so it draws through the same
 * frame surface (a record.js Recorder): the GPU renderer at 60 fps, or the software canvas.
 * The renderer has no blur, so a glow is a halo of stacked shapes with falling alpha. Everything
 * that does not change from frame to frame (glass cards, labels, the tab bar, the title, the ring's
 * track) is recorded once as a cached layer (gauges.layer), as the kit's own widgets do; a frame
 * only records the numbers, the sparklines and the ring's value arc.
 *
 * Node 8: no optional chaining, no object spread, no class fields.
 *
 * In an app this file ships as garage_ui.js beside main.js (tools/build.py puts it there):
 *     const UI = require('./garage_ui');
 *     UI.background(cv); UI.title(cv, 'RACE DAY'); UI.tabs(cv, ['Now', 'Runs'], page, { onSelect });
 *     UI.header(cv, { status: 'LIVE', onHelp, onSettings });
 *
 * Every end is round (owner, 2026-11-26): arcs and rings with round caps, bars as pills, every line a
 * smoothed curve with round caps and joins. No square ends anywhere.
 *
 * Nothing jumps (owner, 2026-11-26 17:48): numbers, rings and bars glide, charts slide as samples arrive, the
 * tab pill and the controls slide, the info popup fades and scales in and out, all time based for 60 fps.
 * Every chart shows its values (axes, ranges, scales); every card can carry an (i) that opens an info popup;
 * the How to use and Settings pages are drawn here so they are the same in every app (docs/DESIGN.md).
 */
function kit(name) {
    try { return require('./kit/' + name); }                                 // inside a built app
    catch (e) { return require('../kit/runtime/' + name); }     // in the Paget96 Garage repo (demo, tests)
}
const G = kit('gauges');
// the car's time of day (the head unit keeps UTC): lib/cartime.js, shipped as garage_time.js
const T = (function () { try { return require('./garage_time'); } catch (e) { return require('./cartime'); } })();
const PAINT = (function () { try { return require('./garage_paints'); } catch (e) { return require('./paints'); } })();
const { withAlpha, mix } = kit('canvas');
// our renderer first, then the kit's (lib/render.js); a copy of this file without it beside (a test) draws as before
const R = (function () {
    const tryReq = (n) => { try { return require(n); } catch (e) { if (e && e.code === 'MODULE_NOT_FOUND' && String(e.message).indexOf(n) >= 0) return null; throw e; } };
    return tryReq('./garage_render') || tryReq('./render');
})();

/*
 * Size (owner, 2026-11-27 12:01 and 12:02: "sve je jako sitno ... sve mora da scale up", in every app). The kit places a
 * 1600 x 520 page (RW x RH) about one to one on the iDrive 7 screen. Every page is drawn bigger by ZOOM through a
 * zoomed canvas (zoom()): the apps lay out on W x H logical px (W = RW / ZOOM), and every coordinate, length and text
 * size is multiplied on its way into the kit's recorder. With the side menu the zoom is anchored at the top of what
 * the screen shows (RAIL_TOP), so the page still starts right under the status strip. GARAGE_ZOOM overrides it (1: the
 * old size, for comparing).
 */
let ZOOM = Number(process.env.GARAGE_ZOOM) > 0 ? Number(process.env.GARAGE_ZOOM) : 1.2;
const RW = 1600, RH = 520;
let W = Math.round(RW / ZOOM);
const H = RH;
/**
 * An app's own size (owner 2026-11-27 22:20: big enough to read from the seat, fewer things on a page): called by the
 * app's view module before it reads UI.W. GARAGE_ZOOM still wins (for comparing).
 */
function setZoom(k) {
    if (Number(process.env.GARAGE_ZOOM) > 0 || !(k > 0)) return;
    ZOOM = k; W = Math.round(RW / ZOOM);
    module.exports.ZOOM = ZOOM; module.exports.W = W;
    try { if (look.bare) { look.bare.rail = Math.round(railSpan() * ZOOM); if (look.disp && typeof look.disp._place === 'function') look.disp._place(); } } catch (e) { /* no kit */ }
}
const HEAD_CY = 50;   // the header row's one centre line (owner, 17:17): tabs, pill and buttons sit on it
const TITLE_CY = 42;  // the app name 8 px higher, the clock under it (owner, 18:26)
const CLOCK_CY = 70;
const CONTENT_TOP = 112; // content starts under the header row and the tab dots
const MARGIN = 28;      // page margin: the title on the left, the Settings button and the content on the right

/*
 * The layout (owner, 2026-11-26 19:44: "aplikacije bi trebale da imaju opciju da li full screen koriste ili ne"): the kit's
 * "layout" setting, Full screen (the default: our picture covers the screen, so the header carries the app name and a
 * clock) or Standard (the car's own title strip with the app name and the car's clock, and the car's button bar; our
 * picture only in the image area between them). In Standard the header leaves out what the car already shows there:
 * no app name, no clock, and the tabs (or the back pill) start at the page margin. setLayout() is called by attach().
 */
const look = { standard: false };
// Preview of a new page and tile look (owner 2026-12-03 14:22: "ta pozadina jos uvek nema taj isti feel ... kartice
// ... glassy, kao zamuceno staklo"): GARAGE_STYLE=deep | blue picks it for the screenshot tools only, until chosen.
// D41 (owner 2026-12-03 18:58): `deep` is the look of every app; GARAGE_STYLE=blue or =old still shows the others.
look.style = (typeof process !== 'undefined' && process.env && process.env.GARAGE_STYLE) || 'night';   // owner 2026-12-11 02:47: "odluka je B", BMW's slate night look
if (look.style === 'old') look.style = '';
function setLayout(v) { look.standard = v === 'standard'; }
/** The side menu layout without a kit (offline pictures, tools/carframe.js): what attach() turns on in the car. */
function useRail(on) { look.rail = !!on; if (on) look.menu = true; }
/*
 * Room below the page (owner, 2026-11-26 21:20 and 21:29: the pages must fill the whole iDrive 7 screen under the
 * menu). In the header menu layout the kit gives the page cv.extra logical px below its 520 (display.js; reading it
 * places the page from the top of the area under the menu). header() reads it every frame; hh() is then the content
 * height (392 in the 1600 x 520 drawing, more on the car's screen) and bottom() the content's bottom edge.
 */
const room = { extra: 0 };
function readRoom(cv) {
    // zoomed: cv.extra is already in logical px and may be below 0 (the page shows less than 520 logical px)
    if (cv && cv.__zk) { room.extra = Math.floor(cv.extra) - (menuOn(cv) ? 4 : 0); return room.extra; }
    room.extra = menuOn(cv) && cv && cv.extra ? Math.max(0, Math.floor(cv.extra) - 4) : 0;
    return room.extra;
}
function hh() { return 392 + room.extra; }
function bottom() { return CONTENT_TOP + hh(); }
/**
 * The header menu (owner, 2026-11-26 20:41 and 20:42): the car's title strip (or the kit's header) is the only
 * navigation. It lists every page, How to use and Settings (MENU_EXTRA, after the app's pages); the page draws no tab
 * bar, no app name, no clock (the car's clock is top right) and no (?) or gear of its own. Settings is ours: every
 * screen has "settings": true, so the kit builds no SETTINGS state of its own. setMenu(false): the old look (previews).
 */
look.menu = process.env.GARAGE_MENU !== 'off';   // GARAGE_MENU=off: the old page tab bar (tests of it, previews)
function setMenu(on) { look.menu = !!on; }
const MENU_EXTRA = ['How to use', 'Settings'];
/*
 * The header menu shows only as many entries as fit left of the car's status icons (owner, 2026-11-26 21:20 and 21:32:
 * the kit's menu ran on under the clock and the signal icons). The rest are reached with < and > entries that page
 * the menu. The kit lays its tabs out at 18 px bold, at least 132 px wide each (gauges.js headerCompact); MENU_ROOM is
 * what is left of the strip (x 84 to the status icons at 1340) after the app name, with some margin.
 */
const MENU_ROOM = 960;
const menuState = { start: 0, lastSel: null, map: [] };
/** The side menu's icon for a page name (the apps name their pages; D30 lists every entry with an icon). */
const ICON_OF = { home: 'home', overview: 'home', glance: 'eye', now: 'gauge', faults: 'alert', battery: 'battery', charging: 'bolt', service: 'wrench',
    tyres: 'tyre', fluids: 'drop', history: 'chart', share: 'share', engine: 'engine', 'drive check': 'check', runs: 'run', drift: 'car', dyno: 'dyno',
    bottleneck: 'funnel', cockpit: 'cockpit', correction: 'weather', boost: 'turbo', temps: 'temp', log: 'log', compare: 'chart', ambient: 'light', shows: 'scene', outside: 'car',
    'warm-up': 'warmup', clock: 'clock', 'last drive': 'route', trips: 'log', flap: 'flap', sound: 'sound', 'how to use': 'help', settings: 'settings',
    filter: 'filter', opf: 'filter', dpf: 'filter', range: 'gauge', drives: 'route', efficiency: 'funnel', energy: 'chart', charges: 'clock', hud: 'cockpit', position: 'tune', care: 'wrench', 'cold start': 'snow', 'better sound': 'tune', 'exhaust path': 'pipe', setup: 'parts', rules: 'rules',
    laps: 'laps', 'lap times': 'laptimes', 'fuel mix': 'fuelmix', clips: 'clips', misfires: 'misfire', events: 'misfire', 'ice risk': 'ice', 'side wind': 'wind', '48 v': 'bolt', 'this car': 'car', readings: 'log', xdrive: 'awd' };
function iconFor(n) { return ICON_OF[String(n).toLowerCase()] || 'list'; }
function menuTabW(n) { return Math.max(132, String(n).length * 14 + 44); }
/**
 * The header menu for this frame: { tabs, sel, badges }. names: the app's page names; sel: the page shown; mode
 * 'help' or 'settings' while one of those is open. menuPick() reads which entry a tap hit.
 */
function menu(names, sel, mode) {
    if (look.rail) {
        // the side menu (rail()) lists every entry; the kit gets no tabs
        // every entry with its icon (D30: the car's list of icon and name)
        const all = (names || []).map((n, i) => ({ n: n, v: i, icon: iconFor(n) })).concat([{ n: 'How to use', v: 'help', icon: 'help' }, { n: 'Settings', v: 'settings', icon: 'settings' }]);
        const si = mode === 'help' ? all.length - 2 : mode === 'settings' ? all.length - 1 : sel;
        look.railItems = all; look.railSel = si; look.pageKey = mode + '|' + sel;
        menuState.map = all.map((it) => it.v);
        return { tabs: [], sel: -1, badges: [] };
    }
    const items = (names || []).map((n, i) => ({ n: n, v: i })).concat([{ n: 'How to use', v: 'help' }, { n: 'Settings', v: 'settings' }]);
    const selIdx = mode === 'help' ? items.length - 2 : mode === 'settings' ? items.length - 1 : sel;
    const fits = (a, b) => {          // entries a..b-1 with the arrows they need
        let w = (a > 0 ? menuTabW('<') : 0) + (b < items.length ? menuTabW('>') : 0);
        for (let i = a; i < b; i++) w += menuTabW(items[i].n);
        return w <= MENU_ROOM;
    };
    const endFrom = (a) => { let b = a + 1; while (b < items.length && fits(a, b + 1)) b++; return b; };
    let start = Math.max(0, Math.min(menuState.start, items.length - 1));
    if (selIdx !== menuState.lastSel && selIdx != null && selIdx >= 0) {
        // a new page shown: the menu shows its entry
        if (selIdx < start) start = selIdx;
        while (start < selIdx && endFrom(start) <= selIdx) start++;
        menuState.lastSel = selIdx;
    }
    const end = endFrom(start);
    menuState.start = start;
    const tabs = [], map = [];
    if (start > 0) { tabs.push('<'); map.push('prev'); }
    for (let i = start; i < end; i++) { tabs.push(items[i].n); map.push(items[i].v); }
    if (end < items.length) { tabs.push('>'); map.push('next'); }
    menuState.map = map;
    menuState.end = end;
    const at = selIdx == null ? -1 : map.indexOf(items[selIdx] ? items[selIdx].v : null);
    return { tabs: tabs, sel: at, badges: [] };
}
/*
 * The side menu (owner, 2026-11-26 21:37: like the MGU Store, a vertical menu of our own instead of the kit's header
 * menu). Drawn left of the page (logical x -RAIL to 0: the kit places the page that far right, display.js FULL.bare),
 * from under the car's status strip to the screen's bottom: the app's name, then every page, How to use and Settings.
 * A tap goes to the app's tab handler (ctx.onTab, captured in attach) as a header tab would.
 */
const RAIL = 380, RAIL_TOP = 100;   // OS X's list is wide: hairlines run well past the names (owner's photo 2026-12-01 20:22)
// the car's back arrow column, screen px: a tap there is the HMI's back, so nothing of ours to press may sit in it
const HMI_COL = 84;
// where the < stands on every page, the app's list and Settings and How to use alike (owner 2026-12-03 19:34: "uvek mora
// isto da bude"; 19:38: "niti su iste velicine, niti na istoj poziciji"), the first row of the list beside it: in
// SCREEN px, since the page's scale differs
// from page to page (a narrower rail on Settings scales the page up): backDx() right of the screen's left edge, BACK_DY below
// the rail's top; its chevron BACK_S tall, BACK_LW thick; the list's icons start BACK_GAP right of it
const BACK_DY = 52, BACK_S = 20, BACK_LW = 2.4, BACK_GAP = 58;
// On mgu-render's whole-screen page the HMI's back column is ours and dead (the owner's car, 2026-12-03 22:25: "vise ne
// detektuje sistemski klik za back"), so the < and the menu move left over it, the menu that much narrower; elsewhere
// they stay right of it
function fullCol() { return !!(look.bare && look.bare.hmiBack); }
function colPx() { return fullCol() ? 0 : HMI_COL; }
// the whole-screen page: the < and the menu at the screen's left edge (owner 2026-12-04 03:24: "povuci jos levo"), with
// the page's own margin before them (owner 2026-12-04 21:53: "skroz do ivice leve ali sa padingom da to lepo izgleda"):
// the <'s left tip FULL_PAD screen px from the edge, as MARGIN is the title's, and the lit row's light the same FULL_PAD
// right of the < (backGap() - 12 from its middle, the light starts 12 px left of the icons)
const FULL_PAD = 28, FULL_DX = FULL_PAD + Math.round(BACK_S / 2 * 0.45);
// beside the car's own back column the < and the list sit as close as on the whole-screen page (owner 2026-12-11: "povuci ovo
// levo gle kolko prostora"): the same gap in every app and every mode
const COL_DX = 16;
function backDx() { return fullCol() ? FULL_DX : colPx() + COL_DX; }
function backGap() { return 44; }
/** How much narrower the menu is on the whole-screen page: the HMI's column, and the < and the list that much closer. */
function fullTrim() { return HMI_COL + (COL_DX + 44) - (FULL_DX + 44); }
/** The < every page shows (rail x origin x = the screen's left edge), in screen px whatever the page's scale. Returns its y. */
function backArrow(cv, x) {
    const k = cv.__zk || 1, cx = x + backDx() / k, cy = RAIL_TOP + BACK_DY / k, s = BACK_S / 2 / k;
    cv.stroke([[cx + s * 0.45, cy - s], [cx - s * 0.45, cy], [cx + s * 0.45, cy + s]], BACK_LW / k, C.soft);
    return cy;
}
function setRailShown(a) { look.railA = Math.max(0, Math.min(1, a == null ? 1 : a)); }
/** How far the side menu is in: 1 shown, 0 slid away left (Standby's clock, setRailShown). */
function railShown() { return look.railA == null ? 1 : look.railA; }
/*
 * Collapse and extend (owner, 2026-11-26 23:05): a round < button at the menu's bottom (far from the HMI's own back
 * arrow at the middle of the screen's left edge) folds the menu to a thin strip with a > button; the page then gets
 * the width. The kit places the page again for the new rail width (display.js FULL.bare).
 */
const RAIL_MIN = 68, RAIL_GAP = 24;
// a level down (setUp) the list goes and the rail narrows to the < and the page's name (owner 2026-12-01 23:35: as
// OS X, no wide empty strip left of the page)
const RAIL_UP = 130;
function railW() {
    // the whole-screen page keeps one width at every level (no new placement on Settings / How to use, see railPlace)
    const w = look.upFn && !look.subRail && !fullCol() ? RAIL_UP : look.railCollapsed ? RAIL_MIN : RAIL;
    // the whole-screen page: the back column's width comes off (in this canvas's px; railK set by the last rail())
    return fullCol() && !look.railCollapsed ? w - Math.round(fullTrim() / (look.railK || 1)) : w;
}
/**
 * A level down that has its own list (Settings' sections, How to use's topics): the side menu shows that list, drawn
 * exactly as the app's own (the same <, rows, light, thumb), instead of a second list inside the page (owner
 * 2026-12-03 19:57: "ovo u settings je isti potpuno isti menu, samo za tu sekciju"). items [{ n, icon | num }],
 * sel the lit one, onSelect(i). Set every frame after setUp, before header(); background() drops it otherwise.
 */
function setSubRail(items, sel, onSelect) { look.subRail = { items: items, sel: sel, onSelect: onSelect }; look.subSeen = true; }
/** The kit places the page again when the rail's width changed (a level down and back, folding). */
function railPlace() {
    try {
        if (!look.bare) return;
        // the whole-screen page is placed once, with the open menu's width: a new placement there (a new scale) left
        // Settings and How to use a blank blue page on the car and could end the app (owner 2026-12-03 22:34), so a
        // level down or a folded menu draws within the same placement
        if (fullCol() && look.fullRail && look.bare.rail === look.fullRail) return;
        const rail = Math.round((fullCol() ? RAIL - Math.round(fullTrim() / (look.railK || 1)) + COL : railSpan()) * ZOOM);
        look.fullRail = fullCol() ? rail : 0;
        look.bare.rail = rail;
        if (look.disp && typeof look.disp._place === 'function') look.disp._place();
    } catch (e) { /* no kit */ }
}
/*
 * The car's back arrow column (screen x 0..84) is ours too (owner, 2026-12-01 19:18): drawn in the OS X look, as
 * the strip at the left edge of the car's own screens, and the whole strip is Back. COL logical px wide, left of the
 * side menu; the kit then places the page from the screen's left edge (display.js FULL.bare.column).
 */
// owner 2026-12-03 19:13: the app runs edge to edge, the menu flush at the screen's left edge and the < by the app's
// name at the top leaves the app; so the car's back arrow column is still ours (drawn over, claimed) but holds no strip
const COL = 0;
function railSpan() { return railW() + (look.bare && look.bare.column ? COL : 0); }
function setRailCollapsed(on) {
    look.railCollapsed = !!on;
    railPlace();
    if (look.onRailChange) try { look.onRailChange(look.railCollapsed); } catch (e) { /* the app's */ }
}
// the fold control sits at the menu's top (owner 2026-11-27 12:01: everything bigger; the whole height goes to the
// pages): open, a < right of the app's name; folded, the thin strip is a > at its top
function railToggle(cv, x, w, y, open, tap) {
    const h = 48, bw = open ? 44 : w, bx = open ? x + w - bw - 4 : x;
    cv.roundRect(bx + 6, y + 4, bw - 12, h - 8, 14, ink(14));
    const cx = bx + bw / 2, cy = y + h / 2, d = open ? -1 : 1;
    cv.stroke([[cx - d * 5, cy - 10], [cx + d * 5, cy], [cx - d * 5, cy + 10]], 3.5, C.accent);
    if (tap && cv.target) cv.target(bx, y, bw, h, () => setRailCollapsed(open), 'p96railfold', 14);
}
/**
 * The left edge column (the car's back arrow column, ours now; owner 2026-12-01 20:18: "crtamo app preko dugmeta za
 * vracanje ... nase stavljamo gore"): the page's own light runs over it, no strip, and our < sits at the top, on the
 * line of the app's name, as OS X puts its < beside the list (reference b-22). The whole column is Back.
 */
function backColumn(cv) {
    // a level down the column draws nothing: a tap there is the HMI's own back and leaves the app, so the < that goes
    // up one level is in the rail (owner 2026-12-01 23:35: the < left the app)
    if (!COL || !(look.bare && look.bare.column && look.backFn) || look.upFn) return;
    const x = -railW() - COL, y0 = RAIL_TOP - 40, y1 = bottom() + 60, cx = x + COL / 2 + 6, cy = RAIL_TOP + 6 + RAIL_HEAD + 4 + RAIL_ROW / 2;
    // on the line of the list's first row, as the car's < beside "Suche" (owner's photo 20:22)
    cv.stroke([[cx + 5, cy - 10], [cx - 5, cy], [cx + 5, cy + 10]], 2.6, C.text);
    if (cv.target) cv.target(x, y0, COL, y1 - y0, goBack, 'p96backcol', 12);
}
/* The side menu's list slides when it becomes another list: forward from the right, back (to the list seen before)
 * from the left. */
const railFx = { sig: null, prev: null, at: 0, dir: 1, old: null };
const RAIL_SLIDE_MS = 300;
function railSlide(items) {
    const sig = items.map((it) => String(it.n)).join('|');
    if (sig !== railFx.sig) {
        if (railFx.sig != null) { railFx.dir = sig === railFx.prev ? -1 : 1; railFx.at = Date.now(); railFx.old = railFx.items; }
        railFx.prev = railFx.sig; railFx.sig = sig;
    }
    railFx.items = items;
    // the software canvas cannot clip: the lists would slide over the page, so there the new one simply shows
    if (!look.gpu) { railFx.old = null; return { dx: 0, a: 1, p: 1 }; }
    const e = Math.min(1, Math.max(0, (Date.now() - railFx.at) / RAIL_SLIDE_MS));
    if (e >= 1) { railFx.old = null; return { dx: 0, a: 1, p: 1 }; }
    motion();                                               // 60 frames a second while it moves
    const p = 1 - Math.pow(1 - e, 3);
    return { dx: Math.round(railFx.dir * 220 * (1 - p)), a: p, p: p };
}
/** The list that was there, sliding out the other way and fading (only its icons and names). */
function railOld(cv, x, top, w, ih, sl) {
    const old = railFx.old;
    if (!old || sl.p >= 1) return;
    const dx = -railFx.dir * 220 * sl.p, a = 1 - sl.p;
    if (a < 0.03) return;
    old.forEach((it, i) => {
        const iy = top + i * ih;
        if (iy + ih > bottom()) return;
        const col = withAlpha(C.text, a), tx = x + dx + RAIL_IX + RAIL_TX;
        if (i > 0) cv.fillRect(x + dx + RAIL_IX, iy, w - RAIL_IX - 14, 1, ink(Math.round(26 * a)));
        if (it.icon) drawIcon(cv, it.icon, x + dx + RAIL_IX + RAIL_ICON / 2, iy + ih / 2, RAIL_ICON, col);
        fitText(cv, String(it.n), tx, iy + ih / 2 + RAIL_TEXT * 0.36, RAIL_TEXT, col, { font: 'bold' }, w - (tx - x - dx) - 10);
    });
}
function rail(cv) {
    const sub = look.upFn ? look.subRail : null;
    const items = sub ? sub.items : look.railItems, ra = railShown();
    if (!items || !items.length || ra <= 0.001) return;
    let x = 0;
    // flush with the screen's left edge, a clear gap before the page; slides out to the left and back in (eased)
    const rw = railW(), e = ra * ra * (3 - 2 * ra), tap = ra > 0.5, w = rw - RAIL_GAP, y0 = RAIL_TOP + 6, yEnd = bottom();
    x = -rw - Math.round((rw + 20) * (1 - e));
    // the car's own back arrow column (HMI_COL screen px from the left, down to y 530) takes every tap there for the
    // HMI's back, which leaves the app whatever we draw (owner 2026-12-03 19:27: How to use's < left the app): our <
    // and the rows start right of it; colL is that width in this canvas's px
    look.railK = cv.__zk || 1;
    // (the same on mgu-render's whole-screen page: the column is claimed there and dead, no target of ours reaches it)
    const colL = Math.ceil(colPx() / look.railK);
    RAIL_IX = Math.round((backDx() + backGap()) / look.railK);
    // the page placed again when the whole-screen page came or went (the menu's width changes with it)
    if (fullCol() !== !!look.fullPlaced) { look.fullPlaced = fullCol(); railPlace(); }
    // whole-screen page: the HMI's back column is claimed for us (display.js) and a tap there does nothing; only our
    // own < goes up a level or leaves the app (owner 2026-12-03 19:53: "samo nasa strelica gore moze da izadje")
    if (look.upFn && !sub) {
        // a level down (Settings, How to use): the same small < in the same place as on the app's own list, and only
        // that; it goes up one level, back to the app (owner 2026-12-03 19:27: "sve consistency")
        const by = backArrow(cv, x);
        if (tap && cv.target) cv.target(x + colL, by - 34, Math.max(44, w - colL), 68, goBack, 'p96up', 14);
        return;
    }
    const icons = items.some((it) => it.icon || it.num != null);
    if (!icons) cv.blit(layer('p96rail|' + w + '|' + (yEnd - y0), w, yEnd - y0, (c) => glass(c, 0, 0, w, yEnd - y0, Math.min(22, w / 2)), cv.textScale), x, y0);
    // the car's newest system (owner 2026-11-27 22:56, its settings list): no panel, a thin line between the list
    // and the page
    // and no line between the list and the page (owner 2026-12-03 19:18: OS X has none)
    if (look.railCollapsed) {
        railToggle(cv, x, w, y0 + 4, false, tap);
        return;
    }
    // the title row: the app's name, plain and quiet, its first letter on the line of the icons below (OS X b-22:
    // "Mein Fahrzeug" over the list); Back is the < in the column left of it (backColumn), or here without a column
    const back = icons && (look.backFn || look.upFn), col = !!(look.bare && look.bare.column);
    // OS X (the owner's photos 2026-12-03 19:17, "My vehicle"): the name small and quiet at the top, on the line of
    // the icons; the < in its own room left of the list, a little above its first row; the < leaves the app
    if (back && (!col || !COL)) {
        // on the line of the first row as the list stands at its top (owner 19:22: "strelica malo dole"), well left
        // of the icons; it stays there while the list scrolls
        const by = backArrow(cv, x);
        if (tap && cv.target) cv.target(x + colL, by - 34, RAIL_IX - colL - 8, 68, goBack, 'p96back', 14);
    }
    if (back) {
        // (the app's name at the top level is drawn with the list, it scrolls away with it)
        const ttl = look.upFn && !sub ? look.upTitle : null;
        if (ttl) cv.text(ttl, x + RAIL_IX + RAIL_TX, y0 + RAIL_HEAD / 2 + 18 * 0.36, 18, C.dim, { font: 'label', literal: true });
        if (tap && col && COL && cv.target) cv.target(x, y0 + 2, w, RAIL_HEAD, goBack, 'p96back', 14);
    } else {
        if (look.railTitle) {
            const name = look.railTitle, size = 20, tw = w - 44;
            cv.blit(layer('p96railtitle|' + name + '|' + tw, tw, 40, (c) => glowText(c, name, tw / 2 + 4, 28, size, C.accent, { font: 'bold', align: 'center' }, 6, 1), cv.textScale), x, y0 + 8);
        }
        railToggle(cv, x, w, y0 + 4, true, tap);
    }
    // a level down: the title row only, the list gone (its page has the room); with its own list, that list
    if (look.upFn && !sub) return;
    // a new list (Settings opened, a group entered or left) slides in: from the right going in, from the left coming
    // back, 260 ms, eased out, fading up (owner 2026-12-03 14:40: "menu se slajduje sam sa desna na levo, a kad se
    // vrati nazad suprotno ... lepim kratkim")
    const slide = railSlide(items);
    const clipped = slide.a < 1 && look.gpu && cv.clip;
    if (clipped) cv.clip(x - 24, y0 - 6, w + 30, yEnd - y0 + 6);
    if (icons) railOld(cv, x, y0 + RAIL_HEAD + 4, w, RAIL_ROW, slide);
    x += slide.dx;
    // OS X (the owner's photos 2026-12-03 19:22): the list runs from the very top of the screen; above its first row
    // a free lead (where the app's name stands) puts that row on the line of the <, and scrolling takes the name and
    // the rows on up to the top edge, where they fade
    const lead = icons ? Math.max(0, RAIL_TOP + BACK_DY / look.railK - RAIL_ROW / 2 - y0) : 0;
    const top0 = icons ? y0 - 6 : y0 + 58, room0 = yEnd - 8 - top0, n = items.length;
    // the car's newest system lists its places in rows a finger hits on a moving car: with icons every row keeps
    // that height and the list scrolls up and down when there are more than fit (owner 2026-12-01 15:14, Health's
    // ten rows squeezed into the room were "sitno jako"); without icons the rows share the room as before
    const ih = icons ? RAIL_ROW : Math.min(64, Math.floor(room / n)), size = icons ? RAIL_TEXT : ih >= 66 ? 22 : ih >= 48 ? 19 : ih >= 36 ? 17 : ih >= 30 ? 15 : 13;
    // a list that scrolls keeps a strip above and below it for the arrows that say there is more, and shows whole
    // rows only: it comes to rest on a row (the software canvas cannot clip a row half out)
    // (with icons: no arrow strips, the list reaches the edges and the scroll thumb says there is more)
    // a free tail under the last row, about three and a half rows, so the last ones (Settings) scroll up to where a finger
    // hits them easily (owner 2026-12-03 19:35)
    const tail = icons ? Math.round(RAIL_ROW * 1.75) : 0;
    const scrolls = lead + n * ih > room0, pad = scrolls && !icons ? 36 : 0, top = top0 + lead + 6 + pad, room = room0 - 2 * pad - lead;
    const fit = scrolls ? Math.max(1, Math.floor(room / ih)) : n, total = n * ih;
    const hi = icons ? Math.max(0, lead + 6 + total + tail - room0) : Math.max(0, (n - fit) * ih);
    // room kept free left of the scroll bar (owner 2026-12-02 12:30: "vise prostora izmedju teksta u meniju i slajdera")
    // (owner 2026-12-03 19:41: more again between the names and the scroll thumb)
    // (2026-12-09 03:16: larger letters first; 18 px, the longest name sets the size of all)
    const sg = scrolls ? 18 : 0;
    // one size for every name in the list (owner 19:41: "neka slova veca neka manja ... mora biti sve isto"): the size the
    // longest name fits at, for all of them
    let railFs = size;
    if (icons && !sub) { const room = w - RAIL_IX - RAIL_TX - 4 - sg; items.forEach((it) => { while (railFs > 15 && cv.textWidth(String(it.n), railFs, { font: 'label' }) > room) railFs--; }); look.railFsMain = railFs; }
    // a level's own list (Settings, How to use) at the app menu's size; a longer name goes onto two lines (owner 19:57)
    if (icons && sub) railFs = look.railFsMain || RAIL_TEXT;
    // the lit entry's mark glides to the entry tapped (the car's newest system moves its selection, never jumps):
    // icons: a quiet light fill with an accent bar on its left; without icons the accent pill
    const onI = items.findIndex((it, i) => (it.on != null ? it.on : i === (sub ? sub.sel : look.railSel)));
    // scroll: the chosen entry glides into view (the knob walks the list); a finger moves the list by hand
    // until the next choice (railTouch)
    let st = railScroll;
    if (st.sel !== onI || st.n !== n) { st.sel = onI; st.n = n; st.man = null; }
    const snap = (v) => G.clamp(Math.round(v / ih) * ih, 0, hi);
    // (with icons the row after the chosen one shows whole too, so a tap or the knob always reaches the next: Lights'
    // Settings stood on Statistics with About under the edge, and nothing could pick it; owner photo 2026-12-11 23:19)
    const nextIn = icons && onI >= 0 && onI + 1 < n ? G.clamp(Math.ceil((lead + 6 + (onI + 2) * ih - room0) / ih) * ih, 0, hi) : 0;
    const want = scrolls && onI >= 0 ? (icons ? Math.max(snap(lead + onI * ih + ih / 2 - room0 / 2), nextIn) : snap(onI * ih + ih / 2 - (fit * ih) / 2)) : 0;
    const goal = scrolls && st.man != null ? (st.drag ? G.clamp(st.man, 0, hi) : snap(st.man)) : want;
    const off = scrolls ? G.smooth('p96railscroll', goal, st.drag ? 40 : 10) : 0;
    railBar = scrolls && tap ? { x: x, y: top0, w: w, h: room0, hi: hi, off: off, at: Date.now() } : null;
    // a row shows inside the list's room; one gliding out of it fades with the part of it still inside, so the list
    // scrolls smoothly instead of rows popping in and out (owner 2026-12-03 14:34: "sve mora da bude smooth")
    const lo = icons ? top0 : top, hiY = icons ? top0 + room0 : top + fit * ih;
    // the app's name scrolls with the list (it stands in the lead above the first row)
    // owner 2026-12-03 19:25: no app name over the list ("ime aplikacije ... ne treba uopste"); the lead stays empty
    if (false && icons && look.railTitle && (look.backFn || look.upFn)) {
        const nm = look.railTitle.charAt(0) + look.railTitle.slice(1).toLowerCase(), ty = top0 + 6 + RAIL_HEAD / 2 + 18 * 0.36 - off;
        const ta = Math.max(0, Math.min(1, (ty - lo - 6) / 24)) * slide.a;
        if (ta > 0.03) cv.text(nm, x + RAIL_IX + RAIL_TX, ty, 18, ta >= 0.999 ? C.dim : withAlpha(C.dim, Math.round(ta * 255) / 255), { font: 'label', literal: true });
    }
    const seen = (iy) => Math.max(0, Math.min(1, (Math.min(iy + ih, hiY + 1) - Math.max(iy, lo - 1)) / ih));
    // OS X (the owner's photos 2026-12-03 14:55, 15:02, 18:45): the chosen row gets selGlow, the same soft blended light
    // and short thin line as every other list; a new choice fades in where it is and the old one fades out (no glide)
    items.forEach((it, i) => {
        const sa = G.smooth('p96railsel|' + i, i === onI ? 1 : 0, 9);
        const py = top + i * ih - off, pa = sa * Math.pow(seen(py), 2) * slide.a;
        if (pa < 0.03) return;
        const bx = icons ? x + RAIL_IX - 12 : x + (it.sub ? 20 : 6);
        selGlow(cv, bx, py + 3, w - (bx - x) - 4 - sg, ih - 6, pa);
    });
    items.forEach((it, i) => {
        const iy = top + i * ih - off, on = it.on != null ? it.on : i === look.railSel, sz = it.sub && !icons ? size - 2 : size;
        const fa = Math.pow(seen(iy), 2) * slide.a;
        if (fa < 0.03) return;
        const fc = (c) => (fa >= 0.999 ? c : withAlpha(c, fa));
        if (!icons && it.v === 'help' && i > 0) cv.fillRect(x + 16, iy - 1, w - 32, 1, ink(30));
        if (icons) {
            // an icon and its name, left aligned, in the plain label font; the open group's list starts with "< name"
            // OS X proportions (reference b-22): the icon a little taller than the name's capitals, never bigger than
            // the words
            const sk = it.up ? 1 : G.smooth('p96railsel|' + i, i === onI ? 1 : 0, 9);
            const is = RAIL_ICON, col = fc(sk >= 0.999 ? selInk() : sk <= 0.001 ? C.text : mix(C.text, selInk(), sk)), tx = x + RAIL_IX + RAIL_TX;
            // a hairline between rows on the dark page only; the car's light list has none (owner 2026-12-03 15:05, 15:09)
            if (look.theme !== 'light' && i > 0 && iy >= lo - 1) cv.fillRect(x + RAIL_IX, iy, w - RAIL_IX - 14 - sg, 1, ink(Math.round(26 * fa)));
            if (it.up) cv.stroke([[x + RAIL_IX + 13, iy + ih / 2 - 8], [x + RAIL_IX + 5, iy + ih / 2], [x + RAIL_IX + 13, iy + ih / 2 + 8]], 2.6, fc(C.accent));
            else if (it.icon) drawIcon(cv, it.icon, x + RAIL_IX + is / 2, iy + ih / 2, is, col);
            // (How to use: the topic's number where an icon stands)
            else if (it.num != null) cv.text(String(it.num), x + RAIL_IX + is / 2, iy + ih / 2 + railFs * 0.36, railFs, col, { font: 'label', align: 'center', literal: true });
            // a long name gets a smaller size before it is cut ("Exhaust path", "Better sound" were cut at 19)
            // the car's own list: regular letters, not bold (owner 2026-12-03 14:56)
            const room = w - (tx - x) - 4 - sg, f = 'label';
            const fs = railFs;
            // a name on two lines sits centred on the row as one does
            const two = cv.textWidth(String(it.n), fs * 0.85, { font: f }) > room;
            fitText(cv, String(it.n), tx, iy + ih / 2 + fs * 0.36 - (two ? Math.round(fs * 0.85 * 1.2) / 2 : 0), fs, col, { font: f }, room);
        } else {
            if (it.sub) cv.fillRect(x + 16, iy + 6, 2, ih - 12, ink(40));
            const sk = G.smooth('p96railsel|' + i, i === onI ? 1 : 0, 9);
            const col = fc(sk >= 0.999 ? selInk() : it.open ? C.accent : sk <= 0.001 ? C.text : mix(C.text, selInk(), sk));
            fitText(cv, String(it.n), x + w / 2 + (it.sub ? 8 : 0), iy + ih / 2 + sz * 0.36, sz, col, { font: 'label', align: 'center' }, w - (it.sub ? 40 : 24));
        }
        // a row is a target where at least half of it shows (only that part): the last row of a long list (Settings'
        // About on Lights, owner photo 2026-12-11 23:19) stood half under the edge and took no tap nor the knob; a tap
        // picks it, and the list glides it into view (want)
        if (tap && cv.target && seen(iy) >= 0.5) {
            const ty = Math.max(iy, lo), th = Math.min(iy + ih, hiY) - ty;
            cv.target(x + (icons ? RAIL_IX - 12 : 4), ty, w - (icons ? RAIL_IX - 8 : 8), th, () => { if (sub) { if (sub.onSelect) sub.onSelect(i); } else if (look.tabFn) look.tabFn(i); }, 'p96rail|' + i, 14);
        }
    });
    if (scrolls) {
        // how far down the list is: a thin bar at the list's right edge, and an accent chevron at an end with more
        // beyond it, which pages the list when pressed (for a gloved finger or a knob user who sees it)
        // with icons the thumb runs the list's whole room (lead included), as the car's own
        const bt = icons ? top0 + lead : top, lh = icons ? room0 - lead - 8 : fit * ih, bh = Math.max(36, Math.round(lh * (icons ? room0 / (lead + 6 + total + tail) : lh / total))), by = bt + Math.round((lh - bh) * (off / hi));
        // only the thumb, no track under it (owner 2026-12-03 19:18: "slider nema pozadinu")
        // the car's light list: a dark grey thumb, not the accent (owner's photo 2026-12-03 15:02)
        cv.roundRect(x + w - 5, by, 4, bh, 2, look.theme === 'light' ? withAlpha(C.text, 0.55) : withAlpha(C.text, 0.6));
        // with icons no arrows (owner 2026-12-03 19:22, the car's white list has none): the thumb, the finger and the
        // knob move it
        if (icons) { if (clipped) cv.noclip(); return; }
        const page = (dir) => () => { st.man = snap((st.man != null ? st.man : off) + dir * Math.max(1, fit - 1) * ih); };
        // the arrows keep their room always and fade in and out where there is more (never a jump)
        const ua = G.smooth('p96railup|a', off > 1 ? 1 : 0, 10) * slide.a, da = G.smooth('p96raildown|a', off < hi - 1 ? 1 : 0, 10) * slide.a;
        if (ua > 0.02) chevronUp(cv, x + w / 2 - 6, top - pad / 2, 11, -1, ua);
        if (off > 1 && tap && cv.target) cv.target(x + 4, top - pad, w - 8, pad, page(-1), 'p96railup', 10);
        if (da > 0.02) chevronUp(cv, x + w / 2 - 6, top + lh + pad / 2, 11, 1, da);
        if (off < hi - 1 && tap && cv.target) cv.target(x + 4, top + lh, w - 8, pad, page(1), 'p96raildown', 10);
    }
    if (clipped) cv.noclip();
}
/** A small accent chevron pointing up (dir -1) or down (dir 1), centred on (cx, cy). */
function chevronUp(cv, cx, cy, s, dir, a) {
    cv.stroke([[cx - s, cy + dir * -s / 2], [cx, cy + dir * s / 2], [cx + s, cy + dir * -s / 2]], 3, a == null || a >= 0.999 ? C.accent : withAlpha(C.accent, a));
}
/** The side menu's row height with icons, and its hand scroll (railTouch) and the list drawn last (railBar). */
// rows a finger hits, names and icons in proportion (owner 2026-12-01 19:00 "still small", 20:18 "ne ogromne
// ikonice i mali tekst ... sve mora da bude srazmerno"): OS X b-22 on this screen is a 60 px row, a 21 px name, a
// measured off the owner's photo (20:22): a 50 px row, a 21 px name, a 19 px icon 38 px left of the name, the app's
// name 18 px over the list, hairlines from the icon's edge across
// rows 58 high and the arrows 36 from the list (owner 2026-12-03 14:28: "malo vertikalno razdvoji ... strelicu malo veci razmak");
// 68 high (owner 2026-12-04 21:57: "malo povecaj visinu, izmedju itema na meniju, jako je sve blizu")
// RAIL_IX: room left of the icons for the < (OS X puts it there, beside the list)
const RAIL_ROW = 76, RAIL_TEXT = 27, RAIL_ICON = 38, RAIL_TITLE = 18, RAIL_HEAD = 62, RAIL_TX = 54;
let RAIL_IX = 116;   // set by rail() from the car's back arrow column (HMI_COL)
const railScroll = { sel: -2, n: 0, man: null, drag: false };
let railBar = null, railDrag = null;
/**
 * A finger on the side menu's list when it scrolls (where the kit runs the screen, ctx.onTouch): a swipe up or down
 * moves the list, a tap without moving presses what is under it (targets: the last frame's, raw px). Returns true
 * while the gesture is the list's. x, y are raw; the list is in logical px (unzoom).
 */
function railTouch(phase, x, y, targets) {
    const u = unzoom(x, y);
    if (phase === 1) {
        const b = railBar;
        railDrag = null;
        if (!b || Date.now() - b.at > 500 || u.x < b.x || u.x > b.x + b.w || u.y < b.y || u.y > b.y + b.h) return false;
        railDrag = { y: u.y, start: b.off, b: b, moved: false, rx: x, ry: y };
        railScroll.drag = true;
        return true;
    }
    const d = railDrag;
    if (!d) return false;
    if (Math.abs(u.y - d.y) > 12) d.moved = true;
    if (d.moved) railScroll.man = G.clamp(d.start - (u.y - d.y), 0, d.b.hi);
    if (phase === 3) {
        railScroll.drag = false;
        railDrag = null;
        if (!d.moved) {
            const q = (targets || []).filter((t) => x >= t.x && x < t.x + t.w && y >= t.y && y < t.y + t.h)[0];
            if (q && q.run) q.run();
        }
    }
    return true;
}
/**
 * The line icons (the side menu, tiles, value labels): drawn in a box of s px centred on (cx, cy), in the manner of
 * the car's Operating System X (owner 2026-12-03: "linije su predebele"): one thin even line (about 1/16 of the box)
 * with round ends and joins, plain geometric shapes with room inside them, no fills but a few small dots, every
 * glyph sized to look as big as the others (rings a little smaller than the box, wide things a little wider). Our
 * own drawings, not the car's.
 * Two colours (owner 2026-12-09, D63): the shape in col (white on the dark page), the part that says what it is about in
 * acc, the theme's icon colour (C.icon): blue by default, the ambient light's or the chosen colour with the rest of the page. Pass acc
 * = col where the colour is a verdict. No icon is three dots: a page without one of its own fails tests/icons.test.js.
 * Names: home, flap, rules, log, snow, tune, pipe, filter, sound, help, settings, chart, engine, battery, light,
 * tyre, clock, warmup, temp, gauge, alert, wrench, car, plus, run, scene, cockpit, dyno, funnel, weather, turbo, drop,
 * share, check, eye, route, parts, info, laps, laptimes, fuelmix, clips, misfire, ice, wind, bolt; anything else draws a list.
 */
function drawIcon(cv, name, cx, cy, s, col, acc) {
    const al = rgbaOf(col)[3];
    const a2 = acc || (al < 255 ? withAlpha(C.icon, al / 255) : C.icon);
    let k = col;                                   // the colour drawn with now; hi() goes over to the second colour
    const hi = () => { k = a2; }, lo = () => { k = col; };
    const h = s / 2, lw = Math.max(1.5, s / 14), RD = Math.PI / 180;
    const P = (p) => [cx + p[0] * h, cy + p[1] * h];
    const L = (pts) => cv.stroke(pts.map(P), lw, k);
    // a ring of radius r (box units) on the line's middle
    const ring = (r, x, y) => cv.arc(cx + (x || 0) * h, cy + (y || 0) * h, r * h - lw / 2, r * h + lw / 2, 0, 360, k);
    // an open arc with round ends, angles in degrees from 12 o'clock, clockwise
    const arc = (r, x, y, a0, a1) => cv.arc(cx + x * h, cy + y * h, r * h - lw / 2, r * h + lw / 2, a0, a1, k, { round: true });
    const dot = (x, y, m) => cv.circle(cx + x * h, cy + y * h, lw * (m || 1.1), k);
    const box = (x0, y0, x1, y1, r) => cv.strokeRoundRect(cx + x0 * h, cy + y0 * h, (x1 - x0) * h, (y1 - y0) * h, r * h, lw, k);
    // points along an arc (for a path that turns into a curve without a seam)
    const arcPts = (x, y, r, a0, a1, n) => { const o = []; for (let i = 0; i <= n; i++) { const a = (a0 + (a1 - a0) * i / n) * RD; o.push([x + Math.sin(a) * r, y - Math.cos(a) * r]); } return o; };
    const bez = (p0, p1, p2, p3, n) => { const o = []; for (let i = 0; i <= n; i++) { const t = i / n, u = 1 - t; o.push([u * u * u * p0[0] + 3 * u * u * t * p1[0] + 3 * u * t * t * p2[0] + t * t * t * p3[0], u * u * u * p0[1] + 3 * u * u * t * p1[1] + 3 * u * t * t * p2[1] + t * t * t * p3[1]]); } return o; };
    // a polygon (closed, or open when open is set) with its corners rounded by r (box units)
    const soft = (pts, r, open) => {
        const o = [], n = pts.length;
        for (let i = 0; i < n; i++) {
            const p = pts[i];
            if (open && (i === 0 || i === n - 1)) { o.push(p); continue; }
            const a = pts[(i + n - 1) % n], b = pts[(i + 1) % n];
            const da = Math.hypot(a[0] - p[0], a[1] - p[1]), db = Math.hypot(b[0] - p[0], b[1] - p[1]), k = Math.min(r, da / 2, db / 2);
            const pa = [p[0] + (a[0] - p[0]) / da * k, p[1] + (a[1] - p[1]) / da * k], pb = [p[0] + (b[0] - p[0]) / db * k, p[1] + (b[1] - p[1]) / db * k];
            for (let j = 0; j <= 4; j++) { const t = j / 4, u = 1 - t; o.push([u * u * pa[0] + 2 * u * t * p[0] + t * t * pb[0], u * u * pa[1] + 2 * u * t * p[1] + t * t * pb[1]]); }
        }
        if (!open) o.push(o[0]);
        return o;
    };
    // a thermometer standing at x: its tube from top down into a bulb at by
    const thermo = (x, top, by, w, br) => {
        const a = Math.asin(w / br) / RD, jy = by - Math.cos(a * RD) * br;
        L([[x - w, jy], [x - w, top]].concat(arcPts(x, top, w, -90, 90, 6)).concat([[x + w, jy]]).concat(arcPts(x, by, br, a, 360 - a, 16)));
    };
    if (name === 'home') { L(soft([[-0.82, -0.02], [0, -0.8], [0.82, -0.02]], 0.1, true)); L(soft([[-0.56, -0.24], [-0.56, 0.74], [0.56, 0.74], [0.56, -0.24]], 0.14, true)); hi(); L([[-0.17, 0.74], [-0.17, 0.3], [0.17, 0.3], [0.17, 0.74]]); }
    else if (name === 'flap') {
        // an exhaust tip seen from behind, its flap half open on a pivot
        box(-0.84, -0.46, 0.84, 0.46, 0.46); hi(); L([[-0.36, 0.2], [0.36, -0.2]]); dot(0, 0, 1.2);
    }
    else if (name === 'rules') {
        // rules: two rows, each with its switch (one on, one off)
        [[-0.36, 0.56], [0.36, 0.28]].forEach((r) => { lo(); L([[-0.82, r[0]], [-0.24, r[0]]]); hi(); box(0.02, r[0] - 0.22, 0.82, r[0] + 0.22, 0.22); dot(r[1], r[0], 1.25); });
    }
    else if (name === 'log') { box(-0.6, -0.8, 0.6, 0.8, 0.16); hi(); [-0.38, -0.04, 0.3].forEach((y, i) => L([[-0.28, y], [i === 2 ? 0.08 : 0.28, y]])); }
    else if (name === 'snow') {
        for (let i = 0; i < 3; i++) {
            const a = i * 60 * RD, c = Math.sin(a), sn = -Math.cos(a);
            lo(); L([[c * 0.8, sn * 0.8], [-c * 0.8, -sn * 0.8]]);
            // a small V near each end
            hi();
            [1, -1].forEach((e) => { const tx = c * 0.52 * e, ty = sn * 0.52 * e, ox = c * 0.18 * e, oy = sn * 0.18 * e, px = -sn * 0.14, py = c * 0.14; L([[tx + px, ty + py], [tx + ox, ty + oy], [tx - px, ty - py]]); });
        }
    }
    else if (name === 'tune') {
        [-0.52, 0, 0.52].forEach((x, i) => {
            const y = [0.3, -0.34, 0.12][i], r = 0.17;
            lo(); L([[x, -0.78], [x, y - r]]); L([[x, y + r], [x, 0.78]]); hi(); ring(r, x, y);
        });
    }
    else if (name === 'pipe') {
        // a tube that steps down, its tip flared at the right
        const mid = []; for (let i = 0; i <= 20; i++) { const x = -0.84 + 1.5 * i / 20, t = Math.max(0, Math.min(1, (x + 0.3) / 0.6)), e = t * t * (3 - 2 * t); mid.push([x, -0.32 + 0.64 * e]); }
        const off = (d) => mid.map((p, i) => { const q = mid[Math.min(i + 1, 20)], o = mid[Math.max(i - 1, 0)], dx = q[0] - o[0], dy = q[1] - o[1], n = Math.hypot(dx, dy); return [p[0] - dy / n * d, p[1] + dx / n * d]; });
        L(off(-0.17)); L(off(0.17)); hi(); L([[0.72, 0.32 - 0.3], [0.72, 0.32 + 0.3]]);
    }
    else if (name === 'filter') { box(-0.8, -0.56, 0.8, 0.56, 0.2); hi(); [-0.32, 0, 0.32].forEach((x) => L([[x, -0.26], [x, 0.26]])); }
    else if (name === 'sound') { L(soft([[-0.8, -0.24], [-0.48, -0.24], [-0.1, -0.6], [-0.1, 0.6], [-0.48, 0.24], [-0.8, 0.24]], 0.07)); hi(); arc(0.36, -0.06, 0, 48, 132); arc(0.7, -0.06, 0, 50, 130); }
    else if (name === 'help') { ring(0.8); hi(); L(arcPts(0, -0.2, 0.26, -75, 135, 12).concat([[0, 0.1], [0, 0.2]])); dot(0, 0.46, 1); }
    else if (name === 'settings') {
        // a gear: eight soft teeth on a ring, a hole in the middle
        const pts = [];
        for (let i = 0; i < 8; i++) { const a = i * 45; [[-15, 0.6], [-9, 0.8], [9, 0.8], [15, 0.6]].forEach((q) => { const b = (a + q[0]) * RD; pts.push([Math.sin(b) * q[1], -Math.cos(b) * q[1]]); }); }
        L(soft(pts, 0.05)); hi(); ring(0.24);
    }
    else if (name === 'chart') { L([[-0.8, -0.78], [-0.8, 0.76], [0.8, 0.76]]); hi(); L([[-0.5, 0.36], [-0.16, -0.04], [0.14, 0.2], [0.62, -0.44]]); }
    else if (name === 'engine') {
        // an engine block: the head on top, the intake at the left, the exhaust at the right
        L(soft([[-0.52, -0.34], [0.28, -0.34], [0.46, -0.14], [0.66, -0.14], [0.66, 0.52], [0.44, 0.52], [0.28, 0.68], [-0.52, 0.68]], 0.08));
        hi(); L([[-0.4, -0.6], [0.14, -0.6]]); L([[-0.13, -0.6], [-0.13, -0.34]]);
        L([[-0.52, 0.17], [-0.84, 0.17]]); L([[-0.84, -0.04], [-0.84, 0.38]]); L([[0.66, 0.17], [0.86, 0.17]]);
    }
    else if (name === 'battery') {
        // the car's battery: a box with its two posts, minus and plus
        box(-0.8, -0.44, 0.8, 0.64, 0.14); L([[-0.56, -0.64], [-0.28, -0.64]]); L([[0.28, -0.64], [0.56, -0.64]]);
        hi(); L([[-0.5, 0.1], [-0.2, 0.1]]); L([[0.2, 0.1], [0.5, 0.1]]); L([[0.35, -0.05], [0.35, 0.25]]);
    }
    else if (name === 'light') {
        // a bulb with its base
        L([[-0.2, 0.36], [-0.34, 0.12]].concat(arcPts(0, -0.22, 0.48, -135, 135, 20)).concat([[0.34, 0.12], [0.2, 0.36]]));
        hi(); L([[-0.22, 0.52], [0.22, 0.52]]); L([[-0.13, 0.74], [0.13, 0.74]]);
    }
    else if (name === 'tyre') { ring(0.8); hi(); ring(0.32); }
    else if (name === 'clock') { ring(0.8); hi(); L([[0, -0.44], [0, 0], [0.3, 0.2]]); }
    else if (name === 'warmup') {
        // warm-up: a thermometer with a rising arrow beside it
        thermo(-0.36, -0.66, 0.5, 0.13, 0.27); hi(); dot(-0.36, 0.5, 1.4);
        L([[0.46, 0.76], [0.46, -0.72]]); L([[0.2, -0.46], [0.46, -0.72], [0.72, -0.46]]);
    }
    else if (name === 'temp') {
        thermo(-0.14, -0.68, 0.48, 0.14, 0.28); hi(); L([[-0.14, 0.48], [-0.14, -0.14]]); dot(-0.14, 0.48, 1.4);
        L([[0.28, -0.46], [0.5, -0.46]]); L([[0.28, -0.16], [0.5, -0.16]]); L([[0.28, 0.14], [0.42, 0.14]]);
    }
    else if (name === 'gauge') { arc(0.78, 0, 0.12, -125, 125); hi(); L([[0, 0.12], [0.36, -0.22]]); dot(0, 0.12, 1.3); }
    else if (name === 'alert') { L(soft([[0, -0.8], [0.86, 0.72], [-0.86, 0.72]], 0.14)); hi(); L([[0, -0.22], [0, 0.2]]); dot(0, 0.46, 1); }
    else if (name === 'wrench') {
        // an open spanner: the jaw at the top right, the handle down to the left
        L([[0.12, -0.12], [-0.7, 0.7]]); hi();
        const jaw = arcPts(0.36, -0.36, 0.34, 100, 350, 18);
        L([[0.5, -0.31]].concat(jaw).concat([[0.31, -0.5]]));
    }
    else if (name === 'car') {
        // the side of a car: roof, bonnet, boot, two wheels
        L(soft([[-0.62, 0.36], [-0.86, 0.36], [-0.86, 0.06], [-0.6, -0.02], [-0.34, -0.42], [0.3, -0.42], [0.58, -0.02], [0.86, 0.08], [0.86, 0.36], [0.62, 0.36]], 0.1, true));
        L([[-0.28, 0.36], [0.28, 0.36]]); hi(); ring(0.2, -0.45, 0.38); ring(0.2, 0.45, 0.38);
    }
    else if (name === 'awd') {
        // all wheel drive seen from above: four wheels, both axles and the shaft between them
        box(-0.84, -0.8, -0.5, -0.3, 0.12); box(0.5, -0.8, 0.84, -0.3, 0.12); box(-0.84, 0.3, -0.5, 0.8, 0.12); box(0.5, 0.3, 0.84, 0.8, 0.12);
        hi(); L([[-0.5, -0.55], [0.5, -0.55]]); L([[-0.5, 0.55], [0.5, 0.55]]); L([[0, -0.55], [0, 0.55]]);
    }
    else if (name === 'plus') { L([[-0.6, 0], [0.6, 0]]); L([[0, -0.6], [0, 0.6]]); }
    else if (name === 'run') {
        // a stopwatch: a timed run
        ring(0.62, 0, 0.14); hi(); L([[-0.16, -0.8], [0.16, -0.8]]); L([[0, -0.8], [0, -0.48]]); L([[0.5, -0.42], [0.62, -0.54]]); L([[0, 0.14], [0.22, -0.1]]);
    }
    else if (name === 'scene') {
        // a sparkle: four points, the sides curved in
        const tips = [[0, -0.82], [0.82, 0], [0, 0.82], [-0.82, 0]], pts = [];
        tips.forEach((p, i) => { const q = tips[(i + 1) % 4], c = [(p[0] + q[0]) * 0.14, (p[1] + q[1]) * 0.14]; for (let j = 0; j < 8; j++) { const t = j / 8, u = 1 - t; pts.push([u * u * p[0] + 2 * u * t * c[0] + t * t * q[0], u * u * p[1] + 2 * u * t * c[1] + t * t * q[1]]); } });
        pts.push(pts[0]); L(pts); hi(); dot(0, 0, 1.6);
    }
    // (owner 2026-12-01 23:21: no icon twice in a menu) the pictures added for that
    else if (name === 'cockpit') { arc(0.36, -0.42, 0.06, -130, 130); arc(0.36, 0.42, 0.06, -130, 130); hi(); L([[-0.42, 0.06], [-0.24, -0.14]]); L([[0.42, 0.06], [0.58, -0.12]]); }
    else if (name === 'dyno') { L([[-0.82, 0.8], [0.82, 0.8]]); hi(); [[-0.54, 0.3], [-0.18, -0.06], [0.18, -0.38], [0.54, -0.68]].forEach((q) => L([[q[0], 0.54], [q[0], q[1]]])); }
    else if (name === 'funnel') { L(soft([[-0.82, -0.68], [0.82, -0.68], [0.16, 0.06], [0.16, 0.58], [-0.16, 0.8], [-0.16, 0.06]], 0.1)); hi(); L([[-0.36, -0.4], [0.36, -0.4]]); }
    else if (name === 'weather') {
        // a cloud with rain under it: the air the engine breathes (correction for the weather)
        const y = -0.18;
        L(arcPts(-0.5, 0.08 + y, 0.27, 180, 360, 10).concat(arcPts(0.05, -0.08 + y, 0.42, -62, 70, 14)).concat(arcPts(0.5, 0.1 + y, 0.25, -10, 180, 10)).concat([[-0.5, 0.35 + y]]));
        hi(); L([[-0.34, 0.42], [-0.46, 0.74]]); L([[0.02, 0.42], [-0.1, 0.74]]); L([[0.38, 0.42], [0.26, 0.74]]);
    }
    else if (name === 'turbo') {
        // a compressor wheel: curved blades round a hub
        ring(0.8); hi(); ring(0.14);
        for (let i = 0; i < 6; i++) { const a = i * 60, pts = []; for (let j = 0; j <= 5; j++) { const t = j / 5, r = 0.14 + 0.46 * t, b = (a + 55 * t * t) * RD; pts.push([Math.sin(b) * r, -Math.cos(b) * r]); } L(pts); }
    }
    else if (name === 'drop') { const a = Math.acos(0.5 / 1.05) / RD; L([[0, -0.8]].concat(arcPts(0, 0.25, 0.5, a, 360 - a, 22)).concat([[0, -0.8]])); hi(); arc(0.27, 0, 0.25, 100, 180); }
    else if (name === 'share') {
        const n = [[0.52, -0.56], [0.52, 0.56], [-0.52, 0]], r = 0.2;
        hi(); n.forEach((p) => ring(r, p[0], p[1])); lo();
        [0, 1].forEach((k) => { const a = n[2], b = n[k], dx = b[0] - a[0], dy = b[1] - a[1], d = Math.hypot(dx, dy), g = (r + 0.08) / d; L([[a[0] + dx * g, a[1] + dy * g], [b[0] - dx * g, b[1] - dy * g]]); });
    }
    else if (name === 'check') { ring(0.8); hi(); L([[-0.36, 0.02], [-0.1, 0.28], [0.38, -0.24]]); }
    else if (name === 'eye') {
        const top = [], bot = [];
        for (let i = 0; i <= 16; i++) { const t = i / 16, x = -0.86 + 1.72 * t, y = 2 * t * (1 - t) * 0.9; top.push([x, -y]); bot.push([x, y]); }
        L(top); L(bot); hi(); ring(0.26); dot(0, 0, 0.9);
    }
    else if (name === 'route') { L(bez([-0.56, 0.42], [-0.56, -0.3], [0.56, 0.3], [0.56, -0.42], 16)); hi(); ring(0.16, -0.56, 0.6); ring(0.16, 0.56, -0.6); }
    else if (name === 'parts') {
        // a toolbox: what is fitted to this car
        box(-0.82, -0.3, 0.82, 0.72, 0.14);
        L(soft([[-0.3, -0.3], [-0.3, -0.62], [0.3, -0.62], [0.3, -0.3]], 0.12, true));
        L([[-0.82, 0.12], [-0.16, 0.12]]); L([[0.16, 0.12], [0.82, 0.12]]); hi(); box(-0.16, 0.0, 0.16, 0.26, 0.06);
    }
    else if (name === 'info') { ring(0.8); hi(); L([[0, -0.06], [0, 0.42]]); dot(0, -0.36, 1.2); }
    else if (name === 'laps') {
        // a circuit seen from above, the flag at its start
        L(soft([[-0.06, 0.1], [-0.46, -0.22], [-0.82, 0.12], [-0.6, 0.76], [0.1, 0.5], [0.66, 0.78], [0.84, 0.3], [0.5, 0.1]], 0.24, false));
        hi(); L([[0.2, 0.1], [0.2, -0.8]]); L(soft([[0.2, -0.8], [0.78, -0.58], [0.2, -0.34]], 0.04, true));
    }
    else if (name === 'laptimes') {
        // a stopwatch over the list of its times
        L([[-0.8, 0.46], [0.8, 0.46]]); L([[-0.8, 0.78], [0.36, 0.78]]); hi();
        ring(0.46, 0, -0.26); L([[-0.12, -0.84], [0.12, -0.84]]); L([[0, -0.5], [0, -0.26], [0.16, -0.16]]);
    }
    else if (name === 'fuelmix') {
        // a drop of fuel and the air it is mixed with
        const a = Math.acos(0.4 / 0.98) / RD;
        L([[-0.36, -0.68]].concat(arcPts(-0.36, 0.3, 0.4, a, 360 - a, 20)).concat([[-0.36, -0.68]]));
        hi(); ring(0.24, 0.52, 0.42); ring(0.17, 0.34, -0.2); ring(0.12, 0.68, -0.5);
    }
    else if (name === 'clips') { box(-0.84, -0.6, 0.84, 0.6, 0.16); hi(); L(soft([[-0.2, -0.28], [0.3, 0], [-0.2, 0.28]], 0.05)); }
    else if (name === 'misfire') {
        // a cylinder with its piston low, the spark over it
        L([[-0.62, 0.8], [-0.62, -0.8], [0.62, -0.8], [0.62, 0.8]]); L([[-0.62, 0.44], [0.62, 0.44]]);
        hi(); L([[0.1, -0.56], [-0.2, -0.1], [0.18, -0.16], [-0.1, 0.24]]);
    }
    else if (name === 'ice') {
        // a road running away, a snow crystal over it
        L([[-0.82, 0.8], [-0.4, 0.06]]); L([[0.82, 0.8], [0.4, 0.06]]); L([[0, 0.8], [0, 0.58]]); L([[0, 0.36], [0, 0.22]]); hi();
        for (let i = 0; i < 3; i++) { const c = Math.sin(i * 60 * RD) * 0.38, n = Math.cos(i * 60 * RD) * 0.38; L([[c, -0.42 - n], [-c, -0.42 + n]]); }
    }
    else if (name === 'wind') {
        // gusts: two lines that curl up and one that curls down
        L([[-0.82, -0.2], [0.1, -0.2]].concat(arcPts(0.1, -0.46, 0.26, 180, -70, 14)));
        L([[-0.5, 0.48], [0.02, 0.48]].concat(arcPts(0.02, 0.64, 0.16, 0, 220, 10)));
        hi(); L([[-0.82, 0.14], [0.54, 0.14]].concat(arcPts(0.54, -0.1, 0.24, 180, -60, 14)));
    }
    else if (name === 'bolt') { ring(0.8); hi(); L(soft([[0.12, -0.5], [-0.28, 0.08], [0.24, -0.06], [-0.12, 0.5]], 0.02, true)); }
    else { [-0.5, 0, 0.5].forEach((y) => { hi(); dot(-0.7, y, 1.1); lo(); L([[-0.38, y], [0.74, y]]); }); }
}
/** Previews: the menu's own < drawn as on the car (the car sets it in attach). */
function setBack(fn) { look.backFn = fn || null; }
/*
 * Going down a level (owner 2026-12-01 22:22, as Android and OS X do it): on a page below the menu's own (settings,
 * help, a detail, an editor) the menu goes away, the page's name stands in the title row and the < goes up one level;
 * on the menu's own pages the < leaves the app. A page below calls setUp(fn, title) each time it draws; a frame that
 * draws none of them gives the menu back.
 */
function setUp(fn, title) { look.upFn = fn || null; look.upTitle = title || null; look.upSeen = true; }
const goBack = () => (look.upFn || look.backFn)();
/**
 * A short menu of groups (owner 2026-11-27 22:20: the menu was too long): groups = [{ name, pages: [[page, label],
 * ...] }]. The side menu lists the groups; the group shown opens to list its pages under it. A group opens on the page
 * last seen in it. menuPick(null, i) then gives the page (or 'help', 'settings').
 */
const groupLast = {};
function groupMenu(groups, page, mode) {
    const main = mode !== 'help' && mode !== 'settings';
    groups = groups.filter((g) => g.pages.length);
    const icons = groups.some((g) => g.icon), cur = main ? groups.filter((g) => g.pages.some((p) => p[0] === page))[0] : null;
    if (cur) groupLast[cur.name] = page;
    let items;
    if (look.rail && icons && cur && cur.pages.length > 1 && !look.railUp) {
        // the car's newest system: a group opens as its own list, "< group" on top goes back to the list of groups
        // each page its own icon (p[2]) where the app gives one, else the group's (owner 2026-12-01 18:06: Rules and Log
        // under Flap both showed the flap's sign, "stavi druge ikonice koje znace nesto")
        items = [{ n: cur.name, v: 'up', up: true }].concat(cur.pages.map((p) => ({ n: p[1], v: p[0], on: p[0] === page, icon: p[2] || cur.icon })));
    } else {
        items = [];
        groups.forEach((g) => {
            const inG = g === cur, last = groupLast[g.name], go = g.pages.some((p) => p[0] === last) ? last : g.pages[0][0];
            const open = !icons && inG && g.pages.length > 1;
            items.push({ n: g.name, v: go, on: inG && !open, open: open, icon: g.icon || null });
            if (open) g.pages.forEach((p) => items.push({ n: p[1], v: p[0], sub: true, on: p[0] === page }));
        });
        items.push({ n: 'How to use', v: 'help', on: mode === 'help', icon: icons ? 'help' : null }, { n: 'Settings', v: 'settings', on: mode === 'settings', icon: icons ? 'settings' : null });
    }
    look.pageKey = mode + '|' + page;
    if (look.rail) {
        look.railItems = items; look.railSel = -1;
        menuState.map = items.map((it) => it.v);
        return { tabs: [], sel: -1, badges: [] };
    }
    // the header menu: the groups only
    const heads = items.filter((it) => !it.sub && it.v !== 'help' && it.v !== 'settings');
    const r = menu(heads.map((it) => it.n), heads.findIndex((it) => it.on || it.open), mode);
    menuState.map = menuState.map.map((v) => (typeof v === 'number' && heads[v] ? heads[v].v : v));
    return r;
}
/** The entries the header menu shows: the app's pages, then How to use and Settings (all of them; menu() pages them). */
function menuTabs(pages) { return (pages || []).concat(MENU_EXTRA); }
/** Which menu entry is lit (menuTabs): the page, or How to use / Settings while one is open. */
function menuSel(pages, sel, mode) { return mode === 'help' ? pages.length : mode === 'settings' ? pages.length + 1 : sel; }
/**
 * A tap on menu entry i of the last menu(): 'help', 'settings', 'more' (the menu paged: draw again) or the page index.
 */
function menuPick(pages, i) {
    const v = menuState.map[i];
    // a group's list: "< group" back to the groups; a page picked opens its group's list again (groupMenu)
    if (v === 'up') { look.railUp = true; return 'more'; }
    if (typeof v === 'number' || v === 'help' || v === 'settings') look.railUp = false;
    if (v === 'next') { menuState.start = menuState.end; return 'more'; }
    if (v === 'prev') {
        let a = menuState.start - 1;
        const items = (pages || []).length + 2;
        void items;
        // back by about one menu's width
        let w = menuTabW('>') + menuTabW('<');
        while (a > 0 && w + 160 <= MENU_ROOM) { a--; w += 160; }
        menuState.start = Math.max(0, a);
        return 'more';
    }
    return v == null ? -1 : v;
}
/** The header menu is on: where the kit runs the screen (its header holds the menu); in the HMI's standard frame
 * the kit hands no menu to the car, so the page keeps its own tab bar and buttons there. */
function menuOn(cv) { return look.menu && !standard(cv); }
/** True when the car shows its own title and clock above our picture: the Standard layout, or the renderer placed us so. */
function standard(cv) { return look.standard || !!(cv && cv.place && cv.place.full === false); }
/** Where the tabs and the back pill start: right of the app name, or at the margin when the car shows the name. */
function headLeft(cv) { return standard(cv) ? MARGIN : 270; }

/** The palette. Colours are '#rrggbb'; translucent ones go through withAlpha. */
const C = {
    // accent: the chrome only (title, selected tab, arrows, tab dots, the two buttons' glyphs). This one
    // follows the front ambient light (D11, D13). NOTHING that shows data uses it: rings, bars, charts,
    // sparklines, pills and status text keep the fixed colours below, whatever the ambient light does,
    // because their colour carries meaning (red = at the limit or bad, amber = warm, green = ok) (owner, 17:19, D14).
    // the look of the car's newest system (owner 2026-11-27 22:53 and 22:58: every app like BMW's Operating System X,
    // its colours, accent, polish and motion), from its screens (docs/DESIGN.md, "Operating System X"): a deep blue
    // night gradient, translucent blue grey tiles with small round corners, a light blue accent, plain light labels
    // BMW Operating System X as on the iX3 (owner 2026-12-01, D30): a deep blue gradient, flat pages, a light blue accent
    accent: '#6fb3ff',
    bgTop: '#17427c',
    bgBottom: '#050c1c',
    orange: '#ff8028',      // (255,128,40) fixed data orange (ring, charts); the chrome uses C.accent
    amber: '#ffba46',       // (255,186,70) warming, second accent
    green: '#46d282',       // (70,210,130) ok, live
    blue: '#50aaff',
    red: '#ff4b3c',
    text: '#e9f0fa',
    dim: '#8a9bb5',
    dark: '#141414',        // dark text (on a light or warm fill)
    onAccent: '#ffffff',    // text and icons on the accent (light blue): white, as the car's own
    track: '#26395a',       // ring track, a slider's line
    bar: '#0f2b52',         // the tab bar's colour over the page, for its faded ends
    dotOff: '#3c4a62',      // a position dot that is not the current tab
    glassFill: [110, 150, 215, 22],     // a tile a little lighter than the page, no frame (D30)
    glassLine: [190, 215, 255, 0],      // no edge: OS X draws no framed cards
    line: [150, 180, 230, 40],          // the thin lines that part values and rows
    field: [8, 16, 32, 140],            // the dark field of an option choice
    row: [110, 150, 215, 33],           // a list row tile
};
const STATUS = { ok: C.green, warm: C.amber, accent: C.orange, dim: C.dim, bad: C.red, info: C.blue };

/*
 * Themes (owner, 2026-12-01 19:18 and 19:20): Dark as the car's own dark screens (near black with blue light,
 * grey blue glass tiles, a bright blue accent), Light as its day screens; Sunrise / sunset switches with the car's
 * own day and night (statusDayNightChangeOver), or with the sun when the car has not said. Data colours (green,
 * amber, red, orange) stay the same in both (D14).
 */
const THEMES = {
    // OS X (the owner's reference photos, projects/garage/design/osx-reference): its accent is a light cyan, its second
    // lines and values a mint cyan (sub), its tiles a bright translucent blue (row)
    dark: { accent: '#86e3f4', icon: '#7cc4ff', sub: '#a8f0ea', onAccent: '#062a4a', bgTop: '#1262b6', bgBottom: '#0a3f86', text: '#f2f8ff', dim: '#dfedf9', soft: '#eef5fc', strong: '#ffffff',
        // every colour that writes text holds 4.5 : 1 on the page's light (tools/contrast.js, owner 2026-12-01 22:09)
        orange: '#ffc290', amber: '#ffdc94', green: '#92f0b8', blue: '#a8d8ff', red: '#ffbcb2',
        track: '#1d4f82', bar: '#0a3c6e', dotOff: '#2f5f8f', glassFill: [70, 170, 245, 12], glassLine: [190, 215, 255, 0],
        // the OS X pass (design/osx-pass-plan.md, D41): surfaces for the deep page, a little lighter than it and seen
        // through, never a solid blue slab; hair: hairlines and ticks; dead: a control that cannot be pressed now
        line: [150, 210, 250, 34], field: [0, 10, 26, 110], row: [130, 190, 250, 30], panel: [10, 24, 46, 244], ink: [255, 255, 255],
        hair: [190, 220, 255, 56], dead: [220, 235, 255, 70] },
    light: { accent: '#065487', icon: '#1c78d4', sub: '#08707a', onAccent: '#ffffff', bgTop: '#f2f6fb', bgBottom: '#d0dae7', text: '#132031', dim: '#526176', soft: '#2b394b', strong: '#0b1522',
        // the same meanings (D14), deep enough to read on a light page
        orange: '#b34d00', amber: '#8a5600', green: '#0f7a40', blue: '#1660b8', red: '#b8281b',
        track: '#c2cedd', bar: '#e4ebf4', dotOff: '#b3bfcf', glassFill: [255, 255, 255, 150], glassLine: [0, 0, 0, 0],
        line: [30, 55, 90, 34], field: [255, 255, 255, 170], row: [255, 255, 255, 140], panel: [247, 250, 253, 248], ink: [20, 40, 70],
        hair: [30, 55, 90, 52], dead: [20, 40, 70, 80] },
};
/*
 * Follow the ambient light (owner 2026-12-02 00:15): the whole page in the colour of the car's front ambient light,
 * not only the accent. Every blue of the theme (the page's light, tiles, rows, lines, the panel) turned round the
 * colour wheel to the light's hue in YIQ, which keeps each colour's brightness (its luma), so text keeps its
 * contrast on light and dark alike; the colours that mean something (green, amber, red, orange) stay as they are.
 */
const BASE_HUE = 207;          // the theme's blue
const WHITE_HUE = 5000;        // lib/ambient.js WHITE
const WHITE_DEG = -1;          // look.tintDeg of a white light: every blue as the grey of its brightness (owner 2026-12-09 03:16)
const KEEP = { orange: 1, amber: 1, green: 1, blue: 1, red: 1, text: 1, strong: 1 };
/** A colour of the theme's blue in the page's colour (look.tintDeg). */
function turned(rgb) {
    if (look.tintDeg !== WHITE_DEG) return yiqTurn(rgb, -(look.tintDeg - BASE_HUE));
    const Y = 0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2];
    return [0.97, 1, 1.05].map((k) => Math.max(0, Math.min(255, Math.round(Y * k))));
}
function yiqTurn(rgb, deg) {
    const r = rgb[0], g = rgb[1], b = rgb[2], a = deg * Math.PI / 180, c = Math.cos(a), sn = Math.sin(a);
    const Y = 0.299 * r + 0.587 * g + 0.114 * b, I = 0.596 * r - 0.274 * g - 0.322 * b, Q = 0.211 * r - 0.523 * g + 0.312 * b;
    const I2 = I * c - Q * sn, Q2 = I * sn + Q * c, cl = (v) => Math.max(0, Math.min(255, Math.round(v)));
    return [cl(Y + 0.956 * I2 + 0.621 * Q2), cl(Y - 0.272 * I2 - 0.647 * Q2), cl(Y - 1.106 * I2 + 1.703 * Q2)];
}
/** rgb (array, alpha kept) or '#hex' turned from the theme's blue to the hue look.tintDeg (degrees); as it is without one. */
function tint(c) {
    if (shift.from && c != null && (Array.isArray(c) || c[0] === '#')) {
        const to = look.tintDeg, b = tintTo(c);
        look.tintDeg = shift.deg;
        const a = tintTo(c);
        look.tintDeg = to;
        return between(a, b, shift.k);
    }
    return tintTo(c);
}
function tintTo(c) {
    if (look.tintDeg == null || c == null) return c;
    if (typeof c === 'string' && c[0] === '#') { const n = parseInt(c.slice(1), 16), t = turned([(n >> 16) & 255, (n >> 8) & 255, n & 255]); return '#' + t.map((v) => ('0' + v.toString(16)).slice(-2)).join(''); }
    if (Array.isArray(c)) return turned(c).concat(c.length > 3 ? [c[3]] : []);
    return c;
}
/*
 * The dark page in another colour is this much deeper than the blue one: a red page as bright as the blue one glares on
 * the car's screen and everything pink on it drowns (the owner's photos, 2026-12-09 00:53: "sredi kontraste").
 */
const TINT_DEEP = 0.55;
const pageK = () => (look.tintDeg != null && look.theme !== 'light' ? TINT_DEEP : 1);
/** The light a thing stands in (the floor under a car): the ambient colour itself; a pale blue turned to red is pink. */
function floorLight(c) { return look.tintDeg == null ? c : yiqClear(wheelRgb(look.tintDeg)); }
const yiqClear = (c) => c.map((v) => Math.round(v * 0.85 + 255 * 0.1));
/*
 * One colour goes over into the other (owner 2026-12-09 03:20: never at once): SHIFT_MS from the palette on show to the next,
 * the background's old picture fading out over the new one. Cached layers are drawn in the colour it ends in.
 *   recolour(change)   change() sets look.tintDeg, C and the accent as they end up
 */
const SHIFT_MS = 600, shift = { from: null, to: null, deg: null, k: 1, at: 0 };
const plainRgb = (c) => (typeof c === 'string' ? [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16)) : c);
function between(a, b, k) {
    const p = plainRgb(a), q = plainRgb(b), m = p.map((v, i) => Math.round(v + ((q[i] === undefined ? 255 : q[i]) - v) * k));
    return typeof b === 'string' ? '#' + m.slice(0, 3).map((v) => ('0' + v.toString(16)).slice(-2)).join('') : m;
}
const isColour = (c) => (typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c)) || (Array.isArray(c) && c.length >= 3);
function recolour(change) {
    const was = Object.assign({}, C), deg = shift.from && shift.k < 0.5 ? shift.deg : look.tintDeg;
    if (shift.from) Object.assign(C, shift.to);
    shift.from = null;
    change();
    const to = Object.assign({}, C);
    if (!look.live || look.still || !Object.keys(to).some((k) => String(to[k]) !== String(was[k]))) return;
    Object.assign(shift, { from: was, to: to, deg: deg, k: 0, at: Date.now() });
    Object.assign(C, was);
}
/** Once a frame, before anything is drawn. */
function shiftStep() {
    if (!shift.from) return;
    const p = Math.min(1, (Date.now() - shift.at) / SHIFT_MS);
    shift.k = p * p * (3 - 2 * p);
    Object.keys(shift.to).forEach((n) => { if (isColour(shift.to[n]) && isColour(shift.from[n])) C[n] = between(shift.from[n], shift.to[n], shift.k); });
    if (p >= 1) { Object.assign(C, shift.to); shift.from = null; frameAgain(); } else motion();
    Object.assign(STATUS, { ok: C.green, warm: C.amber, accent: C.orange, dim: C.dim, bad: C.red, info: C.blue });
}
/** draw() in the colours the page ends in. */
function settled(draw) {
    const from = shift.from, was = Object.assign({}, C);
    if (!from) return draw();
    Object.assign(C, shift.to); shift.from = null;
    try { return draw(); } finally { shift.from = from; Object.assign(C, was); }
}
/** The palette of the theme shown, tinted when the page follows the ambient light. */
function palette(name) {
    const P = Object.assign({}, THEMES[name]);
    if (look.tintDeg != null) Object.keys(P).forEach((k) => { if (!KEEP[k]) P[k] = tint(P[k]); });
    // the second lines and labels nearly white on a coloured page
    if (look.tintDeg != null && name !== 'light') { P.sub = mix(P.sub, '#ffffff', 0.45); P.dim = mix(P.dim, '#ffffff', 0.35); P.icon = mix(P.icon, '#ffffff', 0.15); }
    return P;
}
Object.assign(C, THEMES.dark);
look.theme = 'dark';
Object.assign(STATUS, { ok: C.green, warm: C.amber, accent: C.orange, dim: C.dim, bad: C.red, info: C.blue });
/** An overlay of the theme's ink: white on dark, a deep blue grey on light (alpha 0..255). */
function ink(a) { return C.ink.concat([a]); }
/** Dark or light now: the palette swapped in place (every page reads C), the cached layers drawn again. */
// GARAGE_THEME=light | dark holds a preview (tools/emu.py) on one theme, for comparing it with the car's photos
const THEME_HOLD = (typeof process !== 'undefined' && process.env && process.env.GARAGE_THEME) || '';
function setTheme(name) {
    if (THEME_HOLD) name = THEME_HOLD;
    name = name === 'light' ? 'light' : 'dark';
    if (look.theme === name) return;
    look.theme = name;
    Object.assign(C, palette(name));
    if (look.ambientAccent) C.accent = look.ambientAccent;
    syncOnAccent();
    Object.assign(STATUS, { ok: C.green, warm: C.amber, accent: C.orange, dim: C.dim, bad: C.red, info: C.blue });
}
if (THEME_HOLD) setTheme(THEME_HOLD);
// GARAGE_TINT=<degrees>: a preview in the colour of that ambient light (0 red, 120 green, 280 purple, -1 white)
if (typeof process !== 'undefined' && process.env && process.env.GARAGE_TINT) {
    look.tintDeg = Number(process.env.GARAGE_TINT); Object.assign(C, palette(look.theme));
    C.accent = look.ambientAccent = ambientAccentOf(look.tintDeg === WHITE_DEG ? WHITE_HUE : look.tintDeg / 360 * 4095);
    syncOnAccent();
}
/** Night by the sun: sunrise and sunset for today at lat (default 45 N) and the time zone's standard meridian. */
function sunNight(d, lat) {
    d = d || new Date(); lat = lat == null ? 45 : lat;
    const jan = new Date(d.getFullYear(), 0, 1).getTimezoneOffset(), jul = new Date(d.getFullYear(), 6, 1).getTimezoneOffset();
    const lon = -Math.max(jan, jul) / 4, rad = Math.PI / 180;
    const day = Math.floor((d - new Date(d.getFullYear(), 0, 0)) / 86400000);
    const decl = 23.44 * Math.sin(rad * 360 / 365 * (day - 81));
    const ch = (Math.sin(-0.833 * rad) - Math.sin(lat * rad) * Math.sin(decl * rad)) / (Math.cos(lat * rad) * Math.cos(decl * rad));
    if (ch <= -1) return false; if (ch >= 1) return true;
    const half = Math.acos(ch) / rad / 15, b = rad * 360 / 365 * (day - 81);
    const eot = 9.87 * Math.sin(2 * b) - 7.53 * Math.cos(b) - 1.5 * Math.sin(b);
    // local solar noon in this zone's clock (standard time, plus an hour when the clock is on summer time)
    const noon = 12 - eot / 60 + (-d.getTimezoneOffset() / 60 - lon / 15);
    const h = d.getHours() + d.getMinutes() / 60;
    return h < noon - half || h > noon + half;
}
/** The accent from the car's ambient hue (0..4094 around the colour wheel): lighter on dark, deeper on light. */
function ambientAccentOf(hue) {
    if (hue === WHITE_HUE) return look.theme === 'light' ? '#2c3644' : '#eef2f8';
    if (typeof hue !== 'number' || hue < 0 || hue >= 4095) return null;
    const hh = hue / 4095 * 360, f = (n) => { const kk = (n + hh / 60) % 6; return Math.round(255 * (1 - Math.max(0, Math.min(kk, 4 - kk, 1)))); };
    const rgb = '#' + [f(5), f(3), f(1)].map((v) => ('0' + v.toString(16)).slice(-2)).join('');
    // titles are written in it: deepened (lightened on dark) until it holds 4.5 : 1 on the page, which a fixed share did
    // not do for a green, cyan or yellow light on the light page and a blue one on the dark page
    const light = look.theme === 'light', to = light ? '#000000' : '#ffffff', bump = Math.max(0, Math.cos((hh - 130) * Math.PI / 180)),
        page = light ? 0.55 : 0.106 + 0.06 * bump * bump;      // the dark page's brightest spot as its lights drift (a green one is brighter)
    for (let k = light ? 0.25 : 0.3; k < 1; k += 0.02) {
        const c = mix(rgb, to, k), l = lumOf(c);
        if ((Math.max(l, page) + 0.05) / (Math.min(l, page) + 0.05) >= 4.5) return c;
    }
    return to;
}
/**
 * Text on the accent (a primary button's label) always readable: the accent follows the ambient light, and a light one
 * (lilac, white) took a white label to white on white (owner 2026-12-09, Health's Describe faults OK). Of white and the
 * accent's own hue deepened, the one with more contrast on it.
 */
function syncOnAccent() {
    const a = C.accent;
    if (!(Array.isArray(a) || (typeof a === 'string' && /^#[0-9a-f]{6}$/i.test(a)))) return;
    const deep = mix(a, '#000000', 0.82), la = lumOf(a), ratio = (l) => (Math.max(l, la) + 0.05) / (Math.min(l, la) + 0.05);
    C.onAccent = ratio(1) >= ratio(lumOf(deep)) ? '#ffffff' : deep;
}
/** The relative luminance (WCAG) of '#rrggbb' or [r, g, b]. */
function lumOf(c) {
    const q = typeof c === 'string' ? [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16)) : c;
    const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
    return 0.2126 * f(q[0]) + 0.7152 * f(q[1]) + 0.0722 * f(q[2]);
}
const colour = (c) => (c && STATUS[c]) || c || C.orange;

/* ---------- glow: a halo of stacked shapes, falling off like a soft blur ---------- */
const GLOW_STEPS = 8;
/** Alpha of halo step k (1 = closest) for a glow of `strength` (0..1). */
function haloAlpha(k, steps, strength) { const f = 1 - (k - 0.5) / steps; return strength * 0.16 * f * f; }

function glowRoundRect(cv, x, y, w, h, r, c, spread, strength) {
    for (let k = spread; k >= 1; k -= spread / GLOW_STEPS) cv.roundRect(x - k, y - k, w + 2 * k, h + 2 * k, r + k, withAlpha(c, haloAlpha(k * GLOW_STEPS / spread, GLOW_STEPS, strength)));
}
function glowArc(cv, cx, cy, r0, r1, a0, a1, c, spread, strength) {
    for (let k = spread; k >= 1; k -= spread / GLOW_STEPS) {
        cv.arc(cx, cy, Math.max(0, r0 - k), r1 + k, a0, a1, withAlpha(c, haloAlpha(k * GLOW_STEPS / spread, GLOW_STEPS, strength)), { round: true });
    }
}
/** Text with a soft glow: the text again on rings of offsets, faint, then the text itself. */
function glowText(cv, str, x, y, size, c, opts, spread, strength) {
    const o = Object.assign({ literal: true }, opts || {});
    for (let rad = spread; rad >= 1; rad -= spread / 4) {
        const a = withAlpha(c, strength * 0.09 * (1 - rad / (spread + 1)));
        for (let i = 0; i < 8; i++) {
            const t = i * Math.PI / 4;
            cv.text(str, x + Math.cos(t) * rad, y + Math.sin(t) * rad, size, a, o);
        }
    }
    return cv.text(str, x, y, size, c, o);
}

/*
 * A BMW 3 Series (G20) from above, nose up (owner, 2026-11-26 22:01: "da lici na bmw g20 odozgo"): the body's outline
 * smoothed through its half profile and mirrored, the glass, the mirrors, the kidney grille, the slim headlights and
 * the L-shaped tail lights. k scales it (1: 304 px long). The one car drawing of every app (owner, 2026-11-26 22:50:
 * the same item everywhere): Tyres pages, How to use, info popups, doors.
 */
const G20_HALF = [[0, -152], [24, -151], [46, -146], [60, -136], [68, -118], [72, -92], [74, -60], [75, -20], [75, 30],
    [75, 70], [74, 100], [71, 122], [64, 138], [48, 148], [24, 152], [0, 153]];
function smoothLoop(pts, n) {
    const out = [], L = pts.length;
    for (let i = 0; i < L; i++) {
        const p0 = pts[(i - 1 + L) % L], p1 = pts[i], p2 = pts[(i + 1) % L], p3 = pts[(i + 2) % L];
        for (let t = 0; t < n; t++) {
            const u = t / n, u2 = u * u, u3 = u2 * u;
            out.push([0, 1].map((j) => 0.5 * (2 * p1[j] + (-p0[j] + p2[j]) * u + (2 * p0[j] - 5 * p1[j] + 4 * p2[j] - p3[j]) * u2 + (-p0[j] + 3 * p1[j] - 3 * p2[j] + p3[j]) * u3)));
        }
    }
    return out;
}
/** The rendered car (lib/car3d.js) when the app ships it, else null. */
function hexRgb(c) { const n = parseInt(String(c).slice(1, 7), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; }
function unitsLib() { try { return require('./garage_units'); } catch (e) { return require('./units'); } }
function car3dLib() { try { return require('./garage_car3d'); } catch (e) { try { return require('./car3d'); } catch (e2) { return null; } } }
/**
 * The G20 from above, nose up, its length 305 k and width about 126 k round (cx, cy): the rendered car where the app
 * ships it (the same model in every app), else the drawing. opts: { tyres: { FL: rgb } } a glow at each tyre.
 */
function carTop(cv, cx, cy, k, opts) {
    const L3 = car3dLib();
    if (L3 && L3.hasSet && L3.hasSet('topv')) {
        L3.drawCar(cv, { x: cx - 70 * k, y: cy - 152.5 * k, w: 140 * k, h: 305 * k }, { yaw: 0, pitch: 0 }, { up: true, floor: false, fit: true, tyres: opts && opts.tyres });
        return;
    }
    carTopDrawn(cv, cx, cy, k);
}
function carTopDrawn(cv, cx, cy, k) {
    const kx = k * 0.84;     // the G20 is 1.83 m wide and 4.71 m long
    const P = (a) => a.map((q) => [cx + q[0] * kx, cy + q[1] * k]);
    const right = G20_HALF, left = G20_HALF.slice(1, -1).reverse().map((q) => [-q[0], q[1]]);
    const body = smoothLoop(right.concat(left), 4);
    cv.fill(P(body), '#262a32');
    cv.stroke(P(body.concat([body[0]])), 2.5 * k, '#5c636f');
    // bonnet creases and the boot line
    cv.stroke(P([[-26, -142], [-34, -98], [-40, -66]]), 1.5 * k, '#3a3f49');
    cv.stroke(P([[26, -142], [34, -98], [40, -66]]), 1.5 * k, '#3a3f49');
    cv.stroke(P([[-50, 120], [0, 126], [50, 120]]), 1.5 * k, '#3a3f49');
    // glass: windscreen, roof, rear window
    cv.fill(P(smoothLoop([[-58, -60], [0, -64], [58, -60], [52, -16], [0, -18], [-52, -16]], 3)), '#11151c');
    cv.roundRect(cx - 49 * kx, cy - 12 * k, 98 * kx, 72 * k, 14 * k, '#2e333c');
    cv.fill(P(smoothLoop([[-49, 64], [0, 62], [49, 64], [55, 100], [0, 106], [-55, 100]], 3)), '#11151c');
    // side windows (a thin dark line along the cabin)
    cv.stroke(P([[-62, -52], [-64, -10], [-64, 40], [-60, 92]]), 3 * k, '#11151c');
    cv.stroke(P([[62, -52], [64, -10], [64, 40], [60, 92]]), 3 * k, '#11151c');
    // mirrors
    [-1, 1].forEach((sd) => cv.fill(P([[sd * 72, -54], [sd * 90, -50], [sd * 90, -40], [sd * 72, -40]]), '#3a3f49'));
    // kidney grille and headlights
    cv.roundRect(cx - 20 * kx, cy - 153 * k, 17 * kx, 5 * k, 2.5 * k, '#9aa1ad');
    cv.roundRect(cx + 3 * kx, cy - 153 * k, 17 * kx, 5 * k, 2.5 * k, '#9aa1ad');
    [-1, 1].forEach((sd) => cv.fill(P([[sd * 34, -149], [sd * 58, -140], [sd * 66, -126], [sd * 50, -136]]), '#e6eef8'));
    // L-shaped tail lights
    [-1, 1].forEach((sd) => cv.fill(P([[sd * 40, 150], [sd * 64, 140], [sd * 70, 124], [sd * 64, 128], [sd * 58, 138], [sd * 40, 145]]), '#e0302c'));
}
/** Where carTop's wheels are, for k: { FL: [x, y], ... } (the tyre centres, half under the body). */
function carWheels(cx, cy, k) {
    const o = {};
    [['FL', -1, -1], ['FR', 1, -1], ['RL', -1, 1], ['RR', 1, 1]].forEach((w) => { o[w[0]] = [cx + w[1] * 67 * k, cy + w[2] * 92 * k, w[1]]; });
    return o;
}
/** carTop with its four tyres, each in colour cols[wheel] (a tyre wider by squash[wheel] px: a soft one). */
function carWithTyres(cv, cx, cy, k, cols, squash) {
    const W = carWheels(cx, cy, k), L3 = car3dLib();
    if (L3 && L3.hasSet && L3.hasSet('topv')) {
        // the rendered car's own tyres, each lit in its colour
        const ty = {};
        Object.keys(W).forEach((n) => { const c = (cols && cols[n]) || null; if (c) ty[n] = typeof c === 'string' ? hexRgb(c) : c.slice(0, 3); });
        carTop(cv, cx, cy, k, { tyres: ty });
        return W;
    }
    Object.keys(W).forEach((n) => { const q = W[n], sq = (squash && squash[n]) || 0; cv.roundRect(q[0] - 12 * k - sq / 2, q[1] - 30 * k, 24 * k + sq, 60 * k, 10 * k, (cols && cols[n]) || '#5c636f'); });
    carTop(cv, cx, cy, k);
    return W;
}

/* ---------- the zoomed canvas (ZOOM, above) ---------- */

const ZPASS = { alpha: 1, noclip: 1, clear: 1, words: 1, reset: 1, append: 1, xf: 1 };
/**
 * The recorder rec as the apps draw on it: W x H logical px, ZOOM times bigger in the recording. Anchored at
 * (0, ay): ay = RAIL_TOP with the side menu (the top of what the screen shows), else 0. Reading .w, .h, .extra gives
 * logical sizes; .__raw is rec itself (what goes to the kit), .__zk the zoom. A zoom of 1 returns rec.
 */
const MIN_TEXT = 20;
/*
 * One type scale for every app (owner 2026-12-09 03:16, 03:28: nothing too small to read from the seat, the same sizes
 * everywhere). An app asks for any size; what is drawn is the step it falls on. From 23 on a size is a heading or a number
 * of its own and stays.
 */
const TYPE = [[14.5, 17], [16.6, 19], [18.6, 20.5], [23, 23]];
function typeSize(s) { for (let i = 0; i < TYPE.length; i++) if (s < TYPE[i][0]) return Math.max(s, TYPE[i][1]); return s; }
function zoom(rec, k, ay) {
    k = k || ZOOM;
    if (!rec || k === 1 || rec.__zk) return rec;
    if (ay == null) ay = look.rail && look.menu && !standard(rec) ? RAIL_TOP : 0;
    const X = (x) => x * k, Y = (y) => ay + (y - ay) * k, P = (pts) => pts.map((p) => [p[0] * k, ay + (p[1] - ay) * k]);
    const sp = (o) => (o && o.spacing ? Object.assign({}, o, { spacing: o.spacing * k }) : o);
    const m = {
        fillRect: (x, y, w, h, c) => rec.fillRect(X(x), Y(y), w * k, h * k, c),
        gradientRect: (x, y, w, h, st) => rec.gradientRect(X(x), Y(y), w * k, h * k, st),
        card: (x, y, w, h, r, st) => rec.card(X(x), Y(y), w * k, h * k, r * k, st),
        roundRect: (x, y, w, h, r, c) => rec.roundRect(X(x), Y(y), w * k, h * k, r * k, c),
        strokeRoundRect: (x, y, w, h, r, lw, c) => rec.strokeRoundRect(X(x), Y(y), w * k, h * k, r * k, lw * k, c),
        rampRect: (x, y, w, h, r, st, sx, sw) => rec.rampRect(X(x), Y(y), w * k, h * k, r * k, st, sx === undefined ? sx : X(sx), sw === undefined ? sw : sw * k),
        circle: (cx, cy, r, c) => rec.circle(X(cx), Y(cy), r * k, c),
        arc: (cx, cy, r0, r1, a0, a1, c, o) => rec.arc(X(cx), Y(cy), r0 * k, r1 * k, a0, a1, c, o),
        line: (xa, ya, xb, yb, lw, c) => rec.line(X(xa), Y(ya), X(xb), Y(yb), lw * k, c),
        // a chart's trace never thinner than 3 screen pixels, a stroke never under 2 (owner 2026-12-01 22:20: nothing
        // microscopic, every chart readable from the seat)
        polyline: (pts, lw, c) => rec.polyline(P(pts), Math.max(3, lw * k), c),
        stroke: (pts, lw, c) => rec.stroke(P(pts), Math.max(2, lw * k), c),
        quad: (pts, c) => rec.quad(P(pts), c),
        triangle: (pts, c) => rec.triangle(P(pts), c),
        convex: (pts, c) => rec.convex(P(pts), c),
        fill: (pts, c, strip) => rec.fill(P(pts), c, strip),
        fillPolys: (polys, c) => rec.fillPolys(polys.map(P), c),
        fillUnder: (pts, by, c) => rec.fillUnder(P(pts), Y(by), c),
        clip: (x, y, w, h) => rec.clip(X(x), Y(y), w * k, h * k),
        image: (id, x, y, w, h) => rec.image(id, X(x), Y(y), w * k, h * k),
        blit: (L, x, y) => rec.blit(L, X(x), Y(y)),
        // a press lights what was pressed for a moment (OS X answers every touch), then runs it
        target: (x, y, w, h, run, key, r, face) => rec.target(X(x), Y(y), w * k, h * k, typeof run === 'function' ? function () { press.at = Date.now(); press.box = face || { x: x, y: y, w: w, h: h, r: r == null ? 6 : r, key: String(key || '') }; return run.apply(this, arguments); } : run, key, r == null ? r : r * k),
        // no text under MIN_TEXT screen pixels: axis numbers and small notes grow to it (owner 2026-12-01 22:20)
        text: (str, x, y, size, c, o) => { const r = rec.text(str, X(x), Y(y), Math.max(MIN_TEXT, typeSize(size) * k), c, sp(o)); return typeof r === 'number' ? r / k : r; },
        textWidth: (str, size, o) => rec.textWidth(str, Math.max(MIN_TEXT, typeSize(size) * k), sp(o)) / k,
    };
    return new Proxy(rec, {
        get(t, key) {
            if (key === '__raw') return t;
            if (key === '__zk') return k;
            if (key === '__zy') return ay;
            if (key === 'w') return (t.w || RW) / k;
            if (key === 'h') return H;
            if (key === 'extra') return ay + (RH + (Number(t.extra) || 0) - ay) / k - RH;
            if (Object.prototype.hasOwnProperty.call(m, key)) return m[key];
            const v = t[key];
            return typeof v === 'function' && !ZPASS[key] ? v.bind(t) : typeof v === 'function' ? v.bind(t) : v;
        },
        set(t, key, v) { t[key] = v; return true; },
    });
}
/** A cached layer for a zoomed canvas: drawn at ZOOM times its size (sharp), blitted at the zoomed place. */
function layer(key, w, h, draw, textScale) {
    if (shift.from) { const d0 = draw; draw = (c) => settled(() => d0(c)); }
    key += '|' + look.theme + '|' + (shift.from ? shift.to.accent : C.accent) + (look.tintDeg != null ? '|t' + look.tintDeg : '');
    if (ZOOM === 1) return G.layer(key, w, h, draw, textScale);
    return G.layer(key + '|z' + ZOOM, Math.ceil(w * ZOOM), Math.ceil(h * ZOOM), (c) => draw(zoom(c, ZOOM, 0)), textScale);
}
/** n px of the old 1600 px page as px of this one (W): the pages' fixed widths keep their share of the width. */
function pw(n) { return Math.round(n * W / RW); }
/** A logical point from a raw one (a touch the kit hands over): the inverse of the zoomed canvas. */
/** Pictures for the README, the PR and the site (tools/*_shots.js): a page as tall as on the car's screen (the room
 *  under the 1600 x 520 drawing the car gives, GARAGE_EXTRA logical px, 150 by default). */
const SHOT_EXTRA = (typeof process !== 'undefined' && process.env && process.env.GARAGE_EXTRA != null) ? Number(process.env.GARAGE_EXTRA) || 0 : 150;
function shotRec(Recorder) { look.clean = process.env.GARAGE_DEMO_MARK !== '1'; const r = new Recorder(RW, RH + SHOT_EXTRA); r.extra = SHOT_EXTRA; return zoom(r); }
function unzoom(x, y) {
    const ay = look.rail && look.menu && !look.standard ? RAIL_TOP : 0;
    return { x: x / ZOOM, y: ay + (y - ay) / ZOOM };
}

/* ---------- page parts ---------- */

/*
 * Sport (D30: Sport mode uses a red glow and a red tinted background): setSport(true) turns the page red and the
 * chrome's accent a light red, as the car's own screens do in Sport. Data colours never change (D14).
 */
const BLUE = { accent: C.accent, bgTop: C.bgTop, bgBottom: C.bgBottom, bar: C.bar };
const RED = { accent: '#ff6a5c', bgTop: '#5a1f24', bgBottom: '#0b0507', bar: '#3a1418' };
function setSport(on) {
    on = !!on;
    if (look.sport === on) return;
    look.sport = on;
    Object.assign(C, on ? RED : BLUE);
}
function isSport() { return !!look.sport; }
/**
 * The page background (D30): the deep blue of the car's newest system, lightest at the top a little right of the
 * middle and darkest at the bottom and at the edges, as a soft light from above. Cached.
 */
function background(cv, w, h) {
    shiftStep();
    if (!look.upSeen) { look.upFn = null; look.upTitle = null; }
    look.upSeen = false;
    if (!look.subSeen) look.subRail = null;
    look.subSeen = false;
    w = w || cv.w || W; h = h || cv.h || H;
    // with the side menu the picture covers the rail left of x 0 and the room below the page (cv.extra) too
    // (on the whole-screen page a few px further: the kit rounds the rail's width, and no dark hairline may show at the
    // screen's left edge)
    const x0 = look.rail && menuOn(cv) ? -railSpan() - (fullCol() ? 4 : 0) : 0;
    if (x0) { w -= x0; h += Math.max(0, Math.floor(cv.extra || 0)) + 24; } else h += Math.max(0, Math.floor(cv.extra || 0));
    // the page's light as a picture (the renderer has no blur, and shapes band): every pixel worked out once, with
    // a grain of noise so no step shows (owner 2026-12-01 20:45: "koliko njihova pozadina ima boja ... 1/1")
    // at half the screen's pixels, drawn smoothed: a soft light needs no more, it stays under 2048 a side (what
    // the car's renderer holds) and costs a quarter of the memory
    const k = (cv.__zk || 1) / 2, pw = Math.ceil(w * k), ph = Math.ceil(h * k);
    const id = bgPicture(pw, ph), old = shift.from ? bgMade.was : null;
    cv.image(id, x0, 0, pw / k, ph / k);
    if (old) faded(cv, 1 - shift.k, () => cv.image(old, x0, 0, pw / k, ph / k));
    look.bgAt = [id, x0, 0, pw / k, ph / k, w, h];
    bgLife(cv, x0, w, h);
}
/*
 * The background lives (owner, 2026-12-01 20:23: "treba da imaju glow, animaciju ... i kao zvezdice na nebu,
 * tackice"; the OS X video, 28:09: a wide soft light drifting behind the page and fine specks over the blue): two
 * glows that wander slowly, and specks that brighten and fade on their own. Its time moves in twelfths of a
 * second, so a page that otherwise stands still sends a new frame twelve times a second, not at the screen's rate.
 */
/*
 * The background picture, as OS X lights its pages (the video at 28:09 and 46:20, the owner's photos 20:42 and 20:45):
 * deep navy in the top left corner, a vivid blue across the middle, a wide cyan haze right of the middle, slanted veils
 * of light like an aurora, darker towards the bottom edge. The light theme: a pale sky, the same haze faint.
 * Made once per size and theme (about a second on the head unit at worst), uploaded once.
 */
/*
 * The preview looks (look.style), from the OS X reference photos (Company projects/garage/design/osx-reference a-01,
 * b-01, b-05, b-29): a page that is mostly dark, with one wide soft light, no specks, and a vignette that sinks the
 * edges, so the frosted tiles over it read as glass.
 *   deep: a-01, near black with a blue light right of the middle and a teal glow low
 *   blue: b-05, the settings pages: a calmer, less saturated blue, darkest top left and at the bottom
 * Light (both): a cool blue grey, never white, palest up right, lilac low left, a slate vignette.
 */
function stylePixel(u, v, dark, aspect) {
    const sm = (a) => a * a * (3 - 2 * a);
    const blob = (cx, cy, rx, ry) => { const x = (u - cx) / rx, y = (v - cy) / ry; return Math.exp(-(x * x + y * y)); };
    const vig = sm(Math.min(1, Math.sqrt(Math.pow((u - 0.52) * 1.15, 2) + Math.pow((v - 0.42) * 1.35, 2)) / 0.85));
    let c;
    if (!dark) {
        // the owner's photo of the car's light theme (2026-12-03 15:02): never white; a cool blue grey, palest up right,
        // a soft lilac blue to the left and low, a faint teal low right, the edges a deeper slate
        c = [206, 215, 229];
        const l = blob(0.72, 0.18, 0.6, 0.6);
        c = [c[0] + (238 - c[0]) * l, c[1] + (242 - c[1]) * l, c[2] + (249 - c[2]) * l];
        const li = blob(0.15, 0.7, 0.4, 0.55) * 0.45;
        c = [c[0] + (196 - c[0]) * li, c[1] + (202 - c[1]) * li, c[2] + (226 - c[2]) * li];
        const te = blob(0.85, 0.9, 0.35, 0.3) * 0.3;
        c = [c[0] + (200 - c[0]) * te, c[1] + (222 - c[1]) * te, c[2] + (230 - c[2]) * te];
        if (OSX) {
            // fade-out sheets of light as on the car (2026-12-11): a bright plane from the top right with one soft edge,
            // a deeper lilac sweep across the lower left
            const A = aspect || 2.6, side = (ax, ay, bx, by) => { const dx = (bx - ax) * A, dy = by - ay; return ((u - ax) * A * dy - (v - ay) * dx) / Math.hypot(dx, dy); };
            const cl = (a) => Math.max(0, Math.min(1, a));
            const s1 = sm(cl(0.5 - side(0.36, 1.05, 0.72, -0.05) / 0.25)) * 0.55;
            c = [c[0] + (246 - c[0]) * s1, c[1] + (248 - c[1]) * s1, c[2] + (252 - c[2]) * s1];
            const s2 = sm(cl(0.5 + side(-0.05, 0.5, 0.55, 1.1) / 0.18)) * 0.45;
            c = [c[0] + (184 - c[0]) * s2, c[1] + (190 - c[1]) * s2, c[2] + (218 - c[2]) * s2];
        }
        const k = vig * 0.22;
        return [c[0] * (1 - k) + 168 * k, c[1] * (1 - k) + 180 * k, c[2] * (1 - k) + 202 * k];
    }
    if (look.style === 'osx') {
        // measured point by point off the owner's OS X photos (b-05, b-37; 2026-12-11), a tenth deeper than the photos
        // (a camera brightens a screen): navy at every edge (8, 42, 88), one wide soft light right of the middle and
        // above it (14, 152, 226) that falls off faster to the right and down; the blue keeps its depth longer than the
        // green, so the light's rim is a saturated blue, never a grey one; no pattern, no specks, no streak
        const dx = (u - 0.55) / (u > 0.55 ? 0.28 : 0.32), dy = (v - 0.4) / (v > 0.4 ? 0.27 : 0.34);
        const g = Math.exp(-(dx * dx + dy * dy));
        c = [8 + 6 * g, 40 + 112 * Math.pow(g, 0.75), 86 + 146 * Math.pow(g, 0.5)];
        // a breath of light along the top, the bottom a little deeper
        const tp = Math.max(0, 1 - v / 0.25) * 0.12, bt = sm(Math.max(0, (v - 0.6) / 0.4)) * 0.22;
        c = [c[0], c[1] + (100 - c[1]) * tp * (1 - g), c[2] + (180 - c[2]) * tp * (1 - g)];
        // the sheets of light the photos show (b-22, b-37 at a high contrast, 2026-12-11): wide slanted planes, each
        // with one soft edge, laid over each other: a cyan sheet from the top right whose edge runs down to the left,
        // a darker sweep across the low left corner, and a faint lit band just above that sweep
        const A = aspect || 2.6;
        const side = (ax, ay, bx, by) => { const dx = (bx - ax) * A, dy = by - ay, L = Math.hypot(dx, dy); return ((u - ax) * A * dy - (v - ay) * dx) / L; };
        const cl = (a) => Math.max(0, Math.min(1, a));
        const s1 = sm(cl(0.5 - side(0.34, 1.05, 0.7, -0.05) / 0.22)) * (1 - v * 0.4) * 0.6;
        c = [c[0] + (10 - c[0]) * s1, c[1] + (150 - c[1]) * s1, c[2] + (228 - c[2]) * s1];
        const d2 = side(-0.05, 0.5, 0.55, 1.1), s2 = sm(cl(0.5 + d2 / 0.16)) * 0.6;
        c = [c[0] * (1 - s2 * 0.5), c[1] * (1 - s2 * 0.55), c[2] * (1 - s2 * 0.45)];
        const s3 = Math.exp(-Math.pow((d2 + 0.1) / 0.05, 2)) * 0.42 * (1 - sm(cl(u / 0.7)));
        // a second, fainter sheet low on the right, so the open page under the content carries light too
        const s4 = sm(cl(0.5 - side(0.62, 1.1, 1.05, 0.35) / 0.2)) * sm(cl((v - 0.45) / 0.3)) * 0.38;
        c = [c[0] + (8 - c[0]) * s4, c[1] + (112 - c[1]) * s4, c[2] + (196 - c[2]) * s4];
        c = [c[0] + (10 - c[0]) * s3, c[1] + (130 - c[1]) * s3, c[2] + (215 - c[2]) * s3];
        return [c[0] * 0.9 * (1 - bt), c[1] * 0.9 * (1 - bt), c[2] * 0.9 * (1 - bt * 0.8)];
    }
    if (look.style === 'night') {
        // BMW's own picture of OS X (the owner's pick, 2026-12-11, press picture "bmw_idrive_os_x_36"): a near black
        // slate navy (6, 15, 30) at every edge, one calm blue light in the middle (2, 34, 68) that is wider than high,
        // a faint lighter sweep slanting across the upper part; nothing saturated, nothing bright
        const dx = (u - 0.52) / 0.36, dy = (v - 0.42) / 0.36, g = Math.exp(-(dx * dx + dy * dy));
        c = [6 - 4 * g, 15 + 21 * Math.pow(g, 0.85), 30 + 40 * Math.pow(g, 0.75)];
        const A = aspect || 2.6, sw = Math.exp(-Math.pow(((u - 0.2) * A * 0.35 + (v - 0.1)) / 0.12, 2)) * 0.25 * (1 - g);
        c = [c[0] + (12 - c[0]) * sw, c[1] + (40 - c[1]) * sw, c[2] + (70 - c[2]) * sw];
        const bt = sm(Math.max(0, Math.min(1, (v - 0.65) / 0.35))) * 0.25;
        return [c[0] * (1 - bt), c[1] * (1 - bt), c[2] * (1 - bt)];
    }
    if (look.style === 'deep') {
        // BMW's own picture of the iX3 (press P90615074, Lighting): a navy page, (0, 54, 88) at its lightest in the
        // middle, (6, 41, 68) to the left, (8, 22, 35) to the right and (8, 15, 21) at the bottom; the moving lights
        // and the grain (bgLife) add the rest, so this is a little deeper than the photo
        // the owner's photo of the car (19:14) is bluer than BMW's: (0, 47, 109) in the middle, (1, 31, 85) left and low
        c = [1, 26, 74];
        const l1 = blob(0.5, 0.38, 0.6, 0.6) * 0.9, l2 = blob(0.15, 0.3, 0.3, 0.45) * 0.3;
        c = [c[0] + (0 - c[0]) * l1, c[1] + (42 - c[1]) * l1, c[2] + (100 - c[2]) * l1];
        c = [c[0] + (4 - c[0]) * l2, c[1] + (36 - c[1]) * l2, c[2] + (92 - c[2]) * l2];
        const k = vig * 0.55;
        return [c[0] * (1 - k), c[1] * (1 - k) + 14 * k, c[2] * (1 - k) + 46 * k];
    }
    // blue
    c = [6, 32, 70];
    const l1 = blob(0.62, 0.38, 0.55, 0.75) * 0.9, l2 = blob(0.42, 0.9, 0.45, 0.28) * 0.35;
    c = [c[0] + (14 - c[0]) * l1, c[1] + (84 - c[1]) * l1, c[2] + (150 - c[2]) * l1];
    c = [c[0] + (8 - c[0]) * l2, c[1] + (96 - c[1]) * l2, c[2] + (138 - c[2]) * l2];
    const k = vig * 0.45;
    return [c[0] * (1 - k), c[1] * (1 - k), c[2] * (1 - k)];
}
const BG_IDS = [0x6a2b6001, 0x6a2b6005], VEIL_ID = 0x6a2b6002;
const bgMade = { key: null, id: BG_IDS[0], was: null };       // was: the picture before, while it fades out
function bgPicture(pw, ph) { return settled(() => bgMake(pw, ph)); }
function bgMake(pw, ph) {
    const key = pw + 'x' + ph + '|' + look.theme + '|' + C.bgTop + C.accent + '|' + look.tintDeg + '|' + look.style;
    if (bgMade.key === key) return bgMade.id;
    const R = kit('record'), px = new Uint8Array(pw * ph * 4), dark = look.theme !== 'light';
    const hx = (c) => { const n = parseInt(c.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; };
    const top = hx(C.bgTop), bot = hx(C.bgBottom), deep = dark ? [5, 26, 66] : [214, 226, 240], acc = hx(C.accent);
    const haze = dark ? [38, 150, 240] : [255, 255, 255];
    let seed = 7;
    // dark: measured off the owner's photo of OS X (2026-12-01 21:55): one wide light a little left of the middle and
    // above it, a saturated cyan blue (10 132 202) with almost no red, falling to navy (6 48 111) top left and to a deep
    // blue (6 38 78) at the bottom and right edges, a teal tint low in the middle (4 130 185)
    // (a little deeper than the photo in the middle, so every text on it holds WCAG's 4.5 : 1)
    const C0 = dark ? [6, 88, 150] : [255, 255, 255], C1 = dark ? [5, 66, 126] : top, C2 = dark ? [5, 34, 72] : bot;
    // a soft light: worked out on every eighth pixel and smoothed between, the grain on every pixel (every pixel worked out
    // held the head unit for about a second at each start and each change of colour)
    const MESH = (dark && (look.style === 'osx' || look.style === 'night')) || (!dark && OSX) ? 2 * Math.PI / 4.5 : 0;
    const STEP = 8, gw = Math.ceil(pw / STEP) + 1, gh = Math.ceil(ph / STEP) + 1, soft = new Float32Array(gw * gh * 3), white = look.tintDeg != null, kk = pageK();
    for (let gy = 0; gy < gh; gy++) {
        const v = gy * STEP / ph;
        for (let gx = 0; gx < gw; gx++) {
            const u = gx * STEP / pw, i = (gy * gw + gx) * 3;
            let r, g, b;
            if (look.style) {
                const q = stylePixel(u, v, dark, pw / ph);
                r = q[0]; g = q[1]; b = q[2];
            } else if (dark) {
                const dx = (u - 0.55) / 0.5, dy = (v - 0.4) / 0.78, d = Math.min(1.6, Math.sqrt(dx * dx + dy * dy));
                if (d < 0.7) { const f = ease3(d / 0.7); r = C0[0] + (C1[0] - C0[0]) * f; g = C0[1] + (C1[1] - C0[1]) * f; b = C0[2] + (C1[2] - C0[2]) * f; }
                else { const f = ease3(Math.min(1, (d - 0.7) / 0.75)); r = C1[0] + (C2[0] - C1[0]) * f; g = C1[1] + (C2[1] - C1[1]) * f; b = C1[2] + (C2[2] - C1[2]) * f; }
                // the teal low in the middle
                const tx = (u - 0.45) / 0.3, ty = (v - 0.72) / 0.3, tl = Math.exp(-(tx * tx + ty * ty)) * 0.35;
                r += (4 - r) * tl; g += (104 - g) * tl; b += (150 - b) * tl;
                // a faint slanted veil, the aurora
                const av = u + v * 0.42, veil = Math.exp(-Math.pow((av - 0.86) / 0.07, 2)) * 0.07 + Math.exp(-Math.pow((av - 0.62) / 0.05, 2)) * 0.05;
                r += 10 * veil * 4; g += 60 * veil * 4; b += 90 * veil * 4;
            } else {
                // light: a pale sky, the same light faint
                const d = Math.min(1, u * 0.75 + v * 0.45);
                r = top[0] + (bot[0] - top[0]) * d; g = top[1] + (bot[1] - top[1]) * d; b = top[2] + (bot[2] - top[2]) * d;
                const hx2 = (u - 0.6) / 0.45, hy = (v - 0.38) / 0.6, hz = Math.exp(-(hx2 * hx2 + hy * hy) * 1.8) * 0.5;
                r += (255 - r) * hz; g += (255 - g) * hz; b += (255 - b) * hz;
                const low = Math.max(0, v - 0.75) / 0.25 * 0.06;
                r *= 1 - low; g *= 1 - low; b *= 1 - low;
            }
            // following the ambient light: turned to its hue, the brightness kept
            if (white) { const t = turned([r, g, b]); r = t[0] * kk; g = t[1] * kk; b = t[2] * kk; }
            soft[i] = r; soft[i + 1] = g; soft[i + 2] = b;
        }
    }
    for (let y = 0, i = 0; y < ph; y++) {
        const gy = y / STEP, y0 = gy | 0, ty = gy - y0;
        for (let x = 0; x < pw; x++, i += 4) {
            const gx = x / STEP, x0 = gx | 0, tx = gx - x0, q = (y0 * gw + x0) * 3, d = q + gw * 3;
            // grain, so no band shows
            seed = (seed * 1103515245 + 12345) & 0x7fffffff;
            const n = (((seed >> 16) & 255) / 255 * 3 - 1.5) * kk, e = (1 - tx) * (1 - ty), f = tx * (1 - ty), g = (1 - tx) * ty, h = tx * ty;
            // OS X's relief (b-37 at a high contrast): a fine diagonal mesh of points pressed into the glass, seen
            // only where the light falls on it; a cosine lattice, so it has no hard pixel and scales smoothly
            let rel = 1;
            if (MESH) { const lum = (soft[q + 2] * e + soft[q + 5] * f + soft[d + 2] * g + soft[d + 5] * h) / 255; rel = 1 + (!dark ? 0.03 : look.style === 'night' ? 0.28 * Math.min(1, lum * 4) : 0.2 * Math.min(1, lum * 1.4)) * (Math.cos(MESH * (x + y)) + Math.cos(MESH * (x - y))) * 0.5; }
            for (let c = 0; c < 3; c++) { const w = (soft[q + c] * e + soft[q + c + 3] * f + soft[d + c] * g + soft[d + c + 3] * h) * rel + n; px[i + c] = w < 0 ? 0 : w > 255 ? 255 : w; }
            px[i + 3] = 255;
        }
    }
    const id = bgMade.key === null ? BG_IDS[0] : BG_IDS[1 - BG_IDS.indexOf(bgMade.id)];
    bgMade.was = bgMade.key !== null && bgMade.key.split('|')[0] === key.split('|')[0] ? bgMade.id : null;
    R.setImage(id, pw, ph, px);
    bgMade.key = key; bgMade.id = id;
    return id;
}
/** A moving veil of light (added over the picture: premultiplied with alpha 0), soft, slanted, cyan. */
const veilMade = { key: null };
function veilPicture(vw, vh) {
    const key = vw + 'x' + vh + '|' + C.accent;
    if (veilMade.key === key) return VEIL_ID;
    const R = kit('record'), px = new Uint8Array(vw * vh * 4), acc = (() => { const n = parseInt(C.accent.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; })();
    for (let y = 0; y < vh; y++) {
        const v = y / vh, fall = Math.exp(-Math.pow((v - 0.42) / 0.55, 2));
        for (let x = 0; x < vw; x++) {
            const u = x / vw, a = u + (v - 0.5) * 0.5;
            const f = (Math.exp(-Math.pow((a - 0.5) / 0.08, 2)) + 0.5 * Math.exp(-Math.pow((a - 0.3) / 0.05, 2))) * fall * 13;
            const i = (y * vw + x) * 4;
            px[i] = Math.min(255, f * (acc[0] / 255 * 0.8)); px[i + 1] = Math.min(255, f * (acc[1] / 255 * 0.9)); px[i + 2] = Math.min(255, f); px[i + 3] = 0;
        }
    }
    R.setImage(VEIL_ID, vw, vh, px);
    veilMade.key = key;
    return VEIL_ID;
}
const STARS = (() => {
    let seed = 961;
    const r = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    const out = [];
    for (let i = 0; i < 90; i++) out.push({ x: r(), y: r(), s: 0.7 + r() * 0.9, p: r() * Math.PI * 2, f: 0.25 + r() * 0.6, a: 0.35 + r() * 0.65 });
    return out;
})();
/*
 * OS X's page is alive and has a grain (owner 2026-12-03 19:09: "pozadina je animirana, krece se"; 19:10, his photo of
 * the car: "i teksturu ima"): two wide soft lights drift slowly behind everything, and over the whole page lies a
 * fine grid of dots in staggered rows (the photo: about 8 px apart on the screen, teal dots a few levels lighter than
 * the navy). Both are pictures made once: the dots a tile of 512 x 448 device pixels drawn edge to edge at 1 : 1, the
 * lights one soft round picture drawn large. Dark page: the dots and lights add light (premultiplied, alpha 0).
 * Light page: the dots darken a little, the lights are white.
 */
const TEX_ID = 0x6a2b6003, GLOW_ID = 0x6a2b6004, TEX_W = 512, TEX_H = 448, DOT = 8;
const texMade = { key: null }, glowMade = { key: null };
function texPicture() { return settled(texMake); }
function texMake() {
    const dark = look.theme !== 'light', key = look.theme + '|' + look.tintDeg;
    if (texMade.key === key) return TEX_ID;
    const R2 = kit('record'), px = new Uint8Array(TEX_W * TEX_H * 4), rowH = DOT * 0.875;
    const dot = dark ? tint([34, 84, 104]).map((v) => v * pageK()) : [24, 44, 74];
    // one cell of the grid (8 x 14) worked out, the rest repeats it
    for (let y = 0; y < 14; y++) {
        for (let x = 0; x < DOT; x++) {
            // the nearest dot in a staggered grid (every other row half a step over), soft edged
            const ry = Math.round(y / rowH), off = (ry & 1) ? DOT / 2 : 0, rx = Math.round((x - off) / DOT);
            let d = Math.hypot(x - (rx * DOT + off), y - ry * rowH);
            const ry2 = ry + (y > ry * rowH ? 1 : -1), off2 = (ry2 & 1) ? DOT / 2 : 0, rx2 = Math.round((x - off2) / DOT);
            d = Math.min(d, Math.hypot(x - (rx2 * DOT + off2), y - ry2 * rowH));
            const f = Math.max(0, Math.min(1, (2.9 - d) / 1.6)), a = f * f * (3 - 2 * f), i = (y * TEX_W + x) * 4;
            if (dark) { px[i] = dot[0] * a * 0.25; px[i + 1] = dot[1] * a * 0.25; px[i + 2] = dot[2] * a * 0.25; px[i + 3] = 0; }
            else { const al = a * 0.07; px[i] = dot[0] * al; px[i + 1] = dot[1] * al; px[i + 2] = dot[2] * al; px[i + 3] = Math.round(al * 255); }
        }
    }
    const all = new Uint32Array(px.buffer);
    for (let y = 0; y < TEX_H; y++) for (let x = 0; x < TEX_W; x++) all[y * TEX_W + x] = all[(y % 14) * TEX_W + x % DOT];
    R2.setImage(TEX_ID, TEX_W, TEX_H, px);
    texMade.key = key;
    return TEX_ID;
}
function glowPicture() { return settled(glowMake); }
function glowMake() {
    const dark = look.theme !== 'light', key = look.theme + '|' + look.tintDeg, S = 256;
    if (glowMade.key === key) return GLOW_ID;
    const R2 = kit('record'), px = new Uint8Array(S * S * 4), c = dark ? tint([10, 76, 176]).map((v) => v * pageK()) : [255, 255, 255];
    const bell = new Float32Array(S), end = new Float32Array(S);
    for (let x = 0; x < S; x++) { const u = (x + 0.5) / S - 0.5; bell[x] = Math.exp(-u * u * 14); end[x] = Math.max(0, 1 - 4 * u * u); }
    for (let y = 0; y < S; y++) {
        for (let x = 0; x < S; x++) {
            const g = bell[x] * bell[y] * Math.min(end[x], end[y]), i = (y * S + x) * 4;
            if (dark) { px[i] = c[0] * g * 0.28; px[i + 1] = c[1] * g * 0.28; px[i + 2] = c[2] * g * 0.28; px[i + 3] = 0; }
            else { const al = g * 0.45; px[i] = 255 * al; px[i + 1] = 255 * al; px[i + 2] = 255 * al; px[i + 3] = Math.round(al * 255); }
        }
    }
    R2.setImage(GLOW_ID, S, S, px);
    glowMade.key = key;
    return GLOW_ID;
}
function bgLife(cv, x0, w, h) {
    const t = look.still ? 0 : Math.floor(Date.now() / 1000 * 12) / 12, dark = look.theme !== 'light';
    if (look.style === 'osx' || look.style === 'night') {
        // OS X's page lives (the video at 28:09): two wide soft lights drift very slowly over the still picture, added
        // light only, so no edge ever shows; moved twice a second, a step too small to see
        const t2 = look.still ? 0 : Math.floor(Date.now() / 500) / 2, gid = glowPicture();
        const L = [[0.58 + 0.12 * Math.sin(t2 / 21), 0.34 + 0.08 * Math.cos(t2 / 27), 0.9, 1.3], [0.3 + 0.14 * Math.cos(t2 / 33), 0.78 + 0.06 * Math.sin(t2 / 25), 0.7, 0.9]];
        L.forEach((l) => { const gw = w * l[2], gh = h * l[3]; cv.image(gid, x0 + w * l[0] - gw / 2, h * l[1] - gh / 2, gw, gh); });
        return;
    }
    if (look.style) {
        // the two lights move twice a second, not 12 times: a step of a few pixels on a soft light is not seen, and the
        // renderer draws a whole frame 2 times a second instead of 12 (owner 2026-12-04 02:24: the renderer has to get
        // faster). Not still: with nothing changing no new frame went out, and a first frame the HMI had not shown yet
        // stayed black (Exhaust opened on a black screen, owner 2026-12-04 03:08)
        const t = look.still ? 0 : Math.floor(Date.now() / 500) / 2;
        const gid = glowPicture();
        const L = [[0.6 + 0.16 * Math.sin(t / 17), 0.32 + 0.12 * Math.cos(t / 23), 1.1, 1.5], [0.28 + 0.18 * Math.cos(t / 29), 0.82 + 0.1 * Math.sin(t / 19), 0.9, 1.1]];
        L.forEach((l) => { const gw = w * l[2], gh = h * l[3]; cv.image(gid, x0 + w * l[0] - gw / 2, h * l[1] - gh / 2, gw, gh); });
        // the grain, edge to edge at the screen's own pixels
        const tid = texPicture(), zk = cv.__zk || 1, tw = TEX_W / zk, th = TEX_H / zk;
        for (let yy = 0; yy < h; yy += th) for (let xx = x0; xx < x0 + w; xx += tw) cv.image(tid, xx, yy, tw, th);
        return;
    }
    if (look.still) return;
    // the aurora moves: a veil of light drifting slowly sideways and back over about forty seconds
    if (dark && !look.style) {
        const k = (cv.__zk || 1) / 2, vw = Math.ceil(w * 0.5 * k), vh = Math.ceil(h * k);
        const id = veilPicture(vw, vh);
        cv.image(id, x0 + w * (0.36 + 0.12 * Math.sin(t / 13)), 0, vw / k, vh / k);
    }
    if (!dark || look.style) return;
    // the specks: fine points of light that come and go
    STARS.forEach((st) => {
        const a = st.a * (0.5 + 0.5 * Math.sin(t * st.f + st.p));
        if (a < 0.12) return;
        cv.circle(x0 + st.x * w, st.y * h, st.s, [205, 235, 255, Math.round(120 * a)]);
    });
}
/** The whole drawn area (the rail and the room below the page included): for dimming under a popup. */
function dimAll(cv, a) {
    const x0 = look.rail && menuOn(cv) ? -railSpan() : 0, ex = x0 ? Math.max(0, Math.floor(cv.extra || 0)) + 24 : 0;
    // a scrim that deepens towards the bottom, so the page sinks under the panel instead of a flat grey veil
    const hh2 = (cv.h || H) + ex, light = look.theme === 'light';
    const top = light ? [20, 35, 60, Math.round(70 * a)] : [0, 4, 12, Math.round(140 * a)];
    const bot = light ? [20, 35, 60, Math.round(110 * a)] : [0, 4, 12, Math.round(190 * a)];
    if (cv.card) cv.card(x0, 0, (cv.w || W) - x0, hh2, 0, [[0, top], [1, bot]]);
    else cv.fillRect(x0, 0, (cv.w || W) - x0, hh2, bot);
}

/**
 * App name, top left, orange with a soft glow (cached), and the clock under it (owner, 2026-11-26 18:26): the name's
 * caps centred at y 42, the time centred at y 70. opts: { clock: false } leaves the clock out.
 */
function title(cv, name, x, y, opts) {
    look.railTitle = name;
    if (standard(cv) || menuOn(cv)) return;               // the car's title strip shows the name and its clock (Standard layout)
    const size = 24;
    x = x == null ? 28 : x; y = y == null ? TITLE_CY + Math.round(size * 0.36) : y;   // baseline that centres the caps on TITLE_CY
    const pad = 16, tw = Math.ceil(cv.textWidth(name, size, { font: 'bold', literal: true }));
    cv.blit(layer('p96title|' + name, tw + 2 * pad, size + 2 * pad, (c) => glowText(c, name, pad, pad + size * 0.8, size, C.accent, { font: 'bold' }, 6, 1), cv.textScale), x - pad, y - size * 0.8 - pad);
    if (!(opts && opts.clock === false)) clock(cv, x, CLOCK_CY);
}

/**
 * The car's time (lib/cartime.js: the head unit keeps UTC), HH:MM in 24 h (the kit tells no 12 / 24 h choice of the car), bold 17 px, dim, centred on cy. Every digit
 * sits in a slot of the widest digit's width, so a new minute changes one digit and nothing moves.
 */
const CLOCK_SIZE = 17;
let digitW = 0;
function clock(cv, x, cy, now) {
    const o = { font: 'bold', literal: true };
    if (!digitW) for (let d = 0; d <= 9; d++) digitW = Math.max(digitW, Math.ceil(cv.textWidth(String(d), CLOCK_SIZE, o)));
    const t = T.carTime(now == null ? Date.now() : now), two = (n) => (n < 10 ? '0' : '') + n;
    const str = two(t.getHours()) + ':' + two(t.getMinutes()), base = cy + Math.round(CLOCK_SIZE * 0.36);
    const colonW = Math.ceil(cv.textWidth(':', CLOCK_SIZE, o)) + 2;
    let xx = x;
    for (let i = 0; i < str.length; i++) {
        const ch = str[i], w = ch === ':' ? colonW : digitW;
        cv.text(ch, xx + w / 2, base, CLOCK_SIZE, C.dim, { font: 'bold', literal: true, align: 'center' });
        xx += w;
    }
}

/** Horizontal fade over a bar's ends: the bar colour to clear over `fade` px, so tabs run out softly. */
function fadeEnds(cv, x, y, w, h, r, fade, c) {
    cv.rampRect(x, y, fade, h, 0, [c, withAlpha(c, 0)], x, fade);
    cv.rampRect(x + w - fade, y, fade, h, 0, [withAlpha(c, 0), c], x + w - fade, fade);
}
/** A chevron with round ends: dir -1 left, 1 right. */
function chevron(cv, x, y, size, dir, c) {
    cv.stroke([[x - dir * size * 0.3, y - size * 0.5], [x + dir * size * 0.3, y], [x - dir * size * 0.3, y + size * 0.5]], 3.5, c);
}

/**
 * The page tabs (layout B): pills in a glass bar at the top. The selected one is filled orange with a
 * glow and dark text, the others dim. When the tabs are wider than the bar they scroll sideways: the
 * ends fade out, round-ended arrows show which way there is more, position dots sit under the bar,
 * and the selected tab glides into view. Every tab is a touch and knob target, so the iDrive knob
 * goes through all of them (nextTab() for an app that turns the knob itself).
 * opts: { x, y, w, h, onSelect(i) }. Static parts are cached layers; a frame records the scroll.
 * Draw it right after background(), before title() and header(): it lays the page background back
 * over whatever scrolled out of the bar (the software canvas has no clip).
 * Returns the tab rects as drawn now [{ x, y, w, h }].
 */
function tabs(cv, items, sel, opts) {
    if (menuOn(cv)) return [];            // the header menu holds the pages
    opts = opts || {};
    const x0 = opts.x == null ? headLeft(cv) : opts.x, bh = opts.h || 56, y0 = opts.y == null ? HEAD_CY - bh / 2 : opts.y;
    const size = 20, padX = 28, gap = 8, inset = 6, th = bh - 2 * inset;
    const widths = items.map((str) => Math.ceil(cv.textWidth(str, size, { font: 'bold' })) + 2 * padX);
    const stripW = widths.reduce((a, b) => a + b + gap, 0) - gap;
    // the bar ends where it does in either layout (x 1170): in Standard it also takes the name's place
    const bw = opts.w || (opts.x == null ? 1170 - x0 : 900), inner = bw - 2 * (inset + 4), scrolls = stripW > inner;
    const lefts = [];
    let acc = 0;
    widths.forEach((w) => { lefts.push(acc); acc += w + gap; });
    // scroll: keep the selected tab inside the bar, with a margin for the arrows; glide there
    const margin = scrolls ? 40 : 0;
    let want = 0;
    if (scrolls && sel >= 0 && sel < items.length) {
        want = lefts[sel] + widths[sel] / 2 - inner / 2;
        want = G.clamp(want, -margin, stripW - inner + margin);
    }
    const key = 'p96tabs|' + x0 + '|' + y0, lo = -margin, hi = stripW - inner + margin;
    // a finger swipe (attach) or the arrows move the bar by hand; a new selection glides into view again
    let st = tabScroll.get(key);
    if (!st) { st = { sel: sel, man: null, drag: false }; tabScroll.set(key, st); }
    if (st.sel !== sel) { st.sel = sel; st.man = null; }
    const goal = scrolls && st.man != null ? G.clamp(st.man, lo, hi) : want;
    const off = scrolls ? G.smooth(key, goal, st.drag ? 40 : 10) : 0;
    tabBar = scrolls && opts.onSelect ? { x: x0, y: y0, w: bw, h: bh, st: st, lo: lo, hi: hi, off: off, at: Date.now() } : null;
    const glow = 18;
    // the car's newest system: plain words on the page with one thin line under them, no bar
    // the strip of pills, cached per selection, moved by the scroll
    const sx = x0 + inset + 4 - Math.round(off), sy = y0 + inset;
    if (cv.clip) cv.clip(x0 + 2, y0 - glow, bw - 4, bh + 2 * glow);
    cv.blit(layer('p96tabstrip2|' + items.join('\u0001') + '|' + bh, stripW + 2 * glow, th + 2 * glow, (c) => {
        items.forEach((str, i) => c.text(str, glow + lefts[i] + widths[i] / 2, glow + th / 2 + size * 0.36, size, C.dim, { font: 'bold', align: 'center' }));
    }, cv.textScale), sx - glow, sy - glow);
    // the selected tab: its word turns white and an accent line under it slides to a new tab (owner, 17:48:
    // nothing jumps), as the tabs of the car's newest system do
    if (sel >= 0 && sel < items.length) {
        const px = G.smooth(key + '|px', lefts[sel], 16), pw = G.smooth(key + '|pw', widths[sel], 16);
        items.forEach((str, i) => {
            const mid = lefts[i] + widths[i] / 2;
            if (mid > px && mid < px + pw) cv.text(str, sx + mid, sy + th / 2 + size * 0.36, size, C.accent, { font: 'bold', align: 'center' });
        });
        glowLine(cv, sx + px + pw / 2, y0 + bh - 4, pw - 2 * padX);
    }
    if (scrolls) {
        fadeEnds(cv, x0 + 5, y0 + 3, bw - 10, bh - 6, bh / 2, 110, C.bar);
        if (off > 1) chevron(cv, x0 + 24, y0 + bh / 2, 16, -1, C.accent);
        if (off < stripW - inner - 1) chevron(cv, x0 + bw - 24, y0 + bh / 2, 16, 1, C.accent);
    }
    if (cv.noclip) cv.noclip();
    // the software canvas ignores clip: lay the page background back over what ran out of the bar
    // (so draw tabs() before title() and header())
    const by0 = y0 - glow, by1 = y0 + bh + glow, ph = cv.h || H;
    const bgAt = (y) => mix(C.bgTop, C.bgBottom, G.clamp(y / (ph - 1), 0, 1));
    const band = [[0, bgAt(by0)], [1, bgAt(by1)]];
    if (sx - glow < x0) cv.gradientRect(Math.max(0, sx - glow), by0, x0 - Math.max(0, sx - glow), by1 - by0, band);
    const sr = sx + stripW + glow;
    if (sr > x0 + bw) cv.gradientRect(x0 + bw, by0, sr - x0 - bw, by1 - by0, band);
    if (scrolls) {
        const n = items.length, cx0 = x0 + bw / 2 - (n - 1) * 9;
        for (let i = 0; i < n; i++) cv.circle(cx0 + i * 18, y0 + bh + 9, 3, i === sel ? C.accent : C.dotOff);
    }
    const rects = items.map((str, i) => ({ x: sx + lefts[i], y: sy, w: widths[i], h: th }));
    if (opts.onSelect && cv.target) {
        // the arrows first (the first target under a finger wins): each moves the bar by most of its width
        if (scrolls) {
            const page = (dir) => () => { st.man = G.clamp((st.man != null ? st.man : want) + dir * inner * 0.6, lo, hi); };
            if (off > 1) cv.target(x0, y0, 52, bh, page(-1), 'p96tabsl', bh / 2);
            if (off < stripW - inner - 1) cv.target(x0 + bw - 52, y0, 52, bh, page(1), 'p96tabsr', bh / 2);
        }
        // a tab only where it shows: one scrolled out of the bar is no target (it lay over the status pill)
        rects.forEach((r, i) => {
            const vx = Math.max(r.x, x0 + 4), vw = Math.min(r.x + r.w, x0 + bw - 4) - vx;
            if (vw > 8) cv.target(vx, r.y, vw, r.h, () => opts.onSelect(i), 'p96tab' + i, r.h / 2);
        });
    }
    return rects;
}
/** The bars' hand scroll by key, and the last scrolling bar drawn (attach() swipes it). */
const tabScroll = new Map();
let tabBar = null;
/**
 * A finger on the tab bar (where the kit runs the screen, ctx.onTouch): a swipe moves the bar, a tap without moving
 * presses what is under it (targets: the last frame's). Returns true while the gesture is the bar's.
 */
let tabDrag = null;
function tabTouch(phase, x, y, targets) {
    if (phase === 1) {
        const b = tabBar;
        tabDrag = null;
        if (!b || Date.now() - b.at > 500 || x < b.x || x > b.x + b.w || y < b.y || y > b.y + b.h) return false;
        tabDrag = { x: x, y: y, start: b.off, b: b, moved: false };
        b.st.drag = true;
        return true;
    }
    const d = tabDrag;
    if (!d) return false;
    if (Math.abs(x - d.x) > 12) d.moved = true;
    if (d.moved) d.b.st.man = G.clamp(d.start - (x - d.x), d.b.lo, d.b.hi);
    if (phase === 3) {
        d.b.st.drag = false;
        tabDrag = null;
        if (!d.moved) {
            const q = (targets || []).filter((t) => x >= t.x && x < t.x + t.w && y >= t.y && y < t.y + t.h)[0];
            if (q && q.run) q.run();
        }
    }
    return true;
}
/** The tab after (step 1) or before (step -1) sel, round the end: the knob goes through all tabs. */
function nextTab(sel, n, step) { return n ? ((sel + (step || 1)) % n + n) % n : 0; }

/* ---------- top right: status pill and the two mandatory buttons ---------- */

/** The "?" glyph: a round outline and a question mark. */
function helpGlyph(cv, cx, cy, c) {
    cv.arc(cx, cy, 13.5, 16.5, 0, 360, c);
    cv.text('?', cx, cy + 8, 22, c, { font: 'bold', align: 'center', literal: true });
}
/** The gear glyph: eight round-ended teeth, a ring, a hub. */
function gearGlyph(cv, cx, cy, c) {
    for (let k = 0; k < 8; k++) {
        const a = k * Math.PI / 4;
        cv.line(cx + 11 * Math.cos(a), cy + 11 * Math.sin(a), cx + 17 * Math.cos(a), cy + 17 * Math.sin(a), 6, c);
    }
    cv.arc(cx, cy, 8, 12, 0, 360, c);
    cv.circle(cx, cy, 4, c);
}
/** A round glass icon button, kind 'help' or 'settings'; lit (filled accent, dark glyph) on its own page. No label under it: it would push the button off the header's centre line (owner, 17:17). */
function iconButton(cv, cx, cy, kind, lit) {
    const r = 30, glow = 4, S = r + glow;
    cv.blit(layer('p96btn|' + kind + (lit ? '|lit' : ''), 2 * S + 40, 2 * S, (c) => {
        const x = S + 20, g = lit ? C.onAccent : C.accent;
        if (lit) c.circle(x, S, r, C.accent);
        else { c.circle(x, S, r, C.glassFill); c.arc(x, S, r - 1.5, r, 0, 360, C.glassLine); }
        if (kind === 'help') helpGlyph(c, x, S, g); else gearGlyph(c, x, S, g);
    }, cv.textScale), cx - S - 20, cy - S);
}
/* ---------- demo data: On or Off, never by itself (owner, 2026-11-26 20:20, D26) ---------- */

/**
 * The Demo data setting has two values, 'off' (the default: real data from the car) and 'on'. Nothing turns it on
 * by itself: no car, no answer or a missing value never means demo. An old saved 'auto' (or anything else) reads
 * as 'off'.
 */
function demoValue(v) { return v === 'on' || v === true ? 'on' : 'off'; }
/** Is the demo on, for a saved Demo data value (old 'auto' and a missing value: no). */
function demoOn(v) { return demoValue(v) === 'on'; }
/**
 * A settings reader for code that still knows an "auto" demo (the kit's car.js starts its demo drive when no car
 * answers within 5 s): it only ever sees 'on' or 'off' for Demo data, everything else as saved.
 */
function demoSettings(settings) {
    return { get: (k) => (k === 'demo' ? demoValue(settings.get(k)) : settings.get(k)) };
}
/** The words every card shows top right while the demo is on, so nobody takes a sample for the car's value. */
const DEMO_MARK = 'DEMO';
/** The word on a card whose value the unit has not sent for a while (lib/live.js): shown dim, never as the car's now. */
const OLD_MARK = 'OLD';
let demoShown = false;
/** Marks the cards drawn from now on as sample values (header() sets it from opts.demo every frame). */
// the pictures for the README and the site (shotRec) carry no DEMO marks (owner 2026-12-11 11:44); GARAGE_DEMO_MARK=1 keeps them
function setDemo(on) { demoShown = !!on && !look.clean; }
function isDemoShown() { return demoShown; }
/** The small amber "DEMO" on a card's top right, left of its (i). Not cached: it comes and goes with the setting. */
function demoTag(cv, x, y, w, info) {
    if (!demoShown) return;
    cv.text(DEMO_MARK, x + w - (info ? 50 : 20), y + 32, 13, C.amber, { font: 'bold', align: 'right', spacing: 1, literal: true });
}

/** The DEMO pill's size: the same as the LIVE pill, so it sits in its place. */
const PILL_W = 130, PILL_H = 44;
/**
 * A status pill at x, cy: glass, a dot and the word. p (0..1) blends LIVE into DEMO: the colour glides from the
 * live colour to amber and the word changes half way, so a tap on DEMO slides it back to LIVE.
 */
function statusPill(cv, x, cy, word, col, p, demoWord) {
    cv.blit(layer('p96pillbg|' + PILL_W + '|' + PILL_H, PILL_W, PILL_H, (c) => glass(c, 0, 0, PILL_W, PILL_H, PILL_H / 2), cv.textScale), x, cy - PILL_H / 2);
    if (p > 0) cv.strokeRoundRect(x + 1, cy - PILL_H / 2 + 1, PILL_W - 2, PILL_H - 2, PILL_H / 2 - 1, 2, withAlpha(C.amber, 0.85 * p));
    const c = p <= 0 ? col : p >= 1 ? C.amber : mix(col, C.amber, p);
    cv.circle(x + 24, cy, 6, c);
    cv.text(p >= 0.5 ? demoWord || DEMO_MARK : word, x + 40, cy + 7, 18, c, { font: 'bold' });
}
/**
 * The DEMO badge for a page without our header (a page whose menu has faded, or a screen in the car's standard
 * layout): the amber pill at x, cy (its left edge). Tapping it turns the demo off (onOff). Draws nothing when the
 * demo is off, after the pill glided back.
 */
function demoBadge(cv, x, cy, on, onOff) {
    if (look.clean) return;
    const p = anim('p96demobadge', on ? 1 : 0, 260);
    if (p <= 0) return;
    statusPill(cv, x, cy, 'LIVE', C.green, p);
    if (on && onOff && cv.target) cv.target(x, cy - PILL_H / 2, PILL_W, PILL_H, onOff, 'p96demo', PILL_H / 2);
}

/**
 * The How to use topic every app ends with: what Demo data is and how to leave it. The animation: the amber DEMO
 * pill over a card marked DEMO, a tap, the pill gliding back to the green LIVE and the mark gone.
 */
function demoArt(cv, x, y, w, h, t) {
    const ph = ((t || 0) % 4) / 4;                           // 0..0.45 demo, the tap at 0.5, live from 0.62
    const p = ph < 0.5 ? 1 : ph < 0.62 ? 1 - (ph - 0.5) / 0.12 : ph > 0.94 ? (ph - 0.94) / 0.06 : 0;
    const e = p * p * (3 - 2 * p);
    const px = x + w / 2 - PILL_W / 2, py = y + 70;
    statusPill(cv, px, py, 'LIVE', C.green, e);
    if (ph > 0.42 && ph < 0.62) {
        const k = 1 - Math.abs(ph - 0.5) / 0.1;
        cv.circle(px + PILL_W / 2, py, 14 + 12 * (1 - k), withAlpha(C.text, 0.35 * Math.max(0, k)));
    }
    const cx = x + 64, cy = y + 140, cw = w - 128, ch = h - 170;
    cv.roundRect(cx, cy, cw, ch, 22, C.glassFill);
    cv.strokeRoundRect(cx, cy, cw, ch, 22, 1.5, C.glassLine);
    cv.text('OIL', cx + 20, cy + 30, 15, C.dim, { font: 'bold', spacing: 1, literal: true });
    if (e > 0.01) cv.text(DEMO_MARK, cx + cw - 20, cy + 30, 13, withAlpha(C.amber, e), { font: 'bold', align: 'right', spacing: 1, literal: true });
    const v = e > 0.5 ? '104' : '97';
    cv.text(v, cx + 20, cy + 92, 48, C.text, { font: 'num', literal: true });
    cv.text(e > 0.5 ? 'sample value' : 'the car\'s own value', cx + 20, cy + ch - 18, 15, e > 0.5 ? C.amber : C.green, { literal: true });
}
const DEMO_TOPIC = {
    title: 'Demo data', draw: demoArt,
    text: 'Demo data shows sample values, so every page can be seen without a car. It is Off unless you turn it on in ' +
        'Settings, Display: Paget96 Garage never turns it on by itself.\n\nWhile it is on, the pill top right says DEMO in amber ' +
        'where LIVE sits, and every card says DEMO. Tap the DEMO pill (or press the knob on it) and the car\'s own values are ' +
        'back at once. Demo car, in Settings while the demo is on, picks the engine the samples show.',
    note: 'Demo Off and no answer from the car yet: the pill says WAIT and the cards stay empty.',
};

/**
 * The top right of every Paget96 Garage page (owner, 2026-11-26): a status pill (LIVE / DEMO) and two separate
 * round glass buttons, "How to use" (?) and "Settings" (gear). Both pages are mandatory in every app.
 * They sit flush right at the title's margin (28 px); the status pill is left of them.
 * opts: { status: 'LIVE' ('' for none), statusColor: 'ok', demo: bool, onDemo, onHelp, onSettings, right,
 * lit: 'help' | 'settings' }. All on HEAD_CY, no labels under the buttons.
 * With demo (or status 'DEMO') the pill is the amber DEMO pill in LIVE's place, every card drawn after it carries
 * the DEMO mark, and tapping the pill (or the iDrive knob pressed on it) runs onDemo: turn the demo off (D26).
 */
/** The status pill's left edge in the header (right: the header's right edge, default the page margin). */
function pillX(cv, right) { return (right == null ? (cv.w || W) - MARGIN : right) - 30 - 80 - 30 - 52 - PILL_W; }
function header(cv, opts) {
    opts = opts || {};
    // flush right at the title's margin: the Settings button's right edge is the content's right edge
    const right = opts.right == null ? (cv.w || W) - MARGIN : opts.right;
    const setX = right - 30, helpX = setX - 80, px = pillX(cv, right);
    let st = opts.status == null ? 'LIVE' : opts.status, sc = opts.statusColor || 'ok';
    const demo = opts.demo != null ? !!opts.demo : st === 'DEMO';
    if (st === 'DEMO') { st = 'LIVE'; sc = 'ok'; }     // the word the pill glides back to
    setDemo(demo);
    readRoom(cv);
    if (look.rail && menuOn(cv)) {
        // the rail's width: narrow a level down, full with the level's own list (setSubRail)
        const upK = look.upFn ? (look.subRail ? 'sub' : 'up') : '';
        if (upK !== (look.upPlaced || '')) { look.upPlaced = upK; railPlace(); }
        backColumn(cv); rail(cv);
        pageShift(cv);
    }
    if ((st || demo) && !menuOn(cv)) {      // in the header menu layout the band is cut; demo shows on every card
        const p = look.clean ? 0 : anim('p96demopill', demo ? 1 : 0, 260);
        statusPill(cv, px, HEAD_CY, st || 'LIVE', colour(sc), p);
        if (demo && opts.onDemo && cv.target) cv.target(px, HEAD_CY - PILL_H / 2, PILL_W, PILL_H, opts.onDemo, 'p96demo', PILL_H / 2);
    }
    if (menuOn(cv)) return;               // How to use and Settings are in the header menu
    // the names are not drawn; they are the targets' names for knob focus and screen readers
    iconButton(cv, helpX, HEAD_CY, 'help', opts.lit === 'help');
    iconButton(cv, setX, HEAD_CY, 'settings', opts.lit === 'settings');
    if (cv.target) {
        if (opts.onHelp) cv.target(helpX - 30, HEAD_CY - 30, 60, 60, opts.onHelp, 'p96help', 30);
        if (opts.onSettings) cv.target(setX - 30, HEAD_CY - 30, 60, 60, opts.onSettings, 'p96settings', 30);
    }
}

/** Live / demo state as plain text, for a page without the header: label, dot, note. right = right edge x. */
function status(cv, label, note, c, right, y) {
    right = right == null ? W - 28 : right; y = y == null ? 44 : y;
    const col = colour(c), size = 18, o = { font: 'bold' };
    const nw = note ? cv.textWidth(note, size, o) : 0, lw = cv.textWidth(label, size, o);
    let x = right - nw - (note ? 30 : 0) - lw;
    cv.text(label, x, y, size, col, o); x += lw + 15;
    if (note) { cv.circle(x, y - size * 0.34, 6, col); cv.text(note, x + 15, y, size, col, o); }
}

/* ---------- motion: nothing jumps (owner, 2026-11-26 17:48) ---------- */

/**
 * A 0..1 progress for `key` moving towards target (0 or 1) over `ms`, eased (smoothstep). Time based, so it
 * looks the same at 15, 30 or 60 fps. set(key, v) puts it somewhere first (a popup starts closed).
 */
const tweens = new Map();
function anim(key, target, ms) {
    const now = Date.now();
    let s = tweens.get(key);
    if (!s) { s = { v: target, t: now }; tweens.set(key, s); }
    const dt = Math.min(Math.max(0, now - s.t), 250);
    s.t = now;
    const step = dt / (ms || 200);
    if (s.v !== target) moving.at = now;        // a UI animation in flight: the frame rate goes up (frameFps)
    s.v = s.v < target ? Math.min(target, s.v + step) : Math.max(target, s.v - step);
    return s.v * s.v * (3 - 2 * s.v);
}
function animSet(key, v) { tweens.set(key, { v: v, t: Date.now() }); }
/*
 * How quickly rings, bars and numbers follow the car (the spring's response, 1/s). It trails a steady rise by 2 / w: at 12
 * a tile's revs were 0.17 s behind what the car sent, on top of the car's own 0.05 to 0.1 s between values (owner
 * 2026-12-05: slower than other apps). At 24 it is 0.08 s, and the gauge still moves in every frame between two values.
 */
const LIVE_W = 24;
/** A value gliding to its new value (the kit's spring), unless g.smooth === false. */
function glide(key, v, g, w) { return g && g.smooth === false ? v : G.smooth(key, v, w || LIVE_W); }

/**
 * A phase that runs on with the clock at `rate` per second (owner, 2026-11-26 20:17: the gas dots and the turbo were
 * stuttering). Position is never time x rate: when the rate changed, that product jumped by the whole elapsed time
 * times the change. Here the phase adds rate x dt each frame, and a new rate eases in over ms (300) from the rate
 * running now, so a new value from the car changes the speed smoothly and never moves anything. s: state ({} first).
 * A frame after a pause (page hidden) moves at most 50 ms on. Plain function for the tests; phase() keeps the state.
 */
function phaseStep(s, rate, now, ms) {
    rate = G.isNum(rate) ? rate : 0;
    if (s.p == null) { s.p = 0; s.t = now; s.r0 = rate; s.r1 = rate; s.t0 = now - (ms || GLIDE_MS); return 0; }
    if (Math.abs(rate - s.r1) > 1e-9) { s.r0 = rateAt(s, now, ms); s.r1 = rate; s.t0 = now; }
    const dt = G.clamp(now - s.t, 0, 50) / 1000;
    s.t = now;
    s.p += rateAt(s, now, ms) * dt;
    if (s.p > 1e6) s.p -= 1e6;
    return s.p;
}
function rateAt(s, now, ms) { const k = ease3(G.clamp((now - s.t0) / (ms || GLIDE_MS), 0, 1)); return s.r0 + (s.r1 - s.r0) * k; }
const phases = new Map();
/** phaseStep with its state kept under key; now defaults to the clock. */
function phase(key, rate, now, ms) {
    let s = phases.get(key);
    if (!s) { s = {}; phases.set(key, s); if (phases.size > 200) phases.delete(phases.keys().next().value); }
    return phaseStep(s, rate, now == null ? Date.now() : now, ms);
}
/**
 * How fast gas and air move for an engine speed, 0.15 (idle, about 700 rpm, or no rpm) to 1 (6500 rpm and over): a gentle
 * curve (square root like), so the step from idle to 2000 rpm shows and the top end does not race. boost (bar, when
 * the car gives it) adds up to 40 % to the turbo only (turboRate).
 */
function rpmFlow(rpm) {
    if (!G.isNum(rpm) || rpm <= 0) return 0.15;
    return 0.15 + 0.85 * Math.pow(G.clamp((rpm - 700) / 5800, 0, 1), 0.6);
}
/** Gas dots, laps of their pipe a second: 0.08 at idle to 0.32 at the top (a dot moves at most about 7 px a frame). */
function flowRate(rpm) { return 0.08 + 0.24 * (rpmFlow(rpm) - 0.15) / 0.85; }
/** Turbo wheel, turns a second: 0.35 at idle to 2.4 at the top, plus up to 40 % with boost (bar over 0, full at 1.5). */
function turboRate(rpm, boost) {
    const b = G.isNum(boost) ? G.clamp(boost / 1.5, 0, 1) : 0;
    return (0.35 + 2.05 * (rpmFlow(rpm) - 0.15) / 0.85) * (1 + 0.4 * b);
}

/* ---------- live charts: a fixed time axis and a steady value axis (owner, 2026-11-26 20:16) ---------- */

/*
 * "dok se ovi grafikoni ne napune skacu stalno": while a 60 s chart filled, every new sample re-spread the whole line
 * over the width, the value range followed the newest min and max every frame (a spring that never settled), its
 * labels were the gliding numbers (new text every frame), and the line moved in eased steps per sample. Now: the
 * time axis is fixed from the first frame (slots samples across the width, newest at the right, a short history sits
 * at the right end); the head runs on with the clock (liveHead), so the line moves left continuously; the value axis
 * holds a round range that only widens within the minute and glides 300 ms when it changes (liveRange); the labels
 * are the target range, so they change once per change.
 */
const GLIDE_MS = 300, HOLD_MS = 60000, STALE_MS = 5000;
function ease3(p) { return p * p * (3 - 2 * p); }

/**
 * Where the newest sample stands, in samples (a float). seq: the newest sample's number; every: ms between samples
 * (measured from the samples when not given). The head runs on with the clock, one sample per `every`, between
 * seq - 1 (the newest just in, still past the right edge) and seq (it reached "now"); a late sample stops the line at
 * now, an early one is caught up quickly but smoothly. s: state ({} at first). Plain function for the tests.
 */
function liveHead(s, seq, now, every) {
    if (!G.isNum(seq)) return null;
    if (s.seq == null || now - s.t > STALE_MS || seq < s.seq || seq - s.seq > 5) {
        s.seq = seq; s.head = seq; s.t = now; s.at = null; s.every = every || s.every || 1000;
        return seq;
    }
    const dt = G.clamp(now - s.t, 0, 250);
    s.t = now;
    if (seq !== s.seq) {
        if (!every && s.at != null && now > s.at) {
            const gap = G.clamp((now - s.at) / (seq - s.seq), 100, 60000);
            s.every = s.measured ? s.every * 0.7 + gap * 0.3 : gap;
            s.measured = true;
        }
        s.seq = seq; s.at = now;
    }
    const ev = every || s.every || 1000, behind = Math.max(0, seq - 1 - s.head);
    s.head = Math.max(seq - 2, Math.min(seq, s.head + dt / ev * (1 + 2 * behind)));
    return s.head;
}
/** The x of sample i of n (newest last) in x..x+w holding `slots` samples, lag samples to the right (head - seq, -1..0). */
function slotX(i, n, x, w, slots, lag) { return x + w - (n - 1 - i + (lag || 0)) * w / Math.max(1, slots - 1); }

/** The round range for data lo..hi: never narrower than minSpan (nor 1 % of the value), out to whole nice steps, n of them. */
function fitRange(lo, hi, minSpan, n) {
    const m = (lo + hi) / 2, span = Math.max(hi - lo, minSpan || 0, Math.abs(m) * 0.01, 1e-6);
    return niceRange(m - span / 2, m + span / 2, n);
}
const sameRange = (a, b) => Math.abs(a.lo - b.lo) <= 1e-9 * (Math.abs(a.lo) + 1) && Math.abs(a.hi - b.hi) <= 1e-9 * (Math.abs(a.hi) + 1);
function rangeAt(s, now) {
    const k = ease3(G.clamp((now - s.t0) / GLIDE_MS, 0, 1));
    return { lo: s.from.lo + (s.to.lo - s.from.lo) * k, hi: s.from.hi + (s.to.hi - s.from.hi) * k };
}
/**
 * A steady value axis. s: state ({} at first); lo, hi: the data now; o: { minSpan, n (grid steps, 2), hold }.
 * It starts on the first values (fitRange); it widens the moment a value leaves it; with hold (a live chart) it never
 * narrows within 60 s of its last change, then fits the data again; without hold (a finished trace, a run) it follows
 * the data. Every change glides over 300 ms from where the axis is drawn now. Returns { lo, hi } to draw the line in,
 * and the target { tlo, thi, step, n } for the axis numbers, which so change once per change, never every frame.
 */
function liveRange(s, lo, hi, o, now) {
    const n = o.n || 2, ms = o.minSpan || 0;
    if (!s.to || now - s.seen > STALE_MS || s.n !== n || s.ms !== ms) {
        const f = fitRange(lo, hi, ms, n);
        s.to = f; s.from = f; s.t0 = now - GLIDE_MS; s.changed = now; s.n = n; s.ms = ms;
    } else {
        let next = null;
        if (!o.hold) next = fitRange(lo, hi, ms, n);
        else if (lo < s.to.lo || hi > s.to.hi) next = fitRange(Math.min(lo, s.to.lo), Math.max(hi, s.to.hi), ms, n);
        else if (now - s.changed >= HOLD_MS) {
            const f = fitRange(lo, hi, ms, n);
            if (f.hi - f.lo < s.to.hi - s.to.lo - 1e-9) next = f;
        }
        if (next && !sameRange(next, s.to)) { s.from = rangeAt(s, now); s.to = next; s.t0 = now; s.changed = now; }
    }
    s.seen = now;
    const c = rangeAt(s, now);
    return { lo: c.lo, hi: c.hi, tlo: s.to.lo, thi: s.to.hi, step: s.to.step, n: s.to.n };
}
/** A range R ({ lo, hi }) drawn gliding 300 ms from the last one whenever it changes. s: state. */
function glideRange(s, R, now) {
    if (!s.to || now - s.seen > STALE_MS) { s.to = { lo: R.lo, hi: R.hi }; s.from = s.to; s.t0 = now - GLIDE_MS; }
    else if (!sameRange(R, s.to)) { s.from = rangeAt(s, now); s.to = { lo: R.lo, hi: R.hi }; s.t0 = now; }
    s.seen = now;
    return rangeAt(s, now);
}
const lives = new Map();
/** The state of a live chart part under key (kept, the oldest dropped beyond 300). */
function live(key) {
    let s = lives.get(key);
    if (!s) { s = {}; lives.set(key, s); if (lives.size > 300) lives.delete(lives.keys().next().value); }
    return s;
}

/* Scratch point buffers: a frame reuses them instead of making new arrays (the recorder copies the
 * points the moment a line is recorded, so one buffer serves every line in turn). */
const SCR_IN = [], SCR_OUT = [];
function put(buf, i, x, y) { let p = buf[i]; if (!p) { p = buf[i] = [0, 0]; } p[0] = x; p[1] = y; }

/* ---------- text helpers ---------- */
const I18N = (function () { try { return kit('i18n'); } catch (e) { return null; } })();
const tr = (s) => (I18N && I18N.t ? I18N.t(String(s)) : String(s));
const wraps = new Map();
/** Lines of str (translated) that fit maxW at size; paragraphs split on blank lines. Cached. */
function wrap(cv, str, size, maxW, font) {
    const key = str + '|' + size + '|' + maxW + '|' + (font || '');
    let lines = wraps.get(key);
    if (lines) return lines;
    lines = [];
    const o = { literal: true, font: font || 'label' };
    // Help translations are keyed by the complete original message.
    // Splitting first sends fragments through the word-by-word fallback.
    const block = Array.isArray(str) ? str.join('\n\n') : String(str);
    const exact = I18N && I18N.dict && Object.prototype.hasOwnProperty.call(I18N.dict, block);
    (exact ? I18N.dict[block] : block).split(/\n\s*\n/).forEach((para, pi) => {
        if (pi) lines.push('');
        let cur = '';
        // a number never breaks: "3 000" and a number with its unit ("50 °C", "12.4 V") stay on one line
        const clean = para.replace(/\s+/g, ' ').trim();
        const words = (exact ? clean : tr(clean)).split(' ').reduce((a, wd) => {
            const prev = a[a.length - 1];
            if (prev != null && /\d$/.test(prev) && (/^\d{3}\b/.test(wd) || /^(°C|°F|°|%|V|A|km|mi|bar|psi|rpm|g|kg|h|min|s|ms|kW|hp|Nm|км|км\/ч|м|мин|ч|с|мс|об\/мин|кВт|В|бар|л|л\/100)[,.;:)]?$/.test(wd))) a[a.length - 1] = prev + ' ' + wd; else a.push(wd);
            return a;
        }, []);
        words.forEach((wd) => {
            const next = cur ? cur + ' ' + wd : wd;
            if (cur && cv.textWidth(next, size, o) > maxW) { lines.push(cur); cur = wd; } else cur = next;
        });
        if (cur) lines.push(cur);
    });
    if (wraps.size > 200) wraps.delete(wraps.keys().next().value);
    wraps.set(key, lines);
    return lines;
}
/** Number for an axis: as many decimals as the step needs, never "-0". */
function fmtTick(v, step) {
    const d = step >= 1 || !step ? 0 : step >= 0.1 ? 1 : 2;
    const s = (Math.abs(v) < step / 1e6 ? 0 : v).toFixed(d);
    return s === '-0' ? '0' : s;
}
/** A round range for an axis: { lo, hi, step, n } with lo and hi on whole steps of 1, 2, 2.5 or 5 x 10^k. */
function niceRange(lo, hi, n) {
    n = n || 4;
    if (!(hi - lo > 1e-9)) { lo -= 1; hi += 1; }
    const raw = (hi - lo) / n, p = Math.pow(10, Math.floor(Math.log10(raw))), m = raw / p;
    const step = (m <= 1 ? 1 : m <= 2 ? 2 : m <= 2.5 ? 2.5 : m <= 5 ? 5 : 10) * p;
    const a = Math.floor(lo / step + 1e-9) * step, b = Math.ceil(hi / step - 1e-9) * step;
    return { lo: a, hi: b, step: step, n: Math.max(1, Math.round((b - a) / step)) };
}

/* ---------- cards ---------- */

/** The (i) on a card: a thin ring and an "i". Tapping the (i) opens its info popup. */
function infoIcon(cv, cx, cy) {
    // in the theme's own grey, so it holds on the light page and turns with the ambient tint
    cv.arc(cx, cy, 12, 13.6, 0, 360, withAlpha(C.dim, 0.8));
    cv.text('i', cx, cy + 6.5, 17, C.dim, { font: 'label', align: 'center', literal: true });
}
// Keep generous hit areas for fingers and knob navigation. Draw the
// highlight on the control itself, in the recorder's coordinate system.
// Use the recorded origin to respect the menu's vertical zoom anchor.
function controlTarget(cv, x, y, w, h, run, key, r, face) {
    const n = cv.targets && cv.targets.length;
    cv.target(x, y, w, h, run, key, r, face);
    if (!face || !cv.targets || cv.targets.length !== n + 1) return;
    const q = cv.targets[n], k = cv.__zk || 1;
    q.focusBox = { x: q.x + (face.x - x) * k, y: q.y + (face.y - y) * k,
        w: face.w * k, h: face.h * k, r: face.r * k };
}
function disc(cx, cy, r) {
    return { x: cx - r, y: cy - r, w: 2 * r, h: 2 * r, r };
}
function infoTarget(cv, x, y, w, h, info, face) {
    if (info && cv.target) controlTarget(cv, x, y, w, h, typeof info === 'function' ? info : () => openInfo(info),
        'p96info|' + Math.round(x) + '|' + Math.round(y), 22, face);
}
function cardInfoTarget(cv, x, y, w, info) {
    infoTarget(cv, x + w - 64, y, 64, 60, info, disc(x + w - 26, y + 26, 13.6));
}
/** A card's info: opts.info, or opts.onInfo (a function that opens the app's own popup). */
const infoOf = (o) => (o ? o.info || (typeof o.onInfo === 'function' ? o.onInfo : null) : null);

/*
 * Flat pages (D30: no framed cards; values sit on the background, parted by thin lines). On by default: a card is
 * drawn as its label and (i) only, with a thin line in the gap before it when another card sits left of it or above
 * it. setFlat(false) gives the tiles back (a page that needs them).
 */
look.flat = false;   // OS X shows its widgets as tiles (reference b-45, b-39): the tile is the card again
function setFlat(on) { look.flat = !!on; }
function face(c, w, h, r) { if (!look.flat && CARD_STYLE === 'glass') { if (look.theme !== 'light') blendFace(c, 0, 0, w, h); else glass(c, 0, 0, w, h, r); } }
/*
 * Card styles under test (owner 2026-12-11, the BMW Panoramic iDrive photo): 'pane' a dark translucent pane with a
 * slanted right edge, a soft shadow under it and a fade into the page; 'glass' the light glass; 'open' no card at all,
 * the content on the page under a small heading. GARAGE_CARDS picks one for the preview pictures.
 */
const CARD_STYLE = (typeof process !== 'undefined' && process.env && process.env.GARAGE_CARDS) || 'osx';   // owner 2026-12-11: Exhaust's way in every app (open values, glass only on what is tapped)
// 'osx': the cards as OS X has them on its settings pages (b-05, b-22, b-37): no box round a group at all, the group
// under a small white heading, its rows as bright blue tiles
const OSX = CARD_STYLE === 'osx';
/*
 * An OS X tile (b-05, b-37, measured 2026-12-11): a nearly solid bright blue, (0, 128, 214) at about 74 %, so the
 * page's light still moves under it; corners of 4 px; a faint lighter top that fades by a third of the way down;
 * no rim, no shadow, no frame. Pressed or chosen: a little lighter and cyan.
 */
function osxTile(cv, x, y, w, h, lit) {
    const r = 4;
    if (look.theme === 'light') {
        // BMW's light theme (the owner's photo, 2026-12-11): frosted glass that takes the colour of what lies under it,
        // never flat white: a milky top that thins downwards, a brighter sheen across the upper left, a fine white rim
        // on top and a hair of shade at the bottom, corners of 8
        const rl = 8;
        cv.card(x, y, w, h, rl, [[0, tint([255, 255, 255, lit ? 205 : 178])], [0.45, tint([250, 252, 255, lit ? 170 : 138])], [1, tint([240, 245, 252, lit ? 150 : 118])]]);
        cv.rampRect(x, y, Math.min(w, 260), h, rl, [[255, 255, 255, 70], [255, 255, 255, 0]], x, Math.min(w, 260));
        cv.fillRect(x + rl, y, w - 2 * rl, 1, [255, 255, 255, 230]);
        cv.fillRect(x + rl, y + h - 1, w - 2 * rl, 1, [40, 60, 90, 26]);
        if (lit) cv.strokeRoundRect(x + 0.5, y + 0.5, w - 1, h - 1, rl, 1.5, withAlpha(C.accent, 0.7));
        return;
    }
    if (look.style === 'night') {
        // BMW's own picture (the owner's pick, 2026-12-11): slate blue glass, measured (43, 76, 93) at its lit top
        // left to (31, 49, 71) low, corners of 6, a fine lighter rim, the page's light seen through it
        const rn = 6;
        cv.card(x, y, w, h, rn, [[0, tint([52, 82, 104, lit ? 236 : 214])], [0.5, tint([38, 62, 84, lit ? 228 : 204])], [1, tint([30, 48, 68, lit ? 222 : 198])]]);
        cv.rampRect(x, y, Math.min(w, 220), h, rn, [tint([140, 180, 210, 22]), tint([140, 180, 210, 0])], x, Math.min(w, 220));
        cv.strokeRoundRect(x + 0.5, y + 0.5, w - 1, h - 1, rn, 1, lit ? withAlpha(C.accent, 0.75) : tint([150, 185, 215, 40]));
        cv.fillRect(x + rn, y, w - 2 * rn, 1, [220, 235, 250, 40]);
        return;
    }
    cv.card(x, y, w, h, r, [[0, tint([10, 136, 220, lit ? 220 : 196])], [0.35, tint([0, 124, 210, lit ? 206 : 186])], [1, tint([0, 112, 198, lit ? 200 : 178])]]);
    cv.fillRect(x + r, y, w - 2 * r, 1, [190, 235, 255, 40]);
}
const PANE = { made: {}, next: 0 };
/*
 * The pane as a picture at the screen's own pixels (owner 2026-12-11: no shadow spilling out, nothing soft or low
 * resolution): crisp edges with a one pixel anti-aliased rim, the slanted right edge exact, a smooth dithered fill.
 */
function panePicture(w, h, k) {
    const pw = Math.round(w * k), ph = Math.round(h * k);
    const key = pw + 'x' + ph + '|' + C.accent + '|' + look.tintDeg + '|' + look.theme;
    if (PANE.made[key]) return PANE.made[key];
    const id = 0x6a2b6200 + (PANE.next++ % 24);
    Object.keys(PANE.made).forEach((q) => { if (PANE.made[q] === id) delete PANE.made[q]; });
    const px = new Uint8Array(pw * ph * 4);
    const slant = Math.round(Math.min(22 * k, ph * 0.06)), r = 14 * k;
    const top = tint([30, 52, 86]), mid = tint([12, 24, 46]), deep = tint([8, 16, 32]), rim = tint([140, 196, 255]);
    // the slanted edge's line: from (pw - slant, 0) to (pw, ph); signed distance to it, + inside
    const ex = slant, ey = ph, el = Math.hypot(ex, ey);
    let seed = 11;
    for (let y = 0; y < ph; y++) {
        const yc = y + 0.5, v = yc / ph;
        for (let x = 0; x < pw; x++) {
            const xc = x + 0.5, i = (y * pw + x) * 4;
            // distance inside the shape (left, top, bottom edges straight, left corners round, right edge slanted)
            const dSlant = ((pw - slant - xc) * ey + (yc) * ex) / el;
            let d = Math.min(xc, yc, ph - yc, dSlant);
            if (xc < r && yc < r) d = Math.min(d, r - Math.hypot(r - xc, r - yc));
            if (xc < r && yc > ph - r) d = Math.min(d, r - Math.hypot(r - xc, yc - (ph - r)));
            if (d <= -0.5) continue;
            const cov = Math.min(1, d + 0.5), u = xc / pw;
            // lighter at the top left, falling to the deep colour at the bottom right, no band (dither)
            const lt = Math.max(0, 1 - v * 1.35) * (1 - u * 0.55), dk = Math.min(1, v * 0.8 + u * 0.25) * 0.7;
            seed = (seed * 1103515245 + 12345) & 0x7fffffff;
            const n = (((seed >> 16) & 255) / 255 - 0.5) * 1.2;
            let cr = mid[0] + (top[0] - mid[0]) * lt, cg = mid[1] + (top[1] - mid[1]) * lt, cb = mid[2] + (top[2] - mid[2]) * lt;
            cr += (deep[0] - cr) * dk; cg += (deep[1] - cg) * dk; cb += (deep[2] - cb) * dk;
            let a = 0.86;
            // the rim: one fine line of light just inside the edge, brightest along the top, quiet elsewhere
            const rimA = d < 1.5 * k ? (yc < 1.5 * k + (xc < r ? r : 0) ? 0.30 * (1 - u * 0.7) : 0.10) : 0;
            if (rimA) { cr += (rim[0] - cr) * rimA; cg += (rim[1] - cg) * rimA; cb += (rim[2] - cb) * rimA; a = Math.min(1, a + rimA * 0.3); }
            a *= cov;
            px[i] = Math.max(0, Math.min(255, (cr + n) * a)); px[i + 1] = Math.max(0, Math.min(255, (cg + n) * a)); px[i + 2] = Math.max(0, Math.min(255, (cb + n) * a));
            px[i + 3] = Math.round(a * 255);
        }
    }
    kit('record').setImage(id, pw, ph, px);
    return (PANE.made[key] = id);
}
function paneFace(cv, x, y, w, h) {
    const k = cv.__zk || 1, id = panePicture(w, h, k);
    cv.image(id, x, y, w, h);
}
/*
 * A card that melts into the page (owner 2026-12-11, BMW Panoramic iDrive home: "kartice imaju taj fadeout ... sve lepo
 * sjedinjeno"): no rim, no hard edge; the pane is fullest at its top right and fades out to nothing at its left edge and
 * a good part of the way down, a hairline of light along its top that fades the same way. Drawn row by row (no blur in
 * the renderer), so only into a cached layer (card()); tileFace() draws the cheap two-call version on the page.
 */
const BLEND = { fadeL: 0.22 };
const BLEND_STOPS = [[110, 195, 255, 0], [110, 195, 255, 5], [110, 195, 255, 9], [110, 195, 255, 10], [110, 195, 255, 10], [110, 195, 255, 10], [110, 195, 255, 10], [110, 195, 255, 10]];
const BLEND_LINE = [[255, 255, 255, 0], [255, 255, 255, 30], [255, 255, 255, 48], [255, 255, 255, 52]];
function blendFace(cv, x, y, w, h) {
    // one ramp (fading in from the left), laid over itself in bands that end lower and lower: the pane is fullest at
    // its top and fades out downwards; the same few ramps for every card (the renderer keeps a table of them)
    const st = BLEND_STOPS.map(tint), n = 5;
    for (let i = 0; i < n; i++) cv.rampRect(x, y, w, Math.round(h * (1 - i * 0.16)), 0, st, x, w);
    cv.rampRect(x, y, w, 1, 0, BLEND_LINE, x, w);
}
// open cards (OS X) are parted by hairlines too, across and down, as the car's own value pages (owner 2026-12-11 10:49)
function edges(cv, x, y, w, h) {
    if (!look.flat && CARD_STYLE !== 'osx') return;
    if (x > MARGIN + 20) cv.fillRect(Math.round(x - 8), y + 6, 1, h - 12, C.hair);
    if (y > CONTENT_TOP + 20) cv.fillRect(x + 6, Math.round(y - 8), w - 12, 1, C.hair);
}
/** A glass card: white 6 % fill, 10 % outline, radius 22. Draws straight onto cv (put it in a layer). */
function glass(cv, x, y, w, h, r) {
    // D30: a flat tile a little lighter than the page, small corners, no frame
    // one face for every card and tile in every app (owner 2026-12-01 22:10: "kartice ... iste u svim aplikacijama")
    tileFace(cv, x, y, w, h);
}
/** Draws a card's label (uppercase, dim) and its (i) into a layer at 0, 0. */
function cardFace(c, w, label, info) {
    // the label stops before the DEMO mark and the (i) (narrow cards cut it with ...)
    const room = w - 40 - (info ? 30 : 0) - (demoShown ? 58 : 0);
    // a plain label in sentence case, as the car's own tiles have it (no capitals, no letter spacing)
    if (label) { const L = String(tr(label)), t = L.charAt(0).toUpperCase() + L.slice(1); fitText(c, t, 22, 32, OSX ? 19 : 18, look.theme === 'light' ? (OSX ? C.soft : C.accent) : OSX ? C.text : C.sub, { font: 'label', literal: true, up: 10 }, room); }
    if (info) infoIcon(c, w - 26, 26);
}
/**
 * A glass card as a cached layer, with an optional uppercase label. opts: { r, info, infoIcon } (a number is r).
 * With opts.info the card shows a small (i) top right, and only the (i) opens the info popup (owner, 2026-11-26
 * 20:23: on the car the whole-card target took every tap, so no button inside a card could be pressed, since the
 * first target under a finger wins). opts.infoIcon is kept for older callers and means the same.
 */
function card(cv, x, y, w, h, label, opts) {
    const o = typeof opts === 'number' ? { r: opts } : (opts || {}), info = infoOf(o);
    if (!look.flat && look.theme !== 'light' && CARD_STYLE === 'pane') paneFace(cv, x, y, w, h);
    cv.blit(layer('p96card|' + CARD_STYLE + '|' + w + '|' + h + '|' + (label || '') + '|' + (o.r || 22) + '|' + (info ? 'i' : '') + (demoShown ? '|d' : ''), w, h, (c) => {
        face(c, w, h, o.r);
        cardFace(c, w, label, info);
    }, cv.textScale), x, y);
    edges(cv, x, y, w, h);
    demoTag(cv, x, y, w, info);
    cardInfoTarget(cv, x, y, w, info);
}

/* ---------- the OS X primitives (D30, mockup garage-osx-mockup-2) ---------- */

/** Points of an ellipse (n steps) around cx, cy. */
function ellipsePts(cx, cy, rx, ry, n) {
    const pts = [];
    n = n || 28;
    for (let i = 0; i < n; i++) { const a = Math.PI * 2 * i / n; pts.push([cx + Math.cos(a) * rx, cy + Math.sin(a) * ry]); }
    return pts;
}
/**
 * The mark under a chosen tab or option: a short accent line w wide centred on cx at y, and a soft ellipse of light
 * spreading under it (the renderer has no blur: stacked ellipses with falling alpha).
 */
function glowLine(cv, cx, y, w, c, a) {
    c = c || C.accent; a = a == null ? 1 : a;
    if (a < 0.02) return;
    // alphas in 1/255 steps while it fades: every distinct colour is a new atlas entry on the GPU
    const q = (v) => Math.round(v * 255) / 255;
    for (let k = 0; k < 6; k++) {
        const f = (k + 1) / 6;
        cv.fill(ellipsePts(cx, y + 4, w * (0.62 - 0.3 * f), 9 - 5 * f, 24), withAlpha(c, q((0.07 + 0.03 * f) * a)));
    }
    cv.roundRect(cx - w / 2, y - 1, w, 2, 1, a >= 0.999 ? c : withAlpha(c, q(a)));
}
/*
 * The thin font ('light') has every letter up to 64 px on the screen; its 110 px atlas holds only digits, units and a
 * few capitals. A larger word in other letters is drawn in the regular font, so no letter goes missing.
 */
const LIGHT_BIG = /^[0-9.,:+%\u00b0\/ kmhKMHrpbasiVNCFgxRPDSWLOT\u00b5-]*$/;
function thin(cv, str, size) { return size * (cv.__zk || 1) <= 64 || LIGHT_BIG.test(String(str)) ? 'light' : 'label'; }
/** A large faint word behind the page (the state of the page, as the car writes OPEN or GOOD behind its values). */
function watermark(cv, word, x, y, size, opts) {
    const o = opts || {};
    if (!word) return;
    const W2 = String(word).toUpperCase();
    cv.text(W2, x, y, size || 120, ink(o.alpha == null ? 20 : o.alpha), { font: thin(cv, W2, size || 120), literal: true, spacing: (size || 120) / 30, align: o.align || 'left' });
}
/** One entry of a list (the side menu, a section list): icon and name, the chosen one light blue with a faint band. */
function listRow(cv, x, y, w, h, it, on, size) {
    size = size || 19;
    // on: true / false, or 0..1 while a choice fades over (the side menu's colours: text, the chosen one selInk)
    const f = on === true ? 1 : on ? on : 0, is = Math.min(30, h - 14);
    const col = f >= 0.999 ? selInk() : f <= 0.001 ? C.text : mix(C.text, selInk(), f);
    if (it.icon) drawIcon(cv, it.icon, x + 16 + is / 2, y + h / 2, is, col);
    const tx = it.icon ? x + 30 + is : x + 16;
    fitText(cv, String(tr(it.n)), tx, y + h / 2 + size * 0.36, size, col, { font: 'label', literal: true }, w - (tx - x) - 8);
}
/** The chosen entry's text colour: grey on the light page (the car's own), the accent on the dark one. */
// on the light page the chosen entry's words in the accent too (owner 2026-12-11 03:03: the mark did not show there)
function selInk() { return look.theme === 'light' ? mix(C.accent, '#000000', 0.12) : C.accent; }
/**
 * The chosen entry's mark, the same in every list (side menu, Settings, How to use): a soft light that is strongest
 * by the line at its left and fades out well before the right end, its top and bottom feathered so no edge of it
 * shows, and a short thin line at its left. A faint accent on the light page, a pale accent on the dark one. a: 0..1 (fade).
 * The owner's photos of the car (2026-12-03 15:02, 18:45): blended, never a band laid on top.
 */
// a bell's half: flat by the line, then easing out so slowly that no point of it reads as an end
const SEL_FALL = Array.from({ length: 13 }, (_, i) => { const t = i / 12; return Math.exp(-3.2 * t * t) * (1 - t); });
function selGlow(cv, x, y, w, h, a) {
    if (!(a > 0.02)) return;
    const light = look.theme === 'light';
    const wash = light ? C.accent : OSX ? tint([24, 176, 245]) : mix(C.accent, '#ffffff', 0.25);
    // drawn one screen row at a time, each row's strength from a bell across the height, so the top and bottom thin out
    // to nothing with no step (stacked layers stepped: each layer's alpha rounds to 1/255, and sixteen of them rounded
    // together made a visible edge); across each row: SEL_FALL, so its right end never reads as an end either
    const peak = (light ? 0.2 : OSX ? 0.62 : 0.34) * a, step = 1 / (cv.__zk || 1), mid = y + h / 2, sd = h * 0.3;
    for (let yy = y; yy < y + h; yy += step) {
        // p kept to 1/255 steps: each distinct ramp is uploaded and kept once, so this bounds them (at most 256)
        const d = (yy + step / 2 - mid) / sd, p = Math.round(peak * Math.exp(-d * d) * 255) / 255;
        if (p < 0.004) continue;
        cv.rampRect(x, yy, w, step, 0, SEL_FALL.map((f) => withAlpha(wash, p * f)), x, w);
    }
    // the bar on its left as the car's own (owner 2026-12-11, its My vehicle list): bright, the height of the words, with a little light
    const lh = Math.round(h * 0.62), bc = light ? C.accent : mix(C.accent, '#ffffff', 0.25);
    for (let k = 0; k < 3; k++) cv.roundRect(x + 4 - (3 - k) * 1.5, y + (h - lh) / 2 - (3 - k), 3 + (3 - k) * 3, lh + (3 - k) * 2, 3, withAlpha(bc, 0.07 * a));
    cv.roundRect(x + 4, y + (h - lh) / 2, light ? 4 : 3, lh, 2, withAlpha(bc, a));
}
/** The chosen entry's mark under the entry at (x, y): see selGlow. */
function listBand(cv, x, y, w, h, a) { selGlow(cv, x - 8, y, w + 8, h, a == null ? 1 : a); }
/**
 * A list of sections left of a page (Settings, How to use): icon and name per entry, the chosen one light blue on a
 * faint band that glides to a new choice, a thin line on its right. items [{ n, icon }]. Returns the row height.
 */
function sectionList(cv, x, y, w, h, items, sel, onSelect, key) {
    key = 'p96sec|' + (key || '');
    const n = items.length, ih = Math.max(40, Math.min(58, Math.floor(h / Math.max(1, n))));
    // no line between the list and what it opens (owner 2026-12-03 19:18)
    // a new choice fades in where it is and the old one fades out, as in the side menu (no glide)
    const fs = items.map((it, i) => G.smooth(key + '|sel|' + i, i === sel ? 1 : 0, 9));
    fs.forEach((f, i) => listBand(cv, x, y + i * ih + 2, w, ih - 4, f));
    items.forEach((it, i) => {
        listRow(cv, x, y + i * ih, w, ih, it, fs[i], ih >= 50 ? 19 : 17);
        if (onSelect && cv.target) cv.target(x, y + i * ih, w, ih, () => onSelect(i), key + '|' + it.n, 6);
    });
    return ih;
}
/**
 * Text tabs inside a page (the car's Control / Limits / Flaps): plain words centred in x..x+w at y, the chosen one
 * light blue with the glowing line under it, which slides to a new tab. Returns the tab rects.
 */
function textTabs(cv, x, y, w, items, sel, onSelect, key) {
    key = 'p96ttab|' + (key || Math.round(x) + '|' + Math.round(y));
    const size = 19, ws = items.map((s) => Math.ceil(cv.textWidth(String(s), size, { font: 'label' })) + 24);
    const gap = Math.min(110, Math.max(24, (w - ws.reduce((a, b) => a + b, 0)) / Math.max(1, items.length + 1)));
    const tw = ws.reduce((a, b) => a + b, 0) + gap * (items.length - 1);
    let xx = x + (w - tw) / 2;
    const rects = [];
    items.forEach((s, i) => {
        const cx = xx + ws[i] / 2;
        // the chosen tab's colour and its line fade in where they are, the old ones fade out (no glide; the lists
        // do the same, owner 2026-12-03 14:40)
        const f = G.smooth(key + '|f|' + i, i === sel ? 1 : 0, 12);
        cv.text(String(s), cx, y + 24, size, f >= 0.999 ? selInk() : f <= 0.001 ? C.soft : mix(C.soft, selInk(), f), { font: 'label', align: 'center', literal: true });
        const q = Math.round(f * 20) / 20;
        if (q > 0.02) glowLine(cv, cx, y + 36, ws[i] - 20, null, q);
        rects.push({ x: xx, y: y, w: ws[i], h: 40, cx: cx });
        if (onSelect && cv.target) cv.target(xx, y, ws[i], 40, () => onSelect(i), key + '|' + i, 6);
        xx += ws[i] + gap;
    });
    return rects;
}
/** How wide optionField draws these options at this size. */
function optionWidths(cv, os, size, minW) {
    return os.map((o) => Math.max(minW || 0, Math.ceil(cv.textWidth(o[1], size, { font: 'label' })) + 28));
}
function fieldWidth(cv, options, o) {
    o = o || {};
    const os = optList(options).map((q) => [q[0], o.upper ? String(q[1]).toUpperCase() : q[1]]), size = o.size || 17;
    const ws = optionWidths(cv, os, size, o.minW), pad = o.pad == null ? 12 : o.pad, gap = o.gap == null ? 10 : o.gap;
    return ws.reduce((a, b) => a + b, 0) + gap * (ws.length - 1) + 2 * pad;
}
/**
 * A choice as the car draws it (D30, its INDIVIDUAL setup): a dark field with small corners holding the options as
 * words, each with a thin line under it; the chosen one white, its line in the accent with a glow under it that
 * slides to a new choice. Left edge at x, centred on cy. options [[value, label]] or labels.
 * o: { key, size (16), h (44), minW, upper (capitals), pad, gap }. Every option is a touch and knob target.
 */
function optionField(cv, x, cy, options, value, onChange, o) {
    o = o || {};
    const os = optList(options).map((q) => [q[0], o.upper ? String(q[1]).toUpperCase() : q[1]]), size = o.size || 17, h = o.h || 48;
    const ws = optionWidths(cv, os, size, o.minW), pad = o.pad == null ? 12 : o.pad, gap = o.gap == null ? 10 : o.gap;
    const tw = ws.reduce((a, b) => a + b, 0) + gap * (ws.length - 1) + 2 * pad, y0 = cy - h / 2;
    const key = o.rawKey || 'p96opt|' + (o.key || Math.round(x) + '|' + Math.round(cy));
    ctlFace(cv, x, y0, tw, h, 'field');
    let sel = -1, xx = x + pad;
    const mids = [];
    os.forEach((q, i) => {
        if (String(q[0]) === String(value)) sel = i;
        mids.push(xx + ws[i] / 2);
        xx += ws[i] + gap;
    });
    const ly = cy + size * 0.36 + Math.max(6, (h - size) / 2 - 8);
    os.forEach((q, i) => {
        // the chosen one fades in where it is and the old one fades out, as in every list (no glide, owner 2026-12-03)
        const f = G.smooth(key + '|on|' + i, i === sel ? 1 : 0, 9);
        cv.text(q[1], mids[i], cy + size * 0.36 - 2, size, f >= 0.999 ? C.strong : f <= 0.001 ? C.soft : mix(C.soft, C.strong, f), { font: 'label', align: 'center', literal: true });
        cv.fillRect(mids[i] - ws[i] / 2 + 6, ly, ws[i] - 12, 1, C.hair);
        glowLine(cv, mids[i], ly, ws[i] - 12, C.accent, f);
        if (onChange && cv.target) controlTarget(cv, mids[i] - ws[i] / 2 - gap / 2, y0 - 6, ws[i] + gap, h + 12, () => onChange(q[0]), o.keyOf ? o.keyOf(q[0]) : key + '|' + i, 3, {x: mids[i] - ws[i] / 2, y: y0, w: ws[i], h, r: 3});
    });
    return { x: x, y: y0, w: tw, h: h };
}
/**
 * A slider as the car draws it (D30): a thin "-" on the left, a thin line with tick marks, a round white knob with a
 * glow, a "+" in a small square with a thin edge, and the value on the right. o: { min, max, steps (values the knob
 * stops at; a tick each), step, onChange(v), key, text (the value's words), decimals, unit, valueW (90) }.
 * Left edge at x, w wide, centred on cy. The knob glides; - and + move one step, a tap on the line sets it there.
 */
function slider(cv, x, cy, w, value, o) {
    o = o || {};
    const key = 'p96sl|' + (o.key || Math.round(x) + '|' + Math.round(cy)), vw = o.valueW == null ? 90 : o.valueW;
    const steps = o.steps && o.steps.length ? o.steps : null;
    const lo = steps ? 0 : o.min || 0, hi = steps ? steps.length - 1 : o.max == null ? 100 : o.max;
    let pos = lo;
    if (steps) { steps.forEach((s, i) => { if (Math.abs(s - value) < Math.abs(steps[pos] - value)) pos = i; }); }
    else if (G.isNum(value)) pos = G.clamp(value, lo, hi);
    const tx0 = x + 44, tx1 = x + w - vw - 62, tw = tx1 - tx0;
    // OS X (reference b-14, b-35): - and + each in a tile blue box
    ctlFace(cv, x - 6, cy - 21, 42, 42);
    cv.text('-', x + 15, cy + 9, 30, C.text, { font: 'light', align: 'center', literal: true });
    cv.roundRect(tx0, cy - 1, tw, 2, 1, C.hair);
    const ticks = steps ? steps.length : (o.ticks || 5);
    for (let i = 0; i < ticks; i++) { const tx = tx0 + tw * i / Math.max(1, ticks - 1); cv.fillRect(Math.round(tx), cy - 5, 1, 10, C.hair); }
    const f = G.clamp(G.smooth(key, (pos - lo) / Math.max(1e-9, hi - lo), 14), 0, 1), kx = tx0 + tw * f;
    cv.roundRect(tx0, cy - 1, kx - tx0, 2, 1, C.accent);
    // the knob: a soft light round it, then a white disc edged so it holds on the light page too
    glowRoundRect(cv, kx - 8, cy - 8, 16, 16, 8, C.accent, 9, look.theme === 'light' ? 0.5 : 0.8);
    cv.circle(kx, cy, 8, '#ffffff');
    cv.arc(kx, cy, 8, 9, 0, 360, look.theme === 'light' ? withAlpha(C.ink, 0.18) : withAlpha(C.accent, 0.5));
    const bx = tx1 + 18;
    ctlFace(cv, bx, cy - 21, 42, 42);
    cv.text('+', bx + 21, cy + 9, 28, C.text, { font: 'light', align: 'center', literal: true });
    const words = o.text != null ? o.text : (steps ? G.fmt(steps[pos], o.decimals) : G.isNum(value) ? G.fmt(value, o.decimals) : '--') + (o.unit ? ' ' + o.unit : '');
    cv.text(words, x + w, cy + 7, 20, C.sub, { font: 'label', align: 'right', literal: true });
    const at = (i) => (steps ? steps[G.clamp(i, 0, steps.length - 1)] : G.clamp(i, lo, hi));
    const st = steps ? 1 : o.step || 1;
    if (o.onChange && cv.target) {
        cv.target(x - 6, cy - 21, 42, 42, () => o.onChange(at(pos - st)), key + '|-', RR.ctl);
        cv.target(bx, cy - 21, 42, 42, () => o.onChange(at(pos + st)), key + '|+', RR.ctl);
        if (steps) steps.forEach((s, i) => { const sx = tx0 + tw * i / Math.max(1, steps.length - 1), half = tw / Math.max(1, steps.length - 1) / 2; cv.target(Math.max(tx0 - 6, sx - half), cy - 18, Math.min(half * 2, tw), 36, () => o.onChange(s), key + '|' + i, 4); });
    }
    return { x: x, y: cy - 22, w: w, h: 44 };
}
/** The small square button at the end of a row: a dark square with a chevron (or glyph '+'). */
function squareButton(cv, x, y, s, glyph, run, key) {
    // nothing to press: the face at 40 % too, not only a grey glyph (OS X step 4)
    if (!run && cv.alpha) cv.alpha(0.4);
    ctlFace(cv, x, y, s, s);
    const cx = x + s / 2, cy = y + s / 2, gc = run ? C.soft : C.dead;
    if (glyph === '+') cv.text('+', cx, cy + 9, 26, gc, { font: 'light', align: 'center', literal: true });
    else if (glyph === 'up' || glyph === 'down') { const d = glyph === 'up' ? -1 : 1; cv.stroke([[cx - 7, cy - d * 3.5], [cx, cy + d * 3.5], [cx + 7, cy - d * 3.5]], 1.8, gc); }
    else cv.stroke([[cx - 3, cy - 7], [cx + 4, cy], [cx - 3, cy + 7]], 1.8, gc);
    if (!run && cv.alpha) cv.alpha(1);
    if (run && cv.target) cv.target(x, y, s, s, run, key, RR.ctl);
}
/**
 * A list row as a tile a little lighter than the page (D30, the car's store list): an icon square left, the title
 * and a grey line under it, and on the right an optional switch and a square button with a chevron.
 * o: { icon, title, sub, subColor, on (a switch when not null), onToggle, onAction, onPress, value, outline, key, lit }.
 */
function rowTile(cv, x, y, w, h, o) {
    o = o || {};
    const key = o.key || 'p96row|' + Math.round(x) + '|' + Math.round(y);
    // OS X (reference b-03, b-05, b-22): a bright translucent blue tile, no frame, a little lighter at the top; the icon
    // plain in white, a white title, the second line in mint cyan, a plain > when it opens something
    if (o.outline) cv.strokeRoundRect(x, y, w, h, RR.tile, 1, C.hair);
    else {
        // lit: the same tile with an accent frame (a pale fill under accent text read badly, owner 2026-12-01 23:34)
        // on a pane (or no card) a row is no box of its own: a faint line under it, as the car's lists
        if (OSX) osxTile(cv, x, y, w, h, o.lit);
        else if (CARD_STYLE !== 'pane' || look.theme === 'light') frostFace(cv, x, y, w, h, look.theme !== 'light');
        else cv.rampRect(x + 8, y + h + 2, w - 16, 1, 0, [[255, 255, 255, 0], [255, 255, 255, 26], [255, 255, 255, 26], [255, 255, 255, 0]], x + 8, w - 16);
        if (o.lit && !OSX) cv.strokeRoundRect(x + 1, y + 1, w - 2, h - 2, RR.tile - 1, 1.5, withAlpha(C.accent, 0.8));
    }
    const is = Math.min(36, h - 20), ix = x + 18, iy = y + (h - is) / 2;
    if (o.icon === '+') cv.text('+', ix + is / 2, iy + is / 2 + 9, 28, C.text, { font: 'light', align: 'center', literal: true });
    else if (o.icon) drawIcon(cv, o.icon, ix + is / 2, iy + is / 2, is * 0.9, o.lit ? C.accent : C.text);
    let right = x + w - 16;
    if (o.onAction || (o.onPress && o.chevron !== false)) {
        const cy = y + h / 2;
        cv.stroke([[right - 8, cy - 7], [right - 2, cy], [right - 8, cy + 7]], 1.8, C.soft);
        if (o.onAction && cv.target) cv.target(right - 50, y, 56, h, o.onAction, key + '|go', 4);
        right -= 30;
    }
    if (o.on != null) { toggle(cv, right, y + h / 2, !!o.on, o.onToggle, key + '|tog'); right -= 76; }
    const tx = o.icon ? ix + is + 18 : x + 20;
    // a value with a range (o.part 0..1, o.partColor): a short Drift bar right of the words, the value over it
    if (o.part != null) {
        const bw = Math.min(150, (right - tx) * 0.32);
        if (o.value != null) cv.text(String(o.value), right, y + h / 2 - 4, 19, C.strong, { font: 'bold', align: 'right', literal: true });
        bar(cv, right - bw, y + h / 2 + 8, bw, 5, o.part, o.partColor || 'ok', o.key ? o.key + '|bar' : null);
        right -= bw + 16;
    } else if (o.value != null) { const vw = cv.text(String(o.value), right, y + h / 2 + 7, 18, pale(), { font: 'label', align: 'right', literal: true }); right -= (typeof vw === 'number' ? vw : 60) + 14; }
    const room = right - tx;
    // the title and its whole second line (on as many lines as it takes) stand in the middle of the tile together
    // the whole second line always (never cut): a size smaller only when at 17 it would not stay inside the tile
    let ss = 17, lh = 21, lines = o.sub ? wrap(cv, String(o.sub), ss, room, 'label') : [];
    while (lines.length && 26 + lines.length * lh > h - 10 && ss > 14) { ss--; lh = ss + 4; lines = wrap(cv, String(o.sub), ss, room, 'label'); }
    const block = 22 + lines.length * lh, ty = y + Math.max(4, (h - block) / 2) + 17;
    fitText(cv, String(o.title || ''), tx, ty, 20, C.text, { font: 'label', literal: true }, room);
    if (o.sub) lines.forEach((ln, i) => cv.text(ln, tx, ty + 23 + i * lh, ss, o.subColor ? colour(o.subColor) : pale(), { font: 'label', literal: true }));
    if (o.onPress && cv.target) cv.target(x, y, w, h, o.onPress, key, 4);
}
/**
 * A value flat on the page (D30): its name in grey with an optional icon, the number large and thin, the unit small
 * and grey beside it, a grey line under. g = { label, icon, value, decimals, unit, sub, color (the sub's), size, info,
 * smooth }. With g.info the whole block opens the info popup. A number glides to a new value.
 */
function valueBlock(cv, x, y, w, h, g) {
    const info = infoOf(g), size = g.size || Math.max(40, Math.min(66, Math.round(h * 0.42)));
    const is = 24;
    let lx = x;
    if (g.icon) { drawIcon(cv, g.icon, x + is / 2, y + 14, is, C.dim); lx += is + 10; }
    fitText(cv, String(tr(g.label || '')), lx, y + 20, 18, C.dim, { font: 'label', literal: true }, w - (lx - x) - (demoShown ? 56 : 4));
    if (demoShown) cv.text(DEMO_MARK, x + w, y + 20, 12, C.amber, { font: 'bold', align: 'right', spacing: 1, literal: true });
    const key = 'p96val|' + (g.label || '') + '|' + Math.round(x) + '|' + Math.round(y);
    const val = G.isNum(g.value) ? glide(key, g.value, g) : g.value;
    const vs = G.isNum(val) ? G.fmt(val, g.decimals) : val != null ? String(val) : '--';
    const base = y + 24 + size * 0.92;
    const vw = cv.text(vs, x - 2, base, size, val != null ? C.strong : C.dim, { font: thin(cv, vs, size), literal: true });
    if (g.unit) cv.text(g.unit, x + (typeof vw === 'number' ? vw : size * 2) + 8, base, 20, C.dim, { font: 'label', literal: true });
    if (g.sub) fitText(cv, String(g.sub), x, Math.min(y + h - 4, base + 30), 17, g.color && g.color !== 'dim' ? colour(g.color) : C.dim, { font: 'label', literal: true }, w);
    // g.go: a tap on the value opens the page it belongs to (owner, 2026-12-01 19:01); its label still opens the info
    if (g.go && cv.target) { infoTarget(cv, x, y, w, 30, info); cv.target(x, y, w, h, g.go, 'go|' + (g.key || g.label), 10); }
    else infoTarget(cv, x, y, w, h, info);
}
/** Values side by side, flat on the page, a thin line between them: list of valueBlock g's over x..x+w. */
function values(cv, x, y, w, h, list) {
    const n = list.length;
    if (!n) return;
    const cw = w / n;
    list.forEach((g, i) => {
        const bx = x + i * cw;
        if (i > 0) cv.fillRect(Math.round(bx), y + 4, 1, h - 8, C.hair);
        valueBlock(cv, bx + (i > 0 ? 26 : 0), y, cw - (i > 0 ? 26 : 0) - 14, h, g);
    });
}
/** A thin line over the page, parting rows or values (D30). */
function hline(cv, x, y, w) { cv.fillRect(x, y, w, 1, C.hair); }

/** Catmull-Rom through pts, `k` steps a segment: every Paget96 Garage line is a smooth curve. out: a buffer to reuse. */
function smoothPts(pts, k, out) {
    const n = pts.length;
    if (!out) out = [];
    if (n < 3) { for (let i = 0; i < n; i++) put(out, i, pts[i][0], pts[i][1]); out.length = n; return out; }
    k = k || 8;
    let o = 0;
    for (let i = 0; i < n - 1; i++) {
        const p0 = pts[i ? i - 1 : 0], p1 = pts[i], p2 = pts[i + 1], p3 = pts[i + 2 < n ? i + 2 : n - 1];
        for (let s = 0; s < k; s++) {
            const t = s / k, t2 = t * t, t3 = t2 * t;
            put(out, o++,
                0.5 * (2 * p1[0] + (-p0[0] + p2[0]) * t + (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 + (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3),
                0.5 * (2 * p1[1] + (-p0[1] + p2[1]) * t + (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 + (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3));
        }
    }
    put(out, o++, pts[n - 1][0], pts[n - 1][1]);
    out.length = o;
    return out;
}
/** A line with round caps and round joins along a smoothed curve. */
function curve(cv, pts, width, c) { cv.stroke(smoothPts(pts, 8, SCR_OUT), width, c); }
/** A polyline cut to x0..x1, ending exactly on the edges, copied into the clip buffer. */
const SCR_CLIP = [];
function clipX(pts, x0, x1) {
    let o = 0;
    for (let i = 0; i < pts.length; i++) {
        const p = pts[i];
        if (p[0] < x0) {
            const n2 = pts[i + 1];
            if (n2 && n2[0] > x0) put(SCR_CLIP, o++, x0, p[1] + (n2[1] - p[1]) * (x0 - p[0]) / (n2[0] - p[0]));
            continue;
        }
        if (p[0] > x1) {
            const q = i ? pts[i - 1] : null;
            if (q && q[0] <= x1) put(SCR_CLIP, o++, x1, q[1] + (p[1] - q[1]) * (x1 - q[0]) / (p[0] - q[0]));
            break;
        }
        put(SCR_CLIP, o++, p[0], p[1]);
    }
    SCR_CLIP.length = o;
    return SCR_CLIP;
}
/**
 * The points of a series of values in a plot box, smoothed, in the scratch buffer. lo..hi is the value range.
 * The box holds `slots` samples (default: as many as there are); the newest sits at the right edge, lag samples
 * further right (liveHead), so a short history fills only the right end. A missing value keeps its place. The line
 * is cut to the box.
 */
function seriesPts(vals, x, y, w, h, lo, hi, slots, lag) {
    const n = vals.length, S = Math.max(2, slots || n);
    let m = 0;
    for (let i = 0; i < n; i++) {
        const v = vals[i];
        if (!G.isNum(v)) continue;
        put(SCR_IN, m++, slotX(i, n, x, w, S, lag), y + h - (G.clamp(v, lo, hi) - lo) / (hi - lo) * h);
    }
    SCR_IN.length = m;
    return clipX(smoothPts(SCR_IN, 8, SCR_OUT), x, x + w);
}
/** min and max of the numbers in vals, or null. */
function minMax(vals) {
    let lo = Infinity, hi = -Infinity;
    for (let i = 0; i < vals.length; i++) { const v = vals[i]; if (G.isNum(v)) { if (v < lo) lo = v; if (v > hi) hi = v; } }
    return lo <= hi ? [lo, hi] : null;
}
/** The lag of a live strip (head - seq, -1..0), 0 without seq. */
function lagOf(key, o) {
    if (!G.isNum(o.seq)) return 0;
    const hd = liveHead(live(key + '|head'), o.seq, Date.now(), o.every);
    return hd - o.seq;
}
/** How many samples a strip's width holds: o.slots, 60 for a live strip (seq given), else as many as there are. */
const slotsOf = (o, n) => o.slots || (G.isNum(o.seq) ? 60 : n);

/**
 * The range a small chart shows (liveRange): never narrower than minSpan (and 1 % of the value), so a tiny wobble
 * does not look like a big swing; held within the minute while live (seq), gliding when it changes.
 */
function stripRange(key, vals, minSpan, g) {
    const mm = minMax(vals);
    return liveRange(live(key + '|range'), mm[0], mm[1], { minSpan: minSpan, n: 2, hold: G.isNum(g.seq) || !!g.hold }, Date.now());
}

/**
 * Sparkline: vals in the box, a smooth 4 px line with round ends. opts: { minSpan, seq, every (ms per sample),
 * slots (samples across the width: 60 when seq is given, else as many as there are) }.
 */
function spark(cv, x, y, w, h, vals, c, opts) {
    opts = opts || {};
    vals = vals || [];
    if (vals.filter(G.isNum).length < 2) return;
    const key = 'p96spark|' + Math.round(x) + '|' + Math.round(y);
    const r = stripRange(key, vals, opts.minSpan == null ? 0 : opts.minSpan, opts);
    cv.stroke(seriesPts(vals, x, y, w, h, r.lo, r.hi, slotsOf(opts, vals.length), lagOf(key, opts)), 4, colour(c));
}

/** A progress bar with fully round ends: track and fill. frac 0..1; glides when key is given. */
function bar(cv, x, y, w, h, frac, c, key) {
    // the Drift bar (UI rework 2026-12-11): a thin track, the value's part in its colour with a lit end and a thumb
    const th = Math.min(h, 5), ty = y + (h - th) / 2;
    cv.roundRect(x, ty, w, th, th / 2, C.track);
    let f = G.clamp(frac || 0, 0, 1);
    if (key) f = G.clamp(G.smooth('p96bar|' + key, f, LIVE_W), 0, 1);
    if (!(f > 0)) return;
    const col = colour(c), e = x + Math.max(th, w * f);
    cv.roundRect(x, ty, e - x, th, th / 2, col);
    litEnd(cv, e, ty + th / 2, col, th);
}
/** The lit end of a Drift bar: a soft light and a short pale thumb (no blur: stacked ellipses). */
function litEnd(cv, x, cy, col, th) {
    for (let k = 0; k < 4; k++) cv.fill(ellipsePts(x, cy, 16 - k * 3.5, 7 - k * 1.4, 18), withAlpha(col, 0.07 + k * 0.03));
    cv.roundRect(x - 1.5, cy - th / 2 - 3, 3, th + 6, 1.5, mix(col, '#ffffff', 0.6));
}

/**
 * Stat card: g = { label, value, decimals, unit, sub, color, history, info, minSpan, seq, spanLabel, nowLabel }.
 * color names the status ('ok' green, 'warm' amber, 'accent' orange, 'dim', 'bad', 'info' or a '#hex'); it colours
 * the sub line and the small chart. value null shows "--"; a number glides to its new value.
 * The small chart is a strip under the value: its range on the left (never narrower than minSpan, default 2),
 * "-60 s" and "now" under it (spanLabel, nowLabel). seq (the newest sample's number) makes it live: a fixed time
 * axis of slots samples (default 60, one per every ms, measured when not given), moving left continuously, and a
 * range that only widens within the minute (liveRange). Without seq the history spreads over the width (slots to fix it).
 * g.info opens the info popup from the whole card.
 */
/*
 * A tile as OS X draws its cockpit tiles (the owner's photos 2026-12-01 20:50, M Cockpit: "ovo je perfektno za nase
 * kartice, ovaj stil"): a quiet face a little lighter than the page with small corners and no frame, a picture in
 * light lines at the top middle with a soft glow, the value large and bold under it with a small unit, an optional
 * smaller value either side (min and max), a caption. o = { art: (cv, cx, cy, s) => ..., icon, value, decimals,
 * unit, left: [value, caption], right: [value, caption], caption, color, go, key }.
 */
function tile(cv, x, y, w, h, o) {
    o = o || {};
    const en = enter(x, y);
    y += en.dy;
    if (en.a < 1) cv.alpha(en.a);
    tileFace(cv, x, y, w, h);
    const cx = x + w / 2, s = Math.min(w * 0.34, h * 0.36, 74), ay = y + h * 0.36;
    if (o.art || o.icon) {
        for (let k = 4; k >= 1; k--) cv.circle(cx, ay, s * (0.32 + k * 0.1), withAlpha(C.accent, 0.035));
        if (o.art) o.art(cv, cx, ay, s, o.artValue); else drawIcon(cv, o.icon, cx, ay, s * 0.7, C.text);
    }
    // the value above the caption with room between them on a low tile too (they met on a 138 px tile)
    const vs = Math.round(Math.min(34, h * 0.2)), vy = Math.min(y + h * 0.78, y + h - 14 - (o.caption ? 24 : 0));
    const num = o.value == null || !isFinite(o.value) ? '--' : (o.smooth === false ? Number(o.value) : glide((o.key || 'tile') + '|' + x + '|' + y, Number(o.value))).toFixed(o.decimals || 0);
    const col = o.color ? (C[o.color] || o.color) : C.strong;
    const nw = cv.textWidth(num, vs, { font: 'bold', literal: true }), uw = o.unit ? cv.textWidth(o.unit, vs * 0.55, { font: 'bold', literal: true }) + 3 : 0;
    cv.text(num, cx - (nw + uw) / 2, vy, vs, col, { font: 'bold', literal: true });
    if (o.unit) cv.text(o.unit, cx - (nw + uw) / 2 + nw + 3, vy, vs * 0.55, col, { font: 'bold', literal: true });
    const side = (q, sx, al) => {
        if (!q) return;
        cv.text(q[0] == null ? '--' : String(q[0]), sx, ay + 2, Math.round(vs * 0.62), C.strong, { font: 'bold', align: al, literal: true });
        cv.text(String(q[1] || ''), sx, ay + 2 + vs * 0.62, Math.round(vs * 0.48), C.soft, { font: 'label', align: al, literal: true });
    };
    side(o.left, x + w * 0.17, 'center');
    side(o.right, x + w * 0.83, 'center');
    if (o.caption) cv.text(o.caption, cx, y + h - 12, 14, C.dim, { font: 'label', align: 'center', literal: true });
    if (o.go && cv.target) cv.target(x, y, w, h, o.go, 'tile|' + (o.key || x + '|' + y), 6);
    if (en.a < 1) cv.alpha(1);
}
/**
 * How far a page's element has come in (the car's newest system lets a new page's tiles rise into place one after
 * another, left to right, top to bottom): { a: 0..1 alpha, dy: px still to rise } for the element at x, y.
 */
function enter(x, y) {
    if (!pageFx.at) return { a: 1, dy: 0 };
    const delay = Math.max(0, x) / W * 160 + Math.max(0, y - CONTENT_TOP) / H * 90;
    let e = (Date.now() - pageFx.at - delay) / 340;
    e = e <= 0 ? 0 : e >= 1 ? 1 : e;
    const q = 1 - Math.pow(1 - e, 3);
    return { a: q, dy: Math.round((1 - q) * 18) };
}
/** The face of an OS X tile: a little lighter than the page, small corners, a faint light along its top. */
function tileFace(cv, x, y, w, h) {
    // flat, as OS X's tiles: a lighter band at the top showed as a hard step through the title on the car (owner 2026-12-01 23:35)
    const dark = look.theme !== 'light';
    if (OSX) { osxTile(cv, x, y, w, h); return; }
    // on the page, every frame: the blended face in two calls (the left fade over the full height, then the pane)
    if (dark) {
        const fw = Math.min(120, w * BLEND.fadeL);
        cv.rampRect(x, y, fw, h, 0, [tint([110, 195, 255, 0]), tint([110, 195, 255, 34])], x, fw);
        cv.rampRect(x + fw, y, w - fw, h, 0, [tint([110, 195, 255, 34]), tint([95, 185, 255, 22])], x + fw, w - fw);
        return;
    }
    if (look.style) { frostFace(cv, x, y, w, h, dark); return; }
    cv.roundRect(x, y, w, h, 6, dark ? tint([90, 175, 245, 16]) : [255, 255, 255, 150]);
}
/*
 * Frosted glass (the preview looks): the page shows through, milky and lighter at the top as light falls on glass,
 * a hairline of light along the top edge and a fainter rim. No shadow: stacked shadow rings showed as hard bands
 * round the tile on the car's screen (owner 2026-12-03 14:29: "senke na karticama nisu dobre").
 * The renderer has no blur, and needs none here: the page behind is a smooth light, so a milky layer reads as frost.
 */
function frostFace(cv, x, y, w, h, dark) {
    if (OSX) { osxTile(cv, x, y, w, h); return; }
    const r = 10;
    // on a dark pane a tile is quiet: a breath of white and a fine rim, so it sits in the pane, not on top of it
    if (dark && CARD_STYLE === 'pane') {
        cv.card(x, y, w, h, r, [[0, [255, 255, 255, 16]], [1, [255, 255, 255, 7]]]);
        cv.strokeRoundRect(x + 0.5, y + 0.5, w - 1, h - 1, r, 1, [255, 255, 255, 30]);
        return;
    }
    if (dark) {
        // OS X's data tiles (the owner's photos 2026-12-03 19:17, Set 1 / Set 2 and the home cards): a pane a little
        // lighter than the page, measured at its edge (6, 92, 134) outside, (5, 104, 148) inside, so about 10 % of a
        // light cyan; the page's grain shows through; lightest at its top, no frame, only the faintest rim
        cv.card(x, y, w, h, r, [[0, tint([120, 205, 255, 44])], [0.55, tint([90, 185, 255, 28])], [1, tint([80, 170, 250, 22])]]);
        cv.strokeRoundRect(x, y, w, h, r, 1, tint([170, 220, 255, 18]));
        cv.fillRect(x + r, y, w - 2 * r, 1, [255, 255, 255, 34]);
    } else {
        cv.card(x, y, w, h, r, [[0, [255, 255, 255, 215]], [1, [250, 252, 255, 160]]]);
        cv.strokeRoundRect(x, y, w, h, r, 1, [255, 255, 255, 235]);
    }
}
/*
 * The OS X pass (design/osx-pass-plan.md, steps 1 and 2): one face per depth, so nothing is a box laid on the page.
 *   page -> tile (frostFace) -> control (ctlFace: buttons, list pickers, slider and stepper boxes, square buttons)
 *   -> field (an inset: a choice's field, a stepper) ; panel (panelFace: popups, dialogs) over a soft scrim.
 * Each is a vertical gradient (light falls from the top), a hairline of light on the top edge, a rim no stronger than
 * the fill, small even corners (R); no shadow (the renderer has no blur, stacked rings band on the car).
 */
const RR = { ctl: 8, field: 8, tile: 10, panel: 14 };
function rgbaOf(c) { return Array.isArray(c) ? c.slice(0, 3).concat([c.length > 3 ? c[3] : 255]) : withAlpha(c, 1); }
/** kind: 'ctl' (default), 'field', 'primary', 'bad'. pressed: 0..1, a press darkens it a little. */
/** The OS X glass tile where that look is on (GARAGE_CARDS=osx, a dark theme): true when drawn, else nothing drawn. */
function osxFace(cv, x, y, w, h, lit) { if (!OSX) return false; osxTile(cv, x, y, w, h, lit); return true; }
function ctlFace(cv, x, y, w, h, kind, pressed) {
    const dark = look.theme !== 'light', r = Math.min(kind === 'field' ? RR.field : RR.ctl, h / 2), p = pressed || 0;
    if (kind === 'primary' || kind === 'bad') {
        const base = rgbaOf(kind === 'bad' ? C.red : C.accent), top = rgbaOf(mix(kind === 'bad' ? C.red : C.accent, '#ffffff', 0.16 - 0.12 * p));
        const bot = rgbaOf(mix(kind === 'bad' ? C.red : C.accent, '#000000', 0.06 + 0.1 * p));
        cv.card(x, y, w, h, r, [[0, top], [1, bot]]);
        cv.fillRect(x + r, y, w - 2 * r, 1, [255, 255, 255, 70]);
        return;
    }
    if (kind === 'field') {
        // an inset: a little darker than what it sits on, its light at the bottom edge instead of the top
        if (dark) cv.card(x, y, w, h, r, [[0, [0, 8, 22, 130]], [1, [0, 10, 26, 90]]]);
        else cv.card(x, y, w, h, r, [[0, [225, 232, 242, 200]], [1, [245, 248, 252, 210]]]);
        cv.strokeRoundRect(x, y, w, h, r, 1, C.hair);
        return;
    }
    const k = 1 - 0.35 * p;
    if (dark) {
        cv.card(x, y, w, h, r, [[0, tint([70, 160, 255, Math.round(120 * k)])], [1, tint([40, 130, 240, Math.round(90 * k)])]]);
        cv.strokeRoundRect(x, y, w, h, r, 1, tint([180, 220, 255, 34]));
        cv.fillRect(x + r, y, w - 2 * r, 1, [255, 255, 255, Math.round(50 * k)]);
    } else {
        cv.card(x, y, w, h, r, [[0, [255, 255, 255, Math.round(225 * k)]], [1, [250, 252, 255, Math.round(170 * k)]]]);
        cv.strokeRoundRect(x, y, w, h, r, 1, [255, 255, 255, 230]);
        cv.strokeRoundRect(x - 0.5, y - 0.5, w + 1, h + 1, r + 0.5, 1, withAlpha(C.ink, 0.06));
    }
}
/** A popup's or dialog's panel: opaque enough to read on, lit from the top, edged by a soft light (no hard rim). */
function panelFace(cv, x, y, w, h, r, warn) {
    r = r == null ? RR.panel : r;
    const dark = look.theme !== 'light';
    // a soft halo round it parts it from the page the way a shadow would, without the banding of stacked rings
    glowRoundRect(cv, x, y, w, h, r, warn ? C.red : dark ? '#000000' : C.ink, 14, dark ? 0.9 : 0.35);
    // OS X (b-07, measured 2026-12-11): a lighter flat blue panel over the dimmed page
    if (dark && OSX && look.style !== 'night') cv.card(x, y, w, h, r, [[0, tint([8, 104, 162, 250])], [1, tint([4, 82, 136, 250])]]);
    else if (dark) cv.card(x, y, w, h, r, [[0, tint([22, 44, 76, 246])], [1, tint([8, 20, 40, 246])]]);
    else cv.card(x, y, w, h, r, [[0, [252, 253, 255, 250]], [1, [238, 243, 249, 250]]]);
    cv.strokeRoundRect(x, y, w, h, r, 1, warn ? withAlpha(C.red, 0.5) : dark ? tint([170, 210, 255, 30]) : [255, 255, 255, 255]);
    cv.fillRect(x + r, y, w - 2 * r, 1, dark ? [255, 255, 255, 40] : [255, 255, 255, 255]);
}
/** Pictures for tiles, in the car's light line style (centre cx, cy, size s). */
function tileArtLib() { try { return require('./garage_tile_art'); } catch (e) { try { return require('./tile_art_data'); } catch (e2) { return null; } } }
const ART_IMG = { made: {}, ids: { pedal: 0x6a2b6101, steer: 0x6a2b6102 } };
/** A tile picture from its drawn mask (assets/tile-art), in the accent's light colour, s wide round (cx, cy). */
function artImage(cv, name, cx, cy, s, col) {
    const L = tileArtLib(), id = ART_IMG.ids[name];
    if (!L || !L.masks[name] || !id) return false;
    const cc = col || mix(C.accent, '#ffffff', 0.35), c = Array.isArray(cc) ? cc.slice(0, 3) : hexRgb(cc), key = c.join(',');
    if (ART_IMG.made[name] !== key) {
        const m = require('zlib').inflateSync(Buffer.from(L.masks[name], 'base64')), n = L.size * L.size, px = new Uint8Array(n * 4);
        for (let i = 0; i < n; i++) { const a = m[i]; px[i * 4] = c[0] * a / 255; px[i * 4 + 1] = c[1] * a / 255; px[i * 4 + 2] = c[2] * a / 255; px[i * 4 + 3] = a; }
        kit('record').setImage(id, L.size, L.size, px);
        ART_IMG.made[name] = key;
    }
    cv.image(id, cx - s / 2, cy - s / 2, s, s);
    return true;
}
const TILE_ART = {
    // the steering wheel's angle, as the car's M Cockpit draws it: a front tyre standing on the road, turned by the
    // angle (a, degrees): its tread grooves narrow as it turns, a short line on the road shows where it points
    steer(cv, cx, cy, s, a) {
        if (artImage(cv, 'steer', cx, cy - s * 0.02, s * 1.15)) {
            // where the wheel points: a dot on the road line of the picture, off the middle by the angle
            const turn = Math.max(-1, Math.min(1, (a || 0) / 45));
            cv.circle(cx + turn * s * 0.38, cy + s * 0.46, Math.max(3, s * 0.045), mix(C.accent, '#ffffff', 0.35));
            return;
        }
        const c1 = mix(C.accent, '#ffffff', 0.35), fill = withAlpha(C.accent, 0.22), lw = Math.max(2, s * 0.04);
        const turn = Math.max(-1, Math.min(1, (a || 0) / 45)), tw = s * (0.26 + 0.16 * Math.abs(turn)), th = s * 0.5, ty = cy - s * 0.04;
        cv.roundRect(cx - tw / 2, ty - th / 2, tw, th, Math.min(tw, th) * 0.32, fill);
        cv.strokeRoundRect(cx - tw / 2, ty - th / 2, tw, th, Math.min(tw, th) * 0.32, lw, c1);
        // the tread: three grooves, the side wall showing as the tyre turns
        [-0.22, 0, 0.22].forEach((g) => cv.line(cx + g * tw, ty - th * 0.36, cx + g * tw, ty + th * 0.36, lw * 0.7, withAlpha(c1, 0.7)));
        if (Math.abs(turn) > 0.05) cv.line(cx - Math.sign(turn) * tw * 0.5, ty - th * 0.38, cx - Math.sign(turn) * tw * 0.5, ty + th * 0.38, lw * 1.4, c1);
        // the road, and where the wheel points on it
        const gy = ty + th / 2 + s * 0.06;
        cv.line(cx - s * 0.46, gy, cx + s * 0.46, gy, lw, withAlpha(c1, 0.6));
        cv.line(cx, gy, cx + turn * s * 0.38, gy - s * 0.0, lw * 2, c1);
        cv.circle(cx + turn * s * 0.38, gy, lw * 1.6, c1);
    },
    // mountains: two peaks, the front one lit
    altitude(cv, cx, cy, s) {
        const c1 = mix(C.accent, '#ffffff', 0.35), c2 = withAlpha(C.accent, 0.55), lw = Math.max(2, s * 0.045);
        cv.fill([[cx - s * 0.5, cy + s * 0.25], [cx - s * 0.15, cy - s * 0.3], [cx + s * 0.1, cy + s * 0.25]], withAlpha(C.accent, 0.14));
        cv.fill([[cx - s * 0.2, cy + s * 0.25], [cx + s * 0.15, cy - s * 0.18], [cx + s * 0.5, cy + s * 0.25]], withAlpha(C.accent, 0.24));
        cv.stroke([[cx - s * 0.5, cy + s * 0.25], [cx - s * 0.15, cy - s * 0.3], [cx + s * 0.08, cy + s * 0.05]], lw, c2);
        cv.stroke([[cx - s * 0.2, cy + s * 0.25], [cx + s * 0.15, cy - s * 0.18], [cx + s * 0.5, cy + s * 0.25]], lw, c1);
        cv.stroke([[cx - s * 0.32, cy - s * 0.12], [cx - s * 0.15, cy - s * 0.06], [cx - s * 0.04, cy - s * 0.14]], lw * 0.8, c2);
    },
    // the accelerator pedal: its plate leaning back on the hinge at the floor, ridges across it, tipping forward as
    // it is pressed (a, 0..100 %); an arc beside it shows which way it moves
    pedal(cv, cx, cy, s, a) {
        if (artImage(cv, 'pedal', cx, cy, s * 1.15)) return;
        const c1 = mix(C.accent, '#ffffff', 0.35), lw = Math.max(2, s * 0.04), p = Math.max(0, Math.min(1, (a || 0) / 100));
        const ang = (-70 + 30 * p) * Math.PI / 180, ux = Math.cos(ang), uy = Math.sin(ang), ox = -uy, oy = ux;
        const hx = cx - s * 0.12, hy = cy + s * 0.34, L = s * 0.6, W = s * 0.13;
        const Q = (u, o) => [hx + ux * u + ox * o, hy + uy * u + oy * o];
        // the plate with rounded ends
        const plate = [];
        for (let i = 0; i <= 8; i++) { const q = Math.PI / 2 + i / 8 * Math.PI; plate.push(Q(Math.cos(q) * W + W, Math.sin(q) * W)); }
        for (let i = 0; i <= 8; i++) { const q = -Math.PI / 2 + i / 8 * Math.PI; plate.push(Q(L - W + Math.cos(q) * W, Math.sin(q) * W)); }
        cv.fill(plate, withAlpha(C.accent, 0.26));
        cv.stroke(plate.concat([plate[0]]), lw, c1);
        for (let k = 1; k <= 4; k++) { const u = W + (L - 2 * W) * k / 5, A = Q(u, -W * 0.55), B = Q(u, W * 0.55); cv.line(A[0], A[1], B[0], B[1], lw * 0.8, withAlpha(c1, 0.8)); }
        // the floor and the hinge
        cv.line(hx - s * 0.3, hy + W * 0.9, hx + s * 0.42, hy + W * 0.9, lw, withAlpha(c1, 0.6));
        cv.circle(hx, hy, lw * 1.5, c1);
        // the way it moves: an arc in front of the plate's top, an arrow head at its end
        const R = L + s * 0.1, a0 = ang - 0.05, a1 = ang + 0.42, pts = [];
        for (let i = 0; i <= 10; i++) { const q = a0 + (a1 - a0) * i / 10; pts.push([hx + Math.cos(q) * R, hy + Math.sin(q) * R]); }
        cv.stroke(pts, lw, withAlpha(c1, 0.35 + 0.6 * p));
        const e = pts[pts.length - 1], tq = a1 + Math.PI / 2;
        cv.stroke([[e[0] + Math.cos(tq - 2.5) * s * 0.07, e[1] + Math.sin(tq - 2.5) * s * 0.07], e, [e[0] + Math.cos(tq + 2.5) * s * 0.07, e[1] + Math.sin(tq + 2.5) * s * 0.07]], lw, withAlpha(c1, 0.35 + 0.6 * p));
    },

};
function stat(cv, x, y, w, h, g) {
    const info = infoOf(g);
    const hist = g.history && g.history.filter(G.isNum).length > 1;
    // the small chart sits between the number and the line under it: its time labels ('-60 s', 'now') under its axis,
    // and the line (g.sub) under them, never on them (owner 2026-12-02: 'steady' over '985', 'READY' over 'last run')
    const subTop = g.sub ? h - 13 - 15 : h - 4;            // the top of the line under the chart (15 px text)
    // a tile with room shows the time labels under the chart; a lower one keeps the chart and its range and leaves the
    // time labels out (the line under it would cover them)
    // a lower tile: the chart alone across the tile, no numbers beside it, so the number, the chart and the line read apart
    const roomy = subTop - 6 - 15 - 96 >= 24, sx = roomy ? 66 : 20, sw = roomy ? w - 90 : w - 44;
    // the chart takes the room between the value row and the line under it (owner 2026-12-02 02:48: a thin line, then
    // the tile half empty), as OS X draws its charts: a thicker line with a soft fill under it
    const sy = roomy ? 100 : 98, sh = Math.max(0, roomy ? subTop - 8 - 15 - sy : subTop - 12 - sy);
    const span = g.spanLabel || '-60 s', now = g.nowLabel || 'now', axis = sh >= 10;
    cv.blit(layer('p96stat2|' + w + '|' + h + '|' + (g.label || '') + '|' + (info ? 'i' : '') + '|' + (hist ? span + '|' + now : '') + '|' + (g.sub ? 's' : '') + (roomy ? 'r' : ''), w, h, (c) => {
        face(c, w, h);
        cardFace(c, w, g.label, info);
        if (hist && axis && roomy) {
            c.fillRect(sx, sy, sw, 1, C.hair);
            c.fillRect(sx, sy + sh, sw, 1, C.hair);
            if (roomy) {
                c.text(span, sx, sy + sh + 14, 11, C.dim, { literal: true });
                c.text(now, sx + sw, sy + sh + 14, 11, C.dim, { align: 'right' });
            }
        }
    }, cv.textScale), x, y);
    edges(cv, x, y, w, h);
    demoTag(cv, x, y, w, info);
    // g.old: the unit has not sent this value for a while (lib/live.js, T51): the last one dim, marked OLD where DEMO sits
    const old = !!g.old && !demoShown;
    if (old) cv.text(OLD_MARK, x + w - (info ? 46 : 20), y + 30, 13, C.dim, { font: 'bold', align: 'right', spacing: 1, literal: true });
    // g.go: a tap on the card opens the page it belongs to (owner, 2026-12-01 19:01); the (i) still opens the info
    cardInfoTarget(cv, x, y, w, info);
    if (g.go && cv.target) cv.target(x, y, w, h, g.go, 'go|' + (g.key || g.label), 18);
    // keyed by the label too: a card of another page in the same place starts from its own value, not this one's
    const key = 'p96stat|' + (g.label || '') + '|' + Math.round(x) + '|' + Math.round(y);
    const val = G.isNum(g.value) ? glide(key, g.value, g) : g.value;
    const vs = G.isNum(val) ? G.fmt(val, g.decimals) : val != null ? String(val) : '--';
    // a short tile (a big page stacks three of them, 2026-12-01: the number ran out under the tile) has its number on
    // the label's line, at the right, as the car's newest system lists a value beside its name
    // (and a tile too low for its number and a line under it: the line ran into the number, owner 2026-12-02 00:13)
    // a tile with room for three lines (label, number, line under it) has them one under the other on one left edge
    // (owner 2026-12-11 11:41: a number right-aligned under a left label read as a broken column)
    if (g.sub && h >= 80 && h < 118) {
        const big = h >= 100, vb = y + h - (big ? 36 : 27);
        const vw2 = cv.text(vs, x + 20, vb, big ? 34 : 30, val != null && !old ? C.text : C.dim, { font: 'num', literal: true });
        if (g.unit) cv.text(g.unit, x + 26 + vw2, vb - 2, 16, C.dim);
        cv.text(g.sub, x + 20, y + h - (big ? 12 : 8), big ? 14 : 13, colour(g.subColor || g.color));
        return;
    }
    if (h < 96 || (g.sub && h < 118)) {
        // left of the DEMO tag and the info button, which hold the tile's top right corner
        const uw = g.unit ? cv.textWidth(g.unit, 16) + 8 : 0, base = y + Math.round(h / 2) + 12, right = x + w - (info ? 150 : 24);
        if (g.unit) cv.text(g.unit, right, base, 16, C.dim, { align: 'right' });
        cv.text(vs, right - uw, base, 34, val != null && !old ? C.text : C.dim, { font: 'num', align: 'right', literal: true });
        if (g.sub && h >= 76) cv.text(g.sub, x + 20, y + h - 12, 14, colour(g.color));
        return;
    }
    const vw = cv.text(vs, x + 20, y + 80, 48, val != null && !old ? C.text : C.dim, { font: 'num', literal: true });
    if (g.unit) cv.text(g.unit, x + 28 + vw, y + 76, 18, C.dim);
    if (g.sub) cv.text(g.sub, x + 20, y + h - 13, 15, colour(g.subColor || g.color));
    if (hist && axis) {
        const v = g.history, r = stripRange(key, v, g.minSpan == null ? 2 : g.minSpan, g);
        // the numbers are the target range: they change once when the range changes, not with every frame of its glide
        if (roomy) {
            cv.text(fmtTick(r.thi, r.step), x + sx - 8, y + sy + 4, 11, C.dim, { align: 'right', literal: true });
            cv.text(fmtTick(r.tlo, r.step), x + sx - 8, y + sy + sh + 4, 11, C.dim, { align: 'right', literal: true });
        }
        const pts = seriesPts(v, x + sx, y + sy, sw, sh, r.lo, r.hi, slotsOf(g, v.length), lagOf(key, g)), lc = colour(g.color || C.orange);
        if (pts.length > 1 && cv.fillUnder) {
            cv.fillUnder(pts, y + sy + sh, withAlpha(lc, 0.10));
            cv.fillUnder(pts.map((q) => [q[0], Math.min(y + sy + sh, q[1] + sh * 0.35)]), y + sy + sh, withAlpha(lc, 0.06));
        }
        cv.stroke(pts, 5, lc);
    }
}

/* ---------- per cylinder ---------- */

/**
 * A per-cylinder card (owner rule, 2026-11-26 19:03: sized by the car's own cylinder count, never a fixed 4).
 * g = { label, banks: [{ bank, cylinders: [1, 2, ..] }] (lib/engine.js cylinderBanks()), values: { <cyl>: number },
 *       lo, hi (the bar's scale), mid (a zero line for values that go both ways, e.g. a correction), unit, decimals,
 *       status(v) -> 'ok' | 'warm' | 'bad' (the bar's fixed colour), info, sub }.
 * One bank: one row of bars across the card; two banks (a V8): bank 1 and bank 2 side by side with their names.
 * Bars are round ended, glide to their value, and fill the card at 3, 4, 6, 8 or 12 cylinders alike.
 */
function cylinders(cv, x, y, w, h, g) {
    const info = infoOf(g), banks = (g.banks || []).filter((b) => b.cylinders && b.cylinders.length);
    const two = banks.length === 2, gap = two ? 40 : 0;
    const top = y + (two ? 92 : 72), bottom = y + h - (g.sub ? 62 : 40), bh = Math.max(20, bottom - top - 26);
    cv.blit(layer('p96cyl|' + w + '|' + h + '|' + (g.label || '') + '|' + (info ? 'i' : '') + '|' + banks.map((b) => b.cylinders.join(',')).join('/') + '|' + (g.sub ? 's' : ''), w, h, (c) => {
        face(c, w, h);
        cardFace(c, w, g.label, info);
        if (two) {
            const half = (w - 40 - gap) / 2;
            banks.forEach((b, i) => c.text('BANK ' + b.bank, 20 + i * (half + gap) + half / 2, 58, 13, C.dim, { font: 'bold', align: 'center', spacing: 1, literal: true }));
            c.fillRect(w / 2, 70, 1, h - 120, '#2a3f63');
        }
    }, cv.textScale), x, y);
    edges(cv, x, y, w, h);
    demoTag(cv, x, y, w, info);
    cardInfoTarget(cv, x, y, w, info);
    if (!banks.length) { cv.text('not known yet', x + w / 2, y + h / 2 + 6, 17, C.dim, { align: 'center', literal: true }); return; }
    const lo = g.lo == null ? 0 : g.lo, hi = g.hi == null ? 100 : g.hi, span = hi - lo || 1;
    const groupW = two ? (w - 40 - gap) / 2 : w - 40;
    banks.forEach((b, bi) => {
        const n = b.cylinders.length, gx = x + 20 + bi * (groupW + gap);
        const slot = groupW / n, bw = G.clamp(slot * 0.42, 14, 46);
        b.cylinders.forEach((cyl, i) => {
            const cx = gx + slot * (i + 0.5), v = g.values ? g.values[cyl] : null, num = G.isNum(v);
            const val = num ? glide('p96cyl|' + (g.label || '') + '|' + cyl, v, g) : null;
            const bx = cx - bw / 2;
            cv.roundRect(bx, top, bw, bh, bw / 2, C.track);
            if (num) {
                const col = colour(g.status ? g.status(v) : 'ok');
                if (g.mid != null) {
                    const ym = top + bh - (G.clamp(g.mid, lo, hi) - lo) / span * bh, yv = top + bh - (G.clamp(val, lo, hi) - lo) / span * bh;
                    const y0 = Math.min(ym, yv), y1 = Math.max(ym, yv);
                    const hh = Math.max(bw / 2, y1 - y0 + bw / 2);
                    cv.roundRect(bx, y0 - bw / 4, bw, hh, Math.min(bw / 2, hh / 2), col);
                    cv.fillRect(bx - 4, Math.round(ym), bw + 8, 2, '#8c94a0');
                } else if (val > lo + span * 0.002) {
                    // a value above the bottom: at least a round end's worth, so a small count still shows
                    const fh = Math.max(bw, (G.clamp(val, lo, hi) - lo) / span * bh);
                    cv.roundRect(bx, top + bh - fh, bw, fh, bw / 2, col);
                }
            }
            const fs = slot < 56 ? 15 : 18;
            cv.text(num ? G.fmt(val, g.decimals || 0) : '--', cx, top - 8, fs, num ? C.text : C.dim, { font: 'bold', align: 'center', literal: true });
            cv.text(String(cyl), cx, top + bh + 22, 15, C.dim, { align: 'center', literal: true });
        });
    });
    const scale = G.fmt(lo, g.decimals || 0) + ' to ' + G.fmt(hi, g.decimals || 0) + (g.unit ? ' ' + g.unit : '') + ', cylinder number under each bar';
    cv.text(g.sub ? g.sub : scale, x + 20, y + h - 14, 15, g.subColor ? colour(g.subColor) : C.dim, { literal: true });
    if (g.sub) cv.text(scale, x + 20, y + h - 38, 13, C.dim, { literal: true });
}

/* ---------- hero ring ---------- */
const RING_A0 = -135, RING_SPAN = 270;
const polar = (cx, cy, r, a) => [cx + Math.sin(a * Math.PI / 180) * r, cy - Math.cos(a * Math.PI / 180) * r];
/**
 * The hero ring gauge for an app's one main number: dark track, orange arc with a glow, the value
 * big in the middle, a unit line under it and an uppercase label below the ring.
 * g = { value, min, max, decimals, text, unit, label, color, scale, target, info }. The arc and the number glide.
 * scale: { step, decimals } or an array of values: ticks and numbers outside the arc. target: a value, marked
 * across the track with a round-ended line.
 */
function ring(cv, cx, cy, r, g) {
    const th = g.thick || 14, glow = 18, min = g.min || 0, max = g.max == null ? 1 : g.max;
    const ticks = !g.scale ? [] : Array.isArray(g.scale) ? g.scale : (function () {
        const out = [], st = g.scale.step || niceRange(min, max, 4).step;
        for (let v = min; v <= max + st * 1e-6; v += st) out.push(v);
        return out;
    })();
    const sc = ticks.length ? 44 : 0, S = r + glow + 2 + sc;
    const dec = g.scale && g.scale.decimals != null ? g.scale.decimals : null;
    const angOf = (v) => RING_A0 + RING_SPAN * G.clamp((v - min) / (max - min), 0, 1);
    cv.blit(layer('p96ring|' + r + '|' + th + '|' + (g.label || '') + '|' + min + '|' + max + '|' + ticks.join(','), 2 * S, 2 * S + 40, (c) => {
        c.arc(S, S, r - th / 2, r + th / 2, RING_A0, RING_A0 + RING_SPAN, C.track, { round: true });
        if (g.label) c.text(String(tr(g.label)).toUpperCase(), S, S + r + 8, 16, C.dim, { font: 'bold', align: 'center', spacing: 1, literal: true });
        const st = ticks.length > 1 ? Math.abs(ticks[1] - ticks[0]) : 1;
        ticks.forEach((v) => {
            const a = angOf(v), p0 = polar(S, S, r + th / 2 + 6, a), p1 = polar(S, S, r + th / 2 + 13, a), pl = polar(S, S, r + th / 2 + 28, a);
            c.line(p0[0], p0[1], p1[0], p1[1], 2.5, '#566883');
            c.text(dec == null ? fmtTick(v, st) : v.toFixed(dec), pl[0], pl[1] + 5, 13, C.dim, { align: 'center', literal: true });
        });
    }, cv.textScale), cx - S, cy - S);
    const sv = glide('p96ring|' + cx + '|' + cy, g.value, g);
    if (G.isNum(sv)) {
        const f = G.clamp((sv - min) / (max - min), 0, 1), a1 = RING_A0 + RING_SPAN * f, c = colour(g.color);
        if (f > 0.003) {
            glowArc(cv, cx, cy, r - th / 2, r + th / 2, RING_A0, a1, c, glow, 0.9);
            cv.arc(cx, cy, r - th / 2, r + th / 2, RING_A0, a1, c, { round: true });
        }
    }
    if (G.isNum(g.target)) {
        const a = angOf(g.target), p0 = polar(cx, cy, r - th / 2 - 5, a), p1 = polar(cx, cy, r + th / 2 + 5, a);
        cv.line(p0[0], p0[1], p1[0], p1[1], 4, C.text);
    }
    const vs = g.text != null ? g.text : G.isNum(sv) ? G.fmt(sv, g.decimals) : '--';
    // lift: the number and its unit drawn this many px higher, to make room for lines the page writes under them
    const ly = G.isNum(g.lift) ? g.lift : 0;
    cv.text(vs, cx, cy + 8 - ly, 72, G.isNum(g.value) || g.text != null ? C.text : C.dim, { font: 'num', align: 'center', literal: true });
    if (g.unit) cv.text(g.unit, cx, cy + 44 - ly, 20, C.dim, { align: 'center' });
    infoTarget(cv, cx - r - sc, cy - r - sc, 2 * (r + sc), 2 * (r + sc), infoOf(g));
}

/** A small status pill: tinted fill, coloured text. Returns its width. */
function pill(cv, x, y, text, c, filled) {
    const col = colour(c), size = 15, w = Math.ceil(cv.textWidth(text, size, { font: 'bold' })) + 28, h = 30;
    cv.roundRect(x, y, w, h, h / 2, filled ? col : withAlpha(col, 0.16));
    if (!filled) cv.strokeRoundRect(x, y, w, h, h / 2, 1.5, withAlpha(col, 0.55));
    cv.text(text, x + w / 2, y + h / 2 + size * 0.36, size, filled ? C.dark : col, { font: 'bold', align: 'center' });
    return w;
}

/**
 * A chart card: glass, a round-numbered y axis, x labels, line series with a soft fill under the first.
 * series = [{ values, color, name }]. opts = { label, info, min, max, yTicks (4), yUnit, xLabels, legend, seq }.
 *   yTicks: about how many steps the y axis has; the range is rounded out to whole steps (1, 2, 2.5, 5 x 10^k)
 *   yUnit: written after the top number ("120 °C"); xLabels: spread evenly under the plot ("-10 min" .. "now")
 *   legend: 'bottom' (default when a series has a name) or 'right', with note: a dim line under a right legend
 *   seq: the newest sample's number: a live chart. The time axis holds slots samples (default as many as there are;
 *   give it, e.g. 60 for a minute at one a second), the newest at the right edge, moving left continuously with the
 *   clock (every: ms per sample, measured when not given). The y range then only widens within the minute.
 *   minSpan: the y range is never narrower (a tiny wobble does not look like a big swing)
 *   Without min and max the y range glides 300 ms when it changes (liveRange); the numbers are the range it goes to.
 *   right: { min, max, unit, color }: a second y axis on the right for the series marked axis: 'right' (a 0 to 100 %
 *   position beside pressures); its numbers sit on the same grid lines, in its colour, the top one with its unit
 *   xMarks: [{ at: 0 to 1 along the time axis, text }]: a thin line down the plot with a word at its foot (a gear change)
 * The axes and grid are a cached layer per range; a frame records only the lines.
 */
function chart(cv, x, y, w, h, series, opts) {
    opts = opts || {};
    const all = [];
    const RA = opts.right || null, onRight = (s) => !!(RA && s.axis === 'right');
    series.forEach((s) => { if (!onRight(s)) (s.values || []).forEach((v) => { if (G.isNum(v)) all.push(v); }); });
    const lo0 = opts.min != null ? opts.min : all.length ? Math.min.apply(null, all) : 0;
    const hi0 = opts.max != null ? opts.max : all.length ? Math.max.apply(null, all) : 1;
    const key = 'p96chart|' + Math.round(x) + '|' + Math.round(y);
    // a min or a max given: that axis (gliding when it moves); else a steady one (liveRange) that glides, held within the minute while live
    const LR = opts.min != null || opts.max != null ? null
        : liveRange(live(key + '|range'), lo0, hi0, { minSpan: opts.minSpan || 0, n: opts.yTicks || 4, hold: G.isNum(opts.seq) }, Date.now());
    const R = LR ? { lo: LR.tlo, hi: LR.thi, step: LR.step, n: LR.n } : niceRange(lo0, hi0, opts.yTicks || 4);
    const D = LR ? { lo: LR.lo, hi: LR.hi } : glideRange(live(key + '|fixed'), R, Date.now());
    const named = series.filter((s) => s.name), legend = named.length ? (opts.legend || 'bottom') : null;
    const info = infoOf(opts), xl = opts.xLabels || null, unit = opts.yUnit ? ' ' + opts.yUnit : '';
    const yl = [];
    for (let i = 0; i <= R.n; i++) yl.push(fmtTick(R.hi - i * R.step, R.step) + (i === 0 ? unit : ''));
    const lw = Math.max.apply(null, yl.map((s) => cv.textWidth(s, 13, { literal: true })));
    const yr = [];
    if (RA) for (let i = 0; i <= R.n; i++) yr.push(fmtTick(RA.max - i * (RA.max - RA.min) / R.n, (RA.max - RA.min) / R.n) + (i === 0 && RA.unit ? ' ' + RA.unit : ''));
    const rw = RA ? Math.ceil(Math.max.apply(null, yr.map((s) => cv.textWidth(s, 13, { literal: true }))) + 22) : 0;
    const top = opts.label ? 62 : 24, px = Math.ceil(20 + lw + 12), right = (legend === 'right' ? 200 : 24) + rw;
    const pw = w - px - right, ph = h - top - (xl ? 34 : 18) - (legend === 'bottom' ? 30 : 0);
    const lkey = ['p96chart', w, h, opts.label || '', info ? 'i' : '', R.lo, R.hi, R.step, unit, xl ? xl.join('\u0001') : '', legend || '',
        named.map((s) => s.name + s.color).join('\u0001'), opts.note || '', yr.join('\u0001'), RA ? RA.color || '' : ''].join('|');
    cv.blit(layer(lkey, w, h, (c) => {
        face(c, w, h);
        cardFace(c, w, opts.label, info);
        for (let i = 0; i <= R.n; i++) {
            const gy = top + Math.round(i * ph / R.n);
            c.fillRect(px, gy, pw, 1, i === R.n ? '#33496d' : '#22365a');
            c.text(yl[i], px - 10, gy + 5, 13, C.dim, { align: 'right', literal: true });
            if (RA) c.text(yr[i], px + pw + 10, gy + 5, 13, colour(RA.color || C.dim), { literal: true });
        }
        // a label that would touch its neighbour or the last one is left out, never drawn over it
        let used = -1e9;
        const lastW = xl ? c.textWidth(xl[xl.length - 1], 13, { literal: true }) : 0;
        if (xl) xl.forEach((s, i) => {
            const gx = px + (xl.length > 1 ? pw * i / (xl.length - 1) : 0), sw = c.textWidth(s, 13, { literal: true });
            if (i > 0 && i < xl.length - 1 && (gx - sw / 2 < used + 10 || gx + sw / 2 > px + pw - lastW - 10)) return;
            used = i === xl.length - 1 && i ? gx : gx + sw / 2;
            c.line(gx, top + ph, gx, top + ph + 5, 1.5, '#33496d');
            c.text(s, gx, top + ph + 21, 13, C.dim, { align: i === 0 && gx - px < 20 ? 'center' : i === xl.length - 1 ? 'right' : 'center', literal: true });
        });
        if (legend === 'bottom') named.forEach((s, i) => {
            const lx = px + i * 170, ly = h - 24;
            c.roundRect(lx, ly - 3, 20, 6, 3, colour(s.color));
            c.text(s.name, lx + 28, ly + 5, 15, C.dim);
        });
        if (legend === 'right') {
            named.forEach((s, i) => {
                const lx = w - right + rw + 24, ly = top + 6 + i * 34;
                c.roundRect(lx, ly - 3, 20, 6, 3, colour(s.color));
                c.text(s.name, lx + 30, ly + 5, 15, C.dim);
            });
            if (opts.note) wrap(c, opts.note, 14, right - rw - 30, 'label').forEach((ln, i, all) => c.text(ln, w - right + rw + 24, h - 16 - (all.length - 1 - i) * 20, 14, C.dim, { literal: true }));
        }
    }, cv.textScale), x, y);
    edges(cv, x, y, w, h);
    demoTag(cv, x, y, w, info);
    cardInfoTarget(cv, x, y, w, info);
    (opts.xMarks || []).forEach((q) => {
        const mx = Math.round(x + px + pw * q.at);
        cv.fillRect(mx, y + top, 1, ph, withAlpha(C.soft, 0.4));
        cv.text(q.text, mx + 5, y + top + ph - 6, 14, C.soft, { font: 'bold', literal: true });
    });
    const lag = lagOf(key, opts);
    series.forEach((s, si) => {
        const v = s.values || [];
        if (v.length < 2) return;
        const lo = onRight(s) ? RA.min : D.lo, hi = onRight(s) ? RA.max : D.hi;
        const pts = seriesPts(v, x + px, y + top, pw, ph, lo, hi, opts.slots || v.length, lag);
        if (si === 0 && opts.fill !== false) cv.fillUnder(pts, y + top + ph, withAlpha(colour(s.color), 0.12));
        cv.stroke(pts, 3, colour(s.color));
    });
}

/**
 * A chart card with two y axes: one series against the left axis, one against the right (a dyno sheet: power and
 * torque over rpm). The numbers of each axis are in its series' colour, the top one with its unit.
 * xs: the x value of every point (shared, rising); left / right: { values, color, unit, name, min, max };
 * opts: { label, info, xTicks: [values], xUnit (written under the middle of the axis), marks: [{ side: 'left' |
 * 'right', i, text }], yTicks (5) }. The y ranges are rounded out to whole steps; both share the grid lines. The
 * points glide when the data changes; the grid is a cached layer.
 */
function dualChart(cv, x, y, w, h, xs, left, right, opts) {
    opts = opts || {};
    const n = opts.yTicks || 5, info = infoOf(opts);
    const rng = (sr) => {
        const v = (sr.values || []).filter(G.isNum);
        const hi = sr.max != null ? sr.max : v.length ? Math.max.apply(null, v) : 1;
        const lo = sr.min != null ? sr.min : 0;
        const st0 = niceRange(lo, hi, n).step, st = st0;
        return { lo: lo, hi: Math.max(lo + st * n, Math.ceil(hi / st - 1e-9) * st), step: st };
    };
    const RL = rng(left), RR = rng(right);
    RL.step = (RL.hi - RL.lo) / n; RR.step = (RR.hi - RR.lo) / n;
    // the lines are drawn in a range that glides 300 ms to a new one; the numbers are the new one at once
    const key = 'p96dual|' + Math.round(x) + '|' + Math.round(y);
    const DL = glideRange(live(key + '|l'), RL, Date.now()), DR = glideRange(live(key + '|r'), RR, Date.now());
    const ylab = (R, sr, i) => fmtTick(R.hi - i * R.step, R.step) + (i === 0 && sr.unit ? ' ' + sr.unit : '');
    const wl = [], wr = [];
    for (let i = 0; i <= n; i++) { wl.push(cv.textWidth(ylab(RL, left, i), 13, { literal: true })); wr.push(cv.textWidth(ylab(RR, right, i), 13, { literal: true })); }
    const top = opts.label ? 62 : 24, px = Math.ceil(20 + Math.max.apply(null, wl) + 12), pr = Math.ceil(20 + Math.max.apply(null, wr) + 12);
    const pw = w - px - pr, ph = h - top - 34;
    const x0 = xs.length ? xs[0] : 0, x1 = xs.length ? xs[xs.length - 1] : 1;
    const xa = opts.xRange ? opts.xRange[0] : x0, xb = opts.xRange ? opts.xRange[1] : x1;
    const X = (v) => px + (v - xa) / ((xb - xa) || 1) * pw;
    const ticks = opts.xTicks || [];
    const lkey = ['p96dual', w, h, opts.label || '', info ? 'i' : '', RL.lo, RL.hi, RR.lo, RR.hi, left.unit, right.unit, left.color, right.color,
        xa, xb, ticks.join(','), opts.xUnit || ''].join('|');
    cv.blit(layer(lkey, w, h, (c) => {
        face(c, w, h);
        cardFace(c, w, opts.label, info);
        for (let i = 0; i <= n; i++) {
            const gy = top + Math.round(i * ph / n);
            c.fillRect(px, gy, pw, 1, i === n ? '#33496d' : '#22365a');
            c.text(ylab(RL, left, i), px - 10, gy + 5, 13, colour(left.color), { align: 'right', literal: true });
            c.text(ylab(RR, right, i), px + pw + 10, gy + 5, 13, colour(right.color), { literal: true });
        }
        ticks.forEach((v) => {
            const gx = X(v);
            c.line(gx, top + ph, gx, top + ph + 5, 1.5, '#33496d');
            c.text(fmtTick(v, 1), gx, top + ph + 21, 13, C.dim, { align: 'center', literal: true });
        });
        if (opts.xUnit) c.text(opts.xUnit, px + pw / 2, top + ph + 21, 13, C.dim, { align: 'center', literal: true });
    }, cv.textScale), x, y);
    edges(cv, x, y, w, h);
    demoTag(cv, x, y, w, info);
    cardInfoTarget(cv, x, y, w, info);
    const ptsOf = (sr, R, side) => {
        const out = [];
        (sr.values || []).forEach((v, i) => {
            if (!G.isNum(v) || !G.isNum(xs[i])) return;
            const gv = glide(key + side + i, v, opts, 10);
            out.push([X(xs[i]), y + top + ph - (G.clamp(gv, R.lo, R.hi) - R.lo) / (R.hi - R.lo) * ph]);
        });
        return out.map((p) => [x + p[0], p[1]]);
    };
    const P = { left: ptsOf(left, DL, 'l'), right: ptsOf(right, DR, 'r') };
    if (P.left.length > 1) curve(cv, P.left, 4, colour(left.color));
    if (P.right.length > 1) curve(cv, P.right, 4, colour(right.color));
    (opts.marks || []).forEach((mk) => {
        const sr = mk.side === 'right' ? right : left, pts = P[mk.side === 'right' ? 'right' : 'left'];
        let k = -1, seen = 0;
        (sr.values || []).forEach((v, i) => { if (G.isNum(v) && G.isNum(xs[i])) { if (i === mk.i) k = seen; seen++; } });
        const p = pts[k];
        if (!p) return;
        const col = colour(sr.color);
        cv.circle(p[0], p[1], 7, col);
        const below = mk.below != null ? mk.below : false;
        cv.text(mk.text, p[0], p[1] + (below ? 28 : -14), 15, col, { align: 'center', font: 'bold', literal: true });
    });
}

/* ---------- controls: segmented choice, switch, stepper ---------- */

/**
 * A pill button: glass with the label in the accent, or filled (accent, dark label) for the main action. The whole
 * pill is a touch and knob target that calls onPress. opts: { filled, key, size }. Returns its width.
 */
function button(cv, x, y, label, onPress, opts) {
    opts = opts || {};
    // 52 high round the place of the old 44 px one: easy to read and to hit from the seat (owner 2026-12-09 03:16)
    const size = opts.size || 17, h = 52, w = Math.ceil(cv.textWidth(label, size, { font: 'label' })) + 48;
    y -= 4;
    // disabled (opts.disabled): the same button at 40 %, nothing to press (OS X step 4)
    const off = !!opts.disabled;
    if (off && cv.alpha) cv.alpha(0.4);
    cv.blit(layer('p96button4|' + look.theme + '|' + label + '|' + size + '|' + (opts.filled ? 'f' : ''), w, h, (c) => {
        // OS X (reference b-47, b-10): the main action the accent, lit from the top; the others a control face
        // (design/osx-pass-plan.md); regular letters, as the car's own buttons
        ctlFace(c, 0, 0, w, h, opts.filled ? 'primary' : 'ctl');
        c.text(label, w / 2, h / 2 + typeSize(size) * 0.36, size, opts.filled ? C.onAccent : C.text, { font: 'label', align: 'center' });
    }, cv.textScale), x, y);
    if (off && cv.alpha) cv.alpha(1);
    if (onPress && !off && cv.target) cv.target(x, y, w, h, onPress, 'p96button|' + (opts.key || label), RR.ctl);
    return w;
}

const optList = (options) => options.map((o) => (Array.isArray(o) ? o : [o, String(o)]));

/**
 * A segmented choice, right aligned at `right`, centred on cy. options: [[value, label]] or labels.
 * The selected pill (accent, dark text) slides to a new choice. Every segment is a touch and knob target
 * that calls onChange(value). Returns { x, y, w, h }.
 */
/** How wide a settings row's control is: a switch, a stepper, a list stepper or the segmented choice. */
const SWATCH = 46;             // a colour disc and the room round it
const PICKER_W = 300;
function ctlWidth(cv, r, room) {
    if (r.type === 'bool') return 82;
    if (r.type === 'number') return 160;
    if (r.swatch) return (r.options || []).length * SWATCH;
    const sw = segWidth(cv, r.options || []);
    return r.list || r.dialog || sw > room ? PICKER_W : sw;
}
/** str cut with ... to fit w at this size. */
/*
 * A text drawn whole in at most w (owner 2026-12-01 22:12: "ne mozes da trimujes tekstove ... mora biti prikazan celi
 * tekst"): a little smaller first (to 85 %), then on as many lines as it needs, each under the one before. Never cut.
 * Returns the lines drawn.
 */
function fitText(cv, str, x, y, size, col, opts, w) {
    str = String(str == null ? '' : str);
    const o = opts || {}, mo = { font: o.font, verbatim: o.verbatim };
    if (!o.verbatim) str = tr(str);
    if (!(w > 0) || cv.textWidth(str, size, mo) <= w) { cv.text(str, x, y, size, col, o); return 1; }
    let s2 = size;
    while (s2 > size * 0.85 && cv.textWidth(str, s2, mo) > w) s2 -= 0.5;
    if (cv.textWidth(str, s2, mo) <= w) { cv.text(str, x, y, s2, col, o); return 1; }
    const words = str.split(/\s+/), lines = [];
    let cur = '';
    words.forEach((wd) => {
        const t = cur ? cur + ' ' + wd : wd;
        if (!cur || cv.textWidth(t, s2, mo) <= w) cur = t; else { lines.push(cur); cur = wd; }
    });
    if (cur) lines.push(cur);
    // (the first line a little higher when the caller asks: two lines in the room of one and a half)
    const pitch = Math.round(typeSize(s2) * 1.12), up = o.up && lines.length > 1 ? o.up : 0;
    lines.forEach((ln, i) => cv.text(ln, x, y - up + i * pitch, s2, col, o));
    return lines.length;
}
function cutTo(cv, str, size, w, font) {
    // never cut (owner 2026-12-01 22:12): the whole text, every time; fitText() makes it fit
    return String(str);
}
/** How wide segmented() draws these options. */
function segWidth(cv, options) { return fieldWidth(cv, options); }
/** A choice right aligned at `right` (settings rows): optionField, the car's dark field of underlined options. */
function segmented(cv, right, cy, options, value, onChange, key) {
    const w = fieldWidth(cv, options);
    return optionField(cv, right - w, cy, options, value, onChange, { rawKey: 'p96seg|' + (key || Math.round(right) + '|' + Math.round(cy)) });
}

/** A switch 60 x 30, right aligned at `right`, centred on cy: the knob slides, the track fades to the glowing accent. */
function toggle(cv, right, cy, on, onChange, key) {
    // OS X's switch (owner's photo 2026-12-01 21:56): a small pill. On: filled cyan, a pale knob at the right with a
    // little light round it. Off: only a light outline, and the knob a ring at the left. The knob slides between.
    key = 'p96tog|' + (key || Math.round(right) + '|' + Math.round(cy));
    const p = anim(key, on ? 1 : 0, MS.base), W2 = 58, H2 = 30, x = right - W2, y = cy - H2 / 2;
    const line = look.theme === 'light' ? C.soft : C.text;
    if (p > 0.05) glowRoundRect(cv, x, y, W2, H2, H2 / 2, C.accent, 8, 0.55 * p);
    if (p > 0.02) cv.roundRect(x, y, W2, H2, H2 / 2, withAlpha(C.accent, p));
    if (p < 0.98) cv.strokeRoundRect(x, y, W2, H2, H2 / 2, 2, withAlpha(line, 0.85 * (1 - p)));
    const kx = x + H2 / 2 + (W2 - H2) * p;
    if (p > 0.5) cv.circle(kx, cy, 10.5, mix(C.accent, '#ffffff', 0.7));
    else cv.arc(kx, cy, 7, 10, 0, 360, withAlpha(line, 0.9));
    if (cv.target && onChange) controlTarget(cv, x - 14, cy - 30, W2 + 20, 60, () => onChange(!on), key, 16, {x, y, w: W2, h: H2, r: H2 / 2});
    return { x: x, y: y, w: W2, h: H2 };
}

/**
 * A stepper: a glass pill with round-ended minus and plus and the value between them (it glides).
 * opts: { decimals, unit, text, onMinus, onPlus, key }. Right aligned at `right`, centred on cy.
 */
function stepper(cv, right, cy, value, opts) {
    opts = opts || {};
    const key = 'p96step|' + (opts.key || Math.round(right) + '|' + Math.round(cy));
    const v = G.isNum(value) ? glide(key, value, opts, 18) : value;
    const s = opts.text != null ? opts.text : (G.isNum(v) ? G.fmt(v, opts.decimals) : '--') + (opts.unit ? ' ' + opts.unit : '');
    const w = opts.w || 160, x0 = right - w;
    // OS X (b-14, b-35; UI rework 2026-12-11): a boxed - and a boxed +, the same control face, the value white between
    cv.blit(layer('p96stepbg4|' + look.theme + '|' + w, w, 44, (c) => {
        [0, w - 44].forEach((bx, i) => {
            ctlFace(c, bx, 0, 44, 44);
            c.line(bx + 13, 22, bx + 31, 22, 2, C.text);
            if (i) c.line(bx + 22, 13, bx + 22, 31, 2, C.text);
        });
    }, cv.textScale), x0, cy - 22);
    fitText(cv, s, x0 + w / 2, cy + 7, 18, C.text, { font: 'label', align: 'center', literal: true }, w - 100);
    if (cv.target) {
        if (opts.onMinus) cv.target(x0, cy - 22, 48, 44, opts.onMinus, key + '|-', 8);
        if (opts.onPlus) cv.target(right - 48, cy - 22, 48, 44, opts.onPlus, key + '|+', 8);
    }
    return { x: x0, y: cy - 22, w: w, h: 44 };
}

/* ---------- OS X controls of the UI rework (2026-12-11, design/osx-reference b-05, b-07, b-14, b-22, b-25, b-35) ---------- */

/** OS X's second line and explanation colour: the accent made pale (chrome, it follows the ambient light). */
function pale() { return look.theme === 'light' ? C.accent : OSX ? tint([96, 228, 246]) : mix(C.accent, '#ffffff', 0.4); }
/**
 * A slider row as OS X draws AC-Limit and Helligkeit: name left, value right in the pale accent; under it a boxed -, a thin
 * line with a white knob, a boxed +. o: { icon, name, text, part 0..1, from (0, or 0.5 for an offset), onMinus, onPlus, key }.
 * Takes 66 px from y (the name's baseline) down.
 */
function sliderRow(cv, x, y, w, o) {
    // one row, as the car's own (OS X b-14): the name, the boxed -, the line with its knob, the boxed +, the value;
    // y is the row's top, the row 56 high
    const key = 'p96sld|' + (o.key || o.name), s = 44, by = y + 6, cy = by + s / 2;
    let tx = x;
    if (o.icon) { drawIcon(cv, o.icon, x + 12, cy, 24, C.text); tx = x + 36; }
    const nw = Math.round(Math.min(220, w * 0.3)), vw = 96;
    fitText(cv, String(tr(o.name)), tx, cy + 7, 19, C.text, { font: 'label', literal: true }, nw - (tx - x) - 12);
    cv.text(String(o.text), x + w, cy + 7, 19, pale(), { font: 'label', align: 'right', literal: true });
    const bx0 = x + nw, bx1 = x + w - vw - s, l0 = bx0 + s + 16, lw = bx1 - 16 - l0;
    // the boxes quiet on a pane: a faint fill and a thin rim, the sign in white
    const box = (c) => { if (CARD_STYLE !== 'pane') ctlFace(c, 0, 0, s, s); else { c.roundRect(0, 0, s, s, 10, [255, 255, 255, 14]); c.strokeRoundRect(0.5, 0.5, s - 1, s - 1, 10, 1, [255, 255, 255, 40]); } };
    cv.blit(layer('p96sldbox|' + CARD_STYLE + look.theme, s, s, (c) => { box(c); c.line(14, 22, 30, 22, 1.6, C.text); }, cv.textScale), bx0, by);
    cv.blit(layer('p96sldbox+|' + CARD_STYLE + look.theme, s, s, (c) => { box(c); c.line(14, 22, 30, 22, 1.6, C.text); c.line(22, 14, 22, 30, 1.6, C.text); }, cv.textScale), bx1, by);
    cv.roundRect(l0, cy - 1, lw, 2, 1, withAlpha(C.text, 0.28));
    const p = G.clamp(G.smooth(key, G.clamp(o.part || 0, 0, 1), 18), 0, 1), a = l0 + lw * (o.from || 0), b = l0 + lw * p;
    if (o.from) cv.roundRect(a - 1, cy - 6, 2, 12, 1, withAlpha(C.text, 0.5));
    if (Math.abs(b - a) > 1) cv.roundRect(Math.min(a, b), cy - 1.5, Math.abs(b - a), 3, 1.5, C.text);
    for (let k = 0; k < 3; k++) cv.circle(b, cy, 16 - k * 4, withAlpha(pale(), 0.08 + k * 0.05));
    cv.circle(b, cy, 8, '#ffffff');
    if (cv.target) {
        if (o.onMinus) cv.target(bx0 - 4, by - 4, s + 8, s + 8, o.onMinus, key + '|-', 8);
        if (o.onPlus) cv.target(bx1 - 4, by - 4, s + 8, s + 8, o.onPlus, key + '|+', 8);
    }
    return 56;
}
/** OS X's explanation (b-14, b-21): the pale accent, under a title, on as many lines as it takes. Returns the lines. */
function explain(cv, x, y, w, text) {
    const ls = wrap(cv, String(tr(text)), 17, w, 'label');
    ls.forEach((ln, i) => cv.text(ln, x, y + i * 22, 17, pale(), { font: 'label', literal: true }));
    return ls.length;
}
/** A text action (b-07 "+ add", b-25 reset): a glyph ('+', 'reset', 'go') and the words in the pale accent, no box. */
function textAction(cv, x, y, glyph, text, onPress, key) {
    const col = pale();
    if (glyph === '+') { cv.line(x, y - 6, x + 16, y - 6, 2, col); cv.line(x + 8, y - 14, x + 8, y + 2, 2, col); }
    else if (glyph === 'reset') { cv.arc(x + 9, y - 6, 7, 9, -200, 60, col, { round: true }); cv.stroke([[x - 1, y - 13], [x + 1, y - 5], [x + 8, y - 8]], 2, col); }
    const w = 28 + Math.ceil(cv.textWidth(String(tr(text)), 19, { font: 'label' }));
    cv.text(String(tr(text)), x + 28, y, 19, col, { font: 'label' });
    if (onPress && cv.target) cv.target(x - 10, y - 30, w + 20, 44, onPress, 'p96act|' + (key || text), 6);
    return w;
}
/** A pick in a list (b-07, b-12): a ring, filled pale with a tick when chosen; the name white. */
function pick(cv, x, cy, on, name, onPress, key) {
    if (on) { cv.circle(x + 13, cy, 13, pale()); cv.stroke([[x + 7, cy], [x + 11.5, cy + 4.5], [x + 19, cy - 4.5]], 2.4, look.theme === 'light' ? '#ffffff' : '#06203c'); }
    else cv.arc(x + 13, cy, 11.5, 13, 0, 360, withAlpha(C.text, 0.6));
    cv.text(String(tr(name)), x + 40, cy + 7, 19, C.text, { font: 'label' });
    if (onPress && cv.target) cv.target(x - 6, cy - 24, 220, 48, onPress, 'p96pick|' + (key || name), 6);
}

/* ---------- page heads for How to use and Settings ---------- */

/** A glass back button in place of the tabs: a round-ended chevron and the page name. Tapping it goes back. */
function backPill(cv, label, onBack) {
    if (menuOn(cv)) return;                // the header menu goes back to the pages
    const x0 = headLeft(cv), bh = 56, y0 = HEAD_CY - bh / 2, w = 80 + Math.ceil(cv.textWidth(label, 20, { font: 'label' }));
    cv.blit(layer('p96back2|' + label, w, bh, (c) => {
        ctlFace(c, 0, 0, w, bh);
        chevron(c, 32, bh / 2, 18, -1, C.accent);
        c.text(label, 50, bh / 2 + 7, 20, C.text, { font: 'label' });
    }, cv.textScale), x0, y0);
    if (onBack && cv.target) cv.target(x0, y0, w, bh, onBack, 'p96back', RR.ctl);
}

/** The credit every copy keeps (NOTICE, term 1). */
const CREDIT = 'Based on Paget96 Garage by Danijel Markov (Paget96) - github.com/Paget96/Paget96-Garage';
/** Where to find the maker (owner, 2026-11-26 19:06): shown at the bottom of every Settings page and in the README.
 * The car cannot open a link, so only the user name on each network is shown (owner, 19:12); the README has the links. */
const LINKS = [
    ['Instagram', '@thedakiness'],
    ['TikTok', '@paget96'],
    ['X', '@Paget96'],
    ['Telegram', '@paget96_projects_channel'],
    ['Web', 'paget96projects.com'],
    ['GitHub', 'Paget96'],
];

/**
 * The How to use page (owner, 2026-11-26): a back pill "How to use" in place of the tabs, the ? button lit,
 * the topics on the left (the selected one slides), the topic's illustration in the middle (topic.draw(cv, x, y,
 * w, h, t) is called every frame with t in seconds, so it can animate), its text on the right, and the credit
 * line at the bottom of the text card. topics = [{ title, text, note, draw, wide }]; wide: the picture is a strip, over
 * the words it gets the card's width; text: paragraphs split by a blank
 * line. opts: { title (the app name), onSelect(i), onBack, onSettings, credit }.
 */
/**
 * cv with its words kept in the box x, y, w, h: a line wider than the room its alignment leaves is made a little
 * smaller, then wrapped, and lifted when its lines would run past the bottom. Everything else draws as on cv.
 */
function boxed(cv, bx, by, bw, bh) {
    const text = (str, x, y, size, col, o) => {
        o = o || {};
        const al = o.align || 'left', room = al === 'center' ? 2 * Math.min(x - bx, bx + bw - x) : al === 'right' ? x - bx : bx + bw - x;
        const s = String(str == null ? '' : str), mo = o.font ? { font: o.font } : undefined;
        if (!(room > 20) || cv.textWidth(s, size, o) <= room) return cv.text(s, x, y, size, col, o);
        let s2 = size;
        while (s2 > size * 0.85 && cv.textWidth(s, s2, mo) > room) s2 -= 0.5;
        if (cv.textWidth(s, s2, mo) <= room) return cv.text(s, x, y, s2, col, o);
        const lines = wrap(cv, s, s2, room, o.font), lh = Math.round(s2 * 1.2);
        const over = y + (lines.length - 1) * lh - (by + bh - 6);
        const y0 = over > 0 ? y - over : y;
        lines.forEach((ln, i) => cv.text(ln, x, y0 + i * lh, s2, col, o));
        return room;
    };
    return new Proxy(cv, { get: (t, key) => (key === 'text' ? text : t[key]) });
}
function howToUse(cv, topics, sel, t, opts) {
    opts = opts || {};
    module.exports.background(cv);   // through the export, so a preview's wrapper (tools/carframe.js) sees it
    if (opts.onBack) setUp(opts.onBack, 'How to use');
    // the topics are the side menu, numbered (owner 2026-12-03 19:57: the same menu everywhere)
    const inRail = !!(opts.onBack && look.rail && menuOn(cv));
    if (inRail) setSubRail(topics.map((tp, i) => ({ n: tr(tp.title), num: i + 1 })), sel, (i) => { if (opts.onSelect) opts.onSelect(i); });
    backPill(cv, 'How to use', opts.onBack);
    if (opts.title) title(cv, opts.title);
    header(cv, { status: '', lit: 'help', onHelp: opts.onBack, onSettings: opts.onSettings });
    const top = CONTENT_TOP, hh = module.exports.hh();
    // OS X (owner 2026-12-02 00:07): the topics in a list on the left, the chosen one on a single card on the right,
    // its picture across the top and its words under it at the card's full width, so nothing runs into anything
    const avail = (cv.w || W) - 2 * MARGIN, lw = inRail ? 0 : Math.round(avail * 0.27), cx0 = inRail ? MARGIN : MARGIN + lw + 18, cw = MARGIN + avail - cx0;
    // no line between the list and the card (owner 2026-12-03 19:18)
    const rowH = 60, fit = Math.max(1, Math.floor((hh - 74) / rowH)), first = G.clamp(sel - fit + 1, 0, Math.max(0, topics.length - fit));
    // the chosen topic as in the side menu: its mark fades in where it is and the old one fades out (no glide)
    for (let i = first; !inRail && i < Math.min(topics.length, first + fit); i++) {
        const yy = top + 8 + (i - first) * rowH, f = G.smooth('p96topic|' + i, i === sel ? 1 : 0, 9);
        listBand(cv, MARGIN + 12, yy + 2, lw - 24, 44, f);
        const col = f >= 0.999 ? selInk() : f <= 0.001 ? C.text : mix(C.text, selInk(), f);
        fitText(cv, (i + 1) + '  ' + tr(topics[i].title), MARGIN + 34, yy + 30, 18, col, { font: 'label', literal: true }, lw - 56);
        if (opts.onSelect && cv.target) cv.target(MARGIN + 12, yy, lw - 24, 48, () => opts.onSelect(i), 'p96topic|' + i, RR.ctl);
    }
    // who made it, under the list, once
    if (!inRail) {
        const parts = ['Based on Paget96 Garage by', 'Danijel Markov (Paget96) -', 'github.com/Paget96/Paget96-Garage'];
        parts.forEach((s,i) => cv.text(s, MARGIN+26, top+hh-43+i*17, 12, C.dim, {literal:true,verbatim:true}));
    }
    // the card: the picture on its left in the shape the pictures are drawn for, the words on its right; words too
    // long for that column go under a shorter picture instead, at the card's full width (nothing runs into anything)
    const tp = topics[sel] || {};
    cv.blit(layer('p96helpcard|' + cw + '|' + hh, cw, hh, (c) => glass(c, 0, 0, cw, hh), cv.textScale), cx0, top);
    const side = tp.draw ? Math.round(cw * 0.5) : 0, stw = cw - side - 48;
    const heightOf = (w) => 60 + wrap(cv, tr(tp.text || ''), 17, w).length * 26 + (tp.note ? 14 + wrap(cv, tr(tp.note), 16, w, 'bold').length * 22 : 0) + 16;
    const beside = !tp.draw || heightOf(stw) <= hh;
    let tx, ty, tw, picH = 0;
    if (beside) {
        if (tp.draw) {
            tp.draw(boxed(cv, cx0 + 16, top + 16, side - 24, hh - 32), cx0 + 16, top + 16, side - 24, hh - 32, t || 0);
            cv.fillRect(cx0 + side, top + 20, 1, hh - 40, C.hair);
        }
        tx = cx0 + side + 24; ty = top; tw = stw;
    } else {
        tw = cw - 48;
        picH = Math.max(130, Math.min(Math.round(hh * 0.5), hh - heightOf(tw) - 16));
        const aw = tp.wide ? cw - 32 : Math.min(cw - 32, Math.round((picH - 12) * 1.5)), ax = cx0 + Math.round((cw - aw) / 2);
        tp.draw(boxed(cv, ax, top + 12, aw, picH - 12), ax, top + 12, aw, picH - 12, t || 0);
        cv.fillRect(cx0 + 24, top + picH + 4, cw - 48, 1, C.hair);
        tx = cx0 + 24; ty = top + picH + 16;
    }
    const lines = wrap(cv, tr(tp.text || ''), 17, tw), notes = tp.note ? wrap(cv, tr(tp.note), 16, tw, 'bold') : [];
    fitText(cv, tr(tp.title || ''), tx, ty + 30, 20, look.theme === 'light' ? C.accent : C.sub, { font: 'label', literal: true }, tw);
    lines.forEach((ln, i) => cv.text(ln, tx, ty + 64 + i * 26, 17, C.soft, { literal: true }));
    // the note at the card's foot when there is room, else right under the words
    const foot = top + hh - 24 - (notes.length - 1) * 22;
    notes.forEach((ln, i) => cv.text(ln, tx, Math.max(foot, ty + 64 + lines.length * 26 + 14) + i * 22, 16, C.amber, { font: 'bold', literal: true }));
}


/**
 * Usage statistics (I52, T62): a switch, Off by default, with a note that says exactly what would be counted and where
 * it would go. Paget96 Garage has no place to receive counts yet, so nothing is counted or sent, On or Off: the switch
 * only keeps the choice. Whatever sends counts one day reads usageStatsOn() first and sends nothing while it says no.
 */
const USAGE_ROW = { key: 'usageStats', label: 'Share usage statistics', type: 'bool', default: false,
    hint: 'Off by default. Nothing is sent yet' };
const USAGE_NOTE = 'If you turn this on, Paget96 Garage may one day count, at most once a day: which Garage apps are ' +
    'installed, their versions, and whether the head unit is iDrive 7 or iDrive 8. Never your car\'s VIN, location, ' +
    'driving data, faults or anything that names you. Nothing is sent today: there is no place to send counts yet, ' +
    'so this only keeps your choice. When there is one, its address will be written here first.';
/** True only when the user turned usage statistics on; a missing or odd saved value is Off. */
function usageStatsOn(values) { return !!values && values.usageStats === true; }

/**
 * The Display block every app's Settings page starts with (owner, 2026-11-26 17:39), in the shape upstream
 * apps declare settings in app.json ("settings": [...]), so an app can copy them there. `hint` is the line under
 * the name on our Settings page.
 */
const DISPLAY_SETTINGS = [
    { key: 'renderer', label: 'Renderer', type: 'choice', default: 'auto', aliases: { garage: 'auto' }, options: [['auto', 'Garage GPU'], ['store', 'Store GPU'], ['software', 'Software']],
        hint: 'Garage GPU: ours, with the whole screen. Store GPU: the Store\'s renderer. Software if the screen flickers' },
    { key: 'fps', label: 'Frame rate', type: 'choice', default: 'auto', options: [['auto', 'Auto'], [15, '15'], [30, '30'], [60, '60 fps']],
        hint: 'Auto: 60 while you touch or the page moves, 30 otherwise; 60 keeps everything smooth' },
    { key: 'theme', label: 'Theme', type: 'choice', default: 'auto', options: [['auto', 'Sunrise / sunset'], ['dark', 'Dark'], ['light', 'Light']],
        hint: 'Sunrise / sunset follows the car\'s own day and night' },
    { key: 'followAmbient', label: 'Follow ambient lighting', type: 'bool', default: true,
        hint: 'The whole app in the colour of the front ambient light; a car without one uses the colour below' },
    { key: 'appColour', label: 'Colour', type: 'choice', default: 'blue', swatch: true, options: [['blue', 'Blue'], ['white', 'White'], ['ice', 'Ice'], ['teal', 'Teal'], ['green', 'Green'], ['yellow', 'Yellow'], ['orange', 'Orange'], ['red', 'Red'], ['pink', 'Pink'], ['purple', 'Purple']],
        hint: 'Cabin light not matched? Tap its colour: kept for this drive mode and all apps' },
    // the 3D car in the car's own paint, by its paint code (owner 2026-12-01 23:51); on the apps that show the car
    PAINT.ROW,
    // per app, sent to p96-renderd in its HELLO (lib/render.js, which holds the default: On, owner 2026-12-02 03:25)
    { key: 'partialDraw', label: 'Draw only what changed (beta)', type: 'choice', default: R ? R.PARTIAL_DRAW_DEFAULT : 'off', options: [['off', 'Off'], ['on', 'On']],
        hint: 'A test: only the changed part of the screen is drawn again; a car that cannot do it draws whole frames by itself. Off if anything looks wrong' },
    { key: 'perfOverlay', label: 'Performance overlay', type: 'bool', default: false,
        hint: 'Frame rate and draw time at the bottom left' },
    // two values only, Off the default (owner, 2026-11-26 20:20, D26); an old saved 'auto' reads as Off (aliases)
    { key: 'demo', label: 'Demo data', type: 'choice', default: 'off', options: [['off', 'Off'], ['on', 'On']], aliases: { auto: 'off' },
        hint: 'Sample values, marked DEMO; Off shows the car' },
    T.ROW,
    USAGE_ROW,
];
/**
 * What every Garage app shares (owner, 2026-12-08 18:54): set in one app, taken by all of them, through the notes Units
 * has used since T52 (lib/units.js shared()). They sit in one Settings section with Units and SHARED_NOTE under them.
 */
const SHARED_KEYS = ['theme', 'followAmbient', 'appColour'];
const SHARED_SECTION = 'All apps';
const SHARED_NOTE = 'These settings are the same in every Paget96 Garage app: change one here and all the others take it within half a minute.';
/** The app's own colours as degrees round the colour wheel; null: the theme's blue as it is. */
const APP_HUES = { blue: null, white: WHITE_DEG, ice: 188, teal: 165, green: 125, yellow: 52, orange: 25, red: 0, pink: 325, purple: 272 };
const wheelRgb = (deg) => (deg === WHITE_DEG ? [255, 250, 240] : [5, 3, 1].map((n) => { const k = (n + deg / 60) % 6; return Math.round(255 * (1 - 0.82 * Math.max(0, Math.min(k, 4 - k, 1)))); }));
const DISPLAY_DEFAULTS = {};
DISPLAY_SETTINGS.forEach((s) => { DISPLAY_DEFAULTS[s.key] = s.default; });

/** The value one step up (dir 1) or down (-1) for a number row: through row.steps, else by row.step in min..max. */
function stepValue(row, v, dir) {
    v = G.isNum(v) ? v : G.isNum(row.default) ? row.default : 0;      // an old word ('auto') steps from the default
    if (row.steps && row.steps.length) {
        let i = 0;
        row.steps.forEach((s, k) => { if (Math.abs(s - v) < Math.abs(row.steps[i] - v)) i = k; });
        return row.steps[G.clamp(i + dir, 0, row.steps.length - 1)];
    }
    const st = row.step || 1, d = Math.max(0, -Math.floor(Math.log10(st) + 1e-9));
    const n = Math.round((v + dir * st) * Math.pow(10, d)) / Math.pow(10, d);
    return G.clamp(n, row.min == null ? -Infinity : row.min, row.max == null ? Infinity : row.max);
}
/** A choice with too many options for a segmented row (Time zone): a stepper showing the option's name, - and + walk the list. */
/**
 * A long choice (owner 2026-12-02 00:10: a dialog with a list that scrolls, not arrows to step): the value in a box
 * with a > ; a tap opens the list (pickDialog, drawn by overlay()). The car's colour shows its preview beside it.
 */
function detectedPaint(full) {
    const code = look.carPaintCode;
    if (!code) return tr(full && look.carPaintTried ? 'Auto detect: not read from this car' : 'Auto detect');
    const name = PAINT.nameOf(code);
    return tr('Auto') + ' · ' + (name ? tr(code + ' ' + name) : code);
}
function listPicker(cv, right, cy, r, v, set) {
    const o = r.options || [], cur = o.filter((x) => String(x[0]) === String(v))[0], w = PICKER_W, h = 44, x = right - w, y = cy - h / 2;
    let label = cur ? cur[1] : '--';
    if (r.key === 'carColour' && String(v) === 'auto') label = detectedPaint(false);
    ctlFace(cv, x, y, w, h);
    if (r.key === 'carColour') {
        const rgb = String(v) === 'theme' || (String(v) === 'auto' && !look.carPaint) ? null : String(v) === 'auto' ? look.carPaint : PAINT.rgbOf(v);
        cv.circle(x + 24, cy, 10, rgb || C.accent);
        cv.arc(x + 24, cy, 10, 11.5, 0, 360, ink(80));
    }
    fitText(cv, label, x + (r.key === 'carColour' ? 46 : 16), cy + 7, 17, C.text, { font: 'label', literal: true }, w - 74);
    cv.stroke([[right - 20, cy - 7], [right - 13, cy], [right - 20, cy + 7]], 1.8, C.soft);
    if (cv.target) cv.target(x, y, w, h, () => { look.pick = { r: r, v: v, set: set, off: null }; }, 'set|' + r.key, RR.ctl);
}
/** The list of a long choice over the page: every option in a list that scrolls by finger (or its arrows), the chosen
 *  one ticked; the car's colour with the car beside it, at a slant from the front, in the colour picked. */
function pickDialog(cv, t) {
    const pk = look.pick, r = pk.r, o = r.options || [], paint = r.key === 'carColour';
    const rowH = 50;
    dialog(cv, {
        label: tr(r.label), title: '', w: paint ? 1080 : 760, h: 520,
        body: (c, x, y, w, h) => {
            const lw = paint ? Math.round(w * 0.46) : w, ly = y - 14, lh = h + 14, fitN = Math.max(1, Math.floor(lh / rowH)), hi = Math.max(0, o.length - fitN);
            const sel = o.findIndex((q) => String(q[0]) === String(pk.v));
            if (pk.off == null) pk.off = G.clamp(sel - Math.floor(fitN / 2), 0, hi);
            pk.off = G.clamp(Math.round(pk.off), 0, hi);
            const first = pk.off;
            o.slice(first, first + fitN).forEach((q, k) => {
                const i = first + k, yy = ly + k * rowH, on = i === sel;
                selGlow(c, x - 8, yy + 3, lw - 46, rowH - 6, G.smooth('p96pick|on|' + i, on ? 1 : 0, 9));
                let tx = x + 8;
                if (paint) {
                    const rgb = q[0] === 'theme' ? null : q[0] === 'auto' ? look.carPaint : PAINT.rgbOf(q[0]);
                    c.circle(x + 18, yy + rowH / 2, 11, rgb || C.accent);
                    c.arc(x + 18, yy + rowH / 2, 11, 12.5, 0, 360, ink(80));
                    tx = x + 42;
                }
                const lab = q[0] === 'auto' && paint ? detectedPaint(true) : q[1];
                fitText(c, lab, tx, yy + rowH / 2 + 7, 18, on ? selInk() : C.text, { font: 'label', literal: true }, lw - (tx - x) - 80);
                if (on) c.stroke([[x + lw - 84, yy + rowH / 2], [x + lw - 77, yy + rowH / 2 + 7], [x + lw - 64, yy + rowH / 2 - 7]], 2, selInk());
                if (k < fitN - 1 && look.theme !== 'light') c.fillRect(tx, yy + rowH - 1, lw - (tx - x) - 56, 1, C.hair);
                if (c.target) c.target(x - 8, yy + 3, lw - 46, rowH - 6, () => { pk.v = q[0]; pk.set(q[0]); }, 'p96pick|' + i, 4);
            });
            // the list's own arrows (the knob, and anyone who does not swipe); a finger swipes it (pickTouch)
            squareButton(c, x + lw - 44, ly + 4, 40, 'up', first > 0 ? () => { pk.off = first - fitN + 1; } : null, 'p96pickup');
            squareButton(c, x + lw - 44, ly + lh - 48, 40, 'down', first < hi ? () => { pk.off = first + fitN - 1; } : null, 'p96pickdn');
            if (hi > 0) {
                const th = Math.max(30, (lh - 100) * fitN / o.length), tt = ly + 50 + (lh - 100 - th) * (first / hi);

                c.roundRect(x + lw - 26, tt, 4, th, 2, look.theme === 'light' ? withAlpha(C.text, 0.55) : C.accent);
            }
            look.pickBar = { x: x - 8, y: ly, w: lw - 50, h: lh, rowH: rowH, hi: hi, at: Date.now() };
            if (paint) {
                // the car in the colour picked, at a slant from the front; a preview, so it does not turn
                const px = x + lw + 24, pw = w - lw - 24, v = String(pk.v), rgb = v === 'theme' ? null : v === 'auto' ? look.carPaint : PAINT.rgbOf(v);
                try {
                    const C3 = (function () { try { return require('./garage_car3d'); } catch (e) { return require('./car3d'); } })();
                    C3.drawCar(c, { x: px, y: ly, w: pw, h: lh - 60 }, { yaw: 125, pitch: 72 }, { fit: true, colour: rgb ? rgb.map((n) => Math.round(n * 0.62)) : null });
                } catch (e) { /* no car in this app */ }
                const say = v === 'theme' ? 'In the theme\'s colour' : v === 'auto' ? (look.carPaintCode ? 'Read from the car: ' + look.carPaintCode + (PAINT.nameOf(look.carPaintCode) ? ' ' + PAINT.nameOf(look.carPaintCode) : '') : 'Until the car reports its code: the theme\'s colour') : (o.filter((q) => q[0] === v)[0] || [0, v])[1];
                fitText(c, say, px + pw / 2, ly + lh - 20, 17, C.soft, { font: 'label', align: 'center', literal: true }, pw);
            }
        },
        buttons: [{ label: 'Done', kind: 'primary', run: () => { look.pick = null; look.pickBar = null; } }],
    }, t);
}
/*
 * A list a finger scrolls up and down, as the side menu (owner 2026-12-09 05:03: no buttons to page a list). Each frame:
 *   const sc = UI.scroller(cv, key, x, y, w, h, total)   -> { off, shows(yy, hh) }   draw a row at yy - sc.off when sc.shows
 * A row half out of the room is drawn only where the canvas clips (the GPU), else it waits until it is whole. The thumb at
 * the right edge says where in the list it is. A tap that did not move presses what is under it.
 */
const scrolls = {};
function scroller(cv, key, x, y, w, h, total) {
    const st = scrolls[key] || (scrolls[key] = { goal: 0, drag: null, area: null });
    const hi = Math.max(0, Math.round(total - h));
    st.goal = G.clamp(st.goal, 0, hi);
    st.area = { x: x, y: y, w: w, h: h, hi: hi, gen: shownGen + 1 };
    const off = hi ? G.smooth('p96scroll|' + key, st.goal, st.drag ? 40 : 12) : 0;
    const clip = !!(look.gpu && cv.clip);
    if (hi) {
        const bh = Math.max(36, Math.round(h * h / total)), by = y + Math.round((h - bh) * (off / hi));
        cv.roundRect(x + w - 5, by, 4, bh, 2, withAlpha(C.text, look.theme === 'light' ? 0.55 : 0.6));
    }
    return {
        off: off, clip: clip,
        shows: (yy, hh) => (clip ? yy + hh > y && yy < y + h : yy >= y - 1 && yy + hh <= y + h + 1),
        begin: () => { if (clip) cv.clip(x - 4, y, w + 8, h); },
        end: () => { if (clip) cv.noclip(); },
    };
}
function scrollTouch(phase, x, y, targets) {
    const u = unzoom(x, y);
    if (phase === 1) {
        for (const k of Object.keys(scrolls)) {
            const st = scrolls[k], a = st.area;
            if (!a || !a.hi || a.gen !== shownGen || u.x < a.x || u.x > a.x + a.w || u.y < a.y || u.y > a.y + a.h) continue;
            st.drag = { y: u.y, start: st.goal, moved: false }; scrollNow = st;
            return true;
        }
        return false;
    }
    const st = scrollNow, d = st && st.drag;
    if (!d) return false;
    if (Math.abs(u.y - d.y) > 12) d.moved = true;
    if (d.moved) { st.goal = G.clamp(d.start - (u.y - d.y), 0, st.area.hi); frameWake(); }
    if (phase === 3) {
        st.drag = null; scrollNow = null; frameWake();
        if (!d.moved) {
            const q = (targets || []).filter((t) => x >= t.x && x < t.x + t.w && y >= t.y && y < t.y + t.h)[0];
            if (q && q.run) q.run();
        }
    }
    return true;
}
let scrollNow = null, shownGen = 0;     // shownGen: the frames sent to the screen (a list counts only on the one shown)
/** A finger on the open list: a swipe scrolls it by rows, a tap presses what is under it. Raw x, y. */
let pickDrag = null;
function pickTouch(phase, x, y, targets) {
    const u = unzoom(x, y), b = look.pickBar, pk = look.pick;
    if (phase === 1) {
        pickDrag = null;
        if (!pk || !b || u.x < b.x || u.x > b.x + b.w || u.y < b.y || u.y > b.y + b.h) return false;
        pickDrag = { y: u.y, start: pk.off || 0, moved: false };
        return true;
    }
    const d = pickDrag;
    if (!d || !pk) return false;
    if (Math.abs(u.y - d.y) > 12) d.moved = true;
    if (d.moved) pk.off = G.clamp(d.start - (u.y - d.y) / b.rowH, 0, b.hi);
    if (phase === 3) {
        pickDrag = null;
        if (!d.moved) {
            const q = (targets || []).filter((t) => x >= t.x && x < t.x + t.w && y >= t.y && y < t.y + t.h)[0];
            if (q && q.run) q.run();
        }
    }
    return true;
}
function listStepper(cv, right, cy, r, v, set) {
    const o = r.options || [];
    let i = 0;
    o.forEach((x, k) => { if (String(x[0]) === String(v)) i = k; });
    const at = (k) => o[(k + o.length) % o.length][0];
    stepper(cv, right, cy, null, { text: o.length ? o[i][1] : '--', key: 'set|' + r.key, w: 260,
        onMinus: () => set(at(i - 1)), onPlus: () => set(at(i + 1)) });
}
/** Where a row's name sits in a row of this pitch: the name and its hint centred, clear of the divider at any row count. */
function rowLabelY(pitch) { return Math.round((pitch - 3) / 2 + 1); }
/** The control of one setting row, right aligned at `right`, centred on cy. */
function rowControl(cv, r, right, cy, values, onChange, room) {
    let v = values && values[r.key] !== undefined ? values[r.key] : r.default;
    if (r.key === 'demo') v = demoValue(v);       // an old 'auto' shows as Off, as it reads
    const set2 = (k, nv) => { if (onChange) onChange(k, nv); };
    let set = (nv) => set2(r.key, nv);
    // a row with a measure in the driver's units (T524, F367): shown and stepped in psi or gallons, stored metric
    const mu = r.measure ? unitsLib().rowIn(r, values && values.units) : null;
    if (mu) { r = mu.row; v = mu.show(v); set = (nv) => set2(r.key, mu.store(nv)); }
    if (r.type === 'bool') toggle(cv, right, cy, !!v, set, 'set|' + r.key);
    else if (r.swatch) {
        // the colours as discs, the chosen one in a ring (the car's own colour choice); dim while the light's is followed
        // a car that names only a place in its colour menu: a tap says which colour that is, and following stays on (lib/ambient.js)
        const A = look.ambient, on0 = !(values && values.followAmbient === false), teach = !!A && on0 && A.place(), taught = teach && A.known();
        const o = r.options || [], follows = look.ambientLive && on0 && !teach;
        o.forEach((q, i) => {
            const cx = right - (o.length - i - 0.5) * SWATCH, deg = APP_HUES[q[0]], rgb = wheelRgb(deg == null ? BASE_HUE : deg), on = taught ? (deg == null ? look.tintDeg == null : look.tintDeg === (deg === WHITE_DEG ? deg : Math.round(deg / 5) * 5 % 360)) : q[0] === v && !follows;
            cv.circle(cx, cy, 13, rgb.concat([follows ? 130 : 255]));
            if (on) cv.arc(cx, cy, 16.5, 19, 0, 360, C.text);
            if (cv.target) controlTarget(cv, cx - SWATCH / 2, cy - 23, SWATCH, 46, () => { if (teach) { A.teach(deg == null ? [0, 0, 0] : rgb); return; } if (follows) set2('followAmbient', false); set(q[0]); }, 'set|' + r.key + '|' + q[0], 23, disc(cx, cy, 13));
        });
    }
    // zero: the word a number setting shows at 0 (Auto for a scale that follows the engine)
    // (a row in other units its own key: a units change shows the new number at once, never a glide from the old one)
    else if (r.type === 'number') stepper(cv, right, cy, v, { decimals: r.decimals, unit: r.unit, key: 'set|' + r.key + (mu ? '|' + r.unit : ''), text: r.zero && (v === 0 || v === 'auto') ? r.zero : undefined,
        onMinus: () => set(stepValue(r, v, -1)), onPlus: () => set(stepValue(r, v, 1)) });
    // a choice too wide to sit beside its name (seven fuel rail scales) steps through its options instead
    else if (r.list || r.dialog || segWidth(cv, r.options || []) > room) listPicker(cv, right, cy, r, v, set);
    else segmented(cv, right, cy, r.options || [], v, set, 'set|' + r.key);
}
/** One card of setting rows (kept for apps that draw their own): flat rows parted by thin lines, the controls right. */
function settingsCard(cv, x, y, w, h, label, rows, values, onChange) {
    if (label) cv.text(String(tr(label)), x, y + 22, 17, C.dim, { font: 'label', literal: true });
    settingRows(cv, x, y + (label ? 34 : 0), w, h - (label ? 34 : 0), rows, values, onChange);
}
/** Setting rows flat on the page in x..x+w from y, as many as fit in h; returns how many were drawn. */
const SET_ROW = 74;            // a settings row: read and hit from the seat (owner 2026-12-09 03:16)
const rowPitch = (h, n) => Math.max(SET_ROW, Math.min(92, Math.floor(h / Math.max(1, n))));
function settingRows(cv, x, y, w, h, rows, values, onChange) {
    const pitch = rowPitch(h, rows.length);
    const n = Math.min(rows.length, Math.max(1, Math.floor(h / pitch)));
    rows.slice(0, n).forEach((r, i) => {
        const yy = y + i * pitch, cy = yy + pitch / 2;
        // the hint under the name counts too: a wide choice beside a short name sat over the hint (Health, Fuel rail scale; UI pass 2026-12-10)
        const nameW = Math.max(cv.textWidth(tr(r.label), 24, { font: 'label' }), r.hint ? cv.textWidth(tr(r.hint), 17, { font: 'label' }) : 0);
        const ctlRoom = w - Math.min(nameW, w * 0.45) - 24;
        // Match rowControl's actual choice of segmented field or list picker.
        const labelW = Math.max(80, w - ctlWidth(cv, r, ctlRoom) - 24);
        let size = 17, lines = r.hint ? wrap(cv, tr(r.hint), size, labelW, 'label') : [];
        while (lines.length > 1 && size > 14) lines = wrap(cv, tr(r.hint), --size, labelW, 'label');
        const two = lines.length > 1;
        fitText(cv, String(tr(r.label)), x, r.hint ? cy - (two ? 13 : 5) : cy + 8, 24, C.text, { font: 'label', literal: true }, labelW);
        if (lines.length > 2) lines = [lines[0], lines.slice(1).join(' ')];
        lines.forEach((line, k) => fitText(cv, line, x, cy + (two ? 9 : 21) + k * 21, size, pale(), { font: 'label', literal: true, verbatim: true }, labelW));
        if (i < n - 1) hline(cv, x, yy + pitch - 1, w);
        rowControl(cv, r, x + w, cy, values, onChange, ctlRoom);
    });
    return n;
}
/*
 * The Settings page in the car's way (D30, its "My vehicle"): a list of sections on the left, the chosen section's
 * rows on the right, flat on the page. Sections: the app's own, All apps (theme, colour and Units, one choice for every
 * Garage app, with a note that says so), Display (the car's colour, renderer, frame rate, overlay), Demo (the demo
 * and the demo car), Time, then the app's own rows (one section, or one per row.group), and About (the maker, Send
 * a report, the app's log). A section with more rows than fit pages them with an up and a down button.
 */
const setSel = { app: null, sec: 0, first: {}, want: null };
/** Opens a Settings section by its name on the next frame (an app's own link, a test). */
function settingsShow(name) { setSel.want = name; }
function settingsSections(appRows, disp, opts) {
    const pick = (keys) => disp.filter((r) => keys.indexOf(r.key) >= 0);
    const demoCar = (appRows || []).filter((r) => r.key === 'demoCar'), units = (appRows || []).filter((r) => r.key === 'units');
    const own = (appRows || []).filter((r) => r.key !== 'demoCar' && r.key !== 'units');
    const secs = [];
    const groups = [];
    own.forEach((r) => { const g = r.group || opts.appLabel || opts.title || 'This app'; if (groups.indexOf(g) < 0) groups.push(g); });
    // each group its own icon (no icon twice in a menu, owner 2026-12-01 23:26): the app's for the first, then others
    const more = ['home', 'tune', 'parts', 'eye'];
    groups.forEach((g, k) => secs.push({ n: g, icon: k ? more[(k - 1) % more.length] : opts.appIcon || 'car', rows: own.filter((r) => (r.group || opts.appLabel || opts.title || 'This app') === g) }));
    secs.push({ n: SHARED_SECTION, icon: 'scene', rows: pick(SHARED_KEYS).concat(units), note: SHARED_NOTE });
    secs.push({ n: 'Display', icon: 'light', rows: pick(['carColour', 'renderer', 'fps', 'perfOverlay', 'partialDraw']).filter((r) => r.key !== 'carColour' || opts.car) });
    secs.push({ n: 'Demo', icon: 'chart', rows: pick(['demo']).concat(demoCar) });
    const other = disp.filter((r) => SHARED_KEYS.concat(['carColour', 'renderer', 'fps', 'perfOverlay', 'partialDraw', 'demo']).indexOf(r.key) < 0 && r.key !== USAGE_ROW.key);
    if (other.length) secs.push({ n: 'Time', icon: 'clock', rows: other });
    secs.push({ n: 'Statistics', icon: 'share', rows: disp.filter((r) => r.key === USAGE_ROW.key), note: USAGE_NOTE });
    secs.push({ n: 'About', icon: 'info', rows: [], about: true });
    return secs.filter((x) => x.about || x.rows.length);
}
function settingsPage(cv, appRows, values, onChange, opts) {
    opts = opts || {};
    module.exports.background(cv);   // through the export, so a preview's wrapper (tools/carframe.js) sees it
    if (opts.onBack) setUp(opts.onBack, 'Settings');
    const disp = DISPLAY_SETTINGS;
    const secs = opts.sections || settingsSections(appRows, disp, opts);
    if (setSel.app !== opts.title) { setSel.app = opts.title; setSel.sec = 0; setSel.first = {}; }
    if (setSel.want != null) { const k = secs.findIndex((x) => x.n === setSel.want); if (k >= 0) setSel.sec = k; setSel.want = null; }
    const sel = G.clamp(setSel.sec, 0, secs.length - 1), sec = secs[sel];
    // the sections are the side menu, the same menu as the app's own (owner 2026-12-03 19:57); without a side menu
    // (the header layout) they stay a list on the page
    const inRail = !!(opts.onBack && look.rail && menuOn(cv));
    if (inRail) setSubRail(secs.map((s) => ({ n: s.n, icon: s.icon })), sel, (i) => { setSel.sec = i; });
    backPill(cv, 'Settings', opts.onBack);
    if (opts.title) title(cv, opts.title);
    header(cv, { status: '', lit: 'settings', onHelp: opts.onHelp, onSettings: opts.onBack });
    const top = CONTENT_TOP, H2 = hh() - 8, lw = inRail ? 0 : Math.max(170, pw(330)), px = inRail ? MARGIN : MARGIN + lw + 34, pwid = (cv.w || W) - MARGIN - px;
    if (!inRail) sectionList(cv, MARGIN, top, lw, H2, secs, sel, (i) => { setSel.sec = i; }, 'settings');
    // the section as a part of the page's key, not the key itself: menu() sets the key every frame too, and the two
    // took turns, so the fade started again every frame and the background lay over the section for good (Settings
    // blue on the car, the section showing through faintly: owner's photo 2026-12-04 03:29)
    look.pageSub = 'settings|' + sel;
    if (sec.about) return aboutSection(cv, px, top, pwid, H2, opts);
    const rows = sec.rows, room = H2 - 8, perAll = Math.max(1, Math.floor(room / SET_ROW));
    const paged = rows.length > perAll, per = paged ? Math.max(1, Math.floor((room - 48) / SET_ROW)) : rows.length;
    const first = G.clamp(setSel.first[sec.n] || 0, 0, Math.max(0, rows.length - per));
    // (the note's lines have their room first: rows as tall as the page pushed it out)
    const note = sec.note && !paged ? wrap(cv, tr(sec.note), 16, pwid, 'label') : [], rowsH = room - (note.length ? note.length * 24 + 12 : 0);
    const drawn = settingRows(cv, px, top, pwid, paged ? per * SET_ROW : Math.max(rowsH, rows.length * SET_ROW), rows.slice(first, first + per), values, onChange);
    // a section's note under its rows, in plain words (Statistics: what would be counted and where it goes)
    const ny = top + drawn * rowPitch(rowsH, rows.length) + 28;
    note.forEach((ln, i) => { if (ny + i * 24 < top + H2) cv.text(ln, px, ny + i * 24, 16, C.soft, { font: 'label', literal: true }); });
    if (paged) {
        const by = top + room - 42, more = (d) => () => { setSel.first[sec.n] = G.clamp(first + d * per, 0, Math.max(0, rows.length - per)); };
        const last = Math.min(rows.length, first + per);
        const range = first + 1 === last ? String(last) : (first + 1) + '–' + last;
        cv.text(range + ' из ' + rows.length, px + pwid - 116, by + 28, 15, C.dim, { font: 'label', align: 'right', literal: true });
        squareButton(cv, px + pwid - 100, by, 42, 'up', first > 0 ? more(-1) : null, 'p96setup');
        squareButton(cv, px + pwid - 46, by, 42, 'down', first + per < rows.length ? more(1) : null, 'p96setdown');
    }
}
/** Where a donation goes (owner, 2026-12-02 05:01: "u about svake aplikacije da skeniraju QR kod za donate"): the
 * site's Support page, which lists PayPal and Buy me a coffee. The car cannot open a link, so About shows it as a QR code. */
const DONATE_URL = 'https://paget96projects.com/donate';
let donateCode = null;
/** Settings, About: the credit, the maker's names on each network, the donate QR code, and Send a report and the app's log. */
function aboutSection(cv, x, y, w, h, opts) {
    cv.text(opts.title ? String(opts.title).charAt(0) + String(opts.title).slice(1).toLowerCase() : 'Paget96 Garage', x, y + 30, 24, C.text, { font: 'label', literal: true });
    // the QR code on the right, as tall as the list of links; the links keep the rest of the width
    if (!donateCode) donateCode = QR_().encode(DONATE_URL, { ecl: 'M' });
    const q = donateCode, n = q.size + 8, qs0 = Math.max(120, Math.min(220, h - 150)), px = Math.max(2, Math.floor(qs0 / n)), qs = n * px;
    const qcol = qs + 40, lw = w - qcol;
    fitText(cv, CREDIT, x, y + 58, 16, C.dim, { font: 'label', literal: true }, lw);
    const rowH = Math.max(30, Math.min(40, Math.floor((h - 150) / LINKS.length)));
    LINKS.forEach((l, i) => {
        const yy = y + 82 + i * rowH;
        hline(cv, x, yy, lw);
        cv.text(l[0], x, yy + rowH / 2 + 6, 16, C.dim, { font: 'label', literal: true });
        cv.text(l[1], x + lw, yy + rowH / 2 + 6, 17, C.text, { font: 'label', align: 'right', literal: true });
    });
    const qx = x + w - qs, qy = y + 14;
    cv.blit(layer('p96donate|' + qs, qs, qs, (c) => {
        c.roundRect(0, 0, qs, qs, Math.min(18, 3 * px), '#ffffff');
        QR_().draw(c, q, 0, 0, px, { light: null });
    }, cv.textScale), qx, qy);
    cv.text('Support the apps', qx + qs / 2, qy + qs + 28, 17, C.text, { font: 'bold', align: 'center', literal: true });
    cv.text('Scan to donate', qx + qs / 2, qy + qs + 50, 15, C.dim, { font: 'label', align: 'center', literal: true });
    const by = y + h - 50;
    if (opts.onReport) {
        let bx = x + button(cv, x, by, 'Send a report', opts.onReport, { key: 'report' }) + 14;
        if (opts.onLog) bx += button(cv, bx, by, 'Log', opts.onLog, { key: 'applog' });
    }
}
/** The maker line under the Settings cards: the credit on the left, the links on the right (cached once). */
function makerLine(cv, cy) {
    const w = (cv.w || W) - 2 * MARGIN;
    cv.blit(layer('p96maker|' + w, w, 30, (c) => {
        // the links always; the credit only where it still fits beside them (a big, narrow page has no room)
        const sz = 15, linksW = LINKS.reduce((a, l) => a + c.textWidth(l[1], sz, { font: 'bold', literal: true }) + c.textWidth(l[0] + ' ', sz, { literal: true }) + 26, 0);
        if (c.textWidth(CREDIT, sz, { literal: true }) + 30 + linksW <= w) c.text(CREDIT, 0, 21, sz, '#8a9bb5', { literal: true });
        let x = w;
        for (let i = LINKS.length - 1; i >= 0; i--) {
            const v = LINKS[i][1], k = LINKS[i][0] + ' ';
            x -= c.textWidth(v, sz, { font: 'bold', literal: true });
            c.text(v, x, 21, sz, C.text, { font: 'bold', literal: true });
            x -= c.textWidth(k, sz, { literal: true });
            c.text(k, x, 21, sz, '#8a9bb5', { literal: true });
            x -= 26;
        }
    }, cv.textScale), MARGIN, cy - 15);
}

/* ---------- the info popup ---------- */

const pop = { info: null, open: false };
/** Opens the info popup for a card (cards with opts.info call this when tapped). */
function openInfo(info) { if (!pop.info || !pop.open) animSet('p96pop', 0); pop.info = info; pop.open = true; }
function closeInfo() { pop.open = false; }

let PW = 1300, PH = 440, AW = 630;
/** What the screen shows of the page, in logical px: the rail and the page with the side menu, else the page. */
function screenRoom(cv) {
    if (look.rail && menuOn(cv)) return { w: railW() + (cv.w || W), h: H + Math.floor(cv.extra || 0) - RAIL_TOP - 12 };
    return { w: cv.w || W, h: cv.__zk ? H + Math.floor(cv.extra || 0) : cv.h || H };
}
/** How many px an info's text is too long for its popup on this screen (0: it fits). */
function popupOver(cv, info) { return Math.max(0, popupSize(cv, info) - PH); }
/** The info popup's size for this screen: at most 1300 x 440, never wider or taller than what shows (a zoomed app). */
function popupSize(cv, info) {
    const r = screenRoom(cv);
    PW = Math.min(1300, r.w - 24); PH = Math.min(440, r.h - 8); AW = info && (info.draw || info.art) ? Math.round(PW * 0.485) : 0;
    if (!info) return 0;
    // a long text: the panel taller first, then the picture beside it narrower, so the letters never get smaller
    const need = () => {
        const tw = PW - AW - 100, head = wrap(cv, info.title || '', 26, tw - 50, 'label').length, note = info.note ? wrap(cv, info.note, 16, tw - 170).length : 0;
        return 138 + (head - 1) * 32 + (wrap(cv, infoText(info), 17, tw).length - 1) * 27 + 12 + (note ? 94 + (note - 1) * 24 + 20 : 86);
    };
    PH = Math.max(PH, Math.min(r.h - 8, need()));
    while (need() > PH && AW > PW * 0.34) AW -= 24;
    return need();
}
let PX = 150, PY = 40;
/**
 * Where a w x h popup's top left goes: centred in what the screen shows of the page. With the side menu that is the
 * rail and the page from under the status strip to the screen's bottom (owner, 2026-11-26 22:16: popups were half
 * off the screen), else the 1600 x 520 page.
 */
function popupAt(cv, w, h) {
    if (look.rail && menuOn(cv)) {
        const top = RAIL_TOP + 6, bot = H + Math.floor(cv.extra || 0) - 6;
        return { x: Math.round((-railW() + (cv.w || W)) / 2 - w / 2), y: Math.round(Math.max(top, (top + bot) / 2 - h / 2)) };
    }
    return { x: Math.round((cv.w || W) / 2 - w / 2), y: Math.round(screenRoom(cv).h / 2 - h / 2) };
}
/** The popup panel, its text, X and Got it, at scale s about the screen centre (s 1: the cached layer). */
/** The body text of an info: text, or sections [{ head, text }] as paragraphs ("Head: text"). */
function infoText(info) {
    if (info.text != null) return info.text;
    return (info.sections || []).map((x) => (x.head ? tr(x.head) + ': ' : '') + tr(x.text || '')).join('\n\n');
}
function popupPanel(c, info, ox, oy, s) {
    const S = (v) => v * s, cx = PW / 2, cy = PH / 2, X = (v) => ox + cx + (v - cx) * s, Y = (v) => oy + cy + (v - cy) * s;
    // OS X (reference b-07, b-12, b-35): a flat panel lighter than the page, no frame, the text in white and mint
    panelFace(c, X(0), Y(0), S(PW), S(PH), S(RR.panel));
    if (AW) ctlFace(c, X(24), Y(24), S(AW), S(PH - 48), 'field');
    const tx = AW + 60, tw = PW - tx - 40;
    // OS X writes a panel's head in regular letters, its small label in sentence case (no capitals, no spacing)
    if (info.label) { const L = String(tr(info.label)); c.text(L.charAt(0).toUpperCase() + L.slice(1), X(tx), Y(58), 16, C.dim, { font: 'label', literal: true }); }
    const head = wrap(c, info.title || '', 26, tw - 50, 'label');
    head.forEach((ln, i) => c.text(ln, X(tx), Y(95 + i * 32), 26, C.text, { font: 'label', literal: true }));
    const by = 138 + (head.length - 1) * 32;
    wrap(c, infoText(info), 17, tw).forEach((ln, i) => c.text(ln, X(tx), Y(by + i * 27), 17, C.sub, { literal: true }));
    if (info.note) wrap(c, info.note, 16, tw - 170).forEach((ln, i, a) => c.text(ln, X(tx), Y(PH - 94 - (a.length - 1 - i) * 24), 16, C.amber, { literal: true }));
    // close X: a round button with a round-ended cross
    const xx = X(PW - 40), xy = Y(40);
    c.line(xx - S(8), xy - S(8), xx + S(8), xy + S(8), 1.8, C.soft);
    c.line(xx - S(8), xy + S(8), xx + S(8), xy - S(8), 1.8, C.soft);
    // Got it
    ctlFace(c, X(PW - 180), Y(PH - 74), S(140), S(48), 'primary');
    c.text('Got it', X(PW - 110), Y(PH - 50) + 7, 18, C.onAccent, { font: 'label', align: 'center' });
}
/**
 * The info popup (owner, 2026-11-26 17:35): the page dimmed, a panel with an illustration area on the left
 * (info.draw(cv, x, y, w, h, t), called every frame with t in seconds, so an app can animate), the label,
 * heading, text and a note (amber) on the right, a round X and a "Got it" button; both close it.
 * info = { label, title, text (or sections [{ head, text }]), note, draw (or art) }. opts: { a (0..1, how far it is open; 1 by default), onClose }.
 * Opening and closing fade and scale it over about 200 ms (overlay() does that for popups opened from cards).
 * While it is open it takes all touch and knob targets of the page.
 */
function infoPopup(cv, info, t, opts) {
    opts = opts || {};
    const a = opts.a == null ? 1 : opts.a;
    if (!info || a <= 0) return;
    const onClose = opts.onClose || closeInfo, s = 0.94 + 0.06 * a;
    popupSize(cv, info);
    const at = popupAt(cv, PW, PH); PX = at.x; PY = at.y;
    if (cv.targets) cv.targets.length = 0;          // the page under it can not be pressed
    const fade = a < 0.999 && cv.alpha;
    dimAll(cv, a);
    if (fade) cv.alpha(a);
    if (a >= 0.999) {
        cv.blit(layer('p96pop|' + PW + '|' + PH + '|' + AW + '|' + (info.label || '') + '|' + (info.title || '') + '|' + infoText(info) + '|' + (info.note || ''), PW, PH, (c) => popupPanel(c, info, 0, 0, 1), cv.textScale), PX, PY);
    } else popupPanel(cv, info, PX, PY, s);
    const sx = (v) => PX + PW / 2 + (v - PW / 2) * s, sy = (v) => PY + PH / 2 + (v - PH / 2) * s;
    const draw = info.draw || info.art;
    if (draw) draw(cv, sx(24), sy(24), AW * s, (PH - 48) * s, t != null ? t : info.since ? (Date.now() - info.since) / 1000 : 0);
    if (fade) cv.alpha(1);
    if (cv.target && a > 0.5) {
        cv.target(PX + PW - 60, PY + 20, 40, 40, onClose, 'p96popx', 20);
        cv.target(PX + PW - 180, PY + PH - 74, 140, 48, onClose, 'p96popok', RR.ctl);
    }
}
/**
 * Draw last in every frame: the info popup a card opened, fading and scaling in and out (200 ms).
 */
/**
 * A new page comes in as on the car's newest system: its content rises a few px into place while it fades up out of
 * the page's own background, 250 ms, eased out; the menu, the < and the background stay still (owner 2026-12-03
 * 19:59: the left-to-right curtain was ugly and dark, "vise autenticna, 250ms"). The rise is a transform on what
 * the page draws after header() (pageShift), the fade the page's background laid over it and drawn back evenly
 * (pageFade, in overlay()). On the GPU renderer; the software canvas shows the page at once.
 */
const PAGE_IN_MS = 250, PAGE_RISE = 16;
const pageFx = { key: null, at: 0, shifted: false };
/** How far the page that is coming in is: 0 just changed, 1 settled. */
function pageIn() {
    const k = look.pageKey == null ? null : look.pageKey + (/^settings\|/.test(look.pageKey) && look.pageSub ? '|' + look.pageSub : '');
    if (k == null) return 1;
    if (k !== pageFx.key) { pageFx.at = pageFx.key == null ? 0 : Date.now(); pageFx.key = k; }
    const e = (Date.now() - pageFx.at) / PAGE_IN_MS;
    return e >= 1 || e < 0 ? 1 : 1 - Math.pow(1 - e, 3);
}
/** After the menu: what the page draws next sits a little low and rises into place. */
function pageShift(cv) {
    // no transform on the car: with the rise on, the head unit left Settings blank (owner's photo 2026-12-03 22:26);
    // the fade alone (clip, alpha, picture) is the path the car has always drawn
    pageFx.shifted = false;
    pageIn();
}
function pageFade(cv) {
    if (pageFx.shifted) { cv.xf(); pageFx.shifted = false; }
    const p = pageIn();
    if (p >= 1) return;
    const bg = look.bgAt;
    if (!bg || !look.gpu || !cv.clip || !cv.alpha) return;
    motion();
    // the page's own background over the page, the same everywhere, drawn back as it settles (never darker)
    const a = Math.round((1 - p) * 0.96 * 255) / 255;
    if (a < 0.02) return;
    cv.clip(0, CONTENT_TOP - 12, cv.w || W, bottom() - CONTENT_TOP + 40).alpha(a);
    // the whole living background (its drifting lights and grain too), or the veil's edges would show
    cv.image(bg[0], bg[1], bg[2], bg[3], bg[4]);
    bgLife(cv, bg[1], bg[5], bg[6]);
    cv.alpha(1).noclip();
}
/* the motion table (design/osx-pass-plan.md step 5): a press, a control's change, a page; one ease out */
const MS = { fast: 120, base: 220, page: 250 };
const press = { at: 0, box: null };
/*
 * What a press leaves on what was pressed (OS X step 4): the face a shade darker on the light page, a shade lighter on
 * the dark one, for MS.fast and fading out over MS.base; never an accent box. A list row (side menu, sections, topics,
 * rows of a list) shows its press as its new selection, so it gets none (owner 2026-12-03 20:17's photo: a box round
 * Battery).
 */
const PRESS_QUIET = /^(p96rail|p96up|p96back|p96sec|p96topic|p96pick|p96row)/;
function pressLight(cv) {
    const b = press.box, e = (Date.now() - press.at) / (MS.fast + MS.base);
    if (!b || e >= 1 || e < 0 || PRESS_QUIET.test(b.key || '')) return;
    motion();
    const hold = MS.fast / (MS.fast + MS.base), a = e < hold ? 1 : 1 - ease3((e - hold) / (1 - hold));
    const q = Math.round(a * (look.theme === 'light' ? 22 : 30));
    if (q < 1) return;
    cv.roundRect(b.x, b.y, b.w, b.h, Math.min(b.r, b.h / 2, b.w / 2), look.theme === 'light' ? [10, 30, 60, q] : [255, 255, 255, q]);
}
function overlay(cv, t) {
    if (look.pick) pickDialog(cv, t);
    pressLight(cv);
    pageFade(cv);
    if (!pop.info) return;
    const a = anim('p96pop', pop.open ? 1 : 0, 200);
    if (!pop.open && a <= 0) { pop.info = null; return; }
    infoPopup(cv, pop.info, t, { a: a, onClose: closeInfo });
}

/* ---------- draw only what changed (D36, owner 2026-12-02 02:15) ---------- */

/*
 * A frame is drawn while something on the page can change: the page's state (sig: the page, tab, mode, settings,
 * dialogs: cheap to write, no live values) changed, a touch came in the last 1.5 s, or the last frames were not alike
 * (a value, an animation or the clock moves the picture). Once two frames in a row came out the same and the state
 * stays, the page rests: no drawing at all, only a look every REST_MS, so a value that moves shows within that and
 * then every frame again while it moves. The renderer already drops a frame equal to the last; this saves the work
 * of making it.
 *   if (!UI.frameDue(sig)) return;   ...draw cv...   UI.frameDrawn(cv, sig);
 */
const REST_MS = 200;
const gate = { sig: null, same: 0, last: 0, words: null };
/*
 * The frame rate (owner 2026-12-02 02:46): Settings, Display, Frame rate. Auto (the default): up to 60 a second while a
 * finger is on the screen or the UI moves (a page change, a dialog, a popup, a fade, a car turning: motion()), up to
 * 30 otherwise (live values: the car sends them 10 to 20 times a second). 15, 30, 60: that rate always (60: everything
 * smooth). Nothing changing: no frame at all (frameDue).
 */
const moving = { at: 0 };
/** Something on the page moves (a car turning on its own, a glide the user started): 60 a second for a moment. */
function motion() { moving.at = Date.now(); }
/** draw() at k (0..1) of the opacity the page has now (a light that comes and goes is one picture, not one a strength). */
function faded(cv, k, draw) { if (R && R.faded) R.faded(cv, k, draw); else { cv.alpha(k); draw(); cv.alpha(1); } }
/** Nothing moves and no finger is on the screen (lib/car3d.js bake). */
function still() { const t = Date.now(); return t - press.at > 1500 && t - moving.at > 400; }
/** A picture asked for in the background is there (lib/car3d.js bake): the resting page is drawn again now. */
function frameAgain() { gate.same = 0; moving.at = Date.now(); }
function frameFps(setting, now) {
    now = now || Date.now();
    // a car with no picture yet: the time goes to the picture, not to frames without it
    if (now - (look.loading || 0) < 150) return 12;
    const n = Number(setting);
    if (setting !== 'auto' && setting != null && n > 0) return n;
    return now - press.at < 1500 || now - moving.at < 150 || look.pick || pop.info || now - pageFx.at < 300 ? 60 : 30;
}
function frameSig(parts, skip) {
    // skip: keys left out (long histories the page draws from a counter that is in parts instead)
    try { return JSON.stringify(parts, (k, v) => (typeof v === 'function' || (skip && skip.indexOf(k) >= 0) ? undefined : v)); }
    catch (e) { return String(Math.random()); }       // something it cannot write: always draw
}
function frameDue(sig, now) {
    now = now || Date.now();
    if (sig !== gate.sig) return true;
    if (now - press.at < 1500 || look.pick || pop.info) return true;
    if (gate.same < 2) return true;
    return now < gate.last || now - gate.last >= REST_MS;      // (before: the clock was set back)
}
function frameDrawn(cv, sig, now) {
    const r = cv && (cv.__raw || cv);
    const w = r && typeof r.words === 'function' ? r.words() : null;
    if (w && gate.words && gate.words.length === w.length && sameWords(gate.words, w)) gate.same++;
    else gate.same = 0;
    if (w) { if (!gate.words || gate.words.length !== w.length) gate.words = new Uint32Array(w.length); gate.words.set(w); }
    gate.sig = sig; gate.last = now || Date.now();
}
function sameWords(a, b) { for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false; return true; }
/** Forget the rest: the next frame is drawn whatever happens (a page change made outside the inputs). */
function frameWake() { gate.sig = null; gate.same = 0; press.at = Math.max(press.at, Date.now() - 1000); }

/* ---------- a dialog: confirm, pick, report a result ---------- */

/** A pill button for dialogs: kind 'bad' (red, for what cannot be undone), 'primary' (accent) or plain glass. Returns its width. */
function dialogButton(cv, right, y, label, kind) {
    const size = 18, w = Math.ceil(cv.textWidth(label, size, { font: 'label' })) + 64, h = 48, x = right - w;
    // drawn once into a layer and put on the page, as button() does: drawn straight on the page, the car's renderer showed
    // a dialog's OK as a white block with no word on it under a red ambient light (owner 2026-12-09 22:00), while the
    // same face and label as a layer (Describe faults... beside it) read well
    const k = kind === 'bad' || kind === 'primary' ? kind : 'ctl', fg = kind ? C.onAccent : C.text;
    cv.blit(layer('p96dlgbtn|' + label + '|' + k + '|' + (k === 'bad' ? C.red : ''), w, h, (c) => {
        ctlFace(c, 0, 0, w, h, k);
        c.text(label, w / 2, h / 2 + 7, size, fg, { font: 'label', align: 'center' });
    }, cv.textScale), x, y);
    return w;
}

/* ---------- a keyboard on the screen, for a short text in a dialog ---------- */

/** The keyboard's rows: digits, the letters, a dash; the last row also gets space on its left and delete on its right. */
const KEYS = ['1234567890', 'QWERTYUIOP', 'ASDFGHJKL', 'ZXCVBNM-'];
/**
 * The text with one key pressed: a character, 'space' (never first, never twice in a row) or 'delete'. Nothing is
 * added once the text has max characters.
 */
function keyPress(text, key, max) {
    text = String(text || '');
    if (key === 'delete') return text.slice(0, -1);
    if (text.length >= max) return text;
    if (key === 'space') return text && text.slice(-1) !== ' ' ? text + ' ' : text;
    return text + String(key).slice(0, 1);
}
/**
 * A dialog body (dialog() d.body) to type a short text in: the field with the text, its cursor and the count, and the
 * keys under it. Every key is a touch target and a controller stop, in reading order, its target key id + '|' + key.
 * The text gets smaller as it grows, 24 down to 13, so a long one stays whole in the field.
 * o = { text, max, hint (shown while the field is empty), id (the targets' and layers' prefix), onKey(key) }.
 */
function keyboard(o) {
    return (c, x, y, w) => {
        const text = String(o.text || ''), fy = y - 30, lit2 = { font: 'label', literal: true };
        ctlFace(c, x, fy, w, 52, 'field');
        let size = 24;
        while (size > 13 && c.textWidth(text, size, lit2) > w - 130) size--;
        const tw = c.textWidth(text, size, lit2);
        if (text) c.text(text, x + 18, fy + 26 + Math.round(size * 0.38), size, C.text, lit2);
        else if (o.hint) c.text(o.hint, x + 22, fy + 34, 20, C.dim, lit2);
        c.fillRect(x + (text ? 20 + tw : 18), fy + 12, 2, 28, C.accent);
        c.text(text.length + ' / ' + o.max, x + w - 16, fy + 33, 16, C.dim, { font: 'label', align: 'right', literal: true });
        const kw = Math.floor((w - 9 * 6) / 10), kh = 44, id = o.id || 'p96key';
        const key = (kx, ky, kwid, word, k, ksize, col) => {
            // drawn once into a layer and put on the page, as dialogButton() does
            c.blit(layer(id + '|' + word + '|' + kwid + '|' + kh + '|' + ksize + '|' + col + '|' + C.text, kwid, kh, (l) => {
                ctlFace(l, 0, 0, kwid, kh, 'ctl');
                l.text(word, kwid / 2, kh / 2 + Math.round(ksize * 0.36), ksize, col, { font: 'label', align: 'center', literal: true });
            }, c.textScale), kx, ky);
            if (c.target && o.onKey) c.target(kx, ky, kwid, kh, () => o.onKey(k), id + '|' + k, 8);
        };
        KEYS.forEach((row, r) => {
            const ky = fy + 66 + r * (kh + 6), rx = x + (w - (row.length * (kw + 6) - 6)) / 2, last = r === KEYS.length - 1;
            if (last) key(x, ky, rx - x - 12, 'space', 'space', 18, C.soft);
            row.split('').forEach((ch, k) => key(rx + k * (kw + 6), ky, kw, ch, ch, 20, C.text));
            if (last) { const dx = rx + row.length * (kw + 6) + 6; key(dx, ky, x + w - dx, 'delete', 'delete', 18, C.soft); }
        });
    };
}
/**
 * A dialog over the page (the page dimmed and not pressable while it is open): a coloured label, a heading, text,
 * a note (amber), chips (small tags, [{ text, color }]) and buttons on the bottom right ([{ label, kind, run }], the
 * last one the main one). d.body(cv, x, y, w, h, t) draws extra content under the heading instead of the text
 * (a list to pick from), and may add its own targets. d = { label, labelColor, title, text, note, chips, buttons,
 * body, w, h }. opts: { a (0..1, how far it is open; it fades and scales like the info popup) }.
 */
/*
 * A dialog that opens and closes with the motion table (OS X step 5): pass the dialog while it is open, null once it is
 * closed; the last one fades and scales out over MS.base instead of vanishing. key: one per place that shows dialogs.
 */
const dialogFx = new Map();
function dialogHold(cv, key, d, t) {
    let s = dialogFx.get(key);
    if (d) {
        if (!s || !s.d) animSet('p96dlg|' + key, 0);
        s = { d: d }; dialogFx.set(key, s);
    }
    if (!s || !s.d) return;
    const a = anim('p96dlg|' + key, d ? 1 : 0, MS.base);
    if (!d && a <= 0) { dialogFx.delete(key); return; }
    if (a < 1) motion();
    dialog(cv, s.d, t, { a: a });
}
function dialog(cv, d, t, opts) {
    const a = opts && opts.a != null ? opts.a : 1;
    if (!d || a <= 0) return;
    if (cv.targets) cv.targets.length = 0;
    const room = screenRoom(cv), PWd = Math.min(d.w || 940, room.w - 24), PHd = Math.min(d.h || 400, room.h - 4), s = 0.94 + 0.06 * a;
    const tight = PHd < (d.h || 400);
    const at = popupAt(cv, PWd * s, PHd * s), x = at.x, y = at.y;
    dimAll(cv, a);
    const fade = a < 0.999 && cv.alpha;
    if (fade) cv.alpha(a);
    const pw = PWd * s, ph = PHd * s, lc = colour(d.labelColor || 'dim');
    panelFace(cv, x, y, pw, ph, RR.panel * s, d.labelColor === 'bad');
    const ix = x + 36, iw = pw - 72;
    let yy = y + (tight ? 38 : 48);
    if (d.label) { const L = String(tr(d.label)); cv.text(L.charAt(0).toUpperCase() + L.slice(1), ix, yy, 16, lc, { font: 'label', literal: true }); yy += tight ? 30 : 36; }
    if (d.title) wrap(cv, d.title, tight ? 24 : 28, iw, 'label').forEach((ln) => { cv.text(ln, ix, yy, tight ? 24 : 28, C.text, { font: 'label', literal: true }); yy += tight ? 30 : 36; });
    const by = y + ph - (tight ? 62 : 70);
    if (d.body) d.body(cv, ix, yy, iw, by - yy - 10, t || 0);
    else if (d.text) {
        const lines = wrap(cv, d.text, 17, Math.min(iw, 600));
        lines.forEach((ln, i) => cv.text(ln, ix, yy + 4 + i * 28, 17, C.soft, { literal: true }));
    }
    if (d.note) wrap(cv, d.note, 17, iw - 360).forEach((ln, i, all) => cv.text(ln, ix, by - 6 - (all.length - 1 - i) * 24 - (d.chips && d.chips.length ? 28 : 0), 17, C.amber, { literal: true }));
    let cx = ix;
    (d.chips || []).forEach((c) => {
        const col = colour(c.color || 'accent');
        cv.roundRect(cx, by + 6, 22, 22, 6, col);
        cv.text('v', cx + 11, by + 22, 14, C.onAccent, { font: 'bold', align: 'center', literal: true });
        cx += 32 + cv.text(c.text, cx + 32, by + 23, 17, C.text, { literal: true }) + 40;
    });
    let right = x + pw - 36;
    const bts = d.buttons || [];
    for (let i = bts.length - 1; i >= 0; i--) {
        const b = bts[i], bw = dialogButton(cv, right, by, b.label, b.kind);
        if (cv.target && b.run && a > 0.5) cv.target(right - bw, by, bw, 48, b.run, 'p96dlg|' + i, RR.ctl);
        right -= bw + 16;
    }
    if (fade) cv.alpha(1);
}

/* ---------- the layout, followed; touch in the Standard layout ---------- */

/**
 * The kit presses the FIRST target under a finger. A card that opens its info popup from the whole card is recorded
 * before the buttons drawn on it, so on the car a tap on OPEN on Exhaust's Flap card opened the card's info instead
 * (owner, 2026-11-26 20:18: "Ne mogu da kliknem da otvorim"). Every target that holds another one goes after it, in
 * place and otherwise in order (the knob's order stays the drawing's): the button on a card wins over the card.
 */
function pressOrder(targets) {
    const n = targets.length, holds = [];
    for (let i = 0; i < n; i++) {
        const t = targets[i];
        let h = false;
        for (let j = 0; j < n && !h; j++) {
            if (i === j) continue;
            const u = targets[j], cx = u.x + u.w / 2, cy = u.y + u.h / 2;
            h = u.w * u.h < t.w * t.h && cx >= t.x && cx < t.x + t.w && cy >= t.y && cy < t.y + t.h;
        }
        holds.push(h);
    }
    const inner = [], outer = [];
    targets.forEach((t, i) => (holds[i] ? outer : inner).push(t));
    targets.length = 0;
    inner.concat(outer).forEach((t) => targets.push(t));
    return targets;
}

/** The shared choices beside Units, each with its notes (lib/units.js shared()). */
function sharedLook() {
    return DISPLAY_SETTINGS.filter((r) => SHARED_KEYS.indexOf(r.key) >= 0).map((r) => unitsLib().shared({
        key: r.key, def: r.default, options: r.type === 'bool' ? [true, false] : r.options.map((o) => o[0]), note: 'p96-' + r.key + '.json', tmp: 'p96-' + r.key }));
}
const BRIDGE = 1000;     // "tab" numbers from here on are the page's own targets (attach)
/**
 * Call once in start(), before ctx.onTab: the header follows the "layout" setting (setLayout), and in the Standard
 * layout every target on the page stays pressable. There the kit hands the renderer only the tabs it is told of
 * (recorder.tabRects) and sends every other tap to the car, so our buttons, cards and Settings controls would not
 * answer (F, Company projects/garage/docs/FINDINGS.md). attach() gives the kit each target of the frame as a tab
 * numbered from 1000 and runs it when that tab is tapped; the app's own ctx.onTab(fn) still gets its real tabs.
 */
function attach(ctx) {
    look.live = true;       // an app on the screen: the car's pictures are made beside the frames (lib/car3d.js bake)
    const s = ctx.settings;
    // always the whole screen (owner 2026-11-26 21:20: the page jumped between the car's frame and full screen when the
    // setting got a stray tap; 2026-12-04 21:53: no Car frame either): there is no layout setting, and a value saved
    // under that name by an older version, of any kind, is ignored
    // once, over whatever was chosen before (owner 2026-12-04 04:18: "sad slobodno prepisi sve"): our renderer and the
    // Auto frame rate; a choice made after this is kept. The marker file in the app's data folder says it was done
    try {
        const fs = require('fs'), path = require('path'), mark = path.join(ctx.dataDir || '.', '.p96-defaults-2026-12-04');
        if (s && s.set && ctx.dataDir && !fs.existsSync(mark)) {
            if (s.get('renderer') !== 'auto') s.set('renderer', 'auto');
            if (s.get('fps') !== 'auto') s.set('fps', 'auto');
            fs.writeFileSync(mark, new Date().toISOString());
        }
    } catch (e) { /* a read-only folder: the defaults apply anyway to anyone who never chose */ }
    // one Units choice for every Garage app (T52): the newest change made in any of them is taken here too
    try {
        if (ctx.dataDir) {
            unitsLib().sync(s, (ctx.spec || {}).id, ctx.dataDir);
            // theme, follow and colour the same way (owner 2026-12-08 18:54)
            sharedLook().forEach((x) => x.sync(s, (ctx.spec || {}).id, ctx.dataDir));
        }
    } catch (e) { /* the app keeps its own choice */ }
    // the header menu holds the tabs, so the empty band where our header was is not shown: the page is cut from y 96,
    // and the kit scales what is left up into the screen under the menu (owner 21:20: empty space above and below)
    try {
        let D = null;
        try { D = require('./kit/display'); } catch (e) { D = require('../kit/runtime/display'); }
        if (look.menu && D && D.FULL && 'bare' in D.FULL) { D.FULL.bare = look.bare = { rail: Math.round((railW() + COL) * ZOOM), top: RAIL_TOP, column: true }; look.rail = true; look.disp = ctx.display;
            // our own < at the menu's top leaves the app as the car's back arrow does (owner 2026-11-27 22:55)
            if (typeof ctx.display._back === 'function') look.backFn = () => { try { ctx.display._back(); } catch (e) { /* the HMI's own back still works */ } };
        }
        else if (look.menu && D && D.FULL && D.FULL.src) D.FULL.src = { x: 0, y: 104, w: 1600, h: 506 };
    } catch (e) { /* the kit's display is elsewhere: keep its crop */ }
    // the controller pushed left at a page's left edge: a level down (How to use, Settings, a detail) goes up one level,
    // as our < does; only the menu's own pages leave the app (F336)
    if (ctx.display && typeof ctx.display === 'object') ctx.display.onUp = () => { if (!look.upFn) return false; look.upFn(); return true; };
    // the side menu's taps go to the app's tab handler, as the kit's header tabs did
    if (typeof ctx.onTab === 'function' && !ctx.onTab.p96) {
        const orig = ctx.onTab.bind(ctx);
        ctx.onTab = (fn) => { look.tabFn = fn; return orig(fn); };
        ctx.onTab.p96 = true;
    }
    setLayout('full');
    // the theme: the setting, and for Sunrise / sunset the car's day and night (the sun when it has not said)
    const val = (k) => { const v = s && s.get ? s.get(k) : undefined; return v === undefined || v === null ? DISPLAY_DEFAULTS[k] : v; };
    let carNight = null, hue = null;
    const theme = () => recolour(() => {
        const m = val('theme');
        setTheme(m === 'light' ? 'light' : m === 'dark' ? 'dark' : (carNight != null ? carNight : sunNight()) ? 'dark' : 'light');
        // the colour of the front light; without one (none sent, or following is off) the app's own colour
        const follows = val('followAmbient') !== false && hue != null, own = APP_HUES[val('appColour')];
        look.ambientLive = hue != null;
        const from = follows ? hue : own === WHITE_DEG ? WHITE_HUE : own != null ? own / 360 * 4095 : null;
        // the whole palette in the front ambient light's hue (5 degree steps: the cached pictures are kept per step)
        const deg = from === WHITE_HUE ? WHITE_DEG : from != null ? Math.round(from / 4095 * 360 / 5) * 5 % 360 : null;
        if (deg !== look.tintDeg) {
            look.tintDeg = deg;
            Object.assign(C, palette(look.theme));
            Object.assign(STATUS, { ok: C.green, warm: C.amber, accent: C.orange, dim: C.dim, bad: C.red, info: C.blue });
        }
        look.ambientAccent = ambientAccentOf(from);
        C.accent = look.ambientAccent || THEMES[look.theme].accent;
        syncOnAccent();
    });
    theme();
    try { setInterval(theme, 60000); } catch (e) { /* no timers */ }
    // the car's colour: Follow theme, Auto (the code read from the car once, then kept), or a code picked
    const paint = () => {
        const v = val('carColour'), seen = s && s.get ? s.get('carPaintCode') : null;
        look.carPaintCode = seen || null;
        look.carPaint = v === 'auto' ? (seen ? PAINT.rgbOf(seen) : null) : v === 'theme' ? null : PAINT.rgbOf(v);
    };
    paint();
    // (an app whose app.json declares no diagnosis link asks no control unit anything, this read included)
    const declared = ctx.spec && ctx.spec.signals;
    const mayAsk = !declared || Object.keys(declared).some((k) => /\.InternalTasu$/.test(k));
    if (mayAsk && ctx.signals && s && s.get && !s.get('carPaintCode') && val('carColour') === 'auto') {
        // read once, a few seconds after the app opened (read only: UDS 22, the vehicle order), then kept in Settings
        // and never once the car is locked and left (VehicleCondition 1 to 3): the read stops there, so the car can
        // sleep (F82). Where the app does not declare VehicleCondition the watch fails and the read runs as before.
        const LEFT = { PARKEN_BN_NIO: 1, PARKEN_BN_IO: 2, STANDFUNKTIONEN_KUNDE_NICHT_IM_FZG: 3, WOHNEN: 5, PRUEFEN_ANALYSE_DIAGNOSE: 7,
            FAHRBEREITSCHAFT_HERSTELLEN: 8, FAHREN: 10, FAHRBEREITSCHAFT_BEENDEN: 12 };
        let left = false;
        setTimeout(async () => {
            if (typeof ctx.signals.watch === 'function') {
                try {
                    await ctx.signals.watch('de.bmw.infrastructure.VehicleCondition', '1', { VehicleCondition: (v) => {
                        const raw = v && v.statusConditionVehicle, n = typeof raw === 'number' ? raw : LEFT[raw];
                        if (n >= 1 && n <= 12) left = n <= 3;
                    } });                                   // (no log: in an app without it, that is expected)
                } catch (e) { /* no VehicleCondition in this app: read as before */ }
            }
            try {
                const RD = (function () { try { return require('./kit/readonly-diag'); } catch (e) { return require('../kit/runtime/readonly-diag'); } })();
                const link = new RD.ReadOnlyDiag(ctx.signals, ctx.log);
                await link.init();
                const car = await PAINT.detect(link, ctx.log, () => left);
                if (car.paint && s.set) s.set('carPaintCode', car.paint);
                if (car.model && s.set) s.set('carModel', car.model);
            } catch (e) { if (ctx.log && ctx.log.warn) ctx.log.warn('paint: ' + (e && e.message ? e.message : e)); }
            if (!left) look.carPaintTried = true;           // stopped because the car was left: asked again next time
            paint();
        }, 6000);
    }
    // the rendered car: why it is missing goes to the app's log (the Log page, Send a report), once at start and once
    // after a while (a cut-off file shows only when a frame is read)
    const carCheck = () => {
        if (!ctx.log || !ctx.log.warn) return;
        let C3 = null, err = null;
        try { C3 = require('./garage_car3d'); } catch (e) { try { C3 = require('./car3d'); } catch (e2) { err = e; } }
        if (!C3) { ctx.log.warn('3D car: not loaded: ' + (err && err.message ? err.message : err)); return; }
        const t = C3.packTrouble ? C3.packTrouble() : null;
        if (t) ctx.log.warn('3D car: ' + t);
    };
    setTimeout(carCheck, 3000);
    setTimeout(carCheck, 60000);
    if (s && s.onChange) s.onChange((k) => { if (SHARED_KEYS.indexOf(k) >= 0) theme(); if (k === 'carColour' || k === 'carPaintCode') paint(); });
    if (ctx.signals && typeof ctx.signals.watch === 'function') {
        const lg = ctx.log || { info() {}, warn() {} };
        ctx.signals.watch('de.bmw.infotainment.vehicle.Vehicle', '1', {
            statusDayNightChangeOver: (v) => {
                const x = v && typeof v === 'object' ? v.dayNightChangeOver : v, c = typeof x === 'string' ? { TAG: 1, NACHT: 2 }[x] : x;
                if (c === 1 || c === 2) { carNight = c === 2; theme(); }
            },
        }, lg).catch(() => {});
    }
    // the front ambient light's colour (lib/ambient.js), in a car that only names a place in its menu too
    const AMB = (function () { try { return require('./garage_ambient'); } catch (e) { return require('./ambient'); } })();
    look.ambient = AMB.follow(ctx, {
        changed: (h) => { hue = h; theme(); frameAgain(); },
    });
    const d = ctx.display, ui = ctx.ui;
    if (!d || !ui || typeof ui.image !== 'function') return;
    let appTab = null, pressable = [], lastTargets = [], appTouch = null;
    ctx.onTab = (fn) => { appTab = fn; look.tabFn = fn; };
    // a swipe on our tab bar scrolls it (where the kit runs the screen); every other gesture stays the app's
    ctx.onTouch = (fn) => { appTouch = fn; };
    let mine = false;
    d.onTouch = (phase, x, y) => {
        if (phase === 1) mine = pickTouch(1, x, y, lastTargets) ? 'pick' : scrollTouch(1, x, y, lastTargets) ? 'scroll' : railTouch(1, x, y, lastTargets) ? 'rail' : tabTouch(1, x, y, lastTargets) ? 'tab' : false;
        else if (mine === 'pick') pickTouch(phase, x, y, lastTargets);
        else if (mine === 'scroll') scrollTouch(phase, x, y, lastTargets);
        else if (mine === 'rail') railTouch(phase, x, y, lastTargets);
        else if (mine) tabTouch(phase, x, y, lastTargets);
        if (mine) { if (phase === 3) mine = false; return true; }
        if (!appTouch) return false;
        const u = unzoom(x, y);           // the app lays out in logical px (ZOOM)
        return appTouch(phase, u.x, u.y);
    };
    d.onTab = (i, closed) => {
        if (i >= BRIDGE) { const q = pressable[i - BRIDGE]; return q && q.run ? q.run() : undefined; }
        return appTab ? appTab(i, closed) : undefined;
    };
    // what the car does with touch, written on the page (owner 2026-11-26 21:04: no logs reachable from the car):
    // the renderer, whether the kit runs the screen, and the last touch the kit got and what it hit
    const seen = { n: 0, last: '' };
    if (typeof d._touch === 'function') {
        const touch = d._touch.bind(d);
        d._touch = (phase, x, y) => {
            seen.n++;
            const hit = (lastTargets || []).find((q) => x >= q.x && x < q.x + q.w && y >= q.y && y < q.y + q.h);
            seen.last = 'touch ' + phase + ' at ' + Math.round(x) + ',' + Math.round(y) + ' -> ' + (hit ? hit.key : 'nothing');
            return touch(phase, x, y);
        };
    }
    const image = ui.image.bind(ui);
    ui.image = (name, cv, cell) => {
        // the page transition clips, which only the GPU renderer does (the software canvas ignores clip)
        look.gpu = !!(d.gpu && d.gpu.ready);
        // the touch debug line: only with GARAGE_DEBUG=1 (owner 2026-11-26 21:20 confirmed touch on the car)
        if (process.env.GARAGE_DEBUG === '1' && cv && typeof cv.text === 'function') {
            const g = d.gpu, pl = d.place;
            const line = 'renderer ' + (g ? (g.native ? 'native' : 'upstream') + (g.touch ? ' touch' : ' no-touch') + (g.ready ? '' : ' not-ready') : 'none') +
                ' | own ' + (typeof d.own === 'function' && d.own() ? 1 : 0) + ' full ' + (pl && pl.full ? 1 : 0) + ' blocked ' + (d.blocked ? 1 : 0) +
                ' | layout ' + (typeof d.layout === 'function' ? d.layout() : '?') + ' | touches ' + seen.n + (seen.last ? ' | ' + seen.last : '');
            cv.roundRect(20, 96, Math.min((cv.w || W) - 40, Math.ceil(cv.textWidth(line, 16, { literal: true })) + 24), 30, 10, '#000000');
            cv.text(line, 32, 117, 16, '#ffd27a', { literal: true });
        }
        shownGen++;
        if (cv && cv.targets) { pressOrder(cv.targets); lastTargets = cv.targets.slice(); }
        if (cv && cv.targets && cv.place && standard(cv)) {
            pressable = cv.targets.slice();
            cv.tabRects = pressable.map((q, k) => ({ i: BRIDGE + k, x: q.x, y: q.y, w: q.w, h: q.h }));
        }
        return image(name, cv && cv.__raw ? cv.__raw : cv, cell);
    };
}

/* ---------- Send a report (owner, 2026-11-26 19:41 and 19:43, variant A; the facts: lib/report.js) ---------- */

/** The "Send a report" button, in the header of the Settings page where the status pill sits on the other pages. */
function reportButton(cv, onPress, onLog) {
    const label = 'Send a report', size = 17, w = Math.ceil(cv.textWidth(label, size, { font: 'bold' })) + 44;
    // with the side menu the header row is off the screen: the buttons go top right in the app's settings card
    const rail = look.rail && menuOn(cv);
    const right = rail ? (cv.w || W) - MARGIN - 110 : (cv.w || W) - MARGIN - 30 - 80 - 30 - 22, y = rail ? CONTENT_TOP + 8 : HEAD_CY - 22;
    button(cv, right - w, y, label, onPress, { key: 'report' });
    // the app's own log, beside it (owner, 2026-11-27 01:34)
    if (onLog) { const lw = Math.ceil(cv.textWidth('Log', size, { font: 'bold' })) + 44; button(cv, right - w - 12 - lw, y, 'Log', onLog, { key: 'applog' }); }
}

const LOG_COL = { info: C.soft, warn: '#ffb000', error: '#ff5a4f' };
/**
 * The Log page (a lib/report.js Flow on step 'log'): the app's log, newest first, its time in the car's time, the
 * warnings amber and the errors red; All or only the warnings and errors, a page at a time (Newer, Older), Clear.
 */
function logPage(cv, flow, opts) {
    const lg = flow.log || { entries: [], only: 'all', page: 0 }, close = () => { flow.close(); if (opts.onClose) opts.onClose(); };
    backPill(cv, 'Log', close);
    const top = CONTENT_TOP, hh = module.exports.hh(), w = (cv.w || W) - 2 * MARGIN;
    const list = lg.only === 'problems' ? lg.entries.filter((e) => e.level !== 'info') : lg.entries;
    card(cv, MARGIN, top, w, hh, 'Log: ' + list.length + (lg.only === 'problems' ? ' warnings and errors' : ' entries') + ', newest first');
    const rh = 26, rows = Math.max(1, Math.floor((hh - 130) / rh)), pages = Math.max(1, Math.ceil(list.length / rows));
    lg.page = Math.max(0, Math.min(pages - 1, lg.page || 0));
    const two = (n) => (n < 10 ? '0' : '') + n;
    if (!list.length) cv.text(lg.only === 'problems' ? 'No warnings or errors' : 'The log is empty', MARGIN + 24, top + 90, 17, C.dim, { literal: true });
    list.slice(lg.page * rows, lg.page * rows + rows).forEach((e, i) => {
        const y = top + 74 + i * rh, d = T.carTime(e.ms), today = T.carTime(Date.now()).getDate() === d.getDate();
        const when = (today ? '' : two(d.getDate()) + '.' + two(d.getMonth() + 1) + '. ') + two(d.getHours()) + ':' + two(d.getMinutes()) + ':' + two(d.getSeconds());
        cv.text(when, MARGIN + 24, y, 14, C.dim, { literal: true });
        if (e.level !== 'info') cv.text(e.level === 'error' ? 'ERROR' : 'WARN', MARGIN + 150, y, 13, LOG_COL[e.level], { font: 'bold', literal: true });
        cv.text(e.text, MARGIN + 220, y, 15, LOG_COL[e.level], { literal: true });
    });
    const by = top + hh - 20 - 44;
    let bx = MARGIN + 20;
    bx += button(cv, bx, by, 'Newer', () => { lg.page = Math.max(0, lg.page - 1); }, { key: 'lognewer' }) + 10;
    bx += button(cv, bx, by, 'Older', () => { lg.page = Math.min(pages - 1, lg.page + 1); }, { key: 'logolder' }) + 16;
    cv.text('Page ' + (lg.page + 1) + ' of ' + pages, bx, by + 28, 15, C.dim, { literal: true });
    segmented(cv, MARGIN + w - 150, by + 22, [['all', 'All'], ['problems', 'Warnings and errors']], lg.only, (k) => { lg.only = k; lg.page = 0; }, 'logonly');
    button(cv, MARGIN + w - 130, by, 'Clear', () => flow.clearLog(), { key: 'logclear' });
}

/** A numbered step: a round accent dot with its number, and wrapped text beside it. Returns the y under it. */
function stepRow(cv, n, x, y, w, str) {
    cv.circle(x + 16, y + 16, 16, C.accent);
    cv.text(String(n), x + 16, y + 22, 17, C.dark, { font: 'bold', align: 'center', literal: true });
    const lines = wrap(cv, str, 18, w - 48);
    lines.forEach((ln, i) => cv.text(ln, x + 48, y + 23 + i * 25, 18, C.text, { literal: true }));
    return y + Math.max(36, lines.length * 25 + 8) + 10;
}

let repStep = null;
/**
 * The report screens: flow is a lib/report.js Flow (step 'explain' or 'qr', facts, built, vin). Step one says how it
 * works and shows every line the link will carry, with "Make QR code" and "Cancel"; step two the code and how to send
 * it. opts: { title (the app name), onClose (back to Settings), onHelp }. Draw it instead of the Settings page while
 * flow.active().
 */
function reportPage(cv, flow, t, opts) {
    opts = opts || {};
    if (flow.drawn) flow.drawn();
    const close = () => { flow.close(); if (opts.onClose) opts.onClose(); };
    const back = () => { if (flow.step === 'qr') flow.back(); else close(); };
    background(cv);
    if (flow.step === 'log') {
        if (opts.title) title(cv, opts.title);
        header(cv, { status: '', onHelp: opts.onHelp, onSettings: close });
        return logPage(cv, flow, opts);
    }
    backPill(cv, 'Send a report', back);
    if (opts.title) title(cv, opts.title);
    header(cv, { status: '', onHelp: opts.onHelp, onSettings: close });
    if (repStep !== flow.step) { repStep = flow.step; animSet('p96rep', 0); }
    const a = anim('p96rep', 1, 220), fade = a < 0.999 && cv.alpha;
    if (fade) cv.alpha(a);
    const top = CONTENT_TOP, hh = module.exports.hh(), R = (cv.w || W) - MARGIN, b = flow.built || { lines: [], qr: null };
    if (flow.step !== 'qr') {
        // how it works, the VIN tick, the buttons
        const lw = 540;
        card(cv, MARGIN, top, lw, hh, 'How it works');
        let y = top + 52;
        y = stepRow(cv, 1, MARGIN + 20, y, lw - 40, 'The car needs no internet and no account.');
        y = stepRow(cv, 2, MARGIN + 20, y, lw - 40, 'Your phone sends it, from your own GitHub account.');
        y = stepRow(cv, 3, MARGIN + 20, y, lw - 40, 'It helps us fix things faster.');
        wrap(cv, 'Nothing leaves the car here: the next step shows a QR code, and only your phone sends it, after you check it.', 15, lw - 40)
            .forEach((ln, i) => cv.text(ln, MARGIN + 20, y + 6 + i * 21, 15, C.dim, { literal: true }));
        const by = top + hh - 20 - 44;
        if (flow.facts && flow.facts.vin) {
            const vy = by - 50;
            cv.text('Add the VIN', MARGIN + 20, vy, 18, C.text, { font: 'bold' });
            cv.text('Off: the VIN is never sent', MARGIN + 20, vy + 21, 14, C.dim);
            toggle(cv, MARGIN + lw - 20, vy - 6, !!flow.vin, () => flow.toggleVin(), 'repvin');
        }
        const mw = Math.ceil(cv.textWidth('Make QR code', 17, { font: 'bold' })) + 44;
        button(cv, MARGIN + lw - 20 - mw, by, 'Make QR code', () => flow.makeQr(), { filled: true, key: 'repmake' });
        button(cv, MARGIN + 20, by, 'Cancel', close, { key: 'repcancel' });
        // exactly what the link carries, line by line
        const rx = MARGIN + lw + 14, rw = R - rx;
        card(cv, rx, top, rw, hh, 'What will be sent');
        let ly = top + 66;
        cv.text('Title: ' + (b.title || ''), rx + 20, ly, 16, C.text, { font: 'bold', literal: true });
        ly += 28;
        b.lines.forEach((ln) => {
            if (!ln) { ly += 8; return; }
            cv.text(ln, rx + 20, ly, 15, C.soft, { literal: true });
            ly += 21;
        });
        const code = b.qr ? 'QR code: version ' + b.qr.version + ', level ' + b.ecl + ', ' + b.qr.bytes + ' bytes' : '';
        cv.text(code, rx + rw - 20, top + hh - 16, 13, '#8a9bb5', { align: 'right', literal: true });
    } else {
        // the code as big as the page allows: dark on white, whole pixels, the quiet zone of 4 modules inside the white
        // square, whose corners are round (the radius stays inside the quiet zone)
        // (owner 2026-12-02 00:13: on a tall screen the code grew past its column, over the menu and the card): the code
        // keeps to a column as wide as it is tall at most, the card starts after it
        const avail = (cv.w || W) - 2 * MARGIN, qw = Math.min(hh, Math.round(avail * 0.4));
        const q = b.qr, n = q ? q.size + 8 : 1, px = Math.max(2, Math.floor(qw / n)), side = n * px;
        const qx = MARGIN + Math.round((qw - side) / 2), qy = top + Math.round((hh - side) / 2);
        cv.roundRect(qx, qy, side, side, Math.min(18, 3 * px), '#ffffff');
        if (q) QR_().draw(cv, q, qx, qy, px, { light: null });
        const rx = MARGIN + qw + 24, rw = R - rx;
        card(cv, rx, top, rw, hh, 'Send it from your phone');
        let y = top + 52;
        y = stepRow(cv, 1, rx + 20, y, rw - 40, 'Scan the code with your phone camera.');
        y = stepRow(cv, 2, rx + 20, y, rw - 40, 'Sign in to GitHub if it asks. No account? Make a free one at github.com/signup: an email, a password and a user name.');
        y = stepRow(cv, 3, rx + 20, y, rw - 40, 'Check the text, write what happened, and press Submit.');
        wrap(cv, 'The code holds only the link. Nothing is sent until you press Submit on the phone.', 15, rw - 40)
            .forEach((ln, i) => cv.text(ln, rx + 20, y + 6 + i * 21, 15, C.dim, { literal: true }));
        const by = top + hh - 20 - 44;
        if (b.trimmed) cv.text('The log was shortened to fit the code.', rx + 20, by - 14, 15, C.amber, { literal: true });
        const dw = Math.ceil(cv.textWidth('Done', 17, { font: 'bold' })) + 44;
        button(cv, rx + rw - 20 - dw, by, 'Done', close, { filled: true, key: 'repdone' });
        button(cv, rx + 20, by, 'Back', () => flow.back(), { key: 'repback' });
        if (q) cv.text('version ' + q.version + ', level ' + b.ecl, rx + rw - 20 - dw - 20, by + 28, 13, '#8a9bb5', { align: 'right', literal: true });
    }
    if (fade) cv.alpha(1);
}
let qrLib = null;
function QR_() {
    if (!qrLib) { try { qrLib = require('./garage_qr'); } catch (e) { qrLib = require('./qr'); } }
    return qrLib;
}

/**
 * The How to use topic every app adds to its own (owner, 19:41: the README and the apps say that reports speed up
 * development). Its picture: a phone moving over a QR code, its scan line sweeping, then a tick.
 */
const REPORT_TOPIC = {
    title: 'Send a report',
    text: 'Something wrong, or a value missing? Settings, Send a report. First a screen shows every line that goes in: the app and ' +
        'its version, iDrive and firmware, the engine as the app found it, your changed settings and the last warnings and errors ' +
        'of the app. No location, nothing about your phone, and the VIN only if you tick it.\n\nThen a QR code: scan it with your ' +
        'phone camera, sign in to GitHub (free), check the text and press Submit. The car needs no internet and no account, and ' +
        'every report helps us fix things faster.',
    note: 'Nothing is sent until you press Submit on your phone.',
    draw: reportArt,
};
let artCode = null;
function reportArt(cv, x, y, w, h, t) {
    if (!artCode) artCode = QR_().encode('https://github.com/Paget96/Paget96-Garage', { ecl: 'M' });
    const q = artCode, px = 6, side = (q.size + 8) * px, qx = Math.round(x + w * 0.3 - side / 2), qy = Math.round(y + (h - side) / 2);
    cv.roundRect(qx - 6, qy - 6, side + 12, side + 12, 16, '#ffffff');
    QR_().draw(cv, q, qx, qy, px);
    // the phone glides over the code and back, its scan line sweeping; a tick when it has read it
    const cyc = t % 4, k = cyc < 1.6 ? cyc / 1.6 : cyc < 2.6 ? 1 : 1 - (cyc - 2.6) / 1.4, e = k * k * (3 - 2 * k);
    const pw = 150, ph = 270, px0 = x + w * 0.78 - pw / 2, pxx = px0 + (qx + side / 2 - pw / 2 - px0) * e * 0.55, py = y + (h - ph) / 2;
    cv.roundRect(pxx, py, pw, ph, 26, '#1b1e24');
    cv.strokeRoundRect(pxx, py, pw, ph, 26, 3, '#8c94a0');
    cv.roundRect(pxx + 10, py + 30, pw - 20, ph - 60, 12, '#0b0c0f');
    const sy = py + 40 + ((t * 120) % (ph - 80));
    if (cyc < 2.6) cv.line(pxx + 18, sy, pxx + pw - 18, sy, 3, withAlpha(C.accent, 0.9));
    if (cyc >= 1.6 && cyc < 2.6) {
        const cx = pxx + pw / 2, cy = py + ph / 2;
        cv.circle(cx, cy, 34, C.green);
        cv.stroke([[cx - 15, cy + 1], [cx - 4, cy + 12], [cx + 16, cy - 11]], 6, C.dark);
    }
    cv.text('github.com', pxx + pw / 2, py + ph - 12, 13, C.dim, { align: 'center', literal: true });
}

/**
 * The How to use topic every app adds after Send a report: the short version of docs/DATA.md (D70 point 31, Q40). Its
 * picture: the car's values drifting into the head unit and staying there, the internet off to the side, crossed out.
 */
const DATA_TOPIC = {
    title: 'Your data',
    text: 'Everything the app reads or works out stays in its own folder on the head unit: settings, runs, trips, faults ' +
        'and its log. No account, no analytics, no ads, no tracking.\n\nYour position is used only by Datalog\'s lap timer ' +
        'and the HUD\'s Speed limit, kept in the car and never sent. The VIN stays in the car and goes into a report only ' +
        'if you tick it. Only Health (Describe faults) and the HUD (a speed limit map) use the internet, through your ' +
        'phone and only when you ask, and they send nothing about the car.',
    note: 'The whole page: docs/DATA.md on github.com/Paget96/Paget96-Garage.',
    draw: dataArt,
};
function dataArt(cv, x, y, w, h, t) {
    // the art box is wide and low (about 150 px under the panel's top): everything is laid out in a row
    const bh = Math.max(64, Math.min(200, h - 16, (w - 148) / 2)), bw = Math.round(bh * 2), bx = Math.round(x + 24), by = Math.round(y + (h - bh) / 2);
    cv.roundRect(bx, by, bw, bh, 18, withAlpha(C.dark, 0.35));
    cv.strokeRoundRect(bx, by, bw, bh, 18, 2, withAlpha(C.text, 0.4));
    cv.text('HEAD UNIT', bx + 16, by + 24, 13, C.dim, { font: 'bold', spacing: 1, literal: true });
    drawIcon(cv, 'car', bx + bw * 0.64, by + bh * 0.5, bh * 0.72, C.text);
    // five values drift in from the left, one after another, and stay in a row along the box's floor
    const sx = x + 7;
    for (let i = 0; i < 5; i++) {
        const k = Math.max(0, Math.min(1, ((t || 0) % 5 - i * 0.6) / 1.2)), e = k * k * (3 - 2 * k);
        const sy = by + bh * (0.2 + i * 0.15), ex = bx + 24 + i * 22, ey = by + bh - 20;
        cv.circle(sx + (ex - sx) * e, sy + (ey - sy) * e, 6, withAlpha(C.orange, 0.35 + 0.65 * e));
    }
    // the internet, off to the side, crossed out
    const s = bh * 0.42, cx = Math.round((bx + bw + x + w) / 2), cy = Math.round(by + bh * 0.4);
    drawIcon(cv, 'weather', cx, cy, s, C.dim, C.dim);
    cv.line(cx - s * 0.6, cy + s * 0.6, cx + s * 0.6, cy - s * 0.6, 4, C.red);
    cv.text('nothing sent', cx, by + bh - 8, 15, C.dim, { align: 'center', literal: true });
}

/** Tools (tools/carframe.js): draw as the kit's bare placement with our own back column. */
function setBare(b) { look.bare = b; }
module.exports = { scroller, scrollTouch, sliderRow, explain, textAction, pick, pale, litEnd,
    pageProgress: () => pageIn(),
    tile, tileFace, TILE_ART, enter,
    setBare,
    hh, bottom, readRoom, menu, useRail, setSubRail, dialogHold, ctlFace, setRailShown, railShown, railOn: (cv) => !!(look.rail && menuOn(cv)), RAIL, railW, setRailCollapsed, carTop, carWheels, carWithTyres,
    dialog, dialogButton, KEYS, keyPress, keyboard, chevron, setMenu, menuOn, menuTabs, menuSel, menuPick, MENU_EXTRA,
    T, W, H, RW, RH, ZOOM, setZoom, groupMenu, drawIcon, setBack, zoom, layer, unzoom, pw, MARGIN, HEAD_CY, TITLE_CY, CLOCK_CY, CONTENT_TOP, C, STATUS, CREDIT, LINKS, DISPLAY_SETTINGS, DISPLAY_DEFAULTS, SHARED_KEYS, SHARED_SECTION, SHARED_NOTE, APP_HUES, sharedLook, USAGE_ROW, USAGE_NOTE, usageStatsOn,
    setLayout, standard, attach, reportPage, reportButton, logPage, REPORT_TOPIC, DATA_TOPIC, tabTouch, pressOrder,
    demoValue, demoOn, demoSettings, setDemo, isDemoShown, demoTag, infoIcon, demoBadge, pillX, DEMO_MARK, DEMO_TOPIC,
    background, title, clock, tabs, nextTab, header, iconButton, backPill, status, glass, card, stat, cylinders, spark, curve, smoothPts, bar, ring, pill, chart, dualChart,
    setUp, iconFor, settingsSections, fitText, withAlpha, mix, ink, setTheme, sunNight, THEMES, infoTarget, controlTarget, disc, thin, settingsShow, button, segmented, toggle, stepper, setFlat, edges, setSport, isSport, glowLine, watermark, sectionList, textTabs, optionField, fieldWidth, slider, squareButton, rowTile, valueBlock, values, hline, listRow, listBand, settingsPage, boxed, howToUse, infoPopup, openInfo, closeInfo, overlay,
    niceRange, fmtTick, wrap, cutTo, anim, animSet, glide, glowRoundRect, glowArc, glowText,
    liveHead, liveRange, fitRange, glideRange, slotX, phase, phaseStep, rpmFlow, flowRate, turboRate,
    look, osxFace, shiftStep, popupOver, shotRec, SHOT_EXTRA, tint, floorLight, upload: (id) => !!(R && R.upload && R.upload(id)), holds: () => (R && R.holds ? R.holds() : 0), faded, frameSig, frameDue, frameFps, frameAgain, motion, still, frameDrawn, frameWake,
};
