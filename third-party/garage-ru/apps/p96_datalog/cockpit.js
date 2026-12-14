// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * cockpit.js - the Cockpit's sets (owner 2026-12-01 23:56, after the car's own M Cockpit with Set 1, Set 2 and +):
 * several sets of tiles, a tap on a set's name above shows it; the user makes their own, picks and orders the tiles
 * from TILES (drag and drop), renames a set and orders the sets (hold a set's name, or Arrange).
 *
 *   TILES: [{ key, name, icon, span: [cols, rows] }]   READY: the ready made sets
 *   layout(keys, cols, rows) -> [{ key, c, r, w, h }]   where each tile of a set goes, in order, the first place it fits
 *   new Sets(file)  .list .sel  select(i) add() remove(i) move(i, d) rename(i, name) setTiles(i, keys) insert(i, key, at)
 *                   restore() save()
 */
const fs = require('fs');

const COLS = 4, ROWS = 2;
// every tile is drawn whole in any place of its size (pages.js cockpitTile); none is shown twice in a set, and
// each has its own picture (the tile art where there is one: altitude, accelerator, steering)
const TILES = [
    { key: 'tyres', name: 'Tyres', icon: 'tyre', span: [1, 2] },
    { key: 'g', name: 'G forces', icon: 'check', span: [2, 1] },
    { key: 'alt', name: 'Altitude', icon: 'route', art: 'altitude', span: [1, 1] },
    { key: 'pedal', name: 'Accelerator', icon: 'flap', art: 'pedal', span: [1, 1] },
    { key: 'steer', name: 'Steering', icon: 'tyre', art: 'steer', span: [1, 1] },
    { key: 'boost', name: 'Boost', icon: 'turbo', span: [1, 1] },
    { key: 'speed', name: 'Speed', icon: 'gauge', span: [1, 1] },
    { key: 'rpm', name: 'Engine speed', icon: 'cockpit', span: [1, 1] },
    { key: 'gear', name: 'Gear', icon: 'tune', span: [1, 1] },
    { key: 'torque', name: 'Torque', icon: 'dyno', span: [1, 1] },
    { key: 'coolant', name: 'Coolant', icon: 'temp', span: [1, 1] },
    { key: 'oil', name: 'Engine oil', icon: 'drop', span: [1, 1] },
    { key: 'gearbox', name: 'Gearbox oil', icon: 'settings', span: [1, 1] },
    { key: 'intake', name: 'Intake air', icon: 'funnel', span: [1, 1] },
    { key: 'charge', name: 'Charge air', icon: 'snow', span: [1, 1] },
    { key: 'outside', name: 'Outside air', icon: 'weather', span: [1, 1] },
    { key: 'egt', name: 'Exhaust gas', icon: 'pipe', span: [1, 1] },
    { key: 'lambda', name: 'Lambda', icon: 'eye', span: [1, 1] },
    { key: 'knock', name: 'Knock', icon: 'alert', span: [1, 1] },
    { key: 'power', name: 'Power', icon: 'engine', span: [1, 1] },
    { key: 'wheels', name: 'Wheel speeds', icon: 'car', span: [1, 2] },
    { key: 'slip', name: 'Slip angle', icon: 'share', span: [1, 1] },
    { key: 'rail', name: 'Fuel pressure', icon: 'chart', span: [1, 1] },
];
const BY = {};
TILES.forEach((t) => { BY[t.key] = t; });
const READY = [
    { id: 'set1', name: 'Set 1', tiles: ['tyres', 'alt', 'pedal', 'steer', 'g', 'boost'] },
    { id: 'set2', name: 'Engine', tiles: ['rpm', 'boost', 'torque', 'pedal', 'coolant', 'oil', 'intake', 'charge'] },
    { id: 'set3', name: 'Track', tiles: ['speed', 'gear', 'rpm', 'pedal', 'g', 'steer', 'boost'] },
];
const MAX_SETS = 8, NAME_MAX = 14;
const clone = (o) => JSON.parse(JSON.stringify(o));

/** Where each tile of keys goes on a cols x rows grid: in order, the first free place it fits (top left first). */
function layout(keys, cols, rows) {
    cols = cols || COLS; rows = rows || ROWS;
    const used = Array.from({ length: rows }, () => new Array(cols).fill(false)), out = [];
    (keys || []).forEach((key) => {
        const t = BY[key];
        if (!t) return;
        const [w, h] = t.span;
        for (let r = 0; r + h <= rows; r++) {
            for (let c = 0; c + w <= cols; c++) {
                let free = true;
                for (let rr = r; rr < r + h && free; rr++) for (let cc = c; cc < c + w && free; cc++) if (used[rr][cc]) free = false;
                if (!free) continue;
                for (let rr = r; rr < r + h; rr++) for (let cc = c; cc < c + w; cc++) used[rr][cc] = true;
                out.push({ key, c, r, w, h });
                return;
            }
        }
    });
    return out;
}
/** Whether key still has a place in the set (the ones before it as they are). */
const fits = (keys, key) => layout(keys.concat([key])).some((p) => p.key === key);

function cleanSet(s, i) {
    const seen = {};
    const tiles = (Array.isArray(s && s.tiles) ? s.tiles : []).filter((k) => BY[k] && !seen[k] && (seen[k] = true));
    const name = typeof (s && s.name) === 'string' && s.name.trim() ? s.name.trim().slice(0, NAME_MAX) : 'Set ' + (i + 1);
    return { id: typeof (s && s.id) === 'string' ? s.id : 'my' + i, name, tiles };
}

class Sets {
    constructor(file) {
        this.file = file || null;
        let s = null;
        if (this.file) { try { s = JSON.parse(fs.readFileSync(this.file, 'utf8')); } catch (e) { s = null; } }
        this.list = s && Array.isArray(s.sets) && s.sets.length ? s.sets.slice(0, MAX_SETS).map(cleanSet) : clone(READY);
        this.sel = s && Number.isInteger(s.sel) ? Math.max(0, Math.min(this.list.length - 1, s.sel)) : 0;
    }
    save() { if (!this.file) return; try { fs.writeFileSync(this.file, JSON.stringify({ sets: this.list, sel: this.sel })); } catch (e) { /* a full disk: kept for this drive */ } }
    cur() { return this.list[this.sel] || this.list[0]; }
    select(i) { if (i >= 0 && i < this.list.length) { this.sel = i; this.save(); } }
    /** A new empty set, shown; its index (-1 when there are as many as can be). */
    add() {
        if (this.list.length >= MAX_SETS) return -1;
        let n = this.list.length + 1;
        while (this.list.some((s) => s.name === 'Set ' + n)) n++;
        this.list.push({ id: 'my' + Date.now().toString(36), name: 'Set ' + n, tiles: [] });
        this.sel = this.list.length - 1; this.save();
        return this.sel;
    }
    remove(i) {
        if (this.list.length <= 1 || i < 0 || i >= this.list.length) return;
        this.list.splice(i, 1);
        if (this.sel >= this.list.length || this.sel > i) this.sel = Math.max(0, this.sel - (this.sel > i || this.sel >= this.list.length ? 1 : 0));
        this.save();
    }
    /** One place earlier (d -1) or later (+1); the set shown stays shown. */
    move(i, d) {
        const j = i + d;
        if (i < 0 || j < 0 || i >= this.list.length || j >= this.list.length) return;
        const cur = this.list[this.sel];
        const [s] = this.list.splice(i, 1);
        this.list.splice(j, 0, s);
        this.sel = this.list.indexOf(cur); this.save();
    }
    rename(i, name) { const s = this.list[i]; if (!s) return; const n = String(name || '').trim().slice(0, NAME_MAX); if (n) { s.name = n; this.save(); } }
    setTiles(i, keys) { const s = this.list[i]; if (!s) return; s.tiles = cleanSet({ tiles: keys }, i).tiles; this.save(); }
    /** key into set i before position at (the end when at is past it); a key already there moves. What no longer
     *  fits (the grid is full) drops off the end. */
    insert(i, key, at) {
        const s = this.list[i];
        if (!s || !BY[key]) return;
        const keys = s.tiles.filter((k) => k !== key);
        keys.splice(Math.max(0, Math.min(keys.length, at == null ? keys.length : at)), 0, key);
        const placed = layout(keys).map((p) => p.key);
        s.tiles = keys.filter((k) => placed.indexOf(k) >= 0);
        this.save();
    }
    take(i, key) { const s = this.list[i]; if (!s) return; s.tiles = s.tiles.filter((k) => k !== key); this.save(); }
    /** The ready made sets back, ahead of the user's own (which stay). */
    restore() {
        const mine = this.list.filter((s) => !READY.some((r) => r.id === s.id));
        this.list = clone(READY).concat(mine).slice(0, MAX_SETS);
        this.sel = 0; this.save();
    }
}

module.exports = { TILES, BY, READY, COLS, ROWS, MAX_SETS, NAME_MAX, layout, fits, Sets };
