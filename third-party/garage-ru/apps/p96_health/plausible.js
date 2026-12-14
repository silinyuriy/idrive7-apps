// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * plausible.js - Drive check, per unit (T55, I45 folded into I23): does each unit Health reads from answer in time,
 * and do its values make sense at all? One plain sentence per unit on the Drive check page. Pure logic: the app feeds
 * it every request it makes and the Drive check's samples; it keeps no timers and reads nothing itself.
 *
 *   const pc = new Plausible();
 *   pc.asked(addr, t, ms, reply)   every request: when, how long the answer took (ms), the reply (null: none)
 *   pc.feed(x, p, fmt)             a Drive check sample (drivecheck.js) and the engine profile (lib/engine.js)
 *       fmt = { temp(c): '85 °C', press(bar): '0.60 bar', pressN(bar, decimals): '120 bar' }, the driver's Units
 *   pc.lines(t, opts)              -> [{ unit, state: 'ok' | 'watch' | 'out', words }]  one or more per unit
 *       opts = { quiet(addr): bool, name(addr): 'the engine unit (DME)' }
 *
 * Two kinds of check, all estimates (not a dealer diagnosis):
 *   - Late answers: the answer time per unit over its last WINDOW requests, and how many got no answer at all.
 *   - Values that cannot be right: a reading no running engine can give in that moment (a mixture far off 1 on a warm
 *     petrol engine under load, boost at idle, oil cold with the coolant hot, intake air colder than outside, fuel
 *     pressure far below the engine's lowest), and a value that stayed exactly the same while the revs moved (stuck).
 *     One odd moment is never shown: it needs REPEAT moments at least GAP_MS apart.
 * Node 8: no optional chaining, no object spread.
 */

const WINDOW = 20;             // requests per unit the answer time is judged over
const MIN_ASKED = 10;          // requests before a unit is judged at all
const SLOW_MS = 700;           // a unit answering slower than this on average is late (unsure: from the kit's 1.5 s timeout)
const MISSED_SHARE = 0.2;      // more unanswered requests than this share is worth saying
const REPEAT = 3;              // moments before a value that cannot be right is shown
const GAP_MS = 8000;           // two moments closer than this count once
const STUCK_MS = 90000;        // the same value this long ...
const STUCK_RPM = 1000;        // ... while the revs moved this much is stuck
const STUCK_N = 10;            // ... over at least this many samples
const WARM = 70;               // °C coolant: a warm engine
const ENGINE = 0x12;

const isNum = (x) => typeof x === 'number' && isFinite(x);
const fix = (v, d) => (isNum(v) ? v.toFixed(d) : '--');
const cap = (s) => { s = String(s); return s.charAt(0).toUpperCase() + s.slice(1); };
const secs = (ms) => (Math.round(ms / 100) / 10).toFixed(1) + ' s';

/* values that stay the same when stuck: [sample key, words, how it is written: 'lambda', 'rail', 'press' or 'temp'] */
const STUCK = [['lambda', 'the mixture (lambda)', 'lambda'], ['rail', 'the fuel pressure', 'rail'], ['intakeAir', 'the intake air temperature', 'temp'], ['manifold', 'the intake pressure', 'press']];

/*
 * The writers of fmt = { temp(c), press(bar), pressN(bar, decimals) } in the driver's Units (main.js unitFmt), metric
 * where one is missing: the fuel rail is written in whole numbers (pressN), every other pressure as press.
 */
function writers(fmt) {
    const f = fmt || {};
    const pn = f.pressN || ((b, d) => fix(b, d) + ' bar');
    return { t: f.temp || ((c) => Math.round(c) + ' °C'), pr: f.press || ((b) => pn(b, 2)), pn: pn };
}

/**
 * The values that cannot be right in this sample: [{ key, words }], words without the unit's name (it leads).
 * p: the engine profile (diesel, rail range), fmt: { temp, press, pressN } (writers above).
 */
function oddValues(x, p, fmt) {
    const out = [], P = p || {}, w = writers(fmt), t = w.t, pr = w.pr;
    if (!x || !(x.rpm > 400)) return out;
    const warm = isNum(x.coolant) && x.coolant >= WARM;
    // a warm petrol engine under load runs close to lambda 1 (fuel cut on a closed throttle is light load, left out)
    if (!P.diesel && warm && isNum(x.load) && x.load >= 20 && isNum(x.lambda) && (x.lambda < 0.65 || x.lambda > 1.35)) {
        out.push({ key: 'lambda', words: 'gave a mixture of lambda ' + fix(x.lambda, 2) + ' on a warm engine under load: no running petrol engine does that, so the reading or the oxygen sensor is off' });
    }
    // a turbo makes next to no boost at idle
    if (x.rpm < 1000 && isNum(x.load) && x.load < 30 && isNum(x.boost) && x.boost > 0.4) {
        out.push({ key: 'boost', words: 'gave ' + pr(x.boost) + ' of boost at idle: a turbo makes almost none there, so the intake pressure reading is off' });
    }
    // oil warms with the coolant: one hot and the other cold is a reading that is off
    if (isNum(x.coolant) && isNum(x.oil) && x.coolant >= 80 && x.oil < 30) {
        out.push({ key: 'oilTemp', words: 'gave an oil temperature of ' + t(x.oil) + ' with the coolant at ' + t(x.coolant) + ': oil warms with the coolant, so one of the two readings is off' });
    }
    if (isNum(x.coolant) && isNum(x.oil) && x.oil >= 80 && x.coolant < 20) {
        out.push({ key: 'coolantTemp', words: 'gave a coolant temperature of ' + t(x.coolant) + ' with the oil at ' + t(x.oil) + ': the coolant warms with the oil, so one of the two readings is off' });
    }
    // the engine draws outside air: it is never much colder than outside
    if (isNum(x.intakeAir) && isNum(x.outside) && x.intakeAir < x.outside - 12) {
        out.push({ key: 'intakeAir', words: 'gave an intake air temperature of ' + t(x.intakeAir) + ' with ' + t(x.outside) + ' outside: the engine draws outside air, so it cannot be that much colder' });
    }
    // fuel pressure far below the lowest this engine runs at, with the engine running
    const lo = P.diesel ? 250 : P.rail ? P.rail[0] : 40;
    if (x.rpm > 600 && isNum(x.rail) && x.rail < lo * 0.5) {
        out.push({ key: 'rail', words: 'gave a fuel pressure of ' + w.pn(x.rail, 0) + ' with the engine running, below half of the ' + w.pn(lo, 0) + ' it needs at least: the reading is off, or the pump is' });
    }
    return out;
}

class Plausible {
    constructor() {
        this.u = {};            // addr -> [{ t, ms, ok }], the last WINDOW requests
        this.odd = {};          // key -> { n, last, words }
        this.st = {};           // key -> { v, since, n, rmin, rmax }
        this.fmt = null;        // the last sample's writers (Units)
    }
    /** A request to addr at t that took ms and got reply (an array is an answer, a refusal too). */
    asked(addr, t, ms, reply) {
        const a = this.u[addr] || (this.u[addr] = []);
        a.push({ t: t, ms: isNum(ms) ? Math.max(0, ms) : 0, ok: Array.isArray(reply) && reply.length > 0 });
        if (a.length > WINDOW) a.splice(0, a.length - WINDOW);
    }
    /** A Drive check sample x with the engine profile p. */
    feed(x, p, fmt) {
        if (!x || !isNum(x.t)) return;
        this.fmt = fmt || null;          // the stuck values' words follow the Units of the last sample
        oddValues(x, p, fmt).forEach((o) => {
            const s = this.odd[o.key] || (this.odd[o.key] = { n: 0, last: null });
            if (s.last == null || x.t - s.last >= GAP_MS) { s.n++; s.last = x.t; }
            s.words = o.words;
        });
        if (!(x.rpm > 400)) return;
        STUCK.forEach((k) => {
            const v = x[k[0]];
            if (!isNum(v)) return;
            const s = this.st[k[0]];
            if (!s || s.v !== v) { this.st[k[0]] = { v: v, since: x.t, n: 1, rmin: x.rpm, rmax: x.rpm }; return; }
            s.n++; s.rmin = Math.min(s.rmin, x.rpm); s.rmax = Math.max(s.rmax, x.rpm); s.at = x.t;
        });
    }
    /** How addr answers: { n, missed, avgMs } over its last WINDOW requests, or null before MIN_ASKED. */
    timing(addr) {
        const a = this.u[addr];
        if (!a || a.length < MIN_ASKED) return null;
        const ok = a.filter((q) => q.ok);
        return { n: a.length, missed: a.length - ok.length, avgMs: ok.length ? ok.reduce((s, q) => s + q.ms, 0) / ok.length : null };
    }
    /** The odd values shown now (seen REPEAT times) and the stuck ones: [{ key, words }], engine unit only. */
    found(t) {
        const out = [], w = writers(this.fmt);
        const val = (how, v) => (how === 'rail' ? w.pn(v, 0) : how === 'press' ? w.pr(v) : how === 'temp' ? w.t(v) : fix(v, 3));
        Object.keys(this.odd).forEach((k) => { const s = this.odd[k]; if (s.n >= REPEAT) out.push({ key: k, words: s.words }); });
        STUCK.forEach((k) => {
            const s = this.st[k[0]];
            if (!s || s.n < STUCK_N || !isNum(s.at) || s.at - s.since < STUCK_MS || s.rmax - s.rmin < STUCK_RPM) return;
            if (isNum(t) && t - s.at > 30000) return;           // not read lately: say nothing about it
            out.push({ key: 'stuck|' + k[0], words: 'kept ' + k[1] + ' at exactly ' + val(k[2], s.v) + ' for ' + Math.round((s.at - s.since) / 60000) +
                ' min while the revs moved from ' + Math.round(s.rmin) + ' to ' + Math.round(s.rmax) + ' rpm: the value seems stuck' });
        });
        return out;
    }
    /** One sentence or more per unit Health asked, the engine unit first. */
    lines(t, opts) {
        const o = opts || {}, name = o.name || ((a) => 'the unit at 0x' + a.toString(16).toUpperCase());
        const addrs = Object.keys(this.u).map(Number).sort((a, b) => (a === ENGINE ? -1 : b === ENGINE ? 1 : a - b));
        const out = [];
        addrs.forEach((addr) => {
            const who = cap(name(addr)), tm = this.timing(addr), mine = [];
            if (o.quiet && o.quiet(addr)) {
                out.push({ unit: addr, state: 'out', words: who + ' stopped answering. Health asks it again every few seconds; until then its values show as old.' });
                return;
            }
            if (addr === ENGINE) this.found(t).forEach((f) => mine.push({ unit: addr, state: 'watch', words: who + ' ' + f.words + '.' }));
            if (tm && tm.avgMs != null && tm.avgMs > SLOW_MS) {
                mine.push({ unit: addr, state: 'watch', words: who + ' answers late: ' + secs(tm.avgMs) + ' a question on average, where a unit usually needs well under half a second. Its values come slower than they change.' });
            }
            if (tm && tm.missed / tm.n > MISSED_SHARE) {
                mine.push({ unit: addr, state: 'watch', words: who + ' left ' + tm.missed + ' of the last ' + tm.n + ' questions unanswered: some values show old for a moment.' });
            }
            if (mine.length) { mine.forEach((m) => out.push(m)); return; }
            if (!tm) out.push({ unit: addr, state: 'ok', words: who + ': not enough questions yet to judge how it answers.' });
            else out.push({ unit: addr, state: 'ok', words: who + ' answers in ' + secs(tm.avgMs) + ' and every value it gives fits the others.' });
        });
        return out;
    }
    /** Forgets everything (a new drive, the demo). */
    clear() { this.u = {}; this.odd = {}; this.st = {}; this.fmt = null; }
}

module.exports = { Plausible, oddValues, WINDOW, MIN_ASKED, SLOW_MS, MISSED_SHARE, REPEAT, GAP_MS, STUCK_MS };
