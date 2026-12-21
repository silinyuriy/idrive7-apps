/* SPDX-License-Identifier: GPL-3.0-only */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const EventEmitter = require('events');
const { CockpitFullView, PANEL, frame } = require('../src/cockpit_fullview.js');

class Mock extends EventEmitter {
    constructor() {
        super();
        this.hostLayers = this.fullViewX400 = true;
        this.backend = 'id7';
        this.calls = [];
    }
    connect() { this.calls.push('connect'); }
    close() { this.calls.push('close'); }
    status() { this.calls.push('status'); }
    image(o) {
        assert.strictEqual(o.target, 'panel');
        assert(!o.contend && o.yield);
        this.calls.push('anchor');
        return 11;
    }
    pixels(ref, r, bytes) { return bytes.length === 1024 && bytes.every(x => !x); }
    host(into, data) {
        assert.strictEqual(into, 'panel');
        assert.deepStrictEqual(data, { target:'map', x:144, y:64, w:1632, h:540,
            src_x:0, src_y:0, src_w:1088, src_h:480, shown:true });
        this.calls.push('host');
        return true;
    }
    unhost(name) { assert.strictEqual(name, 'map'); this.calls.push('unhost'); }
    drop(id) { assert.strictEqual(id, 11); this.calls.push('drop'); }
}
function geometry(target, r, extra) {
    return 'video_geometry ' + JSON.stringify(Object.assign({target, v:1, state:'shown',
        app:'waze-on-cluster', known:1, pv:1, sv:1, px:r.x, py:r.y, pw:r.w, ph:r.h,
        sx:r.x, sy:r.y, sw:r.w, sh:r.h},extra)) + '\n';
}
const rect = { x:0, y:0, w:1088, h:480 };
const map = geometry('map', rect), hud = geometry('hud', { x:174, y:140, w:452, h:200 });
const panel = geometry('panel', PANEL);
assert(!frame(hud));
assert(!frame('video_geometry xx\n' + map));
assert(!frame(map + panel));
assert(!frame(geometry('map', rect, {known:0})));
assert(!frame(geometry('map', rect, {app:'camera'})));
assert(!frame(geometry('map', rect, {pw:540})));
assert.strictEqual(frame(hud + map).target,'map');

const dir = fs.mkdtempSync(path.join(require('os').tmpdir(),'x400-view-'));
const file = path.join(dir,'mode.json');
let now = 0;
const cr = new Mock();
const view = new CockpitFullView({ file, renderer:cr, now:() => now });
try {
    view.start();
    view.select(2);
    view.select(null);
    assert.deepStrictEqual(cr.calls, []);
    view.select(1);
    view.select(1);
    assert.deepStrictEqual(cr.calls, ['connect']);
    assert.strictEqual(new CockpitFullView({file, renderer:new Mock()}).full, true);
    cr.emit('ready');
    cr.emit('status', hud);
    cr.emit('status', geometry('map',rect,{sv:0}));
    cr.emit('status', geometry('map',rect,{state:'stalled'}));
    assert(!view.anchor);
    cr.emit('status', hud+map);
    cr.emit('status', map);
    assert.strictEqual(cr.calls.filter(s => s === 'host').length,1);
    cr.emit('hosting','map',{state:'live'});
    assert.notStrictEqual(view.state,'full');
    cr.emit('status', geometry('panel',PANEL,{sw:999}));
    assert.notStrictEqual(view.state,'full');
    cr.emit('status', hud+panel);
    assert.strictEqual(view.state,'full');
    cr.emit('disconnected');
    assert(!view.anchor && !view.timer);
    cr.fullViewX400 = false;
    cr.emit('ready');
    cr.emit('status', map);
    assert.strictEqual(view.state,'unsupported');
    assert(!view.anchor && !view.timer);
    cr.emit('disconnected');
    cr.fullViewX400 = true;
    cr.backend = 'id8';
    cr.emit('ready');
    cr.emit('status', map);
    assert(!view.anchor);
    cr.emit('disconnected');
    cr.backend = 'id7';
    cr.emit('ready');
    cr.emit('status', map);
    cr.emit('refused','host',0);
    assert.strictEqual(view.state,'fallback');
    cr.emit('status', map);
    assert(!view.anchor);
    now += 16000;
    cr.emit('status', map);
    assert(view.anchor);
    now += 4500;
    cr.emit('status', map);
    assert(!view.anchor);
    now += 16000;
    cr.emit('status', map);
    cr.emit('hosting','map',{state:'live'});
    cr.emit('status', panel);
    now += 2200;
    cr.emit('status', hud);
    assert(!view.anchor);
    cr.emit('status', map);
    view.select(0);
    assert.deepStrictEqual(cr.calls.slice(-3),['unhost','drop','close']);
    assert(!view.anchor && !view.timer);
    cr.emit('status', map);
    assert(!view.anchor);
    assert(!new CockpitFullView({file,renderer:new Mock()}).full);
    fs.writeFileSync(file,'{');
    assert(!new CockpitFullView({file,renderer:new Mock()}).full);
    for (let i=0; i<100; i++) {
        view.select(1);
        cr.emit('ready');
        cr.emit('status', map);
        cr.emit('hosting','map',{state:'live'});
        cr.emit('status', hud+panel);
        assert.strictEqual(view.state,'full');
        view.select(0);
        assert(!view.anchor && !view.timer);
    }
    console.log('PASS FullView: 100 cycles, saved mode, HUD-only, geometry, fallback, reconnect, shutdown');
} finally {
    view.stop();
    fs.unlinkSync(file);
    fs.rmdirSync(dir);
}
