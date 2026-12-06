'use strict';
const assert = require('assert');
const EventEmitter = require('events');
const fs = require('fs');
const os = require('os');
const path = require('path');
const R = require('../src/hud_eta_runtime.js');
const { createFont } = require('../src/hud_eta_font.js');

let assertions = 0;
function ok(value, label) { assertions++; assert(value, label); }
function eq(actual, expected, label) { assertions++; assert.deepStrictEqual(actual, expected, label); }
const MAP = 'layer 4 video of waze-on-cluster-hud on hud, content z 0: shown\n';

class Route extends EventEmitter {
    constructor() { super(); this.value = null; this.starts = 0; this.stops = 0; }
    start() { this.starts++; return Promise.resolve(); }
    stop() { this.stops++; this.value = null; return Promise.resolve(); }
    snapshot() { return this.value; }
    update(value) { this.value = value; this.emit('change'); }
}
class Client extends EventEmitter {
    constructor() { super(); this.targets = 'map:1088x480 panel:1920x720 hud:800x480'; this.texts = true;
        this.layers = new Map(); this.calls = []; this.ref = 1; this.asks = 0; this.closes = 0; }
    connect() { this.calls.push(['connect']); }
    close() { this.closes++; this.calls.push(['close']); }
    font(o) { const r = this.ref++; this.layers.set(r, { kind: 'font', o }); this.calls.push(['font', r, o]); return r; }
    text(o) { const r = this.ref++; this.layers.set(r, Object.assign({ kind: 'text' }, o)); this.calls.push(['text', r, o]); return r; }
    set(r, o) { Object.assign(this.layers.get(r), o); this.calls.push(['set', r, o]); }
    setText(r, s) { this.layers.get(r).text = s; this.calls.push(['setText', r, s]); }
    textStyle(r, o) { Object.assign(this.layers.get(r), o); this.calls.push(['textStyle', r, o]); }
    drop(r) { this.layers.delete(r); this.calls.push(['drop', r]); }
    status() { this.asks++; }
    textsNow() { return Array.from(this.layers.values()).filter((l) => l.kind === 'text'); }
    visible() { return this.textsNow().filter((l) => l.visible); }
}

function rig() {
    const cr = new Client(), route = new Route();
    let now = 10000, callback = null, cleared = 0;
    const runtime = new R.HudEtaRuntime({ client: cr, route, settingsFile: false, now: () => now,
        setInterval: (cb) => { callback = cb; return 1; }, clearInterval: () => { cleared++; callback = null; } });
    return { cr, route, runtime, tick: (ms) => { now += ms || 0; if (callback) callback(); }, cleared: () => cleared };
}

// Render protocol data, geometry and Cyrillic are validated independently of sockets.
eq(R.hudSize('map:1088x480,panel:1920x720,hud:480x240'), { w: 480, h: 240 }, 'parse each hello');
eq(R.hudSize('map:1088x480'), null, 'no invented HUD');
eq(R.hudSize('hud:0x480'), null, 'reject invalid dimensions');
ok(R.mapShown(MAP), 'exact producer on HUD');
ok(!R.mapShown(MAP.replace(': shown', ': waiting')), 'waiting map does not count');
ok(!R.mapShown(MAP.replace('on hud', 'on map')), 'cluster map does not count');
ok(!R.mapShown(MAP.replace('waze-on-cluster-hud', 'maps_x400_eta')), 'ETA cannot sustain itself');
eq(R.formatLines({ arrival: '18:42', duration: '12 мин', distance: '8,4 км' }),
    ['Прибытие 18:42', '12 мин · 8,4 км'], 'explicit meaning of arrival');
eq(R.formatLines({ duration: '12 мин' }), ['', '12 мин'], 'no guessed ETA or distance');
const font = createFont();
ok(font.glyphs.has('П'.charCodeAt(0)) && font.glyphs.has('м'.charCodeAt(0)), 'Cyrillic is in the actual native atlas');
ok(Array.from('Прибытие 0123456789:,. ·минчкм<>милиярдфут').every((c) => font.glyphs.has(c.codePointAt(0))),
    'every supported distance unit and duration character has a glyph');
font.glyphs.forEach((g) => ['x', 'y', 'w', 'h', 'left', 'top', 'advance'].forEach((k) => {
    ok(Number.isInteger(g[k]), 'native font protocol requires integral ' + k);
}));
[{ w: 800, h: 480 }, { w: 480, h: 240 }].forEach((size) => ['under', 'over'].forEach((place) => {
    const snapshot = { arrival: '23:59', duration: '143 ч 55 мин', distance: '9999,9 км' };
    R.sceneFor(size, place, snapshot).forEach((row) => {
        ok(row.x >= 0 && row.y >= 0 && row.x + row.w <= size.w && row.y + row.h <= size.h, 'text inside HUD dimensions');
        ok(font.measure(row.text, row.size, 0).width <= row.w, 'complete numbers and units fit');
        ok(row.yield === true && row.contend === false && row.exclusive === false && row.guide_hold === false,
            'no scene takeover or suppression of stock guidance');
    });
}));

const r = rig();
r.runtime.start();
ok(r.runtime.enabled(), 'enabled on first install');
eq(r.route.starts, 1, 'subscribe once');
r.cr.emit('ready');
eq(r.cr.visible().length, 0, 'no route means no layer');
r.route.update({ arrival: '18:42', duration: '12 мин', distance: '8,4 км' });
eq(r.cr.visible().length, 0, 'route alone cannot claim HUD');
eq(r.runtime.status, 'map', 'waiting for fresh map evidence');
r.cr.emit('status', MAP);
eq(r.cr.visible().map((l) => l.text), ['Прибытие 18:42', '12 мин · 8,4 км'], 'visible only after fresh map status');
eq(r.runtime.status, 'sending', 'does not claim shown before native acknowledgement');
r.runtime.refs.forEach((ref) => r.cr.emit('layer', ref, 'shown'));
eq(r.runtime.status, 'shown', 'renderer acknowledges visible layers');
const noChange = r.cr.calls.length;
r.tick(250);
eq(r.cr.calls.length, noChange, 'unchanged content sends no frame or redundant layer mutation');
r.route.update({ arrival: null, duration: '9 мин', distance: null });
eq(r.cr.visible().map((l) => l.text), ['9 мин'], 'missing arrival and distance clear old values');
r.route.update(null);
eq(r.cr.visible().length, 0, 'route ended hides immediately');
r.route.update({ arrival: '18:43', duration: '11 мин', distance: '8 км' });
r.cr.emit('status', MAP);
r.tick(R.MAP_FRESH_MS);
eq(r.cr.visible().length, 0, 'status expiry hides even if map last said shown');
r.cr.emit('status', MAP);
eq(r.cr.visible().length, 2, 'fresh map restores current route');
r.cr.emit('target', 'hud', 'waiting');
eq(r.cr.visible().length, 0, 'BMW HUD takeover or pop-up hides immediately');
r.tick(250);
eq(r.cr.visible().length, 0, 'popup cannot be undone by stale map evidence');
r.cr.emit('status', MAP);
r.runtime.mapMovedAway();
eq(r.cr.visible().length, 0, 'UI target move hides before next poll');
r.cr.emit('status', MAP);
const oldRefs = r.runtime.refs.slice();
r.cr.emit('disconnected');
eq(r.cr.layers.size, 0, 'disconnect drops retained text/font: no stale reconnect replay');
r.cr.targets = 'hud:480x240';
r.cr.emit('ready');
eq(r.cr.layers.size, 0, 'reconnect waits for new map evidence');
r.cr.emit('status', MAP);
ok(r.runtime.refs.every((ref) => oldRefs.indexOf(ref) < 0), 'new native layers after reconnect');
ok(r.cr.visible().every((l) => l.x + l.w <= 480 && l.y + l.h <= 240), 'new hello dimensions applied');
r.cr.emit('refused', 'text', r.runtime.refs[0], 'unsupported');
eq(r.cr.visible().length, 0, 'renderer refusal hides');
r.tick(1000);
r.cr.emit('status', MAP);
eq(r.cr.visible().length, 0, 'refusal is latched across refresh/status events');
eq(r.runtime.status, 'unsupported', 'refusal remains visible in control panel');
r.cr.emit('disconnected');
r.cr.emit('ready');
r.cr.emit('status', MAP);
eq(r.cr.visible().length, 2, 'new renderer session can retry');
r.runtime.setEnabled(false);
eq(r.cr.layers.size, 0, 'switch off releases layers and font');
eq(r.route.stops, 1, 'switch off unsubscribes data');
eq(r.cr.closes, 1, 'switch off closes dedicated renderer connection');
r.tick(5000);
eq(r.cr.layers.size, 0, 'disabled timer cannot reconnect or resurrect data');
r.runtime.setEnabled(true);
eq(r.route.starts, 2, 'switch on restarts data');
r.cr.emit('ready');
r.cr.emit('status', MAP);
eq(r.cr.visible().length, 0, 'old route is not cached through off/on');
r.runtime.stop();
eq(r.cleared(), 1, 'shutdown clears timer');
eq(r.route.stops, 2, 'shutdown stops source');
ok(!r.cr.calls.some((c) => c[0] === 'control'), 'runtime has no map-control command path');

// Only its own private file is persisted; corrupt/foreign settings cannot leak
// into the map's own configuration or disable future installations by accident.
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'maps-eta-test-'));
const file = path.join(temp, 'hud-eta.json');
const saved = new R.HudEtaRuntime({ client: new Client(), route: new Route(), settingsFile: file });
saved.setPlace('over');
saved.move('left');
saved.setEnabled(false);
eq(fs.readdirSync(temp), ['hud-eta.json'], 'only ETA settings are written');
const again = new R.HudEtaRuntime({ client: new Client(), route: new Route(), settingsFile: file });
eq(again.settings, { enabled: false, place: 'over', x: -10, y: 0 }, 'settings survive restart');
again.setPlace('invalid');
eq(again.placement(), 'over', 'invalid RHMI row is ignored');
fs.writeFileSync(file, '{invalid');
const corrupt = new R.HudEtaRuntime({ client: new Client(), route: new Route(), settingsFile: file });
eq(corrupt.settings, { enabled: true, place: 'under', x: 0, y: 0 }, 'corrupt file is harmless');
fs.unlinkSync(file); fs.rmdirSync(temp);
console.log('HUD ETA runtime: ' + assertions + ' assertions passed');
