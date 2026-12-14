'use strict';
// Render the shipped RU code with actual font glyphs, including the initially
// empty interval cards and every screen of the previous-service entry flow.
// node kit/tools/test_service_intervals_layout.js [dist or service JS directory] [PNG output directory]
const assert = require('assert');
const fs = require('fs');
const path = require('path');
let dir = path.resolve(process.argv[2] || 'dist');
if (fs.existsSync(path.join(dir, 'service/source/javascript'))) dir = path.join(dir, 'service/source/javascript');
const output = process.argv[3] && path.resolve(process.argv[3]);
if (output) fs.mkdirSync(output, {recursive: true});
const kit = path.join(dir, 'kit');
const inspect = require('./ru-layout-audit').install(kit);
const {Recorder, play} = require(path.join(kit, 'record'));
const {Canvas} = require(path.join(kit, 'canvas'));
const {theme} = require(path.join(kit, 'themes'));
const {getLanguage, t} = require(path.join(kit, 'i18n'));
const View = require(path.join(dir, 'own_view'));
const Entry = require(path.join(dir, 'service_entry'));
const History = require(path.join(dir, 'own_history'));
const More = require(path.join(dir, 'more'));
const {ITEMS, status} = require(path.join(dir, 'own_items'));
const G = require(path.join(kit, 'gauges'));
assert.strictEqual(getLanguage(), 'ru');
assert.strictEqual(t('Record previous service'), 'Ранее выполненное ТО', 'new service entry dictionary is staged');
assert.strictEqual(t('Cancel'), 'Отмена', 'entry cancellation is localized');
// Deliberately round, fictional odometer; do not copy vehicle telemetry from user photos.
const current = new Date(2026, 11, 6, 12).getTime(), currentOdo = 80000;
const defaults = {oil: 10000, plugs: 60000, gearbox: 80000, padsFront: 40000, padsRear: 50000, airFilter: 30000, cabinFilter: 20000, brakeFluid: 24};
const evidence = [];
function render(name, draw, own) {
    const r = new Recorder(1600, 546), th = theme(); r.own = own !== false; r.clear(th.bg);
    const text = r.text.bind(r); r.serviceTexts = [];
    r.text = function(source, x, y, size, color, opts) {
        r.serviceTexts.push(opts && opts.literal ? String(source) : t(source));
        return text(source, x, y, size, color, opts);
    };
    draw(r, th);
    const checked = inspect(r, name);
    if (output) { const image = new Canvas(r.w, r.h); play(r.words(), image); fs.writeFileSync(path.join(output, name + '.png'), image.png()); }
    assert.deepStrictEqual(checked.problems, [], checked.problems.join('\n'));
    evidence.push({name, textRuns: checked.textRuns, problems: checked.problems});
    return r;
}
function overview(name, items, store, odo, sel, own) {
    const l = items.map(it => ({it, every: defaults[it.key], done: store[it.key], s: status(it, defaults[it.key], store[it.key], odo, current)}));
    return render(name, (r, th) => {
        View.draw(r, th, 'overview', {l, sel: sel || 0, armed: false, note: '', odo, store, now: current,
            wearOf: () => ({applies: false}), act: {pick() {}, done() {}}});
        G.segment(r, th, 1170, 50, 396, 34, ['Overview', 'History', 'Driving'].map((label, i) => ({label, on: !i, key: 'view' + i, run() {}})));
    }, own);
}
const six = ITEMS.filter(it => !/Filter$/.test(it.key));
overview('intervals-empty-after', six, {}, currentOdo);
overview('intervals-empty-eight', ITEMS, {}, currentOdo);
overview('intervals-empty-four', ITEMS.slice(0, 4), {}, currentOdo);
overview('intervals-empty-no-odometer', six, {}, null);
overview('intervals-empty-native', six, {}, currentOdo, 0, false);
const filled = {};
ITEMS.forEach((it, i) => { filled[it.key] = {km: i % 2 ? 30000 : 74500, at: new Date(i === 7 ? 2023 : 2026, 9, 15).getTime()}; });
overview('intervals-filled-after', six, filled, currentOdo);
overview('intervals-filled-eight', ITEMS, filled, 1234567, 7);
overview('intervals-stored-no-odometer', six, filled, null);
const state = {oil: {km: 78000, at: new Date(2026, 10, 15).getTime()}};
const oilOnly = overview('intervals-oil-remaining', [ITEMS[0]], state, currentOdo);
assert(oilOnly.serviceTexts.includes('Масло двигателя · до ТО 8 000 км'), oilOnly.serviceTexts.join(' '));
const oilLate = overview('intervals-oil-overdue', [ITEMS[0]], state, 89200);
assert(oilLate.serviceTexts.includes('Масло двигателя · просрочено на 1 200 км'), oilLate.serviceTexts.join(' '));
assert.strictEqual(View.leftLine({it:ITEMS[0],s:{left:1234}}), 'Осталось 1 234 км');
assert.strictEqual(View.leftLine({it:ITEMS[7],s:{left:-5}}), 'Просрочено на 5 дн.');
let details;
const settings = {get: key => key === 'demo' ? 'off' : key === 'oilKm' ? 10000 : 0};
const more = More.create({log: {info() {}, warn() {}}, settings,
    background: {own: state, odo: () => currentOdo, drives: [], seen: () => true}, sheet: sh => { details = sh; return true; }}, () => {});
more.openOwn({ownKey: 'oil', demo: false});
const card = render('previous-service-card', (r, th) => details.draw(r, th));
const words = card.serviceTexts.join(' ');
for (const expected of ['Масло двигателя (личный интервал)', 'Осталось', 'Интервал ТО', 'Последнее ТО', 'Ранее выполненное ТО']) assert(words.includes(expected), expected);
assert(!/[A-Za-z]/.test(words), 'personal service card has no residual English: ' + words);
const check = values => {
    const result = History.parse(values.mileage, values.date, current, currentOdo);
    if (result.error) return result;
    return Object.assign({entry: result.entry}, History.insert(state.oil, result.entry));
};
const form = Entry.create({item: ITEMS[0], now: () => current, odometer: () => currentOdo, check, save: check});
render('previous-service-empty', (r, th) => form.draw(r, th));
function type(key, value) { form.field(key); for (const digit of value) form.type(digit); }
type('mileage', '74500'); type('date', '15102026');
render('previous-service-input', (r, th) => form.draw(r, th));
form.check(); assert(form.review.previous, 'review keeps later recorded service');
render('previous-service-confirmation', (r, th) => form.draw(r, th));
form.back(); type('mileage', '90000'); form.check(); assert(form.error);
render('previous-service-invalid-mileage', (r, th) => form.draw(r, th));
type('mileage', '74500'); type('date', '07122026'); form.check(); assert(form.error);
render('previous-service-invalid-date', (r, th) => form.draw(r, th));
const errors = [
    'Enter the service mileage in whole kilometres.',
    'Service mileage cannot exceed the current odometer.',
    'Enter the service date as DD.MM.YYYY.',
    'Enter a valid service date.',
    'The service date cannot be in the future.',
    'This service date and mileage are already recorded.',
    'The mileage does not match the order of the recorded service dates.',
    'This item already has 30 more recent services. The older entry was not saved.',
    'Could not save the personal journal. Please try again.',
    'The personal journal is unavailable. Restart the app before saving.'
];
const {wrapText} = require(path.join(kit, 'text-layout'));
errors.forEach((error, i) => {
    form.error = error;
    render('previous-service-error-' + i, (r, th) => {
        assert(wrapText(r, error, 20, 680).length <= 2, 'error fits above the controls: ' + error);
        form.draw(r, th);
    });
});
const unknown = Entry.create({item: ITEMS[7], now: () => current, odometer: () => null, check, save: check});
render('previous-service-no-odometer', (r, th) => unknown.draw(r, th));
const imported = History.insert(state.oil, {km: 74500, at: new Date(2026, 9, 15).getTime()}).record;
const l = [{it: ITEMS[0], every: 10000, done: imported, s: status(ITEMS[0], 10000, imported, currentOdo, current)}];
render('previous-service-history', (r, th) => View.draw(r, th, 'history', {l, sel: 0, odo: currentOdo, store: {oil: imported}, now: current}));
if (output) {
    fs.writeFileSync(path.join(output, 'layout-evidence.json'), JSON.stringify(evidence, null, 2));
    fs.writeFileSync(path.join(output, 'evidence.json'), JSON.stringify({app: 'service',
        version: require(path.join(kit, 'app-spec.json')).version, synthetic: true,
        note: 'Rendered with the application code and Russian fonts. Mileage, dates and stored services are synthetic test cases, not changes to a vehicle.',
        screens: evidence}, null, 2));
}
console.log('service interval layout: ' + evidence.length + ' rendered screens, no text overlap or overflow');
