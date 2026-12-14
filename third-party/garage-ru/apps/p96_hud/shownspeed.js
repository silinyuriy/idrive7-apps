// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * The speed as the car's own speedometer and head-up display show it. The car sends that figure in whole km/h
 * (DisplayDataServer functionalLibraryData, speed.kmH), a little above the true speed (Vehicle2 statusCarSpeed2), as a
 * speedometer has to read. Only the difference is kept and added to the true speed, so the number moves as smoothly.
 * Read only. Not tried on a car yet.
 */
const NONE = 1000;              // from here up it is no speed
const STALE_MS = 10000;         // the car's figure and the true speed are only compared when both are this fresh

const isNum = (x) => typeof x === 'number' && isFinite(x);

/** The most a speedometer may read over at this true speed, km/h: 10 % and 4 km/h (UN R39), with 1 for the rounding. */
const most = (kmh) => kmh * 0.1 + 5;

class ShownSpeed {
    constructor() { this.over = null; this.at = 0; }
    /** One functionalLibraryData value while the car drives at `kmh` (true speed). A pair that cannot belong together is left out. */
    feed(msg, kmh, now) {
        const s = msg && msg.speed, v = s && s.kmH;
        if (!isNum(v) || v < 0 || v >= NONE || !isNum(kmh) || kmh < 1) return;
        const d = v - kmh;
        if (d < -1 || d > most(kmh)) return;
        this.over = Math.max(0, d);
        this.at = now;
    }
    /** The speed to show for this true speed, km/h: the true speed itself while the car has not sent its figure, and at rest. */
    of(kmh, now) {
        if (!isNum(kmh) || this.over === null || kmh < 1) return kmh;
        // an old difference still fits the speed it was seen at, not a much lower one
        const over = now - this.at > STALE_MS ? Math.min(this.over, most(kmh) - 1) : this.over;
        return kmh + Math.min(over, most(kmh));
    }
}

module.exports = { ShownSpeed, most, NONE };
