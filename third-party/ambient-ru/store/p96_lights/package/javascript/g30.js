// SPDX-License-Identifier: GPL-3.0-only
'use strict';
// G30, kit/tools/fixtures/ambient_sync_trace_20261208.json. Lights sorts
// by cabin position, while the numbers in Ambient are the discovery order.
const locations = [15, 13, 12, 18, 17, 16, 8, 6, 5, 11, 10, 9, 1, 29, 23, 21, 22, 19, 3];
const accents = [3, 6, 9, 12, 15, 16, 18];
const line = accents.map(n => locations[n - 1]);
// Keep the first seven positions stable. The second page has the same
// layout with just the two colours swapped, not a second zone map.
const petrol = [0, 95, 106];
const colours = {
    'Мятный': [0, 255, 160], 'Розовый': [255, 0, 255],
    'Янтарный': [255, 179, 0], 'Синий': [0, 0, 255],
    'Красный': [255, 0, 0], 'Петроль': petrol,
    'Сливовый': [112, 41, 99], 'Голубой': [0, 207, 255],
    'Фиолетовый': [117, 60, 255], 'Малиновый': [202, 40, 85]
};
const originals = [
    ['Мятный', 'Розовый'],
    ['Янтарный', 'Синий'],
    ['Красный', 'Петроль'],
    ['Янтарный', 'Сливовый'],
    ['Голубой', 'Фиолетовый'],
    ['Янтарный', 'Малиновый'],
    ['Янтарный', 'Петроль']
];
const pageSize = originals.length;
const pairs = originals.concat(originals.map(([up, low]) => [low, up])).map(([up, low]) =>
    [up + ' – ' + low, colours[up].slice(), colours[low].slice()]);
function pairIndex(scene, regions) {
    if (!scene || !scene.g30 || scene.own || scene.kind !== 'solid' || Object.keys(regions || {}).length ||
        !scene.upper || !scene.lower || !Array.isArray(scene.upper.rgb) || !Array.isArray(scene.lower.rgb)) return -1;
    const up = scene.upper.rgb.join(), low = scene.lower.rgb.join();
    return pairs.findIndex(p => p[1].join() === up && p[2].join() === low);
}
// G30 iDrive menu order. Swatches include this car's two BimmerCode
// customisations. Only the original BMW slot is passed to the car.
const stock = [
    {slot:4, name:'Бронзовый', rgb:[255, 0, 153]},
    {slot:3, name:'Бронзовый – Белый', rgb:[232, 153, 55], white:true},
    {slot:6, name:'Оранжевый', rgb:[255, 100, 0]},
    {slot:5, name:'Оранжевый – Белый', rgb:[255, 0, 0]},
    {slot:1, name:'Белый', rgb:[255, 255, 255]},
    {slot:8, name:'Синий', rgb:[24, 58, 255]},
    {slot:7, name:'Синий – Белый', rgb:[24, 58, 255], white:true},
    {slot:10, name:'Зеленый', rgb:[0, 211, 85]},
    {slot:9, name:'Зеленый – Белый', rgb:[0, 211, 85], white:true},
    {slot:12, name:'Сиреневый', rgb:[184, 70, 255]},
    {slot:11, name:'Сиреневый – Белый', rgb:[184, 70, 255], white:true}
];
// Keep physical selectors separate from menu positions. This default uses
// paired solid/white corrections reported on the G30. BMW may encode them
// differently. A local binding always exchanges two positions, never writes
// to the car and never changes the raw selector saved for Back to colour.
const defaults = stock.map(c => c.slot);
function stockOrder(order) {
    return Array.isArray(order) && order.length === defaults.length &&
        defaults.every(n => order.includes(n)) && order[4] === 1 ? order : defaults;
}
function stockNumber(raw, order) {
    return stockOrder(order).indexOf(raw === 2 ? 1 : raw) + 1 || null;
}
function stockSlot(i, current, order) {
    if (!Number.isInteger(i) || i < 0 || i >= stock.length) return null;
    const slot = stockOrder(order)[i];
    return slot === 1 && current === 2 ? 2 : slot;
}
function bindStock(order, raw, position) {
    const src = stockNumber(raw, order);
    if (!src || src === 5 || !Number.isInteger(position) || position < 1 ||
        position > stock.length || position === 5) return null;
    const next = stockOrder(order).slice();
    next[src - 1] = next[position - 1];
    next[position - 1] = raw;
    return next;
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

// The front dash strip and both front door trims meet in the driver's
// field of view. Leave no footwell, tray or rear write between them when
// the BDC cannot stage a common start. Never reorder a broadcast or line.
const trim = [17, 2, 8, 1, 7, 5, 11, 4, 10, 14, 13, 19];
function orderTrim(items) {
    const rank = it => !it.nad ? -2 : trim.indexOf(it.nad);
    items.sort((a,b) => rank(a) - rank(b));
}
module.exports = { stock, stockNumber, stockSlot, bindStock, matches, pairs, petrol, pageSize, pairIndex, accents, make, colour, orderTrim };
