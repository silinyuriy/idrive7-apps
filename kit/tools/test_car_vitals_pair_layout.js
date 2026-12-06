'use strict';
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path');
// Run after a Russian SDK-free preview build. No vehicle or staged source is modified.
const root = path.resolve(__dirname, '../..');
const stage = path.join(root, 'dist/car_vitals'), src = path.join(stage, 'source/javascript'), kit = path.join(src, 'kit');
const output = path.join(root, 'dist/mvitals-boundaries');
fs.mkdirSync(output, {recursive: true});
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'mvitals-boundaries-'));
process.env.MGU_RENDERD_FILE = path.join(temp, 'render.bin');
const history = [], interval = global.setInterval;
global.setInterval = function(fn, ms) {
    if (ms === 1000 && new Error().stack.includes(path.join(src, 'app.js'))) {
        history.push(fn); return 0;
    }
    return interval.apply(this, arguments);
};
const inspect = require(path.join(root, 'kit/tools/ru-layout-audit')).install(kit);
const {Recorder, play} = require(path.join(kit, 'record'));
const {Canvas} = require(path.join(kit, 'canvas'));
const {t} = require(path.join(kit, 'i18n'));
const transforms = new WeakMap(), texts = new WeakMap();
const xf = Recorder.prototype.xf, reset = Recorder.prototype.reset, drawText = Recorder.prototype.text;
Recorder.prototype.reset = function() { transforms.delete(this); texts.delete(this); return reset.apply(this, arguments); };
Recorder.prototype.xf = function(scale, x, y) {
    const p = this.place;
    if (p && scale === p.scale && x === p.ox && y === p.oy) {
        if (!transforms.has(this)) transforms.set(this, []);
        transforms.get(this).push(this.n + 1);
    }
    return xf.apply(this, arguments);
};
Recorder.prototype.text = function(source, x, y, size, color, options) {
    const width = drawText.apply(this, arguments);
    if (!texts.has(this)) texts.set(this, []);
    texts.get(this).push({text: options && options.literal ? String(source) : t(source), x, y, size, width, color});
    return width;
};
let live = {};
const Demo = require(path.join(src, 'demo')), original = Demo.prototype.sample;
Demo.prototype.sample = function() { return Object.assign(original.call(this), live); };
const {headUnit} = require(path.join(root, 'kit/tools/hu-stub'));
const hu = headUnit(stage, {dataDir: temp, fresh: true, sets: {demo: 'on'}, image: async () => {},
    log: {info() {}, debug() {}, warn() {}, error(...x) { throw new Error(x.join(' ')); }}});
let frame;
const present = hu.display.present.bind(hu.display);
hu.display.present = function(n, cv, image) { frame = cv; return present(n, cv, image); };
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const findings = [];
function save(name) {
    const geometry = inspect(frame, name);
    assert.deepStrictEqual(geometry.problems, [], geometry.problems.join('\n'));
    const rows = texts.get(frame);
    const captions = rows.filter(r => r.text === 'Фактически' || r.text === 'Задано');
    assert.strictEqual(captions.length, 4, name + ': both pairs have two captions');
    assert(rows.filter(r => r.text === '%').length >= 2, name + ': both charge values carry percent units');
    const pressureUnit = {bar: 'бар', psi: 'psi', kpa: 'кПа'}[hu.settings.values.pressUnit];
    assert(rows.filter(r => r.text === pressureUnit).length >= 2, name + ': both boost readings carry their unit');
    if (live.loadActual !== null && live.loadTarget > 40) {
        assert(rows.some(r => r.text.includes('п.п.')), name + ': percentage-point gap');
    }
    const canvas = new Canvas(frame.w, Math.ceil(frame.h + (frame.extraUsed ? Math.max(0, frame.extra) : 0)));
    const words = frame.words().slice();
    for (const i of transforms.get(frame) || []) words[i] = 0;
    play(words, canvas);
    fs.writeFileSync(path.join(output, name + '.png'), canvas.png());
    findings.push({name, textRuns: geometry.textRuns, labels: captions.map(r => r.text), errors: geometry.problems});
}
(async () => {
    hu.start(); await delay(400);
    assert(history.length === 1, 'one controlled 1 Hz history sampler');
    const cases = {
        maximum: {boostActual: 4, boostTarget: 4, loadActual: 191.25, loadTarget: 250},
        negative: {boostActual: -1, boostTarget: -0.5, loadActual: 0, loadTarget: 250},
        target_only: {boostActual: null, boostTarget: 4, loadActual: null, loadTarget: 250},
        no_values: {boostActual: null, boostTarget: null, loadActual: null, loadTarget: null},
    };
    for (const blend of [false, true]) for (const unit of ['bar', 'psi', 'kpa']) {
        Object.assign(hu.settings.values, {flexBlend: blend, pressUnit: unit});
        for (const [label, values] of Object.entries(cases)) {
            for (let i = 0; i < 10; i++) {
                live = {boostActual: 0.2 + i * 0.3, boostTarget: 0.5 + i * 0.3, loadActual: 120 + i * 5, loadTarget: 130 + i * 5};
                history[0]();
            }
            live = values; history[0]();
            await hu.display.onTab(2); await hu.loopFn();
            save((blend ? 'blend' : 'default') + '-' + unit + '-' + label);
        }
    }
    fs.writeFileSync(path.join(output, 'summary.json'), JSON.stringify(findings, null, 2));
    console.log('PASS: ' + findings.length + ' rendered boundary cases, bar / psi / kPa, default / flexBlend, charts and missing values');
    fs.rmSync(temp, {recursive: true, force: true});
    process.exit(0);
})().catch(error => { console.error(error); fs.rmSync(temp, {recursive: true, force: true}); process.exit(1); });
