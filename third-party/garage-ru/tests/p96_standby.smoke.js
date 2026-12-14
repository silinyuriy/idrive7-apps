// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
process.env.GARAGE_MENU = 'off';
/**
 * Standby run whole on a pretend car: main.js with the kit's own modules and a fake head unit, the clock 30 times faster.
 * Checks the trip book (T74): a drive that ended is written down with its fuel, a refuelling is seen, one cut off by the
 * head unit is in the book after the next start, and with Trip book off nothing is written.
 *
 *   node tests/p96_standby.smoke.js       (about 25 s)
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const RT = path.join(ROOT, 'kit', 'runtime');
const { Recorder } = require(path.join(RT, 'record'));

const realNow = Date.now.bind(Date), T0 = realNow();
Date.now = () => T0 + (realNow() - T0) * 30;

// in a folder of its own: an app looks for the others beside it, and the temp folder has thousands of entries
const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'p96sb-')), 'silin_standby');
fs.mkdirSync(dir);
const APP = path.join(ROOT, 'apps', 'silin_standby');
fs.readdirSync(APP).filter((f) => /\.js(on)?$/.test(f)).forEach((f) => fs.writeFileSync(path.join(dir, f), fs.readFileSync(path.join(APP, f))));
const LIB = { 'ui.js': 'garage_ui.js', 'engine.js': 'garage_engine.js', 'render.js': 'garage_render.js', 'qr.js': 'garage_qr.js', 'report.js': 'garage_report.js',
    'cartime.js': 'garage_time.js', 'ice.js': 'garage_ice.js', 'paints.js': 'garage_paints.js', 'car3d.js': 'garage_car3d.js', 'warmup.js': 'garage_warmup.js',
    'live.js': 'garage_live.js', 'units.js': 'garage_units.js', 'clip.js': 'garage_clip.js', 'bus.js': 'garage_bus.js', 'reads.js': 'garage_reads.js', 'volts.js': 'garage_volts.js', 'gearoil.js': 'garage_gearoil.js', 'ambient.js': 'garage_ambient.js',
    'drivemode.js': 'garage_drivemode.js', 'uplink.js': 'garage_uplink.js' };
Object.keys(LIB).forEach((f) => fs.writeFileSync(path.join(dir, LIB[f]), fs.readFileSync(path.join(ROOT, 'lib', f))));
fs.mkdirSync(path.join(dir, 'kit'));
fs.readdirSync(RT).forEach((f) => { if (f !== 'mgu.js') fs.symlinkSync(path.join(RT, f), path.join(dir, 'kit', f)); });
fs.writeFileSync(path.join(dir, 'kit', 'mgu.js'), 'module.exports = { run: (a) => { global.__p96app = a; } };');
fs.mkdirSync(path.join(dir, 'data'));

/* ---------- the pretend car ---------- */
const sent = [], watchers = {}, tasu = [];
let soc = 40, amps = -40;
const hx = (n) => (n < 16 ? '0' : '') + n.toString(16).toUpperCase();
const u16 = (v) => { const r = Math.round(v) & 0xFFFF; return [r >> 8, r & 0xFF]; };
const s32 = (v) => { const r = Math.round(v) >>> 0; return [r >>> 24, (r >> 16) & 255, (r >> 8) & 255, r & 255]; };
const SME = {
    0xDDBC: () => u16(soc / 0.1), 0xDDB4: () => u16(355 / 0.01), 0xDD69: () => s32(amps / 0.01), 0xDD7B: () => [92],
    0xDFA5: () => { const o = []; for (let i = 0; i < 96; i++) o.push.apply(o, u16((3.72 + (i === 7 ? -0.012 : 0)) / 0.001)); return o; },
    0xDDC0: () => u16(17 / 0.01).concat(u16(20 / 0.01), u16(18 / 0.01)),
};
function reply(target, sid, data) {
    if (target !== 0x07) return null;        // nothing else answers: no engine unit was ever asked for anything
    if (sid !== 0x22) return [0x7F, sid, 0x11];
    const did = (data[0] << 8) | data[1], f = SME[did];
    return f ? [0x62, data[0], data[1]].concat(f()) : [0x7F, 0x22, 0x31];
}
const signals = {
    // every watch keeps its own handlers, as on the head unit (the app and lib/ui.js both watch VehicleCondition)
    watch(iface, inst, handlers) {
        const w = watchers[iface] = watchers[iface] || {};
        Object.keys(handlers).forEach((f) => { (w[f] = w[f] || []).push(handlers[f]); });
        return Promise.resolve({ iface: iface, available: true, proxy: { of: iface } });
    },
    proxy() { return Promise.resolve({ fake: true }); },
    on(p, name, fn) { tasu.push(fn); return Promise.resolve(); },
    onAvailable(p, fn) { setTimeout(() => fn(true), 10); return Promise.resolve(); },
    call(p, method, req) {
        const data = Array.prototype.slice.call(req.udsData);
        sent.push(hx(req.targetAddress) + ' ' + hx(req.serviceID) + ' ' + data.map(hx).join(' '));
        const r = reply(req.targetAddress, req.serviceID, data);
        if (r) setTimeout(() => tasu.forEach((h) => h({ udsResponse: Buffer.from([0, 0, 0, 0, 0, 0, req.targetAddress, 0, 0].concat(r)) })), 5);
        return Promise.resolve('NO_ERROR');
    },
};
const store = {}, changes = [];
const settings = { get: (k) => store[k], set: (k, v) => { store[k] = v; changes.forEach((f) => f(k)); }, onChange: (f) => changes.push(f) };
let lastCv = null, visible = null, renderFn = null;
const ctx = {
    log: { info() {}, warn() {}, error() {} }, settings: settings, signals: signals, dataDir: path.join(dir, 'data'),
    spec: JSON.parse(fs.readFileSync(path.join(APP, 'app.json'), 'utf8')),
    ui: { image: (n, cv) => { lastCv = cv; return Promise.resolve(); }, onClick() {}, onVisible: (f) => { visible = f; }, isVisible: () => false },
    canvas: (w, h) => new Recorder(w, h),
    loop: (name, fps, fn) => { renderFn = fn; return { kick() {} }; },
    onTab() {}, hideButton() {},
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const send = (iface, field, v) => { const w = watchers[iface]; if (w && w[field]) w[field].forEach((f) => f(v)); };
const car = (speed, rpm) => {
    send('de.bmw.infotainment.vehicle.CDS', 'statusEngineSpeed2', { actualValueRPMEngineCrankshaft: rpm * 4 });
    send('de.bmw.infotainment.vehicle.Vehicle2', 'statusCarSpeed2', { speedVehicleCentreOfGravity: speed / 0.015625 });
    send('de.bmw.infrastructure.EnvironmentalInformation', 'ExteriorTemperature', { temperatureExterior: (8 + 40) * 2 });
};
async function frame() { lastCv = null; await sleep(20); await renderFn(); return lastCv; }
async function tap(key) {
    const cv = await frame(), t = cv && cv.targets.filter((q) => q.key === key)[0];
    assert.ok(t, 'no target ' + key + ' (' + (cv ? cv.targets.map((q) => q.key).join(',') : 'no frame') + ')');
    t.run();
}

const KOMBI = 'de.bmw.infotainment.KombiIF';
const tank = (l, km) => send(KOMBI, 'statusRangeTankStatus', { range: 300, fluidLevelFuelTank: l, mileageKilometre: km });
const read = (n) => { try { return JSON.parse(fs.readFileSync(path.join(dir, 'data', n), 'utf8')); } catch (e) { return null; } };
(async function () {
    const start = new Date(Date.now()).getTime();
    fs.writeFileSync(path.join(dir, 'data', 'standby.json'), JSON.stringify({ seen: [], drives: { list: [{ start: start - 60000, end: start - 30000, km: 3.2, track: [[start - 60000, 0]] }] } }));
    require(path.join(dir, 'main.js'));
    await global.__p96app.start(ctx);
    visible('MAIN', true);
    tank(40, 50000);
    for (let i = 0; i < 80; i++) { car(90, 2000); if (i === 60) tank(37, 50006); await sleep(100); }    // 4 minutes of driving
    for (let i = 0; i < 80; i++) { car(0, 0); await sleep(100); }                                       // 4 minutes standing: the drive ended
    let b = read('trips.json');
    assert.ok(b && b.list.length === 2, 'the cut off drive and the new one: ' + JSON.stringify(b));
    assert.ok(b.list[0].km === 3.2 && b.list[0].l === null);
    assert.ok(b.list[1].l === 3 && b.list[1].km > 4 && b.list[1].km < 9, JSON.stringify(b.list[1]));
    tank(60, 50006);
    for (let i = 0; i < 55; i++) { car(0, 0); await sleep(100); }
    process.emit('exit');
    b = read('trips.json');
    assert.ok(b.fill && b.fill.l === 23, 'a refuelling: ' + JSON.stringify(b.fill));
    await tap('sbwake'); await tap('p96tab3'); assert.ok(await frame());
    settings.set('trips', false);
    for (let i = 0; i < 20; i++) { car(90, 2000); await sleep(100); }
    process.emit('exit');
    assert.strictEqual(read('trips.json').list.length, 2, 'Trip book off: nothing written');
    settings.set('demo', 'on'); assert.ok(await frame());
    console.log('ok   smoke: Standby ran, 2 trips in the book');
    process.exit(0);
})().catch((e) => { console.log('FAIL smoke: ' + (e && e.stack || e)); process.exit(1); });
