// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
// The electric range estimate, the charge session rules and the multi-field reply decoding follow eDrive's
// main.js and live.js (idrive7-apps, Copyright (c) 2026 cauliflowermossgrape, MIT License; see NOTICE): its
// numbers and rules, written again here as plain functions that tests can reach.
'use strict';
/**
 * Electric: what the high-voltage side of the car does, as plain functions (no car wiring, no drawing), so the
 * same code runs on the head unit, in the screenshots and in tests/p96_electric.test.js.
 *
 *   kindOf(setting, facts, profile)   'phev' | 'bev' | 'mhev' | 'none' | 'unknown' (nothing answered yet)
 *   Detect                            which system answered (the battery unit, the 48 V battery), remembered
 *   reserveOf(...)                    the charge where a plug-in hybrid's engine starts
 *   estimate(model, o)                the electric range: learned (range.js) or by the outside temperature
 *   Charges                           charge sessions from the charge readings, and the charge log
 *   logTotals(log, now, price)        this month, all time, the last 14 days
 *   sohOf / kwh helpers               health and energy
 *   DriveEnergy                       this drive: used, regen, to the climate, peaks
 *   cellsOf(volts)                    lowest, highest, spread
 *   readsAllowed(...)                 the car left or parked: nothing is read, so it can sleep
 *   decodeFields / decodeArray        one UDS reply, several values (app.json config)
 *   Demo                              a plug-in hybrid (the 330e), an electric car and a 48 V mild hybrid
 *
 * Node 8: no optional chaining, no object spread, no class fields.
 */
const R = require('./range');
const WU = (function () { try { return require('./garage_warmup'); } catch (e) { return require('../../lib/warmup'); } })();

const isNum = (v) => typeof v === 'number' && isFinite(v);
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

/* ---------- which system the car has ---------- */

const KINDS = ['phev', 'bev', 'mhev', 'none'];
const SETTING_KIND = { phev: 'phev', yes: 'phev', bev: 'bev', '48v': 'mhev', mhev: 'mhev', no: 'none', none: 'none' };
const BEV_MIN_KWH = 45;          // a battery unit reporting more usable energy than this is a fully electric car's
/**
 * The drive system. setting: Settings "Drive system" ('auto' or a kind). facts: what this car answered (Detect.facts):
 * { hybrid (the battery unit answered), bev (its usable energy says fully electric), noHybrid, mild48, no48 }.
 * profile: lib/engine.js, a hint only while nothing answered (an engine unit that says "electric" is an EV, a
 * hybrid fuel code a plug-in hybrid). Nothing known: 'unknown' (the pages wait, never a guess).
 */
function kindOf(setting, facts, profile) {
    const set = SETTING_KIND[String(setting)];
    if (set) return set;
    const f = facts || {};
    if (f.bev) return 'bev';
    if (f.hybrid) return 'phev';
    if (f.mild48) return 'mhev';
    if (f.noHybrid && f.no48) return 'none';
    if (profile && profile.fuel === 'electric') return 'bev';
    if (profile && profile.hybrid) return 'phev';
    return 'unknown';
}
const hasHv = (k) => k === 'phev' || k === 'bev';

/**
 * Finds the system from the reads' outcomes and remembers it (store: { get, set }). Any reply from the battery unit
 * (a value or a refusal) means a high-voltage battery, for good; no reply MISS_OTHER times while another unit answers
 * (MISS_ALONE times with none) means none. The same for the 48 V battery once the high-voltage one is known missing.
 * (eDrive's detectHybrid rules.)
 */
const MISS_OTHER = 3, MISS_ALONE = 6;
class Detect {
    constructor(store) {
        this.store = store || { get: () => null, set: () => {} };
        this.facts = Object.assign({}, this.store.get() || {});
        this.miss = { hv: 0, b48: 0 };
    }
    _set(k, v) { if (this.facts[k] === v) return false; this.facts[k] = v; try { this.store.set(this.facts); } catch (e) { /* kept for this start */ } return true; }
    /** The battery unit's reply to a charge read: 'value' | 'refused' | 'none' (no reply). other: another unit answered. */
    hv(outcome, other) {
        if (outcome === 'value' || outcome === 'refused') { this.miss.hv = 0; this._set('noHybrid', false); return this._set('hybrid', true); }
        if (outcome === 'none' && !this.facts.hybrid && ++this.miss.hv >= (other ? MISS_OTHER : MISS_ALONE)) return this._set('noHybrid', true);
        return false;
    }
    /** The usable energy the battery unit reports (kWh): over BEV_MIN_KWH a fully electric car. */
    energy(cap) { if (isNum(cap) && cap > BEV_MIN_KWH) return this._set('bev', true); return false; }
    /** The 48 V battery's reply (asked only once no high-voltage battery answers). */
    b48(outcome, other) {
        if (outcome === 'value' || outcome === 'refused') { this.miss.b48 = 0; this._set('no48', false); return this._set('mild48', true); }
        if (outcome === 'none' && !this.facts.mild48 && ++this.miss.b48 >= (other ? MISS_OTHER : MISS_ALONE)) return this._set('no48', true);
        return false;
    }
}

/* ---------- where the engine starts, and the range ---------- */

const RESERVE = 8;      // engine-start charge (%) of a plug-in hybrid until two engine starts were seen
const HOLD_TOP = 11;    // below about this the car holds the charge itself (drives as a hybrid): nothing learned there
/**
 * The charge where the range ends: a fully electric car's "range counts down to" (0 by default); a plug-in hybrid's
 * setting, else the median of the engine starts seen while driving, never under HOLD_TOP.
 */
function reserveOf(kind, setting, bevSetting, starts) {
    if (kind === 'bev') { const b = Number(bevSetting); return isFinite(b) && b > 0 ? Math.min(50, b) : 0; }
    if (setting != null && setting !== 'auto' && isFinite(Number(setting))) return Number(setting);
    const e = (starts || []).filter((x) => x > HOLD_TOP).sort((a, b) => a - b);
    return Math.max(HOLD_TOP, e.length >= 2 ? e[Math.floor(e.length / 2)] : RESERVE);
}
/** An engine start while driving (from below 300 to over 600 rpm, moving, the charge at 20 % or less): a new point. */
function engineStart(starts, soc) {
    if (!isNum(soc) || soc > 20 || soc <= HOLD_TOP) return starts || [];
    return (starts || []).concat([Math.round(soc * 10) / 10]).slice(-5);
}

/**
 * A plug-in hybrid's full-battery range by outside temperature, for a car doing 50 km at 20 °C: [°C, low, high].
 * Linear in between; warmer than 20 °C counts as 20 °C, colder than -10 °C continues the slope (eDrive's curve).
 */
const RANGE_CURVE = [[-10, 20, 30], [0, 30, 38], [10, 40, 45], [20, 50, 50]];
/** A fully electric car's typical use, climate included, kWh per 100 km by outside temperature (eDrive's, an iX3). */
const BEV_USE = [[-10, 27], [0, 23], [10, 19.5], [20, 17.5], [30, 18.5]];
const BEV_LO = 0.88, BEV_HI = 1.08;
/** The full-battery range from the temperature alone: { lo, hi, mid } km. range20: the setting (a PHEV); usable: kWh (an EV). */
function curveRange(kind, tC, range20, usable) {
    const t = isNum(tC) ? tC : 10;
    if (kind === 'bev') {
        const mid = (isNum(usable) ? usable : 74) / (R.curve(BEV_USE, t) / 100);
        return { lo: mid * BEV_LO, hi: mid * BEV_HI, mid: mid };
    }
    const k = (isNum(range20) && range20 > 0 ? range20 : 50) / 50, c = RANGE_CURVE;
    let lo, hi;
    if (t >= c[c.length - 1][0]) { lo = c[c.length - 1][1]; hi = c[c.length - 1][2]; }
    else if (t <= c[0][0]) {
        const d = c[0][0] - t, sl = (c[1][1] - c[0][1]) / (c[1][0] - c[0][0]), sh = (c[1][2] - c[0][2]) / (c[1][0] - c[0][0]);
        lo = Math.max(15, c[0][1] - sl * d); hi = Math.max(18, c[0][2] - sh * d);
    } else {
        let i = 0;
        while (t > c[i + 1][0]) i++;
        const f = (t - c[i][0]) / (c[i + 1][0] - c[i][0]);
        lo = c[i][1] + (c[i + 1][1] - c[i][1]) * f; hi = c[i][2] + (c[i + 1][2] - c[i][2]) * f;
    }
    return { lo: lo * k, hi: hi * k, mid: (lo + hi) / 2 * k };
}

/**
 * The electric range now. model: a RangeModel (range.js) on this car's learned state. o: { kind, soc (%), tC,
 * climate ('ac' | true | false | null), pace (km/h, null: the typical), comfortKw, reserve (%), kwhPerPct, range20,
 * usable (EV kWh) }. Returns { mid, lo, hi, kpp (km per %), learned, res, full (km from 100 %), auxKw, auxLearned,
 * climateKm, comfortKm, pace, perKm } (lo, mid, hi null without a charge).
 */
function estimate(model, o) {
    const bev = o.kind === 'bev', res = isNum(o.reserve) ? o.reserve : 0, span = Math.max(1, 100 - res);
    const use = isNum(o.soc) ? Math.max(0, o.soc - res) : null, k = o.kwhPerPct > 0 ? o.kwhPerPct : 0.12;
    model.scale = bev ? clamp(0.12 / Math.max(0.01, k), 0.05, 1) : 1;
    const m = model.range(use, o.tC, k, o.climate, o.pace, o.comfortKw);
    const aux = m ? m.aux : model.auxRate(o.tC, k, o.climate);
    const base = { res: res, auxKw: aux.rate * k, auxLearned: aux.learned, climate: o.climate, comfortKw: o.comfortKw || 0 };
    if (m) {
        return Object.assign(base, { mid: m.mid, lo: use === null ? null : m.mid * 0.9, hi: use === null ? null : m.mid * 1.1, kpp: m.kpp,
            learned: true, full: m.kpp * span, climateKm: m.climateKm, comfortKm: m.comfortKm, pace: m.pace, perKm: m.perKm });
    }
    // not learned yet: the temperature curve, which already holds a typical climate; off gives back its share, the A/C costs on top
    const cspan = bev ? 100 : span, r = curveRange(o.kind, o.tC, o.range20, o.usable);
    let f = 1;
    const onPerKm = cspan / r.mid, sp = model.evSpeed();
    if (o.climate === false) {
        const clim = (model.auxRate(o.tC, k).rate - aux.rate) / sp;
        f = onPerKm / Math.max(onPerKm * 0.5, onPerKm - Math.max(0, clim));
    } else if (o.climate === 'ac') {
        const ac = (aux.rate - model.auxRate(o.tC, k, true).rate) / sp;
        f = onPerKm / (onPerKm + Math.max(0, ac));
    }
    const kpp = r.mid / cspan * f;
    return Object.assign(base, { mid: use === null ? null : use * kpp, lo: use === null ? null : use * r.lo / cspan * f,
        hi: use === null ? null : use * r.hi / cspan * f, kpp: kpp, learned: false, full: kpp * span, climateKm: null, comfortKm: null,
        pace: isNum(o.pace) ? o.pace : sp, perKm: null });
}

/* ---------- comfort, health, energy ---------- */

const SEAT_KW = [0, 0.04, 0.07, 0.1];   // seat heating per level (estimate)
const WHEEL_KW = 0.06;                  // steering wheel heating (estimate)
/** Seat and steering wheel heating now, kW (estimates from their levels). */
function comfortKw(seats, wheel) {
    let kw = 0;
    Object.keys(seats || {}).forEach((k) => { const l = seats[k]; if (isNum(l)) kw += SEAT_KW[clamp(Math.round(l), 0, 3)]; });
    return kw + (wheel ? WHEEL_KW : 0);
}
/** Health in %: a plug-in hybrid's from the battery unit; a fully electric car's usable kWh against new (plausible 50 to 115). */
function sohOf(kind, sohRead, usable, newUsable) {
    if (kind === 'bev') {
        if (!isNum(usable) || !(newUsable > 0)) return null;
        const h = usable / newUsable * 100;
        return h >= 50 && h <= 115 ? h : null;
    }
    return isNum(sohRead) ? sohRead : null;
}
/** kWh in 1 % today: an EV's usable kWh as its battery unit says, else the size when new x health. */
function kwhPerPct(kind, newKwh, soh, usable) {
    if (kind === 'bev' && isNum(usable)) return usable / 100;
    return (newKwh > 0 ? newKwh : 12) * (isNum(soh) ? soh : 100) / 100 / 100;
}
/** What a full charge holds now, kWh. */
function holdsKwh(kind, newKwh, soh, usable) { return kwhPerPct(kind, newKwh, soh, usable) * 100; }
/** Energy in the battery now: an EV's own stored kWh, else charge x what it holds. */
function storedKwh(kind, soc, newKwh, soh, usable, stored) {
    if (kind === 'bev' && isNum(stored)) return Math.max(0, stored);
    return isNum(soc) ? holdsKwh(kind, newKwh, soh, usable) * soc / 100 : null;
}
/** Pack power, kW: + the battery gives power (driving), - it takes it (regen, charging). sign: app.json powerSign. */
function powerKw(volts, amps, sign) {
    if (!isNum(volts) || !isNum(amps)) return null;
    return volts * amps / 1000 * (sign === 1 ? 1 : -1);
}
/** kW held within what the battery allows (limits: { chargeKw, dischargeKw }, both positive), with 10 % slack for the
 *  limits being read less often than the power: a misread current or a held reading past them showed 300 kW of regen
 *  (upstream eDrive 2.11.16, F90). Without known limits the value passes as it is. */
function clampKw(kw, limits) {
    if (!isNum(kw) || !limits) return kw;
    const up = isNum(limits.dischargeKw) && limits.dischargeKw > 0 ? limits.dischargeKw * 1.1 : Infinity;
    const down = isNum(limits.chargeKw) && limits.chargeKw > 0 ? -limits.chargeKw * 1.1 : -Infinity;
    return kw > up ? up : kw < down ? down : kw;
}
/** What the battery does at kW: 'drive' | 'regen' | 'charge' (standing) | 'idle'. */
const IDLE_KW = 0.3;
function flowOf(kw, moving) {
    if (!isNum(kw)) return null;
    if (kw > IDLE_KW) return 'drive';
    if (kw < -IDLE_KW) return moving ? 'regen' : 'charge';
    return 'idle';
}

/* ---------- charges ---------- */

const CHARGE_MIN = 3;          // a rise of at least this many % standing still is a charge
const ASLEEP_MS = 10 * 60000;  // a gap this long between readings: the car was off meanwhile
const JUMP_PCT = 10;           // this much higher than the reading before: charged meanwhile, whatever the speed
const REST_RISE = 0.5;         // % above the lowest charge since standing: charging slowly
const LOG_MAX = 200;
const LOSS = 1.1;
const CURVE_MS = 60000, CURVE_KEEP = 60;   // a charge's power curve: a point a minute, 60 kept in the log              // energy from the grid per kWh stored (charger and battery losses, estimate)

/**
 * Charge sessions from the charge readings (eDrive's rules). st (persisted): { lastSoc, lastSocT, session, last,
 * log: [{ from, to, fromT, toT, kwh }] }. A session runs from the first level to the last while the car stands; it
 * closes when the car drives off or the charge really drops. A charge while the head unit slept shows as a jump at
 * the next start. reading(soc, now, { moving, engine, kwhPerPct }) -> true when the log or the session changed.
 */
class Charges {
    constructor(st) {
        this.st = st || {};
        if (!Array.isArray(this.st.log)) this.st.log = [];
        this.rest = null;
    }
    _close(kpp) {
        const s = this.st.session;
        this.st.session = null;
        if (s && s.to - s.from >= CHARGE_MIN) {
            this.st.last = { from: s.from, to: s.to, fromT: s.fromT, toT: s.toT, kwh: (s.to - s.from) * kpp };
            if (s.curve && s.curve.length > 1) {
                const kws = s.curve.map((q) => q[1]).filter(isNum), step = Math.max(1, Math.ceil(s.curve.length / CURVE_KEEP));
                this.st.last.curve = s.curve.filter((q, i) => i % step === 0 || i === s.curve.length - 1);
                this.st.last.peakKw = Math.max.apply(null, kws);
                this.st.last.avgKw = kws.reduce((a, b) => a + b, 0) / kws.length;
                const ts = s.curve.map((q) => q[2]).filter(isNum);
                if (ts.length) { this.st.last.tMin = Math.min.apply(null, ts); this.st.last.tMax = Math.max.apply(null, ts); }
            }
            this.st.log = this.st.log.concat([this.st.last]).slice(-LOG_MAX);
            return true;
        }
        return false;
    }
    reading(soc, now, o) {
        o = o || {};
        if (!isNum(soc)) return false;
        const st = this.st, prev = st.lastSoc, moving = !!o.moving, kpp = o.kwhPerPct > 0 ? o.kwhPerPct : 0.12;
        const before = st.session ? JSON.stringify(st.session) : '', nLog = st.log.length;
        if (isNum(prev)) {
            const gap = now - (st.lastSocT || now);
            if (soc > prev + 0.3 && (gap > ASLEEP_MS || soc >= prev + JUMP_PCT) && soc >= (st.session ? st.session.from : prev) + CHARGE_MIN) {
                if (!st.session) st.session = { from: prev, fromT: st.lastSocT };
                st.session.to = soc; st.session.toT = now;
                if (moving) this._close(kpp);
            } else if (soc > prev + 0.3 && !moving) {
                if (!st.session) st.session = { from: prev, fromT: st.lastSocT || now };
                st.session.to = soc; st.session.toT = now;
            } else if (!moving && st.session && soc > st.session.to) {
                st.session.to = soc; st.session.toT = now;
            } else if (!moving && !st.session && !o.engine && this.rest && soc > this.rest.soc + REST_RISE) {
                st.session = { from: this.rest.soc, fromT: this.rest.t, to: soc, toT: now };
            } else if (st.session && (soc < st.session.to - 2 || moving)) {
                this._close(kpp);
            }
        }
        if (moving || o.engine) this.rest = null;
        else if (!this.rest || soc < this.rest.soc) this.rest = { soc: soc, t: now };
        if (st.session && !moving) this.power(now, o.kw, o.battT);
        st.lastSoc = soc; st.lastSocT = now;
        return st.log.length !== nLog || (st.session ? JSON.stringify(st.session) : '') !== before;
    }
    /**
     * The charging power during an open session: [t, kW in, battery °C] at most every CURVE_MS (kW: the pack's power, taken
     * in as positive). Called with each charge reading and with the power reads.
     */
    power(t, kw, battT) {
        const s = this.st.session;
        if (!s || !isNum(kw) || kw > -0.3) return false;
        const c = s.curve || (s.curve = []);
        if (c.length && t - c[c.length - 1][0] < CURVE_MS) return false;
        c.push([t, Math.round(-kw * 10) / 10, isNum(battT) ? Math.round(battT) : null]);
        if (c.length > 480) c.splice(0, c.length - 480);
        return true;
    }
    /** The charge to show: the open session when big enough (open: still rising lately), else the last one logged. */
    shown(now, kpp) {
        const s = this.st.session;
        if (s && s.to - s.from >= CHARGE_MIN) return Object.assign({}, s, { kwh: (s.to - s.from) * (kpp > 0 ? kpp : 0.12), open: now - s.toT < ASLEEP_MS });
        return this.st.last || null;
    }
    get log() { return this.st.log; }
}
/** What a charge cost from the grid: kWh stored x losses x price. */
function chargeCost(kwh, price) { return isNum(kwh) && isNum(price) ? kwh * LOSS * price : null; }
/**
 * The log's totals: { month: { n, kwh, cost, pct }, all: { ... }, days: [14 kWh, the oldest first], dayStart }.
 * now and the month in the car's time (carTime(ms) -> Date, lib/cartime.js; default the computer's).
 */
function logTotals(log, now, price, carTime) {
    const ct = carTime || ((ms) => new Date(ms));
    const d = ct(now), mKey = d.getFullYear() * 12 + d.getMonth();
    const zero = () => ({ n: 0, kwh: 0, cost: 0, pct: 0 });
    const out = { month: zero(), all: zero(), days: [] };
    const today = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime(), DAY = 86400000;
    for (let i = 0; i < 14; i++) out.days.push(0);
    (log || []).forEach((c) => {
        if (!c || !isNum(c.kwh)) return;
        const add = (o) => { o.n++; o.kwh += c.kwh; o.pct += c.to - c.from; o.cost += chargeCost(c.kwh, price) || 0; };
        add(out.all);
        const cd = ct(c.toT), ck = cd.getFullYear() * 12 + cd.getMonth();
        if (ck === mKey) add(out.month);
        const day = new Date(cd.getFullYear(), cd.getMonth(), cd.getDate()).getTime(), ago = Math.round((today - day) / DAY);
        if (ago >= 0 && ago < 14) out.days[13 - ago] += c.kwh;
    });
    return out;
}

/* ---------- this drive ---------- */

const NEW_DRIVE_MS = 3 * 60000;    // standing this long ends a drive; the next movement starts a new one
/** This drive's energy: feed(t, kw, moving, climateKw) at every power reading. */
class DriveEnergy {
    constructor() { this.reset(); }
    reset() { this.used = 0; this.regen = 0; this.climate = 0; this.peak = 0; this.peakRegen = 0; this.last = 0; this.moved = 0; this.started = 0; }
    get net() { return this.used - this.regen; }
    feed(t, kw, moving, climKw) {
        if (moving && this.moved && t - this.moved > NEW_DRIVE_MS) this.reset();
        if (moving) { this.moved = t; if (!this.started) this.started = t; }
        if (!isNum(kw)) { this.last = t; return; }
        const dt = this.last ? clamp(t - this.last, 0, 5000) / 3600000 : 0;
        this.last = t;
        if (!this.started) return;
        if (kw > 0) this.used += kw * dt; else if (moving) this.regen += -kw * dt;
        if (isNum(climKw) && climKw > 0) this.climate += Math.min(Math.max(0, kw), climKw) * dt;
        this.peak = Math.max(this.peak, kw);
        this.peakRegen = Math.max(this.peakRegen, moving ? -kw : 0);
    }
}

/* ---------- cells ---------- */

/** Lowest, highest (and which cells, from 1), average and the spread in mV, of the plausible voltages. */
function cellsOf(volts) {
    const v = (volts || []).filter((x) => isNum(x) && x > 2 && x < 4.6);
    if (!v.length) return null;
    let min = v[0], max = v[0], sum = 0;
    v.forEach((x) => { if (x < min) min = x; if (x > max) max = x; sum += x; });
    return { n: v.length, min: min, max: max, minAt: v.indexOf(min) + 1, maxAt: v.indexOf(max) + 1, avg: sum / v.length, spread: Math.round((max - min) * 1000) };
}
/** The spread's colour: a healthy pack keeps its cells within a few tens of mV at rest (estimate). */
function spreadLevel(mv) { return !isNum(mv) ? 'dim' : mv <= 30 ? 'ok' : mv <= 60 ? 'warm' : 'bad'; }

/* ---------- reading only while it is wanted ---------- */

const PARK_MOVE_MS = 3 * 60000, PARK_USER_MS = 10 * 60000;
/**
 * Whether the app may ask the car anything now. Never while the car is locked and left; parked (not driven for
 * 3 minutes and the app not used for 10) the reads stop so the car can sleep (eDrive's rule).
 */
function readsAllowed(o) {
    if (o.left) return false;
    const now = o.now || Date.now(), moved = o.lastMove ? now - o.lastMove : Infinity, used = o.lastUser ? now - o.lastUser : Infinity;
    return moved < PARK_MOVE_MS || used < PARK_USER_MS;
}
/** A value that failed 3 times in a row is asked again only every 5 minutes (a missing unit would hold the link). */
class Backoff {
    constructor() { this.f = {}; }
    due(k, now) { const x = this.f[k]; return !x || x.n < 3 || (isNum(now) ? now : Date.now()) - x.t > 300000; }
    note(k, ok, now) { if (ok) delete this.f[k]; else this.f[k] = { n: (this.f[k] ? this.f[k].n : 0) + 1, t: isNum(now) ? now : Date.now() }; }
}

/* ---------- decoding a reply ---------- */

/** The raw number of n big-endian bytes at i, two's complement when signed, or null when the reply is short. */
function rawAt(b, i, n, signed) {
    if (!b || b.length < i + n) return null;
    let raw = 0;
    for (let j = 0; j < n; j++) raw = raw * 256 + b[i + j];
    if (signed && raw >= Math.pow(2, 8 * n - 1)) raw -= Math.pow(2, 8 * n);
    return raw;
}
/** The reply's data after 62 <DID>, or null for a refusal or another DID. */
function dataOf(reply, did) {
    const d = parseInt(did, 16);
    if (!reply || reply[0] !== 0x62 || ((reply[1] << 8) | reply[2]) !== d) return null;
    return reply.slice(3);
}
/**
 * A candidate { did, fields: { name: { at, bytes, factor, offset, signed, min, max, long } } } on one reply: { name: value or
 * null }. long { from, at }: a reply of at least `from` data bytes carries the value at `at` instead (F344: 6335's four
 * byte answer has the health in its fourth byte).
 */
function decodeFields(reply, c) {
    const data = dataOf(reply, c.did);
    if (!data) return null;
    const out = {};
    let any = false;
    Object.keys(c.fields || {}).forEach((k) => {
        const f = c.fields[k], at = f.long && data.length >= f.long.from ? f.long.at : f.at || 0;
        const raw = rawAt(data, at, f.bytes || 1, f.signed);
        const v = raw === null ? null : raw * (f.factor == null ? 1 : f.factor) + (f.offset || 0);
        out[k] = v === null || (f.min != null && v < f.min) || (f.max != null && v > f.max) ? null : v;
        if (out[k] !== null) any = true;
    });
    return any ? out : null;
}
/** A candidate { did, array: { bytes, factor, min, max } }: every value up to the first one out of range (7FFF ends a list). */
function decodeArray(reply, c) {
    const data = dataOf(reply, c.did), a = c.array || {};
    if (!data) return null;
    const n = a.bytes || 2, out = [];
    for (let i = 0; i + n <= data.length; i += n) {
        const raw = rawAt(data, i, n, a.signed);
        if (raw === 0x7FFF || raw === 0xFFFF) break;
        const v = raw * (a.factor == null ? 1 : a.factor) + (a.offset || 0);
        if ((a.min != null && v < a.min) || (a.max != null && v > a.max)) break;
        out.push(v);
    }
    return out.length ? out : null;
}
/** Outcome of a reply for Detect: 'value' | 'refused' | 'none'. */
function outcomeOf(reply) { return !reply ? 'none' : reply[0] === 0x7F ? 'refused' : 'value'; }

/* ---------- the 48 V side ---------- */

/** The 48 V / 12 V converter's mode (PCU48), as eDrive names them. */
const DC_MODES = { 3: 'Standby', 5: 'Fault', 6: 'Precharge', 8: 'Standby', 9: '12 V charge', 10: '48 V charge', 12: 'Emergency', 13: 'Crash', 14: 'Diagnosis', 15: 'Diagnosis' };
const dcMode = (m) => (isNum(m) ? DC_MODES[m] || 'mode ' + m : null);


/* ---------- the driving mode (a plug-in hybrid's Hybrid, Electric, Sport) ---------- */

/**
 * FES.statusFESVehicleDynamicSwitchHMI.actualValueModeDrivingExperience, a name or its wire number, as Ambient config
 * and Engine Config of idrive7-apps list the plug-in hybrids' own modes (15 to 28). { name, electric (the engine
 * starts only when it has to), sport } or null. (The Battery Control target charge has no signal known yet.)
 */
const MODE_NAMES = { 1: 'Sport', 2: 'Sport+', 3: 'Sport Individual', 4: 'Comfort', 5: 'Comfort+', 6: 'Comfort Individual', 7: 'Eco Pro',
    8: 'Eco Pro+', 9: 'Eco Pro Individual', 10: 'Adaptive', 15: 'Sport', 16: 'Sport Individual', 17: 'Hybrid', 18: 'Hybrid Eco',
    19: 'Hybrid Comfort', 20: 'Electric', 21: 'Electric Individual', 22: 'Battery Control', 23: 'Sport+', 28: 'Sport Boost',
    PHEV_SPORT_STANDARD: 'Sport', PHEV_SPORT_INDIVIDUAL: 'Sport Individual', PHEV_SPORT_PLUS: 'Sport+', PHEV_HYBRID_STANDARD: 'Hybrid',
    PHEV_HYBRID_ECO: 'Hybrid Eco', PHEV_HYBRID_COMFORT: 'Hybrid Comfort', PHEV_ELECTRIC_STANDARD: 'Electric',
    PHEV_ELECTRIC_INDIVIDUAL: 'Electric Individual', PHEV_BATTERYCONTROL: 'Battery Control', BOOST: 'Sport Boost', SPORT_DYNAMIC: 'Sport', SPORT_EXPERT: 'Sport+',
    ECO_PRO_EFFICIENT: 'Eco Pro', COMFORT: 'Comfort', ADAPTIVE: 'Adaptive' };
function driveModeOf(raw) {
    if (raw === undefined || raw === null || raw === '') return null;
    const name = MODE_NAMES[raw];
    if (!name) return null;
    return { name: name, electric: /^Electric/.test(name), sport: /Sport/.test(name), hybrid: /^Hybrid/.test(name) };
}

/* ---------- drives: electric and engine km, engine starts, energy, cost ---------- */

const DRIVES_MAX = 120;
const COLD_C = 60, COLD_RPM = 4000;   // an engine under 60 °C oil or coolant is cold; over 4000 rpm then is pushing it (estimate)
/**
 * Every drive split into electric km and engine km (a plug-in hybrid's engine on: above 400 rpm), the engine's starts
 * while moving, the battery's net kWh and the regen. feed(t, { speed, rpm, kw }) many times a second; a drive ends
 * after NEW_DRIVE_MS standing. st (persisted): { list: [{ start, end, km, evKm, starts, kwh, regen, fuelL }], open }.
 * The drive under way is kept in st.open, so the minute saves hold it: switching off sends the app no exit (F204), and
 * at the next start an open drive is closed, or taken up again when the car moves on within NEW_DRIVE_MS.
 * The head unit's clock can start on a wrong date (its build date, before 2025): a drive started then takes the
 * first right time as its start.
 */
const CLOCK_OK = Date.UTC(2025, 0, 1);
class Drives {
    constructor(st) {
        this.st = st || {}; if (!Array.isArray(this.st.list)) this.st.list = [];
        this.cur = this.st.open && typeof this.st.open === 'object' && isNum(this.st.open.end) ? this.st.open : null;
        if (!this.cur) delete this.st.open;
        this.lastT = 0; this.wasOn = null;
    }
    feed(t, o) {
        const speed = o.speed, moving = isNum(speed) && speed > 3, engine = isNum(o.rpm) ? o.rpm > 400 : null;
        // the first reading after a start: the drive left open last time ends unless it goes on now
        if (!this.lastT && this.cur && (t < this.cur.end || t - this.cur.end > NEW_DRIVE_MS)) this.finish();
        const dt = this.lastT ? clamp(t - this.lastT, 0, 2000) : 0;
        this.lastT = t;
        if (this.cur && !moving && t - this.cur.end > NEW_DRIVE_MS) this.finish();
        if (moving && !this.cur) this.cur = this.st.open = { start: t, end: t, km: 0, evKm: 0, starts: 0, cold: 0, kwh: 0, regen: 0, fuel0: isNum(o.fuelL) ? o.fuelL : null };
        const c = this.cur;
        if (!c) { this.wasOn = engine; return; }
        if (c.start < CLOCK_OK && t >= CLOCK_OK) c.start = t;
        if (moving) c.end = t;
        if (isNum(speed) && dt) {
            const km = speed * dt / 3600000;
            c.km += km;
            if (engine === false || (engine === null && o.bev)) c.evKm += km;
        }
        if (isNum(o.kw) && dt) { const h = dt / 3600000; c.kwh += o.kw * h; if (o.kw < 0 && moving) c.regen += -o.kw * h; }
        // each engine run: its warmest oil; a run that ends before the oil was warm (lib/warmup.js WARM.oil, the warm-up
        // model every app shares) is counted, as water and fuel then stay in the oil (I69)
        if (engine === true) { if (!this.run) this.run = { top: null }; if (isNum(o.oil)) this.run.top = Math.max(this.run.top === null ? -99 : this.run.top, o.oil); }
        if (engine === false && this.run) this._runEnd(c);
        if (moving && this.wasOn === false && engine === true) {
            c.starts++;
            // a cold start: the engine's oil or coolant under COLD_C as it starts (the temperatures at each start kept)
            const cold = (isNum(o.oil) && o.oil < COLD_C) || (isNum(o.coolant) && o.coolant < COLD_C);
            if (cold) c.cold = (c.cold || 0) + 1;
            if (isNum(o.oil) || isNum(o.coolant)) c.temps = (c.temps || []).concat([[isNum(o.oil) ? Math.round(o.oil) : null, isNum(o.coolant) ? Math.round(o.coolant) : null]]).slice(-6);
        }
        // pushed hard while cold: the engine over COLD_RPM with its oil still under COLD_C
        if (engine && isNum(o.rpm) && o.rpm > COLD_RPM && isNum(o.oil) && o.oil < COLD_C) c.hardCold = true;
        if (isNum(o.fuelL)) { if (c.fuel0 === null || c.fuel0 === undefined) c.fuel0 = o.fuelL; c.fuel1 = o.fuelL; }
        this.wasOn = engine;
    }
    /** An engine run ended: counted when its oil never got warm (an oil reading needed). */
    _runEnd(c) {
        const r = this.run;
        this.run = null;
        if (c && r && r.top !== null && r.top < WU.WARM.oil) c.unwarm = (c.unwarm || 0) + 1;
    }
    finish() {
        const c = this.cur;
        if (c && this.run) this._runEnd(c);
        this.cur = null; delete this.st.open;
        if (c && c.km >= 0.2) { this.st.list = this.st.list.concat([c]).slice(-DRIVES_MAX); return true; }
        return false;
    }
    /** This drive, or the last one. */
    latest() { return this.cur || this.st.list[this.st.list.length - 1] || null; }
    /** Sums since a time: { n, km, evKm, share (%), starts, kwh, regen }. */
    since(t0) {
        const o = { n: 0, km: 0, evKm: 0, starts: 0, cold: 0, unwarm: 0, kwh: 0, regen: 0 };
        this.st.list.concat(this.cur ? [this.cur] : []).forEach((d) => {
            if (d.end < t0) return;
            o.n++; o.km += d.km; o.evKm += d.evKm; o.starts += d.starts; o.cold += d.cold || 0; o.unwarm += d.unwarm || 0; o.kwh += d.kwh; o.regen += d.regen;
        });
        o.share = o.km > 0.05 ? o.evKm / o.km * 100 : null;
        return o;
    }
}
/** The electric share of a drive in % (null below 50 m). */
const shareOf = (d) => (d && d.km > 0.05 ? clamp(d.evKm / d.km * 100, 0, 100) : null);
/**
 * A drive's cost: the battery's net kWh at the electricity price (with the charging losses) and, where the trip
 * computer's average consumption is known, its fuel over the drive's engine km at the fuel price (an estimate).
 */
function driveCost(d, price, fuelPrice, avgL100) {
    if (!d) return null;
    const el = Math.max(0, d.kwh) * LOSS * (isNum(price) ? price : 0);
    const used = fuelOf(d), fuelL = used !== null ? used : isNum(avgL100) && d.km > 0 && d.evKm < d.km ? avgL100 * d.km / 100 : null;
    return { electric: el, fuelL: fuelL, fuelMeasured: used !== null, fuel: fuelL !== null && isNum(fuelPrice) ? fuelL * fuelPrice : null,
        total: el + (fuelL !== null && isNum(fuelPrice) ? fuelL * fuelPrice : 0) };
}


/** Fuel a drive used from the tank sender (litres, its level at the start minus the end), or null (no level, or under 0.3 l). */
function fuelOf(d) { return d && isNum(d.fuel0) && isNum(d.fuel1) && d.fuel0 - d.fuel1 >= 0.3 ? d.fuel0 - d.fuel1 : null; }
/**
 * Efficiency of each drive and over time: drives(list) -> [{ d, kwh100, l100, cost100 }] (drives of 2 km or more), the
 * best and worst by cost per 100 km, and days(list, now, carTime) -> 30 values of kWh per 100 km, the oldest first.
 */
function efficiency(list, price, fuelPrice, avgL100) {
    const out = (list || []).filter((d) => d && d.km >= 2).map((d) => {
        const c = driveCost(d, price, fuelPrice, avgL100), f = c ? c.fuelL : null;
        return { d: d, kwh100: Math.max(0, d.kwh) / d.km * 100, l100: f !== null ? f / d.km * 100 : null, cost100: c ? c.total / d.km * 100 : null };
    });
    let best = null, worst = null;
    out.forEach((e) => { if (!isNum(e.cost100)) return; if (!best || e.cost100 < best.cost100) best = e; if (!worst || e.cost100 > worst.cost100) worst = e; });
    return { list: out, best: best, worst: worst };
}
function effDays(list, now, carTime) {
    const ct = carTime || ((ms) => new Date(ms)), d = ct(now), today = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime(), DAY = 86400000;
    const km = [], kwh = [];
    for (let i = 0; i < 30; i++) { km.push(0); kwh.push(0); }
    (list || []).forEach((x) => {
        const c = ct(x.end), day = new Date(c.getFullYear(), c.getMonth(), c.getDate()).getTime(), ago = Math.round((today - day) / DAY);
        if (ago >= 0 && ago < 30) { km[29 - ago] += x.km; kwh[29 - ago] += Math.max(0, x.kwh); }
    });
    return km.map((k, i) => (k >= 2 ? kwh[i] / k * 100 : null));
}

/* ---------- fuel that sits in a plug-in hybrid's tank ---------- */

const REFUEL_L = 4;            // the level rising this much is a refuel
const FUEL_OLD_DAYS = 90;      // after this long without a refuel, a calm note: use the engine and the fuel now and then
/**
 * The tank: refuels (the level rising by REFUEL_L or more) and the fuel used per month. st (persisted): { lastL,
 * refuelT, months: { 'YYYY-M': litres } }. reading(litres, t, carTime) -> true when something changed.
 */
class Tank {
    constructor(st) { this.st = st || {}; if (!this.st.months) this.st.months = {}; }
    reading(l, t, carTime) {
        if (!isNum(l) || l < 0) return false;
        const s = this.st, prev = s.lastL;
        if (isNum(prev) && l >= prev + REFUEL_L) { s.refuelT = t; s.lastL = l; return true; }
        if (isNum(prev) && l < prev - 0.2) {
            const d = (carTime || ((ms) => new Date(ms)))(t), k = d.getFullYear() + '-' + (d.getMonth() + 1);
            s.months[k] = (s.months[k] || 0) + (prev - l);
            const keys = Object.keys(s.months).sort((a, b) => { const p = (x) => x.split('-').map(Number); return p(a)[0] * 12 + p(a)[1] - (p(b)[0] * 12 + p(b)[1]); });
            while (keys.length > 13) delete s.months[keys.shift()];
            s.lastL = l; return true;
        }
        if (!isNum(prev)) { s.lastL = l; return true; }
        return false;
    }
    /** Days since the last refuel, or null when none was seen. */
    days(now) { return isNum(this.st.refuelT) ? Math.floor((now - this.st.refuelT) / 86400000) : null; }
    /** The note after FUEL_OLD_DAYS, or null. */
    note(now) {
        const d = this.days(now);
        return d !== null && d >= FUEL_OLD_DAYS ? 'Filled ' + d + ' days ago. Fuel ages: let the engine run warm on a longer drive now and then, and use up the tank before you refill.' : null;
    }
}

/* ---------- charging now ---------- */

/**
 * Time to a target charge at the power measured now (kW into the battery, positive): minutes, or null. Above 80 %
 * a charger slows down, a fast DC charger far more than AC: the part above 80 % counts at 45 % of the power over 11 kW,
 * at 85 % at home (an estimate, marked so on the page).
 */
function chargeEta(soc, target, kw, kpp) {
    if (!isNum(soc) || !isNum(target)) return null;
    if (target <= soc) return 0;
    if (!isNum(kw) || kw < 0.5 || !(kpp > 0)) return null;
    const below = Math.max(0, Math.min(target, 80) - soc), above = Math.max(0, target - Math.max(soc, 80));
    return (below * kpp / kw + above * kpp / (kw * (kw > 11 ? 0.45 : 0.85))) * 60;
}
/** km of range that regen kWh gave back, at the car's use per km (kWh per km). */
function regenKm(regenKwh, kwhPerKm) { return isNum(regenKwh) && kwhPerKm > 0 ? regenKwh / kwhPerKm : null; }

/* ---------- health over time ---------- */

/** The health history: one value per month (the latest read that month), the last 24 months. */
function sohMonth(hist, t, soh, carTime) {
    if (!isNum(soh)) return hist || [];
    const d = (carTime || ((ms) => new Date(ms)))(t), key = d.getFullYear() * 100 + d.getMonth() + 1;
    const out = (hist || []).filter((x) => x[0] !== key).concat([[key, Math.round(soh * 10) / 10]]);
    out.sort((a, b) => a[0] - b[0]);
    return out.slice(-24);
}

/* ---------- demo ---------- */

/** A learned range state like a few weeks of a 330e's driving (km and % per speed band, climate bands). */
function demoLearned(bev) {
    const k = bev ? 0.12 / 0.8 : 1;   // an EV's battery is bigger: fewer % per km
    const band = (km, perKm) => ({ km: km, pct: km * perKm * k });
    return {
        learn: band(60, 1.95),
        drive: { v0: band(18, 1.7), v1: band(24, 1.8), v2: band(16, 2.05), v3: band(8, 2.25), v4: band(3, 2.6) },
        driveOff: { v1: band(10, 1.7), v2: band(8, 1.95) },
        aux: { b1: { h: 1.2, pct: 1.2 * 15 * k }, b2: { h: 1.6, pct: 1.6 * 8 * k } },
        base: { h: 0.8, pct: 0.8 * 2.6 * k },
        evSpeed: { km: 140, h: 3 },
        engineUse: bev ? undefined : { v2: { km: 14, pct: -4 }, v3: { km: 22, pct: 6 } },
        engineAll: bev ? undefined : { km: 36, pct: 2 },
    };
}
/** 96 cells a few mV apart, one a little weak (the demo's Battery page). */
function demoCells(n, base, t) {
    const out = [];
    for (let i = 0; i < n; i++) out.push(base + 0.004 * Math.sin(i * 1.7) + 0.003 * Math.cos(i * 0.31 + t / 60) - (i === 37 ? 0.016 : i === 70 ? 0.009 : 0));
    return out;
}
const DEMO_LOG_DAYS = [[1, 22, 98], [2, 31, 97], [4, 18, 100], [5, 40, 96], [7, 26, 98], [9, 15, 99], [11, 33, 97], [12, 24, 100], [15, 19, 98], [19, 37, 96], [23, 28, 99], [27, 21, 98]];
const Demo = {
    /**
     * Sample values at t (ms): kind 'phev' (a 330e: 12 kWh gross, B48 and an electric motor), 'bev' (81 kWh usable,
     * an i4 eDrive40 size) or 'mhev' (48 V). The car drives through town on a cool day, the climate on.
     */
    values(t, kind) {
        const s = t / 1000, bev = kind === 'bev';
        const soc = bev ? 64 - (s % 600) / 600 * 0.6 : 58 - (s % 600) / 600 * 1.2;
        const drive = 14 + 9 * Math.sin(s / 7) + 6 * Math.sin(s / 2.3), kw = drive > 0 ? drive * (bev ? 1.6 : 1) : drive;
        const v = {
            kind: kind, soc: soc, soh: bev ? null : 92, usable: bev ? 77.6 : null, stored: bev ? 77.6 * soc / 100 : null,
            outside: 7.5, fuelAvg: bev ? null : 5.4, speed: 46 + 8 * Math.sin(s / 9), pace: 44, rpm: bev ? null : 0, climate: true, ac: false, blower: 3,
            seats: { DR: 2, PS: 0 }, wheel: true, packV: bev ? 368 + 4 * Math.sin(s / 7) : 352 + 3 * Math.sin(s / 7),
            kw: kw, batt: { avg: bev ? 21 : 18, min: bev ? 19.5 : 16.5, max: bev ? 22.5 : 19.5 }, coolant: bev ? 23 : 19,
            limits: { chargeKw: bev ? 120 : 42, dischargeKw: bev ? 250 : 95 },
            cells: demoCells(96, bev ? 3.81 : 3.722, s), climateKw: 1.6, acKw: null,
            b48: kind === 'mhev' ? { v: 47.4 + Math.sin(s / 6), a: -18 * Math.sin(s / 6), temp: 24, soc: 62 + 6 * Math.sin(s / 30), soh: 96,
                capNom: 11.0, capNow: 10.4, rNew: 9.25, rNow: 11.5 } : null,
            dc: kind === 'mhev' ? { mode: 9, v12: 14.1, v48: 47.4, a12: 34 + 4 * Math.sin(s / 4), a48: -10.5 } : null,
            v12: 12.5 + 0.04 * Math.sin(s / 5),
        };
        return v;
    },
    learned: demoLearned,
    /** The demo's charge log: a dozen charges over the last four weeks, at night, ending at now's reference. */
    log(now, kind) {
        const kpp = kind === 'bev' ? 0.776 : 0.12 * 0.92, DAY = 86400000;
        const out = DEMO_LOG_DAYS.map((d) => {
            const toT = now - d[0] * DAY - 5 * 3600000, from = d[1], to = d[2], dur = (to - from) * (kind === 'bev' ? 0.09 : 0.025) * 3600000;
            return { from: from, to: to, fromT: toT - dur, toT: toT, kwh: (to - from) * kpp };
        }).reverse();
        // the newest with its power curve: a home wallbox (7.2 kW on a PHEV's 3.7 kW charger, 11 kW on an EV), tapering at the end
        const last = out[out.length - 1], peak = kind === 'bev' ? 11 : 3.7, n = 40, curve = [];
        for (let i = 0; i < n; i++) {
            const f = i / (n - 1), kw = peak * (f < 0.85 ? 1 - 0.03 * Math.sin(i) : 1 - (f - 0.85) / 0.15 * 0.7);
            curve.push([last.fromT + (last.toT - last.fromT) * f, Math.round(kw * 10) / 10, Math.round(9 + 9 * f)]);
        }
        last.curve = curve; last.peakKw = peak; last.avgKw = peak * 0.93; last.tMin = 9; last.tMax = 18;
        return out;
    },
};

module.exports = { clampKw,
    isNum, clamp, KINDS, kindOf, hasHv, Detect, BEV_MIN_KWH, RESERVE, HOLD_TOP, reserveOf, engineStart, RANGE_CURVE, BEV_USE, curveRange, estimate,
    SEAT_KW, WHEEL_KW, comfortKw, sohOf, kwhPerPct, holdsKwh, storedKwh, powerKw, IDLE_KW, flowOf,
    CHARGE_MIN, ASLEEP_MS, Charges, chargeCost, LOSS, logTotals, DriveEnergy, NEW_DRIVE_MS, cellsOf, spreadLevel,
    readsAllowed, Backoff, rawAt, dataOf, decodeFields, decodeArray, outcomeOf, DC_MODES, dcMode, Demo,
    driveModeOf, Drives, fuelOf, efficiency, effDays, Tank, FUEL_OLD_DAYS, COLD_C, shareOf, driveCost, chargeEta, regenKm, sohMonth,
    RangeModel: R.RangeModel, SPEED_BANDS: R.SPEED_BANDS, speedBandOf: R.speedBandOf,
};
