// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/** A demo drive for the HUD: pulls through the gears, a lap with its delta, a turn coming closer. Never from a car. */
function frameAt(tMs, rev) {
    const r = rev && rev.redline ? rev : { redline: 6500, max: 8000, shift: 6200 }, redline = r.redline, shift = r.shift, max = r.max;
    const pull = (tMs % 4200) / 4200, gear = 2 + Math.floor(tMs / 4200) % 4;
    const rpm = Math.round(2600 + (shift + 250 - 2600) * pull * pull * (3 - 2 * pull));
    const near = pull > 0.86;
    const left = 600 - Math.floor((tMs / 1000 * 14) % 560);
    return {
        gear: gear, rpm: rpm, speed: Math.round(rpm / 1000 * [0, 0, 14, 22, 30, 37, 44, 52][gear]), shift: shift, redline: redline, max: max, peak: Math.round(Math.max(rpm, shift - 200)),
        blink: Math.floor(tMs / 100) % 2 === 0,
        cue: { from: shift - 1500, at: shift, shift: near, limiter: false },
        readouts: [{ label: 'Oil', value: '104', unit: '°C' }, { label: 'Boost', value: (0.4 + 0.8 * pull).toFixed(1), unit: 'bar' },
            { label: 'Water', value: '92', unit: '°C' }, { label: 'Intake', value: '28', unit: '°C' }],
        lap: { name: 'Lap 4', time: '1:' + (40 + (tMs / 1000) % 20).toFixed(1).padStart(4, '0'), delta: Math.round((Math.sin(tMs / 3000) * 0.6) * 100) / 100 },
        turn: { dir: 'RIGHT', dist: String(left - left % 10), unit: 'm', road: 'Kralja Petra I', eta: '17:42' },
        map: mapAt(tMs),
    };
}
/**
 * The demo's map (the Map layout): a made-up town, never a real place: the street driven straight up, cross streets
 * every 90 m sliding past at about 50 km/h, a bend and a parallel street. In metres, heading up, as hudmap.js gives it.
 */
function mapAt(tMs) {
    const go = (tMs / 1000 * 14) % 90, roads = [];
    for (let k = -1; k <= 4; k++) {
        const y = k * 90 - go;
        roads.push({ pts: [[-230, y], [-60, y], [0, y], [120, y + 6], [230, y + 10]], w: k % 2 ? 3.5 : 4.5, on: false });
    }
    roads.push({ pts: [[-150, -70], [-150, 120], [-120, 200], [-110, 260]], w: 3.5, on: false });
    roads.push({ pts: [[150, -70], [150, 90], [190, 170], [230, 210]], w: 3.5, on: false });
    roads.push({ pts: [[0, -70], [0, 260]], w: 5.5, on: true });
    return { roads: roads };
}
/*
 * The demo ends by itself once the car drives (F209, T171): a demo drive on the windscreen while the car moves would put
 * numbers that are not the car's in front of the driver. Over MOVE_KMH for MOVE_MS in a row it ends; a single high sample
 * does not. A speed not known (no car) keeps it.
 */
const MOVE_KMH = 5, MOVE_MS = 2000;
/** A watcher: step(speed km/h or null, now ms) -> true once the demo must end. */
function moveWatch() {
    let since = 0;
    return {
        step(kmh, t) {
            if (typeof kmh !== 'number' || !isFinite(kmh) || kmh <= MOVE_KMH) { since = 0; return false; }
            if (!since) since = t;
            if (t - since < MOVE_MS) return false;
            since = 0;
            return true;
        },
    };
}
module.exports = { frameAt, mapAt, moveWatch, MOVE_KMH, MOVE_MS };
