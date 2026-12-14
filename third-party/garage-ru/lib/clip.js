// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * clip.js - the last minute of driving, kept in memory and saved when something happens (T58, I48). Off by default:
 * while it is off nothing is kept and a sample costs one call and one test.
 *
 *   const Clip = require('./garage_clip');
 *   const rec = new Clip.Recorder({ store, on: () => bool, channels, hz, seconds, postMs, trigger });
 *   rec.feed(tMs, v)             every sample (v: { speed, rpm, gLong, gLat, ... }); a hard event saves a clip
 *   rec.event(tMs, reason)       an event found elsewhere (a new fault code): saved the same way
 *   rec.pending                  null, or { at, reason, due } while the seconds after the event are still recorded
 *
 *   const ring = new Clip.Ring(channels, hz, seconds)   fixed arrays, made once; push() writes in place
 *   const store = new Clip.Store({ file, keep, log })   the saved clips (oldest first), at most keep
 *   Clip.peaks(clip)             { speed, rpm, brake, g, boost }: the clip's highest values (brake: the hardest, in g)
 *   Clip.at(clip, name, s)       the value of a channel s seconds into the clip (null where the car sent none)
 *
 * The ring is preallocated typed arrays (a Float64Array of times, a Float32Array per channel); a missing value is
 * kept as NaN. Only saving allocates (the clip as plain arrays, JSON). Node 8.
 */
const fs = require('fs');

const CHANNELS = ['speed', 'rpm', 'gLong', 'gLat', 'boost', 'torque', 'pedal', 'gear', 'oil', 'coolant'];
const HZ = 10, SECONDS = 60;
const KEEP = 10;              // clips kept in the file
const POST_MS = 5000;         // recorded after the event, so the clip shows how it ended
const BRAKE_G = 0.8;          // a hard brake: decelerating at 0.8 g or more
const HIGH_G = 1.0;           // a large g: 1 g or more, any direction
const COOL_MS = 30000;        // one clip per event: the same kind of event within 30 s is the same one
const MIN_KMH = 30;           // a hard brake counts from this speed: below it a jolt is no hard brake

class Ring {
    constructor(channels, hz, seconds) {
        this.names = (channels || CHANNELS).slice();
        this.hz = hz || HZ;
        this.cap = Math.max(2, Math.round(this.hz * (seconds || SECONDS)));
        this.stepMs = 1000 / this.hz;
        this.t = new Float64Array(this.cap);
        this.ch = this.names.map(() => new Float32Array(this.cap));
        this.head = 0;          // the next slot written
        this.n = 0;             // slots filled
        this.lastT = -Infinity;
    }

    /** A sample at t (ms). Kept at most hz times a second; true when it was written. Writes in place, allocates nothing. */
    push(t, v) {
        if (t - this.lastT < this.stepMs - 1) return false;
        this.lastT = t;
        const h = this.head, names = this.names, ch = this.ch;
        this.t[h] = t;
        for (let i = 0; i < names.length; i++) {
            const x = v[names[i]];
            ch[i][h] = typeof x === 'number' && isFinite(x) ? x : NaN;
        }
        this.head = h + 1 === this.cap ? 0 : h + 1;
        if (this.n < this.cap) this.n++;
        return true;
    }

    /** The slot of the k-th oldest sample. */
    slot(k) { return (this.head - this.n + k + this.cap) % this.cap; }

    clear() { this.head = 0; this.n = 0; this.lastT = -Infinity; }

    /** The samples kept, oldest first, as a clip: { start, step, t: [ms from start], ch: { name: [value or null] } }. */
    snapshot() {
        const out = { start: null, step: Math.round(this.stepMs), t: [], ch: {} };
        this.names.forEach((nm) => { out.ch[nm] = []; });
        if (!this.n) return out;
        const t0 = this.t[this.slot(0)];
        out.start = Math.round(t0);
        for (let k = 0; k < this.n; k++) {
            const s = this.slot(k);
            out.t.push(Math.round(this.t[s] - t0));
            for (let i = 0; i < this.names.length; i++) {
                const x = this.ch[i][s];
                out.ch[this.names[i]].push(x === x ? Math.round(x * 1000) / 1000 : null);
            }
        }
        return out;
    }
}

/** The hard events Datalog can see in the values it already has: a hard brake, a large g. */
class Trigger {
    constructor(o) {
        o = o || {};
        this.brake = o.brake || BRAKE_G;
        this.g = o.g || HIGH_G;
        this.coolMs = o.coolMs || COOL_MS;
        this.last = -Infinity;
        this.prev = null;      // the sample before: its event and time
    }
    /**
     * The event at this sample ('hard brake', 'high g') or null. It counts only when the sample before (at most 500 ms
     * old) showed the same, so one bump in the road saves nothing (F371), and a hard brake only above 30 km/h when the
     * speed is known.
     */
    check(t, v) {
        const gl = v.gLong, ga = v.gLat, sp = v.speed;
        const lon = typeof gl === 'number' && isFinite(gl) ? gl : 0, lat = typeof ga === 'number' && isFinite(ga) ? ga : 0;
        let why = null;
        if (lon <= -this.brake) why = typeof sp === 'number' && isFinite(sp) && sp < MIN_KMH ? null : 'hard brake';
        else if (lon * lon + lat * lat >= this.g * this.g) why = 'high g';
        const prev = this.prev;
        this.prev = why ? { why: why, t: t } : null;
        if (!why || !prev || prev.why !== why || t - prev.t > 500) return null;
        if (t - this.last < this.coolMs) return null;
        this.last = t;
        return why;
    }
}

class Store {
    constructor(o) {
        this.o = o || {};
        this.file = this.o.file || null;
        this.keep = this.o.keep || KEEP;
        this.clips = [];
        if (this.file) {
            try {
                const j = JSON.parse(fs.readFileSync(this.file, 'utf8'));
                if (Array.isArray(j.clips)) this.clips = j.clips.filter((c) => c && typeof c.at === 'number' && c.ch && Array.isArray(c.t));
            } catch (e) { /* none yet */ }
        }
    }
    add(clip) {
        this.clips.push(clip);
        if (this.clips.length > this.keep) this.clips.splice(0, this.clips.length - this.keep);
        this.save();
    }
    remove(at) {
        const n = this.clips.length;
        this.clips = this.clips.filter((c) => c.at !== at);
        if (this.clips.length !== n) this.save();
    }
    save() {
        if (!this.file) return;
        try { fs.writeFileSync(this.file, JSON.stringify({ v: 1, clips: this.clips })); }
        catch (e) { if (this.o.log) this.o.log.warn('clips: ' + e.message); }
    }
}

class Recorder {
    constructor(o) {
        this.o = o || {};
        this.store = this.o.store || new Store({});
        this.ring = new Ring(this.o.channels, this.o.hz, this.o.seconds);
        this.trigger = this.o.trigger || new Trigger();
        this.postMs = this.o.postMs != null ? this.o.postMs : POST_MS;
        this.pending = null;
        this.was = false;
    }
    isOn() { return !!(this.o.on && this.o.on()); }

    feed(t, v) {
        if (!this.isOn()) {
            // switched off: what was kept goes, once
            if (this.was) { this.was = false; this.ring.clear(); this.pending = null; }
            return;
        }
        this.was = true;
        this.ring.push(t, v);
        const why = this.trigger.check(t, v);
        if (why && !this.pending) this.pending = { at: t, reason: why, due: t + this.postMs };
        if (this.pending && t >= this.pending.due) this._save();
    }

    /** An event found elsewhere (a fault code): saved like a hard event, if recording is on. */
    event(t, reason) {
        if (!this.isOn() || this.pending) return false;
        this.pending = { at: t, reason: reason || 'event', due: t + this.postMs };
        return true;
    }

    _save() {
        const p = this.pending;
        this.pending = null;
        const c = this.ring.snapshot();
        if (!c.t.length) return;
        const clip = { at: Math.round(p.at), reason: p.reason, start: c.start, step: c.step, t: c.t, ch: c.ch };
        clip.peaks = peaks(clip);
        this.store.add(clip);
        if (this.o.onSave) this.o.onSave(clip);
    }
}

/** The clip's highest values: speed, rpm and boost, brake (the hardest deceleration, g, positive), g (the largest). */
function peaks(clip) {
    const ch = clip.ch || {}, n = (clip.t || []).length;
    const out = { speed: null, rpm: null, brake: null, g: null, boost: null };
    const hi = (k, x) => { if (typeof x === 'number' && (out[k] === null || x > out[k])) out[k] = x; };
    for (let i = 0; i < n; i++) {
        hi('speed', ch.speed && ch.speed[i]);
        hi('rpm', ch.rpm && ch.rpm[i]);
        hi('boost', ch.boost && ch.boost[i]);
        const gl = ch.gLong ? ch.gLong[i] : null, ga = ch.gLat ? ch.gLat[i] : null;
        if (typeof gl === 'number') hi('brake', -gl);
        if (typeof gl === 'number' || typeof ga === 'number') hi('g', Math.sqrt((gl || 0) * (gl || 0) + (ga || 0) * (ga || 0)));
    }
    if (out.brake !== null && out.brake < 0) out.brake = 0;
    return out;
}

/** The value of channel name s seconds into the clip (the sample at or before s), or null. */
function at(clip, name, s) {
    const t = clip && clip.t, c = clip && clip.ch && clip.ch[name];
    if (!t || !c || !t.length) return null;
    const ms = s * 1000;
    let lo = 0, hi = t.length - 1;
    if (ms <= t[0]) return c[0];
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (t[mid] <= ms) lo = mid; else hi = mid - 1; }
    return c[lo];
}

/** The clip's length in seconds. */
function length(clip) { const t = clip && clip.t; return t && t.length ? t[t.length - 1] / 1000 : 0; }

module.exports = { Ring, Trigger, Store, Recorder, peaks, at, length, CHANNELS, HZ, SECONDS, KEEP, POST_MS, BRAKE_G, HIGH_G };
