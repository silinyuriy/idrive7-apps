'use strict';
const assert = require('assert');
const EventEmitter = require('events');
const fs = require('fs');
const os = require('os');
const path = require('path');
const R = require('../src/hud_eta_runtime.js');
const { createFont } = require('../src/hud_eta_font.js');
const { ClusterRender } = require('../src/cluster_render_client.js');

let assertions = 0;
function ok(value, label) { assertions++; assert(value, label); }
function eq(actual, expected, label) { assertions++; assert.deepStrictEqual(actual, expected, label); }
const MAP_RECT = { x: 173, y: 140, w: 453, h: 200 };
function status(rect, changed) {
    const r = rect || MAP_RECT;
    const g = Object.assign({ v: 1, id: 4, app: 'waze-on-cluster-hud', target: 'hud', state: 'shown', known: 1,
        px: r.x, py: r.y, pw: r.w, ph: r.h, pv: 1, sx: r.x, sy: r.y, sw: r.w, sh: r.h, sv: 1 }, changed);
    return 'layer 4 video of ' + g.app + ' on ' + g.target + ', content z 0: ' + g.state + '\nvideo_geometry ' + JSON.stringify(g) + '\n';
}
const MAP = status();
const SMALL_MAP = status({ x: 0, y: 14, w: 480, h: 212 });
const SMALL_CUSTOM_MAP = status({ x: 120, y: 20, w: 240, h: 106 });

class Route extends EventEmitter {
    constructor() { super(); this.value = null; this.starts = 0; this.stops = 0; }
    start() { this.starts++; return Promise.resolve(); }
    stop() { this.stops++; this.value = null; return Promise.resolve(); }
    snapshot() { return this.value; }
    update(value) { this.value = value; this.emit('change'); }
}
class Client extends EventEmitter {
    constructor() { super(); this.targets = 'map:1088x480 panel:1920x720 hud:800x480'; this.texts = true;
        this.avoidVideo = true;
        this.mapOverlap = true;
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
    prepareGuide(on) { this.calls.push(['guide_prepare', on]); }
    textsNow() { return Array.from(this.layers.values()).filter((l) => l.kind === 'text'); }
    visible() { return this.textsNow().filter((l) => l.visible); }
}

function rig() {
    const cr = new Client(), route = new Route(), navigation = new Route();
    let now = 10000, callback = null, cleared = 0;
    const runtime = new R.HudEtaRuntime({ client: cr, route, navigation, settingsFile: false, now: () => now,
        setInterval: (cb) => { callback = cb; return 1; }, clearInterval: () => { cleared++; callback = null; } });
    return { cr, route, navigation, runtime, tick: (ms) => { now += ms || 0; if (callback) callback(); }, cleared: () => cleared };
}

// Render protocol data, geometry and Cyrillic are validated independently of sockets.
eq(R.hudSize('map:1088x480,panel:1920x720,hud:480x240'), { w: 480, h: 240 }, 'parse each hello');
eq(R.hudSize('map:1088x480'), null, 'no invented HUD');
eq(R.hudSize('hud:0x480'), null, 'reject invalid dimensions');
ok(R.mapShown(MAP), 'exact producer on HUD');
ok(!R.mapShown(MAP.replace(': shown', ': waiting')), 'waiting map does not count');
ok(!R.mapShown(MAP.replace('on hud', 'on map')), 'cluster map does not count');
ok(!R.mapShown(MAP.replace('waze-on-cluster-hud', 'maps_x400_eta')), 'ETA cannot sustain itself');
const size800 = { w: 800, h: 480 };
ok(!R.videoGeometry('layer 4 video of waze-on-cluster-hud on hud, content z 0: shown\n', size800).known,
    'legacy status is not a geometry source');
ok(!R.videoGeometry(MAP + 'video_geometry {broken\n', size800).known, 'malformed geometry fails closed');
ok(!R.videoGeometry(MAP + 'layer 5 video of another-app on hud, content z 0: shown\n', size800).known,
    'an unreported second video makes the free area unknown');
ok(!R.videoGeometry(status(null, { known: 0 }), size800).known, 'transformed/composited geometry is not guessed');
ok(!R.videoGeometry(status(null, { sv: 0 }), size800).map, 'pending map alone is not proof of a shown frame');
const moving = R.videoGeometry(status(null, { py: 220 }), size800);
eq(moving.rects, [{ x: 173, y: 220, w: 453, h: 200 }, MAP_RECT], 'both shown and pending map rectangles are reserved');
const movedRows = R.sceneFor(size800, 'under', { arrival: '18:42', duration: '12 мин' }, null, moving,
    { label: 'Направо', distance: '350 м' });
ok(movedRows.filter((l) => l.visible).every((l) => !moving.rects.some((v) => R.overlaps(l, v))),
    'legacy layout remains available only for legacy pure scene tests');
const snap={arrival:'18:42',duration:'12 мин',distance:'8,4 км'},nav={label:'Направо',distance:'350 м'};
const fixed0=R.sceneFor(size800,'under',snap,null,R.videoGeometry(MAP,size800),nav,true);
const fixed1=R.sceneFor(size800,'under',snap,null,moving,nav,true);
const offsets={x:0,y:0,rowOffsets:[{x:-800,y:-130},{x:0,y:0},{x:80,y:40}]};
const separate=R.sceneFor(size800,'under',snap,offsets,moving,nav,true);
eq(separate[1],fixed1[1],'unselected arrival unchanged');
eq(separate[0].x,12,'individual maneuver can reach left edge');
ok(separate[2].y!==fixed1[2].y,'remaining trip has independent y');
eq(separate,R.sceneFor(size800,'under',snap,offsets,R.videoGeometry(MAP,size800),nav,true),'individual hints independent of map movement');
ok(separate.every(l=>l.x>=12&&l.y>=12&&l.x+l.w<=788&&l.y+l.h<=468),'individual offsets remain inside HUD');
ok(separate.every(l=>l.avoid_video&&l.map_overlap&&l.yield&&!l.contend),'individual positions do not weaken native guard');
eq(fixed0,fixed1,'fixed summary ignores pending and flushed map movement');
ok(fixed1.every(l=>l.map_overlap&&l.avoid_video&&l.yield&&!l.contend&&!l.exclusive),'native exception only for map, other video and BMW priority unchanged');
const fixedMissing=R.sceneFor(size800,'under',snap,null,moving,null,true);
eq(fixedMissing[1].y,fixed1[1].y,'absent maneuver does not move arrival');
eq(fixedMissing[2].y,fixed1[2].y,'absent maneuver does not move remaining data');
const foreign=status(null,{id:5,app:'another-app'}).replace('layer 4 video','layer 5 video');
eq(R.sceneFor(size800,'under',snap,null,R.videoGeometry(MAP+foreign,size800),nav,true),[],'foreign video blocks fixed summary');
const protocol = new ClusterRender('maps-test-no-socket');
protocol._replay = () => {};
protocol._send = () => {};
protocol._event({ ev: 'hello', text: 1, avoid_video: 1, video_geometry: 1, map_overlap: 1 });
ok(protocol.avoidVideo && protocol.mapOverlap, 'actual client understands all three capabilities');
const wire = {};
protocol._setFields(wire, { avoid_video: true, map_overlap: true });
eq(wire.map_overlap,1,'fixed map exception is requested explicitly');
eq(wire.avoid_video, 1, 'actual client transmits the safety flag as the native numeric protocol requires');
protocol._event({ ev: 'hello', text: 1 });
ok(!protocol.avoidVideo && !protocol.mapOverlap, 'reconnect to older renderer clears both capabilities');
eq(R.formatLines({ arrival: '18:42', duration: '12 мин', distance: '8,4 км' }),
    ['', 'Прибытие 18:42', '12 мин · 8,4 км'], 'explicit meaning of arrival');
eq(R.formatLines({ duration: '12 мин' }), ['', '', '12 мин'], 'no guessed ETA or distance');
eq(R.formatLines(null, { label: 'Направо', distance: '350 м' }), ['Направо · 350 м', '', ''], 'nav-only is independent of waypoints');
const font = createFont();
ok(font.glyphs.has('П'.charCodeAt(0)) && font.glyphs.has('м'.charCodeAt(0)), 'Cyrillic is in the actual native atlas');
ok(Array.from('Прибытие 0123456789:,. ·минчкм<>милиярдфут').every((c) => font.glyphs.has(c.codePointAt(0))),
    'every supported distance unit and duration character has a glyph');
font.glyphs.forEach((g) => ['x', 'y', 'w', 'h', 'left', 'top', 'advance'].forEach((k) => {
    ok(Number.isInteger(g[k]), 'native font protocol requires integral ' + k);
}));
[{ w: 800, h: 480 }, { w: 480, h: 240 }].forEach((size) => ['under', 'over'].forEach((place) => {
    const snapshot = { arrival: '23:59', duration: '143 ч 55 мин', distance: '9999,9 км' };
    const g = R.videoGeometry(size.w === 800 ? MAP : SMALL_CUSTOM_MAP, size);
    const rows = R.sceneFor(size, place, snapshot, null, g);
    ok(rows.some((row) => row.visible), 'known free geometry produces complete ETA');
    rows.filter((row) => row.visible).forEach((row) => {
        ok(row.x >= 0 && row.y >= 0 && row.x + row.w <= size.w && row.y + row.h <= size.h, 'text inside HUD dimensions');
        ok(font.measure(row.text, row.size, 0).width <= row.w, 'complete numbers and units fit');
        ok(row.yield === true && row.contend === false && row.exclusive === false && row.guide_hold === false,
            'no scene takeover or suppression of stock guidance');
        ok(row.avoid_video === true && !g.rects.some((r) => R.overlaps(row, r)), 'native guard plus non-overlapping layout');
        ok(row.size >= 17, 'font is not reduced to illegible points');
    });
}));

const renewal = rig();
renewal.runtime.start(); renewal.cr.emit('ready');
renewal.route.emit('prepare', true);
for (let i = 0; i < 4; i++) {
    renewal.tick(4000);
    renewal.route.emit('prepare', true);
    renewal.route.emit('prepare', true);
}
renewal.route.emit('prepare', false);
eq(renewal.cr.calls.filter(c => c[0] === 'guide_prepare').map(c => c[1]),
    [true,true,true,true,true,false], 'fresh active flag renews preparation while bursts collapse and cancel is immediate');
eq(renewal.cr.visible().length, 0, 'no HUD ownership during renewal');
renewal.runtime.stop();

const r = rig();
r.runtime.start();
ok(r.runtime.enabled(), 'enabled on first install');
eq(r.route.starts, 1, 'subscribe once');
r.cr.emit('ready');
eq(r.cr.visible().length, 0, 'no route means no layer');
r.route.emit('prepare', true); r.route.emit('prepare', true);
eq(r.cr.calls.filter(c => c[0] === 'guide_prepare'), [['guide_prepare',true]], 'early flag sends one preparation, no ETA required');
eq(r.cr.visible().length,0,'prepare does not claim HUD');
eq(r.cr.asks, 1, 'request geometry once while awaiting first route metadata');
r.route.emit('prepare', false);
eq(r.cr.calls.filter(c => c[0] === 'guide_prepare').slice(-1), [['guide_prepare',false]], 'cancel releases preparation');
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
r.cr.emit('status', MAP.replace(/^video_geometry .*\n/m, ''));
eq(r.cr.visible().length, 0, 'old human-readable map status without geometry is not considered safe');
eq(r.runtime.status, 'geometry', 'missing geometry is explained');
r.cr.emit('status', status(null, { known: 0 }));
eq(r.cr.visible().length, 0, 'unknown map footprint hides all text');
r.cr.emit('status', MAP);
const fixedY=r.cr.visible()[0].y;
r.cr.emit('status', status(null,{py:220}));
eq(r.cr.visible()[0].y,fixedY,'map move leaves actual runtime rows fixed');
r.runtime.settings.y = -30;
r.runtime.refresh();
eq(r.cr.visible().length, 2, 'manual offset may overlap known map');
eq(r.cr.visible()[0].y,fixedY-30,'only independent ETA offset moves text');
r.runtime.settings.y = -480;r.runtime.refresh();
ok(r.cr.visible().every(l=>l.y>=12&&l.y+l.h<=480),'manual position remains within bounds');
r.runtime.reset();
eq(r.cr.visible().length, 2, 'reset restores fixed anchor');
r.cr.mapOverlap=false;r.runtime.refresh();
eq(r.runtime.status,'update','older renderer cannot silently lose map-only guard');
eq(r.cr.visible().length,0,'older renderer does not use unrestricted overlap');
r.cr.mapOverlap=true;r.runtime.refresh();
r.cr.avoidVideo = false;
r.runtime.refresh();
eq(r.cr.visible().length, 0, 'old renderer without atomic avoidance is blocked');
eq(r.runtime.status, 'update', 'old renderer asks for service update');
r.cr.avoidVideo = true;
r.runtime.refresh();
r.navigation.update({ label: 'Направо', distance: '350 м' });
eq(r.cr.visible().map((l) => l.text), ['Направо · 350 м', 'Прибытие 18:43', '11 мин · 8 км'], 'maneuver is first, arrival and remaining values keep their meanings');
r.route.update(null);
eq(r.cr.visible().map((l) => l.text), ['Направо · 350 м'], 'fresh maneuver remains when ETA is not supplied');
r.navigation.update(null);
eq(r.cr.visible().length, 0, 'maneuver expiration hides independently');
r.route.update({ arrival: '18:43', duration: '11 мин', distance: '8 км' });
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
r.cr.emit('status', SMALL_MAP);
eq(r.cr.visible().length, 2, 'small HUD allows text over its known map');
r.cr.emit('status', SMALL_CUSTOM_MAP);
ok(r.runtime.refs.every((ref) => oldRefs.indexOf(ref) < 0), 'new native layers after reconnect');
ok(r.cr.visible().every((l) => l.x + l.w <= 480 && l.y + l.h <= 240), 'new hello dimensions applied');
r.cr.emit('refused', 'text', r.runtime.refs[0], 'unsupported');
eq(r.cr.visible().length, 0, 'renderer refusal hides');
r.tick(1000);
r.cr.emit('status', SMALL_CUSTOM_MAP);
eq(r.cr.visible().length, 0, 'refusal is latched across refresh/status events');
eq(r.runtime.status, 'unsupported', 'refusal remains visible in control panel');
r.cr.emit('disconnected');
r.cr.emit('ready');
r.cr.emit('status', SMALL_CUSTOM_MAP);
eq(r.cr.visible().length, 2, 'new renderer session can retry');
r.runtime.setEnabled(false);
eq(r.cr.layers.size, 0, 'switch off releases layers and font');
eq(r.route.stops, 1, 'switch off unsubscribes data');
eq(r.navigation.stops, 1, 'same saved switch disables maneuver reader');
eq(r.cr.closes, 1, 'switch off closes dedicated renderer connection');
r.tick(5000);
eq(r.cr.layers.size, 0, 'disabled timer cannot reconnect or resurrect data');
r.runtime.setEnabled(true);
eq(r.route.starts, 2, 'switch on restarts data');
eq(r.navigation.starts, 2, 'switch on restarts maneuver reader');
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
saved.selectNext();saved.move('up');
eq(saved.position(),{x:0,y:-10},'selected row has independent coordinates');
saved.setEnabled(false);
eq(fs.readdirSync(temp), ['hud-eta.json'], 'only ETA settings are written');
const again = new R.HudEtaRuntime({ client: new Client(), route: new Route(), settingsFile: file });
eq(again.settings, { enabled: false, place: 'over', x: -10, y: 0, rowOffsets:[{x:0,y:-10},{x:0,y:0},{x:0,y:0}] }, 'group and row settings survive restart');
again.selectNext();again.reset();eq(again.position(),{x:0,y:0},'reset affects selected row');
eq(again.settings.x,-10,'row reset preserves group');
again.setPlace('invalid');
eq(again.placement(), 'over', 'invalid RHMI row is ignored');
fs.writeFileSync(file, '{invalid');
const corrupt = new R.HudEtaRuntime({ client: new Client(), route: new Route(), settingsFile: file });
eq(corrupt.settings, { enabled: true, place: 'under', x: 0, y: 0 }, 'corrupt file is harmless');
fs.unlinkSync(file); fs.rmdirSync(temp);
console.log('HUD ETA runtime: ' + assertions + ' assertions passed');
