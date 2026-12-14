'use strict';
// Render states that need stored journeys, sensor data or a previous startup failure.
const assert = require('assert');
const path = require('path');
const dist = path.resolve(process.argv[2] || 'dist');
require('./test_ru_gforce_layout')(dist);

function screen(app, draw) {
    const dir = path.join(dist, app, 'source/javascript');
    const kit = path.join(dir, 'kit');
    const {Recorder} = require(path.join(kit, 'record'));
    const {theme} = require(path.join(kit, 'themes'));
    const {getLanguage, t} = require(path.join(kit, 'i18n'));
    assert.strictEqual(getLanguage(), 'ru');
    const lines = [];
    const frame = new Recorder(1600, 546);
    const original = frame.text.bind(frame);
    frame.text = (text, x, y, size, colour, options) => {
        const value = options && options.literal ? String(text) : t(text);
        // Right-hand battery history panel ends at x=1576, with a footnote at y=472.
        if (app === 'service' && x === 1064 && y >= 204 && y !== 472 && y !== 492) {
            assert(y < 460 && frame.textWidth(value, size, {literal: true}) <= 488, value);
        }
        // Three battery tiles have 466 px for each single-line voltage advisory.
        if (app === 'service' && y === 340 && size === 17) {
            assert(frame.textWidth(value, size, {literal: true}) <= 466, value);
        }
        if (app === 'live_adjustments' && x === 820 && size === 16) {
            assert(frame.textWidth(value, size, options) <= 740, value);
        }
        lines.push(value);
        return original(text, x, y, size, colour, options);
    };
    draw(dir, frame, theme());
    return lines.join(' ');
}

screen('live_data', require('./ru-chart-regressions'));

// Drilling into a discovered ECU changes Live Data's tab caption. The demo has no
// connected head unit. Feed these connected/browsing states through both menu renderers.
for (const compact of [false, true]) {
    for (const [source, expected] of [
        ['Unit', 'Блок управления'], ['Unit 2/9', 'Блок управления 2/9'],
        ['Head', 'Головное устройство'], ['Head 4/9', 'Головное устройство 4/9'],
        ['DME 3/9', 'DME 3/9']
    ]) {
        const lines = screen('live_data', (dir, cv, theme) => {
            const G = require(path.join(dir, 'kit/gauges'));
            const tabs = ['Gauges', 'Trips', 'Signals', 'Engine', source, 'Hunter'];
            const badges = [{text: 'DEMO'}, {text: 'KNOB', color: 'accent'}];
            if (compact) {
                tabs.push('Settings');
                G.header(cv, theme, 84, 0, 1256, 80, 'Live Data', tabs, 4, badges, true, true);
            } else {
                G.frame(cv, theme, tabs, 4, badges);
            }
            assert.strictEqual(cv.tabRects.length, tabs.length, source + ': missing touch target');
        });
        assert(lines.includes(expected), source + ': ' + lines);
        assert(lines.includes('Контроллер iDrive'), lines);
    }
}

// The longer xDrive footnote appears while the transfer case is not reporting torque.
for (const torque of [null, { actual: 40 }]) {
    const result = screen('live_adjustments', (dir, cv, theme) => {
        require(path.join(dir, 'ui')).draw(cv, require(path.join(dir, 'kit/gauges')), theme,
            { pages: ['xDrive live'], page: 'xDrive live', xdrive: { torque } });
    });
    assert(result.includes('пробуксовки колёс при скорости выше 5 км/ч'));
    assert.strictEqual(result.includes('на вкладке xDrive.'), !torque);
}

const start = Date.UTC(2026, 9, 1);
const entries = [1, 2, 3, 4, 5].map(i => ({at:start + i * 86400000, rest:12.60, crank:10.20, run:14.1, soc:81}));
function battery(page, state) {
    return screen('service', (dir, cv, theme) => require(path.join(dir, 'battery_view')).draw(cv, theme, page, state));
}
const history = battery('history', {entries});
for (const line of ['Среднее напряжение покоя за последние 5 пусков — 12.60 В.',
    'Среднее минимальное напряжение при пуске — 10.20 В.', '81 %']) assert(history.includes(line), line);
const today = battery('today', {entries, phase:'rest', live:{soc:81,v:12.6},
    cur:{rest:12.6,crank:10.2,runs:[14.1]}, trace:[], now:start});
for (const line of ['На стоянке аккумулятор хорошо держит заряд', 'Генератор заряжает аккумулятор',
    'Напряжение покоя измерено']) assert(today.includes(line), line);
for (const [rest, crank, run] of [[11.9,9.3,12.2], [12.4,9.8,12.9], [12.7,10.4,15.2]]) {
    battery('today', {entries:[], phase:'run', live:{v:run}, cur:{rest,crank,runs:[run]}, trace:[], now:start});
    battery('history', {entries:entries.map((e, i) => Object.assign({}, e, {rest:rest - i * 0.02, crank}))});
}
const down = (mode, doneMs) => ({mode, doneMs, kind:'down', at:start, from:5, to:3,
    startMs:100, pedal:94, kmh:66, gb:82});
const kicks = screen('redline', (dir, cv, theme) => require(path.join(dir, 'shiftpages')).draw(cv, theme, 'kick', {
    kicks:[down('sport',240),down('comfort',480)], armed:false
}));
assert(kicks.includes('240 мс') && kicks.includes('480 мс') && kicks.includes('Среднее время понижения передачи'));
assert(kicks.includes('передача 3 включена за 240 мс'));
function recording(kind, mph) {
    return screen('gforce', (dir, cv, theme) => require(path.join(dir, 'bbview')).draw(cv, theme, 1, {
        list:[{at:start, ms:60000, kind, thinned:true, rows:245, rowsAll:1200}], sel:0, mph,
        settings:{get:() => 0.7}
    }));
}
assert(recording('brake', true).includes('На скорости выше 19 mph замедление'));
assert(recording('brake', false).includes('На скорости выше 30 км/ч замедление'));
assert(recording('sport', false).includes('Строк: 245 из 1200'));
const safe = screen('service', (dir, cv, theme) => require(path.join(dir, 'kit/kitpages')).safeSheet({
    title:'Service', fails:2, last:{step:'background', at:start, error:'EIO 0x11'}
}).draw(cv,theme));
assert(safe.includes('сбоев запуска подряд — 2. Включён базовый режим.'));
assert(safe.includes('EIO 0x11') && safe.includes('при работе в фоне'));
// Synthetic odometer and saved entries exercise strings missing from the empty garage preview.
const garageNow = Date.UTC(2026, 11, 14), dayMs = 86400000;
function garagePage(view, odo, values) {
    return screen('service', (dir, cv, theme) => {
        const g = Object.assign({parts: [], milestones: [], fuel: []}, values);
        require(path.join(dir, 'garage_view')).draw(cv, theme, view, {
            g, live: {odo}, now: garageNow, partType: 'Oil and filter', spec: {settings: []}
        });
    });
}
const parts = garagePage('parts', 72654, {parts: [1, 9, 90].map((age,i) => ({
    type:'Oil and filter', at:garageNow - age * dayMs, km:i === 0 ? 71400 : null
}))});
assert(parts.includes('Выполнено сегодня при пробеге 72 654 км') && parts.includes('Прошло'), parts);
assert(parts.includes('1 254 км назад') && parts.includes('9 дн. назад') && parts.includes('3 мес. назад'), parts);
const unknownOdo = garagePage('parts', null, {parts:[{type:'Tyres', at:garageNow - dayMs}]});
assert(unknownOdo.includes('вчера') && unknownOdo.includes('Выполнено сегодня') && !unknownOdo.includes('при пробеге'), unknownOdo);
const fuel = garagePage('fuel',72654,{pending:{litres:34,before:9,after:43,at:garageNow - dayMs,km:72643}});
assert(fuel.includes('9 л > 43 л, вчера, пробег 72 643 км'), fuel);
const milestones = garagePage('milestones',72654,{milestones:[{km:60000,at:garageNow-103*dayMs},{km:70000,at:garageNow-3*dayMs}]});
assert(milestones.includes('100 дн., в среднем 100 км в день'),milestones);
for(const page of [parts, unknownOdo, fuel, milestones]) assert(!/\b(?:done|today|yesterday|at|ago|months|days|km|since|a day)\b/i.test(page),page);
console.log('PASS Russian Live Data upper menus, battery history, charging state, kickdown comparison, saved trips in mph/km/h and recovery screen, Service garage entries and dates');
