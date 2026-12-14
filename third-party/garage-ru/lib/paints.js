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
 * A packed vehicle order (the FA as a control unit keeps it, 22 3F06: two bytes of length, then a version byte): letters of
 * 6 bits, 0x20 the first one, and five fields of four letters: the month and year it was built, the model series, the type
 * key, the paint, the upholstery. { built: { year, month }, series: 'G20', type, paint }, or null when it is not one.
 * (The order of the fields is the FA's text form, G020#0320*5R11%0475&KGSW; not checked against a car yet.)
 */
function decodeOrder(bytes) {
    const b = Array.from(bytes || []), n = b.length > 2 ? b[0] * 256 + b[1] : 0;
    if (n < 16 || n > b.length - 2) return null;
    const fa = b.slice(2, 2 + n);
    const letters = (from) => {
        let out = '';
        for (let i = 0; i < 4; i++) {
            let v = 0;
            for (let k = 0; k < 6; k++) { const at = from + i * 6 + k; v = v * 2 + (fa[at >> 3] >> (7 - at % 8) & 1); }
            out += String.fromCharCode(0x20 + v);
        }
        return out;
    };
    const date = letters(8), series = letters(32), type = letters(56), paint = letters(80).trim();
    if (!/^(0[1-9]|1[0-2])[0-9]{2}$/.test(date) || !/^[A-Z][0-9]{3}$/.test(series)) return null;
    return { built: { year: 2000 + Number(date.slice(2)), month: Number(date.slice(0, 2)) }, series: series[0] + series.slice(2),
        type: type.trim() || null, paint: /^[0-9A-Z]{3,4}$/.test(paint) ? paint.replace(/^0(?=[0-9A-Z]{3}$)/, '') : null };
}
// the first month a series was built with its facelift, where we know it
const FACELIFT = { G20: [2022, 7], G21: [2022, 7] };
/** The car by name: 'G20', or 'G20 LCI' when it was built after the facelift came. */
function modelOf(o) {
    if (!o) return null;
    const f = FACELIFT[o.series];
    return o.series + (f && o.built.year * 12 + o.built.month >= f[0] * 12 + f[1] ? ' LCI' : '');
}
/**
 * Reads the car's vehicle order once, read only (UDS 22 through the kit's ReadOnlyDiag): the packed one (3F06) from the
 * gateway, then the body controller; where neither has it, the text form's two blocks (3F1C, 3F1D) from the body controller,
 * the gateway and the cluster. Resolves { paint, model } (each may be null); never writes anything. stop(), when given, is
 * asked before every request: once it says yes (the car locked and left) nothing more goes out, so the car can sleep.
 */
async function detect(link, log, stop) {
    const info = (t) => { if (log && log.info) log.info('car: ' + t); }, warn = (t) => { if (log && log.warn) log.warn('car: ' + t); };
    const left = () => { if (!stop || !stop()) return false; info('locked and left, not asked'); return true; };
    const ask = async (ecu, did) => {
        let r = null;
        try { r = await link.read(ecu, did, 3000); } catch (e) { r = null; }
        return r && r.length > 3 && r[0] === 0x62 && r[1] === did >> 8 && r[2] === (did & 255) ? Array.from(r.slice(3)) : [];
    };
    const hex = (b) => b.slice(0, 18).map((x) => ('0' + x.toString(16)).slice(-2)).join('');
    let model = null;
    for (const ecu of [0x10, 0x40]) {
        if (left()) return { paint: null, model: model };
        const got = await ask(ecu, 0x3F06), o = decodeOrder(got);
        if (o) {
            model = modelOf(o);
            info('unit ' + ecu.toString(16) + ': ' + model + ', built ' + o.built.month + '/' + o.built.year + ', paint ' + (o.paint || 'none'));
            if (o.paint) return { paint: o.paint, model: model };
        } else if (got.length) warn('vehicle order of unit ' + ecu.toString(16) + ' not understood: ' + hex(got));
    }
    for (const ecu of [0x40, 0x10, 0x60]) {
        let got = [];
        for (const did of [0x3F1C, 0x3F1D]) {
            if (left()) return { paint: null, model: model };
            got = got.concat(await ask(ecu, did));
        }
        const code = got.length ? codeFromOrder(got) : null;
        info('unit ' + ecu.toString(16) + ' ' + (got.length ? got.length + ' bytes, code ' + (code || 'none') : 'no vehicle order in text'));
        // the vehicle order came but no code was found in it (owner 2026-12-04 03:56: Auto detect finds nothing): its
        // first bytes as a warning, so Send a report carries what the car sends and the decoding can be fixed
        if (got.length && !code) warn('no paint in unit ' + ecu.toString(16) + ': ' + hex(got));
        if (code) return { paint: code, model: model };
    }
    warn('no vehicle order with a paint code');
    return { paint: null, model: model };
}

module.exports = { PAINTS, rgbOf, nameOf, ROW, codeFromOrder, decodeOrder, modelOf, detect };
