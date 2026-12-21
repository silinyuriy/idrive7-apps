// SPDX-License-Identifier: GPL-3.0-or-later
// Uses only the archived controller, a temporary Unix socket and FakePort/FakeGpu.
'use strict';
const fs = require('fs'), path = require('path'), assert = require('assert');
const root = fs.mkdtempSync('/tmp/maps-test-');
const file = name => path.join(root, name);
const src = path.resolve(process.argv[2], 'src');
const { ClusterFullview, SharedRoute, safePanel } = require(path.join(src, 'cluster_fullview'));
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
const { PanelTracker } = require(path.join(src, 'panel_navigation'));
const { PanelTelemetry } = require(path.join(src, 'panel_telemetry'));
const navTracker = new PanelTracker();
const navigation = new EventEmitter();
navigation.usePanel = () => {};
navigation.guidance = () => tracker.navigationState().active && navTracker.snapshot(now) && navTracker.guide;
const turn = { intersection: {direction:'RIGHT',formattedDistance:{distance:'250',unit:'METER'},
    description:{elements:[{text:'Невский проспект'}]} } };
function maneuver() {
    navTracker.gate(tracker.navigationState());
    navTracker.receive({viewContent:[{eventsInView:[turn]}]}, now, navTracker.sequence);
    navigation.emit('change');
}
let speed = null;
const opts = { zoomFile:file('zoom'), navigation, log:console, factory:(...args)=>{
    const t = new PanelTelemetry(...args);
    t.now = () => 1;
    t.hub.live = Object.assign(t.hub.live, {stage:'D',rpm:1600,gear:5,tripDistKm:42.1,tripMinutes:50,
        oilTempC:90,coolantTempC:88,frangeKm:417,soc12:88,avgFuelL100:7.8,bcFuelLPer100km:7.5});
    speed = raw => t.hub.ctx.speed(raw);
    return t;
}, socketPath:file('render.sock'), file:file('pref.json'), confDir:root, route, statusFile:file('map.json') };
const server = require('child_process').spawn(process.argv[3], [opts.socketPath], {stdio:['pipe','pipe','inherit']});
const maps = new ClusterRender('waze-on-cluster', opts.socketPath);
const cockpit = new ClusterRender('id7_cockpit_plus', opts.socketPath);
let full = new ClusterFullview(opts), serverReady = false, host = '', layer, frames, shown = false;
function row(name) {
    const l=full.renderer && full.renderer.layers[name || 'eta_pill'];
    return l && l.visible && l.ref;
}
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
    await until('connection',()=>full.cr.ready);
    assert(!full.anchor && !full.cr.layerHosts.size, 'no takeover before valid speed');
    const raw=full.telemetry.hub.chargingRaw;
    Object.assign(full.telemetry.hub.live,{stage:'P',rpm:0});
    raw.lscStatus='active';
    await until('charging before first frame',()=>full.charging);
    raw.lscStatus='done';
    await until('no charging before first frame',()=>!full.charging);
    Object.assign(full.telemetry.hub.live,{stage:'D',rpm:1600});
    speed(0);
    await until('host before late phone',()=>full.live);
    const cr = full.cr;
    assert(on && full.enabled() && !row());
    assert.strictEqual(cr.layers.size, 1);
    assert(cr.layers.get(full.anchor).image.every(x=>!x));
    assert.deepStrictEqual(cr.layerHosts.get('map').msg, {op:'host',into:'panel',target:'map',x:144,y:76,w:1632,h:540,
        src_x:0,src_y:50,src_w:1088,src_h:360,shown:1,mask_mode:1,mask_feather:52});
    assert.strictEqual(cr.cutouts.size, 0);
    maps.connect();
    await until('map not hosted',()=>host==='panel');
    layer = maps.video({target:'panel',hosted:'map',x:144,y:76,w:1632,h:540,vw:64,vh:32,stall_ms:1000});
    const atlas = Buffer.alloc(maps.frameBytes(layer),107);
    frames = setInterval(()=>maps.frame(layer,atlas,Date.now()), 50);
    await until('first trip missing',()=>shown && row());
    assert(row('speed'));
    speed(72);
    assert.deepStrictEqual([tracker.snapshot(now).arrival,tracker.snapshot(now).duration,tracker.snapshot(now).distance],
        ['18:42','12 мин','8,4 км']);
    maneuver();
    assert(row('guidance_turn_card'));
    assert.strictEqual(navTracker.guide.road,'Невский проспект');
    const card = full.renderer.layers.guidance_turn_card.rect;
    const eta = full.renderer.layers.eta_pill.rect;
    assert(card.y >= 130 && card.x+card.w/2===960);
    assert(eta.y>=626 && eta.y+eta.h<=716 && eta.x+eta.w/2===960);
    assert([...cr.layers.values()].every(l=>l.opts.target==='panel'));
    const bytes = cr.layers.get(row()).image;
    assert(bytes.length === eta.w * eta.h * 4 && bytes.some(b=>b===255));
    const scene = {mapsPanel:true, pin:816, crop:{x:234,y:102,w:1164,h:514}, host:cr.layerHosts.get('map').msg, modes:{}};
    function capture(mode) {
        if (!process.argv[4]) return;
        const ls = [];
        for (const key of Object.keys(full.renderer.layers)) {
            const l = full.renderer.layers[key];
            if (!l.visible) continue;
            const layer = cr.layers.get(l.ref);
            ls.push({target:layer.opts.target,rect:l.rect,key,z:layer.opts.z});
            fs.writeFileSync(path.join(process.argv[4], mode+'-'+key+'.rgba'),layer.image);
        }
        scene.modes[mode]=ls.sort((a,b)=>a.z-b.z);
        fs.writeFileSync(path.join(process.argv[4], 'layers.json'), JSON.stringify(scene));
    }
    capture('fullview_dials');
    full.configure({turnCardTriggerM:'200'});
    assert(!row('guidance_turn_card'), 'trigger distance applied without waiting for next turn');
    full.configure({turnCardTriggerM:'always'});
    assert(row('guidance_turn_card'));
    // Switch the fake producer to 0x100 as the real map service does.
    clearInterval(frames);
    maps.drop(layer);
    full.configure({mapHostMode:'center_panel'});
    await until('center must release host',()=>!host && !full.anchor);
    layer = maps.video({target:'map',x:0,y:0,w:1088,h:480,vw:64,vh:32,stall_ms:1000,contend:true});
    frames = setInterval(()=>maps.frame(layer,atlas,Date.now()), 50);
    await until('center retains maneuver and trip',()=>full.state==='center' && row() && row('guidance_turn_card'));
    assert(!row('speed') && !cr.layerHosts.size);
    capture('center_panel');
    full.configure({clusterSpeedOverlay:'on'});
    await until('center explicit speed',()=>row('speed'));
    assert(!fs.existsSync(opts.zoomFile));
    full.configure({mapHostMode:'native', nativeMapZoom:'120', turnCardTextOffsetX:12});
    await until('BMW dials and guidance',()=>full.state==='native' && row('map_turn_card') && row('map_eta_pill'));
    assert(!host && !full.anchor && !row('speed') && !row('guidance_turn_card') && !row());
    assert([...cr.layers.values()].every(l=>l.opts.target==='map' && !l.opts.contend));
    assert.strictEqual(full.renderer.layers.map_turn_card.rect.y,12);
    capture('native');
    assert.strictEqual(fs.readFileSync(opts.zoomFile,'utf8').trim(),'120');
    assert.strictEqual(new ClusterFullview(opts).values.turnCardTextOffsetX,12);
    full.configure({clusterTurnCard:false, clusterEtaPill:false});
    assert(!row('map_turn_card') && !row('map_eta_pill') && on);
    full.configure({clusterTurnCard:true, clusterEtaPill:true, turnCardTextOffsetX:0});
    assert(row('map_turn_card') && row('map_eta_pill'));
    full.configure({mapHostMode:'center_panel'});
    await until('restore panel layers',()=>row() && row('guidance_turn_card') && row('speed'));
    assert(!row('map_turn_card') && !row('map_eta_pill'));
    clearInterval(frames);
    maps.drop(layer);
    full.configure({mapHostMode:'fullview_dials',clusterSpeedOverlay:'auto'});
    await until('new full view',()=>host==='panel');
    layer = maps.video({target:'panel',hosted:'map',x:144,y:76,w:1632,h:540,vw:64,vh:32,stall_ms:1000});
    frames = setInterval(()=>maps.frame(layer,atlas,Date.now()), 50);
    await until('restored phone and maneuver',()=>row('speed') && row('guidance_turn_card'));
    full.telemetry.hub.callState = 1;
    full._draw();
    await until('phone call',()=>!host && !full.anchor);
    assertReleased(cr);
    full.telemetry.hub.callState = 0;
    await until('call ended',()=>host==='panel' && row());
    speed(null);
    await until('lost speed must restore BMW',()=>!host && !full.anchor);
    assertReleased(cr);
    speed(45);
    await until('speed recovered',()=>host==='panel' && row());
    status({state:'frozen',cluster:1});
    await until('frozen feed left ETA',()=>!row());
    status({state:'showing',cluster:1});
    await until('resume feed',()=>row());
    tracker.field('carplay', 'projectedGuidanceActive', false, ++now);
    update();
    assert(!row() && !row('guidance_turn_card') && full.live);
    now += 20;
    tracker.clear(); startTrip();
    await until('second trip',()=>row());
    now += 91000;
    update();
    assert(!row());
    tracker.clear(); startTrip();
    await until('third trip',()=>row());
    cr.sock.destroy();
    await until('disconnect',()=>!cr.ready);
    assertReleased(cr);
    await until('reconnect',()=>cr.ready && row() && host==='panel');
    status({state:'showing',cluster:0,hud:1});
    await until('HUD only',()=>!host && !full.anchor);
    assertReleased(cr);
    status({state:'showing',cluster:1});
    await until('restore',()=>row() && host==='panel');
    // A user could have both packages installed. Give an active Cockpit+
    // the panel, including all overlays, then recover without another route.
    cockpit.connect();
    await until('cockpit client',()=>cockpit.ready);
    const overlay = cockpit.image({target:'panel',klass:'overlay',x:955,y:120,w:10,h:8,
        z:6,visible:true,contend:false});
    cockpit.pixels(overlay,null,Buffer.alloc(10*8*4,255));
    await until('maps did not yield to Cockpit+',()=>full.state==='conflict' && !host);
    assertReleased(cr);
    cockpit.close();
    await until('resume after conflict',()=>host==='panel' && row());
    clearInterval(frames);
    maps.drop(layer);
    await until('no video',()=>!row());
    full.stop();
    await until('stop',()=>!host);
    assertReleased(cr);
    assert(!on);
    full = new ClusterFullview(opts);
    assert(full.enabled());
    full.start(); monitor(); speed(0);
    await until('preference not restored',()=>full.live && host==='panel');
    full.configure({mapHostMode:'native'});
    await until('standard',()=>!host);
    assert(new ClusterFullview(opts).enabled());
    assert.strictEqual(new ClusterFullview(opts).values.mapHostMode,'native');
    full.setEnabled(false);
    assert(!new ClusterFullview(opts).enabled());
    assert(!on && !full.cr);
    // Round-trip each UI value through the packaged JSON writer, then
    // construct an entirely new instance as on a cold launch.
    const {fields}=require(path.join(src,'panel_settings'));
    let count=0;
    for(const k of Object.keys(fields)) {
        const f=fields[k];
        if (f.readOnly || f.button || k==='section') continue;
        for (const val of f.options||[true,false]) {
            full.configure({[k]:val},false);
            const cold=new ClusterFullview(opts);
            assert(!cold.enabled() && !cold.cr && !cold.charging);
            assert.strictEqual(cold.values[k],val,k);
            count++;
        }
    }
    assert.strictEqual(count,191);
    console.log('PASS',count,'cold-start preference round trips');
    assert.deepStrictEqual(error,[]);
    console.log('PASS',process.version,'standalone map / early ETA / late phone / first trip / three modes / call / cancel / restart / expiry / freeze / reconnect / HUD only / Cockpit+ conflict / preference');
}
function done(e) {
    clearInterval(frames);
    cockpit.close(); maps.close(); full.stop(); server.stdin.end();
    if(e) { console.error(e.stack || e); process.exitCode = 1; }
}
run().then(()=>done(),done);
