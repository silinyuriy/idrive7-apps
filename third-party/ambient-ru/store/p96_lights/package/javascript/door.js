// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * door.js: which lights blink red on an open door, and how.
 *
 * Every light is a write of its own and one write takes about 200 ms, so the fewer lights blink the faster it goes: only the
 * door's line (the top strip where the body module names them by height), the second strip of a line in two parts if the
 * driver wants it. A door without a line: its first light. On one frame, off the next: the blink is as fast as the writes.
 */
const DOORS = { statusDoorSwitchDRD: 'Driver front door', statusDoorSwitchPSD: 'Passenger front door',
    statusDoorSwitchDRDR: 'Driver rear door', statusDoorSwitchPSDR: 'Passenger rear door' };

/** The lights (of the car's list) that blink for a door, two: the second strip too. */
function lightsOf(lights, key, two) {
    const name = DOORS[key], own = lights.filter((l) => l.name.indexOf(name + ' ') === 0), is = (s) => own.filter((l) => l.name === name + ' ' + s);
    const line = is('line').concat(is('top'));
    if (!line.length) return own.slice(0, 1);
    return two ? line.concat(is('line 2')) : line;
}
const blink = (ms, on) => ({ rgb: [255, 0, 0], bright: on ? 100 : 0 });

module.exports = { DOORS, lightsOf, blink };
