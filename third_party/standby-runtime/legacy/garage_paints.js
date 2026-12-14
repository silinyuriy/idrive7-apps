// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * The car's paint for the 3D car (owner 2026-12-01 23:51): the BMW paint codes of the iDrive 7 and 8 years, every
 * model, not one car's list. The code is on the sticker in the driver's door pillar or under the bonnet. The colour
 * beside each is what the picture is tinted with (the render's light and shine stay), close to the paint, not a
 * measured match. "Theme colour" paints the car in the theme's accent as before.
 *
 *   PAINTS: [[code, name, [r, g, b]]]    rgbOf(code) -> [r, g, b] | null    ROW: the Settings row (Display)
 */
const PAINTS = [
    ['300', 'Alpine White', [236, 238, 236]],
    ['A96', 'Mineral White', [214, 217, 216]],
    ['A83', 'Glacier Silver', [188, 192, 196]],
    ['C4P', 'Brooklyn Grey', [128, 132, 132]],
    ['C4W', 'Skyscraper Grey', [84, 90, 98]],
    ['C36', 'Dravit Grey', [96, 92, 84]],
    ['C4A', 'Oxide Grey', [74, 78, 82]],
    ['B39', 'Mineral Grey', [86, 90, 94]],
    ['A90', 'Sophisto Grey', [60, 64, 68]],
    ['C3N', 'Storm Bay', [58, 66, 74]],
    ['668', 'Jet Black', [12, 12, 12]],
    ['475', 'Black Sapphire', [20, 22, 26]],
    ['416', 'Carbon Black', [18, 24, 38]],
    ['C31', 'Portimao Blue', [28, 84, 176]],
    ['C1M', 'Phytonic Blue', [26, 52, 100]],
    ['C10', 'Mediterranean Blue', [26, 62, 116]],
    ['B45', 'Estoril Blue', [20, 76, 164]],
    ['C1K', 'Marina Bay Blue', [22, 70, 150]],
    ['B68', 'Yas Marina Blue', [60, 150, 200]],
    ['C4F', 'Arctic Race Blue', [110, 150, 180]],
    ['C3Z', 'Tanzanite Blue II', [22, 30, 64]],
    ['A75', 'Melbourne Red', [132, 18, 24]],
    ['C1X', 'Sunset Orange', [204, 84, 22]],
    ['C4E', 'Sanremo Green', [20, 72, 52]],
    ['C4G', 'Isle of Man Green', [6, 92, 64]],
];
const BY = {};
PAINTS.forEach((p) => { BY[p[0]] = p; });
const rgbOf = (code) => (BY[code] ? BY[code][2].slice() : null);
// Follow theme, Auto (the car's own paint code, read from its vehicle order), then every paint by its code; picked in
// a dialog with a list (owner 2026-12-02 00:10 and 00:11)
const ROW = { key: 'carColour', label: 'Car colour', type: 'choice', dialog: 'paint', default: 'auto',
    options: [['theme', 'Follow theme'], ['auto', 'Auto detect']].concat(PAINTS.map((p) => [p[0], p[0] + ' ' + p[1]])),
    hint: 'The 3D car in your paint: Auto reads the code from the car' };
const nameOf = (code) => (BY[code] ? BY[code][1] : null);

/**
 * The paint code in a vehicle order's bytes (the FA): the code after '%' (BMW's vehicle order text puts the paint
 * there, before the upholstery after '&'); a 4 digit one loses its leading 0 (0475 is 475). null when none.
 * (unsure: written from the FA's text form; checked against a car when one reports it)
 */
function codeFromOrder(bytes) {
    const s = Buffer.from(bytes || []).toString('latin1');
    const m = s.match(/%([0-9A-Z]{3,4})(?=[&$#*+\-]|$)/) || s.match(/%([0-9A-Z]{3,4})/);
    if (!m) return null;
    let c = m[1];
    if (/^0[0-9A-Z]{3}$/.test(c)) c = c.slice(1);
    return c;
}
/**
 * Reads the car's paint code once, read only (UDS 22 through the kit's ReadOnlyDiag): the vehicle order's two
 * blocks (3F1C, 3F1D) from the body controller, the gateway and the cluster, the first that answers with a code.
 * Resolves the code or null; never writes anything. stop(), when given, is asked before every request: once it says
 * yes (the car locked and left) nothing more goes out, so the car can sleep.
 */
async function detect(link, log, stop) {
    for (const ecu of [0x40, 0x10, 0x60]) {
        let got = [];
        for (const did of [0x3F1C, 0x3F1D]) {
            if (stop && stop()) {
                if (log && log.info) log.info('paint: the car is locked and left, not asked');
                return null;
            }
            let r = null;
            try { r = await link.read(ecu, did, 1500); } catch (e) { r = null; }
            if (r && r.length > 3 && r[0] === 0x62) got = got.concat(Array.from(r.slice(3)));
        }
        const code = got.length ? codeFromOrder(got) : null;
        if (log && log.info) log.info('paint: unit ' + ecu.toString(16) + ' ' + (got.length ? got.length + ' bytes, code ' + (code || 'none') : 'no vehicle order'));
        // the vehicle order came but no code was found in it (owner 2026-12-04 03:56: Auto detect finds nothing): its
        // first bytes as a warning, so Send a report carries what the car sends and the decoding can be fixed
        if (got.length && !code && log && log.warn) log.warn('paint: no code in ' + ecu.toString(16) + ' ' + got.slice(0, 40).map((b) => ('0' + b.toString(16)).slice(-2)).join(''));
        if (code) return code;
    }
    if (log && log.warn) log.warn('paint: no vehicle order with a paint code from 40, 10 or 60');
    return null;
}

module.exports = { PAINTS, rgbOf, nameOf, ROW, codeFromOrder, detect };
