// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
// The drive mode table (modeClass) is adapted from idrive7-apps apps/live_adjustments/auto.js (flapFor),
// MIT, Copyright (c) 2026 cauliflowermossgrape; see NOTICE.
'use strict';
/**
 * Exhaust's flap automation (owner, 2026-11-26 18:02, I13): AUTO runs an ordered list of rules, the top one that
 * holds wins, each rule has its own switch. A rule is
 *
 *   when <engine speed | speed | load | gear | drive mode | coolant temp | time of day | exhaust temp>
 *        is above / below <value> (drive mode: is <Sport | Comfort | Eco Pro>, time of day: from .. to ..)
 *   [and <a second condition>]
 *   then the flap OPEN / CLOSE / CAR DECIDES   [on both flaps, or the left or right one, on a car with two]
 *
 * Every number has hysteresis: "above 3 000 rpm" turns on above 3 000 and off only below 2 500, so the flap does not
 * flap at the edge. No rule holding hands the flap to the car. A value the car does not report (yet) never holds.
 *
 * Node 8: no optional chaining, no object spread, no class fields.
 */

/** The conditions, their units, the stepper (min, max, step) and the hysteresis each number gets. */
const KINDS = {
    rpm: { label: 'Engine speed', unit: 'rpm', min: 1000, max: 8000,   // up to an S58's and S63's 7 200 (F68)
        step: 250, hyst: 500, def: 3000 },
    speed: { label: 'Speed', unit: 'km/h', min: 5, max: 250, step: 5, hyst: 10, def: 40, conv: 'speed', istep: 5 },
    load: { label: 'Load', unit: '%', min: 10, max: 100, step: 5, hyst: 10, def: 80 },
    gear: { label: 'Gear', unit: '', min: 1, max: 8, step: 1, hyst: 0, def: 3 },
    mode: { label: 'Drive mode', choices: [['sport', 'Sport'], ['comfort', 'Comfort'], ['eco', 'Eco Pro']], def: 'sport' },
    coolant: { label: 'Coolant temp', unit: '°C', min: 20, max: 110, step: 5, hyst: 5, def: 50, conv: 'temp', istep: 10 },
    time: { label: 'Time of day', min: 0, max: 1410, step: 30, def: [22 * 60, 6 * 60] },
    egt: { label: 'Exhaust temp', unit: '°C', min: 100, max: 900, step: 25, hyst: 30, def: 400, conv: 'temp', istep: 50 },
};
const KIND_ORDER = ['rpm', 'speed', 'load', 'gear', 'mode', 'coolant', 'time', 'egt'];
const ACTIONS = ['OPEN', 'CLOSED', 'OEM'];
const ACTION_WORD = { OPEN: 'OPEN', CLOSED: 'CLOSE', OEM: 'CAR' };

const { modeClass } = (function () { try { return require('./garage_drivemode'); } catch (e) { return require('../../lib/drivemode'); } })();
const MODE_NAME = { sport: 'Sport', comfort: 'Comfort', eco: 'Eco Pro' };
// every driving mode the car names, in words (as Live Data shows them): Sport, Sport plus and Sport individual are all Sport
const MODE_WORDS = {
    1: 'Sport', 2: 'Sport plus', 3: 'Sport individual', 4: 'Comfort', 5: 'Comfort plus', 6: 'Comfort individual', 7: 'Eco Pro',
    8: 'Eco Pro plus', 9: 'Eco Pro individual', 10: 'Adaptive', 15: 'Sport', 16: 'Sport individual', 17: 'Hybrid', 18: 'Hybrid Eco',
    19: 'Hybrid comfort', 20: 'Electric', 21: 'Electric individual', 23: 'Sport plus', 28: 'XtraBoost',
};
const MODE_NUMBER = {
    SPORT_DYNAMIC: 1, SPORT_EXPERT: 2, SPORT_INDIVIDUAL: 3, COMFORT: 4, COMFORT_PLUS: 5, COMFORT_INDIVIDUAL: 6, ECO_PRO_EFFICIENT: 7,
    ECO_PRO_PLUS: 8, ECO_PRO_INDIVIDUAL: 9, ADAPTIVE: 10, PHEV_SPORT_STANDARD: 15, PHEV_SPORT_INDIVIDUAL: 16, PHEV_HYBRID_STANDARD: 17,
    PHEV_HYBRID_ECO: 18, PHEV_HYBRID_COMFORT: 19, PHEV_ELECTRIC_STANDARD: 20, PHEV_ELECTRIC_INDIVIDUAL: 21, PHEV_SPORT_PLUS: 23, BOOST: 28,
};
/** The mode the car reports, in words: "Sport plus"; a value this app does not know as "unknown (what the car sent)". */
function modeWords(raw) {
    if (raw === undefined || raw === null || raw === '') return null;
    const n = /^\d+$/.test(String(raw).trim()) ? Number(raw) : MODE_NUMBER[String(raw).toUpperCase()];
    if (n !== undefined && MODE_WORDS[n]) return MODE_WORDS[n];
    const cls = modeClass(raw);
    return cls ? MODE_NAME[cls] + ' (' + raw + ')' : 'unknown (' + raw + ')';
}

const thousands = (n) => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');

/*
 * The shared Units choice (lib/units.js of(), view.js sets it each frame, T52). Rule values stay metric (km/h, °C);
 * only the words and the stepper convert. conv in KINDS names the converter: speed (mph) or temp (°F, a difference
 * without the +32); istep is the stepper's step in mph or °F.
 */
let UNIT = null;
/** Sets the Units converters (an of() object, or null for Metric). */
function setUnits(u) { UNIT = u && u.temp ? u : null; }
const converts = (k) => !!(UNIT && k && k.conv && (k.conv === 'temp' ? UNIT.imperial : UNIT.miles));
/** A metric value of kind k on the screen (not rounded). */
const toShown = (k, v) => (converts(k) ? UNIT[k.conv](v) : v);
/** A difference (hysteresis) of kind k on the screen. */
const deltaShown = (k, v) => (converts(k) ? (k.conv === 'temp' ? UNIT.dtemp(v) : UNIT[k.conv](v)) : v);
/** A shown value of kind k back to metric (the converters are linear, so two points invert them). */
function fromShown(k, d) {
    if (!converts(k)) return d;
    const f = UNIT[k.conv], a = f(0);
    return (d - a) / (f(1) - a);
}
/** The unit of kind k on the screen: "mph", "°F", or the kind's own. */
const unitOf = (k) => (converts(k) ? (k.conv === 'temp' ? UNIT.tempU : UNIT.speedU) : (k && k.unit) || '');
/** A number of kind k in words with its unit: "40 mph", "122 °F", "3 000 rpm". delta: a difference (hysteresis). */
function amountText(kind, v, delta) {
    const k = KINDS[kind], u = unitOf(k);
    return thousands(delta ? deltaShown(k, v) : toShown(k, v)) + (u ? ' ' + u : '');
}
const hhmm = (m) => ('0' + Math.floor(m / 60) % 24).slice(-2) + ':' + ('0' + (m % 60)).slice(-2);
/** A condition's value in words: "3 000 rpm", "50 °C", "22:00 to 06:00", "Sport". */
function valueText(c) {
    const k = KINDS[c.kind];
    if (c.kind === 'mode') return MODE_NAME[c.value] || String(c.value);
    if (c.kind === 'time') return hhmm(c.value[0]) + ' to ' + hhmm(c.value[1]);
    if (c.kind === 'gear') return ['', '1st', '2nd', '3rd'][c.value] || c.value + 'th';
    return amountText(c.kind, c.value);
}
/** The hysteresis of a condition: its own, else its kind's. */
const hystOf = (c) => (c.hyst != null ? c.hyst : (KINDS[c.kind] && KINDS[c.kind].hyst) || 0);
/** "above 3 000 rpm", "coolant below 50 °C", "in Sport", "from 22:00 to 06:00", "in 3rd gear or higher". */
function condText(c, withKind) {
    if (c.kind === 'mode') return 'in ' + valueText(c);
    if (c.kind === 'time') return 'from ' + valueText(c);
    if (c.kind === 'gear') return c.op === 'above' ? 'above ' + valueText(c) + ' gear' : 'below ' + valueText(c) + ' gear';
    const name = { rpm: '', speed: '', load: 'when the load is', coolant: 'while the coolant is', egt: 'while the exhaust is' }[c.kind];
    return (withKind && name ? name + ' ' : '') + c.op + ' ' + valueText(c);
}
/** The line under a rule's name: "Open above 3 000 rpm, back below 2 500". */
function describe(r) {
    const a = { OPEN: 'Open', CLOSED: 'Close', OEM: 'Car decides' }[r.action];
    const c = r.when, h = hystOf(c);
    let s = a + ' ' + condText(c, true);
    if (h && (c.op === 'above' || c.op === 'below')) s += ', back ' + (c.op === 'above' ? 'below ' : 'above ') + thousands(toShown(KINDS[c.kind], c.op === 'above' ? c.value - h : c.value + h));
    if (r.and) s += ', and ' + condText(r.and, true);
    if (r.flap && r.flap !== 'both') s += ' (' + r.flap + ' flap)';
    return s;
}
/** A short name for a new rule: "Above 3 000 rpm", "Coolant below 50 °C", "Sport mode", "22:00 to 06:00". */
function autoName(r) {
    const c = r.when;
    if (c.kind === 'mode') return MODE_NAME[c.value] + ' mode';
    if (c.kind === 'time') return valueText(c);
    const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
    const pre = { rpm: '', speed: '', load: 'Load ', gear: '', coolant: 'Coolant ', egt: 'Exhaust ' }[c.kind];
    if (c.kind === 'gear') return cap(c.op) + ' ' + valueText(c) + ' gear';
    return pre ? pre + c.op + ' ' + valueText(c) : cap(c.op) + ' ' + valueText(c);
}

/** The rules a new install starts with (all as the owner's design; the Night and Town rules off). */
function defaults() {
    return [
        { id: 1, name: 'Quiet start', on: true, action: 'CLOSED', when: { kind: 'coolant', op: 'below', value: 50 } },
        { id: 2, name: 'Above 3 000 rpm', on: true, action: 'OPEN', when: { kind: 'rpm', op: 'above', value: 3000 } },
        { id: 3, name: 'Full throttle', on: true, action: 'OPEN', when: { kind: 'load', op: 'above', value: 80 } },
        { id: 4, name: 'Sport mode', on: true, action: 'OPEN', when: { kind: 'mode', op: 'is', value: 'sport' } },
        { id: 5, name: 'Night', on: false, action: 'CLOSED', when: { kind: 'time', op: 'between', value: [22 * 60, 6 * 60] } },
        { id: 6, name: 'Town speed', on: false, action: 'CLOSED', when: { kind: 'speed', op: 'below', value: 40 } },
    ];
}

/** A plug-in hybrid's own driving mode number (15 to 28, lib/drivemode.js): the car is a plug-in hybrid. */
function isPhevMode(raw) {
    const n = Number(raw);
    if (String(raw).trim() !== '' && !isNaN(n)) return n >= 15 && n <= 28 && MODE_WORDS[n] !== undefined;
    return /^PHEV_/.test(String(raw).toUpperCase());
}
/**
 * The rule a plug-in hybrid gets once (T331, I197): in its Eco and Electric modes (Hybrid Eco, Electric, Electric
 * individual) the flap closed. Its Sport modes (Sport, Sport individual, Sport plus, XtraBoost) already open it with
 * Sport mode; Hybrid and Hybrid comfort leave it to the car. Added switched off: the driver turns it on.
 */
function hybridRule(id) {
    return { id: id, name: 'Electric modes', on: false, action: 'CLOSED', when: { kind: 'mode', op: 'is', value: 'eco' } };
}

/** The value of a condition's kind from the live values (vals: { rpm, speed, load, gear, mode, coolant, minutes, egt }). */
function valueOf(kind, vals) {
    const v = kind === 'time' ? vals.minutes : vals[kind];
    return v === undefined || v === null || (typeof v === 'number' && !isFinite(v)) ? null : v;
}
/**
 * Does condition c hold for the value v, given that it held last time (was)? Numbers turn on past the value and off
 * only past the value minus (above) or plus (below) the hysteresis. An unknown value never holds.
 */
function holds(c, v, was) {
    if (v === null || v === undefined) return false;
    if (c.kind === 'mode') return modeClass(v) === c.value;
    if (c.kind === 'time') {
        const a = c.value[0], b = c.value[1];
        return a <= b ? v >= a && v < b : v >= a || v < b;       // 22:00 to 06:00 runs over midnight
    }
    const h = was ? hystOf(c) : 0;
    if (c.op === 'above') return v > c.value - h;
    if (c.op === 'below') return v < c.value + h;
    return false;
}

/**
 * The rules and what holds now. tick(vals) works out every rule (each condition keeps its own latch for the
 * hysteresis); pick(side) is then the top rule that is switched on, holds and applies to that flap.
 */
class Rules {
    constructor(list) { this.set(list || defaults()); }
    set(list) {
        this.list = list;
        this.latch = new Map();     // 'id|0' / 'id|1' -> held last time
        this.held = new Set();      // rule ids that hold now
    }
    tick(vals) {
        const held = new Set();
        this.list.forEach((r) => {
            const keys = [r.id + '|0', r.id + '|1'];
            if (!r.on) { this.latch.delete(keys[0]); this.latch.delete(keys[1]); return; }
            const a = holds(r.when, valueOf(r.when.kind, vals), !!this.latch.get(keys[0]));
            this.latch.set(keys[0], a);
            let b = true;
            if (r.and) { b = holds(r.and, valueOf(r.and.kind, vals), !!this.latch.get(keys[1])); this.latch.set(keys[1], b); }
            if (a && b) held.add(r.id);
        });
        this.held = held;
        return held;
    }
    /** The rule that decides a flap ('both', 'left' or 'right'), or null: no rule holds, the car decides. */
    pick(side) {
        for (let i = 0; i < this.list.length; i++) {
            const r = this.list[i];
            if (!r.on || !this.held.has(r.id)) continue;
            if (side && side !== 'both' && r.flap && r.flap !== 'both' && r.flap !== side) continue;
            return r;
        }
        return null;
    }
    /** The next free id. */
    nextId() { return this.list.reduce((m, r) => Math.max(m, r.id), 0) + 1; }
    /** The kinds the rules use (the values main.js must keep fresh). */
    kinds() {
        const k = {};
        this.list.forEach((r) => { if (r.on) { k[r.when.kind] = true; if (r.and) k[r.and.kind] = true; } });
        return k;
    }
    /**
     * The engine unit's values (main.js keys) the switched-on rules need that no broadcast carries: load and exhaust
     * temperature. Read in the background too while a flap is in AUTO (D25, F34); the rest come from broadcasts.
     */
    diagKeys() {
        const k = this.kinds();
        return Object.keys(DIAG_KEY).filter((x) => k[x]).map((x) => DIAG_KEY[x]);
    }
}
/** A rule kind -> the engine unit value that feeds it (main.js reads these 22 <DID>, everything else is a broadcast). */
const DIAG_KEY = { load: 'engLoad', egt: 'egt' };

/** A rule as the dialog edits it: a copy, with defaults filled in. */
function draft(r) {
    const d = r ? JSON.parse(JSON.stringify(r)) : { id: null, name: '', on: true, action: 'OPEN', when: { kind: 'rpm', op: 'above', value: 3000 } };
    d.flap = d.flap || 'both';
    return d;
}
/** A condition of a new kind, at that kind's default. */
function condFor(kind, old) {
    const k = KINDS[kind];
    if (kind === 'mode') return { kind: kind, op: 'is', value: k.def };
    if (kind === 'time') return { kind: kind, op: 'between', value: k.def.slice() };
    return { kind: kind, op: old && (old.op === 'above' || old.op === 'below') ? old.op : 'above', value: k.def };
}
/** One stepper step for a condition (dir 1 up, -1 down); for time, part 0 is the start, 1 the end. */
function stepCond(c, dir, part) {
    const k = KINDS[c.kind];
    if (c.kind === 'mode') {
        const ch = k.choices.map((x) => x[0]), i = ch.indexOf(c.value);
        c.value = ch[(i + dir + ch.length) % ch.length];
    } else if (c.kind === 'time') {
        const v = c.value.slice();
        v[part || 0] = (v[part || 0] + dir * k.step + 1440) % 1440;
        c.value = v;
    } else {
        // on the grid of the step as shown (km/h or mph, °C or °F), from the whole value as shown, so a step down and up
        // comes back to the same value; stored metric, not rounded, so the screen shows the whole mph or °F stepped to
        const imp = converts(k), st = imp ? k.istep : k.step, d = Math.round(toShown(k, c.value));
        const next = dir > 0 ? Math.floor(d / st) * st + st : Math.ceil(d / st) * st - st;
        const m = Math.max(k.min, Math.min(k.max, fromShown(k, next)));
        c.value = imp ? Math.round(m * 1e6) / 1e6 : m;
    }
    return c;
}

module.exports = { isPhevMode, hybridRule, KINDS, KIND_ORDER, DIAG_KEY, ACTIONS, ACTION_WORD, MODE_NAME, modeClass, modeWords, holds, valueOf, valueText, condText, describe,
    autoName, defaults, Rules, draft, condFor, stepCond, hystOf, thousands, hhmm, setUnits, amountText };
