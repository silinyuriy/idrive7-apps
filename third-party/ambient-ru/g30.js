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

// One write sets one visible colour. Keep both channels increasing,
// including near 1% where brightness alone has very coarse resolution.
// Ease lightly at the ends to reduce the biggest mid-fade contrast jump.
function ramp(half) {
    let previous = 0, lastRed = 0;
    return Array.from({ length: half + 1 }, (_, i) => {
        // The largest visible jump was the first one above minimum.
        // Put more samples there while keeping the peak and floor fixed.
        const t = i / half;
        const x = half < 16 ? t : t - 0.96 * t * Math.pow(1-t,5);
        const lightness = 0.015 + 0.985 * (0.89 * x + 0.11 * (1 - Math.cos(Math.PI * x)) / 2);
        const y = lightness <= 0.08 ? lightness / 9.033 : Math.pow((lightness + 0.16) / 1.16, 3);
        const base = Math.round(254 * Math.pow(y, 0.28));
        // Resolve integer ties on the dense curves without dwelling at
        // the floor or making either channel go backwards. Keep the two
        // endpoints identical when the link changes speed.
        const percent = Math.max(previous + 1, Math.round(25400 * y / base));
        const red = i === 0 ? 42 : Math.max(lastRed + 1, Math.round(25400 * y / percent));
        previous = percent;
        lastRed = red;
        return { red, level: percent / 100 };
    });
}
const ramps = { 10: ramp(10), 12: ramp(12), 16: ramp(16), 24: ramp(24), 32: ramp(32), 48: ramp(48) };

function pulse(previous, now, doors) {
    const half = previous && previous.half || 16;
    const phase = previous && previous.phase != null ? (previous.phase + 1) % (half * 2) : 0;
    const point = ramps[half][Math.abs(half - phase)];
    return { phase, half, sent: now, next: now + (doors > 1 ? 260 : 40), pause: 10,
        latency: previous && previous.latency, level: point.level, red: point.red,
        plateau: phase === 0 || phase === half };
}

// Called only after a matching reply. Choose a denser ramp on fast links.
// The ends are identical across ramps, so only change sampling there.
// With several open doors all strips share one serial transport.
function ackPulse(p, now, doors) {
    const ms = Math.max(0, now - p.sent);
    p.latency = p.latency == null ? ms : (3 * p.latency + ms) / 4;
    if (!p.plateau) return;
    const half = doors > 1 ? 10 : p.latency <= 40 ? 48 : p.latency <= 75 ? 32 :
        p.latency <= 125 ? 24 : p.latency <= 260 ? 16 : 12;
    if (p.phase) p.phase = half;
    p.half = half;
}

// The front dash strip and both front door trims meet in the driver's
// field of view. Leave no footwell, tray or rear write between them when
// the BDC cannot stage a common start. Never reorder a broadcast or line.
const trim = [17, 2, 8, 1, 7, 5, 11, 4, 10, 14, 13, 19];
function orderTrim(items) {
    const rank = it => !it.nad ? -2 : trim.indexOf(it.nad);
    items.sort((a,b) => rank(a) - rank(b));
}
module.exports = { stock, stockNumber, stockSlot, bindStock, matches, pairs, petrol, pageSize, pairIndex, accents, make, colour, pulse, ackPulse, orderTrim };
