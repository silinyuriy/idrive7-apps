// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * live.js - the one rule of every Paget96 Garage app for values read from the car's units (T51): a value keeps
 * coming even when a read is missed, an old value is marked old and then dropped, a unit that went quiet is asked
 * again, and what a quiet unit did not answer is never taken as "this car does not have it".
 *
 *   const Live = require('./garage_live');
 *   const vals = new Live.Values();          // { oldMs, goneMs }
 *   vals.put(name, value, t)                 // a reading at t (ms)
 *   vals.get(name, t)                        // the last value until it is gone (goneMs), then null
 *   vals.state(name, t)                      // 'fresh', 'old', 'gone' or 'none'
 *   vals.old(t)                              // { name: true } for every value shown as old now
 *
 *   const units = new Live.Units();          // { quietMs, reaskMs }
 *   units.asked(addr, t, reply)              // every request and its reply (null or undefined: no answer)
 *   units.answering(addr, t)                 // it answered (a value or a refusal) within quietMs
 *   units.quiet(addr, t)                     // it answered before, and nothing since quietMs while it was asked
 *   units.quietList(t)                       // the quiet units, as addresses
 *   units.due(addr, t)                       // a quiet unit: true once every reaskMs (ask it again, one probe)
 *   Live.unitName(addr)                      // 'the engine unit (DME)'
 *
 * The times: a value read again within oldMs is shown as it is (a missed read or two never blanks a gauge); after
 * oldMs it is shown dim and marked OLD; after goneMs it is dropped (a dash, never a number the car no longer gives).
 * A unit is quiet after quietMs without any answer while it was asked; a refusal (7F) is an answer. Node 8.
 */

const OLD_MS = 4000;          // a value only asked on its own comes every 3 s (Datalog dme.js): not old yet
const GONE_MS = 15000;
const QUIET_MS = 4000;
const REASK_MS = 5000;

const isNum = (x) => typeof x === 'number' && isFinite(x);

class Values {
    constructor(opts) {
        const o = opts || {};
        this.oldMs = isNum(o.oldMs) ? o.oldMs : OLD_MS;
        this.goneMs = isNum(o.goneMs) ? o.goneMs : GONE_MS;
        this.v = {};
        this.at = {};
    }
    /** A reading of name at t. A value that is not a number is not a reading. */
    put(name, value, t) {
        if (!isNum(value)) return;
        this.v[name] = value;
        this.at[name] = t;
    }
    /** How long ago name was read (ms), or null if never. */
    age(name, t) { return isNum(this.at[name]) ? Math.max(0, t - this.at[name]) : null; }
    state(name, t) {
        const a = this.age(name, t);
        if (a == null) return 'none';
        return a >= this.goneMs ? 'gone' : a >= this.oldMs ? 'old' : 'fresh';
    }
    /** The last value while it is fresh or old; null once it is gone or was never read. */
    get(name, t) {
        const s = this.state(name, t);
        return s === 'fresh' || s === 'old' ? this.v[name] : null;
    }
    /** { name: true } for every value that is old now (shown dim, marked OLD). */
    old(t) {
        const out = {};
        Object.keys(this.at).forEach((k) => { if (this.state(k, t) === 'old') out[k] = true; });
        return out;
    }
    /** Forgets everything (the demo came, the car changed). */
    clear() { this.v = {}; this.at = {}; }
}

class Units {
    constructor(opts) {
        const o = opts || {};
        this.quietMs = isNum(o.quietMs) ? o.quietMs : QUIET_MS;
        this.reaskMs = isNum(o.reaskMs) ? o.reaskMs : REASK_MS;
        this.u = {};        // addr -> { answer: t of the last answer, ask: t of the first unanswered ask since, probe: t }
    }
    _of(addr) { return this.u[addr] || (this.u[addr] = { answer: null, ask: null, probe: null }); }
    /** A request to addr at t and its reply: an array (a value or a refusal) is an answer, anything else is none. */
    asked(addr, t, reply) {
        const s = this._of(addr);
        if (Array.isArray(reply) && reply.length) { s.answer = t; s.ask = null; s.probe = null; }
        else if (s.ask == null) s.ask = t;
    }
    /** addr answered within quietMs (so a value it left out is really not there). */
    answering(addr, t) { const s = this.u[addr]; return !!(s && isNum(s.answer) && t - s.answer < this.quietMs); }
    /** addr answered before and has been asked for quietMs since without an answer. */
    quiet(addr, t) {
        const s = this.u[addr];
        return !!(s && isNum(s.answer) && isNum(s.ask) && t - s.ask >= this.quietMs);
    }
    quietList(t) { return Object.keys(this.u).map(Number).filter((a) => this.quiet(a, t)); }
    /** A quiet unit is asked again with one probe every reaskMs, not with every read (each would wait its timeout). */
    due(addr, t) {
        if (!this.quiet(addr, t)) return true;
        const s = this.u[addr];
        if (isNum(s.probe) && t - s.probe < this.reaskMs) return false;
        s.probe = t;
        return true;
    }
}

/** The units Garage reads from, in plain words. */
const NAMES = {
    0x12: 'the engine unit (DME)', 0x13: 'the second engine unit (DME 2, bank 2)', 0x60: 'the instrument cluster',
};
function unitName(addr) {
    return NAMES[addr] || 'the unit at 0x' + ('0' + (Number(addr) || 0).toString(16).toUpperCase()).slice(-2);
}

module.exports = { Values, Units, unitName, OLD_MS, GONE_MS, QUIET_MS, REASK_MS };
