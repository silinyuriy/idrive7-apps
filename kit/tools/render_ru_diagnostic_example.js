'use strict';
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path'), crypto = require('crypto');
// Run after a Russian SDK-free preview build. No vehicle or staged source is modified.
const root = path.resolve(__dirname, '../..');
const stage = path.join(root, 'dist/dtc_scanner'), src = path.join(stage, 'source/javascript'), kit = path.join(src, 'kit');
const output = path.join(root, 'dist/diagnostic-new-preview');
fs.mkdirSync(output, {recursive: true});
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'diagnostic-new-preview-'));
process.env.MGU_RENDERD_FILE = path.join(temp, 'render.bin');
const spec = JSON.parse(fs.readFileSync(path.join(kit, 'app-spec.json'), 'utf8'));
assert.strictEqual(spec.version, JSON.parse(fs.readFileSync(path.join(root, 'apps/dtc_scanner/app.json'), 'utf8')).version);
const code = '4806C3', addr = 0x29, table = 'tables/addr/29.json';
const db = require(path.join(kit, 'pack')).open(path.join(src, 'dtc_db'));
const source = db.get(table, code);
assert.strictEqual(source, 'Brake pedal travel sensor: Signal line 1, short to B+');
const reviewed = JSON.parse(fs.readFileSync(path.join(root, 'kit/localization/diagnostic-reviewed.ru.json'), 'utf8'));
const translation = require(path.join(src, 'diagnostic-text')).diagnosticText(source, true);
assert.strictEqual(translation, reviewed[source]);
assert.strictEqual(translation, 'Датчик хода педали тормоза: сигнальная линия 1, короткое замыкание на B+');
// Test-only demo data: change the loaded module in memory; no staged or repository file is written.
const demo = require(path.join(src, 'demo'));
demo.ecus = [{addr, dtcs: [{code, status: 0x09, mem: 'fault'}]}];
demo.cc = [];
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
const {headUnit} = require(path.join(root, 'kit/tools/hu-stub'));
const hu = headUnit(stage, {dataDir: temp, fresh: true, sets: {demo: 'on'}, image: async () => {},
    log: {info() {}, debug() {}, warn() {}, error(...x) { throw new Error(x.join(' ')); }}});
let frame, scanLabel;
hu.ui.text = async function(name, value) { if (name === 'BTN_SCAN') scanLabel = value; };
const present = hu.display.present.bind(hu.display);
hu.display.present = function(n, cv, image) { frame = cv; return present(n, cv, image); };
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const evidence = {app: spec.id, version: spec.version, demo: true, dtc: code, address: '0x29', ecu: 'DSC brakes', table,
    source, translation, staged_database_sha256: crypto.createHash('sha256').update(fs.readFileSync(path.join(src, 'dtc_db.pack'))).digest('hex'),
    note: 'Synthetic scan uses a real code/address/source mapping from the bundled database. Status and snapshots are demo data, not readings from the vehicle.', screens: []};
function save(name) {
    const geometry = inspect(frame, name);
    assert.deepStrictEqual(geometry.problems, [], geometry.problems.join('\n'));
    const drawn = (texts.get(frame) || []).map(r => r.text).join(' ');
    assert(drawn.includes(code), name + ': DTC missing');
    assert(drawn.includes(translation), name + ': translated description missing');
    const canvas = new Canvas(frame.w, Math.ceil(frame.h + (frame.extraUsed ? Math.max(0, frame.extra) : 0)));
    const words = frame.words().slice();
    for (const i of transforms.get(frame) || []) words[i] = 0;
    play(words, canvas);
    const file = path.join(output, name + '.png');
    fs.writeFileSync(file, canvas.png());
    evidence.screens.push({name, file, textRuns: geometry.textRuns, errors: geometry.problems});
}
(async () => {
    hu.start(); await delay(400);
    await hu.display.onTab(0);
    await hu.handlers.BTN_SCAN({row: 0});
    const deadline = Date.now() + 10000;
    while (scanLabel !== 'Scan again' && Date.now() < deadline) await delay(50);
    assert.strictEqual(scanLabel, 'Scan again', 'demo scan completed');
    await hu.loopFn();
    save('scan-results-4806C3');
    const target = frame.targets.find(target => target.key === 'fault' + addr + code + 'fault');
    assert(target, 'real fault details target');
    await target.run(); await hu.loopFn();
    save('fault-detail-4806C3');
    fs.writeFileSync(path.join(output, 'evidence.json'), JSON.stringify(evidence, null, 2));
    console.log(JSON.stringify(evidence, null, 2));
    fs.rmSync(temp, {recursive: true, force: true});
    process.exit(0);
})().catch(error => { console.error(error); fs.rmSync(temp, {recursive: true, force: true}); process.exit(1); });
