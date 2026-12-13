// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * shiftband.js - the yellow shift band of a rev bar (I451, like M cars), one rule for every Garage app that draws revs
 * (the HUD, Datalog). It starts at the shift point, or lead rpm before it (the setting Yellow band), and runs up to the
 * red zone; none while the oil is cold (the scale is lowered then).
 *
 *   const SB = require('./garage_shiftband');
 *   const at = SB.bandOf({ shift, redline, cold }, settings.get(SB.ROW.key));   // rpm, or null: no band
 *   SB.ROW                                                                       // the settings row
 *   SB.COLOUR                                                                    // [r, g, b, alpha] of the band
 */

const isNum = (x) => typeof x === 'number' && isFinite(x);
const KEY = 'shiftBand';
const ROW = {
    key: KEY, label: 'Yellow band', hint: 'Warm engine: the revs from here to the red zone in yellow', type: 'choice', default: 0,
    options: [['off', 'Off'], [0, 'At the shift point'], [500, '500 rpm before'], [1000, '1000 rpm before'], [1500, '1500 rpm before']],
};
const COLOUR = [255, 220, 148, 70];

/**
 * Where the band starts, in rpm, or null for none. f: { shift, redline, cold }; lead: the setting ('off', 0, 500, 1000,
 * 1500; a number given as text counts, anything else is 0).
 */
function bandOf(f, lead) {
    if (!f || lead === 'off' || f.cold || !isNum(f.shift) || !isNum(f.redline)) return null;
    const at = Math.max(0, f.shift - (Number(lead) || 0));
    return at < f.redline ? at : null;
}

module.exports = { KEY, ROW, COLOUR, bandOf };
