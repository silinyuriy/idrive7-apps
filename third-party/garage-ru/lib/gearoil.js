// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * gearoil.js - the gearbox oil temperature, from the car's broadcast or from the gearbox unit itself (F137). Read only.
 *
 * The broadcast (BasicDataSet.valueTemperatureTransmissionOil, °C + 48, 255 = no value) is never filled on some cars: it
 * stays at one number. Until it has moved once, the gearbox unit is asked too (0x18, 22 6000, one byte, °C + 40) and its
 * answer comes first. Once the broadcast moves it is good, and nothing is asked any more.
 *
 *   const g = new GearOil();
 *   g.broadcast(raw, engineOil)      every broadcast value; engineOil in °C, when known
 *   await g.poll(ask, now)           call it as often as you like while the screen is shown: it asks only when due
 *                                    ask(unit, did) -> Promise of the reply, null without one, undefined when not sent
 *   g.value(now)                     °C or undefined; a broadcast that did not move yet counts until it is clearly stuck
 *   g.sure(now)                      the same, but only a value that is known to be real
 *
 * A manual has no such unit and never answers: asked every SLOW_MS then, and not again after CONFIRM refusals. Node 8.
 */
const UNIT = 0x18, DID = 0x6000;
const EVERY_MS = 5000, SLOW_MS = 60000, OLD_MS = 20000, MISSES = 3, CONFIRM = 3;
const STUCK_C = 25;          // the engine oil warmed by this much and the broadcast did not move: never filled
const NONE_NRC = [0x11, 0x12, 0x31];
const isNum = (x) => typeof x === 'number' && isFinite(x);

class GearOil {
    constructor() {
        this.first = null; this.moved = false; this.stuck = false; this.cast = null; this.oilAt = null;
        this.unit = null; this.unitAt = 0; this.next = 0; this.misses = 0; this.refusals = 0; this.no = false; this.asking = false;
    }
    broadcast(raw, engineOil) {
        if (!isNum(raw) || raw === 255) return;
        const c = raw - 48;
        if (this.first === null) this.first = c;
        if (c !== this.first) this.moved = true;
        if (this.oilAt === null && isNum(engineOil)) this.oilAt = engineOil;
        this.stuck = !this.moved && isNum(engineOil) && this.oilAt !== null && engineOil - this.oilAt >= STUCK_C;
        this.cast = c;
    }
    async poll(ask, now) {
        if (this.moved || this.no || this.asking || now < this.next) return;
        this.asking = true; this.next = now + EVERY_MS;
        try {
            const r = await ask(UNIT, DID);
            if (r === undefined) return;
            if (r && r[0] === 0x62 && r.length >= 4 && ((r[1] << 8) | r[2]) === DID) {
                this.misses = 0; this.refusals = 0;
                if (r[3] > 0 && r[3] < 255) { this.unit = r[3] - 40; this.unitAt = now; }
            } else if (r && r[0] === 0x7F && NONE_NRC.indexOf(r[2]) >= 0) {
                if (++this.refusals >= CONFIRM) this.no = true;
            } else if (++this.misses >= MISSES) this.next = now + SLOW_MS;
        } finally { this.asking = false; }
    }
    sure(now) {
        if (this.moved) return this.cast;
        return this.unit !== null && now - this.unitAt <= OLD_MS ? this.unit : undefined;
    }
    value(now) {
        const v = this.sure(now);
        return v !== undefined ? v : this.cast === null || this.stuck ? undefined : this.cast;
    }
}

module.exports = { GearOil, UNIT, DID };
