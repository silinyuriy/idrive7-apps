// SPDX-License-Identifier: GPL-3.0-or-later
// Uses only the archived controller, a temporary Unix socket and FakePort/FakeGpu.
'use strict';
const fs = require('fs'), path = require('path'), assert = require('assert');
const root = fs.mkdtempSync('/tmp/maps-test-');
const file = name => path.join(root, name);
const src = path.resolve(process.argv[2], 'src');
const { ClusterFullview, SharedRoute, summary, safePanel, ROW } = require(path.join(src, 'cluster_fullview'));
const { ClusterRender } = require(path.join(src, 'cluster_render_client'));
const { RouteTracker } = require(path.join(src, 'hud_eta_route'));
const { waypoints } = require('../src/idrive-apps/apps/robertn_waze_cluster/tests/fixtures/schema-destination-info.json');
const EventEmitter = require('events');
const route = new EventEmitter(), tracker = new RouteTracker();
let now = 0, on = false;
route.usePanel = enabled => { on = enabled; };
route.snapshot = () => tracker.snapshot(now);
function update() { route.emit('change'); }
function startTrip() {
    tracker.available('projected', true);
    tracker.available('carplay', true);
    tracker.field('guidance', 'guidingProvider', 'CAR_PLAY', now);
    tracker.field('carplay', 'projectedGuidanceActive', true, now);
    tracker.field('clock', 'statusShowTimeDate', {statusDisplayClockTimeDate:1,displayHour:18,displayMinute:30,displaySecond:0}, now);
    tracker.field('projected', 'waypoints', waypoints, now);
    update();
}
const opts = { socketPath:file('render.sock'), file:file('pref.json'), confDir:root, route, statusFile:file('map.json') };
const server = require('child_process').spawn(process.argv[3], [opts.socketPath], {stdio:['pipe','pipe','inherit']});
const maps = new ClusterRender('waze-on-cluster', opts.socketPath);
const cockpit = new ClusterRender('id7_cockpit_plus', opts.socketPath);
let full = new ClusterFullview(opts), serverReady = false, host = '', layer, frames, shown = false;
let last = '', error = [];
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(label, cond) {
    for(let i=0; i<125; ++i) {
        if(cond()) return;
        await wait(25);
    }
    throw new Error(label + ' state=' + full.state + ' host=' + host + ' live=' + full.live + ' shown=' + shown +
        ' caps=' + (full.cr && [full.cr.targets,full.cr.mask,full.cr.cuts,full.cr.hostLayers].join('/')) +
        ' errors=' + error.join(',') + '\n' + last.split('\n').filter(l=>/layer |video_geometry /.test(l)).slice(0,7).join('\n'));
}
function status(value) { fs.writeFileSync(opts.statusFile, JSON.stringify(value)); full._poll(); }
function assertReleased(cr) {
    assert.strictEqual(cr.layers.size, 0);
    assert.strictEqual(cr.layerHosts.size, 0);
    assert.strictEqual(cr.cutouts.size, 0);
}
function monitor() {
    const cr = full.cr;
    cr.on('status', t=>{last=t;});
    cr.on('refused',(op,ref,msg)=>error.push(op+' '+msg));
}
async function run() {
    server.stdout.on('data', chunk=>{if(/ready/.test(String(chunk))) serverReady = true;});
    await until('server',()=>serverReady);
    const shared = new SharedRoute({}, {});
    shared._setup = () => Promise.resolve();
    shared._dispose = () => Promise.resolve();
    await shared.start();
    const generation = shared.generation;
    await shared.usePanel(true); await shared.stop();
    assert(shared.running && shared.generation === generation);
    await shared.start(); await shared.usePanel(false); assert(shared.running);
    await shared.stop(); assert(!shared.running);
    assert.strictEqual(summary(null), '');
    assert.strictEqual(summary({distance:'900 м'}), '900 м');
    assert.strictEqual(summary({arrival:'00:08',duration:'< 1 мин'}), 'Прибытие 00:08 · < 1 мин');
    assert.strictEqual(ROW.x + ROW.w / 2, 960);
    assert(ROW.y >= 500 && ROW.y + ROW.h < 598);
    fs.writeFileSync(file('cluster-render.local.conf'),'panel_slot=0x202\n');
    assert(!safePanel(root));
    fs.unlinkSync(file('cluster-render.local.conf'));
    maps.on('host',(key, ev)=>{if(key==='map') host=ev.into;});
    maps.on('layer',(ref, state)=>{if(ref===layer) shown=state==='shown';});
    maps.on('refused',(op,ref,msg)=>error.push(op+' '+msg));
    full.start();
    assert(!full.cr && !on);
    startTrip();
    full.setEnabled(true);
    monitor();
    await until('host before late phone',()=>full.live);
    const cr = full.cr;
    assert(on && full.enabled() && !full.row);
    assert.strictEqual(cr.layers.size, 1);
    assert(cr.layers.get(full.anchor).image.every(x=>!x));
    assert.deepStrictEqual(cr.layerHosts.get('map').msg, {op:'host',into:'panel',target:'map',x:144,y:76,w:1632,h:540,
        src_x:0,src_y:50,src_w:1088,src_h:360,shown:1,mask_mode:1,mask_feather:52});
    assert.strictEqual(cr.cutouts.size, 2);
    maps.connect();
    await until('map not hosted',()=>host==='panel');
    layer = maps.video({target:'panel',hosted:'map',x:144,y:76,w:1632,h:540,vw:64,vh:32,stall_ms:1000});
    const atlas = Buffer.alloc(maps.frameBytes(layer),107);
    frames = setInterval(()=>maps.frame(layer,atlas,Date.now()), 50);
    await until('first trip missing',()=>shown && full.row);
    assert.strictEqual(full.text,'Прибытие 18:42 · 12 мин · 8,4 км');
    assert.strictEqual(cr.layers.size, 2);
    assert([...cr.layers.values()].every(l=>l.opts.target==='panel'));
    const bytes = cr.layers.get(full.row).image;
    assert(bytes.length === ROW.w * ROW.h * 4 && bytes.some(b=>b===255));
    if (process.argv[4]) {
        fs.writeFileSync(process.argv[4], bytes);
        fs.writeFileSync(process.argv[4] + '.json', JSON.stringify({
            pin: 816, crop: { x: 234, y: 102, w: 1164, h: 514 },
            host: cr.layerHosts.get('map').msg, cutouts: Array.from(cr.cutouts.values()),
            modes: { center_panel: [], native: [], fullview_dials: [{ target:'panel', rect:ROW, key:'arrival' }] }
        }));
    }
    status({state:'frozen',cluster:1});
    await until('frozen feed left ETA',()=>!full.row);
    status({state:'showing',cluster:1});
    await until('resume feed',()=>full.row);
    tracker.field('carplay', 'projectedGuidanceActive', false, ++now);
    update();
    assert(!full.row && full.live);
    now += 20;
    tracker.clear(); startTrip();
    await until('second trip',()=>full.row);
    now += 91000;
    update();
    assert(!full.row);
    tracker.clear(); startTrip();
    await until('third trip',()=>full.row);
    cr.sock.destroy();
    await until('disconnect',()=>!cr.ready);
    assertReleased(cr);
    await until('reconnect',()=>cr.ready && full.row && host==='panel');
    status({state:'showing',cluster:0,hud:1});
    await until('HUD only',()=>!host && !full.anchor);
    assertReleased(cr);
    status({state:'showing',cluster:1});
    await until('restore',()=>full.row && host==='panel');
    // A user could have both packages installed. Give an active Cockpit+
    // the panel, including all cutouts, then recover without another route.
    cockpit.connect();
    await until('cockpit client',()=>cockpit.ready);
    const overlay = cockpit.image({target:'panel',klass:'overlay',x:955,y:120,w:10,h:8,
        z:6,visible:true,contend:false});
    cockpit.pixels(overlay,null,Buffer.alloc(10*8*4,255));
    await until('maps did not yield to Cockpit+',()=>full.state==='conflict' && !host);
    assertReleased(cr);
    cockpit.close();
    await until('resume after conflict',()=>host==='panel' && full.row);
    clearInterval(frames);
    maps.drop(layer);
    await until('no video',()=>!full.row);
    full.stop();
    await until('stop',()=>!host);
    assertReleased(cr);
    assert(!on);
    full = new ClusterFullview(opts);
    assert(full.enabled());
    full.start(); monitor();
    await until('preference not restored',()=>full.live && host==='panel');
    full.setEnabled(false);
    await until('standard',()=>!host);
    assert(!new ClusterFullview(opts).enabled());
    assert(!on && !full.cr);
    assert.deepStrictEqual(error,[]);
    console.log('PASS',process.version,'standalone map / early ETA / late phone / first trip / cancel / restart / expiry / freeze / reconnect / HUD only / Cockpit+ conflict / preference');
}
function done(e) {
    clearInterval(frames);
    cockpit.close(); maps.close(); full.stop(); server.stdin.end();
    if(e) { console.error(e.stack || e); process.exitCode = 1; }
}
run().then(()=>done(),done);
