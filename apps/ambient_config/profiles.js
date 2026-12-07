'use strict';
/**
 * Named ambient looks. Saved scenes and favourites retain the zone map of their profile version.
 */
const Lin = require('./lin');
const ID = 'tiffany-pink-v2';
const LEGACY_ID = 'tiffany-pink-v1';
const TIFFANY = Object.freeze([129, 216, 208]);
const PINK = Object.freeze([255, 105, 180]);
const UPPER = Object.freeze([0x05, 0x09, 0x0c, 0x10, 0x13, 0x15, 0x17]);
// Four primary door lines and the driver, centre and passenger sections of the upper dash.
// Every other RGB location in the map uses the second colour when discovered on the car.
const LOWER = Object.freeze(Object.keys(Lin.PLACES).map(Number).filter((loc) => UPPER.indexOf(loc) < 0));
const LEGACY_LOWER = Object.freeze([
    0x01, 0x02, 0x03, 0x04,                 // footwells
    0x06, 0x07, 0x08, 0x0a, 0x0b,         // driver's door middle/bottom, decor, pocket
    0x0d, 0x0e, 0x0f, 0x11, 0x12,         // passenger's door middle/bottom, decor, pocket
    0x14, 0x16, 0x18,                     // lower dash / dash decor
    0x1d, 0x1e, 0x1f, 0x20, 0x21, 0x22, // trays, gear selector, rear door handles
    0x2b, 0x2c, 0x2d, 0x2e, 0x2f, 0x30, 0x31, 0x32, // console lines and decor
    0x3f, 0x40, 0x41, 0x42, 0x43, 0x44, 0x45, 0x46, // door backlit decor
    0x47, 0x48, 0x49, 0x4a, 0x4b, 0x4c, // console backlit decor, cupholders
]);

const scoped = (scene) => !!scene && Object.prototype.hasOwnProperty.call(scene, 'profile');
const same = (a, b) => Array.isArray(a) && a.length === b.length && a.every((v, i) => v === b[i]);
const isTiffanyPink = (scene) => !!scene && scene.profile === ID && scene.kind === 'solid'
    && !!scene.upper && !!scene.lower && same(scene.upper.rgb, TIFFANY) && same(scene.lower.rgb, PINK);

/** A profile never guesses a physical module from the picture or a broadcast-only discovery. */
function partOf(scene, light) {
    if (!scene || (scene.profile !== ID && scene.profile !== LEGACY_ID) || !light || light.blind || (light.bus !== 0 && light.bus !== 1)
        || !Number.isInteger(light.nad) || light.nad < 1 || light.nad > 26 || !Number.isInteger(light.loc)) return null;
    if (UPPER.indexOf(light.loc) >= 0) return 'upper';
    const lower = scene.profile === LEGACY_ID ? LEGACY_LOWER : LOWER;
    if (lower.indexOf(light.loc) >= 0) return 'lower';
    return null;
}

const brightness = (part) => part && typeof part.bright === 'number' && Number.isFinite(part.bright)
    && part.bright >= 0 && part.bright <= 100 ? part.bright : 80;

/** A fresh value: no favourite, driving-mode assignment or existing scene is modified. */
function create(existing) {
    const old = existing || {};
    return { profile: ID, kind: 'solid', upper: { rgb: TIFFANY.slice(), bright: brightness(old.upper) },
        lower: { rgb: PINK.slice(), bright: brightness(old.lower) }, speed: 2 };
}

module.exports = { ID, TIFFANY, PINK, UPPER, LOWER, scoped, isTiffanyPink, partOf, create };
