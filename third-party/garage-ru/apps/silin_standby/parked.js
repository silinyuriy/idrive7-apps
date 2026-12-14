// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * The parking note (where did I leave the car?): after a real drive Glance shows a Parked here card, and the driver
 * can type a short note on the screen's keyboard (the level, the spot, the street). The Clock shows it above the time
 * until the car drives off again.
 *
 * When the card comes: the drive under way (one that is kept, 50 m and more) has stood still for a few seconds and the
 * car says its ignition is off (VehicleCondition 5 or lower, or 12, drive ended); or the drive ends (3 minutes still,
 * model.js Drives); or Standby stops with a drive under way. A car that never says its condition gets the card when
 * the drive ends. It goes when the car moves again or a new drive starts.
 *
 * The note is kept in standby.json, on this head unit only. It is never written to the log and never sent.
 * Node 8: no optional chaining, no object spread, no class fields.
 */
const MAX = 100;                 // characters in a note
const MIN_KM = 0.05;             // a roll in the car park is no drive (the same as Drives)
const STILL_MS = 5000;           // stood this long with the ignition off: parked
const isNum = (x) => typeof x === 'number' && isFinite(x);

/** The note as typed, made safe to keep and draw: printable characters only, single spaces, at most MAX long. */
function clean(s) {
    return String(s == null ? '' : s).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').replace(/^ /, '').slice(0, MAX);
}
/** The ignition is off (or the drive was just ended by the car): 1 to 5, or 12. */
const engineOff = (cond) => isNum(cond) && (cond <= 5 || cond === 12);

class Parked {
    constructor(saved) {
        this.note = null;            // { start (the drive's start), at (when it stood), km (the drive's distance), text }
        this.dirty = false;
        const s = saved && typeof saved === 'object' ? saved : null;
        if (s && isNum(s.start) && isNum(s.at) && isNum(s.km)) this.note = { start: s.start, at: s.at, km: s.km, text: clean(s.text).trim() };
    }
    /** The drive d stood and the car was left: the card comes (a note already typed for this drive stays). */
    park(d) {
        if (!d || !isNum(d.start) || !(d.km >= MIN_KM)) return;
        if (this.note && this.note.start === d.start) {
            if (this.note.at !== d.end || this.note.km !== d.km) { this.note.at = d.end; this.note.km = d.km; this.dirty = true; }
            return;
        }
        this.note = { start: d.start, at: d.end, km: d.km, text: '' };
        this.dirty = true;
    }
    /** Each clock tick: cur the drive under way (or null), cond the car's condition (or null). */
    feed(t, cur, cond) {
        const n = this.note;
        // the car moved again after it was parked, or another drive began: the note is done
        if (n && cur && (cur.start !== n.start || cur.end > n.at)) { this.note = null; this.dirty = true; }
        if (cur && engineOff(cond) && t - cur.end >= STILL_MS && (!this.note || this.note.start !== cur.start)) this.park(cur);
    }
    /** What the pages draw: { at, km, text } or null. */
    shown() { return this.note ? { at: this.note.at, km: this.note.km, text: this.note.text } : null; }
    /** The driver saved a note (an empty one leaves the card asking). */
    write(text) {
        if (!this.note) return false;
        const t = clean(text).trim();
        if (t !== this.note.text) { this.note.text = t; this.dirty = true; }
        return true;
    }
    /** The driver removed the note: the card goes until the next drive. */
    remove() { if (this.note) { this.note = null; this.dirty = true; } }
    toJSON() { return this.note; }
}

/* ---------- the keyboard's text: one key at a time ---------- */
const KEYS = ['1234567890-', 'ЙЦУКЕНГШЩЗХЪ', 'ФЫВАПРОЛДЖЭЁ', 'ЯЧСМИТЬБЮ'];
const LATIN = ['1234567890-', 'QWERTYUIOP', 'ASDFGHJKL', 'ZXCVBNM'];
/** text with one key pressed: a character, 'space' or 'delete'. */
function press(text, key) {
    text = String(text || '');
    if (key === 'delete') return text.slice(0, -1);
    if (key === 'space') return text && text.slice(-1) !== ' ' && text.length < MAX ? text + ' ' : text;
    return text.length < MAX ? text + String(key).slice(0, 1) : text;
}

module.exports = { Parked, press, clean, engineOff, KEYS, LATIN, MAX, MIN_KM, STILL_MS };
