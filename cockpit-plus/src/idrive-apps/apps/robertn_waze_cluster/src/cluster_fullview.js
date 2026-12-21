// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';

const fs = require('fs');
const path = require('path');
const EventEmitter = require('events');
const { ClusterRender } = require('./cluster_render_client.js');
const { HudEtaRoute } = require('./hud_eta_route.js');
const { createFont } = require('./hud_eta_font.js');

// One read-only navigation subscription. Either consumer may be turned off
// without interrupting the other or clearing its first CarPlay destination.
class SharedRoute extends HudEtaRoute {
    start() { this.hud = true; return super.start(); }
    stop() { this.hud = false; if (!this.panel) return super.stop(); }
    usePanel(on) {
        this.panel = on;
        if (on) return super.start();
        if (!this.hud) return super.stop();
    }
}

const HOST = { target: 'map', x: 144, y: 76, w: 1632, h: 540,
    src_x: 0, src_y: 50, src_w: 1088, src_h: 360, shown: true };
const ROW = { x: 640, y: 530, w: 640, h: 54 };
// Leave the original instruments visible. Do not copy, infer or redraw speed.
// Install these before hosting and remove them when relinquishing the panel.
const WINDOWS = [
    { x: 140, y: 263, w: 504, h: 191 },
    { x: 1276, y: 263, w: 504, h: 191 }
];

class FullViewClient extends ClusterRender {
    _event(ev) {
        if (ev.ev === 'hello') this.mask = ev.host_mask === 1;
        super._event(ev);
    }
    _hostMsg(msg, opts) {
        return Object.assign(super._hostMsg(msg, opts), { mask_mode: 1, mask_feather: 52 });
    }
}

function safePanel(dir) {
    const cfg = { panel_slot: 0x203, panel_scene_id: 0x010004f8 };
    for (const name of ['cluster-render.conf', 'cluster-render.local.conf']) {
        let text;
        try { text = fs.readFileSync(path.join(dir, name), 'utf8'); }
        catch (e) { if (e.code === 'ENOENT') continue; return false; }
        for (const line of text.split('\n')) {
            const m = line.split('#')[0].match(/^\s*(panel_slot|panel_scene_id)\s*=\s*(\S+)/);
            if (m) cfg[m[1]] = Number(m[2]);
        }
    }
    return cfg.panel_slot === 0x203 && cfg.panel_scene_id === 0x010004f8;
}

function summary(data) {
    if (!data) return '';
    return [data.arrival && ('Прибытие ' + data.arrival), data.duration, data.distance].filter(Boolean).join(' · ');
}

// Use the same licensed glyphs as the HUD, without a second font asset or
// relying on an optional text shader. Redraw only on changes to the three fields.
function paint(text) {
    const font = createFont(), w = ROW.w, h = ROW.h;
    const rgba = Buffer.alloc(w * h * 4);
    if (!text) return rgba;
    const glyphs = Array.from(text, ch => font.glyphs.get(ch.codePointAt(0))).filter(Boolean);
    const advance = glyphs.reduce((sum, g) => sum + g.advance, 0);
    if (!advance) return rgba;
    const scale = Math.min(39 / font.lineHeight, (w - 44) / advance);
    let pen = (w - advance * scale) / 2;
    const edge = Math.floor(pen - 20);
    const top = (h - font.lineHeight * scale) / 2;
    for (let y = 0; y < h; ++y) {
        const inset = Math.round(16 - Math.sqrt(256 - Math.pow(Math.max(0, Math.abs(y + .5 - h / 2) - h / 2 + 16), 2)));
        for (let x = edge + inset; x < w - edge - inset; ++x) {
            const i = (y * w + x) * 4;
            rgba[i] = 9; rgba[i + 1] = 19; rgba[i + 2] = 31; rgba[i + 3] = 226;
        }
    }
    for (const g of glyphs) {
        const left = Math.round(pen + g.left * scale), y0 = Math.round(top + g.top * scale);
        const gw = Math.round(g.w * scale), gh = Math.round(g.h * scale);
        for (let y = 0; y < gh; ++y) for (let x = 0; x < gw; ++x) {
            const i = ((y0 + y) * w + left + x) * 4;
            let alpha = 0;
            for (const dy of [.25, .75]) for (const dx of [.25, .75]) {
                const iy = g.y + Math.floor((y + dy) * g.h / gh);
                alpha += font.pixels[iy * font.w + g.x + Math.floor((x + dx) * g.w / gw)];
            }
            const a = alpha / 1020;
            for (let k = 0; k < 4; ++k) rgba[i + k] += Math.round((255 - rgba[i + k]) * a);
        }
        pen += g.advance * scale;
    }
    return rgba;
}

const STATES = {
    connecting: 'Подключение к приборной панели…',
    unavailable: 'Для расширенной карты нужна совместимая служба cluster-render.',
    conflict: 'Для расширенной карты отключите Cockpit+.',
    off: 'Включите показ карты на приборной панели.',
    waiting: 'Ожидание карты от телефона…',
    live: 'Расширенная карта на приборной панели',
    failed: 'Не удалось сохранить режим карты.'
};

class ClusterFullview extends EventEmitter {
    constructor(opts) {
        super();
        this.route = opts.route;
        this.log = opts.log || {};
        this.file = opts.file || path.join(process.cwd(), 'cluster-fullview.json');
        this.statusFile = opts.statusFile || '/run/waze-on-cluster/status.json';
        this.dir = opts.confDir || '/var/opt/cluster-render';
        this.socket = opts.socketPath;
        this.cluster = opts.cluster || (() => null);
        this.onPanel = false;
        try { this.onPanel = JSON.parse(fs.readFileSync(this.file, 'utf8')).enabled === true; } catch (_) {}
        this.route.on('change', () => this._draw());
    }
    enabled() { return this.onPanel; }
    status() { return STATES[this.state] || ''; }
    _state(state) {
        if (state === this.state) return;
        this.state = state;
        this.emit('change');
    }
    setEnabled(on) {
        if (this.onPanel === on) return;
        try {
            fs.writeFileSync(this.file + '.tmp', JSON.stringify({ enabled: on }), { mode: 0o600 });
            fs.renameSync(this.file + '.tmp', this.file);
        } catch (_) { this._state('failed'); return; }
        this.onPanel = on;
        if (this.started && on) this._connect();
        else this._close();
        this.emit('change');
    }
    start() {
        if (this.started) return;
        this.started = true;
        if (this.onPanel) this._connect();
    }
    stop() { this.started = false; this._close(); }
    _route(on) {
        Promise.resolve(this.route.usePanel(on)).catch(e => {
            if (this.log.warn) this.log.warn('FullView route: ' + e.message);
        });
    }
    _connect() {
        const cr = this.cr = new FullViewClient('maps_fullview', this.socket);
        this._state('connecting');
        this._route(true);
        cr.on('ready', () => {
            const targets = String(cr.targets).split(',');
            this.supported = cr.mask && cr.hostLayers && cr.cuts && targets.includes('map:1088x480') &&
                targets.includes('panel:1920x720') && safePanel(this.dir);
            if (!this.supported) return this._state('unavailable');
            this.retryAt = 0;
            this._poll();
        });
        cr.on('disconnected', () => {
            this._release();
            this.supported = false;
            this._state('connecting');
        });
        cr.on('refused', op => {
            if (op === 'status' || !this.anchor) return;
            this._release();
            this.retryAt = Date.now() + 3000;
            this._state('unavailable');
        });
        cr.on('hosting', (target, ev) => {
            if (target !== 'map' || !this.anchor) return;
            this.live = ev.state === 'live';
            this.video = false;
            this._draw();
            if (this.live) cr.status();
        });
        cr.on('status', text => this._update(text));
        this.timer = setInterval(() => this._poll(), 600);
        cr.connect();
    }
    _poll() {
        if (!this.cr || !this.cr.ready || !this.supported) return;
        if (this.anchor && (Date.now() - this.lastStatus > 2400 || Date.now() < this.lastStatus)) {
            this._release();
            this._state('connecting');
        }
        this.cr.status();
    }
    _update(text) {
        const cr = this.cr;
        if (!cr || !this.supported || !cr.ready || Date.now() < this.retryAt) return;
        this.lastStatus = Date.now();
        let feed = {};
        try { feed = JSON.parse(fs.readFileSync(this.statusFile, 'utf8')) || {}; } catch (_) {}
        const off = this.cluster() === false || feed.cluster === 0;
        const busy = /^layer \d+ \w+ of id7_cockpit_plus on panel, [^\n]*: shown(?:\s|$)/m.test(text);
        if (off || busy) {
            this._release();
            return this._state(off ? 'off' : 'conflict');
        }
        if (!this.anchor) {
            // A host requires an overlapping layer even before the first
            // video frame. The completely transparent anchor is not a widget.
            WINDOWS.forEach((rect, i) => cr.cutout('panel', rect, i));
            this.anchor = cr.image({ target: 'panel', klass: 'overlay', x: 958, y: 78,
                w: 4, h: 4, z: 1, contend: false, yield: true, visible: true });
            cr.pixels(this.anchor, null, Buffer.alloc(64));
            cr.host('panel', HOST);
        }
        this.video = this.live && !['frozen', 'error', 'unsupported'].includes(feed.state) &&
            /^layer \d+ video of waze-on-cluster\S* on panel, [^\n]*: shown(?:\s|$)/m.test(text);
        this._state(this.video ? 'live' : 'waiting');
        this._draw();
    }
    _draw() {
        if (!this.cr || !this.anchor) return;
        const text = this.video && this.live ? summary(this.route.snapshot()) : '';
        if (!text) return this._hide();
        if (text === this.text) return;
        if (!this.row) this.row = this.cr.image(Object.assign({target: 'panel', klass: 'overlay',
            z: 12, contend: false, yield: true, visible: true}, ROW));
        if (this.cr.pixels(this.row, null, paint(text))) this.text = text;
    }
    _hide() {
        if (this.row) this.cr.drop(this.row);
        this.row = 0;
        this.text = '';
    }
    _release() {
        this._hide();
        this.video = this.live = false;
        if (!this.anchor) return;
        this.cr.unhost('map');
        this.cr.drop(this.anchor);
        this.anchor = 0;
        WINDOWS.forEach((rect, i) => this.cr.cutout('panel', null, i));
    }
    _close() {
        if (!this.cr) return;
        clearInterval(this.timer);
        this._release();
        this.cr.close();
        this.cr = null;
        this._route(false);
        this._state('');
    }
}

module.exports = { ClusterFullview, SharedRoute, summary, paint, ROW, safePanel };
