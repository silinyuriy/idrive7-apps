// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * hudmap.js - the roads round the car for the HUD's Map layout (owner 2026-12-10: our own map on the HUD, since a phone's
 * CarPlay or Android Auto picture never reaches an app). The roads come from the same OpenStreetMap pack the speed limit
 * reads (lib/speedlimit.js, limit.js loads it), the position from the car's own navigation. Reads only, nothing is sent,
 * the position stays in memory.
 *
 * Heading up: the car at (0, 0) facing +y, x to the right, in metres. Only what lies in the box the layout shows
 * (AHEAD m ahead, BEHIND behind, SIDE either side) is kept, each road with its width by class; the road the car is on
 * (the matcher's way) is marked. Service roads only when little else is near.
 *
 *   view(pack, pos, heading, way)   pos { lat, lon }, heading in degrees from north; way: the matched way id or null
 *     -> { roads: [{ pts: [[x, y]...], w, on }], n } or null without a pack or a position
 *   Heading(): the heading to draw by: the position source's while it moves, else the bearing over the last metres
 *   driven, held while standing (a map that spins on the spot at a red light reads as broken)
 *
 * Node 8: no optional chaining, no object spread, no class fields.
 */
const S = (function () { try { return require('./garage_speedlimit'); } catch (e) { return require('../../lib/speedlimit'); } })();

const AHEAD = 260, BEHIND = 70, SIDE = 230;              // metres
const WIDTH = { motorway: 7, trunk: 6.5, primary: 5.5, secondary: 5, tertiary: 4.5, unclassified: 3.5, residential: 3.5, living_street: 3, service: 2.5 };
const MAX_ROADS = 160;                                    // the picture stays light to draw
const RAD = Math.PI / 180;

function view(pack, pos, heading, way) {
    if (!pack || !pos || typeof pos.lat !== 'number' || typeof pos.lon !== 'number' || typeof heading !== 'number') return null;
    const c = S.toXY(pos.lat, pos.lon), g = Math.cos(pos.lat * RAD) / 10;          // metres per Mercator dm here
    const reach = Math.sqrt(AHEAD * AHEAD + SIDE * SIDE) / g;                       // dm round the car
    const sin = Math.sin(heading * RAD), cos = Math.cos(heading * RAD);
    const local = (p) => {
        const dx = (p[0] - c[0]) * g, dy = (p[1] - c[1]) * g;
        return [dx * cos - dy * sin, dx * sin + dy * cos];
    };
    const inBox = (q) => q[0] >= -SIDE && q[0] <= SIDE && q[1] >= -BEHIND && q[1] <= AHEAD;
    const list = pack.near(c[0], c[1], reach);
    let roads = [];
    list.forEach((n) => {
        const pc = pack.piece(n), cls = S.CLASS[pc.cls] || 'unclassified';
        const pts = pack.points(pc).map(local);
        if (!pts.some(inBox)) return;
        roads.push({ pts: pts, w: WIDTH[cls] || 3, cls: cls, on: way !== null && way !== undefined && pc.way === way });
    });
    // a town's service roads (car parks, yards) are clutter on the glass: only where little else is near
    if (roads.length > 60) roads = roads.filter((r) => r.cls !== 'service' || r.on);
    if (roads.length > MAX_ROADS) roads = roads.sort((a, b) => (b.on - a.on) || (b.w - a.w)).slice(0, MAX_ROADS);
    // the road the car is on drawn last, over the others
    roads.sort((a, b) => (a.on - b.on) || (a.w - b.w));
    return { roads: roads.map((r) => ({ pts: r.pts, w: r.w, on: r.on })), n: roads.length };
}

const MOVE_KMH = 6, TRAIL_M = 6;
class Heading {
    constructor() { this.h = null; this.last = null; }
    /** fix: { lat, lon, heading? }, speed km/h. Returns the heading to draw by, or null before any is known. */
    feed(fix, speed) {
        if (!fix || typeof fix.lat !== 'number' || typeof fix.lon !== 'number') return this.h;
        const moving = typeof speed === 'number' && speed >= MOVE_KMH;
        if (moving && typeof fix.heading === 'number' && isFinite(fix.heading)) this.h = ((fix.heading % 360) + 360) % 360;
        const p = S.toXY(fix.lat, fix.lon), g = Math.cos(fix.lat * RAD) / 10;
        if (!this.last) { this.last = p; return this.h; }
        const dx = (p[0] - this.last[0]) * g, dy = (p[1] - this.last[1]) * g;
        if (Math.sqrt(dx * dx + dy * dy) >= TRAIL_M) {
            if (!(moving && typeof fix.heading === 'number' && isFinite(fix.heading))) this.h = (Math.atan2(dx, dy) / RAD + 360) % 360;
            this.last = p;
        }
        return this.h;
    }
}

/**
 * The layout the glass shows (I458): the chosen one, Turn while a route's next turn can be read (not over the Map, which
 * shows the turn itself), and with Map on the HUD set to With a route, Minimal while no route runs, so the map is not on
 * the glass on a drive the driver knows.
 *   o: { turn: a turn can be read and The next turn is on, route: a route runs (the demo counts as one), mapWhen }
 */
function glassLayout(chosen, o) {
    o = o || {};
    if (chosen === 'map') return o.mapWhen === 'route' && !o.route ? 'minimal' : 'map';
    return o.turn ? 'turn' : chosen;
}

module.exports = { view, Heading, glassLayout, AHEAD, BEHIND, SIDE };
