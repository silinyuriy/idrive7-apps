// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * still.js: whether the car stands still, for the things Lights does only then (light show, fog strobe, Stealth).
 *
 * A standing car sends no change of its speed, so main.js re-reads statusCarSpeed2 every 2 s and each answer counts as
 * a fresh reading. A reading older than STALE_MS is no reading (F342): when the re-read and the change events both
 * stop after a 0, the car may be driving by now, so moving() says null (not known) and the gate holds, as it does
 * before the first reading. 65535 is no value.
 *
 *   const g = gate(() => Date.now());
 *   g.take(v)        each statusCarSpeed2 value
 *   g.moving()       true (over 3 km/h), false (3 km/h or less, fresh), null (none, or too old)
 *   g.why()          the words for a null: 'no speed from the car yet' or 'the car\'s speed stopped coming'
 */
const STALE_MS = 10000;

function gate(now) {
    let kmh = null, at = 0;
    const clock = () => (now ? now() : Date.now());
    const fresh = () => kmh !== null && clock() - at <= STALE_MS;
    return {
        take(v) {
            const k = v && v.speedVehicleCentreOfGravity;
            if (typeof k === 'number' && isFinite(k) && k !== 65535) { kmh = k * 0.015625; at = clock(); }
        },
        moving() { return fresh() ? kmh > 3 : null; },
        why() { return kmh === null ? 'no speed from the car yet' : 'the car\'s speed stopped coming'; },
    };
}

module.exports = { gate, STALE_MS };
