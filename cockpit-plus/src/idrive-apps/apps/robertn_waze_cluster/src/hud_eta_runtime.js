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
const { HudNavRoute } = require('./hud_nav_route.js');

const MAP_FRESH_MS = 3000;
const STATUS_EVERY_MS = 1000;
const PLACES = ['under', 'over'];
const ELEMENTS = ['All hints', 'Next maneuver', 'Arrival time', 'Remaining trip'];
const LAYER_POLICY = Object.freeze({ target: 'hud', klass: 'overlay', z: 1,
    exclusive: false, contend: false, yield: true, guide_hold: false, prewarm: false, preload: false,
    avoid_video: true });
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

function overlaps(a, b, gap) {
    const pad = gap || 0;
    return a.x < b.x + b.w + pad && a.x + a.w > b.x - pad &&
        a.y < b.y + b.h + pad && a.y + a.h > b.y - pad;
}

function clipRect(r, size) {
    const x = Math.max(0, r.x), y = Math.max(0, r.y);
    const right = Math.min(size.w, r.x + r.w), bottom = Math.min(size.h, r.y + r.h);
    return right > x && bottom > y ? { x, y, w: right - x, h: bottom - y } : null;
}

/* A versioned machine-readable renderer extension, not a reconstruction from
 * a user's saved map scale. Both last-flushed and pending video rectangles
 * matter while low upload budget holds a change. Every HUD video must have
 * known geometry; incomplete/old status cannot prove that text is safe. */
function videoGeometry(text, size) {
    const result = { map: false, known: false, rects: [], videos: [] };
    if (!size) return result;
    const hudIds = [], records = new Map();
    const lines = String(text || '').split('\n');
    let bad = false;
    lines.forEach((line) => {
        const layer = /^layer (\d+) video of (\S+) on hud, [^\n]*: (\w+)/.exec(line);
        if (layer) hudIds.push(Number(layer[1]));
        if (line.indexOf('video_geometry ') !== 0) return;
        let v;
        try { v = JSON.parse(line.slice(15)); } catch (e) { bad = true; return; }
        if (!v || v.target !== 'hud') return;
        if (v.v !== 1 || !Number.isInteger(v.id) || records.has(v.id) ||
            typeof v.app !== 'string' || typeof v.state !== 'string' ||
            [v.known, v.pv, v.sv].some((x) => x !== 0 && x !== 1) ||
            ['px', 'py', 'pw', 'ph', 'sx', 'sy', 'sw', 'sh'].some((k) =>
                !Number.isInteger(v[k]) || Math.abs(v[k]) > 8192) ||
            (v.pv && (v.pw <= 0 || v.ph <= 0)) || (v.sv && (v.sw <= 0 || v.sh <= 0))) {
            bad = true; return;
        }
        records.set(v.id, v);
    });
    if (bad || !hudIds.length || hudIds.some((id) => !records.has(id))) return result;
    records.forEach((v) => {
        if (!v.pv && !v.sv) return;
        if (!v.known) { bad = true; return; }
        const p = v.pv ? clipRect({ x: v.px, y: v.py, w: v.pw, h: v.ph }, size) : null;
        const s = v.sv ? clipRect({ x: v.sx, y: v.sy, w: v.sw, h: v.sh }, size) : null;
        if (p) result.rects.push(p);
        if (s && (!p || ['x', 'y', 'w', 'h'].some((k) => s[k] !== p[k]))) result.rects.push(s);
        result.videos.push({ id: v.id, app: v.app, pending: p, shown: s });
        if (/^waze-on-cluster(?:[-_.][\w.-]+)?$/.test(v.app) && v.state === 'shown' && v.pv && s)
            result.map = true;
    });
    result.known = !bad && result.map && result.rects.length > 0;
    return result;
}

function formatLines(snapshot, navigation) {
    return [navigation && navigation.label ?
        [navigation.label, navigation.distance].filter((v) => typeof v === 'string' && v.length).join(' · ') : '',
        snapshot && snapshot.arrival ? 'Прибытие ' + snapshot.arrival : '',
        snapshot ? [snapshot.duration, snapshot.distance].filter((v) => typeof v === 'string' && v.length).join(' · ') : ''];
}

/* Choose a proven empty rectangle from the real video edges. The two presets
 * are preferences, not reserved HUD coordinates. Manual offsets are accepted
 * only if the resulting whole card remains outside every video. A renderer
 * guard enforces the same rule atomically between status polls. */
function layoutFor(size, place, offsets, geometry, lines) {
    if (!geometry || !geometry.known || !geometry.map || !geometry.rects.length) return null;
    const small = size.w <= 480 || size.h <= 240;
    lines = lines || ['', 'Прибытие', 'остаток'];
    const heights = [small ? 25 : 31, small ? 25 : 31, small ? 19 : 23];
    const w = Math.min(size.w - 24, lines[0] ? (small ? 360 : 480) : (small ? 260 : 296));
    const h = lines.reduce((sum, line, i) => sum + (line ? heights[i] : 0), 0);
    if (!h) return null;
    const margin = 12, gap = small ? 6 : 10;
    const preferredX = clamp(Math.round(size.w * (small ? 0.9 : 0.845) - w), margin, size.w - margin - w);
    const preferredY = Math.round(size.h * (place === 'over' ? 0.217 : 0.6625));
    const xs = [preferredX, size.w - margin - w, margin], ys = [margin, size.h - margin - h];
    geometry.rects.forEach((r) => {
        xs.push(r.x - gap - w, r.x + r.w + gap);
        ys.push(r.y - gap - h, r.y + r.h + gap);
    });
    const candidates = [];
    xs.forEach((x) => ys.forEach((y) => {
        const box = { x, y, w, h };
        if (x < margin || y < margin || x + w > size.w - margin || y + h > size.h - margin ||
            geometry.rects.some((r) => overlaps(box, r, gap))) return;
        const scoreY = Math.abs(y - preferredY);
        candidates.push({ x, y, w, h, heights, gap, score: scoreY * 10000 + Math.abs(x - preferredX) });
    }));
    candidates.sort((a, b) => a.score - b.score);
    if (!candidates.length) return null;
    const box = candidates[0];
    const dx = offsets && Number.isFinite(offsets.x) ? offsets.x : 0;
    const dy = offsets && Number.isFinite(offsets.y) ? offsets.y : 0;
    box.x += dx; box.y += dy;
    if (box.x < 0 || box.y < 0 || box.x + w > size.w || box.y + h > size.h ||
        geometry.rects.some((r) => overlaps(box, r, gap))) return null;
    return box;
}

/* Fixed, screen-relative anchor. Width and all three row positions are
 * independent of map geometry and of temporarily missing route fields. */
function fixedLayoutFor(size, place, offsets, geometry, lines) {
    if (!geometry || !geometry.known || !geometry.map || !geometry.videos.length ||
        geometry.videos.some(v => v.app !== 'waze-on-cluster' && v.app !== 'waze-on-cluster-hud')) return null;
    if (!lines.some(Boolean)) return null;
    const small=size.w<=480||size.h<=240, margin=12;
    const heights=[small?25:31,small?25:31,small?19:23];
    const w=Math.min(size.w-2*margin,small?360:480);
    const h=heights.reduce((n,x)=>n+x,0);
    if(w<=0||h>size.h-2*margin)return null;
    const dx=offsets&&Number.isFinite(offsets.x)?offsets.x:0;
    const dy=offsets&&Number.isFinite(offsets.y)?offsets.y:0;
    const x=clamp(Math.round(size.w*(small?0.9:0.845)-w)+dx,margin,size.w-margin-w);
    const y=clamp(Math.round(size.h*(place==='over'?0.217:0.6625))+dy,margin,size.h-margin-h);
    return {x,y,w,h,heights};
}

/* Pure scene description: used unchanged by runtime and native-renderer
 * visual tests. Text size is fitted by the actual bundled font, never by
 * shortening a number or dropping its unit. Missing fields are empty. */
function sceneFor(size, place, snapshot, offsets, geometry, navigation, fixed) {
    const lines = formatLines(snapshot, navigation);
    const box = (fixed ? fixedLayoutFor : layoutFor)(size, place, offsets, geometry, lines), font = createFont();
    if (!box) return [];
    let y = box.y, fits = true;
    const rows = lines.map((text, i) => {
        const h = box.heights[i];
        const width = font.measure(text, h, 0).width;
        const textSize = width > box.w ? Math.max(1, h * (box.w - 2) / width) : h;
        if (text && textSize < (size.w <= 480 ? 17 : 20)) fits = false;
        const individual = fixed && offsets && offsets.rowOffsets && offsets.rowOffsets[i];
        let x = box.x, yy = y, w = box.w;
        if (individual && (individual.x || individual.y)) {
            // Right-aligned text uses a screen-relative anchor, not map geometry.
            // Tight width lets the user reach the left edge without clipping.
            w = Math.min(box.w, Math.max(4, Math.ceil(font.measure(text, textSize, 0).width) + 4));
            x = clamp(box.x + box.w + individual.x - w, 12, size.w - 12 - w);
            yy = clamp(y + individual.y, 12, size.h - 12 - h);
        }
        const row = Object.assign({}, LAYER_POLICY, { map_overlap: !!fixed, x, y: yy, w, h,
            size: textSize, max: 96, align: 'right', color: [1, 1, 1, i === 2 ? 0.88 : 1], text,
            visible: !!text });
        if (fixed || text) y += h;
        return row;
    });
    return fits ? rows : [];
}

function cleanSettings(raw) {
    raw = raw && typeof raw === 'object' ? raw : {};
    const clean = { enabled: raw.enabled !== false, place: raw.place === 'over' ? 'over' : 'under',
        x: Number.isInteger(raw.x) ? clamp(raw.x, -800, 800) : 0,
        y: Number.isInteger(raw.y) ? clamp(raw.y, -480, 480) : 0 };
    if (Array.isArray(raw.rowOffsets)) clean.rowOffsets = [0,1,2].map(i => {
        const p = raw.rowOffsets[i] || {};
        return { x: Number.isInteger(p.x) ? clamp(p.x,-800,800) : 0,
            y: Number.isInteger(p.y) ? clamp(p.y,-480,480) : 0 };
    });
    return clean;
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
        this.editElement = 0;
        this.cr = o.client || new ClusterRender('maps_x400_eta');
        this.route = o.route || new HudEtaRoute(o.someipBuilders, this.log);
        this.navigation = o.navigation || new HudNavRoute(o.someipBuilders, this.log, { route: this.route });
        this.started = false;
        this.connected = false;
        this.size = null;
        this.mapAt = null;
        this.mapOnHud = false;
        this.geometry = null;
        this.lastAsk = -Infinity;
        this.refs = [];
        this.fontRef = null;
        this.renderShown = new Set();
        this.renderBlocked = new Set();
        this.refused = false;
        this.status = 'off';
        this.lastRows = [];
        this.guidePrepare = false;
        this.guidePrepareAt = -Infinity;
        this.route.on('prepare', (on) => {
            if (!this.started || !this.enabled()) return;
            // Renew only on fresh positive phone samples. Coalesce repeated
            // callbacks within a burst, without throttling cancellation.
            const now = this.now(), age = now - this.guidePrepareAt;
            if (this.guidePrepare === on && (!on || (age >= 0 && age < 3000))) return;
            this.guidePrepare = on === true;
            this.guidePrepareAt = now;
            if (this.connected && typeof this.cr.prepareGuide === 'function')
                this.cr.prepareGuide(this.guidePrepare);
            this.refresh();
        });
        this.route.on('change', () => this.refresh());
        this.navigation.on('change', () => this.refresh());
        this.cr.on('ready', () => {
            this.connected = true;
            this.size = hudSize(this.cr.targets);
            this.mapAt = null;
            this.mapOnHud = false;
            this.geometry = null;
            this.refused = false;
            this._dropScene();
            this.lastAsk = -Infinity;
            if (this.guidePrepare && this.now() >= this.guidePrepareAt && this.now() - this.guidePrepareAt < 12000 &&
                typeof this.cr.prepareGuide === 'function') this.cr.prepareGuide(true);
            this.refresh();
        });
        this.cr.on('disconnected', () => {
            this.connected = false;
            this.mapAt = null;
            this.mapOnHud = false;
            this.geometry = null;
            /* Remove retained layers too: a reconnect cannot replay stale ETA. */
            this._dropScene();
            this.refresh();
        });
        this.cr.on('target', (name, state) => {
            if (name === 'hud' && state === 'shown' && this.connected && !this.mapOnHud) {
                this.lastAsk = -Infinity;
                this.refresh();
            }
            if (name === 'hud' && state !== 'shown') {
                this.mapAt = null;
                this.mapOnHud = false;
                this.geometry = null;
                this._hide();
                this._status('map');
            }
        });
        this.cr.on('status', (text) => {
            // No snapshot arrived. Keep the existing, geometry-checked result
            // only until its original deadline. A real negative reply, bad
            // geometry or target loss always withdraws text immediately.
            if (!String(text || '').trim()) {
                this.lastAsk = Math.min(this.lastAsk, this.now() - STATUS_EVERY_MS + 250);
                return;
            }
            this.mapAt = this.now();
            this.mapOnHud = mapShown(text);
            this.geometry = videoGeometry(text, this.size);
            this.refresh();
        });
        this.cr.on('layer', (ref, state, reason) => {
            if (this.refs.indexOf(ref) < 0) return;
            if (state === 'shown') this.renderShown.add(ref);
            else this.renderShown.delete(ref);
            if (state === 'suspended' && /video/.test(reason || '')) this.renderBlocked.add(ref);
            else this.renderBlocked.delete(ref);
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
    position() {
        const p = this.editElement ? ((this.settings.rowOffsets || [])[this.editElement - 1] || {x:0,y:0}) : this.settings;
        return { x: p.x, y: p.y };
    }
    groupPosition() { return { x: this.settings.x, y: this.settings.y, rowOffsets: this.settings.rowOffsets }; }
    elementName() { return ELEMENTS[this.editElement]; }
    selectNext() {
        this.editElement = (this.editElement + 1) % ELEMENTS.length;
        this.emit('settings');
    }
    _selectedOffset() {
        if (!this.editElement) return this.settings;
        if (!this.settings.rowOffsets) this.settings.rowOffsets = [0,1,2].map(() => ({x:0,y:0}));
        return this.settings.rowOffsets[this.editElement - 1];
    }

    mapMovedAway() {
        this.mapAt = null;
        this.mapOnHud = false;
        this.geometry = null;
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
        // A preset changes the group anchor but preserves individual tuning.
        this._save();
        this.refresh();
        this.emit('settings');
    }

    move(dir) {
        const step = this.size && this.size.w <= 480 ? 5 : 10;
        const deltas = { left: [-step, 0], right: [step, 0], up: [0, -step], down: [0, step] };
        if (!deltas[dir]) return;
        const d = deltas[dir];
        const p = this._selectedOffset();
        p.x = clamp(p.x + d[0], -800, 800);
        p.y = clamp(p.y + d[1], -480, 480);
        this._save();
        this.refresh();
        this.emit('settings');
    }

    reset() {
        const p = this._selectedOffset();
        p.x = 0; p.y = 0;
        if (!this.editElement) delete this.settings.rowOffsets;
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
        Promise.resolve(this.navigation.start()).catch((e) => this.log.warn('HUD maneuver: ' + e.message));
        this.cr.connect();
    }

    _stopWork() {
        if (this.connected && typeof this.cr.prepareGuide === 'function') this.cr.prepareGuide(false);
        this.guidePrepare = false; this.guidePrepareAt = -Infinity;
        this._dropScene();
        this.connected = false;
        this.mapAt = null;
        this.mapOnHud = false;
        this.geometry = null;
        this.size = null;
        this.refused = false;
        this.cr.close();
        Promise.resolve(this.navigation.stop()).catch((e) => this.log.warn('HUD maneuver stop: ' + e.message));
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
        this.renderBlocked.clear();
    }

    _dropScene() {
        this.refs.forEach((ref) => this.cr.drop(ref));
        if (this.fontRef) this.cr.drop(this.fontRef);
        this.refs = [];
        this.fontRef = null;
        this.lastRows = [];
        this.renderShown.clear();
        this.renderBlocked.clear();
    }

    refresh() {
        const now = this.now();
        const data = this.started && this.enabled() ? this.route.snapshot(now) : null;
        const navigation = this.started && this.enabled() ? this.navigation.snapshot() : null;
        // Fetch geometry while the phone prepares the first route, without
        // showing any text or owning a slot. Keep the normal freshness check.
        const preparing = this.guidePrepare && now >= this.guidePrepareAt && now - this.guidePrepareAt < 12000;
        if (this.connected && (data || navigation || preparing) && now - this.lastAsk >= STATUS_EVERY_MS) {
            this.lastAsk = now;
            this.cr.status();
        }
        let reason = null;
        if (!this.started || !this.enabled()) reason = 'off';
        else if (!this.connected) reason = 'connecting';
        else if (!this.size) reason = 'hud';
        else if (!this.cr.texts || this.refused) reason = 'unsupported';
        else if (!this.cr.avoidVideo || !this.cr.mapOverlap) reason = 'update';
        else if (!formatLines(data, navigation).some(Boolean)) reason = 'route';
        else if (!this.mapOnHud || this.mapAt === null || now < this.mapAt || now - this.mapAt >= MAP_FRESH_MS) reason = 'map';
        else if (!this.geometry || !this.geometry.known) reason = 'geometry';
        if (reason) {
            this._hide();
            this._status(reason);
            return;
        }
        const rows = sceneFor(this.size, this.placement(), data, this.groupPosition(), this.geometry, navigation, true);
        if (!rows.length) { this._hide(); this._status('space'); return; }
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
        if (!this.refs.every(Boolean) || this.refs.length !== 3) this._status('unsupported');
        else this._status(rows.every((row, i) => !row.visible || this.renderShown.has(this.refs[i])) ? 'shown' :
            this.renderBlocked.size ? 'space' : 'sending');
    }
}

module.exports = { HudEtaRuntime, MAP_FRESH_MS, STATUS_EVERY_MS, PLACES, LAYER_POLICY,
    hudSize, mapShown, videoGeometry, overlaps, layoutFor, fixedLayoutFor, formatLines, sceneFor, cleanSettings };
