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
// G30 iDrive menu order. Swatches include this car's two BimmerCode
// customisations. Only the original BMW slot is passed to the car.
const stock = [
    {slot:3, name:'Бронзовый', rgb:[255, 0, 153]},
    {slot:4, name:'Бронзовый – Белый', rgb:[232, 153, 55], white:true},
    {slot:5, name:'Оранжевый', rgb:[255, 100, 0]},
    {slot:6, name:'Оранжевый – Белый', rgb:[255, 0, 0]},
    {slot:1, name:'Белый', rgb:[255, 255, 255]},
    {slot:7, name:'Синий', rgb:[24, 58, 255]},
    {slot:8, name:'Синий – Белый', rgb:[24, 58, 255], white:true},
    {slot:9, name:'Зеленый', rgb:[0, 211, 85]},
    {slot:10, name:'Зеленый – Белый', rgb:[0, 211, 85], white:true},
    {slot:11, name:'Сиреневый', rgb:[184, 70, 255]},
    {slot:12, name:'Сиреневый – Белый', rgb:[184, 70, 255], white:true}
];
function stockNumber(raw) {
    return stock.findIndex(c => c.slot === (raw === 2 ? 1 : raw)) + 1 || null;
}
function stockSlot(i, current) {
    const entry = stock[i];
    if (!entry) return null;
    // Do not issue another white command merely to normalise the alias.
    return entry.slot === 1 && current === 2 ? 2 : entry.slot;
}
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

// Optional app fallback when the car has no native warning. The bus can
// only deliver a few changes per second. Keep the red strip lit and vary
// it gently over eight accepted sends. Limit the change to six points,
// even after a timeout, without increasing the diagnostic request rate.
const pulseLevels = [100, 96, 90, 84, 80, 84, 90, 96];
function pulse(previous, now, doors) {
    const phase = previous && previous.phase != null ?
        (previous.phase + 1) % pulseLevels.length : 0;
    return { phase, sent: now, next: now + (doors > 1 ? 260 : 150), pause: 20,
        level: pulseLevels[phase] / 100, plateau: phase === 0 || phase === 4 };
}

// The front dash strip and both front door trims meet in the driver's
// field of view. Leave no footwell, tray or rear write between them when
// the BDC cannot stage a common start. Never reorder a broadcast or line.
const trim = [17, 2, 8, 1, 7, 5, 11, 4, 10, 14, 13, 19];
function orderTrim(items) {
    const rank = it => !it.nad ? -2 : trim.indexOf(it.nad);
    items.sort((a,b) => rank(a) - rank(b));
}
module.exports = { stock, stockNumber, stockSlot, matches, pairs, accents, make, colour, pulse, orderTrim };
