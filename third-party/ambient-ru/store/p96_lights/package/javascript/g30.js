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

// One strip, one accepted sample at a time. Round the ends of a linear
// ramp so the middle of the wave no longer jumps by 18 points in one
// write. Keep the red signal visible and reach full red on every cycle.
// A busy link stretches the cycle instead of skipping levels.
function pulse(previous, now, doors) {
    const multi = doors > 1;
    const delta = previous ? Math.max(0, now - previous.sent) : 0;
    const step = Math.min(multi ? 270 : 150, delta);
    const phase = previous && previous.phase != null ? (previous.phase + step) % 2700 : 0;
    const x = Math.abs(phase - 1350) / 1350;
    const edge = 1 / 8, t = Math.min(x, 1 - x);
    const ramp = (t < edge ? t * t / (2 * edge) : t - edge / 2) / (1 - edge);
    const level = 0.42 + 0.58 * (x < 0.5 ? ramp : 1 - ramp);
    return { phase, sent: now, next: now + (multi ? 260 : 150), pause: 20,
        level, plateau: level >= 0.96 || level <= 0.46 };
}

// The front dash strip and both front door trims meet in the driver's
// field of view. Leave no footwell, tray or rear write between them when
// the BDC cannot stage a common start. Never reorder a broadcast or line.
const trim = [17, 2, 8, 1, 7, 5, 11, 4, 10, 14, 13, 19];
function orderTrim(items) {
    const rank = it => !it.nad ? -2 : trim.indexOf(it.nad);
    items.sort((a,b) => rank(a) - rank(b));
}
module.exports = { matches, pairs, accents, make, colour, pulse, orderTrim };
