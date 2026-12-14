// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/*
 * ice.js - Paget96 Garage: one ice rule for every app, from the outside temperature alone. At the ice line and below
 * the road can freeze on bridges and in shade while the air is still above zero; at 0 °C and below ice is likely.
 * The car measures the air, not the road.
 *
 *   Ice.risk(2.5)        -> 'possible'      (the line is LINE, 3 °C)
 *   Ice.risk(2.5, 2)     -> 'none'          (an app's own line, Road Conditions' setting)
 *   Ice.risk(null)       -> null            (no temperature, no word about ice)
 */
const LINE = 3;

function risk(t, line) {
    if (typeof t !== 'number' || !isFinite(t)) return null;
    if (t <= 0) return 'likely';
    return t <= (line >= 0 && line !== null && line !== '' ? Number(line) : LINE) ? 'possible' : 'none';
}

module.exports = { LINE, risk };
