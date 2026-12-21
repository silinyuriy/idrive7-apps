// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';

const fs = require('fs');
const path = require('path');
const EventEmitter = require('events');
const { ClusterRender } = require('./cluster_render_client.js');
const { HudEtaRoute } = require('./hud_eta_route.js');
const { PanelTelemetry } = require('./panel_telemetry.js');
const { OverlayRenderer } = require('./panel_renderer.js');
const { validate, feather } = require('./panel_settings.js');
const { mono } = require('./redline_nav.js');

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

class FullViewClient extends ClusterRender {
    _event(ev) {
        if (ev.ev === 'hello') this.mask = ev.host_mask === 1;
        super._event(ev);
    }
    _hostMsg(msg, opts) {
        return Object.assign(super._hostMsg(msg, opts), { mask_mode: 1, mask_feather: this.feather || 52 });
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

const STATES = {
    connecting: 'Подключение к приборной панели…',
    unavailable: 'Для расширенной карты нужна совместимая служба cluster-render.',
    conflict: 'Для расширенной карты отключите Cockpit+.',
    off: 'Включите показ карты на приборной панели.',
    waiting: 'Ожидание карты от телефона…',
    live: 'Расширенная карта на приборной панели',
    center: 'Карта в центре с подсказками',
    native: 'Штатные приборы с подсказками на карте',
    speed: 'Карта в центре до получения данных о скорости',
    call: 'Приборная панель временно показывает вызов',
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
        this.navigation = opts.navigation;
        this.factory = opts.factory || ((...args) => new PanelTelemetry(...args));
        this.zoomFile = opts.zoomFile || (fs.existsSync('/dev/shm') ?
            '/dev/shm/cockpit-native-zoom' : '/tmp/cockpit-native-zoom');
        let saved;
        try { saved = JSON.parse(fs.readFileSync(this.file, 'utf8')); } catch (_) {}
        this.values = validate(saved && saved.values);
        this.onPanel = !!saved && saved.enabled === true;
        this.charging = false;
        this.explicitZoom = !!(saved && saved.explicitZoom);
        this.lastStatus = -Infinity;
        this.refresh = () => this._draw();
    }
    enabled() { return this.onPanel; }
    status() { return STATES[this.state] || ''; }
    _state(state) {
        if (state === this.state) return;
        this.state = state;
        this.emit('change');
    }
    setEnabled(on) { this.configure({}, !!on); }
    configure(delta, enabled) {
        const next = validate(Object.assign({}, this.values, delta));
        const active = enabled !== undefined ? enabled : this.enabled();
        const zoom = this.explicitZoom || delta.nativeMapZoom !== undefined;
        try {
            fs.writeFileSync(this.file + '.tmp', JSON.stringify({ enabled: active, values: next, explicitZoom: zoom }), { mode: 0o600 });
            fs.renameSync(this.file + '.tmp', this.file);
        } catch (_) { this._state('failed'); return; }
        // A map layer and a panel layer use different coordinate systems.
        // Retire the old layers before the first draw on the new target.
        if (this.cr && next.mapHostMode !== this.values.mapHostMode) this._release();
        Object.assign(this.values, next);
        this.explicitZoom = zoom;
        this.onPanel = active;
        if (active && this.started) {
            if (!this.cr) this._connect();
            else {
                this.telemetry.hub.syncDemand(this.values);
                this._poll();
                this._draw();
            }
        } else this._close();
        this.emit('change');
    }
    _zoom() {
        // Only a user-selected zoom, never on a stock 1002 migration.
        if (!this.explicitZoom || this.writtenZoom === this.values.nativeMapZoom) return;
        const tmp = this.zoomFile + '.maps-' + process.pid;
        try {
            fs.writeFileSync(tmp, String(this.values.nativeMapZoom) + '\n', { flag:'wx', mode:0o644 });
            fs.renameSync(tmp, this.zoomFile);
            this.writtenZoom = this.values.nativeMapZoom;
        } catch (_) { this._state('failed'); }
    }
    start() {
        if (this.started) return;
        this.started = true;
        if (this.onPanel) this._connect();
    }
    stop() { this.started = false; this._close(); }
    _route(on) {
        [this.route, this.navigation].forEach(feed => {
            if (!feed) return;
            if (on) feed.on('change', this.refresh);
            else feed.removeListener('change', this.refresh);
            Promise.resolve(feed.usePanel(on)).catch(e => {
                if (this.log.warn) this.log.warn('Panel guidance: ' + e.message);
            });
        });
    }
    _connect() {
        const cr = this.cr = new FullViewClient('maps_fullview', this.socket);
        this._state('connecting');
        this._route(true);
        this.telemetry = this.factory(this.route, this.navigation, this.values, this.log, value => {
            if (this.cr !== cr) return;
            if (!this.anchor || value === null || !this.video || !this.renderer) {
                this._draw();
                if (value !== null && !this.anchor && this._wantsFull() && mono() - this.lastStatus > 200) this._poll();
                return;
            }
            try {
                this.renderer.renderSpeedFast(value, this.telemetry.hub.resolvedUnits(), this.values);
            } catch (e) { this._fail(e); }
        });
        this.telemetry.start();
        cr.on('ready', () => {
            if (this.cr !== cr) return;
            const targets = String(cr.targets).split(',');
            this.supported = cr.mask && cr.hostLayers && targets.includes('map:1088x480') &&
                targets.includes('panel:1920x720') && safePanel(this.dir);
            if (!this.supported) return this._state('unavailable');
            this.retryAt = 0;
            this._poll();
        });
        cr.on('disconnected', () => {
            if (this.cr !== cr) return;
            this._release();
            this.supported = false;
            this._state('connecting');
        });
        cr.on('refused', op => {
            if (this.cr !== cr || op === 'status' || !this.renderer && !this.anchor) return;
            this._fail(Error('renderer rejected ' + op));
        });
        cr.on('layer', (ref, state) => {
            if (this.cr !== cr || !this.anchor || !this.renderer) return;
            const speed = this.renderer.layers.speed;
            if (speed && speed.ref === ref && (state === 'error' || state === 'suspended')) {
                this._fail(Error('speed layer ' + state));
            }
        });
        cr.on('hosting', (target, ev) => {
            if (this.cr !== cr || target !== 'map' || !this.anchor) return;
            this.live = ev.state === 'live';
            if (!this.live) { this.video = false; this._hide(); }
            cr.status();
        });
        cr.on('status', text => { if (this.cr === cr) this._update(text); });
        this.timer = setInterval(() => {
            this._poll();
            // The read-only indicator must work even before the phone connects.
            if (!this.video && this.telemetry) this._charging(this.telemetry.hub.snapshot(Date.now()));
        }, 500);
        this.paintTimer = setInterval(() => {
            if (this.navigation && this.navigation.readAlternate) this.navigation.readAlternate();
            // While waiting for the first hosted frame shorten the interval
            // only while the host is ready. Do not query on each speed tick.
            if (this.live && !this.video && mono() - this.lastStatus >= 150) this._poll();
            this._draw();
        }, 200);
        cr.connect();
    }
    _poll() {
        if (!this.cr || !this.cr.ready || !this.supported) return;
        if (mono() - this.lastStatus > 2400) {
            this._release();
            this._state('connecting');
        }
        this.cr.status();
    }
    _fail(e) {
        if (this.log.warn) this.log.warn('Panel: ' + e.message);
        this._release();
        this.retryAt = mono() + 3000;
        this._state('unavailable');
    }
    _wantsFull() {
        return this.values.mapHostMode === 'fullview_dials' && this.values.clusterSpeedOverlay !== 'off' &&
            this.telemetry.fresh();
    }
    _call() {
        const hub = this.telemetry.hub;
        return hub.callState > 0 || (hub.callEndedAt > 0 && Date.now() - hub.callEndedAt < 2000);
    }
    _update(text) {
        const cr = this.cr;
        if (!cr || !this.supported || !cr.ready || mono() < this.retryAt) return;
        this.lastStatus = mono();
        let feed = {};
        try { feed = JSON.parse(fs.readFileSync(this.statusFile, 'utf8')) || {}; } catch (_) {}
        const off = this.cluster() === false || feed.cluster === 0;
        const busy = /^layer \d+ \w+ of id7_cockpit_plus on panel, [^\n]*: shown(?:\s|$)/m.test(text);
        if (off || busy || this._call()) {
            this._release();
            return this._state(off ? 'off' : busy ? 'conflict' : 'call');
        }
        this._zoom();
        const full = this._wantsFull();
        const px = feather(this.values);
        if (this.anchor && (!full || px !== cr.feather)) this._release();
        const ok = !['frozen', 'error', 'unsupported'].includes(feed.state);
        if (!ok) {
            this._release();
            return this._state('waiting');
        }
        if (full && !this.anchor) {
            this._hide();
            // The compositor needs an overlapping layer before the first
            // delayed phone frame. Never punch rectangular holes in the map.
            cr.feather = px;
            this.anchor = cr.image({ target:'panel', klass:'overlay', x:958, y:78,
                w:4, h:4, z:1, contend:false, yield:true, visible:true });
            if (!this.anchor || !cr.pixels(this.anchor, null, Buffer.alloc(64)) || !cr.host('panel', HOST)) {
                return this._fail(Error('map host unavailable'));
            }
        }
        this.video = full ? this.live &&
            /^layer \d+ video of waze-on-cluster\S* on panel, [^\n]*: shown(?:\s|$)/m.test(text) :
            /^layer \d+ video of waze-on-cluster\S* on map, [^\n]*: shown(?:\s|$)/m.test(text);
        this._state(!this.video ? 'waiting' : full ? 'live' :
            this.values.mapHostMode === 'native' ? 'native' : this.values.mapHostMode === 'center_panel' ? 'center' : 'speed');
        this._draw();
    }
    _charging(t) {
        const active = !!(t && t.charging && t.charging.active);
        if (this.charging === active) return;
        this.charging = active;
        this.emit('change');
    }
    _draw() {
        if (!this.cr || !this.cr.ready || !this.telemetry || !this.supported) return;
        if (this._call() || this.anchor && !this._wantsFull() || mono() - this.lastStatus > 2400) {
            this._release();
            return;
        }
        if (!this.video || this.anchor && !this.live) return this._hide();
        try {
            const now = Date.now(), m = this.telemetry.model(now);
            this._charging(m.telemetry);
            if (this.anchor && m.telemetry.speedKmh === null) return this._release();
            if (!this.renderer) {
                this.renderer = new OverlayRenderer({ log: this.log });
                this.renderer.cr = this.cr;
            }
            const mode = this.anchor ? 'fullview_dials' : this.values.mapHostMode === 'native' ? 'native' : 'center_panel';
            const s = Object.assign({}, this.values, { mapHostMode: mode, displayTarget:'cluster', fallbackMapBar:false });
            if (!this.anchor && (s.clusterSpeedOverlay !== 'on' || !this.telemetry.fresh())) s.clusterSpeedOverlay = 'off';
            this.renderer.hostingState = this.anchor ? 'live' : '';
            this.renderer.wazeShowing = true;
            this.renderer.render(m, s, now);
            if (this.anchor && (!this.renderer.layers.speed || !this.renderer.layers.speed.visible)) throw Error('missing speed');
        } catch (e) { this._fail(e); }
    }
    _hide() {
        if (!this.renderer) return;
        const layers = this.renderer.layers;
        this.renderer = null;
        Object.keys(layers).forEach(name => this.cr.drop(layers[name].ref));
    }
    _release() {
        this.video = this.live = false;
        if (this.anchor) {
            this.cr.unhost('map');
            this.cr.drop(this.anchor);
            this.anchor = 0;
        }
        this._hide();
    }
    _close() {
        if (!this.cr) return;
        clearInterval(this.timer);
        clearInterval(this.paintTimer);
        this._release();
        const old = this.cr;
        this.cr = null;
        this.supported = false;
        this.telemetry.stop();
        this.telemetry = null;
        this._charging(null);
        old.close();
        this._route(false);
        this._state('');
    }
}

module.exports = { ClusterFullview, SharedRoute, safePanel };
