// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * Standby's pages: pure drawing from the values, no car wiring, so the same code draws the head unit's screen
 * and the screenshots on a PC.
 *
 *   draw(cv, v, st, t, act)
 *     v:   the values (main.js live(), or the demo): outside, outsideHist, volts, voltsHist, charge, range, fuelL,
 *          doors, windows, locked, seats, wheel, climate, ac, blower, drives, has(key)
 *     st:  { page: 'main' | 'help' | 'settings', tab, topic, settings, status, statusColor, demo, now, menuA, nightP, report (lib/report.js Flow) }
 *     act: { tab(i), help(), settings(), back(), topic(i), set(key, v), wake() }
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
const E = (function () { try { return require('./garage_engine'); } catch (e) { return require('../../lib/engine'); } })();
const UNITS = (function () { try { return require('./garage_units'); } catch (e) { return require('../../lib/units'); } })();
// the shared Units choice (lib/units.js, T52), set each frame by draw(): values stay metric, only the screen converts
let U = UNITS.of();
const C = UI.C, T = UI.CONTENT_TOP, L = UI.MARGIN, R = UI.W - UI.MARGIN, CW = R - L;
const isNum = M.isNum;
const lit = { literal: true };
const TITLE = 'ЧАСЫ И ПОЕЗДКИ';
const TABS = ['Часы', 'Обзор', 'Поездка'];

const APP_ROWS = [
    { key: 'clock', label: 'Часы', hint: 'Формат 24 часа или 12 часов (AM/PM)', type: 'choice', default: '24',
        options: [['24', '24 ч'], ['12', '12 ч']] },
    { key: 'night', label: 'Ночное затемнение', hint: 'Авто: режим BMW, иначе с 20:00 до 07:00', type: 'choice', default: 'auto',
        options: [['auto', 'Авто'], ['on', 'Вкл.'], ['off', 'Выкл.']] },
    { key: 'menuDelay', label: 'Скрыть меню через', hint: 'На экране часов; касание возвращает меню', type: 'choice', default: 10,
        options: [[5, '5 с'], [10, '10 с'], [30, '30 с'], [0, 'Никогда']] },
    // the one Units choice of every Garage app (lib/units.js, T52)
    UNITS.ROW,
];

/* ---------- the info popups ---------- */

const INFO = {
    clock: { label: "Часы", title: "Стабильное положение цифр", draw: A.slotsArt, text: "Каждая цифра занимает ячейку одинаковой ширины. При смене минуты положение часов не меняется. Используется время головного устройства. Иллюстрация показывает условное время.\n\nЧерез заданное время меню скрывается. Коснитесь экрана, чтобы вернуть его." },
    outside: { label: "За бортом", title: "Температура и гололёд", draw: A.iceArt, text: "Температура наружного воздуха по датчику BMW. На солнце и в медленном движении показание может быть завышено.\n\nПри температуре ниже 3 °C возможен гололёд на мостах и в тени; ниже 0 °C он особенно вероятен.", note: "Штатное предупреждение BMW сохраняется." },
    battery: { label: "АКБ 12 В", title: "Аккумулятор 12 В", draw: A.batteryArt, text: "Напряжение по данным датчика АКБ считывается только на экране часов или обзора. По оценке оригинала: при выключенном двигателе от 12,4 В — норма, ниже 12,2 В нужна зарядка; при работающем двигателе обычно около 14 В.\n\nПроцент заряда отображается по данным BMW, если они доступны. Оценка зависит от температуры, нагрузки и типа аккумулятора." },
    range: { label: "Запас хода", title: "Оценка запаса хода", draw: A.rangeArt, text: "Расчёт BMW по уровню топлива и недавнему расходу. Количество топлива в литрах поступает от датчика уровня." },
    doors: { label: "Двери и окна", title: "Всё ли закрыто?", draw: A.doorsArt, text: "Состояние дверей по данным BMW. Окна и центральный замок отображаются, если автомобиль передаёт эти сведения. Открытые элементы перечисляются на карточке." },
    heat: { label: "Обогрев", title: "Обогрев сидений и руля", draw: A.heatArt, text: "Уровни обогрева передних сидений (1–3) и состояние обогрева руля. Оранжевый — включён, серый — выключен. Без штатного обогрева руля значок не отображается. Приложение только показывает данные, не управляет обогревом." },
    climate: { label: "Климат", title: "Климатическая установка", draw: A.climateArt, text: "Состояние климатической установки и кондиционера, а также уровень вентилятора по данным BMW." },
    drive: { label: "Поездка", title: "Показатели поездки", draw: A.driveArt, text: "Поездка начинается при движении и завершается после трёх минут стоянки. Расстояние рассчитывается по скорости, а средняя скорость — по расстоянию и времени от начала до последнего движения.\n\nРасход — среднее значение бортового компьютера (поездка 1), если оно доступно." },
    electric: { label: "Батарея", title: "Высоковольтная батарея", draw: A.batteryArt, text: "Заряд и запас хода гибрида или электромобиля; при зарядке — мощность и время до целевого уровня. Эти данные предоставляет оригинальное приложение Electric из Paget96 Garage, если оно установлено. Дополнительных запросов к автомобилю нет." },
    today: { label: "Сегодня", title: "Поездки за день", draw: A.dayArt, text: "Пробег с полуночи, по каждой поездке. Записи хранятся на головном устройстве и сохраняются после перезапуска. В новый день учёт начинается заново." },
};

/* ---------- small helpers ---------- */

const f = (v, d) => (isNum(v) ? v.toFixed(d || 0) : '--');
function hm(min) {
    if (!isNum(min)) return '--';
    const m = Math.round(min);
    return m < 60 ? m + ' мин' : Math.floor(m / 60) + ' ч ' + (m % 60) + ' мин';
}
/** Temperature, distance and speed in the chosen units, with the unit. */
const deg = (c, d) => f(U.temp(c), d) + ' ' + U.tempU;
const dist = (km, d) => f(U.dist(km), d) + ' ' + U.distU;
/** The ice warning's words: the rule is 3 °C, said in the chosen units. */
function iceText(r) { return r && r.level === 'possible' ? 'Гололёд возможен ниже ' + deg(M.ICE_BELOW) : r ? r.text : ''; }
function iceColour(t) { const r = M.iceRisk(t); return !r ? 'dim' : r.level === 'none' ? 'ok' : 'info'; }
/** The 12 V battery's colour by lib/engine.js batteryLevel, the same levels as Health (F69). */
function voltColour(v) { return E.batteryLevel(v) || 'dim'; }

/* ---------- head: the menu that fades on the Clock page ---------- */

const bgAt = (y) => M.mixColour(C.bgTop, C.bgBottom, Math.max(0, Math.min(1, y / (UI.H - 1))));

function head(cv, st, act) {
    UI.background(cv);
    const a = st.tab === 0 && st.menuA != null ? st.menuA : 1, on = a > 0.5;
    UI.tabs(cv, TABS, st.tab, { w: tabsWidth(cv), onSelect: on ? act.tab : null });
    UI.title(cv, TITLE, null, null, { clock: false });
    // the small clock under the name, on the app's own time; in the Standard layout the car's own clock shows instead
    if (UI.clock && !(UI.standard && UI.standard(cv))) UI.clock(cv, UI.MARGIN, UI.CLOCK_CY, st.now);
    UI.header(cv, { status: st.status, statusColor: st.statusColor, demo: !!st.demo, onDemo: on ? act.demoOff : null,
        onHelp: on ? act.help : null, onSettings: on ? act.settings : null });
    // with the side menu (the car's full screen layout): it slides away with the same timing, the clock gets the screen
    const railMode = UI.railOn && UI.railOn(cv);
    if (railMode) UI.setRailShown(st.tab === 0 ? a : 1);
    if (a < 1 && !railMode) {
        // the menu fades: the page's own background laid over it, more and more (works on both render paths)
        const k = 1 - a;
        cv.fillRect(0, 0, UI.W, T - 6, [].concat(rgb(bgAt(50)), [Math.round(255 * k)]));
        if (k > 0.7) cv.text('Коснитесь для меню', R, 44, 15, M.mixColour(bgAt(44), C.dim, (k - 0.7) / 0.3), { align: 'right', literal: true });
        // the demo stays plain with the menu gone (D26): the DEMO badge in the pill's place, on top of the fade
        if (st.demo) UI.demoBadge(cv, UI.pillX(cv), UI.HEAD_CY, true, act.demoOff);
    }
    // a tap brings the menu back (and keeps it while it shows): the whole page when it is gone, the content when not
    if (st.tab === 0 && cv.target && act.wake) {
        const rx = railMode && !on ? -UI.railW() : 0, eh = railMode ? UI.bottom() + 20 : UI.H;
        cv.target(rx, on ? T : 0, UI.W - rx, on ? eh - T : eh, act.wake, 'sbwake', 0);
    }
}
const rgb = (hex) => { const n = parseInt(hex.slice(1), 16); return [n >> 16 & 255, n >> 8 & 255, n & 255]; };
/** Three tabs: the bar hugs them (I18), no arrows or dots. */
function tabsWidth(cv) {
    const w = TABS.reduce((s, x) => s + Math.ceil(cv.textWidth(x, 20, { font: 'bold' })) + 56 + 8, 0) - 8;
    return w + 2 * (6 + 4);
}

/* ---------- Clock ---------- */

const CLOCK_SIZE = 190, CLOCK_BASE = 368, STEPS = 12;
let clockDy = 0;     // the clock block moved down to the middle of a taller page (the car's full screen)
/** One glyph of the big clock as a cached layer: the glyph with a soft glow, centred in its slot. */
function digit(cv, ch, x, w, col) {
    if (ch === ' ') return;
    const pad = 24, lh = CLOCK_SIZE + 2 * pad;
    cv.blit(UI.layer('sbdigit|' + ch + '|' + w + '|' + col, w + 2 * pad, lh, (c) =>
        UI.glowText(c, ch, pad + w / 2, pad + CLOCK_SIZE * 0.82, CLOCK_SIZE, col, { font: 'num', align: 'center' }, 8, 0.8), cv.textScale),
    x - pad, CLOCK_BASE + clockDy - CLOCK_SIZE * 0.82 - pad);
}

function pageClock(cv, v, st) {
    const now = UI.T.carTime(st.now), p = Math.round((st.nightP || 0) * STEPS) / STEPS;
    // at night the clock goes to the app's own colour, dimmer (owner 2026-12-02 00:15: the warm brown did not go with
    // the rest); it follows the accent, so the ambient light's colour too when the theme follows it
    const hex = (c) => '#' + c.slice(0, 3).map((n) => Math.round(n).toString(16).padStart(2, '0')).join('');
    const nightBig = hex(UI.mix(C.accent, '#06162e', 0.38)), nightSmall = hex(UI.mix(C.accent, '#06162e', 0.5));
    const big = M.mixColour(C.text, nightBig, p), small = M.mixColour(C.dim, nightSmall, p), val = M.mixColour(C.text, nightBig, p);
    const tt = M.timeText(now, st.settings.clock);
    const sl = M.digitSlots(tt.text, (ch) => cv.textWidth(ch, CLOCK_SIZE, { font: 'num' }), 4);
    // the centre of what shows: with the side menu gone the clock moves to the middle of the whole screen
    const cxs = UI.W / 2 - (UI.railOn && UI.railOn(cv) ? (UI.railW() / 2) * (1 - UI.railShown()) : 0);
    const x0 = Math.round(cxs - sl.w / 2);
    clockDy = UI.railOn && UI.railOn(cv) ? Math.round((UI.bottom() - 504) / 2) : 0;
    sl.slots.forEach((s) => digit(cv, s.ch, x0 + s.x, Math.round(s.w), big));
    if (tt.ampm) cv.text(tt.ampm, x0 + sl.w + 18, CLOCK_BASE + clockDy - 8, 30, small, { font: 'bold', literal: true });
    cv.text(M.dateText(now), cxs, 438 + clockDy, 24, small, { align: 'center', literal: true });
    // the small values under the date, only those the car reports
    const items = [];
    if (v.has('outside')) items.push([deg(v.outside), 'За бортом', M.iceRisk(v.outside) && M.iceRisk(v.outside).level !== 'none' && p < 0.5 ? C.blue : val]);
    if (v.has('volts')) items.push([f(v.volts, 1) + ' В', 'АКБ', val]);
    else if (v.has('charge')) items.push([f(v.charge, 0) + ' %', 'АКБ', val]);
    if (v.has('range')) items.push([dist(v.range), 'Запас хода', val]);
    if (v.has('electric') && v.electric && isNum(v.electric.soc)) items.push([f(v.electric.soc, 0) + ' %', v.electric.charging ? 'Зарядка' : 'Заряд батареи', val]);
    const gap = 240, xs = cxs - (items.length - 1) * gap / 2;
    items.forEach((it, i) => {
        cv.text(it[0], xs + i * gap, 486 + clockDy, 24, it[2], { font: 'bold', align: 'center', literal: true });
        cv.text(it[1], xs + i * gap, 510 + clockDy, 15, small, { align: 'center', literal: true });
    });
}

/* ---------- Glance ---------- */

/** A card that says a word or two instead of a number: big bold text, a coloured line under it. */
function wordCard(cv, x, y, w, h, label, big, sub, color, info, extra) {
    UI.card(cv, x, y, w, h, label, { info: info });
    const maxBig = extra ? Math.max(100, Math.floor(w * 0.57) - 24) : w - 40;
    const bigSize = Math.min(44, 44 * maxBig / Math.max(1, cv.textWidth(big, 44, { font: 'bold', literal: true })));
    cv.text(big, x + 20, y + 88, bigSize, C.text, { font: 'bold', literal: true });
    if (extra) extra(cv, x, y, w, h);
    if (sub) { const size = Math.min(15, 15 * (w - 40) / Math.max(1, cv.textWidth(sub, 15, lit))); cv.text(sub, x + 20, y + h - 13, size, UI.STATUS[color] || color || C.dim, lit); }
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
    const word = isNum(lvl) ? (lvl ? 'Руль ' + lvl : 'Руль выкл.') : 'Руль';
    cv.text(word, cx, cy + 37, 14, on ? C.orange : C.dim, { align: 'center', literal: true });
}

/** The cards this car can fill, in a fixed order. */
function glanceCards(v) {
    const out = [];
    if (v.has('outside')) {
        const r = M.iceRisk(v.outside);
        // the colour and the warning go by the real °C; the number, its chart and the words follow Units
        out.push({ kind: 'stat', g: { label: 'За бортом', value: U.temp(v.outside), decimals: 0, unit: U.tempU, sub: iceText(r), color: iceColour(v.outside),
            history: U.imperial && v.outsideHist ? v.outsideHist.map(U.temp) : v.outsideHist, minSpan: 2, spanLabel: '−10 мин', seq: v.histSeq, slots: 60, every: 10000, info: INFO.outside } });
    }
    if (v.has('volts')) {
        out.push({ kind: 'stat', g: { label: 'АКБ 12 В', value: v.volts, decimals: 1, unit: 'В', color: voltColour(v.volts),
            sub: ({ ok: 'В норме', warm: 'Снижается', bad: 'Нужна зарядка' }[E.batteryLevel(v.volts)] || '') + (v.has('charge') ? ', заряд ' + f(v.charge) + ' %' : ''),
            history: v.voltsHist, minSpan: 2, spanLabel: '−10 мин', seq: v.histSeq, slots: 60, every: 10000, info: INFO.battery } });
    } else if (v.has('charge')) {
        out.push({ kind: 'stat', g: { label: 'АКБ 12 В', value: v.charge, unit: '%', sub: 'Заряд по данным BMW', color: v.charge >= 70 ? 'ok' : 'warm', info: INFO.battery } });
    }
    // a range warning per drive type (F69): under 60 km with a tank, under 50 km on an electric car (lib/engine.js)
    const el = v.has('electric') && v.electric && isNum(v.electric.soc) ? v.electric : null, warnKm = E.rangeWarnKm(el ? el.kind : null);
    if (v.has('range')) out.push({ kind: 'stat', g: { label: 'Запас хода', value: U.dist(v.range), unit: U.distU, sub: v.has('fuelL') ? 'Топливо ' + f(v.fuelL) + ' л' : 'Оценка BMW', color: v.range < warnKm ? 'warm' : 'ok', info: INFO.range } });
    // the high-voltage battery (from the Electric app): charge, electric range, charging
    if (el) {
        const sub = el.charging ? 'Зарядка' + (isNum(el.kw) ? ' ' + f(Math.abs(el.kw), 1) + ' кВт' : '') + (isNum(el.eta) ? ', ' + hm(el.eta) + ' – ' + (el.target || 80) + ' %' : '')
            : el.kind === 'phev' && isNum(el.range) ? 'Запас хода на электротяге ' + dist(el.range) : 'Не заряжается';
        out.push({ kind: 'stat', g: { label: el.kind === 'phev' ? 'Батарея гибрида' : 'Батарея', value: el.soc, unit: '%', sub: sub, color: el.charging ? 'ok' : el.soc < 20 ? 'warm' : 'ok', info: INFO.electric } });
    }
    if (v.has('doors')) {
        const open = (v.doors || []).map((id) => ({ driver: 'Передняя левая', passenger: 'Передняя правая', 'rear left': 'Задняя левая', 'rear right': 'Задняя правая' }[id] || id));
        if (v.has('hood') && v.hood) open.push('Капот');
        if (v.has('trunk') && v.trunk) open.push('Багажник');
        if (v.windows && v.windows.open) open.push('Окна: ' + v.windows.open);
        const big = !open.length ? 'Всё закрыто' : 'Открыто: ' + open.length;
        const sub = open.length ? open.join(', ') : v.locked === true ? 'Заперто' : v.locked === false ? 'Отперто' : '';
        out.push({ kind: 'word', label: v.windows ? 'Двери и окна' : 'Двери', big: big, sub: sub, color: open.length ? 'warm' : v.locked === false ? 'warm' : 'ok', info: INFO.doors,
            // the car from above, as in the help: open doors, bonnet and boot swung out in amber (owner, 2026-11-27 00:00)
            extra: (cv, x, y, w, h) => { const hh = (h || 180) - 64, k = Math.min(0.62, hh / 310); A.carState(cv, x + w - 40 - 64 * k, y + 54 + hh / 2, k,
                { doors: v.doors || [], hood: v.has('hood') ? v.hood : null, trunk: v.has('trunk') ? v.trunk : null }); } });
    }
    if (v.has('seats') || v.has('wheel')) {
        const s = v.seats || {}, parts = [];
        if (isNum(s.DR)) parts.push('Водитель: ' + (s.DR || 'выкл.'));
        if (isNum(s.PS)) parts.push('Пассажир: ' + (s.PS || 'выкл.'));
        const wl = v.has('wheelLevel') && isNum(v.wheelLevel) ? v.wheelLevel : null;
        if (v.has('wheel')) parts.push('Руль ' + (wl ? wl : v.wheel ? 'вкл.' : 'выкл.'));
        const anyOn = (s.DR || 0) + (s.PS || 0) > 0 || v.wheel;
        out.push({ kind: 'word', label: v.has('seats') ? 'Обогрев сидений и руля' : 'Обогрев руля', big: anyOn ? 'Обогрев' : 'Выкл.', sub: parts.join(', '), color: anyOn ? 'accent' : 'dim', info: INFO.heat,
            extra: (cv, x, y, w) => {
                // right aligned: the seats' bars, then the wheel (only what the car reports)
                const seats = (isNum(s.DR) ? 1 : 0) + (isNum(s.PS) ? 1 : 0), wheel = v.has('wheel');
                const need = (seats ? seats * 118 - 22 : 0) + (wheel ? (seats ? 24 : 0) + 40 : 0);
                // beside the big word where the card is wide, else on a row under it
                const under = w - 40 - need < 190, gy = under ? y + 112 : y + 64;
                let bx = under ? x + 22 : x + w - 36 - need;
                if (isNum(s.DR)) { seatBars(cv, bx, gy, s.DR, 'Водитель'); bx += 118; }
                if (isNum(s.PS)) { seatBars(cv, bx, gy, s.PS, 'Пассажир'); bx += 118; }
                if (wheel) wheelGlyph(cv, bx + (seats ? 2 : 0) + 20, gy + 5, !!v.wheel || !!wl, wl);
            } });
    }
    if (v.has('climate')) {
        const parts = [];
        if (v.ac === true || v.ac === false) parts.push('Кондиционер: ' + (v.ac ? 'вкл.' : 'выкл.'));
        if (isNum(v.blower)) parts.push('Вентилятор: ' + v.blower);
        out.push({ kind: 'word', label: 'Климат', big: v.climate ? 'Вкл.' : 'Выкл.', sub: parts.join(', '), color: v.climate ? 'ok' : 'dim', info: INFO.climate });
    }
    return out;
}

function pageGlance(cv, v) {
    const cards = glanceCards(v);
    if (!cards.length) {
        UI.card(cv, L, T, CW, UI.hh());
        cv.text('Ожидание данных автомобиля', UI.W / 2, T + 190, 30, C.dim, { font: 'bold', align: 'center', literal: true });
        cv.text('Карточки появятся после получения данных BMW.', UI.W / 2, T + 228, 16, C.dim, { align: 'center', literal: true });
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
    UI.card(cv, L, T, lw, UI.hh(), s && s.live ? 'Текущая поездка' : 'Поездка', { info: INFO.drive });
    if (!s) {
        cv.text('Сегодня ещё не было поездок', L + lw / 2, T + 190, 30, C.dim, { font: 'bold', align: 'center', literal: true });
        cv.text('Учёт начнётся автоматически при движении.', L + lw / 2, T + 226, 16, C.dim, { align: 'center', literal: true });
    } else {
        const rows = [['Расстояние', dist(s.km, 1)], ['Время', hm(s.min)]];
        if (isNum(s.avg)) rows.push(['Средняя скорость', f(U.speed(s.avg), 0) + ' ' + U.speedU]);
        if (isNum(s.fuel)) rows.push(['Расход по БК', f(s.fuel, 1) + ' л/100 км']);
        if (isNum(s.lo)) { const lo = U.temp(s.lo), hi = U.temp(s.hi); rows.push(['За бортом', Math.round(lo) === Math.round(hi) ? deg(s.lo) : f(lo) + ' – ' + deg(s.hi)]); }
        rows.push(['Начало', M.shortTime(s.start, st.settings.clock) + (s.live ? ', в пути' : '')]);
        rows.forEach((r, i) => {
            const y = T + 76 + i * 52;
            cv.text(r[0], L + 20, y, 18, C.dim, lit);
            cv.text(r[1], L + lw - 20, y, 22, C.text, { font: 'bold', align: 'right', literal: true });
            if (i < rows.length - 1) cv.fillRect(L + 20, y + 22, lw - 40, 1, C.line);
        });
    }
    const rx = L + lw + 14, rw = R - rx;
    if (!day || !day.n) {
        UI.card(cv, rx, T, rw, UI.hh(), 'Сегодня', { info: INFO.today });
        cv.text('Сегодня поездок не было', rx + rw / 2, T + 200, 22, C.dim, { font: 'bold', align: 'center', literal: true });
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
    UI.chart(cv, rx, T, rw, UI.hh() - 40, [{ values: vals, color: 'accent' }], { label: 'Сегодня', info: INFO.today, min: 0, max: Math.max(5, U.dist(day.km) * 1.15), yUnit: U.distU, xLabels: xl });
    cv.text('Поездок: ' + day.n + ', ' + dist(day.km, 1) + ', ' + hm(day.min), rx + 20, T + UI.hh() - 14, 17, C.text, lit);   // under the chart, which ends 40 above the card's bottom
}

/* ---------- How to use ---------- */

const TOPICS = [
    { title: "Часы", draw: A.slotsArt, text: "Крупные часы для ожидания и ночных поездок. Цифры остаются в одинаковых ячейках и не смещаются при смене минуты. На иллюстрации показано условное время.\n\nПод часами — дата, наружная температура, напряжение или заряд АКБ 12 В и запас хода, если автомобиль передаёт эти данные." },
    { title: "Скрытие меню", draw: A.menuArt, text: "На странице часов меню скрывается через заданное время. Коснитесь экрана, чтобы вернуть его." },
    { title: "Ночной режим", draw: A.nightArt, text: "Ночью часы становятся менее яркими. Автоматический режим следует за штатным дневным и ночным режимом BMW; если сигнал недоступен — с 20:00 до 07:00. Затемнение можно включить или выключить вручную." },
    { title: "Обзор", draw: A.iceArt, text: "Температура и предупреждение о гололёде, АКБ 12 В, запас хода, двери и окна, обогрев сидений и руля, климат. Карточка появляется только после получения соответствующих данных." },
    { title: "Поездка", draw: A.dayArt, text: "Текущая или последняя поездка: расстояние, время, средняя скорость, расход топлива и наружная температура. В разделе «Сегодня» — все поездки за день, с сохранением при перезапуске." },
    { title: "Только чтение", draw: A.doorsArt, text: "Приложение не изменяет настройки автомобиля, обогрев или климат. Напряжение АКБ считывается только на экране часов или обзора. Остальные данные поступают из штатных сигналов BMW." },
    UI.DEMO_TOPIC,
    { title: 'Авторство', text: "Based on Paget96 Garage by Danijel Markov (Paget96) - github.com/Paget96/Paget96-Garage\n\n«Часы и поездки» — самостоятельная русская модификация Standby. Не является официальным приложением автора оригинала." },
];

// How to use: Standby's topics, then Send a report (the same in every app)
const HELP_TOPICS = TOPICS.concat([UI.REPORT_TOPIC]);

const PAGES = [pageClock, pageGlance, pageDrive];

function draw(cv, v, st, t, act) {
    U = UNITS.of((st.settings || {}).units);
    if (st.page === 'help') {
        UI.howToUse(cv, HELP_TOPICS, st.topic || 0, t, { title: TITLE, onSelect: act.topic, onBack: act.back, onSettings: act.settings });
    } else if (st.page === 'settings' && st.report && st.report.active()) {
        UI.reportPage(cv, st.report, t, { title: TITLE, onHelp: () => { st.report.close(); act.help(); } });
    } else if (st.page === 'settings') {
        UI.settingsPage(cv, (st.demo ? [E.DEMO_ROW] : []).concat(APP_ROWS), st.settings, act.set, { title: TITLE, appLabel: 'Часы и поездки', onBack: act.back, onHelp: act.help,
            onReport: st.report ? () => st.report.open() : null, onLog: st.report ? () => st.report.openLog() : null });
    } else {
        head(cv, st, act);
        PAGES[st.tab || 0](cv, v, st, act);
    }
    UI.overlay(cv, t);
}

/** Every setting's default: the Display block and Standby's own rows. */
const DEFAULTS = {};
UI.DISPLAY_SETTINGS.concat(APP_ROWS, [E.DEMO_ROW]).forEach((r) => { DEFAULTS[r.key] = r.default; });

module.exports = { draw, TABS, TOPICS, APP_ROWS, INFO, PAGES, DEFAULTS, glanceCards, TITLE };
