'use strict';
// Built-ins are separate from looks.json. Resolve the whole-cabin dot numbers in
// exactly the order shown on screen, before the writer sorts lights by position.
const L = require('./looks');
const AMBER = [255, 179, 0], PLUM = [112, 41, 99], PETROL = [0, 95, 102];
const extras = [AMBER, PLUM, PETROL];
const labels = ['Янтарный', 'Сливовый', 'Petrol'];
const schemes = [
    { name: 'Янтарный / Синий', line: AMBER, rest: [0, 0, 255] },
    { name: 'Красный / Petrol', line: [255, 0, 0], rest: PETROL },
    { name: 'Янтарный / Сливовый', line: AMBER, rest: PLUM },
    { name: 'Полярная ночь', line: [70, 255, 210], rest: [53, 21, 120] },
    { name: 'Коньяк', line: [255, 121, 44], rest: [97, 12, 50] },
    { name: 'Золото / Изумруд', line: [255, 215, 0], rest: [0, 122, 77] }
];
const accents = [3, 6, 9, 12, 15, 16, 18];
const isLine = n => accents.indexOf(n) >= 0;
function layout(lights) {
    if (!lights || lights.length !== 19 || lights.some(l => !l || l.blind ||
        (l.bus !== 0 && l.bus !== 1) || !Number.isInteger(l.nad) || l.nad < 1 || l.nad > 26)) return null;
    const ids = lights.map(L.lightId);
    return new Set(ids).size === 19 ? ids.join('/') : null;
}
function make(index, lights, current) {
    if (!Number.isInteger(index) || !schemes[index] || !layout(lights)) return null;
    const pair = schemes[index], old = L.cleanLook(current);
    const bright = old.color ? old.color.bright : 80;
    const look = {color: {rgb: pair.rest, bright}, lights: {}, power: old.power};
    for (const n of accents) look.lights[L.lightId(lights[n - 1])] = {rgb: pair.line, bright};
    return L.cleanLook(look);
}
// Keep neighbours together on the confirmed G30 layout. The previous depth
// ordering could put footwells and the opposite dash between a strip and its
// adjoining door. Never increase the write set or address a new module.
const g30 = [15,13,12,18,17,16,8,6,5,11,10,9,1,29,23,21,22,19,3];
const front = [3,15,16,18,9,6,12];
function lineFirst(items) {
    if (items.length !== g30.length || items.some(it => {
        const l = it.lights[0];
        return l.bus !== 0 || l.blind || g30[l.nad - 1] !== l.loc;
    })) return items;
    const byId = new Map(items.map(it => [it.nad, it]));
    if (byId.size !== g30.length || !front.every(n => byId.has(n))) return items;
    return front.map(n => byId.get(n)).concat(items.filter(it => !isLine(it.nad)));
}
module.exports = { extras, labels, schemes, isLine, layout, make, lineFirst };
