/* SPDX-License-Identifier: GPL-3.0-only
 * Maps X400 adaptation of the FullView host from Hyperionism/Cockpit+
 * v0.9.29, overlay_renderer.js. Uses the existing decoder's map target.
 * Never opens its single-owner control socket, the HUD or an ECU. */
'use strict';
const fs = require('fs');
const path = require('path');
const EventEmitter = require('events');
const { ClusterRender } = require('./cluster_render_client.js');

// Keep the entire X400 feed. Cropping y=50..410 as on Cockpit+'s 720p
// input would lose the bottom of the 72..440 guidance area.
const PANEL = Object.freeze({ target: 'map', x: 144, y: 64, w: 1632, h: 540,
    src_x: 0, src_y: 0, src_w: 1088, src_h: 480, shown: true });

function frame(text) {
    let source = null;
    for (const line of String(text || '').split('\n')) {
        if (line.indexOf('video_geometry ') !== 0) continue;
        let v;
        try { v = JSON.parse(line.slice(15)); } catch (e) { return null; }
        if (!v || v.v !== 1) return null;
        if (v.target === 'hud' || (!v.pv && !v.sv)) continue;
        if (v.target !== 'map' && v.target !== 'panel') continue;
        if (v.app !== 'waze-on-cluster' || v.known !== 1 || source) return null;
        const r = v.target === 'map' ? { x: 0, y: 0, w: 1088, h: 480 } : PANEL;
        if (v.pv !== 1 || v.px !== r.x || v.py !== r.y || v.pw !== r.w || v.ph !== r.h) return null;
        source = v;
    }
    return source;
}

class CockpitFullView extends EventEmitter {
    constructor(opts) {
        super();
        const o = opts || {};
        this.file = o.file === false ? null : o.file || path.join(process.cwd(), 'x400-view.json');
        this.full = false;
        try { if (this.file) this.full = JSON.parse(fs.readFileSync(this.file, 'utf8')).mode === 'full'; }
        catch (e) { /* first start or damaged preference: standard */ }
        this.cr = o.renderer || new ClusterRender('maps_x400_fullview');
        this.now = o.now || Date.now;
        this.running = this.connected = this.live = false;
        this.state = 'standard';
        this.anchor = this.until = this.retry = 0;
        this.timer = null;
        this.cr.on('ready', () => {
            if (!this.running || !this.full) return;
            this.connected = true;
            this.retry = 0;
            if (!this.cr.fullViewX400 || !this.cr.hostLayers || this.cr.backend !== 'id7') {
                this._state('unsupported');
                return;
            }
            this._state('waiting');
            this.cr.status();
            this.timer = setInterval(() => this.cr.status(), 700);
        });
        this.cr.on('disconnected', () => this._clear());
        this.cr.on('status', (text) => this._status(frame(text)));
        this.cr.on('hosting', (name, ev) => {
            if (name !== 'map' || !this.anchor) return;
            this.live = ev.state === 'live';
            if (!this.live) this._state('waiting');
        });
        this.cr.on('refused', (op, ref) => {
            if (this.anchor && (ref === this.anchor || op === 'host')) this._fallBack();
        });
        this.cr.on('layer', (ref, state) => {
            if (this.anchor && ref === this.anchor && state === 'error') this._fallBack();
        });
    }
    start() {
        if (this.running) return;
        this.running = true;
        if (this.full) this._connect();
    }
    stop() {
        this.running = false;
        this._clear();
        this.cr.close();
    }
    select(row) {
        if (row !== 0 && row !== 1) return;
        if (this.full === (row === 1)) return;
        this.full = row === 1;
        if (this.file) {
            const tmp = this.file + '.tmp';
            try {
                fs.writeFileSync(tmp, JSON.stringify({ mode: this.full ? 'full' : 'standard' }), { mode: 0o600 });
                fs.renameSync(tmp, this.file);
            } catch (e) { this.emit('unsaved'); }
        }
        if (!this.running) return;
        if (this.full) this._connect();
        else {
            this._clear();
            this.cr.close();
        }
    }
    _connect() {
        this._state('waiting');
        this.cr.connect();
    }
    _state(state) {
        if (this.state === state) return;
        this.state = state;
        this.emit('change');
    }
    _release() {
        const ref = this.anchor;
        this.anchor = 0;
        this.live = false;
        if (ref) {
            this.cr.unhost('map');
            this.cr.drop(ref);
        }
    }
    _clear() {
        clearInterval(this.timer);
        this.timer = null;
        this.connected = false;
        this._release(); // forget layers before the client replays on reconnect
        this._state(this.running && this.full ? 'waiting' : 'standard');
    }
    _fallBack() {
        this._release();
        this.retry = this.now() + 15000;
        this._state('fallback');
    }
    _status(v) {
        if (!this.running || !this.full || !this.connected || !this.cr.fullViewX400 ||
            !this.cr.hostLayers || this.cr.backend !== 'id7') return;
        const now = this.now();
        if (now < this.retry) return;
        if (!this.anchor) {
            if (!v || v.target !== 'map' || v.state !== 'shown' || v.sv !== 1) {
                this._state('waiting');
                return;
            }
            // Transparent registration layer, required for host_layers. The
            // renderer activates the host only when its panel is on screen.
            this.anchor = this.cr.image({ target: 'panel', klass: 'overlay', x: 952, y: 344,
                w: 16, h: 16, iw: 16, ih: 16, contend: false, yield: true });
            this.until = now + 4200;
            if (!this.anchor || !this.cr.pixels(this.anchor, null, Buffer.alloc(1024)) ||
                !this.cr.host('panel', PANEL)) this._fallBack();
            else this._state('waiting');
            return;
        }
        if (this.live && v && v.target === 'panel' && v.state === 'shown' && v.sv === 1 &&
            v.sx === PANEL.x && v.sy === PANEL.y && v.sw === PANEL.w && v.sh === PANEL.h) {
            this.until = now + 2100;
            this._state('full');
        } else if (now >= this.until) {
            if (v) this._fallBack();
            else { this._release(); this._state('waiting'); }
        } else this._state('waiting');
    }
}
module.exports = { CockpitFullView, PANEL, frame };
