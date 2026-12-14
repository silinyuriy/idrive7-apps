// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * limit.js - the speed limit sign on the HUD (T303, I228, I286): the road's limit from an OpenStreetMap map pack in
 * the car (lib/speedlimit.js), off until the driver turns it on (setting Speed limit). No speed cameras. Reads only:
 * the car's own position from its navigation, kept in memory, never logged, never in a report.
 *
 * Packs: *.p96l files (tools/speedpack.js) in the app's maps/ folder or in its data folder's maps/. Only a pack's
 * header is read to know its area; the one the car is in is loaded whole (about 1 MB a region), the others not at all.
 * The matcher runs at most twice a second, and only while the car moves: parked, nothing is matched.
 *
 *   const s = new Limit({ dirs, log, now });
 *   s.fix(lat, lon, heading, kmh)  each position the navigation sends; false when it jumped and was left out
 *   s.step(speedKmh)               every 500 ms while the setting is on
 *   s.view(speedKmh, margin)       { limit, inferred, over, variable, attribution } or null
 *   s.mapNow()                     { pack, pos, way } for the Map layout (hudmap.js), or null
 *
 * Node 8: no optional chaining, no object spread.
 */
const fs = require('fs');
const path = require('path');
const S = (function () { try { return require('./garage_speedlimit'); } catch (e) { return require('../../lib/speedlimit'); } })();

const STEP_MS = 500;           // twice a second at most
const MOVING_KMH = 1;          // under this the car stands: nothing is matched
const RESCAN_MS = 60000;       // off every pack's area: look again a minute later, not on every position
const STALE_MS = 15000;        // the hold of a road without a position (the matcher's own, longer in a tunnel)
// a position further than the car could have gone is left out (I380); after a gap over JUMP_GAP_MS any is taken
const JUMP_MIN_M = 80, JUMP_PLUS_M = 30, JUMP_KMH = 130, JUMP_GAP_MS = 10000;
/** Metres between a { lat, lon } and lat, lon (flat, good to a few km). */
function metres(a, lat, lon) {
    const k = Math.PI / 180, y = (lat - a.lat) * k, x = (lon - a.lon) * k * Math.cos((lat + a.lat) / 2 * k);
    return Math.sqrt(x * x + y * y) * 6371000;
}

/** A pack's header only: { file, meta, box: [minX, minY, maxX, maxY] dm } or null. */
function header(file) {
    let fd = null;
    try {
        fd = fs.openSync(file, 'r');
        const h = Buffer.alloc(8);
        if (fs.readSync(fd, h, 0, 8, 0) !== 8 || h.toString('latin1', 0, 4) !== S.MAGIC) return null;
        const ml = h.readUInt32LE(4);
        if (ml > 65536) return null;
        const mb = Buffer.alloc(ml);
        fs.readSync(fd, mb, 0, ml, 8);
        const m = JSON.parse(mb.toString('utf8'));
        return { file: file, meta: m, box: [m.minX, m.minY, m.minX + m.cols * m.cell, m.minY + m.rows * m.cell] };
    } catch (e) { return null; } finally { if (fd !== null) try { fs.closeSync(fd); } catch (e) { /* closed */ } }
}

class Limit {
    constructor(o) {
        o = o || {};
        this.dirs = o.dirs || [];
        this.log = o.log || { info() {}, warn() {} };
        this.onMissing = o.onMissing || null;   // (lat, lon): the car is where no pack in the car reaches (mapget.js)
        this.now = o.now || (() => Date.now());
        this.packs = null;        // headers of every pack found
        this.packFile = null;     // the loaded one
        this.matcher = null;
        this.pos = null;          // { lat, lon, heading, t } the last position
        this.last = 0;            // when the matcher last ran
        this.missT = null;        // when the position was last off every pack's area
        this.shown = null;
        this.jumps = 0;           // positions left out because they jumped (logged once)
    }
    /** Every pack's header, read once. */
    scan() {
        if (this.packs) return this.packs;
        const out = [];
        this.dirs.forEach((d) => {
            let names = [];
            try { names = fs.readdirSync(d); } catch (e) { return; }
            names.filter((n) => /\.p96l$/i.test(n)).sort().forEach((n) => { const h = header(path.join(d, n)); if (h) out.push(h); });
        });
        this.packs = out;
        this.log.info('speed limit: ' + out.length + ' map pack(s)' + (out.length ? ' (' + out.map((h) => h.meta.country || path.basename(h.file)).join(', ') + ')' : ''));
        return out;
    }
    has() { return this.scan().length > 0; }
    /**
     * A position, unless it jumps (I380): further from the last one than the car could have gone, max(80 m, speed x
     * seconds x 2 + 30 m), at 130 km/h when the speed is not known. A gap over 10 s starts again from the new one, so
     * one bad position is never held for long. true when taken.
     */
    fix(lat, lon, heading, speed) {
        if (typeof lat !== 'number' || typeof lon !== 'number' || !isFinite(lat) || !isFinite(lon) || (!lat && !lon)) return false;
        if (Math.abs(lat) > 90 || Math.abs(lon) > 180) return false;
        const t = this.now(), p = this.pos;
        if (p && t >= p.t && t - p.t <= JUMP_GAP_MS) {
            const v = typeof speed === 'number' && isFinite(speed) && speed >= 0 ? speed : JUMP_KMH;
            if (metres(p, lat, lon) > Math.max(JUMP_MIN_M, v / 3.6 * (t - p.t) / 1000 * 2 + JUMP_PLUS_M)) {
                if (!this.jumps++) this.log.info('speed limit: a position that jumps is left out');
                return false;
            }
        }
        this.pos = { lat: lat, lon: lon, heading: typeof heading === 'number' && isFinite(heading) ? heading : null, t: t };
        return true;
    }
    /** The pack for a position, loaded when it is not the one in use. */
    _pack(lat, lon) {
        const p = S.toXY(lat, lon), inside = (h) => p[0] >= h.box[0] && p[0] < h.box[2] && p[1] >= h.box[1] && p[1] < h.box[3];
        if (this.matcher && this.packFile && this.scan().some((h) => h.file === this.packFile && inside(h))) return true;
        const t = this.now();
        if (this.missT !== null && t - this.missT < RESCAN_MS) return false;
        const h = this.scan().filter(inside)[0];
        if (!h) { this.missT = t; this.matcher = null; this.packFile = null; if (this.onMissing) this.onMissing(lat, lon); return false; }
        try {
            this.matcher = new S.Matcher(new S.Pack(fs.readFileSync(h.file)));
            this.packFile = h.file;
            this.log.info('speed limit: map ' + (h.meta.country || path.basename(h.file)) + ' built ' + (h.meta.built || '?'));
            return true;
        } catch (e) {
            this.log.warn('speed limit: ' + path.basename(h.file) + ': ' + (e && e.message || e));
            this.packs = this.packs.filter((x) => x !== h);
            this.matcher = null; this.packFile = null;
            return false;
        }
    }
    /** One matcher step, at most twice a second, only while moving. */
    step(speed) {
        const t = this.now();
        if (t - this.last < STEP_MS) return;
        if (typeof speed !== 'number' || speed < MOVING_KMH) return;
        this.last = t;
        const p = this.pos;
        if (!p || t - p.t > STALE_MS) { if (this.matcher) this.shown = this.matcher.update({ t: t }); return; }
        if (!this._pack(p.lat, p.lon)) { this.shown = null; return; }
        const f = { t: t, lat: p.lat, lon: p.lon, speed: speed };
        if (p.heading !== null) f.heading = p.heading;
        this.shown = this.matcher.update(f);
    }
    /** What the sign shows, or null when there is nothing to show. */
    view(speed, margin) {
        const v = this.shown;
        if (!v || !v.limit) return null;
        return { limit: v.limit, inferred: !!v.inferred, variable: !!v.variable, over: !v.variable && S.over(speed, v.limit, margin),
            attribution: (this.matcher && this.matcher.pack.meta.attribution) || '(c) OpenStreetMap contributors, ODbL' };
    }
    /**
     * For the Map layout (hudmap.js): the pack round the last position, loaded even while the car stands, with the
     * position and the way the matcher holds. { pack, pos, way } or null without a position or a pack there.
     */
    mapNow() {
        const p = this.pos;
        if (!p || !this._pack(p.lat, p.lon)) return null;
        return { pack: this.matcher.pack, pos: p, way: this.shown && this.shown.way !== undefined ? this.shown.way : null };
    }
    /** A new pack arrived: the folders are read again on the next step. */
    rescan() { this.packs = null; this.missT = null; }
    /** The pack in use: { country, region, built, attribution } or null. */
    map() { return this.matcher ? this.matcher.pack.meta : null; }
    /** Off: what was matched is dropped, the loaded map is let go. */
    reset() { this.matcher = null; this.packFile = null; this.shown = null; this.missT = null; this.pos = null; }
}

module.exports = { Limit, header, STEP_MS };
