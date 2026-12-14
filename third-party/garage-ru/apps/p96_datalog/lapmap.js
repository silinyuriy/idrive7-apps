// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/*
 * lapmap.js - the roads around a learned track, under it on the Laps page (I95, D56 second step, D69 item 13), from an
 * OpenStreetMap map pack already in the car: the HUD's speed limit pack of the region (lib/speedlimit.js), fetched by
 * the HUD once Speed limit is on, or one put in Datalog's own maps/ folder. Off until the driver turns it on (setting
 * Map under the track). Reads only, nothing is fetched or sent here; the track's place never leaves the head unit.
 * Map data (c) OpenStreetMap contributors, ODbL: the page names it while the map shows.
 *
 *   const lm = new LapMap({ dirs, log });
 *   lm.roads(origin, track)   [[x, y] metres...] lines in the track's own frame (x east, y north from origin), or null
 *                             when no pack covers it; worked out once per track and kept
 *
 * Node 8: builtins only.
 */
const fs = require('fs');
const path = require('path');
const SL = (function () { try { return require('./garage_speedlimit'); } catch (e) { return require('../../lib/speedlimit'); } })();

const MARGIN_M = 350;          // road shown this far round the track
const MAX_LINES = 1500;        // a city round the track stays drawable

/** A pack's header only (its area), or null: the whole file is read only for the one the track is in. */
function header(file) {
    let fd = null;
    try {
        fd = fs.openSync(file, 'r');
        const h = Buffer.alloc(8);
        fs.readSync(fd, h, 0, 8, 0);
        if (h.toString('latin1', 0, 4) !== SL.MAGIC) return null;
        const ml = h.readUInt32LE(4);
        if (ml <= 0 || ml > 65536) return null;
        const mb = Buffer.alloc(ml);
        fs.readSync(fd, mb, 0, ml, 8);
        const m = JSON.parse(mb.toString('utf8'));
        return { file: file, minX: m.minX, minY: m.minY, maxX: m.minX + m.cols * m.cell, maxY: m.minY + m.rows * m.cell };
    } catch (e) { return null; } finally { if (fd !== null) try { fs.closeSync(fd); } catch (e) { /* closed */ } }
}

class LapMap {
    constructor(o) {
        o = o || {};
        this.dirs = o.dirs || []; this.log = o.log || { info() {}, warn() {} };
        this.key = null; this.lines = null;
    }
    _packs() {
        const out = [];
        this.dirs.forEach((d) => {
            let names = [];
            try { names = fs.readdirSync(d); } catch (e) { return; }
            names.filter((n) => /\.p96l$/i.test(n)).sort().forEach((n) => { const h = header(path.join(d, n)); if (h) out.push(h); });
        });
        return out;
    }
    roads(origin, track) {
        if (!origin || !track || !track.pts || track.pts.length < 3) return null;
        const key = origin.lat + ',' + origin.lon + ',' + track.len;
        if (key === this.key) return this.lines;
        this.key = key; this.lines = null;
        const o = SL.toXY(origin.lat, origin.lon), k = Math.cos(origin.lat * Math.PI / 180) / 10;   // ground metres per dm
        let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity;
        track.pts.forEach((p) => { a = Math.min(a, p[0]); c = Math.max(c, p[0]); b = Math.min(b, p[1]); d = Math.max(d, p[1]); });
        a -= MARGIN_M; b -= MARGIN_M; c += MARGIN_M; d += MARGIN_M;
        const cx = o[0] + (a + c) / 2 / k, cy = o[1] + (b + d) / 2 / k, r = Math.max(c - a, d - b) / 2 / k;
        const h = this._packs().filter((p) => cx >= p.minX && cx <= p.maxX && cy >= p.minY && cy <= p.maxY)[0];
        if (!h) return null;
        let pack;
        try { pack = new SL.Pack(fs.readFileSync(h.file)); } catch (e) { this.log.warn('lap map: ' + e.message); return null; }
        const lines = [];
        pack.near(cx, cy, r).some((n) => {
            const pts = pack.points(pack.piece(n)).map((q) => [(q[0] - o[0]) * k, (q[1] - o[1]) * k]);
            if (pts.some((q) => q[0] >= a && q[0] <= c && q[1] >= b && q[1] <= d)) lines.push(pts);
            return lines.length >= MAX_LINES;
        });
        this.lines = lines;
        this.log.info('lap map: ' + lines.length + ' roads from ' + path.basename(h.file));
        return lines;
    }
}

module.exports = { LapMap, header, MARGIN_M };
