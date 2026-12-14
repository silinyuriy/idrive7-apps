// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * Electric's pages: pure drawing from the state, no car wiring, so the same code draws the head unit's screen, the
 * screenshots and the tests.
 *
 *   draw(cv, S, V, t, A)
 *     S: { kind, demo, status, now, settings, v (values), est (range), kpp, newKwh, reserve, charge (shown), log,
 *          totals, energy (this drive), drives (model Drives), kwHist, bands, sohHist, raws, report, has(key) }
 *     V: { page: 'main' | 'help' | 'settings', tab, topic }
 *     A: { tab(i), help(), settings(), back(), topic(i), set(key, v), demoOff() }
 *   tabsFor(S): the pages this car has; sample(now, kind, demo): a whole state from the demo (shots, tests)
 *
 * Only what the car reports is drawn (S.has(key)); a car that answered nothing yet shows WAIT and empty cards. Data
 * colours are the fixed ones (green, amber, red, orange, blue); C.accent is the chrome only.
 */
function need(local, repo) {
    try { return require(local); } catch (e) { if (e.code !== 'MODULE_NOT_FOUND') throw e; return require(repo); }
}
const UI = need('./garage_ui', '../../lib/ui');
const E = need('./garage_engine', '../../lib/engine');
const M = require('./model');
const A = require('./art');
const A_ART_SET = A.setUnits;   // draw() has its own A (the actions)
const C = UI.C;
const isNum = M.isNum;
const lit = { literal: true };
const TITLE = 'ELECTRIC RU';
const L = () => UI.MARGIN, Rr = () => UI.W - UI.MARGIN, T = () => UI.CONTENT_TOP;
const UNITS = need('./garage_units', '../../lib/units');
// the shared Units choice (lib/units.js, T52), set each frame by draw(): values stay metric, only the screen converts
let U = UNITS.of();
const f = (v, d) => (isNum(v) ? v.toFixed(d || 0) : '--');
const KM = (v) => (isNum(v) ? Math.round(U.dist(v)) + ' ' + U.distU : '--');
/** A distance, a temperature and a speed in the chosen units, with the unit (temperatures and speeds rounded). */
const dist = (km, d) => f(U.dist(km), d) + ' ' + U.distU;
const deg = (c) => f(U.temp(c)) + ' ' + U.tempU;
const kmh = (k) => (isNum(k) ? String(Math.round(U.speed(k))) : '');
function hm(min) {
    if (!isNum(min)) return '--';
    const m = Math.max(0, Math.round(min));
    return m < 60 ? m + ' min' : Math.floor(m / 60) + ' h ' + (m % 60) + ' min';
}
function ago(ms) {
    if (!isNum(ms)) return '';
    return ms < 3600000 ? Math.max(1, Math.round(ms / 60000)) + ' min ago' : ms < 172800000 ? Math.round(ms / 3600000) + ' h ago' : Math.round(ms / 86400000) + ' days ago';
}
const money = (v) => (isNum(v) ? v.toFixed(2) : '--');
const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
function dateText(t) { const d = UI.T.carTime(t); return DAY_NAMES[d.getDay()] + ' ' + d.getDate() + '.' + (d.getMonth() + 1) + '.'; }

/* ---------- the pages a car has ---------- */

const PAGES = {
    phev: ['Range', 'Drives', 'Efficiency', 'Energy', 'Battery', 'Charges'],
    bev: ['Range', 'Drives', 'Efficiency', 'Energy', 'Battery', 'Charges'],
    mhev: ['48 V'],
    none: ['This car'],
    unknown: ['Range'],
};
function tabsFor(S) {
    const base = (PAGES[S.kind] || PAGES.unknown).slice();
    if (S.settings && S.settings.readings && S.kind !== 'unknown') base.push('Readings');
    return base;
}

/* ---------- settings ---------- */

const PRICE_STEPS = [0, 0.05, 0.08, 0.1, 0.12, 0.15, 0.18, 0.2, 0.22, 0.25, 0.28, 0.3, 0.35, 0.4, 0.45, 0.5, 0.6, 0.7];
const FUEL_STEPS = [0.8, 1.0, 1.2, 1.4, 1.5, 1.6, 1.7, 1.8, 1.9, 2.0, 2.2, 2.5];
const APP_ROWS = [
    { key: 'drive', label: 'Drive system', hint: 'Auto: found from the car\'s answers', type: 'choice', default: 'auto',
        options: [['auto', 'Auto'], ['phev', 'Plug-in hybrid'], ['bev', 'Electric'], ['48v', '48 V mild hybrid'], ['none', 'None']] },
    { key: 'newKwh', label: 'Battery when new (hybrid)', hint: 'Gross size: 12 for a 330e, 24 for an X5 45e', type: 'number', default: 12,
        steps: [7.6, 9.2, 10.4, 11.2, 12, 14.1, 17.7, 19.4, 24, 25.7], decimals: 1, unit: 'kWh' },
    { key: 'newKwhEv', label: 'Battery when new (electric)', hint: 'Usable size, as the maker gives it', type: 'number', default: 81,
        steps: [28.9, 42.2, 64.7, 66, 70, 74, 80.7, 81, 81.2, 101.7, 105.2], decimals: 1, unit: 'kWh' },
    { key: 'range20', label: 'Range when full at 20 °C', hint: 'A hybrid\'s, until it has learned your driving', type: 'number', default: 50,
        steps: [30, 35, 40, 45, 50, 55, 60, 65, 70, 80, 90, 100], unit: 'km' },
    { key: 'reserve', label: 'Engine starts at', hint: 'Auto: learned from the engine starts', type: 'choice', default: 'auto',
        options: [['auto', 'Auto'], ['0', '0 %'], ['5', '5 %'], ['8', '8 %'], ['10', '10 %'], ['12', '12 %'], ['15', '15 %']] },
    // a plug-in hybrid's only (rowsFor); they change the car's driving mode (modes.js)
    { key: 'bcStart', label: 'Battery Control at every start', hint: 'Keeps the charge at the target set in the car\'s menu', type: 'bool', default: false, only: 'phev' },
    { key: 'lowMode', label: 'Sport at a low charge', hint: 'Once per drive, from Hybrid or Electric', type: 'choice', default: 'off', only: 'phev',
        options: [['off', 'Off'], ['sport', 'Sport'], ['sportInd', 'Individual'], ['sportPlus', 'Sport+']] },
    { key: 'lowAt', label: 'Low charge is', hint: 'Sport comes on at this charge', type: 'number', default: 20, steps: [10, 15, 20, 25, 30, 40, 50], unit: '%', only: 'phev' },
    { key: 'evReserve', label: 'Electric range counts to', hint: 'An electric car\'s range ends at this charge', type: 'choice', default: '0',
        options: [['0', '0 %'], ['5', '5 %'], ['10', '10 %'], ['15', '15 %'], ['20', '20 %']] },
    { key: 'target', label: 'Charge target', hint: 'Time to this charge while charging', type: 'choice', default: '80',
        options: [['80', '80 %'], ['90', '90 %'], ['100', '100 %']] },
    { key: 'price', label: 'Electricity price', hint: 'Per kWh, for the cost of charges and drives', type: 'number', default: 0.25, steps: PRICE_STEPS, decimals: 2, unit: '/kWh' },
    { key: 'fuelPrice', label: 'Fuel price', hint: 'Per litre, or per gallon in Imperial, for the cost of a hybrid\'s drives', type: 'number', default: 1.6, steps: FUEL_STEPS, decimals: 2, unit: '/l',
        measure: 'perVol' },
    { key: 'readings', label: 'Readings page', hint: 'The battery unit\'s raw replies, to check a car', type: 'bool', default: false },
    // the one Units choice of every Garage app (lib/units.js, T52)
    UNITS.ROW,
];
/** The rows this car can use. */
const rowsFor = (S) => APP_ROWS.filter((r) => !r.only || r.only === S.kind);
const DEFAULTS = {};
UI.DISPLAY_SETTINGS.concat(APP_ROWS, [E.DEMO_ROW]).forEach((r) => { DEFAULTS[r.key] = r.default; });
DEFAULTS.demoCar = 'phev';
// the demo car of this app: only the three that have a battery to show
const DEMO_ROW = Object.assign({}, E.DEMO_ROW, { default: 'phev', options: [['phev', 'PHEV'], ['ev', 'EV'], ['mhev', '48 V hybrid']] });

/* ---------- info popups ---------- */

const INFO = {
    charge: { label: 'Charge', title: 'The high-voltage battery\'s charge', draw: A.packArt,
        text: 'The charge as the battery\'s own control unit reports it. A plug-in hybrid starts its engine near the bottom (the amber mark): only the charge above that point is electric range. Below about 11 % the car holds the charge itself and drives as a hybrid.' },
    range: { label: 'Electric range', title: 'How far on electricity', draw: A.rangeArt,
        text: 'The charge you can use, divided by what this car uses: per km for driving, learned from your own electric driving at each speed (town costs less per km than the motorway), plus what the climate and the car\'s electrics take per hour.\n\nUntil it has learned, the range comes from the outside temperature and shows its spread: a cold battery and the heating give less.' },
    climate: { label: 'Climate', title: 'Heating and A/C cost range', draw: A.climateArt,
        text: 'The climate\'s draw in kW, learned per outside temperature while standing or creeping with the engine off, and while driving. It costs range by the hour, so more of it in slow traffic. Switched off, only the car\'s own electrics draw (about 0.3 kW). Seat and wheel heating are counted from their levels (estimates).' },
    energy: { label: 'Energy', title: 'Energy in the battery', draw: A.packArt,
        text: 'kWh in the battery now and what a full charge holds today: the battery\'s size when new (Settings) times its health. An electric car reports its own usable and stored kWh.' },
    lastCharge: { label: 'Charging', title: 'Charges, also while the screen slept', draw: A.plugArt,
        text: 'A charge is the charge rising while the car stands, from the first level to the last before it drives off. A charge done while the head unit slept shows at the next start.\n\nWhile charging: the power going in now and the time to your target at that power. Above 80 % a charger slows down, so the time there is an estimate.' },
    drive: { label: 'This drive', title: 'Electric and engine km', draw: A.shareArt,
        text: 'Every drive split into km with the engine stopped and km with it running, the engine\'s starts while moving (cold: oil or coolant under 60 °C; stopped before warm: the engine ran and stopped again with its oil under 90 °C, which leaves water and fuel in the oil), the battery\'s energy and what braking gave back. The cost: the electricity at your price (with about 10 % charging losses) and, for a hybrid, the fuel from the trip computer\'s average (an estimate).' },
    share: { label: 'Electric share', title: 'How much of the driving is electric', draw: A.shareArt,
        text: 'Today and the last 7 days: the share of the km driven with the engine stopped, the engine starts and the energy used.' },
    power: { label: 'Power now', title: 'What the battery gives or takes', draw: A.flowArt,
        text: 'The pack\'s voltage times its current, from the battery unit: + while it drives the car, - while braking gives energy back (regen) or while charging. The line is the last two minutes.' },
    regen: { label: 'Regen', title: 'Braking energy back in the battery', draw: A.flowArt,
        text: 'The energy that lifting off and braking put back into the battery on this drive, and the km of range it is worth at your use per km.' },
    where: { label: 'Where the power goes', title: 'Driving, climate, comfort', draw: A.flowArt,
        text: 'The battery\'s power now split into what goes to driving, to the climate, to the seat and wheel heating and to the car\'s own electrics, with the km each costs on a full battery. The climate and comfort parts are learned or estimated; driving is the rest.' },
    bands: { label: 'Use per speed', title: 'kWh per 100 km at each speed', draw: A.rangeArt,
        text: 'What electric driving used per 100 km in each speed band, learned from your driving (the climate taken out). Faster costs more: the air resists with the square of the speed.' },
    cells: { label: 'Cells', title: 'Every cell\'s voltage', draw: A.cellsArt,
        text: 'The battery is many cells in a row; the weakest one sets the limit. A healthy pack keeps them within a few tens of mV at rest; a cell far below the others is worth a workshop\'s look. Lowest in amber, highest in green.' },
    temp: { label: 'Battery temperature', title: 'Cell temperatures', draw: A.packArt,
        text: 'The cells\' lowest, highest and average temperature, and the coolant. A cold battery gives less power and range; above about 40 °C the car limits charging power.' },
    health: { label: 'Health', title: 'Battery health (SOH)', draw: A.packArt,
        text: 'How much a full charge holds compared with new, from the battery unit (a hybrid) or its usable kWh against new (an electric car). Read once a week; the line shows it month by month.' },
    limits: { label: 'Limits', title: 'What the battery allows now', draw: A.flowArt,
        text: 'The most power the battery unit allows out (driving) and in (charging, regen) right now. Cold or nearly full, the limits drop.' },
    log: { label: 'Charges', title: 'The charge log', draw: A.plugArt,
        text: 'Every charge with its date, the charge added, the kWh and km it gave and its cost at your electricity price, with about 10 % lost in the charger and the battery. The 200 newest are kept on the head unit.' },
    curve: { label: 'Last charge', title: 'The charge\'s power curve', draw: A.plugArt,
        text: 'The power that went into the battery during the last charge, a point a minute, with its peak, its average and the battery\'s temperature. A charger slows down near full and when the battery is cold or hot.' },
    days: { label: 'Last 14 days', title: 'kWh charged per day', draw: A.plugArt, text: 'The energy charged each day of the last two weeks, today at the right.' },
    mode: { label: 'Driving mode', title: 'The mode the car reports', draw: A.modeArt,
        text: 'The driving mode as the car reports it: Electric (the engine starts only when it has to), Hybrid, or Sport (the engine runs, the motor helps). It is set with the car\'s own buttons.\n\nTwo choices in Settings change it for you, both off until you turn them on: Battery Control at every start, and Sport once the charge is low. Each acts once per drive, as if you pressed the button. Pick another mode and Electric leaves it alone for the rest of the drive.' },
    b48: { label: '48 V battery', title: 'The mild hybrid\'s 48 V battery', draw: A.b48Art,
        text: 'A 48 V mild hybrid has a small 48 V battery and a starter generator: it helps the engine pull away, stops it when coasting and takes back braking energy. A converter keeps the 12 V battery charged from it. Read from the 48 V battery and the converter (unsure: their identifiers are not yet confirmed on a car).' },
    none: { label: 'This car', title: 'No high-voltage battery', draw: A.packArt,
        text: 'Electric shows the battery of a plug-in hybrid, an electric car or a 48 V mild hybrid. This car answered with none of them. The 12 V battery is in Health.' },
    eff: { label: 'Efficiency', title: 'What 100 km cost', draw: A.shareArt,
        text: 'Each day\'s electricity per 100 km over the last 30 days, and the cost of 100 km from your electricity and fuel prices (Settings). A hybrid\'s fuel comes from the tank sender\'s level over the drive, or the trip computer\'s average when the level did not move (an estimate). The cheapest and dearest drives of 2 km or more.' },
    fuel: { label: 'Fuel in the tank', title: 'Fuel that sits', draw: A.shareArt,
        text: 'A plug-in hybrid driven mostly on electricity keeps the same fuel for months. Fuel ages, and an engine that rarely runs warm collects water in its oil. Electric counts the days since the level last rose (a refuel) and the litres used each month; after 3 months it suggests a longer drive with the engine warm and using up the tank before you refill.' },
    readings: { label: 'Readings', title: 'The raw replies', draw: A.cellsArt,
        text: 'Every value Electric asks the battery unit for, with the bytes it answered or why it did not. For checking a car whose identifiers differ.' },
};

/* ---------- small parts ---------- */

function head(cv, S, V, A) {
    UI.background(cv);
    const tabs = tabsFor(S);
    UI.tabs(cv, tabs, V.tab || 0, { onSelect: A.tab });
    UI.title(cv, TITLE);
    UI.header(cv, { status: S.status, statusColor: S.status === 'LIVE' ? 'ok' : 'dim', demo: !!S.demo, onDemo: A.demoOff, onHelp: A.help, onSettings: A.settings });
}
/** Cards side by side over x0..x1. */
function row(y, fns, x0, x1, gap) {
    gap = gap == null ? 14 : gap;
    const n = fns.length, w = Math.floor((x1 - x0 - gap * (n - 1)) / Math.max(1, n));
    fns.forEach((fn, i) => fn(x0 + i * (w + gap), i === n - 1 ? x1 - x0 - i * (w + gap) : w));
}
/** A message in an empty card. */
function empty(cv, x, y, w, h, label, big, small, info) {
    UI.card(cv, x, y, w, h, label, { info: info });
    cv.text(big, x + w / 2, y + h / 2 + 4, 26, C.dim, { font: 'bold', align: 'center', literal: true });
    if (small) UI.fitText(cv, small, x + w / 2, y + h / 2 + 36, 16, C.dim, { align: 'center', literal: true }, w - 40);
}
/**
 * A bar chart with a y axis (numbers and the unit) and labels under the bars. vals: numbers or null; opts: { min, max,
 * unit, labels, colors (per bar), color, decimals, ticks, round (bar ends), zero (the zero line for +/- values) }.
 */
function bars(cv, x, y, w, h, vals, opts) {
    opts = opts || {};
    const nums = vals.filter(isNum);
    let lo = opts.min != null ? opts.min : Math.min(0, Math.min.apply(null, nums.length ? nums : [0]));
    let hi = opts.max != null ? opts.max : Math.max.apply(null, nums.length ? nums : [1]);
    const nr = UI.niceRange(lo, hi <= lo ? lo + 1 : hi, opts.ticks || 4);
    lo = nr.lo; hi = nr.hi;
    const ax = 64, pw = w - ax, ph = h - (opts.labels ? 26 : 4), Y = (v) => y + ph - (v - lo) / (hi - lo) * ph;
    for (let v = lo; v <= hi + nr.step / 2; v += nr.step) {
        const yy = Y(v);
        cv.fillRect(x + ax, Math.round(yy), pw, 1, C.hair);
        cv.text((nr.step % 1 ? String(Math.round(v * 1000) / 1000) : UI.fmtTick(v, nr.step)) + (v + nr.step > hi + nr.step / 2 && opts.unit ? ' ' + opts.unit : ''), x + ax - 10, yy + 5, 13, C.dim, { align: 'right', literal: true });
    }
    const n = vals.length, slot = pw / Math.max(1, n), bw = Math.max(3, Math.min(opts.maxBar || 46, slot * 0.62));
    const z = Y(Math.max(lo, Math.min(hi, 0)));
    vals.forEach((v, i) => {
        const cx = x + ax + slot * (i + 0.5);
        if (isNum(v) && v !== 0) {
            const y1 = Y(Math.max(lo, Math.min(hi, v))), top = Math.min(z, y1), hh = Math.max(bw > 8 ? 4 : 2, Math.abs(z - y1));
            const col = opts.colors && opts.colors[i] ? opts.colors[i] : opts.color || C.orange;
            cv.roundRect(cx - bw / 2, top, bw, hh, Math.min(bw / 2, hh / 2), col);
        }
        if (opts.labels && opts.labels[i] != null && opts.labels[i] !== '') cv.text(String(opts.labels[i]), cx, y + h - 4, 13, C.dim, { align: 'center', literal: true });
    });
}
/** A label and a value on one row, a thin line under it. */
function kv(cv, x, y, w, label, value, col, last) {
    cv.text(label, x, y, 17, C.dim, lit);
    UI.fitText(cv, value, x + w, y, 19, col || C.text, { font: 'bold', align: 'right', literal: true }, w * 0.62);
    if (!last) cv.fillRect(x, y + 15, w, 1, C.hair);
}

/* ---------- Range ---------- */

function chargeCard(cv, S, x, y, w, h) {
    const v = S.v;
    UI.card(cv, x, y, w, h, 'Charge', { info: INFO.charge });
    if (!S.has('soc')) { cv.text('reading', x + w / 2, y + h / 2, 24, C.dim, { font: 'bold', align: 'center', literal: true }); return; }
    const r = Math.min(118, Math.floor((h - 120) / 2));
    UI.ring(cv, x + w / 2, y + 70 + r, r, { value: v.soc, min: 0, max: 100, decimals: 0, unit: '%', color: v.soc <= S.reserve + 3 ? 'warm' : 'ok',
        scale: [0, 25, 50, 75, 100], target: S.kind === 'phev' ? S.reserve : null, thick: 14 });
    const line = S.kind === 'phev' ? 'engine starts at ' + f(S.reserve) + ' %' : S.reserve > 0 ? 'range counts to ' + f(S.reserve) + ' %' : 'range counts to empty';
    cv.text(line, x + w / 2, y + h - 52, 16, S.kind === 'phev' ? C.amber : C.dim, { align: 'center', literal: true });
    if (S.has('mode')) {
        const m = v.mode, tw = Math.ceil(cv.textWidth(m.name, 15, { font: 'bold' })) + 28;
        UI.pill(cv, x + (w - tw) / 2, y + h - 40, m.name, m.electric ? 'ok' : m.sport ? 'warm' : 'info');
        // set by Electric, not by the driver: said next to it
        if (v.modeBy === 'control' && m.name === 'Battery Control' || v.modeBy === 'sport' && m.sport) cv.text('by Electric', x + (w + tw) / 2 + 10, y + h - 20, 13, C.dim, lit);
        if (cv.target) UI.infoTarget(cv, x + (w - tw) / 2, y + h - 40, tw, 30, INFO.mode);
    }
}
function pageRange(cv, S) {
    const x0 = L(), x1 = Rr(), y0 = T(), H = UI.hh(), lw = Math.round((x1 - x0) * 0.3);
    if (S.kind === 'unknown') {
        empty(cv, x0, y0, x1 - x0, H, 'This car', 'Looking for the car\'s battery', 'Electric asks the battery unit once the car is awake. Cards appear as it answers.', INFO.charge);
        return;
    }
    chargeCard(cv, S, x0, y0, lw, H);
    const v = S.v, e = S.est || {}, cx0 = x0 + lw + 14, ch = Math.floor((H - 14) / 2);
    row(y0, [
        (x, w) => {
            if (!S.has('soc')) return empty(cv, x, y0, w, ch, 'Electric range', 'reading', null, INFO.range);
            const spread = isNum(e.lo) && isNum(e.hi) ? Math.round(U.dist(e.lo)) + ' to ' + KM(e.hi) : '';
            // the colour goes by the real km; the number and the words follow Units
            UI.stat(cv, x, y0, w, ch, { label: 'Electric range', value: U.dist(e.mid), decimals: 0, unit: U.distU, info: INFO.range,
                sub: (e.learned ? 'learned from your driving' : 'estimate for ' + deg(v.outside)) + (spread ? ', ' + spread : ''),
                color: isNum(e.mid) && e.mid < 5 ? 'warm' : e.learned ? 'ok' : 'info' });
        },
        (x, w) => {
            if (v.climate === null || v.climate === undefined) return UI.stat(cv, x, y0, w, ch, { label: 'Climate', value: e.auxKw, decimals: 1, unit: 'kW', sub: 'climate state not reported', color: 'dim', info: INFO.climate });
            const sub = v.climate === false ? 'off: the car\'s electrics only' : (v.climate === 'ac' ? 'on with A/C' : 'on') + (isNum(e.climateKm) ? ', costs ' + KM(e.climateKm) : '') + (e.auxLearned ? ', learned' : ', typical');
            UI.stat(cv, x, y0, w, ch, { label: 'Climate', value: e.auxKw, decimals: 1, unit: 'kW', sub: sub, color: v.climate === false ? 'ok' : 'warm', info: INFO.climate });
        },
    ], cx0, x1);
    const y1 = y0 + ch + 14, ch2 = H - ch - 14;
    row(y1, [
        (x, w) => {
            const stored = M.storedKwh(S.kind, v.soc, S.newKwh, S.soh, v.usable, v.stored), holds = M.holdsKwh(S.kind, S.newKwh, S.soh, v.usable);
            if (!isNum(stored)) return empty(cv, x, y1, w, ch2, 'Energy', 'reading', null, INFO.energy);
            UI.stat(cv, x, y1, w, ch2, { label: 'Energy', value: stored, decimals: 1, unit: 'kWh', info: INFO.energy,
                sub: 'of ' + f(holds, 1) + ' kWh full' + (isNum(S.soh) ? ', health ' + f(S.soh) + ' %' : ''), color: 'ok' });
        },
        (x, w) => chargeNow(cv, S, x, y1, w, ch2),
    ], cx0, x1);
}
/** Charging now (power, time to the target, range added) or the last charge. */
function chargeNow(cv, S, x, y, w, h) {
    const v = S.v, c = S.charge, now = S.now;
    if (S.charging) {
        const target = Number(S.settings.target) || 80, eta = M.chargeEta(v.soc, target, -v.kw, S.kpp);
        const added = c && c.open ? '+' + f(c.to - c.from) + ' %, +' + KM((c.to - c.from) * (S.est ? S.est.kpp : 0)) : '';
        UI.stat(cv, x, y, w, h, { label: 'Charging now', value: -v.kw, decimals: 1, unit: 'kW', info: INFO.lastCharge, color: 'ok',
            sub: (isNum(eta) ? hm(eta) + ' to ' + target + ' %' + (v.soc > 75 || target > 80 ? ' (estimate)' : '') : 'to ' + target + ' %') + (added ? ', ' + added : '') });
        return;
    }
    if (!c) return empty(cv, x, y, w, h, 'Last charge', 'No charge yet', 'Charges show once the charge rises while the car stands.', INFO.lastCharge);
    const kmAdded = (c.to - c.from) * (S.est ? S.est.kpp : 0);
    UI.stat(cv, x, y, w, h, { label: c.open ? 'Charging' : 'Last charge', value: '+' + f(c.to - c.from) + ' %', info: INFO.lastCharge, color: 'ok',
        sub: f(c.kwh, 1) + ' kWh, +' + KM(kmAdded) + ', ' + (c.open ? 'still rising' : ago(now - c.toT)) });
}

/* ---------- Drives ---------- */

function pageDrives(cv, S) {
    const x0 = L(), x1 = Rr(), y0 = T(), H = UI.hh(), lw = Math.round((x1 - x0) * 0.42), d = S.drives ? S.drives.latest() : null, bev = S.kind === 'bev';
    if (!d) empty(cv, x0, y0, lw, H, 'This drive', 'No drive yet', 'A drive starts when the car moves.', INFO.drive);
    else {
        UI.card(cv, x0, y0, lw, H, S.drives.cur ? 'This drive' : 'Last drive', { info: INFO.drive });
        const cost = M.driveCost(d, S.settings.price, bev ? null : S.settings.fuelPrice, bev ? null : S.v.fuelAvg);
        const rows = [['Distance', dist(d.km, 1)]];
        if (!bev) {
            rows.push(['Electric', dist(d.evKm, 1) + ', ' + f(M.shareOf(d)) + ' %']);
            rows.push(['Engine', dist(d.km - d.evKm, 1) + ', ' + d.starts + (d.starts === 1 ? ' start' : ' starts') + (d.cold ? ', ' + d.cold + ' cold' : '') + (d.unwarm ? ', ' + d.unwarm + ' stopped before warm' : '')]);
            if (d.temps && d.temps.length) rows.push(['At each start', d.temps.map((q) => 'oil ' + f(U.temp(q[0])) + ', coolant ' + f(U.temp(q[1]))).join('; ') + ' ' + U.tempU]);
        }
        rows.push(['Battery used', f(d.kwh, 2) + ' kWh' + (d.km > 1 && bev ? ', ' + f(d.kwh / d.km * 100, 1) + ' kWh/100 km' : '')]);
        rows.push(['Regen', f(d.regen, 2) + ' kWh']);
        if (cost) rows.push(['Cost', money(cost.total) + (cost.fuelL !== null ? ' (fuel ' + f(cost.fuelL, 1) + ' l' + (cost.fuelMeasured ? ')' : ', estimate)') : '')]);
        const pitch = Math.min(52, Math.floor((H - (d.hardCold ? 112 : 80)) / rows.length));
        rows.forEach((r, i) => kv(cv, x0 + 20, y0 + 84 + i * pitch, lw - 40, r[0], r[1], i === 1 && !bev ? C.green : null, i === rows.length - 1));
        if (d.hardCold) UI.fitText(cv, 'The engine was revved high while still cold: gentler until it is warm', x0 + 20, y0 + H - 18, 15, C.amber, lit, lw - 40);
    }
    const rx = x0 + lw + 14, ch = Math.floor((H - 14) * 0.42);
    const day0 = (function () { const c = UI.T.carTime(S.now); return UI.T.fromCar(new Date(c.getFullYear(), c.getMonth(), c.getDate()).getTime()); })();
    const today = S.drives ? S.drives.since(day0) : null, week = S.drives ? S.drives.since(S.now - 7 * 86400000) : null;
    row(y0, [
        (x, w) => UI.stat(cv, x, y0, w, ch, bev ? { label: 'Today', value: today && U.dist(today.km), decimals: 1, unit: U.distU, info: INFO.share, color: 'ok',
            sub: today ? f(today.kwh, 1) + ' kWh, ' + today.n + (today.n === 1 ? ' drive' : ' drives') : '' }
            : { label: 'Today electric', value: today && today.share, decimals: 0, unit: '%', info: INFO.share, color: 'ok',
                sub: today ? f(U.dist(today.evKm), 1) + ' of ' + dist(today.km, 1) + ', ' + today.starts + ' engine starts' : '' }),
        (x, w) => UI.stat(cv, x, y0, w, ch, bev ? { label: '7 days', value: week && U.dist(week.km), decimals: 0, unit: U.distU, info: INFO.share, color: 'ok',
            sub: week ? f(week.kwh, 1) + ' kWh, regen ' + f(week.regen, 1) + ' kWh' : '' }
            : { label: '7 days electric', value: week && week.share, decimals: 0, unit: '%', info: INFO.share, color: 'ok',
                sub: week ? f(U.dist(week.evKm), 0) + ' of ' + dist(week.km, 0) + ', ' + week.starts + ' engine starts' : '' }),
    ], rx, x1);
    // the last drives: the electric share of each (a hybrid), or kWh/100 km (an electric car)
    const by = y0 + ch + 14, bh = H - ch - 14, list = S.drives ? S.drives.st.list.slice(-10) : [];
    UI.card(cv, rx, by, x1 - rx, bh, bev ? 'Last drives, kWh/100 km' : 'Last drives, electric share', { info: INFO.share });
    if (!list.length) { cv.text('Drives show here as you drive', (rx + x1) / 2, by + bh / 2 + 10, 18, C.dim, { align: 'center', literal: true }); return; }
    const vals = list.map((q) => (bev ? (q.km > 1 ? q.kwh / q.km * 100 : null) : M.shareOf(q)));
    bars(cv, rx + 16, by + 56, x1 - rx - 40, bh - 70, vals, { min: 0, max: bev ? null : 100, unit: bev ? 'kWh' : '%',
        labels: list.map((q) => dist(q.km, 0)), color: C.green, maxBar: 40 });
}


/* ---------- Efficiency ---------- */

function pageEfficiency(cv, S) {
    const x0 = L(), x1 = Rr(), y0 = T(), H = UI.hh(), lw = Math.round((x1 - x0) * 0.5), bev = S.kind === 'bev', st = S.settings;
    const list = S.drives ? S.drives.st.list.concat(S.drives.cur ? [S.drives.cur] : []) : [];
    const days = M.effDays(list, S.now, UI.T.carTime);
    if (!days.some(isNum)) empty(cv, x0, y0, lw, H, 'Last 30 days, kWh/100 km', 'No drives yet', 'Each day\'s use shows here as you drive.', INFO.eff);
    else {
        UI.card(cv, x0, y0, lw, H, 'Last 30 days, kWh/100 km', { info: INFO.eff });
        const labels = days.map((x, i) => (i === 29 ? 'today' : i % 7 === 1 ? '-' + (29 - i) + ' d' : ''));
        bars(cv, x0 + 16, y0 + 56, lw - 36, H - 70, days, { min: 0, color: C.orange, labels: labels, maxBar: 12 });
    }
    const month = list.filter((d) => d.end >= S.now - 30 * 86400000);
    const ef = M.efficiency(month, st.price, bev ? null : st.fuelPrice, bev ? null : S.v.fuelAvg);
    const sum = ef.list.reduce((o, e) => { o.km += e.d.km; o.kwh += Math.max(0, e.d.kwh); o.cost += isNum(e.cost100) ? e.cost100 * e.d.km / 100 : 0; o.l += isNum(e.l100) ? e.l100 * e.d.km / 100 : 0; return o; }, { km: 0, kwh: 0, cost: 0, l: 0 });
    const rx = x0 + lw + 14, ch = Math.floor((H - 14) / 2), y1 = y0 + ch + 14, h2 = H - ch - 14;
    const driveSub = (e) => dateText(e.d.end) + ', ' + dist(e.d.km) + ', ' + f(e.kwh100, 1) + ' kWh' + (isNum(e.l100) ? ', ' + f(e.l100, 1) + ' l' : '');
    row(y0, [
        (x, w) => UI.stat(cv, x, y0, w, ch, { label: 'Per 100 km, 30 days', value: sum.km >= 2 ? sum.cost / sum.km * 100 : null, decimals: 2, info: INFO.eff, color: 'ok',
            sub: sum.km >= 2 ? f(sum.kwh / sum.km * 100, 1) + ' kWh' + (!bev && sum.l > 0 ? ' and ' + f(sum.l / sum.km * 100, 1) + ' l' : '') + ' per 100 km, ' + dist(sum.km) : 'no drives of 2 km or more' }),
        (x, w) => (ef.best ? UI.stat(cv, x, y0, w, ch, { label: 'Cheapest drive', value: ef.best.cost100, decimals: 2, unit: '/100 km', info: INFO.eff, color: 'ok', sub: driveSub(ef.best) })
            : empty(cv, x, y0, w, ch, 'Cheapest drive', '--', null, INFO.eff)),
    ], rx, x1);
    row(y1, [
        (x, w) => (ef.worst ? UI.stat(cv, x, y1, w, h2, { label: 'Dearest drive', value: ef.worst.cost100, decimals: 2, unit: '/100 km', info: INFO.eff, color: 'warm', sub: driveSub(ef.worst) })
            : empty(cv, x, y1, w, h2, 'Dearest drive', '--', null, INFO.eff)),
        (x, w) => {
            if (bev) return UI.stat(cv, x, y1, w, h2, { label: 'Regen, 30 days', value: list.filter((d) => d.end >= S.now - 30 * 86400000).reduce((a, d) => a + d.regen, 0), decimals: 1, unit: 'kWh', info: INFO.regen, color: 'info', sub: 'braking energy back in the battery' });
            const tk = S.tank || {};
            if (!isNum(tk.days)) return UI.stat(cv, x, y1, w, h2, { label: 'Fuel in the tank', value: isNum(S.v.fuelL) ? S.v.fuelL : null, decimals: 0, unit: 'l', info: INFO.fuel, color: 'dim', sub: 'no refuel seen yet' });
            UI.stat(cv, x, y1, w, h2, { label: 'Fuel in the tank', value: tk.days, decimals: 0, unit: tk.days === 1 ? 'day old' : 'days old', info: INFO.fuel,
                color: tk.note ? 'warm' : 'ok', sub: tk.note ? 'time for a warm drive and a fresh tank' : f(tk.month, 1) + ' l used this month' });
        },
    ], rx, x1);
}

/* ---------- Energy ---------- */

function pageEnergy(cv, S) {
    const x0 = L(), x1 = Rr(), y0 = T(), H = UI.hh(), v = S.v, en = S.energy || {}, ch = Math.floor((H - 14) * 0.48);
    const kwhPerKm = S.est && S.est.perKm ? S.est.perKm * S.kpp : (S.kind === 'bev' ? 0.18 : 0.17);
    row(y0, [
        (x, w) => {
            if (!S.has('kw')) return empty(cv, x, y0, w, ch, 'Power now', 'reading', null, INFO.power);
            const fl = M.flowOf(v.kw, isNum(v.speed) && v.speed > 3);
            UI.stat(cv, x, y0, w, ch, { label: 'Power now', value: v.kw, decimals: 1, unit: 'kW', info: INFO.power, history: S.kwHist, minSpan: 10, spanLabel: '-2 min',
                seq: S.kwSeq, slots: 120, every: 1000, sub: { drive: 'driving', regen: 'regen', charge: 'charging', idle: 'idle' }[fl] || '',
                color: fl === 'regen' ? 'info' : fl === 'charge' ? 'ok' : 'accent' });
        },
        (x, w) => UI.stat(cv, x, y0, w, ch, { label: 'This drive', value: en.net, decimals: 2, unit: 'kWh', info: INFO.drive, color: 'accent',
            sub: 'used ' + f(en.used, 2) + ', to the climate ' + f(en.climate, 2) + ' kWh, peak ' + f(en.peak) + ' kW' }),
        (x, w) => UI.stat(cv, x, y0, w, ch, { label: 'Regen', value: en.regen, decimals: 2, unit: 'kWh', info: INFO.regen, color: 'info',
            sub: 'worth ' + KM(M.regenKm(en.regen, kwhPerKm)) + ' of range, peak ' + f(en.peakRegen) + ' kW' }),
    ], x0, x1);
    const y1 = y0 + ch + 14, h1 = H - ch - 14, hw = Math.round((x1 - x0 - 14) / 2);
    // where the power goes now
    UI.card(cv, x0, y1, hw, h1, 'Where the power goes', { info: INFO.where });
    const e = S.est || {}, comfort = M.comfortKw(v.seats, v.wheel), base = 0.3;
    const clim = v.climate === false ? 0 : Math.max(0, (e.auxKw || 0) - base);
    const total = isNum(v.kw) ? Math.max(0, v.kw) : null, drive = isNum(total) ? Math.max(0, total - clim - comfort - base) : null;
    const parts = [['Driving', drive, C.orange], ['Climate', clim, C.amber], ['Seats and wheel', comfort, C.amber], ['Car electrics', base, C.blue]];
    const maxKw = Math.max(1, parts.reduce((m, p) => Math.max(m, p[1] || 0), 0));
    const pitch = Math.floor((h1 - 64) / parts.length), bw = hw - 330;
    parts.forEach((p, i) => {
        const yy = y1 + 64 + i * pitch + pitch / 2;
        cv.text(p[0], x0 + 20, yy + 6, 17, C.dim, lit);
        UI.bar(cv, x0 + 170, yy - 6, bw, 12, isNum(p[1]) ? p[1] / maxKw : 0, p[2], 'el|where' + i);
        cv.text(f(p[1], 1) + ' kW', x0 + hw - 20, yy + 6, 17, C.text, { font: 'bold', align: 'right', literal: true });
    });
    // use per speed band
    const bx = x0 + hw + 14, bands = S.bands || [];
    UI.card(cv, bx, y1, x1 - bx, h1, 'Use per speed, kWh/100 km', { info: INFO.bands });
    const per100 = bands.map((b) => (isNum(b.pctPerKm) ? b.pctPerKm * S.kpp * 100 : null));
    if (!per100.some(isNum)) { cv.text('Learned as you drive on electricity', (bx + x1) / 2, y1 + h1 / 2 + 10, 18, C.dim, { align: 'center', literal: true }); return; }
    bars(cv, bx + 16, y1 + 54, x1 - bx - 40, h1 - 66, per100, { min: 0, color: C.orange, maxBar: 44,
        labels: bands.map((b) => (b.to ? (b.from ? kmh(b.from) + '-' + kmh(b.to) : 'to ' + kmh(b.to)) : 'over ' + kmh(b.from)) + ' ' + U.speedU) });
}

/* ---------- Battery ---------- */

function pageBattery(cv, S) {
    const x0 = L(), x1 = Rr(), y0 = T(), H = UI.hh(), v = S.v, lw = Math.round((x1 - x0) * 0.62);
    const cs = M.cellsOf(v.cells);
    if (!cs) empty(cv, x0, y0, lw, H, 'Cells', S.has('cellsAsked') ? 'Not reported' : 'reading', 'This car\'s battery unit gives no cell voltages that Electric knows.', INFO.cells);
    else {
        UI.card(cv, x0, y0, lw, H, 'Cells: ' + cs.n + ', spread ' + cs.spread + ' mV', { info: INFO.cells });
        const lo = Math.floor((cs.min - 0.01) * 100) / 100, hi = Math.ceil((cs.max + 0.005) * 100) / 100;
        const cols = v.cells.map((x, i) => (i + 1 === cs.minAt ? C.amber : i + 1 === cs.maxAt ? C.green : UI.tint('#6d8fbd')));
        const labels = v.cells.map((x, i) => ((i + 1) % 16 === 0 || i === 0 ? String(i + 1) : ''));
        bars(cv, x0 + 16, y0 + 58, lw - 36, H - 116, v.cells, { min: lo, max: hi, unit: 'V', colors: cols, labels: labels, ticks: 3 });
        const sl = M.spreadLevel(cs.spread);
        cv.text('lowest ' + f(cs.min, 3) + ' V (cell ' + cs.minAt + '), highest ' + f(cs.max, 3) + ' V (cell ' + cs.maxAt + ')', x0 + 20, y0 + H - 16, 16,
            UI.STATUS[sl] || C.dim, lit);
    }
    const rx = x0 + lw + 14, n = 3, ch = Math.floor((H - 28) / n);
    const b = v.batt || {};
    if (S.has('batt')) UI.stat(cv, rx, y0, x1 - rx, ch, { label: 'Battery temperature', value: U.temp(b.avg), decimals: 0, unit: U.tempU, info: INFO.temp,
        // the colour goes by the real °C
        sub: 'cells ' + f(U.temp(b.min)) + ' to ' + deg(b.max) + (isNum(v.coolant) ? ', coolant ' + deg(v.coolant) : ''), color: b.max >= 45 ? 'bad' : b.max >= 38 || b.min <= 0 ? 'warm' : 'ok' });
    else empty(cv, rx, y0, x1 - rx, ch, 'Battery temperature', 'reading', null, INFO.temp);
    const hist = (S.sohHist || []).map((q) => q[1]);
    if (isNum(S.soh)) UI.stat(cv, rx, y0 + ch + 14, x1 - rx, ch, { label: 'Health', value: S.soh, decimals: 0, unit: '%', info: INFO.health,
        sub: 'holds ' + f(M.holdsKwh(S.kind, S.newKwh, S.soh, v.usable), 1) + ' kWh' + (hist.length > 1 ? ', ' + f(hist[0], 1) + ' % in ' + (S.sohHist[0][0] % 100) + '/' + Math.floor(S.sohHist[0][0] / 100) : ''),
        history: hist.length > 1 ? hist : null, minSpan: 2, spanLabel: hist.length > 1 ? '-' + (hist.length - 1) + ' mo' : null, nowLabel: 'now', color: S.soh >= 80 ? 'ok' : S.soh >= 70 ? 'warm' : 'bad' });
    else empty(cv, rx, y0 + ch + 14, x1 - rx, ch, 'Health', 'reading', null, INFO.health);
    const lm = v.limits || {};
    if (S.has('limits')) UI.stat(cv, rx, y0 + 2 * (ch + 14), x1 - rx, ch, { label: 'Limits now', value: lm.dischargeKw, decimals: 0, unit: 'kW out', info: INFO.limits,
        sub: 'in (charging, regen) ' + f(lm.chargeKw) + ' kW', color: 'info' });
    else empty(cv, rx, y0 + 2 * (ch + 14), x1 - rx, ch, 'Limits now', 'not reported', null, INFO.limits);
}

/* ---------- Charges ---------- */

function pageCharges(cv, S) {
    const x0 = L(), x1 = Rr(), y0 = T(), H = UI.hh(), lw = Math.round((x1 - x0) * 0.52), log = S.log || [];
    if (!log.length) empty(cv, x0, y0, lw, H, 'Charges', 'No charge yet', 'Every charge is listed here with its kWh, km and cost.', INFO.log);
    else {
        UI.card(cv, x0, y0, lw, H, 'Charges', { info: INFO.log });
        const cols = [x0 + 20, x0 + lw * 0.3, x0 + lw * 0.5, x0 + lw * 0.7, x0 + lw - 20];
        ['When', 'Charge', 'kWh', 'Range', 'Cost'].forEach((h, i) => cv.text(h, cols[i] + (i === 1 ? 40 : 0), y0 + 76, 15, C.dim, { align: i === 0 ? 'left' : 'right', literal: true }));
        const pitch = 44, fit = Math.max(1, Math.floor((H - 100) / pitch)), list = log.slice(-fit).reverse();
        list.forEach((c, i) => {
            const y = y0 + 116 + i * pitch, km = (c.to - c.from) * (S.est ? S.est.kpp : 0);
            cv.text(dateText(c.toT), cols[0], y, 17, C.text, lit);
            cv.text(f(c.from) + ' to ' + f(c.to) + ' %', cols[1] + 40, y, 17, C.text, { align: 'right', literal: true });
            cv.text(f(c.kwh, 1), cols[2], y, 17, C.text, { font: 'bold', align: 'right', literal: true });
            cv.text('+' + KM(km), cols[3], y, 17, C.text, { align: 'right', literal: true });
            cv.text(money(M.chargeCost(c.kwh, S.settings.price)), cols[4], y, 17, C.green, { font: 'bold', align: 'right', literal: true });
            if (i < list.length - 1) cv.fillRect(cols[0], y + 15, lw - 40, 1, C.hair);
        });
    }
    const rx = x0 + lw + 14, tot = S.totals || M.logTotals([], S.now, S.settings.price), ch = Math.floor((H - 14) * 0.36);
    row(y0, [
        (x, w) => UI.stat(cv, x, y0, w, ch, { label: 'This month', value: tot.month.kwh, decimals: 1, unit: 'kWh', info: INFO.log, color: 'ok',
            sub: tot.month.n + (tot.month.n === 1 ? ' charge, ' : ' charges, ') + money(tot.month.cost) }),
        (x, w) => UI.stat(cv, x, y0, w, ch, { label: 'All time', value: tot.all.kwh, decimals: 0, unit: 'kWh', info: INFO.log, color: 'ok',
            sub: tot.all.n + (tot.all.n === 1 ? ' charge, ' : ' charges, ') + money(tot.all.cost) }),
    ], rx, x1);
    const by = y0 + ch + 14, bh = H - ch - 14, last = log.length ? log[log.length - 1] : null, hasCurve = !!(last && last.curve && last.curve.length > 1);
    const dw = hasCurve ? Math.floor((x1 - rx - 14) / 2) : x1 - rx;
    UI.card(cv, rx, by, dw, bh, 'Last 14 days, kWh', { info: INFO.days });
    const labels = tot.days.map((x, i) => (i === 13 ? 'today' : i % (hasCurve ? 6 : 3) === 1 ? '-' + (13 - i) + ' d' : ''));
    bars(cv, rx + 12, by + 54, dw - 28, bh - 66, tot.days.map((k) => k || null), { min: 0, max: Math.max(1, Math.max.apply(null, tot.days)), color: C.green, labels: labels, maxBar: 16 });
    if (hasCurve) {
        const cx = rx + dw + 14, cw = x1 - cx, pts = last.curve, span = (pts[pts.length - 1][0] - pts[0][0]) / 60000;
        UI.chart(cv, cx, by, cw, bh - 30, [{ values: pts.map((q) => q[1]), color: 'ok' }], { label: 'Last charge, kW', info: INFO.curve, min: 0, yUnit: 'kW',
            xLabels: ['0', hm(span / 2), hm(span)] });
        const said = 'peak ' + f(last.peakKw, 1) + ', average ' + f(last.avgKw, 1) + ' kW', bat = isNum(last.tMin) ? ', battery ' + f(U.temp(last.tMin)) + ' to ' + deg(last.tMax) : '';
        UI.fitText(cv, said + (cv.textWidth(said + bat, 15, lit) <= cw - 40 ? bat : ''),
            cx + 20, by + bh - 12, 15, C.text, lit, cw - 40);
    }
}

/* ---------- 48 V ---------- */

function page48(cv, S) {
    const x0 = L(), x1 = Rr(), y0 = T(), H = UI.hh(), lw = Math.round((x1 - x0) * 0.3), b = S.v.b48, dc = S.v.dc;
    if (!b) { empty(cv, x0, y0, x1 - x0, H, '48 V battery', 'reading', 'The 48 V battery and the converter are asked once the car is awake.', INFO.b48); return; }
    UI.card(cv, x0, y0, lw, H, '48 V battery', { info: INFO.b48 });
    const r = Math.min(118, Math.floor((H - 120) / 2));
    UI.ring(cv, x0 + lw / 2, y0 + 70 + r, r, { value: b.soc, min: 0, max: 100, decimals: 0, unit: '%', color: 'ok', scale: [0, 25, 50, 75, 100], thick: 14 });
    cv.text('charge (unsure, not tried)', x0 + lw / 2, y0 + H - 30, 14, C.dim, { align: 'center', literal: true });
    const cx0 = x0 + lw + 14, ch = Math.floor((H - 14) / 2), kw = isNum(b.v) && isNum(b.a) ? b.v * b.a / 1000 : null, y1 = y0 + ch + 14;
    row(y0, [
        (x, w) => UI.stat(cv, x, y0, w, ch, { label: 'Voltage', value: b.v, decimals: 1, unit: 'V', info: INFO.b48, color: 'ok', sub: f(b.a, 1) + ' A, ' + f(kw, 2) + ' kW' + (isNum(b.a) ? (b.a < -1 ? ', charging' : b.a > 1 ? ', supplying' : ', idle') : '') }),
        (x, w) => UI.stat(cv, x, y0, w, ch, { label: 'Health', value: b.soh, decimals: 0, unit: '%', info: INFO.b48, color: 'ok', sub: 'temperature ' + deg(b.temp) + (isNum(b.capNow) ? ', ' + f(b.capNow, 1) + ' of ' + f(b.capNom, 1) + ' Ah' : '') }),
    ], cx0, x1);
    row(y1, [
        (x, w) => (dc ? UI.stat(cv, x, y1, w, H - ch - 14, { label: 'Converter', value: M.dcMode(dc.mode), info: INFO.b48, color: 'info',
            sub: '12 V side ' + f(dc.v12, 1) + ' V, ' + f(dc.a12) + ' A' }) : empty(cv, x, y1, w, H - ch - 14, 'Converter', 'reading', null, INFO.b48)),
        (x, w) => UI.stat(cv, x, y1, w, H - ch - 14, { label: '12 V battery', value: S.v.v12, decimals: 2, unit: 'V', color: E.batteryLevel(S.v.v12) || 'dim', sub: 'charged from the 48 V side', info: INFO.b48 }),
    ], cx0, x1);
}

function pageNone(cv) {
    const x0 = L(), x1 = Rr(), y0 = T(), H = UI.hh();
    UI.card(cv, x0, y0, x1 - x0, H, 'This car', { info: INFO.none });
    A.pack(cv, (x0 + x1) / 2 - 90, y0 + 90, 180, 80, 0, C.dim);
    cv.text('No high-voltage or 48 V battery', (x0 + x1) / 2, y0 + 250, 30, C.text, { font: 'bold', align: 'center', literal: true });
    UI.fitText(cv, 'Electric shows the battery of a plug-in hybrid, an electric car or a 48 V mild hybrid. This car answered with none, so there is nothing to show. The 12 V battery is in Health.',
        (x0 + x1) / 2, y0 + 290, 17, C.dim, { align: 'center', literal: true }, x1 - x0 - 80);
}

function pageReadings(cv, S) {
    const x0 = L(), x1 = Rr(), y0 = T(), H = UI.hh(), raws = S.raws || [];
    UI.card(cv, x0, y0, x1 - x0, H, 'Readings', { info: INFO.readings });
    if (!raws.length) { cv.text('Nothing asked yet', (x0 + x1) / 2, y0 + H / 2, 20, C.dim, { align: 'center', literal: true }); return; }
    const pitch = 32, fit = Math.floor((H - 80) / pitch);
    raws.slice(0, fit).forEach((r, i) => {
        const y = y0 + 80 + i * pitch;
        cv.text(r.name, x0 + 20, y, 16, C.dim, lit);
        cv.text(r.id, x0 + 260, y, 16, C.text, { font: 'bold', literal: true });
        UI.fitText(cv, r.ok ? r.bytes : r.why || 'not asked', x0 + 420, y, 15, r.ok ? C.green : C.amber, lit, x1 - x0 - 440);
    });
}

const DRAW = { 'Range': pageRange, 'Drives': pageDrives, 'Efficiency': pageEfficiency, 'Energy': pageEnergy, 'Battery': pageBattery, 'Charges': pageCharges, '48 V': page48, 'This car': pageNone, 'Readings': pageReadings };

/* ---------- How to use ---------- */

const TOPICS = [
    { title: 'What Electric shows', draw: A.packArt,
        text: 'The high-voltage battery of a plug-in hybrid or an electric car: its charge, the real electric range, where the power goes, the cells, its health and every charge. On a 48 V mild hybrid its 48 V battery. Electric finds the car\'s system by itself (Settings: Drive system).' },
    { title: 'The range learns', draw: A.rangeArt,
        text: 'Until it has learned, the range comes from the outside temperature, with its spread. As you drive on electricity it learns what this car uses at each speed and what the climate takes per hour, and the range follows your pace.' },
    { title: 'Drives', draw: A.shareArt,
        text: 'Every drive split into electric km and engine km, the engine\'s starts, the battery\'s energy, regen and the cost. Today and the last 7 days beside it.' },
    { title: 'Charging', draw: A.plugArt,
        text: 'While the car charges: the power going in and the time to your target (Settings). Every charge goes into the log with its cost at your electricity price, also a charge done while the head unit slept.' },
    { title: 'Cells and health', draw: A.cellsArt,
        text: 'Every cell\'s voltage and the spread between the lowest and highest, the cells\' temperatures, and the health month by month.' },
    { title: 'Read only, and the car sleeps', draw: A.flowArt,
        text: 'Electric only reads, with one exception you turn on yourself: a plug-in hybrid\'s driving mode (next page). When the car is locked and left, or parked for 3 minutes with the app unused for 10, it asks nothing, so the car can sleep. A charge done meanwhile shows at the next start.' },
    { title: 'The mode, switched for you', draw: A.modeArt,
        text: 'For a plug-in hybrid, in Settings, both off until you turn them on.\n\nBattery Control at every start: the car always starts in Hybrid; a few seconds after it is ready to drive, Battery Control comes on with the charge target from the car\'s own menu.\n\nSport at a low charge: when the charge is down to your level, the Sport mode you chose comes on, so the engine does the work and the rest stays for later.\n\nEach acts once per drive. A mode you pick yourself is left alone.' },
    { title: 'Thanks', draw: A.packArt,
        text: 'The range model and many of the battery unit\'s identifiers come from eDrive in idrive7-apps by cauliflowermossgrape (MIT), the electric car identifiers from the OBDb captures (CC BY-SA 4.0).' },
    UI.DEMO_TOPIC,
];
const HELP_TOPICS = TOPICS.concat([UI.REPORT_TOPIC, UI.DATA_TOPIC]);

function draw(cv, S, V, t, A) {
    U = UNITS.of((S.settings || {}).units);
    A_ART_SET(U);   // the info animations draw distances in it too
    if (V.page === 'help') {
        UI.howToUse(cv, HELP_TOPICS, V.topic || 0, t, { title: TITLE, onSelect: A.topic, onBack: A.back, onSettings: A.settings });
    } else if (V.page === 'settings' && S.report && S.report.active()) {
        UI.reportPage(cv, S.report, t, { title: TITLE, onHelp: () => { S.report.close(); A.help(); } });
    } else if (V.page === 'settings') {
        UI.settingsPage(cv, (S.demo ? [DEMO_ROW] : []).concat(rowsFor(S)), S.settings, A.set, { title: TITLE, appLabel: 'Electric RU', onBack: A.back, onHelp: A.help,
            onReport: S.report ? () => S.report.open() : null, onLog: S.report ? () => S.report.openLog() : null });
    } else {
        head(cv, S, V, A);
        const tabs = tabsFor(S), name = tabs[Math.min(V.tab || 0, tabs.length - 1)];
        (DRAW[name] || pageRange)(cv, S);
    }
    UI.overlay(cv, t);
}
const NOOP = { tab() {}, help() {}, settings() {}, back() {}, topic() {}, set() {}, demoOff() {} };

/* ---------- a whole state from the demo (screenshots, tests, and the app with Demo data on) ---------- */

/** demoCar setting -> kind */
const DEMO_KIND = { phev: 'phev', ev: 'bev', bev: 'bev', mhev: 'mhev' };
/**
 * A state like main.js makes, from the demo (demo true) or as a car that reported nothing yet (demo false: kind
 * stays as given, but every value is missing).
 */
function sample(now, kind, demo, settings) {
    const st = Object.assign({}, DEFAULTS, settings || {});
    const v = demo ? M.Demo.values(now, kind) : { kind: kind };
    if (demo && kind === 'phev') v.mode = M.driveModeOf(17);
    const bev = kind === 'bev', newKwh = bev ? st.newKwhEv : st.newKwh;
    const model = new M.RangeModel(demo ? M.Demo.learned(bev) : {});
    const soh = M.sohOf(kind, v.soh, v.usable, st.newKwhEv), kpp = M.kwhPerPct(kind, newKwh, soh, v.usable);
    const reserve = M.reserveOf(kind, st.reserve, st.evReserve, demo ? [12.5, 13.1, 12.8] : []);
    const est = M.hasHv(kind) ? M.estimate(model, { kind: kind, soc: v.soc, tC: v.outside, climate: v.climate === undefined ? null : v.climate, pace: v.pace,
        comfortKw: M.comfortKw(v.seats, v.wheel), reserve: reserve, kwhPerPct: kpp, range20: st.range20, usable: v.usable }) : null;
    const log = demo && M.hasHv(kind) ? M.Demo.log(now, kind) : [];
    const drives = new M.Drives({ list: demo && M.hasHv(kind) ? demoDrives(now, bev) : [] });
    const kwHist = [];
    if (demo) for (let i = 119; i >= 0; i--) kwHist.push(M.Demo.values(now - i * 1000, kind).kw);
    const S = {
        kind: kind, demo: !!demo, status: demo ? 'LIVE' : 'WAIT', now: now, settings: st, v: v, est: est, kpp: kpp, newKwh: newKwh, soh: soh, reserve: reserve,
        charge: log.length ? log[log.length - 1] : null, charging: false, log: log, totals: M.logTotals(log, now, st.price, UI.T.carTime), drives: drives,
        energy: demo ? { used: 3.42, regen: 0.71, net: 2.71, climate: 0.48, peak: 62, peakRegen: 38 } : {}, kwHist: kwHist, kwSeq: demo ? 1 : null,
        bands: model.bands(), sohHist: demo && M.hasHv(kind) && isNum(soh) ? [[202601, 3.1], [202603, 2.6], [202605, 2.2], [202607, 1.5], [202609, 1.1], [202611, 0.4], [202612, 0]].map((q) => [q[0], Math.round((soh + q[1]) * 10) / 10]) : [],
        tank: demo && kind === 'phev' ? { days: 104, note: 'Filled 104 days ago.', month: 3.8 } : {},
        raws: demo ? [{ name: 'charge', id: '07 DDBC', ok: true, bytes: '62 DD BC 02 44' }, { name: 'pack V', id: '07 DDB4', ok: true, bytes: '62 DD B4 89 80' },
            { name: 'SOH', id: '07 6335', ok: false, why: 'NRC 31 request out of range' }] : [],
    };
    S.has = (k) => (k === 'soc' ? isNum(v.soc) : k === 'kw' ? isNum(v.kw) : k === 'batt' ? !!v.batt : k === 'limits' ? !!v.limits : k === 'mode' ? !!v.mode : v[k] != null);
    return S;
}
function demoDrives(now, bev) {
    const H = 3600000, mk = (hAgo, km, share, starts, kwh, regen) => ({ start: now - hAgo * H, end: now - hAgo * H + km / 40 * H, km: km, evKm: bev ? km : km * share,
        starts: bev ? 0 : starts, cold: bev ? 0 : Math.min(starts, 1), kwh: kwh, regen: regen, temps: bev || !starts ? undefined : [[34, 41]].concat(starts > 1 ? [[78, 86]] : []),
        fuel0: bev ? undefined : 30, fuel1: bev ? undefined : 30 - km * (1 - share) * 0.065 });
    const older = [];
    for (let i = 29; i >= 8; i--) {
        const km = 9 + (i * 7) % 26, share = bev ? 1 : 0.25 + ((i * 13) % 70) / 100;
        older.push(mk(i * 24 + 6, km, share, bev ? 0 : Math.round((1 - share) * 4), bev ? km * (0.15 + ((i * 5) % 7) / 100) : km * share * (0.15 + ((i * 3) % 5) / 100), km * 0.025));
    }
    return older.concat([mk(150, 22, 0.55, 3, 2.9, 0.5), mk(126, 31, 0.4, 4, 3.6, 0.6), mk(102, 8, 1, 0, 1.4, 0.3), mk(78, 48, 0.3, 6, 4.8, 0.7), mk(54, 12, 0.92, 1, 2.1, 0.4),
        mk(30, 19, 0.74, 2, 2.9, 0.6), mk(9, 6.5, 1, 0, 1.1, 0.2), mk(2.5, 17.3, 0.68, 2, 2.6, 0.5)]);
}

module.exports = { draw, rowsFor, tabsFor, sample, NOOP, DEFAULTS, APP_ROWS, DEMO_ROW, DEMO_KIND, INFO, TOPICS, TITLE, PAGES };
