// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * events.js - what happened to the engine, one after the other (owner 2026-12-11: "a misfire, then knock, and what the
 * values were when it happened, and what led to it"). Pure logic: the app feeds it the Drive check samples (drivecheck.js,
 * about every 3 s while the car drives and Health is open); it keeps the last seconds of samples and, when something bad
 * happens, keeps that moment with the samples before it.
 *
 *   const ev = new EventLog(saved, { diesel });   ev.feed(sample) -> true when something new was kept (worth saving)
 *   ev.save()   -> { list } to keep (JSON)
 *   ev.list     -> newest first: { t, kind, level, cyl, n, at, before: [{ dt (s, 0 the moment), rpm, load, knock, lambda }], words }
 *   describe(e, list) -> the words for one event, from its moment and the seconds before it
 *
 * What is an event (estimates, never a diagnosis):
 *   misfire  a cylinder's count grew between two samples close together (warm: a few; bad: 3 or more at once)
 *   knock    knock control pulled the timing back KNOCK_WARM ° or more (bad from KNOCK_BAD °)
 *   lean     lambda above its target (or above 1) by LEAN, warm engine, under load; petrol only (a diesel runs lean)
 *   rich     lambda below its target by RICH, only where the car gives the target (full load runs rich on purpose)
 *   rail     the fuel rail below RAIL_LOW of its own target
 *   hot      coolant at HOT °C or more
 * The same kind (and cylinder) again within JOIN_MS is the same event: it grows (n, the worst value) instead of a new one.
 * Node 8: no optional chaining, no object spread.
 */
const KEEP = 200;               // events kept
const BEFORE_MS = 20000;        // what led to it: this much before the moment
const FRESH_MS = 30000;         // two samples further apart than this: no event between them is known
const JOIN_MS = 15000;          // the same thing again this soon is the same event
const MAX_STEP = 1000;          // a count jump this large is a wrong reading
const KNOCK_WARM = 3, KNOCK_BAD = 6;
const LEAN = 0.06, RICH = 0.08, RAIL_LOW = 0.8, HOT = 115, WARM = 70;
const AT_KEYS = ['rpm', 'load', 'gear', 'speed', 'coolant', 'oil', 'knock', 'lambda', 'rail', 'boost', 'intakeAir'];
const BEFORE_KEYS = ['rpm', 'load', 'knock', 'lambda'];

const num = (v) => typeof v === 'number' && isFinite(v);
const r1 = (v) => (num(v) ? Math.round(v * 10) / 10 : null);
const rpmWords = (v) => String(Math.round(v)).replace(/(\d)(\d{3})$/, '$1 $2');

class EventLog {
    constructor(saved, opts) {
        this.list = saved && Array.isArray(saved.list) ? saved.list : [];
        this.diesel = !!(opts && opts.diesel);
        this.recent = [];       // the samples of the last BEFORE_MS, oldest first
    }
    save() { return { list: this.list }; }
    feed(s) {
        if (!s || !num(s.t)) return false;
        const prev = this.recent[this.recent.length - 1], fresh = prev && s.t - prev.t <= FRESH_MS && s.t > prev.t;
        if (!fresh) this.recent = [];
        this.recent.push(s);
        while (this.recent.length > 1 && s.t - this.recent[0].t > BEFORE_MS) this.recent.shift();
        let kept = false;
        // misfires: a count that grew since the sample before, close in time
        if (fresh && Array.isArray(s.misfire) && Array.isArray(prev.misfire)) {
            s.misfire.forEach((v, i) => {
                const was = prev.misfire[i], add = num(v) && num(was) ? v - was : 0;
                if (add > 0 && add < MAX_STEP) kept = this._event(s, 'misfire', add >= 3 ? 'bad' : 'warm', i + 1, add) || kept;
            });
        }
        if (num(s.knock) && Math.abs(s.knock) >= KNOCK_WARM) kept = this._event(s, 'knock', Math.abs(s.knock) >= KNOCK_BAD ? 'bad' : 'warm', null, 1, Math.abs(s.knock)) || kept;
        const warm = !num(s.coolant) || s.coolant >= WARM, target = num(s.lambdaTarget) ? s.lambdaTarget : null;
        if (!this.diesel && warm && num(s.lambda) && num(s.load) && s.load >= 30 && s.lambda - (target != null ? target : 1) >= LEAN) kept = this._event(s, 'lean', 'warm', null, 1, s.lambda) || kept;
        if (!this.diesel && warm && num(s.lambda) && target != null && target - s.lambda >= RICH) kept = this._event(s, 'rich', 'warm', null, 1, s.lambda) || kept;
        if (num(s.rail) && num(s.railTarget) && s.railTarget > 0 && s.rail < RAIL_LOW * s.railTarget) kept = this._event(s, 'rail', 'warm', null, 1, s.rail) || kept;
        if (num(s.coolant) && s.coolant >= HOT) kept = this._event(s, 'hot', 'bad', null, 1, s.coolant) || kept;
        return kept;
    }
    /** Keep (or grow) one event at sample s. */
    _event(s, kind, level, cyl, n, value) {
        const same = this.list.filter((e) => e.kind === kind && (e.cyl || null) === (cyl || null))[0];
        if (same && s.t - (same.end || same.t) <= JOIN_MS && s.t >= same.t) {
            same.end = s.t; same.n = (same.n || 1) + (kind === 'misfire' ? n : 0);
            if (level === 'bad') same.level = 'bad';
            if (num(value) && kind === 'knock' && value > (same.peak || 0)) { same.peak = r1(value); same.at.knock = r1(value); }
            same.words = describe(same, this.list);
            return true;
        }
        const at = {};
        AT_KEYS.forEach((k) => { const v = k === 'intakeAir' ? s.intakeAir : s[k]; if (num(v)) at[k === 'intakeAir' ? 'intake' : k] = k === 'lambda' ? Math.round(v * 1000) / 1000 : k === 'boost' || k === 'knock' ? r1(v) : Math.round(v); });
        const before = this.recent.map((q) => {
            const o = { dt: Math.round((q.t - s.t) / 1000) };
            BEFORE_KEYS.forEach((k) => { if (num(q[k])) o[k] = k === 'lambda' ? Math.round(q[k] * 1000) / 1000 : k === 'knock' ? r1(Math.abs(q[k])) : Math.round(q[k]); });
            return o;
        });
        const e = { t: s.t, kind: kind, level: level, at: at, before: before };
        if (cyl) e.cyl = cyl;
        if (n > 1 || kind === 'misfire') e.n = n;
        if (kind === 'knock') e.peak = r1(value);
        e.words = describe(e, this.list);
        this.list.unshift(e);
        if (this.list.length > KEEP) this.list.length = KEEP;
        return true;
    }
}

/** What the engine was doing just before, in words: 'Full throttle in gear 3, from 2 800 to 5 240 rpm.' */
function context(e) {
    const a = e.at || {}, b = (e.before || []).filter((q) => num(q.rpm)), first = b[0];
    if (num(a.coolant) && a.coolant < 60) return 'Cold engine, ' + a.coolant + ' °C.';
    if (num(a.rpm) && a.rpm < 1000) return 'At idle.';
    const g = num(a.gear) && a.gear > 0 ? ' in gear ' + a.gear : '';
    const climb = first && num(a.rpm) && a.rpm - first.rpm >= 800 ? ', from ' + rpmWords(first.rpm) + ' to ' + rpmWords(a.rpm) + ' rpm' : num(a.rpm) ? ', ' + rpmWords(a.rpm) + ' rpm' : '';
    if (num(a.load) && a.load >= 80) return 'Full throttle' + g + climb + '.';
    return (num(a.load) ? a.load + ' % load' : 'Driving') + g + climb + '.';
}
/** The words for one event, from its moment, the seconds before it and the events before it (list, newest first). */
function describe(e, list) {
    const a = e.at || {}, ctx = context(e);
    const knockBefore = Math.max.apply(null, (e.before || []).map((q) => (num(q.knock) ? q.knock : 0)).concat([0]));
    if (e.kind === 'misfire') {
        const again = (list || []).some((x) => x !== e && x.kind === 'misfire' && x.cyl === e.cyl && x.t < e.t);
        return ctx + (knockBefore >= 1 ? ' Knock control pulled the timing back ' + knockBefore.toFixed(1) + ' ° just before.' : '') +
            (num(a.coolant) && a.coolant < 60 ? ' A misfire on a cold engine is often normal.' : again ? ' Cylinder ' + e.cyl + ' again.' : '');
    }
    if (e.kind === 'knock') return 'Knock control took ' + (e.peak || a.knock || 0).toFixed(1) + ' ° of timing back. ' + ctx + ' Often fuel of a lower octane, or heat.';
    if (e.kind === 'lean') return 'Lambda went to ' + (num(a.lambda) ? a.lambda.toFixed(2) : '?') + ', leaner than asked. ' + ctx + ' Once is nothing; if it repeats, the fuel supply or an air leak is worth a look.';
    if (e.kind === 'rich') return 'Lambda went to ' + (num(a.lambda) ? a.lambda.toFixed(2) : '?') + ', richer than asked. ' + ctx + ' If it repeats, an injector or a sensor is worth a look.';
    if (e.kind === 'rail') return 'The fuel rail fell well below what the engine asked for. ' + ctx + ' If it repeats, the fuel pump is worth a look.';
    if (e.kind === 'hot') return 'The coolant reached ' + a.coolant + ' °C. ' + ctx + ' Watch the temperature; stop if it keeps rising.';
    return ctx;
}

module.exports = { EventLog, describe, context, KEEP, BEFORE_MS, KNOCK_WARM, KNOCK_BAD };
