/* SPDX-License-Identifier: GPL-3.0-or-later
 * HUD ETA integration for Maps X400. Uses the shared renderer; never changes
 * the map's target, geometry, driver profile, or hud_keep_shown preference.
 * Fresh-map gating follows ETA Bar (MIT; see LICENSE-ETA.txt). */
'use strict';

const EventEmitter = require('events');
const fs = require('fs');
const path = require('path');
const { ClusterRender } = require('./cluster_render_client.js');
const { createFont } = require('./hud_eta_font.js');
const { HudEtaRoute } = require('./hud_eta_route.js');

const MAP_FRESH_MS = 3000;
const STATUS_EVERY_MS = 1000;
const PLACES = ['under', 'over'];
const LAYER_POLICY = Object.freeze({ target: 'hud', klass: 'overlay', z: 1,
    exclusive: false, contend: false, yield: true, guide_hold: false, prewarm: false, preload: false });
const noop = () => {};
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));

function hudSize(targets) {
    const m = /(?:^|[,;\s])hud:(\d+)x(\d+)(?=$|[,;\s])/.exec(String(targets || ''));
    if (!m) return null;
    const w = Number(m[1]), h = Number(m[2]);
    return w >= 240 && w <= 1920 && h >= 160 && h <= 1080 ? { w, h } : null;
}

function mapShown(text) {
    return /^layer \d+ \w+ of waze-on-cluster\S* on hud, [^\n]*: shown(?:\s|$)/m.test(String(text || ''));
}

/* Presets describe the target, not the live map rectangle: the renderer's
 * status does not expose that rectangle. Offsets move ETA alone. The visible
 * windshield crop differs by car and is not inferred from these dimensions. */
function layoutFor(size, place, offsets) {
    const small = size.w <= 480 || size.h <= 240;
    const w = Math.min(size.w - 24, small ? 260 : 296);
    const topH = small ? 25 : 31, subH = small ? 19 : 23;
    const h = topH + subH;
    const x = small ? Math.round(size.w * 0.9 - w) : Math.round(size.w * 0.845 - w);
    const y = Math.round(size.h * (place === 'over' ? 0.217 : 0.6625));
    const dx = offsets && Number.isFinite(offsets.x) ? offsets.x : 0;
    const dy = offsets && Number.isFinite(offsets.y) ? offsets.y : 0;
    return { x: clamp(x + dx, 0, size.w - w), y: clamp(y + dy, 0, size.h - h), w, h, topH, subH };
}

function formatLines(snapshot) {
    if (!snapshot) return ['', ''];
    return [snapshot.arrival ? 'Прибытие ' + snapshot.arrival : '',
        [snapshot.duration, snapshot.distance].filter((v) => typeof v === 'string' && v.length).join(' · ')];
}

/* Pure scene description: used unchanged by runtime and native-renderer
 * visual tests. Text size is fitted by the actual bundled font, never by
 * shortening a number or dropping its unit. Missing fields are empty. */
function sceneFor(size, place, snapshot, offsets) {
    const box = layoutFor(size, place, offsets), lines = formatLines(snapshot), font = createFont();
    return lines.map((text, i) => {
        const h = i ? box.subH : box.topH;
        const width = font.measure(text, h, 0).width;
        const textSize = width > box.w ? Math.max(1, h * (box.w - 2) / width) : h;
        return Object.assign({}, LAYER_POLICY, { x: box.x, y: box.y + (i ? box.topH : 0), w: box.w, h,
            size: textSize, max: 96, align: 'right', color: [1, 1, 1, i ? 0.88 : 1], text,
            visible: !!text });
    });
}

function cleanSettings(raw) {
    raw = raw && typeof raw === 'object' ? raw : {};
    return { enabled: raw.enabled !== false, place: raw.place === 'over' ? 'over' : 'under',
        x: Number.isInteger(raw.x) ? clamp(raw.x, -800, 800) : 0,
        y: Number.isInteger(raw.y) ? clamp(raw.y, -480, 480) : 0 };
}

class HudEtaRuntime extends EventEmitter {
    constructor(options) {
        super();
        const o = options || {};
        this.log = o.log || { info: noop, warn: noop };
        this.now = o.now || Date.now;
        this._every = o.setInterval || setInterval;
        this._clearEvery = o.clearInterval || clearInterval;
        /* OAP's cwd is its private persistent data directory (as in kit/mgu). */
        this.file = o.settingsFile === false ? null : (o.settingsFile || path.join(process.cwd(), 'hud-eta.json'));
        let saved = null;
        try { if (this.file) saved = JSON.parse(fs.readFileSync(this.file, 'utf8')); } catch (e) { /* first install */ }
        this.settings = cleanSettings(saved);
        this.cr = o.client || new ClusterRender('maps_x400_eta');
        this.route = o.route || new HudEtaRoute(o.someipBuilders, this.log);
        this.started = false;
        this.connected = false;
        this.size = null;
        this.mapAt = null;
        this.mapOnHud = false;
        this.lastAsk = -Infinity;
        this.refs = [];
        this.fontRef = null;
        this.renderShown = new Set();
        this.refused = false;
        this.status = 'off';
        this.lastRows = [];
        this.route.on('change', () => this.refresh());
        this.cr.on('ready', () => {
            this.connected = true;
            this.size = hudSize(this.cr.targets);
            this.mapAt = null;
            this.mapOnHud = false;
            this.refused = false;
            this._dropScene();
            this.lastAsk = -Infinity;
            this.refresh();
        });
        this.cr.on('disconnected', () => {
            this.connected = false;
            this.mapAt = null;
            this.mapOnHud = false;
            /* Remove retained layers too: a reconnect cannot replay stale ETA. */
            this._dropScene();
            this.refresh();
        });
        this.cr.on('target', (name, state) => {
            if (name === 'hud' && state !== 'shown') {
                this.mapAt = null;
                this.mapOnHud = false;
                this._hide();
                this._status('map');
            }
        });
        this.cr.on('status', (text) => {
            this.mapAt = this.now();
            this.mapOnHud = mapShown(text);
            this.refresh();
        });
        this.cr.on('layer', (ref, state) => {
            if (this.refs.indexOf(ref) < 0) return;
            if (state === 'shown') this.renderShown.add(ref);
            else this.renderShown.delete(ref);
            this.refresh();
        });
        this.cr.on('refused', (op, ref, reason) => {
            if (this.refs.indexOf(ref) >= 0 || ref === this.fontRef) {
                this.refused = true;
                this._hide();
                this._status('unsupported');
                this.log.warn('HUD ETA renderer refused ' + op + ': ' + reason);
            }
        });
    }

    enabled() { return this.settings.enabled; }
    placement() { return this.settings.place; }
    position() { return { x: this.settings.x, y: this.settings.y }; }

    mapMovedAway() {
        this.mapAt = null;
        this.mapOnHud = false;
        this._hide();
        this._status('map');
    }

    _save() {
        if (!this.file) return;
        const tmp = this.file + '.tmp';
        try {
            fs.writeFileSync(tmp, JSON.stringify(this.settings) + '\n', { mode: 0o600 });
            fs.renameSync(tmp, this.file);
        } catch (e) { this.log.warn('HUD ETA settings not saved: ' + e.message); }
    }

    setEnabled(on) {
        on = !!on;
        if (this.settings.enabled === on) return;
        this.settings.enabled = on;
        this._save();
        if (this.started) {
            if (on) this._startWork();
            else this._stopWork();
        }
        this.refresh();
        this.emit('settings');
    }

    setPlace(place) {
        if (PLACES.indexOf(place) < 0 || place === this.settings.place) return;
        this.settings.place = place;
        this.settings.x = 0;
        this.settings.y = 0;
        this._save();
        this.refresh();
        this.emit('settings');
    }

    move(dir) {
        const step = this.size && this.size.w <= 480 ? 5 : 10;
        const deltas = { left: [-step, 0], right: [step, 0], up: [0, -step], down: [0, step] };
        if (!deltas[dir]) return;
        const d = deltas[dir];
        this.settings.x = clamp(this.settings.x + d[0], -800, 800);
        this.settings.y = clamp(this.settings.y + d[1], -480, 480);
        this._save();
        this.refresh();
        this.emit('settings');
    }

    reset() {
        this.settings.x = 0;
        this.settings.y = 0;
        this._save();
        this.refresh();
        this.emit('settings');
    }

    start() {
        if (this.started) return;
        this.started = true;
        this.timer = this._every(() => this.refresh(), 250);
        if (this.timer && this.timer.unref) this.timer.unref();
        if (this.enabled()) this._startWork();
        this.refresh();
    }

    _startWork() {
        Promise.resolve(this.route.start()).catch((e) => this.log.warn('HUD ETA navigation: ' + e.message));
        this.cr.connect();
    }

    _stopWork() {
        this._dropScene();
        this.connected = false;
        this.mapAt = null;
        this.mapOnHud = false;
        this.size = null;
        this.refused = false;
        this.cr.close();
        Promise.resolve(this.route.stop()).catch((e) => this.log.warn('HUD ETA stop: ' + e.message));
    }

    stop() {
        if (!this.started) return;
        this.started = false;
        this._clearEvery(this.timer);
        this.timer = null;
        this._stopWork();
        this._status('off');
    }

    _status(code) {
        if (code === this.status) return;
        this.status = code;
        this.emit('change');
    }

    _hide() {
        this.refs.forEach((ref, i) => {
            if (this.lastRows[i] && this.lastRows[i].visible) this.cr.set(ref, { visible: false });
        });
        this.lastRows = [];
        this.renderShown.clear();
    }

    _dropScene() {
        this.refs.forEach((ref) => this.cr.drop(ref));
        if (this.fontRef) this.cr.drop(this.fontRef);
        this.refs = [];
        this.fontRef = null;
        this.lastRows = [];
        this.renderShown.clear();
    }

    refresh() {
        const now = this.now();
        const data = this.started && this.enabled() ? this.route.snapshot(now) : null;
        if (this.connected && data && now - this.lastAsk >= STATUS_EVERY_MS) {
            this.lastAsk = now;
            this.cr.status();
        }
        let reason = null;
        if (!this.started || !this.enabled()) reason = 'off';
        else if (!this.connected) reason = 'connecting';
        else if (!this.size) reason = 'hud';
        else if (!this.cr.texts || this.refused) reason = 'unsupported';
        else if (!data || !formatLines(data).some(Boolean)) reason = 'route';
        else if (!this.mapOnHud || this.mapAt === null || now < this.mapAt || now - this.mapAt >= MAP_FRESH_MS) reason = 'map';
        if (reason) {
            this._hide();
            this._status(reason);
            return;
        }
        const rows = sceneFor(this.size, this.placement(), data, this.position());
        if (!this.fontRef) this.fontRef = createFont().asset(this.cr, 'hud');
        if (!this.fontRef) { this._status('unsupported'); return; }
        rows.forEach((row, i) => {
            if (!this.refs[i]) {
                this.refs[i] = this.cr.text(Object.assign({}, row, { font: this.fontRef, visible: false }));
                if (!this.refs[i]) return;
            }
            const ref = this.refs[i], previous = this.lastRows[i];
            const geometry = { x: row.x, y: row.y, w: row.w, h: row.h };
            if (!previous || ['x', 'y', 'w', 'h'].some((k) => previous[k] !== row[k])) this.cr.set(ref, geometry);
            if (!previous || previous.size !== row.size) this.cr.textStyle(ref, { size: row.size });
            if (!previous || previous.text !== row.text) this.cr.setText(ref, row.text);
            if (!previous || previous.visible !== row.visible) this.cr.set(ref, { visible: row.visible });
        });
        this.lastRows = rows;
        if (!this.refs.every(Boolean) || this.refs.length !== 2) this._status('unsupported');
        else this._status(rows.every((row, i) => !row.visible || this.renderShown.has(this.refs[i])) ? 'shown' : 'sending');
    }
}

module.exports = { HudEtaRuntime, MAP_FRESH_MS, STATUS_EVERY_MS, PLACES, LAYER_POLICY,
    hudSize, mapShown, layoutFor, formatLines, sceneFor, cleanSettings };
