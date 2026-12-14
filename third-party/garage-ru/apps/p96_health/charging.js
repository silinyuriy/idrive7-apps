// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/*
 * charging.js - Health: how the 12 V battery is charged (owner 2026-12-10: the alternator's voltage and current,
 * enough or not, while driving and standing, Comfort and Sport, tips, problems; everything the car gives).
 *
 * Read from the engine unit (0x12), only while the Charging page is shown, every 2 s (lib/reads.js, one round):
 *   the 12 V voltage (lib/volts.js), the battery sensor's current 5852 (x 0.02 - 200 A), its temperature 5854
 *   (x 0.75 - 48 C), the alternator's current 4604 (signed, x 0.125 A). Identifiers from FINDINGS F136 and IDEAS I83
 *   (DME8FF_R as others read it); not yet confirmed on our car, so a value shows only once the car answered with it.
 * Which way the sensor counts is not known: the sign is learned (Charging.learnSign) from the moments the engine runs
 * and the voltage is 14.0 V or more, when the battery can only be taking charge. Until then the current is shown
 * without a direction.
 *
 *   const c = new Charging(saved)     saved: what toJSON gave last time
 *   c.sample({ t, volts, current, alt, temp, rpm, speed, mode })   mode: 'comfort' | 'sport' | 'eco' | null
 *   c.now                     the last sample with its verdict
 *   c.table()                 averages per standing / driving and per mode
 *   c.tips()                  what the values say, in words
 */

const DIDS = {
    current: { did: 0x5852, t: 'u16', k: 0.02, off: -200, min: -199.9, max: 199.9 },
    temp: { did: 0x5854, t: 'u8', k: 0.75, off: -48, min: -40, max: 110 },
    alt: { did: 0x4604, t: 's16', k: 0.125, min: -20, max: 400 },
};

/** Volts with the engine running. */
const HIGH = 15.2, CHARGING = 13.6, HOLD = 12.8;
/** Volts with the engine off and the car awake (it draws 10 to 30 A then, I83). */
const OFF_GOOD = 12.4, OFF_FAIR = 12.1, OFF_LOW = 11.8;
const MODES = ['comfort', 'sport', 'eco'];
const KEEP = 3000;                       // samples per bucket before the old ones weigh less

/** What a voltage says. running: the engine runs. -> { word, color, text } */
function verdict(v, running) {
    if (v == null) return { word: '--', color: 'dim', text: '' };
    if (running) {
        if (v > HIGH) return { word: 'Too high', color: 'bad', text: 'Above ' + HIGH + ' V the battery is overcharged: the alternator\'s regulator.' };
        if (v >= CHARGING) return { word: 'Charging', color: 'ok', text: 'The alternator charges the battery.' };
        if (v >= HOLD) return { word: 'Holding', color: 'ok', text: 'The car lets the alternator rest: the battery is near the charge it keeps. Normal.' };
        return { word: 'Not charging', color: 'warm', text: 'Below ' + HOLD + ' V with the engine running the battery supplies the car.' };
    }
    if (v >= OFF_GOOD) return { word: 'Good', color: 'ok', text: 'Engine off: a healthy battery.' };
    if (v >= OFF_FAIR) return { word: 'OK', color: 'ok', text: 'Engine off: fine, a drive tops it up.' };
    if (v >= OFF_LOW) return { word: 'Low', color: 'warm', text: 'Engine off: low. A longer drive or a charger.' };
    return { word: 'Very low', color: 'bad', text: 'Engine off: very low. Charge it before it fails to start.' };
}

class Charging {
    constructor(saved) {
        const s = saved || {};
        this.sign = s.sign === 1 || s.sign === -1 ? s.sign : 0;      // 1: positive is into the battery
        this.signVotes = s.signVotes || 0;
        this.b = s.b || {};                                          // 'idle|comfort' -> { n, v, a, alt, lo, hi }
        this.drive = { n: 0, low: 0, high: 0, startT: null };        // this drive: samples below HOLD / above HIGH
        this.now = null;
    }
    toJSON() { return { sign: this.sign, signVotes: this.signVotes, b: this.b }; }

    /** The current with its direction known: + into the battery, - out of it; null while the sign is not known. */
    battA(raw) { return raw == null || !this.sign ? null : raw * this.sign; }

    learnSign(s) {
        if (this.sign || s.current == null || !(s.rpm > 0) || !(s.volts >= 14.0) || Math.abs(s.current) < 1) return;
        this.signVotes += s.current > 0 ? 1 : -1;
        if (Math.abs(this.signVotes) >= 10) this.sign = this.signVotes > 0 ? 1 : -1;
    }

    sample(s) {
        const running = s.rpm > 0;
        this.learnSign(s);
        const a = this.battA(s.current);
        this.now = Object.assign({}, s, { running: running, batt: a, v: verdict(s.volts, running) });
        if (!running) { this.drive = { n: 0, low: 0, high: 0, startT: null }; return this.now; }
        if (s.volts == null) return this.now;
        const d = this.drive;
        if (d.startT == null) d.startT = s.t;
        d.n++;
        if (s.volts < HOLD) d.low++;
        if (s.volts > HIGH) d.high++;
        const key = (s.speed > 3 ? 'drive' : 'idle') + '|' + (MODES.indexOf(s.mode) >= 0 ? s.mode : 'comfort');
        const b = this.b[key] = this.b[key] || { n: 0, v: 0, a: null, an: 0, alt: null, altn: 0, lo: s.volts, hi: s.volts };
        const w = b.n >= KEEP ? KEEP / (b.n + 1) : 1;     // past KEEP: a running mean that follows the newer samples
        b.v = (b.v * b.n * w + s.volts) / (b.n * w + 1);
        if (a != null) { b.a = ((b.a || 0) * b.an * (b.an >= KEEP ? KEEP / (b.an + 1) : 1) + a) / (b.an * (b.an >= KEEP ? KEEP / (b.an + 1) : 1) + 1); b.an = Math.min(KEEP, b.an + 1); }
        if (s.alt != null) { b.alt = ((b.alt || 0) * b.altn + s.alt) / (b.altn + 1); b.altn = Math.min(KEEP, b.altn + 1); }
        b.n = Math.min(KEEP, b.n + 1);
        b.lo = Math.min(b.lo, s.volts); b.hi = Math.max(b.hi, s.volts);
        return this.now;
    }

    /** { idle: { comfort, sport, eco }, drive: { ... } }, each { v, a, alt, n } or null without samples. */
    table() {
        const out = { idle: {}, drive: {} };
        ['idle', 'drive'].forEach((w) => MODES.forEach((m) => {
            const b = this.b[w + '|' + m];
            out[w][m] = b && b.n >= 5 ? { v: b.v, a: b.an ? b.a : null, alt: b.altn ? b.alt : null, n: b.n, lo: b.lo, hi: b.hi } : null;
        }));
        return out;
    }

    /** The tips: [{ state: 'ok' | 'watch' | 'bad' | 'tip', text }], the findings first. */
    tips() {
        const out = [], t = this.table(), n = this.now, d = this.drive;
        const avg = (w) => { let s = 0, k = 0; MODES.forEach((m) => { const x = t[w][m]; if (x) { s += x.v * x.n; k += x.n; } }); return k ? s / k : null; };
        const idle = avg('idle'), drive = avg('drive');
        if (d.n >= 30 && d.high / d.n > 0.1) out.push({ state: 'bad', text: 'This drive the voltage went above ' + HIGH + ' V often: have the alternator\'s regulator checked.' });
        if (d.n >= 30 && d.low / d.n > 0.5) out.push({ state: 'bad', text: 'This drive the battery was not charged most of the time: the alternator, its belt or the battery sensor.' });
        if (idle != null && drive != null && drive >= CHARGING - 0.3 && idle < HOLD) out.push({ state: 'watch', text: 'Standing with the engine running it charges little (' + idle.toFixed(1) + ' V): long idling with lights, fan and heating on drains the battery.' });
        if (n && n.temp != null && n.temp >= 55) out.push({ state: 'watch', text: 'The battery is hot (' + Math.round(n.temp) + ' C): heat ages it faster; the car charges it more gently.' });
        if (n && n.temp != null && n.temp <= 0) out.push({ state: 'tip', text: 'A cold battery (' + Math.round(n.temp) + ' C) takes charge slowly: short winter drives leave it emptier.' });
        if (n && !n.running && n.batt != null && n.batt < -15) out.push({ state: 'tip', text: 'Engine off with the car awake it draws ' + Math.round(-n.batt) + ' A: the screen, fans and lights. Long sessions like this need a drive after.' });
        if (drive != null && drive >= HOLD && drive <= HIGH && !out.some((x) => x.state === 'bad')) out.push({ state: 'ok', text: 'While driving the voltage averages ' + drive.toFixed(1) + ' V: the battery is charged as it should be.' });
        out.push({ state: 'tip', text: 'The car keeps the battery below full on purpose and charges it most while slowing down (braking energy): a voltage that moves between about 12.8 and 14.8 V is normal.' });
        const cm = t.drive.comfort, sp = t.drive.sport;
        if (cm && sp && Math.abs(cm.v - sp.v) >= 0.3) out.push({ state: 'tip', text: 'Driving in Sport it averages ' + sp.v.toFixed(1) + ' V, in Comfort ' + cm.v.toFixed(1) + ' V: each mode shares the work differently, both are fine inside 12.8 to 14.8 V.' });
        else out.push({ state: 'tip', text: 'In every mode the car eases the alternator when you accelerate hard and charges harder when you lift off; the table shows your own averages per mode.' });
        return out;
    }
}

module.exports = { Charging, DIDS, verdict, HIGH, CHARGING, HOLD, OFF_GOOD, OFF_FAIR, OFF_LOW, MODES };
