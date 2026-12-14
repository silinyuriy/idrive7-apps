// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * looks.js - saved looks: up to 8 places, each the whole cabin as it was saved: the scene (effect, colours, how bright,
 * speed, or the car's own colour), every region's own colour, and the drive mode colours (on or off and the three
 * colours). Kept in the app's settings ('looks'). Putting a look on is the same writes as picking those colours by
 * hand: nothing new goes to the car.
 *
 *   clean(raw) -> [look | null x MAX]      of(name, scene, regions, modes) -> look      same(look, scene, regions, modes)
 *   colours(look) -> up to 4 rgb, the colours it shows      press(text, key) -> the name with one key pressed
 * Node 8: no optional chaining, no object spread, no class fields.
 */
const MAX = 8, NAME_MAX = 16;
const KINDS = ['solid', 'breathing', 'rainbow', 'wave', 'fade'];
const MODES = ['comfort', 'sport', 'eco'];
const isNum = (x) => typeof x === 'number' && isFinite(x);

const rgbOf = (c) => (Array.isArray(c) && c.length === 3 && c.every(isNum) ? c.map((x) => Math.max(0, Math.min(255, Math.round(x)))) : null);
const lightOf = (p) => (p && rgbOf(p.rgb) && isNum(p.bright) ? { rgb: rgbOf(p.rgb), bright: Math.max(0, Math.min(100, Math.round(p.bright))) } : null);
/** A name as typed: printable, single spaces, at most NAME_MAX long. */
const nameOf = (s) => String(s == null ? '' : s).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, NAME_MAX);

function sceneOf(s) {
    if (!s || typeof s !== 'object') return null;
    const up = lightOf(s.upper), lo = lightOf(s.lower) || up;
    if (!up) return null;
    const out = { kind: KINDS.indexOf(s.kind) >= 0 ? s.kind : 'solid', upper: up, lower: lo, speed: [1, 2, 3].indexOf(s.speed) >= 0 ? s.speed : 2, own: !!s.own };
    if (s.g30 === true && out.kind === 'solid') out.g30 = true;
    // Fade through 2 to 5 colours (scenes.js)
    const cs = Array.isArray(s.colours) ? s.colours.map(rgbOf).filter(Boolean).slice(0, FADE_MAX) : [];
    if (cs.length >= 2) out.colours = cs;
    return out;
}

/* ---------- Fade's colours ---------- */
const FADE_MAX = 5;
/** The colours Fade starts with: the colour on now and the next one of the list (palette: [[name, rgb]]). */
function fadeStart(rgb, palette) {
    const first = rgbOf(rgb) || palette[0][1].slice();
    return [first, fadeNext([first], palette)];
}
/** A colour to add: the one after the last in the list that is not in it yet (the list round again if all are). */
function fadeNext(cs, palette) {
    const last = cs[cs.length - 1], at = palette.findIndex((p) => last && p[1].join() === last.join());
    for (let k = 1; k <= palette.length; k++) {
        const c = palette[(at + k + palette.length) % palette.length][1];
        if (!cs.some((q) => q.join() === c.join())) return c.slice();
    }
    return palette[0][1].slice();
}
function regionsOf(r) {
    const out = {};
    if (r && typeof r === 'object') Object.keys(r).forEach((k) => { const l = lightOf(r[k]); if (l && /^[A-Za-z0-9|_-]{1,40}$/.test(k)) out[k] = l; });
    return out;
}
function modesOf(m) {
    const out = { on: !!(m && m.on) };
    MODES.forEach((k) => { const c = m && rgbOf(m[k]); if (c) out[k] = c; });
    return out;
}

/** One look from the cabin as it is now (copies: later changes to the cabin do not change the look). */
function of(name, scene, regions, modes) {
    const s = sceneOf(scene);
    if (!s) return null;
    return { name: nameOf(name) || 'Look', scene: s, regions: regionsOf(regions), modes: modesOf(modes) };
}
/** The saved list as kept, made safe: always MAX places, a place that does not read as a look is empty. */
function clean(raw) {
    const out = [];
    for (let i = 0; i < MAX; i++) {
        const x = Array.isArray(raw) ? raw[i] : null;
        out.push(x && typeof x === 'object' ? of(x.name, x.scene, x.regions, x.modes) : null);
    }
    return out;
}
const key = (l) => JSON.stringify([l.scene.own, l.scene.own ? null : [l.scene.kind, !!l.scene.g30, l.scene.upper, l.scene.lower, l.scene.speed, l.scene.kind === 'fade' ? l.scene.colours || null : null],
    Object.keys(l.regions).sort().map((k) => [k, l.regions[k]]), l.modes.on ? MODES.map((k) => l.modes[k] || null) : false]);
/** Whether the cabin now is this look (the name aside). */
function same(look, scene, regions, modes) {
    const now = of('x', scene, regions, modes);
    return !!(look && now) && key(look) === key(now);
}
/** The colours a look shows, for its tile: the scene's (unless the car's own or Rainbow), then the regions', at most 4. */
function colours(look) {
    const out = [], add = (c) => { if (c && out.length < 4 && !out.some((q) => q.join() === c.join())) out.push(c); };
    if (!look) return out;
    if (!look.scene.own && look.scene.kind === 'fade' && look.scene.colours) look.scene.colours.forEach(add);
    else if (!look.scene.own && look.scene.kind !== 'rainbow') { add(look.scene.upper.rgb); add(look.scene.lower.rgb); }
    Object.keys(look.regions).forEach((k) => add(look.regions[k].rgb));
    return out;
}

/* ---------- the keyboard for a look's name ---------- */
const KEYS = ['1234567890', 'QWERTYUIOP', 'ASDFGHJKL', 'ZXCVBNM-'];
function press(text, k) {
    text = String(text || '');
    if (k === 'delete') return text.slice(0, -1);
    if (k === 'space') return text && text.slice(-1) !== ' ' && text.length < NAME_MAX ? text + ' ' : text;
    return text.length < NAME_MAX ? text + String(k).slice(0, 1) : text;
}

const displayName = (look, index) => look.name === 'Look ' + (index + 1) ? 'Схема ' + (index + 1) : look.name;

module.exports = { displayName, MAX, NAME_MAX, FADE_MAX, KEYS, clean, of, same, colours, press, nameOf, fadeStart, fadeNext };
