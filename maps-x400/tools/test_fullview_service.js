/* SPDX-License-Identifier: GPL-3.0-only */
'use strict';
const assert = require('assert');
const { spawn } = require('child_process');
const [app, exe, socket] = process.argv.slice(2);
const { ClusterRender } = require(app + '/cluster_render_client.js');
const { CockpitFullView, PANEL } = require(app + '/cockpit_fullview.js');
const svc = spawn(exe, [socket], { stdio: ['pipe', 'pipe', 'pipe'] });
let trace = '';
svc.stderr.on('data', data => { trace = (trace + data).slice(-2000); });
const producer = new ClusterRender('waze-on-cluster', socket);
const cr = new ClusterRender('maps_x400_fullview', socket);
const view = new CockpitFullView({ file: false, renderer: cr });
const refused = [], states = {}, hosts = [];
let timer, video, hud, last;
for (const client of [producer, cr]) {
    client.on('refused', (op, ref, why) => refused.push([op, ref, why]));
}
producer.on('layer', (id, state) => { states[id] = state; });
cr.on('status', text => { last = text.split('\n').filter(l => l.indexOf('video_geometry ') === 0); });
const sleep = n => new Promise(resolve => setTimeout(resolve, n));
async function wait(name, ok) {
    for (let i = 0; i < 160; i++) {
        if (ok()) { console.log('ok  ', name); return; }
        await sleep(40);
    }
    throw new Error(JSON.stringify({name, states, hosts, state:view.state, refused, last, trace}));
}
function move(into) {
    if (video) producer.drop(video);
    video = producer.video(Object.assign({target:'map', w:1088, h:480, vw:1088, vh:480, contend:true},
        into ? {target:'panel', hosted:'map', contend:false, yield:true, x:PANEL.x, y:PANEL.y, w:PANEL.w, h:PANEL.h} : {}));
}
producer.on('host', (target, ev) => {
    if (target !== 'map') return;
    if (ev.into) {
        for (const k of ['x','y','w','h','src_x','src_y','src_w','src_h']) assert.strictEqual(ev[k], PANEL[k], k);
    }
    hosts.push(ev.into || 'map');
    move(ev.into);
});
async function run() {
    await new Promise(resolve => svc.stdout.once('data', resolve));
    producer.connect();
    await wait('renderer handshake', () => producer.ready);
    assert(!producer.fullViewX400);
    move(false);
    hud = producer.video({target:'hud', x:174, y:140, w:452, h:200, vw:452, vh:200});
    const frames = [video,hud].map(ref => Buffer.alloc(producer.frameBytes(ref),128));
    timer = setInterval(() => {
        if (video) producer.frame(video, frames[0], Date.now());
        producer.frame(hud, frames[1], Date.now());
    }, 70);
    view.start();
    await wait('standard map and HUD', () => states[video] === 'shown' && states[hud] === 'shown');
    for (let i = 0; i < 2; i++) {
        view.select(1);
        await wait('Cockpit+ FullView on panel with HUD ' + i,
            () => view.state === 'full' && states[video] === 'shown' && states[hud] === 'shown');
        assert(last.some(l => l.includes('"target":"hud"') && l.includes('"sw":452')));
        view.select(0);
        await wait('standard map restored, HUD still shown ' + i,
            () => hosts[hosts.length-1] === 'map' && states[video] === 'shown' && states[hud] === 'shown');
    }
    assert.deepStrictEqual(hosts, ['panel','map','panel','map']);
    assert.deepStrictEqual(refused, []);
    move('panel');
    // Send only the stale registration. Feed ticks racing a rejected layer
    // would each generate an additional 'no such layer' response.
    const stale = video;
    video = 0;
    await wait('stale full-size video refused after unhost', () => refused.length > 0);
    assert.deepStrictEqual(refused, [['layer', stale, 'unsupported or stale X400 FullView video']]);
    assert.notStrictEqual(states[stale], 'shown');
    producer.drop(stale);
    view.select(1);
    await sleep(1200);
    assert.strictEqual(view.anchor, 0);
    assert.strictEqual(states[hud], 'shown');
    console.log('ok   HUD-only stream left alone');
}
run().catch(e => { console.error(e); process.exitCode = 1; }).then(() => {
    clearInterval(timer);
    view.stop();
    cr.close();
    producer.close();
    svc.stdin.end();
});
