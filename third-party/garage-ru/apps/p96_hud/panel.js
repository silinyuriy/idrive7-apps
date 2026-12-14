// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * panel.js - our picture on the instrument cluster (I96, I276, D71): the theme or the tile page (panel-draw.js) as image
 * layers on cluster-render's 'panel' target (iDrive 7, 1920 x 720), sent the way glass.js sends the HUD: only the boxes
 * of pixels that changed, within the renderer's byte budget and our own lower one.
 *
 * Layers: one black picture over the whole panel (8 x 8, stretched: nearly no bytes) so BMW's gauges are not seen under
 * ours, and one picture for each region (left, centre, right), opaque. BMW's gear and its Check Control window are cut
 * out of every layer (the renderer's cutout), so BMW's own show through; the lamps are BMW's and lie over ours.
 *
 * Safety, as for the HUD (F245, F255, F228): no shader, no video; nothing until the car's display has been up a while
 * (ready.js); never when the renderer cannot cut out (an older renderer, iDrive 8): then BMW's gear and messages would
 * be under ours, and nothing is shown. The whole pictures go one at a time, a second apart, never 1920 x 720 at once.
 *
 *   const p = new Panel(log);
 *   p.show(on, f, now)   on: draw it now; f: panel-draw.js's frame; now: only for tests
 *   p.says()             'off' | 'wait' | 'blocked' | 'nocut' | what the renderer says of the panel ('shown', ...)
 *   p.close()
 *
 * Node 8: no optional chaining, no object spread, no class fields.
 */
const { ClusterRender } = require('./cluster_render_client.js');
const { Canvas } = (function () { try { return require('./kit/canvas'); } catch (e) { return require('../../kit/runtime/canvas'); } })();
const D = require('./panel-draw');
const { Ready } = require('./ready');
const { changedBoxes, packRects } = require('./glass');

const CELL = 64, MAX_RECTS = 40;
/** What changed between a and b (w x h RGBA) as runs of 64 px cells along each row of cells: a moving needle and a new
 * number go as a few small boxes, not as one box from one to the other. Too many: glass.js's three bands. */
function cellBoxes(a, b, w, h) {
    const out = [];
    for (let cy = 0; cy < h; cy += CELL) {
        const ch = Math.min(CELL, h - cy);
        let run = null;
        for (let cx = 0; cx < w; cx += CELL) {
            const cw = Math.min(CELL, w - cx);
            let diff = false;
            for (let y = cy; y < cy + ch && !diff; y++) {
                for (let i = (y * w + cx) * 4, e = i + cw * 4; i < e; i++) if (a[i] !== b[i]) { diff = true; break; }
            }
            if (diff) { if (run) run.w += cw; else { run = { x: cx, y: cy, w: cw, h: ch }; out.push(run); } } else run = null;
        }
    }
    return out.length > MAX_RECTS ? changedBoxes(a, b, w, h) : out;
}

const FPS = 15;                 // a cluster shows a value change at about this rate; the picture costs less
const OWN_KBS = 2500;           // our own cap, well under the renderer's (5500 KB/s; 8000 flashed the cluster black)
const WHOLE_GAP_MS = 1000;      // a whole region picture at most once a second
const NAMES = ['left', 'centre', 'right'];
const UP_PANEL_MS = 120000;   // the display up this long before our first picture (F245: 30 s was not enough there)
const clock = () => { const h = process.hrtime(); return h[0] * 1e3 + h[1] / 1e6; };
const asBuffer = (u8) => Buffer.from(u8.buffer, u8.byteOffset, u8.length);

/** cluster-render's client, with the hello's cutout flag kept and the cut-outs sent (that client is not ours to change). */
class PanelRender extends ClusterRender {
    _event(ev) {
        if (ev && ev.ev === 'hello') this.cuts = ev.cutout === 1;
        if (ev && ev.ev === 'error' && ev.op === 'cutout') this.cuts = false;
        return super._event(ev);
    }
    cutout(c) { this._send({ op: 'cutout', target: 'panel', id: c.id, x: c.x, y: c.y, w: c.w, h: c.h }); }
    uncut(c) { this._send({ op: 'cutout', target: 'panel', id: c.id }); }
}

/** What a region shows, so a region is drawn again only when it changes (the revs to 50 rpm). */
function keyOf(n, f) {
    if (n === 'left') return JSON.stringify([f.speed === null || f.speed === undefined ? null : Math.round(f.speed), f.speedUnit, f.limit && f.limit.value]);
    if (n === 'right') return JSON.stringify([typeof f.rpm === 'number' ? Math.round(f.rpm / 50) : null, f.max, f.redline, f.cold && f.cold.rpm]);
    return JSON.stringify([f.look, f.mode, f.oil, f.coolant, f.outside, f.tempUnit, !!f.cold, f.tiles, f.tyres]);
}

class Panel {
    constructor(log) {
        this.log = log;
        this.cr = null; this.ready = new Ready({ target: 'panel', upMs: UP_PANEL_MS }); this.may = ''; this.state = 'off'; this.capKb = null; this.sentLog = [];
        this.layers = {}; this.bg = 0; this.cut = false; this.lastAt = 0; this.wholeAt = -Infinity; this.now = 0;
        this.cv = {}; this.prev = {}; this.whole = {}; this.keys = {};
        NAMES.forEach((n) => { const r = D.REGIONS[n]; this.cv[n] = new Canvas(r.w, r.h); this.prev[n] = new Canvas(r.w, r.h); });
    }
    _client() { return new PanelRender('p96_hud_panel'); }
    _connect() {
        if (this.cr) return;
        this.cr = this._client();
        this.cr.on('ready', () => { this._drop(); this.ready.reset(this.now); this.log.info('cluster: connected to cluster-render (' + this.cr.targets + (this.cr.cuts ? '' : ', cannot cut out') + ')'); });
        this.cr.on('disconnected', () => this.log.warn('cluster: cluster-render went away, reconnecting'));
        this.cr.on('target', (name, state, holder, reason) => {
            if (name !== 'panel') return;
            const s = state + (holder ? ' behind ' + holder : '') + (reason ? ' (' + reason + ')' : '');
            if (s !== this.state) { this.state = s; this.log.info('cluster: ' + s); }
        });
        this.cr.on('status', (text) => this.ready.heard(text, this.now));
        this.cr.on('refused', (op, ref, reason) => {
            this.log.warn('cluster: refused ' + op + ': ' + reason);
            // a refused cut-out: BMW's gear or messages could be under ours, so nothing stays
            if (op === 'cutout') this._drop();
        });
        this.cr.on('budget', (capKb) => { this.capKb = capKb > 0 ? capKb : null; });
        // held off until the next ignition (F194): the client sends nothing more, the page says why
        this.cr.on('quarantine', (reason) => {
            this.state = 'held off until the next drive (' + String(reason || 'cluster restarts') + ')';
            this.log.warn('cluster: quarantined by cluster-render: ' + reason);
        });
        this.cr.connect();
    }
    _drop() {
        if (this.cr) {
            NAMES.forEach((n) => { if (this.layers[n]) this.cr.drop(this.layers[n]); });
            if (this.bg) this.cr.drop(this.bg);
            if (this.cut && this.cr.ready) D.CUTS.forEach((c) => this.cr.uncut(c));
        }
        this.layers = {}; this.bg = 0; this.cut = false; this.keys = {};
        NAMES.forEach((n) => { this.whole[n] = true; });
    }
    close() { this._drop(); if (this.cr) { this.cr.removeAllListeners(); this.cr.close(); this.cr = null; } this.state = 'off'; this.may = ''; }
    says() { if (!this.cr) return 'off'; if (this.may === 'wait' || this.may === 'blocked') return this.may; if (this.cr.ready && !this.cr.cuts) return 'nocut'; return this.state; }

    _make() {
        // the cut-outs first, so nothing of ours is ever drawn over BMW's gear or messages
        D.CUTS.forEach((c) => this.cr.cutout(c)); this.cut = true;
        this.bg = this.cr.image({ target: 'panel', klass: 'content', z: -10, x: 0, y: 0, w: D.PANEL.w, h: D.PANEL.h, iw: 8, ih: 8, fps: 1 });
        if (this.bg) { const b = Buffer.alloc(8 * 8 * 4); for (let i = 3; i < b.length; i += 4) b[i] = 255; this.cr.pixels(this.bg, null, b); }
        NAMES.forEach((n) => {
            const r = D.REGIONS[n];
            this.layers[n] = this.cr.image({ target: 'panel', klass: 'content', z: 0, x: r.x, y: r.y, w: r.w, h: r.h, iw: r.w, ih: r.h, fps: FPS });
            this.whole[n] = true;
        });
    }

    show(on, f, now) {
        if (now === undefined) now = clock();
        this.now = now;
        if (!on) { if (this.cr) this.close(); return; }
        this._connect();
        if (!this.cr.ready) { this.may = ''; return; }
        if (this.ready.due(now)) this.cr.status();
        const may = this.ready.state(now);
        if (may !== this.may) { this.may = may; this.log.info('cluster: ' + (may === 'ok' ? 'the display is ready' : may === 'blocked' ? 'the renderer turned the cluster pictures off' : 'waiting for the car\'s display')); }
        if (may !== 'ok' || !this.cr.cuts) { if (this.bg || this.cut) this._drop(); return; }
        if (!this.bg) this._make();
        if (now - this.lastAt < 1000 / FPS - 2) return;
        this.lastAt = now;
        NAMES.forEach((n) => {
            const layer = this.layers[n];
            if (!layer) return;
            const key = keyOf(n, f);
            if (key === this.keys[n]) return;
            const r = D.REGIONS[n], cv = this.cv[n];
            D.draw(n, cv, f);
            const whole = this.whole[n];
            if (whole && now - this.wholeAt < WHOLE_GAP_MS) return;
            const rs = whole ? null : cellBoxes(this.prev[n].d, cv.d, r.w, r.h);
            const bytes = rs ? rs.reduce((s, q) => s + 8 + 4 * q.w * q.h, 0) : 4 * r.w * r.h;
            if (!this._fits(bytes, now)) return;
            const ok = rs ? (!rs.length || this.cr.pixels(layer, rs, packRects(cv.d, r.w, rs))) : this.cr.pixels(layer, null, asBuffer(cv.d));
            if (!ok) return;
            if (whole) this.wholeAt = now;
            this.keys[n] = key; this.whole[n] = false; this.prev[n].d.set(cv.d);
            if (!rs || rs.length) this.sentLog.push([now, bytes]);
        });
    }
    /** Within our cap and the renderer's over the last second; a whole picture alone in its second always goes. */
    _fits(bytes, now) {
        this.sentLog = this.sentLog.filter((e) => now - e[0] < 1000 && e[0] <= now);
        if (!this.sentLog.length) return true;
        const cap = Math.min(OWN_KBS, this.capKb || OWN_KBS) * 1024;
        return this.sentLog.reduce((s, e) => s + e[1], 0) + bytes <= cap;
    }
}

module.exports = { Panel, PanelRender, keyOf, cellBoxes, FPS, OWN_KBS, NAMES, UP_PANEL_MS };
