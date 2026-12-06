'use strict';
// Historic maintenance must survive a restart and must never move the interval
// backwards, write BMW/CBS data, or save before the explicit confirmation.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');
const root = path.resolve(__dirname, '../..'), app = path.join(root, 'apps/service'), kit = path.join(root, 'kit/runtime');
const load = Module._load;
Module._load = function(req, parent, isMain) {
    assert(!/^(\.\/kit\/)?(diag|dids|readonly-diag)$/.test(req), 'Personal service entries must not open diagnostics');
    if (req.indexOf('./kit/') === 0) return load.call(this, path.join(kit, req.slice(6)), parent, isMain);
    return load.call(this, req, parent, isMain);
};
const History = require(path.join(app, 'own_history'));
const Extras = require(path.join(app, 'extras'));
const More = require(path.join(app, 'more'));
const {ITEMS, status} = require(path.join(app, 'own_items'));
const {Recorder} = require(path.join(kit, 'record'));
const {theme} = require(path.join(kit, 'themes'));
const spec = require(path.join(app, 'app.json'));
const clock = Date.now, today = new Date(2026, 11, 6, 12).getTime();
Date.now = () => today;
const logger = {info() {}, warn() {}, error() {}};
const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'service-history-'));
// Fictional round odometer for these persistence tests; no vehicle telemetry.
const backgrounds = [];
let checks = 0;
function ok(condition, message) { assert(condition, message); checks++; }
function parse(km, day, odo) { return History.parse(km, day, today, odo === undefined ? 70000 : odo); }
function input(sheet, key, value) { sheet.field(key); for (const digit of value) sheet.type(digit); }
function draw(sheet) { const frame = new Recorder(1600, 546); frame.own = true; return sheet.draw(frame, theme()); }
function click(sheet, key) { const target = draw(sheet).find(t => t.key === key); assert(target, key); return target.act(); }
async function setup(dir, opts) {
    const values = {demo: 'off'};
    spec.settings.forEach(s => { if (s.key && s.key !== 'demo') values[s.key] = s.default; });
    Object.assign(values, opts || {});
    const bg = await Extras.background({dataDir: dir, log: logger, signals: {watch() { return Promise.resolve({}); }}});
    backgrounds.push(bg); bg.v.odo = 70000; bg.v.at = today;
    let active;
    const more = More.create({background: bg, spec, log: logger, settings: {get: key => values[key]}, sheet: sh => { active = sh; return true; }}, () => {});
    return {bg, more, sheet: () => active};
}
(async () => {
    ok(parse('64 500', '15102026').entry.km === 64500, 'formatted mileage is accepted');
    ok(parse('64500', '15.10.2026').entry.at === new Date(2026, 9, 15).getTime(), 'DD.MM.YYYY uses the local calendar');
    for (const data of [['', '15102026'], ['-1', '15102026'], ['12.5', '15102026'], ['70001', '15102026'],
        ['64500', '31022026'], ['64500', '29022025'], ['64500', '07122026'], ['64500', '151026'], ['64500', '01121969']]) {
        ok(!!parse(data[0], data[1]).error, 'invalid entry rejected: ' + data.join(' / '));
    }
    ok(!!parse('64500', '29022024').entry && !!parse('64500', '06122026').entry, 'leap date and today are accepted');
    ok(!!parse('64500', '15102026', null).entry, 'known historical mileage can be entered without a live odometer');
    let a = await setup(folder);
    a.more.openOwn({ownKey: 'oil', demo: false});
    const card = a.sheet();
    card.move(1); card.press(); // second action: previous service
    let sheet = a.sheet();
    ok(sheet !== card && sheet.title === 'Record previous service', 'details open the historical entry form');
    draw(sheet); sheet.press(); sheet.move(2); sheet.press(); sheet.move(1); sheet.press();
    ok(sheet.values.mileage === '12', 'iDrive controller selects the mileage field and number buttons');
    input(sheet, 'mileage', '64500'); input(sheet, 'date', '15102026');
    click(sheet, 'review');
    ok(sheet.review && !fs.existsSync(path.join(folder, 'own.json')), 'review does not save before confirmation');
    ok(click(sheet, 'cancel') === 'close' && !a.bg.own.oil, 'cancel from review leaves the journal untouched');
    a.more.openOwn({ownKey: 'oil', demo: false}); a.sheet().move(1); a.sheet().press(); sheet = a.sheet();
    input(sheet, 'mileage', '64500'); input(sheet, 'date', '15102026');
    click(sheet, 'review'); click(sheet, 'edit');
    ok(!sheet.review && sheet.values.mileage === '64500', 'editing from review preserves the entered values');
    click(sheet, 'review');
    ok(click(sheet, 'save') === 'close', 'explicit Save commits the entry');
    let saved = JSON.parse(fs.readFileSync(path.join(folder, 'own.json'), 'utf8'));
    ok(saved.oil.km === 64500 && saved.oil.history.length === 1, 'personal journal stores the exact historical mileage');
    ok(status(ITEMS[0], 10000, saved.oil, 70000, today).left === 4500, 'remaining interval starts at the entered mileage');
    a.bg.stop(); a = await setup(folder);
    ok(a.bg.own.oil.at === new Date(2026, 9, 15).getTime() && a.bg.own.oil.km === 64500, 'date and mileage survive a real disk reload');
    let result = a.more.recordPrevious('oil', {mileage: '55000', date: '15032026'});
    ok(!result.error && result.previous, 'an earlier service can be added to history');
    ok(a.bg.own.oil.km === 64500 && a.bg.own.oil.history.map(e => e.km).join(',') === '55000,64500', 'later service remains the interval base');
    result = a.more.recordPrevious('oil', {mileage: '60000', date: '15112026'});
    ok(!!result.error && a.bg.own.oil.history.length === 2, 'decreasing mileage on a later date is rejected');
    result = a.more.recordPrevious('oil', {mileage: '65000', date: '15022026'});
    ok(!!result.error && a.bg.own.oil.history.length === 2, 'larger mileage on an earlier date is rejected');
    result = a.more.recordPrevious('oil', {mileage: '64500', date: '15102026'});
    ok(!!result.error && a.bg.own.oil.history.length === 2, 'duplicate date and mileage are not saved twice');
    result = a.more.recordPrevious('oil', {mileage: '65000', date: '15102026'});
    ok(!result.error && a.bg.own.oil.km === 65000, 'same-day later mileage becomes the latest service');
    result = a.more.recordPrevious('oil', {mileage: '64800', date: '15102026'});
    ok(!result.error && result.previous && a.bg.own.oil.km === 65000, 'same-day older mileage stays in history');
    const before = fs.readFileSync(path.join(folder, 'own.json'), 'utf8'), oldState = JSON.stringify(a.bg.own);
    const rename = fs.renameSync;
    fs.renameSync = () => { throw new Error('simulated unavailable storage'); };
    try { result = a.more.recordPrevious('oil', {mileage: '68000', date: '15112026'}); } finally { fs.renameSync = rename; }
    ok(!!result.error && JSON.stringify(a.bg.own) === oldState, 'failed save rolls the in-memory journal back');
    ok(fs.readFileSync(path.join(folder, 'own.json'), 'utf8') === before, 'failed replacement preserves the previous file');
    // Review must be checked again at save time: live data or another edit can change meanwhile.
    a.more.openOwn({ownKey: 'oil', demo: false}); a.sheet().move(1); a.sheet().press(); sheet = a.sheet();
    input(sheet, 'mileage', '68000'); input(sheet, 'date', '15112026'); click(sheet, 'review');
    a.bg.v.odo = 67000;
    ok(click(sheet, 'save') === null && !!sheet.error && a.bg.own.oil.km === 65000, 'confirmation revalidates the live odometer');
    a.bg.v.odo = 70000;
    result = a.more.recordPrevious('brakeFluid', {mileage: '55000', date: '15032026'});
    ok(!result.error && status(ITEMS.find(i => i.key === 'brakeFluid'), 24, a.bg.own.brakeFluid, null, today).state === 'ok', 'calendar intervals use the historical date');
    const legacy = History.insert({km: 50000, at: new Date(2026, 4, 1).getTime()}, {km: 40000, at: new Date(2025, 4, 1).getTime()});
    ok(!legacy.error && legacy.record.km === 50000 && legacy.record.history.length === 2, 'legacy records without history remain intact');
    const full = {history: Array.from({length: 30}, (_, i) => ({km: 30000 + i * 1000, at: new Date(2026, 9, i + 1).getTime()}))};
    ok(!!History.insert(full, {km: 10000, at: new Date(2025, 0, 1).getTime()}).error, 'full history never silently drops the just-entered older record');
    const demoDir = fs.mkdtempSync(path.join(os.tmpdir(), 'service-history-demo-'));
    const demo = await setup(demoDir, {demo: 'on'});
    result = demo.more.recordPrevious('oil', {mileage: '45000', date: '15102026'});
    ok(!result.error && !fs.existsSync(path.join(demoDir, 'own.json')) && !demo.bg.own.oil, 'demo imports do not modify the real journal');
    demo.bg.stop(); fs.rmdirSync(demoDir);
    console.log('service history: ' + checks + ' checks passed');
})().then(() => { backgrounds.forEach(bg => bg.stop()); Date.now = clock; }, error => {
    backgrounds.forEach(bg => bg.stop()); Date.now = clock; console.error(error.stack || error); process.exitCode = 1;
});
