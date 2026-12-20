'use strict';
/**
 * Named ambient looks. Saved scenes and favourites retain the zone map of their profile version.
 */
const ID = 'tiffany-pink-v2';
const LEGACY_ID = 'tiffany-pink-v1';
const CHAMPAGNE_ID = 'champagne-indigo-v1';
const SCARLET_ID = 'scarlet-petrol-v1';
const AMBER_ID = 'amber-plum-v1';
const TIFFANY = Object.freeze([22, 255, 225]);
const PINK = Object.freeze([255, 45, 170]);
const CHAMPAGNE = Object.freeze([255, 224, 122]);
const INDIGO = Object.freeze([53, 68, 255]);
const SCARLET = Object.freeze([255, 8, 8]);
const PETROL = Object.freeze([0, 213, 232]);
const AMBER = Object.freeze([255, 182, 0]);
const PLUM = Object.freeze([181, 42, 255]);
// Four upper door lines. On the owner's G30 the dash has a driver-side contour and a long
// centre-to-passenger-door contour. Location codes select whichever modules the car reports.
const UPPER = Object.freeze([0x05, 0x09, 0x0c, 0x10, 0x13, 0x15, 0x17]);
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

// Freeze the reviewed map for saved looks. Adding a new location to Lin.PLACES (e.g.
// a BCP roof hub) must not make it a lower-contour target in an existing favourite.
const LOWER = Object.freeze(LEGACY_LOWER.concat([
    0x19, 0x1a, 0x1b, 0x1c,
    0x33, 0x34, 0x35, 0x36, 0x37, 0x38, 0x39, 0x3a, 0x3b, 0x3c, 0x3d, 0x3e,
    0x62, 0x63, 0x64, 0x65,
]).sort((a, b) => a - b));

const scoped = (scene) => !!scene && Object.prototype.hasOwnProperty.call(scene, 'profile');
const same = (a, b) => Array.isArray(a) && a.length === b.length && a.every((v, i) => v === b[i]);
const fullMapProfiles = [ID, CHAMPAGNE_ID, SCARLET_ID, AMBER_ID];
const usesAllOtherZones = (scene) => !!scene && fullMapProfiles.indexOf(scene.profile) >= 0;
function matches(scene, id, upper, lower) {
    return !!scene && scene.profile === id && scene.kind === 'solid'
        && !!scene.upper && !!scene.lower && same(scene.upper.rgb, upper) && same(scene.lower.rgb, lower);
}
const isTiffanyPink = (scene) => matches(scene, ID, TIFFANY, PINK);
const isChampagneIndigo = (scene) => matches(scene, CHAMPAGNE_ID, CHAMPAGNE, INDIGO);
const isScarletPetrol = (scene) => matches(scene, SCARLET_ID, SCARLET, PETROL);
const isAmberPlum = (scene) => matches(scene, AMBER_ID, AMBER, PLUM);

/** A profile never guesses a physical module from the picture or a broadcast-only discovery. */
function partOf(scene, light) {
    if (!scene || (!usesAllOtherZones(scene) && scene.profile !== LEGACY_ID) || !light || light.blind || (light.bus !== 0 && light.bus !== 1)
        || !Number.isInteger(light.nad) || light.nad < 1 || light.nad > 26 || !Number.isInteger(light.loc)) return null;
    if (UPPER.indexOf(light.loc) >= 0) return 'upper';
    const lower = scene.profile === LEGACY_ID ? LEGACY_LOWER : LOWER;
    if (lower.indexOf(light.loc) >= 0) return 'lower';
    return null;
}

// The four buttons deliberately select the revised colours at the documented maximum
// brightness (100%). Existing favourites and mode assignments retain their actual RGB and
// brightness values; the shared nightDim setting still controls the real output.
function createSolid(id, upper, lower) {
    return { profile: id, kind: 'solid', upper: { rgb: upper.slice(), bright: 100 },
        lower: { rgb: lower.slice(), bright: 100 }, speed: 2 };
}
const create = () => createSolid(ID, TIFFANY, PINK);
const createChampagneIndigo = () => createSolid(CHAMPAGNE_ID, CHAMPAGNE, INDIGO);
const createScarletPetrol = () => createSolid(SCARLET_ID, SCARLET, PETROL);
const createAmberPlum = () => createSolid(AMBER_ID, AMBER, PLUM);

module.exports = { ID, TIFFANY, PINK, CHAMPAGNE, INDIGO, SCARLET, PETROL, AMBER, PLUM, UPPER, LOWER, scoped, usesAllOtherZones,
    isTiffanyPink, isChampagneIndigo, isScarletPetrol, isAmberPlum, partOf, create, createChampagneIndigo, createScarletPetrol, createAmberPlum };
