// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * Demo data: what Health shows with the setting Demo data on (or Auto while the car sends nothing). Realistic values
 * for a B48 car with 48 000 km: two stored faults, a rear left tyre that slowly loses air, a healthy battery.
 * Built for a given "now", so the dates on every page line up.
 */
const M = require('./model');
function need(local, repo) {
    try { return require(local); } catch (e) { if (e.code !== 'MODULE_NOT_FOUND') throw e; return require(repo); }
}
const E = need('./garage_engine', '../../lib/engine');
const DAY = M.DAY;
const CHG = require('./charging');

/** The Charging page in the demo: a few drives' averages per mode, and now driving in Comfort at 14.2 V. */
function charging(now) {
    const c = new CHG.Charging({ sign: 1 });
    const feed = (n, speed, mode, v, a, alt) => { for (let i = 0; i < n; i++) c.sample({ t: now - 60000, volts: v + 0.15 * Math.sin(i), current: a + 2 * Math.sin(i * 1.7), alt: alt, temp: 24, rpm: speed ? 1800 : 750, speed: speed, mode: mode }); };
    feed(60, 0, 'comfort', 13.2, 3, 48); feed(200, 60, 'comfort', 14.0, 9, 64); feed(120, 80, 'sport', 14.3, 12, 72);
    feed(40, 0, 'sport', 13.4, 4, 50); feed(150, 70, 'eco', 13.5, 5, 55);
    c.drive = { n: 0, low: 0, high: 0, startT: null };
    c.sample({ t: now, volts: 14.21, current: 8.4, alt: 63, temp: 24, rpm: 1900, speed: 62, mode: 'comfort' });
    return { now: c.now, table: c.table(), tips: c.tips(), sign: 1, mode: 'comfort', caps: { current: true, alt: true, temp: true }, soc: 82 };
}

const f = (code, status, mem) => ({ code: code, status: status, mem: mem || 'fault' });

/** The scan: units and their memories. */
function units() {
    return [
        { addr: 0x12, dtcs: [f('120408', 0x08), f('CD8E41', 0x08, 'info'), f('482FE1', 0x08, 'info'), f('480A12', 0x08, 'info')] },
        { addr: 0x40, dtcs: [f('801C20', 0x08)] },
        { addr: 0x18, dtcs: [f('CD8E40', 0x08, 'info'), f('CF1402', 0x08, 'info')] },
        { addr: 0x29, dtcs: [] }, { addr: 0x01, dtcs: [] }, { addr: 0x43, dtcs: [] }, { addr: 0x60, dtcs: [] },
        { addr: 0x30, dtcs: [] }, { addr: 0x78, dtcs: [] }, { addr: 0x63, dtcs: [] },
    ];
}

/** The fault log with eight weeks of scans behind it (I9). */
function faultLog(now) {
    const ev = (d, km, kind) => ({ t: now - d * DAY, km: km, kind: kind });
    return {
        faults: {
            '18:120408:fault': { addr: 0x12, code: '120408', mem: 'fault', status: 0x08,
                events: [ev(38, 46900, 'first'), ev(31, 47350, 'again'), ev(2, 48120, 'again')] },
            '64:801C20:fault': { addr: 0x40, code: '801C20', mem: 'fault', status: 0x08, events: [ev(9, 47880, 'first')] },
            '18:2A8200:fault': { addr: 0x12, code: '2A8200', mem: 'fault', status: 0x08,
                events: [ev(49, 44800, 'first'), ev(34, 46010, 'cleared')] },
            '16:CD0487:fault': { addr: 0x10, code: 'CD0487', mem: 'fault', status: 0x08,
                events: [ev(38.5, 45900, 'first'), ev(35.5, 46100, 'gone'), ev(25, 46700, 'again'), ev(21.5, 46950, 'gone')] },
        },
        last: ['18:120408:fault', '64:801C20:fault'],
        units: [0x12, 0x40, 0x18, 0x29, 0x01, 0x43, 0x60, 0x30, 0x78, 0x63, 0x10],
        lastAt: now,
    };
}

/** How many times each demo fault was seen (the fault list's "seen 3 times"). */
const SEEN = { '120408': { count: 3, lastDays: 2, km: 48120 }, '801C20': { count: 1, lastDays: 9, km: 47880 } };

/** The freeze frame the engine unit kept for 120408 (shown on the details). */
const SNAPSHOT = {
    '120408': { rows: [['Engine speed', '4 850 rpm'], ['Load', '92 %'], ['Boost wanted', '1.42 bar'], ['Boost measured', '1.18 bar'],
        ['Charge air', '41 °C'], ['Coolant', '96 °C'], ['Km', '48 120'], ['Battery', '14.1 V']] },
    '801C20': { rows: [['Window', 'moving up'], ['Motor current', '0.0 A'], ['Door', 'closed'], ['Km', '47 880'], ['Battery', '12.4 V']] },
};

/**
 * OBD readiness (I22) as a B48 engine unit answers 01 01 and 01 41: engine light off; misfire, fuel system, components,
 * catalyst, evaporative system, oxygen sensors and their heaters, EGR / VVT; all ready but the evaporative system (the
 * slowest, it needs a cold start after hours parked with the tank between a quarter and three quarters).
 */
function obd() {
    return { r01: M.parseReadiness([0x41, 0x01, 0x00, 0x07, 0xE5, 0x04], 0x01),
        r41: M.parseReadiness([0x41, 0x41, 0x00, 0x07, 0xE1, 0x80], 0x41, 'spark') };
}
/** The same right after the engine unit was cleared: every monitor not ready, the ones enabled this drive running. */
function obdAfterClear() {
    return { r01: M.parseReadiness([0x41, 0x01, 0x00, 0x07, 0xE5, 0xE5], 0x01),
        r41: M.parseReadiness([0x41, 0x41, 0x00, 0x07, 0xE1, 0xE1], 0x41, 'spark') };
}

/** A daily series ending now: fn(i of n) per day. */
const days = (now, n, fn) => { const out = []; for (let i = 0; i < n; i++) out.push([now - (n - 1 - i) * DAY, fn(i, n)]); return out; };

function state(now, car) {
    now = now || Date.now();
    const s = base(now);
    if (!car) return s;
    // the demo car of Settings (lib/engine.js): what such a car reports, its own service parts
    s.caps = M.capsForCar(car);
    if (car.diesel) { s.parts = ['Oil filter', 'Engine oil', 'Glow plugs', 'Front pads']; s.used.plugs = null; }
    if (car.engine === false) {
        s.parts = ['Front pads', 'Cabin filter']; s.partsOff = []; s.used = { air: null, gearbox: null, coolant: 2 };
        s.cbs = s.cbs.filter((c) => c.id !== 0x01 && c.id !== 0x0A);
        s.fluids = { oilCl: null, oilTemp: null, coolantTemp: 31, coolantLow: false, washerLow: true };
        s.warm = null;
    }
    return s;
}
/**
 * The Engine page's demo values for a demo car: a bar per cylinder (as many as it has), one cylinder a little off so
 * the colours show, values that move a little. Diesel: no ignition or knock, its rail pressure in its own range.
 */
function engineValues(now, car) {
    const p = car || E.demoCar('b48'), n = p.cylinders, out = { cyl: { misfire: {}, rough: {}, ignition: {} } };
    if (!n) return out;
    const s = (now || 0) / 1000;
    for (let c = 1; c <= n; c++) {
        out.cyl.misfire[c] = c === 3 ? 7 : c === n ? 1 : 0;
        out.cyl.rough[c] = Math.round((0.6 * Math.sin(c * 1.7 + s / 3) + (c === 3 ? 2.4 : 0)) * 10) / 10;
        if (p.ignition) out.cyl.ignition[c] = Math.round((18 + 1.2 * Math.sin(c * 2.3) - (c === 2 ? 4.5 : 0)) * 10) / 10;
    }
    if (p.knock) out.knock = 0.8;
    if (!p.diesel) { out.vanosIn = 24.5 + Math.sin(s / 4); out.vanosEx = -18.2; out.lambda = 0.998 + 0.004 * Math.sin(s); }
    out.rail = p.diesel ? 1450 + 80 * Math.sin(s / 2) : 165 + 15 * Math.sin(s / 2);
    return out;
}

function base(now) {
    const wob = (i, a, b) => Math.sin(i * a + b);
    return {
        at: now, km: 48150,
        units: units(),
        log: faultLog(now),
        seen: SEEN,
        snapshots: SNAPSHOT,
        cc: 0,
        obd: obd(),
        battery: {
            rest: 12.62, restAt: now - 3 * 3600000, startMin: 10.4, soc: 82,
            nights: days(now, 14, (i) => 12.64 + 0.03 * wob(i, 0.9, 0.3) - (i > 4 && i < 9 ? 0.04 : 0)),
            starts: days(now, 14, (i) => 10.4 + 0.08 * wob(i, 1.3, 1)),
            socHist: [80, 81, 83, 84, 84, 83, 82, 81, 81, 82, 82, 82],
        },
        charging: charging(now),
        cbs: [
            { id: 0x01, way: '4 200 km', date: '09/2027', colour: 3 },
            { id: 0x03, way: '', date: dueIn(now, 8), colour: 3 },
            { id: 0x02, way: '22 000 km', date: '', colour: 3 },
            { id: 0x06, way: '31 000 km', date: '', colour: 3 },
            { id: 0x64, way: '', date: dueIn(now, 14), colour: 3 },
        ],
        used: { oil: 7200, plugs: 30500, air: 12000, gearbox: 33000, coolant: 2 },
        parts: ['Oil filter', 'Engine oil', 'Spark plugs', 'Front pads'],
        partsOff: ['Air filter'],
        pressures: { FL: 2.20, FR: 2.21, RL: 2.10, RR: 2.19 },
        tyreTemps: { FL: 19, FR: 19, RL: 18, RR: 19 },
        cold: {
            FL: days(now, 28, (i) => 2.20 + 0.005 * wob(i, 2.1, 0)),
            FR: days(now, 28, (i) => 2.21 + 0.005 * wob(i, 1.7, 1)),
            RL: days(now, 28, (i, n) => 2.22 - 0.12 * i / (n - 1) + 0.004 * wob(i, 2.3, 2)),
            RR: days(now, 28, (i) => 2.19 + 0.005 * wob(i, 1.9, 3)),
        },
        fluids: { oilCl: 55, oilTemp: 104, coolantTemp: 92, coolantLow: false, washerLow: true },
        warm: (function () {
            const oil = [], cool = [];
            for (let i = 0; i <= 20; i++) {
                const m = i / 2;
                oil.push(20 + 84 * (1 - Math.exp(-m / 4.2)));
                cool.push(Math.min(92, 20 + 80 * (1 - Math.exp(-m / 2.6))));
            }
            return { oil: oil, coolant: cool, minutes: 10 };
        })(),
        scores: days(now, 84, (i) => 92 - 6 * i / 83 + 1.2 * wob(i, 0.35, 0.5)),
        changes: [
            { t: now - 2 * DAY, kind: 'warm', text: 'Charge air pressure fault stored' },
            { t: now - 9 * DAY, kind: 'warm', text: 'Rear left door fault stored' },
            { t: now - 21 * DAY, kind: 'warm', text: 'Rear left tyre started to lose air' },
            { t: now - 29 * DAY, kind: 'ok', text: 'Catalyst monitor ready again' },
            { t: now - 34 * DAY, kind: 'info', text: 'Fault memory cleared: Engine (DME), readiness reset' },
            { t: now - 42 * DAY, kind: 'ok', text: 'Oil service done, score +3' },
        ],
    };
}
/** "MM/YYYY" n months from now. */
function dueIn(now, n) {
    const d = new Date(now);
    d.setMonth(d.getMonth() + n);
    return ('0' + (d.getMonth() + 1)).slice(-2) + '/' + d.getFullYear();
}

/**
 * The engine's event history on demo data (owner 2026-12-11: what happened, one after the other, with the values of that
 * moment and what led to it): a knock, then misfires on cylinder 3 under full load, a lean moment, misfires after a cold
 * start. Each has the 20 s before it, a sample every 2 s.
 */
function events(now, car) {
    const p = car || E.demoCar('b48');
    if (p.engine === false) return [];
    const at = (days, h, m) => now - days * 86400000 + h * 3600000 + (m || 0) * 60000;
    const ramp = (a, b, k) => Math.round(a + (b - a) * k);
    const lead = (from, to, extra) => {
        const out = [];
        for (let i = 0; i <= 10; i++) {
            const k = i / 10, s = { dt: -20 + i * 2, rpm: ramp(from.rpm, to.rpm, k * k), load: ramp(from.load, to.load, Math.min(1, k * 1.6)) };
            Object.keys(extra || {}).forEach((key) => { s[key] = extra[key](k); });
            out.push(s);
        }
        return out;
    };
    const list = [
        { t: at(1, -2, 0.3), kind: 'misfire', level: 'bad', cyl: 3, n: 2, at: { rpm: 5240, load: 92, gear: 3, speed: 118, coolant: 94, oil: 108, knock: 2.6, lambda: 0.86, rail: 182, boost: 1.1, intake: 38 },
            before: lead({ rpm: 2800, load: 35 }, { rpm: 5240, load: 92 }, { knock: (k) => Math.round(k * k * 26) / 10 }),
            words: 'Full throttle in gear 3, from 2 800 to 5 240 rpm, and knock control pulled the timing back 2.6 ° just before. Cylinder 3 again.' },
        { t: at(1, -2, 0.1), kind: 'knock', level: 'warm', at: { rpm: 4980, load: 88, gear: 3, speed: 112, coolant: 94, oil: 107, knock: 4.1, lambda: 0.88, rail: 178, boost: 1.0, intake: 41 },
            before: lead({ rpm: 2600, load: 30 }, { rpm: 4980, load: 88 }, { knock: (k) => Math.round(k * k * k * 41) / 10 }),
            words: 'A hard pull from low revs: knock control took 4.1 ° of timing back for 3 s, then gave it back. Often fuel of a lower octane, or heat.' },
        { t: at(3, -5, 12), kind: 'lean', level: 'warm', at: { rpm: 3100, load: 64, gear: 4, speed: 96, coolant: 92, oil: 101, knock: 0, lambda: 1.09, rail: 141, boost: 0.6, intake: 33 },
            before: lead({ rpm: 2400, load: 40 }, { rpm: 3100, load: 64 }, { lambda: (k) => Math.round((1 + 0.09 * k) * 1000) / 1000 }),
            words: 'Lambda went to 1.09 under load for 4 s while the fuel rail stayed low. Once is nothing; if it repeats, the fuel supply is worth a look.' },
        { t: at(4, -1, 0), kind: 'misfire', level: 'warm', cyl: 3, n: 3, at: { rpm: 5510, load: 95, gear: 3, speed: 124, coolant: 96, oil: 110, knock: 1.4, lambda: 0.85, rail: 185, boost: 1.1, intake: 36 },
            before: lead({ rpm: 3200, load: 45 }, { rpm: 5510, load: 95 }, { knock: (k) => Math.round(k * 14) / 10 }),
            words: 'Full throttle in gear 3, high revs. Cylinder 3.' },
        { t: at(9, -4, 0), kind: 'misfire', level: 'warm', cyl: 1, n: 1, at: { rpm: 1180, load: 22, gear: 1, speed: 8, coolant: 12, oil: 9, knock: 0, lambda: 0.97, rail: 52, boost: 0, intake: 4 },
            before: lead({ rpm: 1400, load: 18 }, { rpm: 1180, load: 22 }),
            words: 'Cold start at 12 °C, driving off a minute after the start. One misfire on a cold engine is normal.' },
    ];
    return p.diesel ? list.filter((e) => e.kind !== 'misfire' && e.kind !== 'knock') : list;
}

/** The misfire log on demo data: cylinder 3 at high revs under load over three weeks, and two after cold starts. */
function misfires(now, car) {
    const p = car || E.demoCar('b48');
    if (p.engine === false || p.diesel || !(p.cylinders >= 3)) return [];
    const at = (days, h) => now - days * 86400000 + h * 3600000, e = (days, h, cyl, n, rpm, load, gear, speed, coolant) =>
        ({ t: at(days, h), cyl: cyl, n: n, drive: Math.round(at(days, h) / 3600000), rpm: rpm, load: load, gear: gear, speed: speed, coolant: coolant });
    return [e(1, -2, 3, 2, 5240, 92, 3, 118, 94), e(1, -2.2, 3, 1, 4860, 88, 4, 132, 93), e(4, -1, 3, 3, 5510, 95, 3, 124, 96),
        { t: at(6, -3), cyl: 3, n: 1, away: true }, e(9, -4, 1, 1, 1180, 22, 1, 8, 12), e(12, -2, 3, 1, 4720, 81, 4, 128, 92),
        e(17, -5, 2, 1, 1090, 18, 0, 0, 9), e(20, -1, 3, 2, 5020, 90, 3, 114, 95)];
}

/*
 * The Drive check on demo data (T35): a 35 minute drive fed through drivecheck.js, with two things out of step that
 * the checks find (cylinder 3 rougher under load, the rear left tyre losing pressure) and the rest in step; the
 * earlier drives as Health keeps them. Made once a minute (the page draws every frame).
 */
let dcCache = null;
function driveCheck(now, car, units) {
    // units: lib/units.js of(), the words in the driver's Units (metric when missing)
    const p = car || E.demoCar('b48'), key = Math.floor((now || 0) / 60000) + '|' + (p.id || '') + '|' + (units ? units.value : '');
    if (dcCache && dcCache.key === key) return dcCache.v;
    const DC = need('./drivecheck', './drivecheck');
    const n = p.cylinders || 0, dc = new DC.DriveCheck({ cylinders: n, units: units }), t0 = (now || 0) - 35 * 60000;
    let mis = new Array(n).fill(0);
    if (p.engine !== false) for (let i = 0; i < 700; i++) {
        const w = Math.sin(i / 9), load = 35 + 30 * Math.max(0, Math.sin(i / 23)), hot = load > 50;
        const rough = [], ign = [];
        for (let c = 0; c < n; c++) { rough.push(0.4 * Math.sin(i / 5 + c) + (c === 2 && hot && i % 7 === 0 ? 14 : 0)); ign.push(18.4 + 0.3 * Math.sin(i / 4 + c)); }
        dc.feed({ t: t0 + i * 3000, rpm: 2200 + 900 * w * w, load: load, coolant: Math.min(92, 30 + i * 0.6), oil: Math.min(98, 25 + i * 0.5), speed: 80 + 20 * w,
            outside: 6, volts: 14.2 + 0.1 * w, gearbox: 78, chargeAir: 28 + load * 0.15, intakeAir: 12, rough: rough, ignition: p.ignition ? ign : null, misfire: mis.slice(),
            knock: p.knock ? 0.5 : null, lambda: p.diesel ? null : 1 + 0.01 * w, lambdaTarget: p.diesel ? null : 1, boost: 0.5 + 0.4 * load / 65, boostTarget: 0.52 + 0.4 * load / 65,
            tyres: [2.42, 2.41, 2.33 - i * 0.0004, 2.32] });
    }
    // how the engine unit answers: about 0.15 s a question, every value plausible (T55)
    const PL = need('./plausible', './plausible'), pc = new PL.Plausible();
    if (p.engine !== false) for (let i = 0; i < 20; i++) pc.asked(0x12, (now || 0) - (20 - i) * 1000, 120 + (i % 5) * 15, [0x62]);
    const v = { checks: dc.checks(), findings: dc.findings(), readings: dc.n, minutes: 35, driving: true,
        units: pc.lines(now || 0, { name: () => 'the engine unit (DME)' }),
        drives: [{ at: (now || 0) - 2 * 86400000, minutes: 24, readings: 480, findings: [] },
            { at: (now || 0) - 4 * 86400000, minutes: 41, readings: 820, findings: [{ check: 'rough', words: 'Cylinder 3 runs rougher than the others 2 000 to 3 500 rpm, high load', evidence: '3 times this drive, up to 11.2 rad/s² off' }] }] };
    dcCache = { key: key, v: v };
    return v;
}

module.exports = { misfires, events, driveCheck, state, engineValues, units, faultLog, obd, obdAfterClear, SEEN, SNAPSHOT };
