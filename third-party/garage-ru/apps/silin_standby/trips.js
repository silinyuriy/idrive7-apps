// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * The trip book (T74): every drive with its distance, time and fuel, the months, and what was driven since the last
 * refuelling. Plain logic, no car wiring and no drawing.
 *
 *   const b = new Book(saved, carTime)
 *   b.level(litres, t, liveKm)     the tank, as the car sends it (whole litres)
 *   b.mark(drive)                  a drive has just begun: remembers the fuel burnt so far
 *   b.add(drive)                   a drive ended (model.js Drives: start, end, km, odo0, odo1); the same one twice counts once
 *   b.months(now, n) b.since(now, liveKm) b.list   newest drive last
 *
 * Distance: the speed added up, as Last drive shows it. The odometer (the cluster's own, one source only) has whole km, so
 * it is used from ODO_KM on and only where it agrees with the speed: a car may send nonsense there for a while.
 * Fuel: the tank comes in whole litres and moves with every slope, so a litre is not a figure. Litres are added up from
 * one reading to the next (a rise and fall cancel out), and l/100 km is given only once ENOUGH_L were burnt.
 * A refuelling is a rise of REFUEL_L that is still there STEADY_MS later, so parking on a slope is none.
 */
const isNum = (v) => typeof v === 'number' && isFinite(v);
const KEEP = 400, MONTHS_KEPT = 24;
const ODO_KM = 50, ODO_AGREE = 0.1;
const REFUEL_L = 5, STEADY_MS = 120000, ENOUGH_L = 5;

/** The cluster's odometer in km, or null: 0 and the top of the field mean "no value". */
const odoOf = (v) => (isNum(v) && v > 0 && v < 2000000 && v !== 65533 && v !== 65534 && v !== 65535 ? v : null);

/** A drive's distance: the odometer's on a long one where it agrees, else the speed's. */
function kmOf(d) {
    const o = isNum(d.odo0) && isNum(d.odo1) ? d.odo1 - d.odo0 : null;
    return o !== null && d.km >= ODO_KM && Math.abs(o - d.km) <= d.km * ODO_AGREE ? o : d.km;
}
/** l/100 km, or null while too little was burnt to say. */
const per100 = (l, km) => (isNum(l) && l >= ENOUGH_L && km > 0 ? l / km * 100 : null);

class Book {
    constructor(saved, carTime) {
        const s = saved || {};
        this.carTime = carTime || ((ms) => new Date(ms));
        this.list = (Array.isArray(s.list) ? s.list : []).filter((d) => d && isNum(d.s) && isNum(d.km));
        this.month = s.month || {};                  // 'YYYYMM' -> { n, km, min, l }
        this.km = isNum(s.km) ? s.km : 0;            // all km of the ended drives
        this.burnt = isNum(s.burnt) ? s.burnt : 0;   // all litres
        this.l = isNum(s.l) ? s.l : null;
        this.fill = s.fill || null;                  // { t, km, burnt, l }: the last refuelling
        this.begun = null; this.rise = null;
        this.tank = !!s.tank;                        // this car has one
        this.dirty = false;
    }
    key(t) { const d = this.carTime(t); return String(d.getFullYear() * 100 + d.getMonth() + 1); }
    level(l, t, liveKm) {
        if (!isNum(l)) return;
        this.tank = true;
        const was = this.l;
        if (was === null) { this.l = l; this.dirty = true; return; }
        if (l - was >= REFUEL_L) {
            if (!this.rise) { this.rise = { t: t }; return; }
            if (t - this.rise.t < STEADY_MS) return;
            this.rise = null; this.l = l; this.dirty = true;
            this.fill = { t: t, km: this.km + (liveKm || 0), burnt: this.burnt, l: Math.round(l - was) };
            return;
        }
        this.rise = null;
        if (l !== was) { this.burnt += was - l; this.l = l; this.dirty = true; }
    }
    mark(d) { this.begun = { s: d.start, burnt: this.burnt }; }
    add(d) {
        if (!d || !isNum(d.start) || !(d.km > 0) || this.list.some((x) => x.s === d.start)) return false;
        const km = kmOf(d), min = Math.max(0, d.end - d.start) / 60000;
        // a drive the head unit did not see to its end (it lost power) has no fuel of its own
        const l = this.tank && this.begun && this.begun.s === d.start ? this.burnt - this.begun.burnt : null;
        this.begun = null;
        this.list.push({ s: d.start, e: d.end, km: Math.round(km * 10) / 10, l: l });
        this.list.sort((a, b) => a.s - b.s);
        if (this.list.length > KEEP) this.list.splice(0, this.list.length - KEEP);
        this.km += km;
        const k = this.key(d.start), m = this.month[k] || (this.month[k] = { n: 0, km: 0, min: 0, l: 0, lkm: 0 });
        m.n++; m.km += km; m.min += min;
        if (l !== null) { m.l += l; m.lkm += km; }
        Object.keys(this.month).sort().slice(0, -MONTHS_KEPT).forEach((q) => { delete this.month[q]; });
        this.dirty = true;
        return true;
    }
    /** The last n months up to now, oldest first: { key, n, km, min, l, per100 }; a month without a drive has zeros. */
    months(now, n) {
        const d = this.carTime(now), out = [];
        for (let i = n - 1; i >= 0; i--) {
            const q = d.getFullYear() * 12 + d.getMonth() - i, k = String(Math.floor(q / 12) * 100 + q % 12 + 1), m = this.month[k] || { n: 0, km: 0, min: 0, l: 0, lkm: 0 };
            out.push({ key: Number(k), n: m.n, km: m.km, min: m.min, l: m.l, per100: per100(m.l, m.lkm) });
        }
        return out;
    }
    /** Since the last refuelling: { t, km, l, per100, filled } or null when none was seen. */
    since(liveKm) {
        const f = this.fill;
        if (!f) return null;
        const km = Math.max(0, this.km + (liveKm || 0) - f.km), l = Math.max(0, this.burnt - f.burnt);
        return { t: f.t, km: km, l: l, per100: per100(l, km), filled: f.l };
    }
    toJSON() { return { v: 1, list: this.list, month: this.month, km: this.km, burnt: this.burnt, l: this.l, fill: this.fill, tank: this.tank }; }
}

module.exports = { Book, kmOf, odoOf, per100, ENOUGH_L };
