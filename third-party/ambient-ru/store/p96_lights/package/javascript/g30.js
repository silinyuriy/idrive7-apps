// SPDX-License-Identifier: GPL-3.0-only
'use strict';
// G30, kit/tools/fixtures/ambient_sync_trace_20261208.json. Lights sorts
// by cabin position, while the numbers in Ambient are the discovery order.
const locations = [15, 13, 12, 18, 17, 16, 8, 6, 5, 11, 10, 9, 1, 29, 23, 21, 22, 19, 3];
const accents = [3, 6, 9, 12, 15, 16, 18];
const line = accents.map(n => locations[n - 1]);
const pairs = [
    ['Мятный / Розовый', [0, 255, 160], [255, 0, 255]],
    ['Янтарный / Синий', [255, 179, 0], [0, 0, 255]],
    ['Красный / Petrol', [255, 0, 0], [0, 95, 102]],
    ['Янтарный / Сливовый', [255, 179, 0], [112, 41, 99]],
    ['Полярная ночь', [112, 255, 229], [117, 60, 255]],
    ['Коньяк', [255, 163, 71], [202, 40, 85]],
    ['Золото / Изумруд', [255, 215, 0], [0, 122, 77]]
];
function matches(list) {
    return Array.isArray(list) && list.length === locations.length &&
        list.every(l => l && !l.blind && l.bus === 0 && Number.isInteger(l.nad) &&
            l.nad >= 1 && l.nad <= locations.length && locations[l.nad - 1] === l.loc) &&
        new Set(list.map(l => l.nad)).size === locations.length;
}
function make(index, bright) {
    const p = pairs[index];
    if (!Number.isInteger(index) || !p) return null;
    const level = Number.isFinite(bright) ? Math.min(100, Math.max(10, bright)) : 70;
    const colour = rgb => ({ rgb: rgb.slice(), bright: level });
    return { kind: 'solid', speed: 2, own: false, g30: true, upper: colour(p[1]), lower: colour(p[2]) };
}
function colour(scene, light) {
    // The 3D model also asks for the colour of a whole named region.
    const accent = light.loc == null ? /^(Dash|.*door line)$/i.test(light.name) : line.indexOf(light.loc) >= 0;
    return accent ? scene.upper : scene.lower;
}
module.exports = { matches, pairs, accents, make, colour };
