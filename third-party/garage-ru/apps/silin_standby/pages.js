// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * Standby's pages: pure drawing from the values, no car wiring, so the same code draws the head unit's screen
 * and the screenshots on a PC.
 *
 *   draw(cv, v, st, t, act)
 *     v:   the values (main.js live(), or the demo): outside, outsideHist, volts, voltsHist, charge, range, fuelL,
 *          doors, windows, locked, seats, wheel, climate, ac, blower, drives, parked ({ at, km, text } or null), has(key)
 *     st:  { page: 'main' | 'help' | 'settings', tab, topic, settings, status, statusColor, demo, now, menuA, nightP, report (lib/report.js Flow),
 *            noteEdit ({ text } while the parking note's keyboard is open) }
 *     act: { tab(i), help(), settings(), back(), topic(i), set(key, v), wake(), noteOpen(), noteKey(k), noteSave(), noteCancel(), noteRemove() }
 *     t:   seconds, for the illustrations
 *
 * Only what the car reports is drawn: a card, a row or a small value appears once the car has sent it
 * (v.has(key)). Data colours are the fixed ones; C.accent is the chrome only.
 */
function ui() {
    try { return require('./garage_ui'); }              // inside a built app
    catch (e) { return require('../../lib/ui'); }        // in the repo
}
function kit(name) {
    try { return require('./kit/' + name); }
    catch (e) { return require('../../kit/runtime/' + name); }
}
const UI = ui();
const G = kit('gauges');
const A = require('./art');
const M = require('./model');
const TP = require('./tripspage');
const PK = require('./parked');
const E = (function () { try { return require('./garage_engine'); } catch (e) { return require('../../lib/engine'); } })();
const UNITS = (function () { try { return require('./garage_units'); } catch (e) { return require('../../lib/units'); } })();
// the shared Units choice (lib/units.js, T52), set each frame by draw(): values stay metric, only the screen converts
let U = UNITS.of();
const C = UI.C, T = UI.CONTENT_TOP, L = UI.MARGIN, R = UI.W - UI.MARGIN, CW = R - L;
const isNum = M.isNum;
const lit = { literal: true };
const TITLE = 'STANDBY RU';
const TABS = ['Clock', 'Glance', 'Last drive', 'Trips'];

const APP_ROWS = [
    { key: 'clock', label: 'Clock', hint: '24 hours, or 12 with AM and PM', type: 'choice', default: '24',
        options: [['24', '24 h'], ['12', '12 h']] },
    { key: 'night', label: 'Night dimming', hint: 'Auto: the car\'s day and night, else 20:00 to 07:00', type: 'choice', default: 'auto',
        options: [['auto', 'Auto'], ['on', 'On'], ['off', 'Off']] },
    { key: 'nightLook', label: 'Clock at night', hint: 'Quiet: only the time, large and dim on black', type: 'choice', default: 'quiet',
        options: [['quiet', 'Quiet'], ['full', 'As by day']] },
    { key: 'bright', label: 'Brightness at night', hint: 'Of the quiet clock; the screen\'s backlight stays the car\'s', type: 'choice', default: 40,
        options: [[15, '15 %'], [25, '25 %'], [40, '40 %'], [60, '60 %'], [100, '100 %']] },
    { key: 'under', label: 'Under the night clock', hint: 'When the car sends it', type: 'choice', default: 'outside',
        options: [['outside', 'Outside'], ['speed', 'Speed'], ['both', 'Both'], ['none', 'Nothing']] },
    { key: 'secs', label: 'Seconds', hint: 'Colon: it blinks, nothing shifts', type: 'choice', default: 'none',
        options: [['none', 'None'], ['colon', 'Colon'], ['secs', 'Seconds']] },
    { key: 'menuDelay', label: 'Hide the menu after', hint: 'On the Clock page; a tap brings it back', type: 'choice', default: 10,
        options: [[5, '5 s'], [10, '10 s'], [30, '30 s'], [0, 'Never']] },
    { key: 'trips', label: 'Trip book', hint: 'Every drive, kept on this head unit only', type: 'bool', default: true },
    { key: 'parkNote', label: 'Parking note', hint: 'A Parked here card on Glance after each drive', type: 'bool', default: true },
    // steering wheel heating from a favourite button (T329, wheelheat.js): shown only on a car that reports the heating;
    // Off: nothing is sent
    { key: 'openWheel', label: 'When Standby opens', hint: 'Put Standby on a favourite button: one press switches the wheel heating', type: 'choice', default: 'none',
        options: [['none', 'Nothing'], ['toggle', 'Wheel heating on / off'], ['on', 'Wheel heating on']], wheel: true },
    // the one Units choice of every Garage app (lib/units.js, T52)
    UNITS.ROW,
];

/* ---------- the info popups ---------- */

const INFO = {
    clock: { label: 'Clock', title: 'A clock that never moves', draw: A.slotsArt,
        text: 'Every digit sits in a slot as wide as the widest digit, so a new minute only changes the digit and nothing on the screen shifts. The time is the head unit\'s own clock.\n\n' +
            'After a few seconds the menu fades out and only the clock stays. Tap anywhere to bring it back.' },
    outside: { label: 'Outside', title: 'Outside temperature and ice', draw: A.iceArt,
        text: 'The temperature the car measures in the mirror or the front bumper, the one on the dash. In the sun and in slow traffic it reads a few degrees high.\n\n' +
            'From 3 °C down the road can freeze in shade and on bridges even while the air is above zero, so Standby warns from 3 °C; from 0 °C down ice is likely.',
        note: 'The car warns with its own snowflake too; this is the same rule, always in view.' },
    battery: { label: '12 V battery', title: 'The battery that starts the car', draw: A.batteryArt,
        text: 'The voltage of the 12 V battery, from the engine unit\'s battery sensor, read only while this page is shown. Standing with the engine off, 12.4 V and more is healthy; under 12.2 V it needs a charge or a drive. While the engine runs the alternator charges it to about 14 V.\n\n' +
            'The charge in % is the car\'s own figure, when it sends one.' },
    range: { label: 'Range', title: 'How far the tank takes you', draw: A.rangeArt,
        text: 'The range the car computes from the fuel in the tank and your recent consumption, the same as on the dash. The fuel in litres is the tank sender\'s reading.' },
    doors: { label: 'Doors and windows', title: 'Is everything closed?', draw: A.doorsArt,
        text: 'Each door\'s switch as the car reports it, the windows, the sunroof and the central locking when the car sends them. If a door is open, it is named here.' },
    heat: { label: 'Seats and wheel', title: 'Seat and steering wheel heating', draw: A.heatArt,
        text: 'The seat heating level of each front seat (1 to 3), and the steering wheel: a small wheel, orange while its heating is on, grey when off (with its level when the car gives one). As the climate control reports them; a car without wheel heating shows no wheel. Standby only shows them; it never switches anything.' },
    climate: { label: 'Climate', title: 'The climate control', draw: A.climateArt,
        text: 'Whether the climate control is on, the A/C compressor, and the blower level, as the car reports them.' },
    drive: { label: 'This drive', title: 'The drive in numbers', draw: A.driveArt,
        text: 'A drive starts when the car moves and ends when it has stood for 3 minutes. The distance comes from the car\'s speed, added up many times a second. The average is the distance over the time from start to the last moment the car moved.\n\n' +
            'Fuel is the car\'s own trip computer average (trip 1), when the car sends it.' },
    electric: { label: 'Battery', title: 'The high-voltage battery', draw: A.batteryArt,
        text: 'A plug-in hybrid\'s or an electric car\'s battery: its charge, the electric range and, while it charges, the power going in and the time to the charge target. These come from the Paget96 Garage app Electric, when it is installed; Standby asks the car nothing for them.' },
    today: { label: 'Today', title: 'Every drive of the day', draw: A.dayArt,
        text: 'The distance driven today, drive after drive, from midnight. Drives are kept on the head unit, so a restart does not lose them; a new day starts empty.' },
    trips: { label: 'Trips', title: 'Every drive, written down by itself', draw: TP.art,
        text: 'A trip starts when the car moves and ends when it has stood for 3 minutes. The distance is the car\'s speed added up; from 50 km on it is the odometer\'s, when the two agree.\n\nThe litres are what the tank went down by. The car gives whole litres and the level moves on every slope, so they are only about right and shown from 2 litres on. The newest 400 trips are kept, on this head unit only. Settings, Trip book turns it off.' },
    months: { label: 'By month', title: 'How much you drive', draw: TP.art,
        text: 'The distance of each of the last six months, the number of drives and the time at the wheel this month. The consumption comes from the tank, once at least 5 litres were used: with less, a litre up or down would make any figure.' },
    parked: { label: 'Parked here', title: 'Where did I leave the car?', draw: A.doorsArt,
        text: 'After a drive, write where you parked: the level, the spot, the street. Up to 100 characters, typed on the screen. The note is kept with the time and the distance of the drive before it, on this head unit only, and nothing is sent.\n\n' +
            'The card comes once the car has really driven and then stands with the ignition off, or has stood for 3 minutes; never while it is only parked with the climate on. The next drive ends the note.' },
    refuel: { label: 'Since refuelling', title: 'What this tank gives', draw: A.rangeArt,
        text: 'A refuelling is the tank rising by 5 litres or more and staying there for two minutes, so a car parked on a slope does not count as one. From then on: the distance, the litres used and, from 5 litres on, the consumption.' },
};

/* ---------- small helpers ---------- */

const f = (v, d) => (isNum(v) ? v.toFixed(d || 0) : '--');
function hm(min) {
    if (!isNum(min)) return '--';
    const m = Math.round(min);
    return m < 60 ? m + ' min' : Math.floor(m / 60) + ' h ' + (m % 60) + ' min';
}
/** Temperature, distance and speed in the chosen units, with the unit. */
const deg = (c, d) => f(U.temp(c), d) + ' ' + U.tempU;
const dist = (km, d) => f(U.dist(km), d) + ' ' + U.distU;
/** The ice warning's words: the rule is 3 °C, said in the chosen units. */
function iceText(r) { return r && r.level === 'possible' ? 'ice possible from ' + deg(M.ICE_AT) + ' down' : r ? r.text : ''; }
function iceColour(t) { const r = M.iceRisk(t); return !r ? 'dim' : r.level === 'none' ? 'ok' : 'info'; }
/** The 12 V battery's colour by lib/engine.js batteryLevel, the same levels as Health (F69). */
function voltColour(v) { return E.batteryLevel(v) || 'dim'; }

/* ---------- head: the menu that fades on the Clock page ---------- */

const bgAt = (y) => M.mixColour(C.bgTop, C.bgBottom, Math.max(0, Math.min(1, y / (UI.H - 1))));

function head(cv, st, act) {
    UI.background(cv);
    const a = st.tab === 0 && st.menuA != null ? st.menuA : 1, on = a > 0.5;
    // the quiet night clock: the page is dark behind the menu, and as the menu goes the whole screen turns black
    const nq = st.tab === 0 ? nightQ(st) : 0;
    if (nq > 0) blackout(cv, nq * BEHIND);
    UI.tabs(cv, TABS, st.tab, { w: tabsWidth(cv), onSelect: on ? act.tab : null });
    UI.title(cv, TITLE, null, null, { clock: false });
    // the small clock under the name, on the app's own time; in the Standard layout the car's own clock shows instead
    if (UI.clock && !(UI.standard && UI.standard(cv))) UI.clock(cv, UI.MARGIN, UI.CLOCK_CY, st.now);
    UI.header(cv, { status: st.status, statusColor: st.statusColor, demo: !!st.demo, onDemo: on ? act.demoOff : null,
        onHelp: on ? act.help : null, onSettings: on ? act.settings : null });
    // with the side menu (the car's full screen layout): it slides away with the same timing, the clock gets the screen
    const railMode = UI.railOn && UI.railOn(cv);
    if (railMode) UI.setRailShown(st.tab === 0 ? a : 1);
    const dark = nq * (1 - a);
    if (a < 1 && !railMode) {
        // the menu fades: the page's own background laid over it, more and more (works on both render paths)
        const k = 1 - a;
        cv.fillRect(0, 0, UI.W, T - 6, [].concat(rgb(bgAt(50)), [Math.round(255 * k)]));
    }
    if (dark > 0) blackout(cv, dark);
    if (a < 1 && !railMode && a < 0.3 && !quiet(st)) cv.text('tap for menu', R, 44, 15, M.mixColour(bgAt(44), C.dim, (0.3 - a) / 0.3), { align: 'right', literal: true });
    // the demo stays plain with the menu gone (D26): the DEMO badge in the pill's place, on top of the fade
    if (st.demo && (dark > 0 || (a < 1 && !railMode))) UI.demoBadge(cv, UI.pillX(cv), UI.HEAD_CY, true, act.demoOff);
    // a tap brings the menu back (and keeps it while it shows): the whole page when it is gone, the content when not
    if (st.tab === 0 && cv.target && act.wake) {
        const rx = railMode && !on ? -UI.railW() : 0, eh = railMode ? UI.bottom() + 20 : UI.H;
        cv.target(rx, on ? T : 0, UI.W - rx, on ? eh - T : eh, act.wake, 'sbwake', 0);
    }
}
const rgb = (hex) => { const n = parseInt(hex.slice(1), 16); return [n >> 16 & 255, n >> 8 & 255, n & 255]; };
/** Few tabs: the bar hugs them (I18), no arrows or dots. */
function tabsWidth(cv) {
    const w = TABS.reduce((s, x) => s + Math.ceil(cv.textWidth(x, 20, { font: 'bold' })) + 56 + 8, 0) - 8;
    return w + 2 * (6 + 4);
}

/* ---------- Clock ---------- */

const CLOCK_SIZE = 190, CLOCK_BASE = 368, STEPS = 12;
const QUIET_SIZE = 230, QUIET_BASE = 372;      // the night clock: larger, alone on the page
const hex = (c) => (typeof c === 'string' ? c : '#' + c.slice(0, 3).map((n) => Math.round(n).toString(16).padStart(2, '0')).join(''));
const nightStep = (st) => Math.round((st.nightP || 0) * STEPS) / STEPS;
/** The quiet night clock shows: from the middle of the glide, where the day's clock has gone dark. */
const quiet = (st) => st.settings.nightLook !== 'full' && nightStep(st) > 0.5;
const BEHIND = 0.85;                           // how dark the page is at night while the menu shows
const nightQ = (st) => (st.settings.nightLook === 'full' ? 0 : nightStep(st));
/** How black the page under the clock is (0..1): with the night, all of it once the menu is gone. */
const nightDark = (st) => 1 - (1 - nightQ(st) * BEHIND) * (1 - nightQ(st) * (1 - (st.menuA != null ? st.menuA : 1)));
/** Black over the whole screen, the side menu's room and the room below the page too. */
function blackout(cv, k) {
    const x = UI.railOn && UI.railOn(cv) ? -UI.railW() - 40 : 0;
    cv.fillRect(x, 0, UI.W - x + 40, UI.bottom() + 80, [0, 0, 0, Math.round(255 * k)]);
}
let clockDy = 0;     // the clock block moved down to the middle of a taller page (the car's full screen)
/** One glyph of the big clock as a cached layer: the glyph with a soft glow, centred in its slot. */
function digit(cv, ch, x, w, col, size, base) {
    if (ch === ' ') return;
    const pad = 24, lh = size + 2 * pad;
    cv.blit(UI.layer('sbdigit|' + ch + '|' + w + '|' + size + '|' + col, w + 2 * pad, lh, (c) =>
        UI.glowText(c, ch, pad + w / 2, pad + size * 0.82, size, col, { font: 'num', align: 'center' }, 8, 0.8), cv.textScale),
    x - pad, base + clockDy - size * 0.82 - pad);
}
/** The centre of what shows: with the side menu gone the clock moves to the middle of the whole screen. */
const clockCx = (cv) => UI.W / 2 - (UI.railOn && UI.railOn(cv) ? (UI.railW() / 2) * (1 - UI.railShown()) : 0);
/** The time, every digit in its slot, with AM or PM and the seconds beside it; returns the centre. off: the dark colon. */
function bigTime(cv, st, now, size, base, col, small, off) {
    const s = st.settings, tt = M.timeText(now, s.clock), cx = clockCx(cv);
    const sl = M.digitSlots(tt.text, (ch) => cv.textWidth(ch, size, { font: 'num' }), size > 200 ? 6 : 4), x0 = Math.round(cx - sl.w / 2);
    const blink = s.secs === 'colon' && now.getSeconds() % 2 === 1;
    sl.slots.forEach((q) => digit(cv, q.ch, x0 + q.x, Math.round(q.w), q.ch === ':' && blink ? off : col, size, base));
    const sx = x0 + sl.w + 20;
    if (tt.ampm) cv.text(tt.ampm, sx, base + clockDy - (s.secs === 'secs' ? size * 0.52 : 8), 30, small, { font: 'bold', literal: true });
    if (s.secs === 'secs') cv.text(('0' + now.getSeconds()).slice(-2), sx, base + clockDy, Math.round(size * 0.28), small, { font: 'num', literal: true });
    return cx;
}
/** The quiet night clock: the time, and under it what Settings says, in the app's colour on black. */
function pageNight(cv, v, st, now, p) {
    const s = st.settings, ground = M.mixColour(bgAt(300), '#000000', nightDark(st)), k = Math.min(1, (p - 0.5) * 2);
    const full = M.nightFigure(hex(C.accent), s.bright), col = M.mixColour(ground, full, k), sub = col;   // the values under the time as bright as the time: smaller text is never also dimmer (contrast pass 2026-12-10)
    const cx = bigTime(cv, st, now, QUIET_SIZE, QUIET_BASE, col, sub, M.mixColour(ground, full, k * 0.18));
    const items = M.nightLine(s.under, v.has).map((q) => (q === 'speed' ? f(U.speed(v.speed)) + ' ' + U.speedU : deg(v.outside)));
    items.forEach((q, i) => cv.text(q, cx + (i - (items.length - 1) / 2) * 260, QUIET_BASE + 92 + clockDy, 40, sub, { align: 'center', literal: true }));
}

function pageClock(cv, v, st) {
    const now = UI.T.carTime(st.now), p = nightStep(st);
    clockDy = UI.railOn && UI.railOn(cv) ? Math.round((UI.bottom() - 504) / 2) : 0;
    if (quiet(st)) { pageNight(cv, v, st, now, p); return; }
    // at night the clock goes to the app's own colour, dimmer (owner 2026-12-02 00:15: the warm brown did not go with
    // the rest); it follows the accent, so the ambient light's colour too when the theme follows it
    const nightBig = hex(UI.mix(C.accent, '#06162e', 0.38)), nightSmall = hex(UI.mix(C.accent, '#06162e', 0.5));
    // on the way to the quiet clock the day's goes dark first, then the quiet one comes up in its place
    const ground = M.mixColour(bgAt(300), '#000000', nightDark(st)), out = st.settings.nightLook === 'full' ? 0 : Math.min(1, p * 2);
    const tone = (day, night) => (st.settings.nightLook === 'full' ? M.mixColour(hex(day), night, p) : M.mixColour(hex(day), ground, out));
    const big = tone(C.text, nightBig), small = tone(C.dim, nightSmall), val = big;
    const cxs = bigTime(cv, st, now, CLOCK_SIZE, CLOCK_BASE, big, small, M.mixColour(ground, big, 0.18));
    cv.text(M.dateText(now), cxs, 438 + clockDy, 24, small, { align: 'center', literal: true });
    // the small values under the date, only those the car reports
    const items = [];
    if (v.has('outside')) items.push([deg(v.outside), 'outside', M.iceRisk(v.outside) && M.iceRisk(v.outside).level !== 'none' && p < 0.5 ? tone(C.blue, nightBig) : val]);
    if (v.has('volts')) items.push([f(v.volts, 1) + ' V', 'battery', val]);
    else if (v.has('charge')) items.push([f(v.charge, 0) + ' %', 'battery', val]);
    if (v.has('range')) items.push([dist(v.range), 'range', val]);
    if (v.has('electric') && v.electric && isNum(v.electric.soc)) items.push([f(v.electric.soc, 0) + ' %', v.electric.charging ? 'charging' : 'battery charge', val]);
    const gap = 240, xs = cxs - (items.length - 1) * gap / 2;
    items.forEach((it, i) => {
        cv.text(it[0], xs + i * gap, 486 + clockDy, 24, it[2], { font: 'bold', align: 'center', literal: true });
        cv.text(it[1], xs + i * gap, 510 + clockDy, 15, small, { align: 'center', literal: true });
    });
    // the parking note above the time, while the car stands where it was left
    if (v.parked && v.parked.text) {
        // the whole note, never cut: a long one gets a little smaller (100 characters fit at 15)
        const txt = v.parked.text, room = UI.W - 2 * L - 80;
        let size = 20;
        while (size > 15 && cv.textWidth(txt, size, { font: 'bold', verbatim:true }) > room) size--;
        const tw = Math.ceil(cv.textWidth(txt, size, { font: 'bold', verbatim:true })), x0 = Math.round(cxs - (tw + 40) / 2);
        cv.roundRect(x0, 150 + clockDy, 26, 26, 5, tone(PARK_BLUE, nightSmall));
        cv.text('P', x0 + 13, 170 + clockDy, 18, tone('#ffffff', nightBig), { font: 'bold', align: 'center', literal: true });
        cv.text(txt, x0 + 40, 170 + clockDy, size, small, { font: 'bold', literal: true, verbatim:true });
    }
}
const PARK_BLUE = '#1f5fbf';     // the blue of a parking sign

/* ---------- the parking note's keyboard ---------- */

/** One key: a control face with its word, drawn once into a layer as the dialog's buttons are (lib/ui.js dialogButton). */
function noteKey(c, x, y, w, h, word, size, col) {
    c.blit(UI.layer('sbkey|' + word + '|' + w + '|' + h + '|' + size + '|' + col + '|' + C.text, w, h, (k) => {
        UI.ctlFace(k, 0, 0, w, h, 'ctl');
        k.text(word, w / 2, h / 2 + Math.round(size * 0.36), size, col, { font: 'label', align: 'center', literal: true, verbatim: true });
    }, c.textScale), x, y);
}
/**
 * The dialog to write the note in: the field with its count, the keys (digits, letters, a dash, space, delete), and
 * Remove the note, Cancel and Save. Every key is a touch target and a controller stop, in reading order.
 * e = { text } (st.noteEdit), act: noteKey(key), noteSave(), noteCancel(), noteRemove().
 */
function noteDialog(e, act) {
    return {
        label: 'Parked here', title: '', w: 940, h: 440,
        body: (c, x, y, w) => {
            const fy = y - 30, lit2 = { font: 'label', literal: true, verbatim:true };
            UI.ctlFace(c, x, fy, w, 52, 'field');
            // Keep the caret and counter visible even with 100 wide Cyrillic letters.
            let tsize = 24;
            while (tsize > 13 && c.textWidth(e.text, tsize, lit2) > w - 130) tsize--;
            let visible = e.text;
            while (visible.length && c.textWidth(visible, tsize, lit2) > w - 130) visible = visible.slice(1);
            const tw = c.textWidth(visible, tsize, lit2);
            if (e.text) c.text(visible, x + 18, fy + 26 + Math.round(tsize * 0.38), tsize, C.text, lit2);
            else c.text('The level, the spot, the street', x + 22, fy + 34, 20, C.dim, {font:'label'});
            c.fillRect(x + (e.text ? 20 + tw : 18), fy + 12, 2, 28, C.accent);
            c.text(e.text.length + ' / ' + PK.MAX, x + w - 16, fy + 33, 16, C.dim, { font: 'label', align: 'right', literal: true });
            const kw = Math.floor((w - 11 * 6) / 12), kh = 44, key = (kx, ky, kwid, word, k, size, col) => {
                noteKey(c, kx, ky, kwid, kh, word, size, col);
                if (c.target && act.noteKey) c.target(kx, ky, kwid, kh, () => act.noteKey(k), 'sbkey|' + k, 8);
            };
            const rows = e.latin ? PK.LATIN : PK.KEYS;
            rows.forEach((row, r) => {
                const ky = fy + 66 + r * (kh + 6);
                const cols = row.length + (r === 0 ? 1 : 0);
                let rx = x + Math.floor((w - (cols * (kw + 6) - 6)) / 2);
                if (r === 0) {
                    key(rx, ky, kw, e.latin ? 'РУС' : 'ABC', 'layout', 18, C.soft);
                    rx += kw + 6;
                }
                const last = r === rows.length - 1;
                if (last) key(x, ky, rx - x - 6, 'Пробел', 'space', 16, C.soft);
                row.split('').forEach((ch, k) => key(rx + k * (kw + 6), ky, kw, ch, ch, 20, C.text));
                if (last) {
                    const dx = rx + row.length * (kw + 6);
                    key(dx, ky, x + w - dx, 'Стереть', 'delete', 16, C.soft);
                }
            });
        },
        buttons: [{ label: 'Remove the note', kind: 'bad', run: act.noteRemove }, { label: 'Cancel', run: act.noteCancel }, { label: 'Save', kind: 'primary', run: act.noteSave }],
    };
}

/* ---------- Glance ---------- */

/** A card that says a word or two instead of a number: big bold text, a coloured line under it. */
function wordCard(cv, x, y, w, h, label, big, sub, color, info, extra) {
    UI.card(cv, x, y, w, h, label, { info: info });
    cv.text(big, x + 20, y + 88, 44, C.text, { font: 'bold', literal: true });
    if (extra) extra(cv, x, y, w, h);
    if (sub) cv.text(sub, x + 20, y + h - 13, 15, UI.STATUS[color] || color || C.dim, lit);
}
/** Level bars of one seat: three short pills, filled up to its level. */
function seatBars(cv, x, y, lvl, name) {
    for (let k = 0; k < 3; k++) UI.bar(cv, x + k * 34, y, 28, 10, k < (lvl || 0) ? 1 : 0, 'accent', 'sb|' + name + k);
    cv.text(name, x, y + 30, 14, C.dim, lit);
}

/**
 * The steering wheel heating (owner, 2026-11-26 20:29: "Ne pokazuje volan samo pise dole"): a small round wheel,
 * orange when on, grey when off, its level under it when the car gives one, else on / off.
 */
function wheelGlyph(cv, cx, cy, on, lvl) {
    const c = on ? C.orange : C.dim, r = 15;
    cv.arc(cx, cy, r - 2.5, r + 2.5, 0, 360, c);
    cv.circle(cx, cy, 4.5, c);
    [90, 210, 330].forEach((a) => {
        const rad = a * Math.PI / 180;
        cv.line(cx + 5 * Math.cos(rad), cy + 5 * Math.sin(rad), cx + (r - 2) * Math.cos(rad), cy + (r - 2) * Math.sin(rad), 4, c);
    });
    const word = isNum(lvl) ? (lvl ? 'wheel ' + lvl : 'wheel off') : 'wheel';
    cv.text(word, cx, cy + 37, 14, on ? C.orange : C.dim, { align: 'center', literal: true });
}

/** text on lines no wider than w: at word breaks, and a word longer than a line broken where it must. */
function noteLines(cv, text, size, w) {
    const o = { font: 'bold', verbatim:true }, lines = [];
    let cur = '';
    String(text).split(' ').forEach((wd) => {
        const next = cur ? cur + ' ' + wd : wd;
        if (cv.textWidth(next, size, o) <= w) { cur = next; return; }
        if (cur) lines.push(cur);
        cur = '';
        for (let i = 0; i < wd.length; i++) {
            if (cur && cv.textWidth(cur + wd[i], size, o) > w) { lines.push(cur); cur = ''; }
            cur += wd[i];
        }
    });
    if (cur) lines.push(cur);
    return lines;
}
/** The size that shows the whole note in w by h: 22 down to 13, so even 100 characters on the narrowest card. */
function noteFit(cv, text, w, h) {
    let size = 22, lines = noteLines(cv, text, size, w);
    while (size > 13 && lines.length * Math.round(size * 1.25) > h) { size--; lines = noteLines(cv, text, size, w); }
    return { size: size, lh: Math.round(size * 1.25), lines: lines };
}

/** The cards this car can fill, in a fixed order. act: the Parked here card's Write button; clock: '24' or '12'. */
function glanceCards(v, act, clock) {
    const out = [];
    if (v.has('outside')) {
        const r = M.iceRisk(v.outside);
        // the colour and the warning go by the real °C; the number, its chart and the words follow Units
        out.push({ kind: 'stat', g: { label: 'Outside', value: U.temp(v.outside), decimals: 0, unit: U.tempU, sub: iceText(r), color: iceColour(v.outside),
            history: U.imperial && v.outsideHist ? v.outsideHist.map(U.temp) : v.outsideHist, minSpan: 2, spanLabel: '-10 min', seq: v.histSeq, slots: 60, every: 10000, info: INFO.outside } });
    }
    if (v.has('volts')) {
        out.push({ kind: 'stat', g: { label: '12 V battery', value: v.volts, decimals: 1, unit: 'V', color: voltColour(v.volts),
            sub: ({ ok: 'healthy', warm: 'getting low', bad: 'low, charge it' }[E.batteryLevel(v.volts)] || '') + (v.has('charge') ? ', charge ' + f(v.charge) + ' %' : ''),
            history: v.voltsHist, minSpan: 2, spanLabel: '-10 min', seq: v.histSeq, slots: 60, every: 10000, info: INFO.battery } });
    } else if (v.has('charge')) {
        out.push({ kind: 'stat', g: { label: '12 V battery', value: v.charge, unit: '%', sub: 'the car\'s own charge figure', color: v.charge >= 70 ? 'ok' : 'warm', info: INFO.battery } });
    }
    // a range warning per drive type (F69): under 60 km with a tank, under 50 km on an electric car (lib/engine.js)
    const el = v.has('electric') && v.electric && isNum(v.electric.soc) ? v.electric : null, warnKm = E.rangeWarnKm(el ? el.kind : null);
    if (v.has('range')) out.push({ kind: 'stat', g: { label: 'Range', value: U.dist(v.range), unit: U.distU, sub: v.has('fuelL') ? 'fuel ' + f(v.fuelL) + ' l' : 'the car\'s own estimate', color: v.range < warnKm ? 'warm' : 'ok', info: INFO.range } });
    // the high-voltage battery (from the Electric app): charge, electric range, charging
    if (el) {
        const sub = el.charging ? 'charging' + (isNum(el.kw) ? ' ' + f(Math.abs(el.kw), 1) + ' kW' : '') + (isNum(el.eta) ? ', ' + hm(el.eta) + ' to ' + (el.target || 80) + ' %' : '')
            : el.kind === 'phev' && isNum(el.range) ? 'electric range ' + dist(el.range) : 'not charging';
        out.push({ kind: 'stat', g: { label: el.kind === 'phev' ? 'Hybrid battery' : 'Battery', value: el.soc, unit: '%', sub: sub, color: el.charging ? 'ok' : el.soc < 20 ? 'warm' : 'ok', info: INFO.electric } });
    }
    if (v.has('doors')) {
        const open = (v.doors || []).slice();
        if (v.has('hood') && v.hood) open.push('bonnet');
        if (v.has('trunk') && v.trunk) open.push('boot');
        if (v.has('roof') && v.roof) open.push('sunroof');
        if (v.windows && v.windows.open) open.push(v.windows.open === 1 ? 'a window' : v.windows.open + ' windows');
        const big = !open.length ? 'all closed' : open.length === 1 ? open[0] + ' open' : open.length + ' open';
        const sub = open.length > 1 ? open.join(', ') : v.locked === true ? 'locked' : v.locked === false ? 'unlocked' : '';
        out.push({ kind: 'word', label: v.windows ? 'Doors and windows' : 'Doors', big: big, sub: sub, color: open.length ? 'warm' : v.locked === false ? 'warm' : 'ok', info: INFO.doors,
            // the car from above, as in the help: open doors, bonnet and boot swung out in amber (owner, 2026-11-27 00:00)
            extra: (cv, x, y, w, h) => { const hh = (h || 180) - 64, k = Math.min(0.62, hh / 310); A.carState(cv, x + w - 40 - 64 * k, y + 54 + hh / 2, k,
                { doors: v.doors || [], hood: v.has('hood') ? v.hood : null, trunk: v.has('trunk') ? v.trunk : null }); } });
    }
    if (v.has('seats') || v.has('wheel')) {
        const s = v.seats || {}, parts = [];
        if (isNum(s.DR)) parts.push('driver ' + (s.DR || 'off'));
        if (isNum(s.PS)) parts.push('passenger ' + (s.PS || 'off'));
        const wl = v.has('wheelLevel') && isNum(v.wheelLevel) ? v.wheelLevel : null;
        if (v.has('wheel')) parts.push('wheel ' + (wl ? wl : v.wheel ? 'on' : 'off'));
        const anyOn = (s.DR || 0) + (s.PS || 0) > 0 || v.wheel;
        out.push({ kind: 'word', label: v.has('seats') ? 'Seats and wheel' : 'Steering wheel', big: anyOn ? 'heating' : 'off', sub: parts.join(', '), color: anyOn ? 'accent' : 'dim', info: INFO.heat,
            extra: (cv, x, y, w) => {
                // right aligned: the seats' bars, then the wheel (only what the car reports)
                const seats = (isNum(s.DR) ? 1 : 0) + (isNum(s.PS) ? 1 : 0), wheel = v.has('wheel');
                const need = (seats ? seats * 118 - 22 : 0) + (wheel ? (seats ? 24 : 0) + 40 : 0);
                // beside the big word where the card is wide, else on a row under it
                const under = w - 40 - need < 190, gy = under ? y + 112 : y + 64;
                let bx = under ? x + 22 : x + w - 36 - need;
                if (isNum(s.DR)) { seatBars(cv, bx, gy, s.DR, 'driver'); bx += 118; }
                if (isNum(s.PS)) { seatBars(cv, bx, gy, s.PS, 'passenger'); bx += 118; }
                if (wheel) wheelGlyph(cv, bx + (seats ? 2 : 0) + 20, gy + 5, !!v.wheel || !!wl, wl);
            } });
    }
    if (v.parked) {
        const pk = v.parked, empty = !pk.text, label = empty ? 'Write' : 'Edit';
        out.push({ kind: 'word', label: 'Parked here', big: '', sub: M.shortTime(pk.at, clock || '24') + ', after ' + dist(pk.km, 1), color: 'dim', info: INFO.parked,
            extra: (cv, x, y, w, h) => {
                h = h || 180;
                // the blue P sign, then the whole note (smaller when long, never cut) or the question; Write or Edit under it
                cv.roundRect(x + 20, y + 54, 40, 40, 8, PARK_BLUE);
                cv.text('P', x + 40, y + 85, 28, '#ffffff', { font: 'bold', align: 'center', literal: true });
                const tw = w - 96, room = h - 54 - 68, fit = noteFit(cv, empty ? kit('i18n').t('Where did you park?') : pk.text, tw, room);
                fit.lines.forEach((ln, i) => cv.text(ln, x + 76, y + 54 + fit.size + i * fit.lh, fit.size, empty ? C.dim : C.text, { font: 'bold', literal: true, verbatim:true }));
                const bw = Math.ceil(cv.textWidth(label, 17, { font: 'label' })) + 48;
                UI.button(cv, x + w - 20 - bw, y + h - 62, label, act && act.noteOpen ? act.noteOpen : null, { key: 'sbpark' });
            } });
    }
    if (v.has('climate')) {
        const parts = [];
        if (v.ac === true || v.ac === false) parts.push('A/C ' + (v.ac ? 'on' : 'off'));
        if (isNum(v.blower)) parts.push('fan ' + v.blower);
        out.push({ kind: 'word', label: 'Climate', big: v.climate ? 'on' : 'off', sub: parts.join(', '), color: v.climate ? 'ok' : 'dim', info: INFO.climate });
    }
    return out;
}

function pageGlance(cv, v, st, act) {
    const cards = glanceCards(v, act, st && st.settings ? st.settings.clock : '24');
    if (!cards.length) {
        UI.card(cv, L, T, CW, UI.hh());
        cv.text('Waiting for the car', UI.W / 2, T + 190, 30, C.dim, { font: 'bold', align: 'center', literal: true });
        cv.text('Cards appear as the car sends their values.', UI.W / 2, T + 228, 16, C.dim, { align: 'center', literal: true });
        return;
    }
    // seven cards (a hybrid's battery beside the six): four across, still two rows
    const per = cards.length > 6 ? 4 : 3, cols = Math.min(per, cards.length), rows = Math.ceil(cards.length / per), gap = 14;
    const cw = Math.floor((CW - (cols - 1) * gap) / cols), ch = rows === 1 ? Math.floor(UI.hh() / 2) - 7 : Math.floor((UI.hh() - gap) / 2);
    cards.forEach((c, i) => {
        const x = L + (i % cols) * (cw + gap), y = T + Math.floor(i / cols) * (ch + gap);
        if (c.kind === 'stat') UI.stat(cv, x, y, cw, ch, c.g);
        else wordCard(cv, x, y, cw, ch, c.label, c.big, c.sub, c.color, c.info, c.extra);
    });
}

/* ---------- Last drive ---------- */

function pageDrive(cv, v, st) {
    const d = v.drives, now = st.now, s = d ? d.summary(now) : null, day = d ? d.day(now) : null;
    const lw = UI.pw(760);
    UI.card(cv, L, T, lw, UI.hh(), s && s.live ? 'This drive' : 'Last drive', { info: INFO.drive });
    if (!s) {
        cv.text('No drive yet today', L + lw / 2, T + 190, 30, C.dim, { font: 'bold', align: 'center', literal: true });
        cv.text('It starts by itself when the car moves.', L + lw / 2, T + 226, 16, C.dim, { align: 'center', literal: true });
    } else {
        const rows = [['Distance', dist(s.km, 1)], ['Time', hm(s.min)]];
        if (isNum(s.avg)) rows.push(['Average', f(U.speed(s.avg), 0) + ' ' + U.speedU]);
        if (isNum(s.fuel)) rows.push(['Fuel (trip computer)', f(s.fuel, 1) + ' l/100 km']);
        if (isNum(s.lo)) { const lo = U.temp(s.lo), hi = U.temp(s.hi); rows.push(['Outside', Math.round(lo) === Math.round(hi) ? deg(s.lo) : f(lo) + ' to ' + deg(s.hi)]); }
        rows.push(['Started', M.shortTime(s.start, st.settings.clock) + (s.live ? ', still going' : '')]);
        rows.forEach((r, i) => {
            const y = T + 76 + i * 52;
            cv.text(r[0], L + 20, y, 18, C.dim, lit);
            cv.text(r[1], L + lw - 20, y, 22, C.text, { font: 'bold', align: 'right', literal: true });
            if (i < rows.length - 1) cv.fillRect(L + 20, y + 22, lw - 40, 1, C.hair);
        });
    }
    const rx = L + lw + 14, rw = R - rx;
    if (!day || !day.n) {
        UI.card(cv, rx, T, rw, UI.hh(), 'Today', { info: INFO.today });
        cv.text('Nothing driven today', rx + rw / 2, T + 200, 22, C.dim, { font: 'bold', align: 'center', literal: true });
        return;
    }
    // the chart: km so far today, on even steps from the first drive's hour to the next hour after now
    const h0 = UI.T.carTime(day.pts[0][0]); h0.setMinutes(0, 0, 0);    // the car's hour (the head unit keeps UTC)
    const t0 = UI.T.fromCar(h0.getTime()), hrs = Math.max(4, Math.ceil((now - t0) / 3600000 / 4) * 4), t1 = t0 + hrs * 3600000, N = 181;
    const vals = [];
    for (let i = 0; i < N; i++) {
        const t = t0 + (t1 - t0) * i / (N - 1);
        let km = null;
        if (t <= now + 60000) {
            km = 0;
            for (let k = 0; k < day.pts.length && day.pts[k][0] <= t; k++) km = day.pts[k][1];
        }
        vals.push(U.dist(km));
    }
    const nl = 5, xl = [];
    for (let i = 0; i < nl; i++) xl.push(M.shortTime(t0 + (t1 - t0) * i / (nl - 1), st.settings.clock));
    UI.chart(cv, rx, T, rw, UI.hh() - 40, [{ values: vals, color: 'accent' }], { label: 'Today', info: INFO.today, min: 0, max: Math.max(5, U.dist(day.km) * 1.15), yUnit: U.distU, xLabels: xl });
    cv.text(day.n + (day.n === 1 ? ' drive, ' : ' drives, ') + dist(day.km, 1) + ', ' + hm(day.min), rx + 20, T + UI.hh() - 14, 17, C.text, lit);   // under the chart, which ends 40 above the card's bottom
}

/* ---------- Trips ---------- */

function pageTrips(cv, v, st) {
    TP.draw(cv, v, st, { x0: L, x1: R, y: T, h: UI.hh(), U: U, hm: hm, carTime: UI.T.carTime, time: (ms) => M.shortTime(ms, st.settings.clock),
        info: { list: INFO.trips, month: INFO.months, fuel: INFO.refuel } });
}

/* ---------- How to use ---------- */

const TOPICS = [
    { title: 'The clock', draw: A.slotsArt,
        text: 'Standby is a calm screen for waiting in the car and for night drives. The big clock keeps every digit in its own slot, so nothing on the screen moves when a minute passes.\n\n' +
            'Under it: the date, and the outside temperature, the 12 V battery and the range, each when your car reports it.' },
    { title: 'The menu fades', draw: A.menuArt,
        text: 'On the Clock page the menu on the left slides away after a few seconds (Settings: Hide the menu after). Tap anywhere and it is back.' },
    { title: 'Night', draw: A.nightArt,
        text: 'At night the clock turns to the app\'s own colour, dim, so it does not dazzle; with Follow ambient lighting on, that is the colour of the light in your cabin. Auto follows the car\'s own day and night (when it turns its screens dark); a car that does not say uses 20:00 to 07:00. Night dimming can also be always on or off.' },
    { title: 'The quiet night clock', draw: A.brightArt,
        text: 'At night only the time stays, large on black, with the outside temperature, your speed, both or nothing under it. Its brightness goes down to 15 %, so the screen stops lighting up the cabin; the screen\'s own backlight stays as the car sets it.\n\nSettings, Clock at night, As by day: the date and the small values stay at night too.' },
    { title: 'Seconds', draw: A.colonArt,
        text: 'Small seconds beside the time, a colon that blinks, or neither. With the colon only its colour changes; the hours and the minutes keep their places.' },
    { title: 'Glance', draw: A.iceArt,
        text: 'The car at a glance: outside with the ice warning (from 3 °C down), the 12 V battery, range, doors and windows, seat and wheel heating, and the climate. A card shows only when your car reports its value.' },
    { title: 'Last drive', draw: A.dayArt,
        text: 'This drive (or the last one): distance, time, average, fuel and the outside temperature on the way. Today: every drive of the day on one line, kept across restarts.' },
    { title: 'Trips', draw: TP.art,
        text: 'A trip book that writes itself: every drive with its distance, time and fuel, the last six months, and what you drove since you last refuelled. It is kept on this head unit only and can be turned off in Settings.' },
    { title: 'Where I parked', draw: A.doorsArt,
        text: 'After a drive, Glance shows a Parked here card. Tap Write and type the level or the spot on the screen\'s keyboard. Back at the car, the Clock shows the note above the time until you drive off.\n\n' +
            'Kept on this head unit only, nothing is sent. Settings, Parking note turns the card off.' },
    { title: 'Wheel heating button', draw: A.heatArt,
        text: 'On a car that has steering wheel heating, Settings, When Standby opens can switch it: put Standby on one of the car\'s favourite buttons, and one press opens Standby and switches the heating on and off (or only on). Made for a heated wheel without its own switch.\n\n' +
            'It sends one request through the head unit\'s own climate service, else the wheel\'s own, and shows for a few seconds what the car says. Nothing is sent while the setting is Nothing, the default.' },
    { title: 'Read only', draw: A.doorsArt,
        text: 'Standby only reads, except the wheel heating button above, which is off until you set it. The 12 V voltage is read from the engine unit\'s battery sensor only while the Clock or Glance page is on the screen; everything else is what the car already broadcasts.' },
    UI.DEMO_TOPIC,
];

// How to use: Standby's topics, then Send a report (the same in every app)
const HELP_TOPICS = TOPICS.concat([UI.REPORT_TOPIC, UI.DATA_TOPIC]);

const PAGES = [pageClock, pageGlance, pageDrive, pageTrips];

function draw(cv, v, st, t, act) {
    U = UNITS.of((st.settings || {}).units);
    if (st.page === 'help') {
        UI.howToUse(cv, HELP_TOPICS, st.topic || 0, t, { title: TITLE, onSelect: act.topic, onBack: act.back, onSettings: act.settings });
    } else if (st.page === 'settings' && st.report && st.report.active()) {
        UI.reportPage(cv, st.report, t, { title: TITLE, onHelp: () => { st.report.close(); act.help(); } });
    } else if (st.page === 'settings') {
        UI.settingsPage(cv, (st.demo ? [E.DEMO_ROW] : []).concat(APP_ROWS.filter((r) => !r.wheel || st.hasWheel)), st.settings, act.set, { title: TITLE, appLabel: 'Standby RU', onBack: act.back, onHelp: act.help,
            onReport: st.report ? () => st.report.open() : null, onLog: st.report ? () => st.report.openLog() : null });
    } else {
        head(cv, st, act);
        PAGES[st.tab || 0](cv, v, st, act);
    }
    // the parking note's keyboard over the page; null once closed, so it fades out
    UI.dialogHold(cv, 'sbnote', st.page === 'main' && st.noteEdit ? noteDialog(st.noteEdit, act) : null, t);
    UI.overlay(cv, t);
}

/** What a press of the favourite button did to the wheel heating (wheelheat.js), for a few seconds over the page. */
function wheelNote(cv, msg, a) {
    const size = 18, w = Math.ceil(cv.textWidth(msg.text, size, { font: 'bold' })) + 64, h = 56;
    const x = Math.round((UI.W - w) / 2), y = UI.H - h - 40;
    if (cv.alpha) cv.alpha(a);
    cv.roundRect(x, y, w, h, h / 2, C.glassFill);
    cv.circle(x + 30, y + h / 2, 6, msg.ok ? C.green : C.amber);
    cv.text(msg.text, x + 46, y + h / 2 + 6, size, C.text, { font: 'bold', literal: true });
    if (cv.alpha) cv.alpha(1);
}

/** Every setting's default: the Display block and Standby's own rows. */
const DEFAULTS = {};
UI.DISPLAY_SETTINGS.concat(APP_ROWS, [E.DEMO_ROW]).forEach((r) => { DEFAULTS[r.key] = r.default; });

module.exports = { draw, wheelNote, TABS, TOPICS, APP_ROWS, INFO, PAGES, DEFAULTS, glanceCards, TITLE };
