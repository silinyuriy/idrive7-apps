// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * volts.js - the 12 V voltage on every kind of car (F125, F136), read only (UDS 22).
 *
 * No broadcast carries it, and no one identifier exists everywhere: most petrol engine units have the battery sensor's
 * voltage (5853), some (the M2's S58) and diesels refuse it, a fully electric car has no engine unit at all. The voltage
 * a unit measures at its own supply (F442) is standard, so it is asked next: the engine unit, the gearbox, the high
 * voltage battery's unit. The first source that answers with a believable voltage is kept.
 *
 *   const volts = new Volts.Volts({ saved: id, confirm: 3 });   saved: source.id from the last time
 *   const v = await volts.read(ask);    ask(unit, did) -> Promise of the reply (62 <id> <data>, 7F 22 .., or null); volts or null
 *   volts.source                        where it comes from ({ id, unit, did }), null until one answered
 *   volts.none                          this car has none: a unit that is awake refused, and no other one has it
 *   Volts.decode(source, reply)         volts or null
 *
 * confirm: refusals in a row before a source counts as refused (every app sees every unit's replies, F111); 1 where the
 * asking side confirms them itself (lib/reads.js). A source that has answered is given up only after LOST misses in a
 * row: a car going to sleep must not move the reading to another unit. Node 8.
 */
const SOURCES = [
    { id: 'sensor', unit: 0x12, did: 0x5853 },      // the battery sensor, through the engine unit
    { id: 'engine', unit: 0x12, did: 0xF442 },      // the engine unit's own supply
    { id: 'gearbox', unit: 0x18, did: 0xF442 },     // the gearbox unit's
    { id: 'hv', unit: 0x07, did: 0xF442 },          // the high voltage battery's unit (electric, plug-in hybrid)
];
const MIN = 6, MAX = 16, LOST = 5, ABSENT = 3;
/** "This unit has no such value" (not "busy" or "not now"). */
const NONE_NRC = [0x11, 0x12, 0x31];

function decode(s, r) {
    if (!s || !r || r[0] !== 0x62 || r.length < 5 || ((r[1] << 8) | r[2]) !== s.did) return null;
    const v = ((r[3] << 8) | r[4]) / 1000;
    return v > MIN && v < MAX ? v : null;
}

class Volts {
    constructor(o) {
        o = o || {};
        this.confirm = o.confirm || 3;
        this.st = SOURCES.map(() => ({ refusals: 0, no: false, misses: 0 }));
        this.at = Math.max(0, SOURCES.findIndex((s) => s.id === o.saved));
        this.proven = SOURCES.some((s) => s.id === o.saved);
    }
    get source() { return this.proven ? SOURCES[this.at] : null; }
    get none() {
        return !this.proven && this.st.some((s) => s.no) && this.st.every((s) => s.no || s.misses >= ABSENT);
    }

    async read(ask) {
        const n = SOURCES.length, first = this.at;
        for (let k = 0; k < n; k++) {
            const i = (first + k) % n, s = this.st[i];
            if (s.no) continue;
            const r = await ask(SOURCES[i].unit, SOURCES[i].did), v = decode(SOURCES[i], r);
            if (v !== null) { this.at = i; this.proven = true; s.refusals = 0; s.misses = 0; return v; }
            if (r === undefined) return null;            // not sent (the screen was left): says nothing about the car
            if (r && r[0] === 0x7F && NONE_NRC.indexOf(r[2]) >= 0) { s.misses = 0; if (++s.refusals >= this.confirm) s.no = true; }
            else { s.refusals = 0; s.misses++; }
            if (this.proven && i === this.at) {
                if (!s.no && s.misses < LOST) return null;
                this.proven = false;
            }
        }
        return null;
    }
}

module.exports = { Volts, SOURCES, decode };
