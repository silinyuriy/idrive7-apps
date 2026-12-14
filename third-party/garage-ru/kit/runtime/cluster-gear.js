// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * cluster-gear.js - the gear the instrument cluster shows. On a manual no gearbox unit sends a gear, so this is the only
 * real one; everything else is worked out from the engine speed and the road speed.
 *
 * Powertrain.dataDisplayGearboxSecure, whose fields the head unit's catalogue names only by number:
 *   dummy1   the gear: 1 to 9, or a name that begins with its number (_3_P_GANG); 0 blank, 15 no value
 *   dummy4   the lever: P 1, R 2, N 3, D 4, as a name or a number; 0 blank, 7 no value
 *
 *   read(value) -> { gear: -1 (R), 0 (P or N), 1 to 9, stage: 'P' | 'R' | 'N' | 'D' | undefined }, or null: shows none
 */
const IFACE = 'de.bmw.powertrain.Powertrain', FIELD = 'dataDisplayGearboxSecure';
const LEVER = ['', 'P', 'R', 'N', 'D'];

function read(value) {
    if (!value || typeof value !== 'object') return null;
    const lever = typeof value.dummy4 === 'number' ? LEVER[value.dummy4] : LEVER.indexOf(value.dummy4) > 0 ? value.dummy4 : '';
    if (lever === 'R') return { gear: -1, stage: 'R' };
    if (lever === 'P' || lever === 'N') return { gear: 0, stage: lever };
    const named = /^_([1-9])_/.exec(String(value.dummy1));
    const gear = named ? Number(named[1]) : value.dummy1;
    return typeof gear === 'number' && gear >= 1 && gear <= 9 ? { gear: gear, stage: lever || undefined } : null;
}

module.exports = { read, IFACE, FIELD };
