// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * speedlimit.js - the speed limit of the road the car is on, offline, from a map pack of OpenStreetMap (T303, I228,
 * D69, D70 point 44). Reads only: the pack is a file on the head unit, the position is the car's own. No speed cameras.
 * Map data (c) OpenStreetMap contributors, ODbL: the page that shows a limit names it.
 *
 * The pack (built on a PC by tools/speedpack.js from an OSM extract; all numbers little endian), version 2:
 *   'P96L' u32 metaLength, meta JSON { version 2, cell (dm), minX, minY (dm), cols, rows, cells, pieces, steps, defaults,
 *          country, region, built, source, attribution }
 *   cell index: only the cells that hold a piece, sorted: (cells) x [u32 cell number (row * cols + col), u32 where its
 *               piece list starts], then u32 the list's length
 *   piece list: u32 piece numbers
 *   pieces: PIECE (24) bytes each: u32 first step, u16 points, u8 class, u8 flags, u8 limit forward, u8 limit back,
 *           u8 where each came from (forward in the low 4 bits, back in the high 4), u8 0, u32 way id (low 32 bits),
 *           i32 x, i32 y of its first point (Web Mercator in decimetres)
 *   steps: i16 dx, i16 dy each, from one point to the next (a longer step is split by the builder)
 * A road is cut into pieces of at most 500 m, its shape simplified to 1.5 m; a piece is listed in every 400 m cell it
 * passes. Limit 0: none tagged (then the country's default for the road, shown as inferred). 255: no limit (a German
 * motorway).
 *
 * The matcher (match.update(fix)): pieces within 25 m whose direction is within 40 degrees of the car's (70 in a
 * roundabout or below 12 km/h); score = distance + 0.25 x angle, minus 4 for the road it is on, plus 2 for a ramp,
 * plus 8 for a road it just left; another road takes over only after winning 2 updates in a row, or when the current
 * one is no candidate any more. No position: the road is held 15 s, in a tunnel up to 10 minutes. The heading is the
 * position source's at 6 km/h or more, else the bearing over the last 6 m driven. Two roads side by side (F310): when
 * another road with another limit scores less than 12 m worse than the one taken (distance and angle, without the
 * bonus for staying), no limit is shown until one of them is clearly nearer.
 *
 * Node 8: no optional chaining, no object spread, no class fields.
 */
const MAGIC = 'P96L';
const PIECE = 24;
const CLASS = ['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'unclassified', 'residential', 'living_street', 'service'];
const FLAG = { oneway: 1, tunnel: 2, ramp: 4, roundabout: 8, urban: 16, bridge: 32, expressway: 64 };
const SRC = { none: 0, number: 1, zone: 2, variable: 3 };
const R_EARTH = 6378137;

/* ---------- Web Mercator in decimetres ---------- */
function toXY(lat, lon) {
    const x = lon * Math.PI / 180 * R_EARTH;
    const y = Math.log(Math.tan(Math.PI / 4 + Math.max(-85, Math.min(85, lat)) * Math.PI / 360)) * R_EARTH;
    return [Math.round(x * 10), Math.round(y * 10)];
}
/** Metres on the ground per Mercator decimetre at a latitude. */
const groundPerDm = (lat) => Math.cos(lat * Math.PI / 180) / 10;

/* ---------- the pack ---------- */
class Pack {
    /** buf: a Buffer with a whole pack (fs.readFileSync). Throws on anything that is not one. */
    constructor(buf) {
        if (!buf || buf.length < 8 || buf.toString('latin1', 0, 4) !== MAGIC) throw new Error('speedlimit: not a P96L pack');
        const ml = buf.readUInt32LE(4);
        this.meta = JSON.parse(buf.toString('utf8', 8, 8 + ml));
        if (this.meta.version !== 2) throw new Error('speedlimit: pack version ' + this.meta.version + ' not known');
        const m = this.meta;
        this.buf = buf;
        this.idx = 8 + ml;
        this.list = this.idx + m.cells * 8 + 4;
        const listN = buf.readUInt32LE(this.idx + m.cells * 8);
        this.pieceAt = this.list + listN * 4;
        this.stepAt = this.pieceAt + m.pieces * PIECE;
        if (this.stepAt + m.steps * 4 !== buf.length) throw new Error('speedlimit: pack size does not add up');
    }
    piece(n) {
        const b = this.buf, o = this.pieceAt + n * PIECE, src = b[o + 10];
        return { n: n, first: b.readUInt32LE(o), count: b.readUInt16LE(o + 4), cls: b[o + 6], flags: b[o + 7],
            fwd: b[o + 8], back: b[o + 9], srcFwd: src & 15, srcBack: src >> 4, way: b.readUInt32LE(o + 12),
            x: b.readInt32LE(o + 16), y: b.readInt32LE(o + 20) };
    }
    /** A piece's points, [[x, y] dm...]. */
    points(pc) {
        const b = this.buf, out = [[pc.x, pc.y]];
        let x = pc.x, y = pc.y, o = this.stepAt + pc.first * 4;
        for (let i = 1; i < pc.count; i++, o += 4) { x += b.readInt16LE(o); y += b.readInt16LE(o + 2); out.push([x, y]); }
        return out;
    }
    /** Where a cell's piece list starts and ends, or null when the cell holds none (a binary search). */
    _cell(k) {
        let lo = 0, hi = this.meta.cells - 1;
        while (lo <= hi) {
            const mid = (lo + hi) >> 1, key = this.buf.readUInt32LE(this.idx + mid * 8);
            if (key === k) {
                const a = this.buf.readUInt32LE(this.idx + mid * 8 + 4);
                const z = mid + 1 < this.meta.cells ? this.buf.readUInt32LE(this.idx + mid * 8 + 12) : this.buf.readUInt32LE(this.idx + this.meta.cells * 8);
                return [a, z];
            }
            if (key < k) lo = mid + 1; else hi = mid - 1;
        }
        return null;
    }
    /** Piece numbers listed in the cells within r dm of (x, y). */
    near(x, y, r) {
        const m = this.meta, out = {};
        const c0 = Math.floor((x - r - m.minX) / m.cell), c1 = Math.floor((x + r - m.minX) / m.cell);
        const r0 = Math.floor((y - r - m.minY) / m.cell), r1 = Math.floor((y + r - m.minY) / m.cell);
        for (let row = Math.max(0, r0); row <= Math.min(m.rows - 1, r1); row++) {
            for (let col = Math.max(0, c0); col <= Math.min(m.cols - 1, c1); col++) {
                const az = this._cell(row * m.cols + col);
                if (az) for (let i = az[0]; i < az[1]; i++) out[this.buf.readUInt32LE(this.list + i * 4)] = true;
            }
        }
        return Object.keys(out).map(Number);
    }
}

/** A line with no step longer than an i16 can hold: long steps get points in between. */
function steppable(pts) {
    const out = [pts[0]];
    for (let i = 1; i < pts.length; i++) {
        const a = out[out.length - 1], b = pts[i], n = Math.ceil(Math.max(Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1])) / 32000);
        for (let k = 1; k < n; k++) out.push([Math.round(a[0] + (b[0] - a[0]) * k / n), Math.round(a[1] + (b[1] - a[1]) * k / n)]);
        out.push(b);
    }
    return out;
}

/**
 * A pack from road pieces (the builder, and the tests). pieces: [{ pts: [[x, y] dm...], cls, flags, fwd, back, srcFwd,
 * srcBack, way }], meta: { cell, defaults, country, region, built, source, attribution }. Returns a Buffer.
 */
function build(pieces, meta) {
    meta = meta || {};
    const cell = meta.cell || 4000;
    pieces = pieces.map((p) => Object.assign({}, p, { pts: steppable(p.pts) }));
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity, steps = 0;
    pieces.forEach((p) => { steps += p.pts.length - 1; p.pts.forEach((q) => { if (q[0] < minX) minX = q[0]; if (q[1] < minY) minY = q[1]; if (q[0] > maxX) maxX = q[0]; if (q[1] > maxY) maxY = q[1]; }); });
    if (!pieces.length) { minX = minY = 0; maxX = maxY = 0; }
    minX = Math.floor(minX / cell) * cell; minY = Math.floor(minY / cell) * cell;
    const cols = Math.floor((maxX - minX) / cell) + 1, rows = Math.floor((maxY - minY) / cell) + 1;
    const cells = new Map();
    pieces.forEach((p, n) => {
        const seen = {};
        for (let i = 0; i < p.pts.length; i++) {
            const a = p.pts[i], b = p.pts[Math.min(i + 1, p.pts.length - 1)];
            // every cell the segment's box touches (pieces are short, cells are big: a box is close enough)
            const cA = Math.floor((Math.min(a[0], b[0]) - minX) / cell), cB = Math.floor((Math.max(a[0], b[0]) - minX) / cell);
            const rA = Math.floor((Math.min(a[1], b[1]) - minY) / cell), rB = Math.floor((Math.max(a[1], b[1]) - minY) / cell);
            for (let r = rA; r <= rB; r++) for (let c = cA; c <= cB; c++) {
                const k = r * cols + c;
                if (!seen[k]) { seen[k] = true; if (!cells.has(k)) cells.set(k, []); cells.get(k).push(n); }
            }
        }
    });
    const keys = Array.from(cells.keys()).sort((a, b) => a - b);
    const listN = keys.reduce((s, k) => s + cells.get(k).length, 0);
    const m = { version: 2, cell: cell, minX: minX, minY: minY, cols: cols, rows: rows, cells: keys.length, pieces: pieces.length, steps: steps,
        defaults: meta.defaults || {}, country: meta.country || '', region: meta.region || '', built: meta.built || '', source: meta.source || '',
        attribution: meta.attribution || '(c) OpenStreetMap contributors, ODbL' };
    const mj = Buffer.from(JSON.stringify(m), 'utf8');
    const buf = Buffer.alloc(8 + mj.length + keys.length * 8 + 4 + listN * 4 + pieces.length * PIECE + steps * 4);
    buf.write(MAGIC, 0, 'latin1'); buf.writeUInt32LE(mj.length, 4); mj.copy(buf, 8);
    let o = 8 + mj.length, at = 0;
    keys.forEach((k) => { buf.writeUInt32LE(k, o); buf.writeUInt32LE(at, o + 4); o += 8; at += cells.get(k).length; });
    buf.writeUInt32LE(at, o); o += 4;
    keys.forEach((k) => cells.get(k).forEach((n) => { buf.writeUInt32LE(n, o); o += 4; }));
    let first = 0;
    pieces.forEach((p) => {
        buf.writeUInt32LE(first, o); buf.writeUInt16LE(p.pts.length, o + 4);
        buf[o + 6] = p.cls || 0; buf[o + 7] = p.flags || 0; buf[o + 8] = p.fwd || 0; buf[o + 9] = p.back || 0;
        buf[o + 10] = ((p.srcBack || 0) << 4) | (p.srcFwd || 0); buf[o + 11] = 0; buf.writeUInt32LE((p.way || 0) >>> 0, o + 12);
        buf.writeInt32LE(p.pts[0][0], o + 16); buf.writeInt32LE(p.pts[0][1], o + 20);
        o += PIECE; first += p.pts.length - 1;
    });
    pieces.forEach((p) => { for (let i = 1; i < p.pts.length; i++) { buf.writeInt16LE(p.pts[i][0] - p.pts[i - 1][0], o); buf.writeInt16LE(p.pts[i][1] - p.pts[i - 1][1], o + 2); o += 4; } });
    return buf;
}

/* ---------- geometry ---------- */
const deg = (r) => r * 180 / Math.PI;
/** The bearing of a to b in degrees from north, clockwise (Mercator keeps angles). */
function bearing(a, b) { return (deg(Math.atan2(b[0] - a[0], b[1] - a[1])) + 360) % 360; }
function angleDiff(a, b) { const d = Math.abs(a - b) % 360; return d > 180 ? 360 - d : d; }
/** The nearest point of a piece to p: { d (dm), seg (its bearing) }. */
function nearest(pack, pc, p) {
    let best = null;
    const pts = pack.points(pc);
    for (let i = 0; i + 1 < pts.length; i++) {
        const a = pts[i], b = pts[i + 1];
        const dx = b[0] - a[0], dy = b[1] - a[1], L = dx * dx + dy * dy;
        let t = L ? ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L : 0;
        t = Math.max(0, Math.min(1, t));
        const qx = a[0] + t * dx, qy = a[1] + t * dy, d = Math.sqrt((p[0] - qx) * (p[0] - qx) + (p[1] - qy) * (p[1] - qy));
        if (!best || d < best.d) best = { d: d, seg: bearing(a, b) };
    }
    return best;
}

/* ---------- the matcher ---------- */
const NEAR_M = 25, ANGLE = 40, ANGLE_WIDE = 70, SLOW_KMH = 12, HEADING_KMH = 6, TRAIL_M = 6;
const HOLD_MS = 15000, TUNNEL_MS = 600000, WIN = 2;
const W_ANGLE = 0.25, STAY = -4, RAMP = 2, LEFT = 8, LEFT_MS = 30000, TIE = 12;

class Matcher {
    /** pack: a Pack; o: { defaults (country defaults by road kind, overrides the pack's) } */
    constructor(pack, o) {
        this.pack = pack;
        this.o = o || {};
        this.cur = null;            // { piece, dir: 1 forward | -1 back, t }
        this.challenger = null;     // { key, wins }
        this.left = {};             // piece -> when the car left it
        this.trail = [];            // the last positions [x, y, t] for a heading at low speed
        this.lastFix = 0;
        this.unsure = false;        // another road with another limit scores about the same (F310)
    }
    defaults() { return Object.assign({}, this.pack.meta.defaults || {}, this.o.defaults || {}); }
    /** The heading to go by: the source's at 6 km/h or more, else the bearing over the last 6 m, else null. */
    heading(fix, p, lat) {
        if (typeof fix.heading === 'number' && fix.speed >= HEADING_KMH) return fix.heading;
        const g = groundPerDm(lat);
        for (let i = this.trail.length - 1; i >= 0; i--) {
            const q = this.trail[i], d = Math.sqrt((p[0] - q[0]) * (p[0] - q[0]) + (p[1] - q[1]) * (p[1] - q[1])) * g;
            if (d >= TRAIL_M) return bearing(q, p);
        }
        return null;
    }
    /**
     * One position: fix = { t (ms), lat, lon, speed (km/h), heading (degrees, or none) }, or { t } with no position.
     * Returns what to show: { limit (km/h, 0 none known, 255 no limit), inferred, cls, way, tunnel } or null.
     */
    update(fix) {
        const t = fix.t;
        if (typeof fix.lat !== 'number' || typeof fix.lon !== 'number') {
            if (!this.cur) return null;
            const tun = this.pack.piece(this.cur.piece).flags & FLAG.tunnel;
            if (t - this.lastFix > (tun ? TUNNEL_MS : HOLD_MS)) { this.cur = null; return null; }
            return this.view();
        }
        this.lastFix = t;
        const p = toXY(fix.lat, fix.lon), g = groundPerDm(fix.lat);
        const head = this.heading(fix, p, fix.lat);
        this.trail.push([p[0], p[1], t]);
        if (this.trail.length > 30) this.trail.shift();
        const r = NEAR_M / g, cands = [];
        this.pack.near(p[0], p[1], r).forEach((n) => {
            const pc = this.pack.piece(n), q = nearest(this.pack, pc, p);
            if (!q) return;
            const d = q.d * g;
            if (d > NEAR_M) return;
            const wide = (pc.flags & FLAG.roundabout) || (fix.speed || 0) < SLOW_KMH;
            let dir = 1, a = 0;
            if (head !== null) {
                const af = angleDiff(head, q.seg), ab = angleDiff(head, (q.seg + 180) % 360);
                if (af <= ab) { dir = 1; a = af; } else { dir = -1; a = ab; }
                if (dir === -1 && (pc.flags & FLAG.oneway)) return;
                if (a > (wide ? ANGLE_WIDE : ANGLE)) return;
            }
            const base = d + W_ANGLE * a + (pc.flags & FLAG.ramp ? RAMP : 0);
            let s = base;
            if (this.cur && this.cur.piece === n) s += STAY;
            else if (this.cur && this.pack.piece(this.cur.piece).way === pc.way) s += STAY;
            if (this.left[n] && t - this.left[n] < LEFT_MS) s += LEFT;
            cands.push({ n: n, dir: dir, s: s, base: base, way: pc.way });
        });
        cands.sort((x, y) => x.s - y.s);
        const best = cands[0];
        if (!best) { if (this.cur && t - this.cur.t > HOLD_MS) this.cur = null; return this.cur ? this.view() : null; }
        this.decide(cands, best, t);
        this.unsure = this.tied(cands);
        return this.view();
    }
    /** Take the best road, or keep the current one until another wins WIN updates in a row. */
    decide(cands, best, t) {
        const curStill = this.cur && cands.some((c) => c.n === this.cur.piece || c.way === this.pack.piece(this.cur.piece).way);
        const sameWay = this.cur && (best.n === this.cur.piece || best.way === this.pack.piece(this.cur.piece).way);
        if (!this.cur || sameWay) { this.challenger = null; this.take(best, t); }
        else if (!curStill) { this.challenger = null; this.take(best, t); }
        else {
            const key = best.way + ':' + best.dir;
            this.challenger = this.challenger && this.challenger.key === key ? { key: key, wins: this.challenger.wins + 1 } : { key: key, wins: 1 };
            if (this.challenger.wins >= WIN) { this.challenger = null; this.take(best, t); }
            else this.cur.t = t;
        }
    }
    /** True when a road other than the current one, with another limit, is less than TIE worse (F310). */
    tied(cands) {
        if (!this.cur) return false;
        const curWay = this.pack.piece(this.cur.piece).way;
        const mine = cands.filter((c) => c.n === this.cur.piece || c.way === curWay).sort((x, y) => x.base - y.base)[0];
        if (!mine) return false;
        const lim = this.limitOf(this.pack.piece(this.cur.piece), this.cur.dir).limit;
        return cands.some((c) => c.way !== curWay && c.base - mine.base < TIE && this.limitOf(this.pack.piece(c.n), c.dir).limit !== lim);
    }
    take(c, t) {
        if (this.cur && this.cur.piece !== c.n) this.left[this.cur.piece] = t;
        this.cur = { piece: c.n, dir: c.dir, t: t };
    }
    /** What the current road says, or null. While another road scores about the same with another limit: none. */
    view() {
        if (!this.cur) return null;
        const pc = this.pack.piece(this.cur.piece), v = this.limitOf(pc, this.cur.dir);
        if (this.unsure) { v.limit = 0; v.inferred = false; v.variable = false; v.unsure = true; }
        return v;
    }
    /** A piece's limit in a direction (1 forward, -1 back), its country default when none is tagged. */
    limitOf(pc, dir) {
        const fwd = dir === 1;
        let limit = fwd ? pc.fwd : pc.back, inferred = false;
        if (!limit) {
            const d = this.defaults(), cls = CLASS[pc.cls] || 'unclassified';
            // a tagged number always wins (above); a ramp never takes the motorway or expressway default (I286)
            const ramp = !!(pc.flags & FLAG.ramp), urban = !!(pc.flags & FLAG.urban);
            let k = urban ? 'urban' : 'rural';
            if (cls === 'living_street') k = 'living';
            else if (!ramp && cls === 'motorway') k = 'motorway';
            else if (!ramp && (pc.flags & FLAG.expressway) && d.expressway) k = 'expressway';
            else if (!ramp && !urban && cls === 'trunk' && d.trunk) k = 'trunk';
            limit = d[k] || 0;
            inferred = true;
        }
        // a variable limit (signs, a time or weather condition) is never certain: shown like a default (F309)
        const variable = (fwd ? pc.srcFwd : pc.srcBack) === SRC.variable;
        if (variable) inferred = true;
        return { limit: limit, inferred: inferred, cls: CLASS[pc.cls] || null, way: pc.way, tunnel: !!(pc.flags & FLAG.tunnel),
            variable: variable };
    }
}

/** Over the limit by at least margin km/h (the sign turns red). 255 (no limit) and 0 (not known) never are. */
function over(speed, limit, margin) {
    if (!limit || limit === 255 || typeof speed !== 'number') return false;
    return speed >= limit + (margin || 0);
}

module.exports = { Pack, Matcher, build, toXY, bearing, angleDiff, over, CLASS, FLAG, SRC, PIECE, MAGIC };
