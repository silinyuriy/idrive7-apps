// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * monitors.js - misfires per cylinder from the engine unit's standard on-board monitors, for engines whose unit refuses
 * BMW's own counters (model.js CYL_DIDS). Monitor A2 is cylinder 1, A3 cylinder 2 and so on; of its tests, 0C is the count
 * of this drive (0B, the average of the last ten, is not used). Asked as 22 F6xx or, where that is refused, OBD service 06.
 * Read only.
 *
 *   const mm = new MisfireMonitors({ ask, way, onWay })    ask(addr, sid, data, ok) -> the reply or null; way as onWay gave it
 *   await mm.read(cylinders, units, now) -> counts by cylinder ([0] is cylinder 1, null where none), or null: not now, or none
 *
 * Node 8: no optional chaining, no object spread.
 */
const FIRST = 0xA2, THIS_DRIVE = 0x0C, NONE = 0xFFFF;
const EVERY_MS = 9000, TRIES = 3;
const WAYS = { uds12: [0x12, 0x22], obd12: [0x12, 0x06], uds13: [0x13, 0x22], obd13: [0x13, 0x06] };

/**
 * The tests in a monitor's reply, { test id: value }, null when it is not that reply. A test is <tid> <unit> <value> <min>
 * <max> (8 bytes). 46 <mid> <test> has the mid before every test; 62 F6 <mid> <test> has it before none, before every
 * one, or before all but the first: each is taken as it comes.
 */
function parseMonitor(r, mid) {
    let o;
    if (r && r[0] === 0x46 && r[1] === mid) o = 2;
    else if (r && r[0] === 0x62 && r[1] === 0xF6 && r[2] === mid) o = 3;
    else return null;
    const out = {};
    while (o < r.length) {
        if (r[o] === mid) o++;
        if (o + 8 > r.length) break;
        out[r[o]] = (r[o + 2] << 8) | r[o + 3];
        o += 8;
    }
    return out;
}
/** The misfires of this drive in a monitor's reply, or null. */
function misfiresOf(r, mid) {
    const t = parseMonitor(r, mid), v = t ? t[THIS_DRIVE] : undefined;
    return typeof v === 'number' && v !== NONE ? v : null;
}

class MisfireMonitors {
    constructor(o) { this.o = o; this.way = WAYS[o.way] ? o.way : null; this.next = 0; this.tries = 0; }
    async _one(way, cyl) {
        const addr = WAYS[way][0], sid = WAYS[way][1], mid = FIRST + cyl - 1;
        const r = await this.o.ask(addr, sid, sid === 0x22 ? [0xF6, mid] : [mid],
            (x) => (sid === 0x22 ? x[0] === 0x62 && x[1] === 0xF6 && x[2] === mid : x[0] === 0x46 && x[1] === mid) || (x[0] === 0x7F && x[1] === sid));
        return misfiresOf(r, mid);
    }
    async read(cylinders, units, now) {
        if (now >= this.next - EVERY_MS && now < this.next) return null;
        this.next = now + EVERY_MS;
        if (!this.way) {
            if (this.tries >= TRIES) return null;
            this.tries++;
            for (const w of Object.keys(WAYS)) {
                if (WAYS[w][0] === 0x13 && units !== 2) continue;
                if (await this._one(w, 1) === null) continue;
                this.way = w;
                if (this.o.onWay) this.o.onWay(w);
                break;
            }
            if (!this.way) return null;
        }
        const out = [];
        for (let c = 1; c <= Math.min(12, cylinders || 4); c++) out.push(await this._one(this.way, c));
        return out.some((v) => v !== null) ? out : null;
    }
}

module.exports = { MisfireMonitors, parseMonitor, misfiresOf };
