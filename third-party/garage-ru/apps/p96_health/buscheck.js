// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * buscheck.js - Drive check from what the car sends by itself (T124, I110): values that must agree with each other,
 * taken only from the car's own broadcasts. Nothing is asked of any unit for it. Pure logic: the app feeds it every
 * value as it arrives, it keeps no timers and reads nothing itself.
 *
 *   const bc = new BusCheck(learned);
 *   bc.feed(key, value, t)   key: 'rpm', 'speed' (km/h), 'gear' (1, 2, ...; else none), 'gLong' (g),
 *                            'oil', 'coolant', 'outside' (°C)
 *   bc.lines(t, fmt)         -> [{ unit: 'bus', state: 'watch', words }]  only what came back REPEAT times
 *       fmt = { temp(c): '85 °C' }
 *   bc.found()               -> [{ key, words }] the same, for the drive's list
 *   bc.learned()             -> what this car's normal is (each gear's revs per km/h, the g sign), kept for the next drive
 *   bc.clear()               a new drive: forgets the drive, keeps what was learned
 *
 * The checks, all estimates (not BMW figures). Each says two values disagree, never which sensor is wrong:
 *   - Gears: in a gear the gearbox reports, the revs per km/h are learned after 20 s steady (ratio within 2 %, speed
 *     change under 1.5 km/h a second, under 0.05 g, above 30 km/h). Then a ratio steady for 3 s but more than 6 % off that
 *     gear's learned one is a slipping clutch or converter, or a wrong revs or speed signal. Below 1200 rpm nothing
 *     (coasting at idle, and a hybrid's engine off). A car that sends no gear is not judged.
 *   - Forward g against the speed change over the same 2 s, above 20 km/h: 0.15 g apart three windows in a row (a steep
 *     hill does this too). The sign the car uses is learned first; until then nothing is said.
 *   - Oil and coolant: either jumping more than 15 °C between two readings under 2.5 s apart; after 20 min of running
 *     with the coolant at 80 °C, the oil still more than 30 °C under it (from 30 °C: under that plausible.js says it).
 *   - Outside temperature jumping more than 5 °C within 2 s.
 *   - Late: the forward g quiet for 5 times its usual gap and at least 2 s while the speed changed by 2 km/h or more
 *     (then it must have changed). Revs and speed are re-read every second or two by the app, so a late one cannot be
 *     told from a quiet one: they are not judged.
 *   One odd moment is never shown: it needs REPEAT moments at least GAP_MS apart.
 * Node 8: no optional chaining, no object spread.
 */

const REPEAT = 3;               // moments before something is shown
const GAP_MS = 8000;            // two moments closer than this count once
const FRESH_MS = 2500;          // a value older than this is not paired with a newer one
const LEARN_MS = 20000;         // steady this long in a gear: its ratio is learned
const ODD_MS = 3000;            // steady this long off the learned ratio: a moment
const STEADY_SPREAD = 1.02;     // ratio max / min within a steady stretch
const STEADY_ACCEL = 1.5;       // km/h a second, at most, while steady
const STEADY_G = 0.05;          // g, at most, while steady
const GEAR_OFF = 0.06;          // off the learned ratio by more than this share
const GEAR_MIN_N = 2;           // learned stretches before a gear is judged
const GEAR_KMH = 30;            // judged above this speed
const LEARN_KMH = 30;           // learned above this speed (as judged: a converter still open at low speed is not learned)
const MIN_RPM = 1200;           // below: coasting at idle, an engine off; nothing judged or learned
const G_WINDOW = 2000;          // ms of one g window
const G_KMH = 20;               // g judged above this speed
const G_OFF = 0.15;             // g apart
const G_STREAK = 3;             // windows in a row
const G_SIGN_N = 5;             // decisive windows before the car's sign is known
const G_SIGN_MIN = 0.08;        // a window is decisive when both are this far from 0
const TEMP_JUMP = 15;           // °C between two readings ...
const TEMP_JUMP_MS = 2500;      // ... this close
const OUT_JUMP = 5;             // °C outside ...
const OUT_JUMP_MS = 2000;       // ... this close
const OIL_RUN_MS = 20 * 60000;  // running this long ...
const OIL_COOLANT = 80;         // ... with the coolant at least this warm ...
const OIL_UNDER = 30;           // ... the oil more than this under it
const LATE_X = 5;               // quiet for this many usual gaps ...
const LATE_MS = 2000;           // ... and at least this long
const LATE_KMH = 2;             // while the speed changed this much
const LATE_GAPS = 20;           // gaps seen before the usual one is known
const G0 = 9.80665;

const isNum = (x) => typeof x === 'number' && isFinite(x);
const secs = (ms) => (Math.round(ms / 100) / 10).toFixed(1) + ' s';
const times = (n) => (n === 1 ? 'once' : n === 2 ? 'twice' : n + ' times') + ' this drive';
const median = (a) => { const s = a.slice().sort((x, y) => x - y); return s.length ? s[Math.floor(s.length / 2)] : null; };

/** Is a run of points [{ t, r, s, g }] steady: one ratio, little speed change, little g. */
function steady(pts) {
    if (pts.length < 3) return false;
    let lo = Infinity, hi = -Infinity;
    for (let i = 0; i < pts.length; i++) {
        const p = pts[i];
        lo = Math.min(lo, p.r); hi = Math.max(hi, p.r);
        if (isNum(p.g) && Math.abs(p.g) > STEADY_G) return false;
        if (i > 0) {
            const dt = (p.t - pts[i - 1].t) / 1000;
            if (dt >= 0.2 && Math.abs(p.s - pts[i - 1].s) / dt > STEADY_ACCEL) return false;
        }
    }
    return hi / lo <= STEADY_SPREAD;
}
const mean = (pts) => pts.reduce((a, p) => a + p.r, 0) / pts.length;

class BusCheck {
    constructor(learned) {
        const l = learned || {};
        this.gears = {};                                  // gear -> [ratio (rpm per km/h), stretches]
        Object.keys(l.gears || {}).forEach((g) => { const v = l.gears[g]; if (Array.isArray(v) && isNum(v[0]) && isNum(v[1])) this.gears[g] = [v[0], v[1]]; });
        this.sign = l.sign && isNum(l.sign.same) && isNum(l.sign.opp) ? { same: l.sign.same, opp: l.sign.opp } : { same: 0, opp: 0 };
        this.clear();
    }
    clear() {
        this.v = {};                                      // key -> { v, t }, the last value
        this.pts = [];                                    // ratio points of the current gear, the last LEARN_MS
        this.ptsGear = null;
        this.speeds = [];                                 // [{ t, s }] the last 30 s
        this.win = null;                                  // the g window: { t0, s0, gs: [] }
        this.streak = 0;
        this.gGaps = [];
        this.runSince = null;
        this.odd = {};                                    // key -> { n, last, ev }
    }
    _fresh(k, t) { const x = this.v[k]; return x && t - x.t <= FRESH_MS ? x.v : null; }
    _moment(key, t, ev) {
        const s = this.odd[key] || (this.odd[key] = { n: 0, last: null });
        if (s.last == null || t - s.last >= GAP_MS) { s.n++; s.last = t; }
        s.ev = ev;
    }
    feed(key, value, t) {
        if (!isNum(t)) return;
        if (key === 'gear') { this.v.gear = { v: isNum(value) && value > 0 ? value : null, t: t }; return; }
        if (!isNum(value)) return;
        const prev = this.v[key];
        this.v[key] = { v: value, t: t };
        if (key === 'rpm') {
            if (value > 400) { if (this.runSince == null) this.runSince = t; } else this.runSince = null;
            this._ratio(t);
        } else if (key === 'speed') {
            this.speeds.push({ t: t, s: value });
            while (this.speeds.length && t - this.speeds[0].t > 30000) this.speeds.shift();
            this._ratio(t);
            this._gWindow(t, value);
        } else if (key === 'gLong') {
            if (this.win) this.win.gs.push(value);
            if (prev) this._late(prev.t, t);
        } else if (key === 'oil' || key === 'coolant') {
            if (prev && t - prev.t <= TEMP_JUMP_MS && Math.abs(value - prev.v) > TEMP_JUMP) this._moment('jump|' + key, t, { from: prev.v, to: value });
            const oil = this._fresh('oil', t), cool = this._fresh('coolant', t);
            if (this.runSince != null && t - this.runSince >= OIL_RUN_MS && isNum(oil) && isNum(cool) && cool >= OIL_COOLANT && oil >= 30 && oil < cool - OIL_UNDER) {
                this._moment('oilLow', t, { oil: oil, coolant: cool, min: Math.round((t - this.runSince) / 60000) });
            }
        } else if (key === 'outside') {
            if (prev && t - prev.t <= OUT_JUMP_MS && Math.abs(value - prev.v) > OUT_JUMP) this._moment('jump|outside', t, { from: prev.v, to: value });
        }
    }
    /** Revs against speed in the gear the gearbox reports: learn it, or say it is off. */
    _ratio(t) {
        // the gear comes only when it changes: the last one holds
        const rpm = this._fresh('rpm', t), s = this._fresh('speed', t), gear = this.v.gear ? this.v.gear.v : null;
        if (!isNum(rpm) || !isNum(s) || rpm < MIN_RPM || s < LEARN_KMH || !isNum(gear)) { this.pts = []; return; }
        if (this.ptsGear !== gear) { this.pts = []; this.ptsGear = gear; }
        this.pts.push({ t: t, r: rpm / s, s: s, g: this._fresh('gLong', t) });
        while (this.pts.length && t - this.pts[0].t > LEARN_MS) this.pts.shift();
        const span = this.pts.length ? t - this.pts[0].t : 0;
        if (span >= LEARN_MS - 1000 && steady(this.pts)) {
            const r = mean(this.pts), k = String(gear), was = this.gears[k];
            if (!was) this.gears[k] = [r, 1];
            else { const n = Math.min(was[1], 19); this.gears[k] = [(was[0] * n + r) / (n + 1), was[1] + 1]; }
            this.pts = [];
            return;
        }
        const g = this.gears[String(gear)];
        if (!g || g[1] < GEAR_MIN_N || s < GEAR_KMH) return;
        const recent = this.pts.filter((p) => t - p.t <= ODD_MS);
        if (!recent.length || t - recent[0].t < ODD_MS - 500 || !steadyRatio(recent)) return;
        const r = mean(recent), off = r / g[0] - 1;
        if (Math.abs(off) > GEAR_OFF) this._moment('gear', t, { gear: gear, off: off });
    }
    /** Forward g against the speed change, in windows of G_WINDOW. */
    _gWindow(t, s) {
        const w = this.win;
        if (!w || t - w.t0 > G_WINDOW * 1.5) { this.win = { t0: t, s0: s, gs: [] }; return; }
        if (t - w.t0 < G_WINDOW) return;
        this.win = { t0: t, s0: s, gs: [] };
        if (w.s0 < G_KMH || s < G_KMH || w.gs.length < 2) { this.streak = 0; return; }
        const fromSpeed = (s - w.s0) / 3.6 / ((t - w.t0) / 1000) / G0;
        const raw = w.gs.reduce((a, x) => a + x, 0) / w.gs.length;
        if (Math.abs(fromSpeed) >= G_SIGN_MIN && Math.abs(raw) >= G_SIGN_MIN) {
            if ((fromSpeed > 0) === (raw > 0)) this.sign.same++; else this.sign.opp++;
            if (this.sign.same + this.sign.opp > 200) { this.sign.same = Math.round(this.sign.same / 2); this.sign.opp = Math.round(this.sign.opp / 2); }
        }
        const sg = this._sign();
        if (!sg) return;
        const g = raw * sg;
        if (Math.abs(g - fromSpeed) > G_OFF) {
            this.streak++;
            if (this.streak >= G_STREAK) this._moment('gLong', t, { g: g, speed: fromSpeed, ms: this.streak * G_WINDOW });
        } else this.streak = 0;
    }
    /** +1 or -1 once the car's sign is clear (80 % of the decisive windows), else 0. */
    _sign() {
        const a = this.sign, n = a.same + a.opp;
        if (n < G_SIGN_N) return 0;
        return a.same >= 0.8 * n ? 1 : a.opp >= 0.8 * n ? -1 : 0;
    }
    /** The forward g went quiet from t0 to t1: late when far over its usual gap while the speed changed. */
    _late(t0, t1) {
        const gap = t1 - t0, usual = this.gGaps.length >= LATE_GAPS ? median(this.gGaps) : null;
        this.gGaps.push(gap);
        if (this.gGaps.length > 50) this.gGaps.shift();
        if (!isNum(usual) || gap < LATE_MS || gap < LATE_X * usual) return;
        const rpm = this.v.rpm;
        if (!rpm || !(rpm.v > 400) || rpm.t < t0) return;     // the engine ran, and the revs kept coming meanwhile
        const during = this.speeds.filter((p) => p.t >= t0 && p.t <= t1);
        if (during.length < 2) return;
        let lo = Infinity, hi = -Infinity;
        during.forEach((p) => { lo = Math.min(lo, p.s); hi = Math.max(hi, p.s); });
        if (hi - lo >= LATE_KMH) this._moment('late|gLong', t1, { gap: gap, usual: usual });
    }
    /** What came back REPEAT times: [{ key, words }]. */
    found(fmt) {
        const f = fmt || {}, tp = f.temp || ((c) => Math.round(c) + ' °C'), out = [];
        Object.keys(this.odd).forEach((k) => {
            const s = this.odd[k], e = s.ev;
            if (s.n < REPEAT) return;
            let w = null;
            if (k === 'gear') {
                w = 'In gear ' + e.gear + ' the revs ran ' + Math.round(Math.abs(e.off) * 100) + ' % ' + (e.off > 0 ? 'above' : 'below') +
                    ' what that gear gives at this speed, ' + times(s.n) + ': a slipping clutch or torque converter, or the revs or the speed the car sends are off.';
            } else if (k === 'gLong') {
                w = 'The forward g the car sends (' + e.g.toFixed(2) + ' g) and its change of speed (' + e.speed.toFixed(2) + ' g) disagreed for ' + secs(e.ms) +
                    ', ' + times(s.n) + ': a steep hill does this too; else one of the two is off.';
            } else if (k === 'jump|oil' || k === 'jump|coolant') {
                w = 'The ' + (k === 'jump|oil' ? 'oil' : 'coolant') + ' temperature jumped from ' + tp(e.from) + ' to ' + tp(e.to) + ' within two readings, ' +
                    times(s.n) + ': it cannot change that fast, so the reading is off.';
            } else if (k === 'oilLow') {
                w = 'After ' + e.min + ' min running the oil was at ' + tp(e.oil) + ' with the coolant at ' + tp(e.coolant) + ', ' + times(s.n) +
                    ': oil warms with the coolant, so one of the two readings is off.';
            } else if (k === 'jump|outside') {
                w = 'The outside temperature jumped from ' + tp(e.from) + ' to ' + tp(e.to) + ' within 2 s, ' + times(s.n) + ': air does not change that fast, so the reading is off.';
            } else if (k === 'late|gLong') {
                w = 'The forward g the car sends went quiet for ' + secs(e.gap) + ' while the speed changed, where it comes every ' + secs(e.usual) + ', ' + times(s.n) + ': it comes late.';
            }
            if (w) out.push({ key: k, words: w });
        });
        return out;
    }
    /** One sentence per finding, for the Drive check's Found card. */
    lines(t, fmt) { return this.found(fmt).map((f) => ({ unit: 'bus', state: 'watch', words: f.words })); }
    learned() {
        const g = {};
        Object.keys(this.gears).forEach((k) => { g[k] = [Math.round(this.gears[k][0] * 10000) / 10000, this.gears[k][1]]; });
        return { gears: g, sign: { same: this.sign.same, opp: this.sign.opp } };
    }
}
/** The ratio alone steady (a slip can come while the speed changes). */
function steadyRatio(pts) {
    if (pts.length < 2) return false;
    let lo = Infinity, hi = -Infinity;
    pts.forEach((p) => { lo = Math.min(lo, p.r); hi = Math.max(hi, p.r); });
    return hi / lo <= STEADY_SPREAD;
}

module.exports = { BusCheck, steady, REPEAT, GAP_MS, GEAR_OFF, G_OFF };
