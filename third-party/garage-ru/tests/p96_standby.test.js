// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
process.env.GARAGE_MENU = 'off';   // these tests check the page's own tab bar and buttons (the header menu is off)
/**
 * Standby's tests: the clock's fixed digit slots, night dimming, the ice warning, the menu fade, the door panel,
 * drives, and that the pages draw every page with demo values and with a car that reports nothing. Plain node,
 * Node 8 compatible:
 *
 *   node tests/p96_standby.test.js
 */
const assert = require('assert');
const path = require('path');
const APP = path.join(__dirname, '..', 'apps', 'silin_standby');
const M = require(path.join(APP, 'model'));
const P = require(path.join(APP, 'pages'));
const RT = path.join(__dirname, '..', 'kit', 'runtime');
const { Recorder } = require(path.join(RT, 'record'));

const tests = [];
function test(name, fn) { tests.push([name, fn]); }
const at = (h, m) => new Date(2026, 10, 26, h, m);
// times as this computer keeps them, so the tests pass in any zone (the car's zone: tests/cartime.test.js)
require(path.join(__dirname, '..', 'lib', 'cartime')).source('system');

/* ---------- the clock ---------- */
// a font where every digit has its own width, as real fonts do
const WIDTH = { '0': 60, '1': 38, '2': 55, '3': 56, '4': 61, '5': 54, '6': 58, '7': 50, '8': 59, '9': 58, ':': 22, ' ': 30 };
const widthOf = (ch) => WIDTH[ch];

test('clock: every digit slot is as wide as the widest digit, the colon its own', () => {
    const s = M.digitSlots('21:47', widthOf, 4);
    assert.deepStrictEqual(s.slots.map((q) => q.w), [61, 61, 22, 61, 61]);
    assert.strictEqual(s.w, 4 * 61 + 22 + 4 * 4);
});
test('clock: the slots do not move whatever the digits are', () => {
    const a = M.digitSlots('21:47', widthOf, 4), b = M.digitSlots('11:11', widthOf, 4), c = M.digitSlots('08:00', widthOf, 4);
    assert.deepStrictEqual(a.slots.map((q) => q.x), b.slots.map((q) => q.x));
    assert.deepStrictEqual(a.slots.map((q) => q.x), c.slots.map((q) => q.x));
    assert.strictEqual(a.w, b.w);
});
test('clock: every minute of the day keeps the same slots (24 h and 12 h)', () => {
    ['24', '12'].forEach((fmt) => {
        const ref = M.digitSlots(M.timeText(at(0, 0), fmt).text, widthOf, 4);
        for (let m = 0; m < 24 * 60; m++) {
            const s = M.digitSlots(M.timeText(at(Math.floor(m / 60), m % 60), fmt).text, widthOf, 4);
            assert.strictEqual(s.w, ref.w, fmt + ' ' + m);
            assert.deepStrictEqual(s.slots.map((q) => q.x), ref.slots.map((q) => q.x));
        }
    });
});
test('clock: 24 h and 12 h texts', () => {
    assert.deepStrictEqual(M.timeText(at(7, 5), '24'), { text: '07:05', ampm: '' });
    assert.deepStrictEqual(M.timeText(at(21, 47), '24'), { text: '21:47', ampm: '' });
    assert.deepStrictEqual(M.timeText(at(21, 47), '12'), { text: ' 9:47', ampm: 'PM' });
    assert.deepStrictEqual(M.timeText(at(0, 3), '12'), { text: '12:03', ampm: 'AM' });
    assert.deepStrictEqual(M.timeText(at(12, 0), '12'), { text: '12:00', ampm: 'PM' });
    assert.strictEqual(M.dateText(at(21, 47)), 'Thursday, 26 November');
    assert.strictEqual(M.shortTime(at(21, 47).getTime(), '12'), '9:47 PM');
});

/* ---------- night ---------- */
test('night: on and off win over everything', () => {
    assert.strictEqual(M.isNight('on', false, at(12, 0)), true);
    assert.strictEqual(M.isNight('off', true, at(23, 0)), false);
});
test('night: auto follows the car when it says day or night', () => {
    assert.strictEqual(M.isNight('auto', true, at(12, 0)), true);
    assert.strictEqual(M.isNight('auto', false, at(23, 0)), false);
});
test('night: auto without the car uses 20:00 to 07:00', () => {
    assert.strictEqual(M.isNight('auto', null, at(19, 59)), false);
    assert.strictEqual(M.isNight('auto', null, at(20, 0)), true);
    assert.strictEqual(M.isNight('auto', null, at(3, 0)), true);
    assert.strictEqual(M.isNight('auto', null, at(6, 59)), true);
    assert.strictEqual(M.isNight('auto', null, at(7, 0)), false);
});
test('night: the car\'s day / night value, names and numbers', () => {
    assert.strictEqual(M.nightOf({ dayNightChangeOver: 'NACHT' }), true);
    assert.strictEqual(M.nightOf({ dayNightChangeOver: 1 }), false);
    assert.strictEqual(M.nightOf(2), true);
    assert.strictEqual(M.nightOf({ dayNightChangeOver: 'KEINE_AENDERUNG' }), null);
    assert.strictEqual(M.nightOf({ dayNightChangeOver: 3 }), null);
});
test('night: the quiet clock is the app\'s colour, dimmer with the brightness, and says only what the car sends', () => {
    assert.strictEqual(M.mixColour('#000000', '#ffffff', 0.5), '#808080');
    const ch = (c) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
    const blue = ch(M.nightFigure('#1c69d4', 40)), green = ch(M.nightFigure('#20c060', 40));
    assert.ok(blue[2] > blue[0] && blue[2] > blue[1], 'a blue cabin: a blue clock');
    assert.ok(green[1] > green[0] && green[1] > green[2], 'a green cabin: a green clock');
    const sum = (b) => ch(M.nightFigure('#1c69d4', b)).reduce((a, x) => a + x, 0);
    assert.ok(sum(15) < sum(25) && sum(25) < sum(40) && sum(40) < sum(60) && sum(60) < sum(100));
    assert.strictEqual(M.nightFigure('#1c69d4', undefined), M.nightFigure('#1c69d4', 40));
    const all = () => true, none = () => false;
    assert.deepStrictEqual(['outside', 'speed', 'both', 'none'].map((u) => M.nightLine(u, all)), [['outside'], ['speed'], ['outside', 'speed'], []]);
    assert.deepStrictEqual(M.nightLine('both', none), []);
});

/* ---------- the ice warning ---------- */
test('ice: from 3 °C down possible, from 0 down likely, else none', () => {
    assert.strictEqual(M.iceRisk(3.5).level, 'none');
    assert.strictEqual(M.iceRisk(3).level, 'possible');
    assert.strictEqual(M.iceRisk(0.5).level, 'possible');
    assert.strictEqual(M.iceRisk(0).level, 'likely');
    assert.strictEqual(M.iceRisk(20).level, 'none');
    assert.strictEqual(M.iceRisk(null), null);
    assert.strictEqual(M.iceRisk(NaN), null);
});

/* ---------- the menu ---------- */
test('menu: stays for the delay, fades out, never with 0', () => {
    assert.strictEqual(M.menuAlpha(0, 9999, 10), 1);
    assert.strictEqual(M.menuAlpha(0, 10000, 10), 1);
    const mid = M.menuAlpha(0, 10000 + M.MENU_FADE_MS / 2, 10);
    assert.ok(mid > 0.4 && mid < 0.6, String(mid));
    assert.strictEqual(M.menuAlpha(0, 10000 + M.MENU_FADE_MS, 10), 0);
    assert.strictEqual(M.menuAlpha(0, 99999999, 0), 1);
    assert.strictEqual(M.menuAlpha(0, 99999999, '0'), 1);
    assert.strictEqual(M.menuAlpha(0, 5200, '5'), 0.75);
});

/* ---------- doors ---------- */
test('doors: open switches named, closed list empty, no door field null', () => {
    assert.deepStrictEqual(M.doorsOf({ statusDoorSwitchDRD: 0, statusDoorSwitchPSD: 0, statusDoorSwitchDRDR: 0, statusDoorSwitchPSDR: 0 }), []);
    assert.deepStrictEqual(M.doorsOf({ statusDoorSwitchDRD: 'TUER_OFFEN', statusDoorSwitchPSD: 'TUER_GESCHLOSSEN', statusDoorSwitchPSDR: 1 }), ['driver', 'passenger rear'], 'the rear doors by side, right hand drive too (F356)');
    assert.strictEqual(M.doorsOf({ other: 1 }), null);
    assert.strictEqual(M.windowsOf({ statusDoorSwitchDRD: 0 }), null);
    assert.deepStrictEqual(M.windowsOf({ positionWindowDR: 0, positionWindowPS: 40 }), { open: 1, of: 2 });
    assert.deepStrictEqual(M.windowsOf({ statusWindowDR: 'FENSTER_GESCHLOSSEN', statusWindowPS: 'FENSTER_ZWISCHENSTELLUNG', statusWindowDRR: 'FENSTER_OFFEN' }), { open: 2, of: 3 }, 'a window part way down is open (F357)');
    // I125: a door switch at 2 or 3 and a window at 150 and up say nothing (T185)
    assert.deepStrictEqual(M.doorsOf({ statusDoorSwitchDRD: 2, statusDoorSwitchPSD: 1, statusDoorSwitchDRDR: 3 }), ['passenger']);
    assert.strictEqual(M.doorsOf({ statusDoorSwitchDRD: 2, statusDoorSwitchPSD: 3 }), null, 'only invalid switches: no doors at all');
    assert.deepStrictEqual(M.windowsOf({ positionWindowDR: 0, positionWindowPS: 150, positionWindowDRR: 255, statusWindowPSR: 2 }), { open: 1, of: 2 });
    assert.strictEqual(M.windowsOf({ positionWindowDR: 200 }), null);
    // the sunroof: statusSHD 0 shut or tilted, 1 part way, 2 open, 3 no sunroof; positionSHD as a window
    assert.strictEqual(M.roofOf({ statusSHD: 0 }), false);
    assert.strictEqual(M.roofOf({ statusSHD: 1 }), true);
    assert.strictEqual(M.roofOf({ statusSHD: 2, positionSHD: 0 }), true, 'the status wins over the position');
    assert.strictEqual(M.roofOf({ statusSHD: 3, positionSHD: 20 }), null, 'no sunroof');
    assert.strictEqual(M.roofOf({ positionSHD: 20 }), true);
    assert.strictEqual(M.roofOf({ positionSHD: 160 }), null);
    assert.strictEqual(M.roofOf({ statusDoorSwitchDRD: 0 }), null);
    assert.strictEqual(M.lockOf({ statusCentralLocking: 'VERRIEGELT' }), true);
    assert.strictEqual(M.lockOf({ statusCentralLocking: 'ENTRIEGELT' }), false);
    assert.strictEqual(M.lockOf({ statusDoorSwitchDRD: 0 }), null);
});
/* F198: the lock and the boot from their exact fields (DoorsWindowsRoofMirrors, as bimmer-link reads them) */
test('lock: statusCentralLockingSystem wins, the boot lid lock field and the lock button never count', () => {
    // a locked car whose boot lid lock idles at "not unlocked": was shown unlocked
    assert.strictEqual(M.lockOf({ statusCentralLockingSystem: 'VERRIEGELT', statusCentralLockingSystemBootlid: 'NICHT_LOGISCH_ENTRIEGELT' }), true);
    assert.strictEqual(M.lockOf({ statusCentralLockingSystemBootlid: 'ENTRIEGELT' }), null);
    // numbers: 1 unlocked, 2 to 12 locked, anything else unknown; was never shown
    assert.strictEqual(M.lockOf({ statusCentralLockingSystem: 1 }), false);
    assert.strictEqual(M.lockOf({ statusCentralLockingSystem: 2 }), true);
    assert.strictEqual(M.lockOf({ statusCentralLockingSystem: 12, statusCentralLockingSystemBootlid: 1 }), true);
    assert.strictEqual(M.lockOf({ statusCentralLockingSystem: 0 }), null);
    assert.strictEqual(M.lockOf({ statusCentralLockingSystem: 15 }), null);
    // the button is a press, not a state
    assert.strictEqual(M.lockOf({ statusPushButtonCentralLockingSystem: 1 }), null);
    assert.strictEqual(M.lockOf({ statusPushButtonCentralLockingSystem: 'ENTRIEGELT' }), null);
});
test('boot: statusContactBootLid, its second contact and the rear glass, never the boot lid lock', () => {
    // the lock field comes first in the struct: was taken for the boot
    assert.strictEqual(M.trunkOf({ statusCentralLockingSystemBootlid: 'NICHT_LOGISCH_ENTRIEGELT', statusContactBootLid: 1 }), true);
    assert.strictEqual(M.trunkOf({ statusCentralLockingSystemBootlid: 1, statusContactBootLid: 0 }), false);
    assert.strictEqual(M.trunkOf({ statusCentralLockingSystemBootlid: 1 }), null);
    assert.strictEqual(M.trunkOf({ statusContactBootLid: 0, statusContactBootLid2: 1 }), true);
    assert.strictEqual(M.trunkOf({ statusContactBootLid: 0, statusContactRearScreenLocal: 1 }), true);
    // 2 implausible and 3 unfilled say nothing
    assert.strictEqual(M.trunkOf({ statusContactBootLid: 3 }), null);
    assert.strictEqual(M.trunkOf({ statusContactBootLid: 2, statusContactBootLid2: 0 }), false);
    assert.strictEqual(M.hoodOf({ statusContactBonnet: 1 }), true);
    assert.strictEqual(M.hoodOf({ statusContactBonnet: 3 }), null);
});
test('seat level and one(): lists of zones, levels capped at 3', () => {
    assert.strictEqual(M.seatLevel(2), 2);
    assert.strictEqual(M.seatLevel(7), 3);
    assert.strictEqual(M.seatLevel(15), null);
    assert.strictEqual(M.one({ list: [{ statusSeatHeaterDR: 1 }] }, 'statusSeatHeaterDR'), 1);
});

/* ---------- drives ---------- */
test('drives: a drive from the speed, ends after 3 minutes standing', () => {
    const d = new M.Drives();
    const t0 = at(8, 0).getTime();
    let t = t0;
    for (; t <= t0 + 600000; t += 1000) d.feed(t, 60, 4, 7.2);        // 10 min at 60 km/h
    const s = d.summary(t);
    assert.ok(Math.abs(s.km - 10) < 0.05, String(s.km));
    assert.ok(s.live);
    assert.ok(Math.abs(s.avg - 60) < 1, String(s.avg));
    assert.strictEqual(s.fuel, 7.2);
    for (let k = 0; k < 200; k++, t += 1000) d.feed(t, 0, 3, 7.2);
    assert.strictEqual(d.cur, null);
    const day = d.day(t);
    assert.strictEqual(day.n, 1);
    assert.strictEqual(day.pts[day.pts.length - 1][1] > 9.9, true);
    assert.strictEqual(d.summary(t).lo, 3);
});
test('drives: gaps in the data are not counted, a roll is no drive, yesterday drops', () => {
    const d = new M.Drives();
    const t0 = at(9, 0).getTime();
    d.feed(t0, 50, null, null); d.feed(t0 + 60000, 50, null, null);
    assert.strictEqual(d.cur.km, 0);
    const e = new M.Drives();
    e.feed(t0, 5, null, null); e.feed(t0 + 1000, 5, null, null); e.finish();
    assert.strictEqual(e.list.length, 0);
    const f = M.Demo.drives(at(20, 0).getTime());
    assert.strictEqual(f.day(at(20, 0).getTime()).n, 3);
    assert.strictEqual(f.day(at(20, 0).getTime() + 86400000).n, 0);
});
test('drives: a clock not yet set or set while driving (F204)', () => {
    const t0 = at(10, 0).getTime(), OLD = new Date(2023, 7, 1, 9, 0).getTime();
    assert.strictEqual(M.sane(t0), true);
    assert.strictEqual(M.sane(OLD), false);
    // saved: a drive the head unit did not see to its end stays, a roll that never ended and a drive dated 2023 go
    const kept = { start: t0, end: t0 + 600000, km: 9, track: [[t0, 0]] };
    const s = new M.Drives({ list: [kept, { start: t0 + 700000, end: t0 + 701000, km: 0.01, track: [] }, { start: OLD, end: OLD + 60000, km: 3, track: [] }] });
    assert.deepStrictEqual(s.list, [kept]);
    // a cold start with the clock at the firmware's build time: today's drives are not dropped
    assert.strictEqual(s.today(OLD).length, 1);
    assert.strictEqual(s.list.length, 1);
    // the drive starts on the old clock, the clock is set 5 s later: the drive moves with it and keeps its 10 minutes
    const d = new M.Drives();
    let t = OLD;
    for (; t < OLD + 5000; t += 1000) d.feed(t, 60, null, null);
    const shift = t0 - t;
    for (t = t0; t <= t0 + 600000; t += 1000) d.feed(t, 60, null, null);
    assert.ok(M.sane(d.cur.start) && Math.abs(d.cur.start - (OLD + shift)) < 2000, 'dated by the set clock');
    assert.ok(Math.abs(d.summary(t).min - 10.1) < 0.1, String(d.summary(t).min));
    assert.ok(d.cur.track.every((q) => M.sane(q[0])));
    // the clock steps back an hour mid-drive: the time stays what went by
    const b = new M.Drives();
    for (t = t0; t <= t0 + 300000; t += 1000) b.feed(t, 60, null, null);
    for (t = t0 - 3600000 + 301000; t <= t0 - 3600000 + 600000; t += 1000) b.feed(t, 60, null, null);
    assert.ok(Math.abs(b.summary(t).min - 10) < 0.1, String(b.summary(t).min));
    // a drive the clock never dated is not kept at its end
    const n = new M.Drives();
    for (t = OLD; t <= OLD + 120000; t += 1000) n.feed(t, 60, null, null);
    n.finish();
    assert.strictEqual(n.list.length, 0);
});

/* ---------- the pages draw ---------- */
const ACT = { tab() {}, help() {}, settings() {}, back() {}, topic() {}, set() {}, wake() {} };
function drawAll(v, st) {
    const out = [];
    [0, 1, 2, 3].forEach((tab) => {
        const rec = new Recorder(1600, 520);
        P.draw(rec, v, Object.assign({}, st, { tab: tab }), 1, ACT);
        out.push(rec);
    });
    return out;
}
const baseSt = { page: 'main', topic: 0, settings: Object.assign({}, P.DEFAULTS), status: 'LIVE', statusColor: 'ok', now: at(21, 47).getTime(), menuA: 1, nightP: 0 };
test('pages: demo values draw every page, tabs are targets', () => {
    const v = M.Demo.values(baseSt.now);
    v.outsideHist = [5, 4]; v.voltsHist = [12.6, 12.6]; v.drives = M.Demo.drives(baseSt.now); v.has = () => true;
    drawAll(v, baseSt).forEach((r) => assert.ok(r.targets.some((q) => q.key === 'p96tab1')));
    assert.strictEqual(P.glanceCards(v).length, 6);
});
test('pages: a car that reports nothing shows no cards and no small values', () => {
    const v = { has: () => false, drives: new M.Drives(), seats: {} };
    assert.strictEqual(P.glanceCards(v).length, 0);
    drawAll(v, baseSt);
});
test('pages: only what the car reports (outside and range only)', () => {
    const v = { outside: 1, range: 300, has: (k) => k === 'outside' || k === 'range', drives: new M.Drives(), seats: {} };
    const c = P.glanceCards(v);
    assert.deepStrictEqual(c.map((x) => x.g.label), ['Outside', 'Range']);
    assert.strictEqual(c[0].g.color, 'info');
});
test('pages: Units (T52): Imperial shows °F, miles and mph; the ice colour still goes by °C', () => {
    // every string drawn, so the test can read the words on the pages
    const drawn = [], text0 = Recorder.prototype.text;
    Recorder.prototype.text = function (s) { drawn.push(String(s)); return text0.apply(this, arguments); };
    const texts = () => { const s = drawn.join(' | '); drawn.length = 0; return s; };
    const v = M.Demo.values(baseSt.now);
    v.outside = 1; v.range = 160.9344; v.outsideHist = [5, 1]; v.voltsHist = [12.6, 12.6]; v.drives = M.Demo.drives(baseSt.now); v.has = () => true;
    const imp = Object.assign({}, baseSt, { settings: Object.assign({}, P.DEFAULTS, { units: 'imperial' }) });
    drawn.length = 0; drawAll(v, imp); const out = texts();
    assert.ok(/°F/.test(out) && !/°C/.test(out), 'Imperial: °F and no °C');
    assert.ok(/ mi\b/.test(out) && /mph/.test(out) && !/ km\b/.test(out.replace(/l\/100 km/g, '')), 'Imperial: miles and mph');
    const c = P.glanceCards(v);
    const o = c.find((x) => x.g.label === 'Outside'), rg = c.find((x) => x.g.label === 'Range');
    assert.strictEqual(o.g.unit, '°F'); assert.ok(Math.abs(o.g.value - 33.8) < 1e-9); assert.strictEqual(o.g.color, 'info');
    assert.ok(/from 37 °F down/.test(o.g.sub)); assert.ok(Math.abs(o.g.history[0] - 41) < 1e-9);
    assert.strictEqual(rg.g.unit, 'mi'); assert.ok(Math.abs(rg.g.value - 100) < 1e-9);
    drawAll(v, baseSt); const met = texts();
    Recorder.prototype.text = text0;
    assert.ok(/°C/.test(met) && !/°F/.test(met), 'Metric: back to °C');
    assert.strictEqual(P.glanceCards(v).find((x) => x.g.label === 'Range').g.unit, 'km');
});
test('pages: the quiet night clock shows the time and what Settings says, nothing else; As by day keeps the date', () => {
    const texts = (set, more) => {
        const v = M.Demo.values(baseSt.now); v.speed = 96; v.has = (k) => v[k] !== undefined && v[k] !== null; v.drives = new M.Drives();
        const rec = new Recorder(1600, 520), text = rec.text.bind(rec), out = [];
        rec.text = (s, x, y, z, c, o) => { out.push(String(s)); return text(s, x, y, z, c, o); };
        P.draw(rec, v, Object.assign({}, baseSt, { tab: 0, menuA: 0, nightP: 1, settings: Object.assign({}, P.DEFAULTS, set) }, more), 1, ACT);
        return out;
    };
    const q = texts({ under: 'both' });
    assert.ok(q.indexOf('2 °C') >= 0 && q.indexOf('96 km/h') >= 0, q.join(' | '));
    assert.ok(!q.some((s) => /November|range|battery/.test(s)), q.join(' | '));
    assert.ok(!texts({ under: 'none' }).some((s) => /°C|km\/h/.test(s)));
    assert.ok(texts({ nightLook: 'full' }).some((s) => /November/.test(s)));
    assert.ok(texts({}, { nightP: 0 }).some((s) => /November/.test(s)), 'by day nothing changes');
    assert.ok(texts({ secs: 'secs' }, { now: at(21, 47).getTime() + 8000 }).indexOf('08') >= 0);
});
test('pages: with the menu faded the tabs and buttons are no targets, a tap anywhere wakes it', () => {
    const v = { has: () => false, drives: new M.Drives(), seats: {} };
    const rec = new Recorder(1600, 520);
    P.draw(rec, v, Object.assign({}, baseSt, { tab: 0, menuA: 0 }), 1, ACT);
    assert.ok(!rec.targets.some((q) => /^p96(tab|help|settings)/.test(q.key)));
    const w = rec.targets.filter((q) => q.key === 'sbwake')[0];
    assert.ok(w && w.y === 0 && w.h === 520);
});
test('pages: the Seats and wheel card draws the wheel only when the car reports wheel heating', () => {
    const drawn = (v) => {
        const rec = new Recorder(1600, 520), text = rec.text.bind(rec), out = [];
        rec.text = (str, x, y, size, c, o) => { out.push([String(str), c]); return text(str, x, y, size, c, o); };
        const card = P.glanceCards(v).filter((c) => /Seats|wheel/i.test(c.label || ''))[0];
        assert.ok(card, 'the card');
        card.extra(rec, 28, 112, 760, 180);
        return out;
    };
    const base = { seats: { DR: 3, PS: 0 }, drives: new M.Drives() };
    const off = drawn(Object.assign({ wheel: false, has: (k) => k === 'seats' || k === 'wheel' }, base));
    assert.ok(off.some((d) => d[0] === 'wheel' && d[1] !== require('../lib/ui').C.orange), 'grey wheel when off');
    const on = drawn(Object.assign({ wheel: true, has: (k) => k === 'seats' || k === 'wheel' }, base));
    assert.ok(on.some((d) => d[0] === 'wheel' && d[1] === require('../lib/ui').C.orange), 'orange wheel when on');
    const lvl = drawn(Object.assign({ wheel: true, wheelLevel: 2, has: (k) => k === 'seats' || k === 'wheel' || k === 'wheelLevel' }, base));
    assert.ok(lvl.some((d) => d[0] === 'wheel 2'), 'its level');
    const none = drawn(Object.assign({ has: (k) => k === 'seats' }, base));
    assert.ok(!none.some((d) => /^wheel/.test(d[0])), 'no wheel without wheel heating');
});
test('pages: Settings and How to use draw', () => {
    const v = { has: () => false, drives: new M.Drives(), seats: {} };
    ['settings', 'help'].forEach((p) => { const rec = new Recorder(1600, 520); P.draw(rec, v, Object.assign({}, baseSt, { page: p }), 1, ACT); });
    assert.deepStrictEqual(P.APP_ROWS.map((r) => r.key), ['clock', 'night', 'nightLook', 'bright', 'under', 'secs', 'menuDelay', 'trips', 'parkNote', 'openWheel', 'units']);
});

/* ---------- the parking note (parked.js) ---------- */
const PK = require(path.join(APP, 'parked'));
test('parking note: the card comes after a kept drive, with the ignition off or at the drive\'s end, and goes when the car moves', () => {
    const t0 = at(9, 0).getTime();
    // a roll in the car park: no card
    const p = new PK.Parked();
    p.feed(t0 + 60000, { start: t0, end: t0, km: 0.01 }, 5);
    assert.strictEqual(p.shown(), null);
    // a real drive standing with the ignition still on (10): nothing yet; off (5) for 5 s: the card
    const d = { start: t0, end: t0 + 600000, km: 4.2 };
    p.feed(d.end + 10000, d, 10);
    assert.strictEqual(p.shown(), null, 'ignition on: waiting at a light');
    p.feed(d.end + 2000, d, 5);
    assert.strictEqual(p.shown(), null, 'not still long enough');
    p.feed(d.end + 6000, d, 5);
    assert.deepStrictEqual(p.shown(), { at: d.end, km: 4.2, text: '' });
    assert.ok(p.dirty);
    // typed on the keyboard, then the drive ends after 3 minutes: the note stays
    assert.ok(p.write('  level -2,   spot 41 '));
    p.park(d);
    assert.strictEqual(p.shown().text, 'level -2, spot 41');
    // kept across a restart
    const q = new PK.Parked(JSON.parse(JSON.stringify(p)));
    assert.deepStrictEqual(q.shown(), p.shown());
    // the same drive moves again: the note is done
    q.feed(d.end + 400000, { start: t0, end: d.end + 390000, km: 5 }, 10);
    assert.strictEqual(q.shown(), null);
    // a car that never says its condition: the card at the drive's end; a new drive ends it
    const r = new PK.Parked();
    r.feed(d.end + 60000, d, null);
    assert.strictEqual(r.shown(), null);
    r.park(d);
    assert.ok(r.shown());
    r.feed(d.end + 3600000, { start: d.end + 3600000, end: d.end + 3600000, km: 0 }, 10);
    assert.strictEqual(r.shown(), null);
    // removed: gone until the next drive
    const s = new PK.Parked(); s.park(d); s.remove();
    assert.strictEqual(s.shown(), null); assert.strictEqual(s.write('x'), false);
    // a broken saved note is dropped
    assert.strictEqual(new PK.Parked({ text: 'x' }).shown(), null);
});
test('parking note: the keyboard types, spaces once, deletes and stops at 100 characters; nothing odd is kept', () => {
    let t = '';
    'L2'.split('').forEach((k) => { t = PK.press(t, k); });
    t = PK.press(t, 'space'); t = PK.press(t, 'space');
    t = PK.press(t, '4'); t = PK.press(t, '1');
    assert.strictEqual(t, 'L2 41');
    assert.strictEqual(PK.press(t, 'delete'), 'L2 4');
    assert.strictEqual(PK.press('', 'space'), '');
    let long = '';
    for (let i = 0; i < 120; i++) long = PK.press(long, 'A');
    assert.strictEqual(long.length, PK.MAX);
    assert.strictEqual(PK.clean('a\nb\u0007c'), 'a b c');
    assert.strictEqual(new PK.Parked({ start: 1, at: 2, km: 3, text: 'x'.repeat(300) }).shown().text.length, PK.MAX);
});
test('parking note: Glance shows the card with Write, the Clock the note, the keyboard has every key as a target', () => {
    const texts = (rec) => { const out = [], text = rec.text.bind(rec); rec.text = (s, x, y, z, c, o) => { out.push(String(s)); return text(s, x, y, z, c, o); }; return out; };
    const pk = { at: at(9, 10).getTime(), km: 14.2, text: '' };
    const v = { has: () => false, drives: new M.Drives(), seats: {}, parked: pk };
    assert.deepStrictEqual(P.glanceCards(v).map((c) => c.label), ['Parked here']);
    let opened = 0;
    const act = Object.assign({}, ACT, { noteOpen: () => { opened++; } });
    const g = new Recorder(1600, 520), gt = texts(g);
    P.draw(g, v, Object.assign({}, baseSt, { tab: 1 }), 1, act);
    assert.ok(gt.indexOf(require(path.join(RT, 'i18n')).t('Where did you park?')) >= 0, gt.join(' | '));
    const w = g.targets.filter((q) => q.key === 'p96button|sbpark')[0];
    assert.ok(w, 'Write is a target'); w.run();
    assert.strictEqual(opened, 1);
    // a long note: drawn whole on the card, never cut
    const long = 'LEVEL -2 NEXT TO THE LIFT SPOT 41 BLUE ZONE ' + 'X'.repeat(56);
    const lc = new Recorder(1600, 520), lt = texts(lc);
    P.glanceCards(Object.assign({}, v, { parked: Object.assign({}, pk, { text: long }) })).filter((c) => c.label === 'Parked here')[0].extra(lc, 28, 112, 308, 189);
    assert.strictEqual(lt.filter((s) => s !== 'P').join(' ').replace(/\s+/g, ''), long.replace(/\s+/g, ''));
    // the Clock shows the note above the time
    const c = new Recorder(1600, 520), ct = texts(c);
    P.draw(c, Object.assign({}, v, { parked: Object.assign({}, pk, { text: 'LEVEL -2 SPOT 41' }) }), Object.assign({}, baseSt, { tab: 0 }), 1, ACT);
    assert.ok(ct.indexOf('LEVEL -2 SPOT 41') >= 0);
    // Both layouts must keep the controls, the number row and the complete alphabet.
    const keys = [];
    const kact = Object.assign({}, ACT, { noteKey: (k) => keys.push(k), noteSave() {}, noteCancel() {}, noteRemove() {} });
    // The dialog tween uses Date.now(), not the simulated time passed to draw.
    let k, tick = Date.now();
    const savedNow = Date.now;
    try {
        Date.now = () => tick;
        for (let i = 0; i < 30; i++) {
            tick += 17;
            k = new Recorder(1600, 520);
            P.draw(k, v, Object.assign({}, baseSt, { tab: 1, noteEdit: { text: 'L2' } }), 1 + i / 60, kact);
        }
    } finally { Date.now = savedNow; }
    const kt = k.targets.filter((q) => /^sbkey\|/.test(q.key));
    assert.strictEqual(kt.length, 11 + 33 + 3);
    const check = (entries, alphabet) => {
        for (const id of ['layout', 'space', 'delete'].concat(('1234567890-' + alphabet).split('')))
            assert.ok(entries.some((q) => q.key === 'sbkey|' + id), id);
    };
    check(kt, 'АБВГДЕЁЖЗИЙКЛМНОПРСТУФХЦЧШЩЪЫЬЭЮЯ');
    const en = new Recorder(1600, 520);
    P.draw(en, v, Object.assign({}, baseSt, { tab: 1, noteEdit: { text: 'МЕСТО 41', latin: true } }), 2, kact);
    check(en.targets, 'ABCDEFGHIJKLMNOPQRSTUVWXYZ');
    assert.strictEqual(PK.clean(PK.press('МЕСТО 41 ', 'A')), 'МЕСТО 41 A');
    assert.ok(k.targets.some((q) => q.key === 'p96dlg|2'), 'Save');
    assert.ok(!k.targets.some((q) => /^p96tab/.test(q.key)), 'the page under it is not pressable');
});

let failed = 0;
tests.forEach((t) => {
    try { t[1](); console.log('ok   ' + t[0]); }
    catch (e) { failed++; console.log('FAIL ' + t[0] + '\n     ' + (e && e.stack || e)); }
});
console.log(tests.length + ' tests, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
