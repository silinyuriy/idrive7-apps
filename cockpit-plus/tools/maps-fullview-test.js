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
// Only the FES and body proxies are live on this bench. Feed the archived
// controller through its normal priority readers, including the FES poll.
let driving, sendMode, sendContacts;
const fes = () => ({actualValueModeDrivingExperience:driving});
function selectMode(value) { driving = value; sendMode(fes()); }
route._native = fn => Promise.resolve().then(fn);
route._within = p => p;
route.builders = {buildTypedProxy(name) {
    const p = {init(){},waitUntilAvailable(){},shutdown(){}};
    if (name==='de.bmw.infotainment.drivingexcitement.FES') p.statusFESVehicleDynamicSwitchHMI = {
        getValue:fes, subscribe(fn){sendMode=fn; return 0;}, unsubscribe(){sendMode=null;}
    };
    if (name==='de.bmw.body.DoorsWindowsRoofMirrors') p.CentralLockingSystemAndPanelStatus = {
        subscribe(fn){sendContacts=fn; return 0;}, unsubscribe(){sendContacts=null;}
    };
    return p;
}};
function update() { route.emit('change'); }
function startTrip(points=waypoints,hour=18,minute=30) {
    tracker.available('projected', true);
    tracker.available('carplay', true);
    tracker.field('guidance', 'guidingProvider', 'CAR_PLAY', now);
    tracker.field('carplay', 'projectedGuidanceActive', true, now);
    tracker.field('clock', 'statusShowTimeDate', {statusDisplayClockTimeDate:1,displayHour:hour,displayMinute:minute,displaySecond:0}, now);
    tracker.field('projected', 'waypoints', points, now);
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
// Exercise the archived route and event readers together with the real
// renderer socket. The times come from the camera. The SDK events are
// injected faults, since the camera cannot tell us the payload on the bus.
async function parkedRoute(capture) {
    const { SharedNavigation }=require(path.join(src,'panel_navigation'));
    const { SERVICES }=require(path.join(src,'hud_eta_route'));
    const points=JSON.parse(JSON.stringify(waypoints));
    const end=points.find(w=>w.isCheckeredFlag);
    end.travelTime=3720;
    end.formattedDistance.distance='39';
    Object.assign(end.estimatedArrivalTime.time,{hour:11,minute:15});
    const tick={statusDisplayClockTimeDate:1,displayHour:10,displayMinute:13,displaySecond:44};
    const fields={};
    function field(value) {
        let notify;
        return {subscribe(cb){notify=cb;return 1;},unsubscribe(){notify=null;},
            getValue(){return value;},send(v){value=v;notify(v);}};
    }
    const proxy={init(){},waitUntilAvailable(){},shutdown(){}};
    const builder={buildTypedProxy(iface) {
        const service=SERVICES.find(s=>s.iface===iface);
        const initial={projectedGuidanceActive:false,projectedGuidanceMetadataAvailable:true,
            guidingProvider:'CAR_PLAY',waypoints:[],statusShowTimeDate:tick};
        const p=fields[service.source]=Object.assign({},proxy);
        for (const k of service.fields) p[k]=field(initial[k]);
        return p;
    }};
    const data=new SharedRoute(builder,console);
    const instruction={intersection:{direction:'RIGHT',formattedDistance:{unit:'METER',distance:'30'}}};
    const valid={viewContent:[{eventsInView:[instruction]}]};
    let response=valid;
    const turns=new SharedNavigation({buildTypedProxy(){
        return Object.assign({},proxy,{callMethod(){return response;}});
    }},console,{route:data});
    const panel=full.telemetry, cr=full.cr, anchor=full.anchor;
    const ids=[row('guidance_turn_card'),row()];
    const hidden=[];
    function ack(id,state) {
        if (ids.includes(id) && state!=='shown') hidden.push([id,state]);
    }
    try {
        await data.usePanel(true);
        await turns.usePanel(true);
        const cp=fields.carplay, wp=fields.projected.waypoints;
        cp.projectedGuidanceActive.send(true);
        wp.send(points);
        data.observeSpeed(0);
        await until('live 30 m maneuver',()=>turns.guidance() && data.snapshot());
        panel.route=data; panel.navigation=turns;
        data.on('change',full.refresh); turns.on('change',full.refresh);
        full._draw();
        assert.strictEqual(turns.guidance().distance,'30 м');
        assert.strictEqual(data.snapshot().arrival,'11:15');
        capture('parked');
        const epoch=data.tracker.epoch;
        cr.on('layer',ack);
        const windows=[[6000,6750,10500],[13500,14250,17000],[20000,20750,23500],
            [26250,27250,31250],[34250,35000,35000]];
        const began=Date.now();
        for(let ms=0;ms<35000;ms+=50) {
            await wait(Math.max(0,began+ms-Date.now()));
            if(ms%750===0) data.observeSpeed(0);
            const gap=windows.find(w=>ms>=w[0] && ms<w[2]);
            response=!gap ? valid : ms<gap[1] ? {} : {viewContent:[{eventsInView:[{laneGuiding:{}}]}]};
            if(gap && ms===gap[0]) wp.send([]);
            if(gap && ms===gap[0]+250) cp.projectedGuidanceMetadataAvailable.send(false);
            if(ms===14000) {
                end.estimatedArrivalTime.time.minute=16;
                fields.clock.statusShowTimeDate.send(Object.assign({},tick,{displayMinute:14,displaySecond:0}));
            }
            if(gap && ms===gap[1]) { cp.projectedGuidanceMetadataAvailable.send(true); wp.send(points); }
            assert.strictEqual(data.tracker.epoch,epoch,'route reset at '+ms);
            assert.strictEqual(data.snapshot().arrival,ms<14250?'11:15':'11:16');
            assert.strictEqual(turns.guidance().distance,'30 м');
            assert.strictEqual(full.anchor,anchor);
            assert(shown && full.live && full.video);
            assert.deepStrictEqual([row('guidance_turn_card'),row()],ids,'lost image at '+ms);
            for (const id of ids) assert(cr.layers.get(id).opts.visible);
        }
        assert.deepStrictEqual(hidden,[],'renderer lost a live row');
        cr.removeListener('layer',ack);
        cp.projectedGuidanceActive.send(false);
        assert(!row() && !row('guidance_turn_card'),'cancel during the final gap');
        console.log('PASS 700 G30 samples, 5 parked route gaps, both layers retained, arrival updated, cancel');
    } finally {
        cr.removeListener('layer',ack);
        data.removeListener('change',full.refresh); turns.removeListener('change',full.refresh);
        panel.route=route; panel.navigation=navigation;
        await turns.usePanel(false); await data.usePanel(false);
        full._draw();
    }
}

// Feed both compositor targets through their real Unix sockets. These windows
// reproduce the timing of the 20 Hz recording, not its unknown underlying fault.
// Drop status *samples*, never a negative state, and alternate speed availability.
async function dualDisplay() {
    // Refresh a changing waypoint between runs. Repeated identical data
    // intentionally expires after 90 s, less than four full 29.35 s traces.
    const progress = JSON.parse(JSON.stringify(waypoints));
    progress[0].travelTime -= Math.floor(now / 1000);
    tracker.field('clock','statusShowTimeDate',{statusDisplayClockTimeDate:1,displayHour:18,displayMinute:30+Math.floor(now/60000),displaySecond:Math.floor(now/1000)%60},now);
    tracker.field('projected','waypoints',progress,now);
    update();
    const { HudNavRoute } = require(path.join(src, 'hud_nav_route'));
    const reader = new HudNavRoute({}, {}, {now:()=>now});
    const turn80 = {intersection:{direction:'UTURN_LEFT',formattedDistance:{distance:'80',unit:'METER'}}};
    const mode = full.values.mapHostMode, tall = mode === 'fullview_dials' || mode === 'tall_panel';
    const native = mode === 'native', tripKey = native ? 'map_eta_pill' : 'eta_pill';
    const cardKey = native ? 'map_turn_card' : 'guidance_turn_card';
    const anchor = full.anchor;
    let misses = 0, visible = false;
    reader.running = true;
    reader.proxy = {};
    reader.tracker = navTracker;
    reader.raw = {callMethod:()=>{
        if (loss && !reader.failures) { misses++; return Promise.reject(Error('missed turn read')); }
        return Promise.resolve({viewContent:[{eventsInView:[turn80]}]});
    }};
    reader.on('change',()=>navigation.emit('change'));
    const { SharedHud: HudEtaRuntime } = require(path.join(src, 'panel_navigation'));
    const producer = new ClusterRender('waze-on-cluster-hud',opts.socketPath);
    const client = new ClusterRender('maps_x400_eta',opts.socketPath);
    route.start = route.stop = navigation.start = navigation.stop = () => {};
    navigation.snapshot = () => navTracker.snapshot(now);
    let loss = false, pumping, panelDrops = 0, hudDrops = 0;
    const restore = [];
    function intercept(c, panel) {
        const original = c.emit;
        c.emit = function(ev, text, ...args) {
            if (loss && ev === 'status') {
                if (panel) panelDrops++; else hudDrops++;
                text = '';
            }
            return original.call(this,ev,text,...args);
        };
        restore.push(() => { c.emit = original; });
    }
    const hud = new HudEtaRuntime({client,route,navigation,settingsFile:false,log:console});
    try {
        intercept(full.cr,true);
        intercept(client,false);
        producer.connect();
        const lostRows=new Set(), deliver=client.set.bind(client);
        client.set=(ref,opts)=>{
            if (opts.visible===true && !lostRows.has(ref)) { lostRows.add(ref); return; }
            return deliver(ref,opts);
        };
        hud.start();
        await until('HUD producer',()=>producer.ready && client.ready);
        producer.on('layer',(ref, state)=>{if (ref===id) visible=state==='shown';});
        const id = producer.video({target:'hud',x:173,y:140,w:453,h:200,vw:64,vh:32,stall_ms:1000,contend:true});
        const data = Buffer.alloc(producer.frameBytes(id),109);
        pumping = setInterval(()=>producer.frame(id,data,Date.now()),50);
        await until('HUD route and guidance',()=>hud.status==='shown' && hud.renderShown.size===3);
        assert.strictEqual(lostRows.size,3);
        client.set=deliver;
        await reader._read();
        const trip = row(tripKey), turn = row(cardKey), refs = hud.refs.slice();
        assert(trip && turn && refs.length === 3);
        const length = process.env.FULL_TIMELINE ? 50 : 2;
        const windows = [[10,14],[119,123],[233,237],[439,445],[546,552]];
        for (let frame=0; frame<587; frame++) {
            // Advance route and maneuver time even during accelerated runs.
            now += 50;
            loss = windows.some(w => frame >= w[0] && frame < w[1]);
            if (windows.some(w => frame === w[0] || frame === w[1])) {
                speed(loss ? null : 0);
                full.cr.status();
                client.status();
                // Force the sample when a fast replay is shorter than one socket round trip.
                if (loss) { full.cr.emit('status',''); client.emit('status',''); }
            }
            // At every outage fail one real adapter call, then use its deadline
            // for the next poll. No data are replayed by the renderer itself.
            if (windows.some(w => frame === w[0])) await reader._read();
            else if (frame % 5 === 0) await reader._drive();
            assert.strictEqual(navTracker.snapshot(now).label,'Разворот налево');
            assert.strictEqual(navTracker.snapshot(now).distance,'80 м');
            await wait(length);
            assert.strictEqual(row(tripKey),trip,'trip frame '+frame);
            assert.strictEqual(row(cardKey),turn,'maneuver frame '+frame);
            assert(shown && full.video && !row('speed') && !!full.anchor===tall && full.anchor===anchor,'map frame '+frame);
            assert(visible && hud.renderShown.size===3,'HUD layers '+frame);
            assert(hud.lastRows[0].text.includes('Разворот налево') && hud.lastRows[0].text.includes('80 м'));
            assert.deepStrictEqual(hud.refs,refs);
            assert(hud.status==='shown' && hud.lastRows.every(r=>r.visible),'HUD frame '+frame);
        }
        assert(panelDrops>=5 && hudDrops>=5);
        assert.strictEqual(misses,5);
        console.log('PASS 587 simultaneous map + HUD samples, 5 outages, interval',length,'ms',mode);
        // Exercise both the overlay path and the producer's own map
        // target. The HUD is a separate target and must stay untouched.
        let hidden = false;
        const observe = (target, ev) => {
            if (target==='map') hidden = ev.into==='panel' && !ev.shown;
        };
        maps.on('host',observe);
        const checkHud = () => {
            assert(visible && hud.status==='shown' && hud.renderShown.size===3);
            assert.deepStrictEqual(hud.refs,refs);
        };
        const blocked = async reason => {
            await until(mode+' '+reason,()=>full.paused && hidden && full.state===reason &&
                !full.video && !row(tripKey) && !row(cardKey));
            checkHud();
        };
        const restored = async () => {
            await until(mode+' resume cards',()=>!hidden && !full.paused && full.video && row(tripKey) && row(cardKey));
            assert.strictEqual(full.anchor,anchor);
            checkHud();
        };
        try {
            selectMode(10);
            await blocked('driveMode');
            selectMode('COMFORT');
            await restored();
            sendContacts({statusContactBootLid:'HECKKLAPPE_OFFEN'});
            await blocked('trunk');
            sendContacts({statusContactBootLid:0});
            await blocked('starting');
            await restored();
            console.log('PASS Adaptive and trunk hide panel only, resume in Comfort',mode);
        } finally { maps.removeListener('host',observe); }
    } finally {
        clearInterval(pumping);
        restore.forEach(fn=>fn());
        hud.stop(); producer.close();
        maneuver();
    }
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
    // Re-entry never doubles the HUD poller, starts a connection or
    // short-circuits the backoff for missing/failed/occupied readers.
    const poll=shared.timer, reads=[];
    const bySource=k=>shared.records.find(r=>r.service.source===k);
    shared._read=r=>{reads.push(r.service.source);};
    shared.resumePanel();
    assert.deepStrictEqual(reads,[]);
    const cp=bySource('carplay'), guid=bySource('guidance');
    cp.proxy=guid.proxy={};
    cp.losses=1; guid.busy=true;
    shared.resumePanel();
    assert.deepStrictEqual(reads,[]);
    cp.losses=0; guid.busy=false;
    shared.resumePanel();
    assert.deepStrictEqual(reads.sort(),['carplay','guidance']);
    reads.length=0;
    bySource('projected').proxy={};
    shared.tracker._guide=()=>true;
    shared.resumePanel();
    assert.deepStrictEqual(reads,['projected']);
    assert.strictEqual(shared.timer,poll);
    console.log('PASS single HUD poller and eligible panel reads after re-entry');
    await shared.start(); await shared.usePanel(false); assert(shared.running);
    await shared.stop(); assert(!shared.running);
    fs.writeFileSync(file('cluster-render.local.conf'),'panel_slot=0x202\n');
    assert(!safePanel(root));
    fs.unlinkSync(file('cluster-render.local.conf'));
    maps.on('host',(key, ev)=>{if(key==='map') host=ev.into;});
    maps.on('layer',(ref, state)=>{if(ref===layer) shown=state==='shown';});
    maps.on('refused',(op,ref,msg)=>error.push(op+' '+msg));
    full.start();
    assert(full.cr && !full.telemetry && !on);
    await until('no implicit Comfort at cold start',()=>sendMode && sendContacts && full.paused && full.state==='modeUnknown');
    selectMode('ADAPTIVE');
    await until('stock slot hidden in Adaptive',()=>full.paused && full.state==='driveMode');
    selectMode(4);
    await until('stock slot allowed in Comfort',()=>!full.paused && !full.anchor);
    assert(!on && !full.telemetry && !full.enabled());
    startTrip();
    assert.strictEqual(full.values.mapHostMode,'center_panel');
    fs.writeFileSync(opts.file,JSON.stringify({enabled:true,values:{mapHostMode:'fullview_dials',
        turnCardScale:'large',clusterSpeedOverlay:'on',posTarget:'speed_overlay'}}));
    const legacy = new ClusterFullview(opts);
    assert.deepStrictEqual([legacy.enabled(),legacy.values.mapHostMode,legacy.values.turnCardScale,legacy.values.posTarget],
        [true,'fullview_dials','large','turn_card']);
    fs.writeFileSync(opts.file,JSON.stringify({enabled:true,layoutVersion:2,values:legacy.values}));
    const narrow = new ClusterFullview(opts);
    assert.strictEqual(narrow.values.mapHostMode, 'tall_panel');
    narrow.configure({});
    assert.strictEqual(new ClusterFullview(opts).values.mapHostMode, 'tall_panel');
    // Old profiles could add three offsets, even from a different mode.
    for (const mode of ['fullview_dials','center_panel']) {
        fs.writeFileSync(opts.file,JSON.stringify({enabled:false,layoutVersion:3,values:{
            mapHostMode:mode,clusterNudgeX:8,turnCardTextOffsetX:41,wideTurnX:64,
            wideEtaX:8,wideTurnY:-3,wideEtaY:5,turnCardScale:'large',wideAlign:'center'}}));
        const prior=new ClusterFullview(opts);
        prior.configure({mapHostMode:'fullview_dials'});
        const pos=v=>[v.wideAlign,v.wideTurnX,v.wideEtaX,v.clusterNudgeX,v.turnCardTextOffsetX,
            v.wideTurnY,v.wideEtaY,v.turnCardScale];
        assert.deepStrictEqual(pos(prior.values),['right',0,0,0,0,-3,5,'large']);
        prior.configure({wideTurnX:31,wideEtaX:7,turnCardTextOffsetX:1,clusterNudgeX:2});
        const later=new ClusterFullview(opts);
        assert.deepStrictEqual(pos(later.values),['right',31,7,2,1,-3,5,'large']);
        later.configure({mapHostMode:'center_panel'});
        assert.deepStrictEqual([later.values.clusterNudgeX,later.values.turnCardTextOffsetX],[8,41]);
        later.configure({turnCardTextOffsetX:-20});
        const again=new ClusterFullview(opts);
        again.configure({mapHostMode:'fullview_dials'});
        assert.deepStrictEqual(pos(again.values),pos(prior.values));
    }
    console.log('PASS v3 horizontal migration, independent manual offsets across cold starts');
    full.configure({mapHostMode:'fullview_dials',instruments:true},true);
    monitor();
    await until('connection',()=>full.cr.ready);
    await until('map independent of speed',()=>full.live);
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
    assert.deepStrictEqual(cr.layerHosts.get('map').msg, {op:'host',into:'panel',target:'map',x:96,y:40,w:1728,h:600,
        src_x:0,src_y:120,src_w:1088,src_h:360,shown:1,mask_mode:4,mask_feather:52});
    assert.strictEqual(cr.cutouts.size, 0);
    const earlyAnchor=full.anchor, firstSend=cr.pixels;
    const initial={guidance_turn_card:0,eta_pill:0};
    cr.pixels=function(ref,rects,px) {
        for(const k of Object.keys(initial)) {
            const l=full.renderer && full.renderer.layers[k];
            if (l && l.ref===ref && !rects && ++initial[k]===1) return true;
        }
        return firstSend.call(this,ref,rects,px);
    };
    full.telemetry.hub.callState=1;
    full._draw();
    full._poll();
    assert.strictEqual(full.anchor,earlyAnchor);
    maps.connect();
    await until('map not hosted',()=>host==='panel');
    layer = maps.video({target:'panel',hosted:'map',x:96,y:40,w:1728,h:600,vw:64,vh:32,stall_ms:1000});
    const atlas = Buffer.alloc(maps.frameBytes(layer),107);
    frames = setInterval(()=>maps.frame(layer,atlas,Date.now()), 50);
    await until('first trip missing',()=>shown && row());
    assert(!row('speed'));
    assert.strictEqual(full.anchor,earlyAnchor);
    full.telemetry.hub.callState=0;
    full.telemetry.hub.callEndedAt=Date.now();
    full.configure({instruments:false});
    assert(!full.telemetry.instruments);
    speed(72);
    assert.deepStrictEqual([tracker.snapshot(now).arrival,tracker.snapshot(now).duration,tracker.snapshot(now).distance],
        ['18:42','12 мин','8,4 км']);
    maneuver();
    assert(row('guidance_turn_card'));
    await until('initial dropped bitmaps',()=>initial.guidance_turn_card>=2 && initial.eta_pill>=2);
    await until('bounded initial refresh',()=>!full.restore);
    assert(initial.guidance_turn_card===3 && initial.eta_pill>=3 && initial.eta_pill<=4,JSON.stringify(initial));
    cr.pixels=firstSend;
    assert.strictEqual(full.anchor,earlyAnchor);
    console.log('PASS call before first map frame, lost first bitmap on both cards, same full host');
    assert.strictEqual(navTracker.guide.road,'Невский проспект');
    const card = Object.assign({}, full.renderer.layers.guidance_turn_card.rect);
    const eta = Object.assign({}, full.renderer.layers.eta_pill.rect);
    assert.deepStrictEqual([card.x+card.w/2,card.y+card.h],[589,314]);
    assert.deepStrictEqual([eta.x+eta.w/2,eta.y],[589,417]);
    assert([...cr.layers.values()].every(l=>l.opts.target==='panel'));
    const bytes = cr.layers.get(row()).image;
    assert(bytes.length === eta.w * eta.h * 4 && bytes.some(b=>b===255));
    full.configure({mapBezelFeather:'wide',turnCardPlate:'none',etaPillPlate:'none'});
    await until('wide mask for capture',()=>cr.layerHosts.get('map').msg.mask_feather===1);
    const scene = {mapsPanel:true, pin:816, crop:{x:234,y:102,w:1164,h:514}, host:cr.layerHosts.get('map').msg, modes:{}};
    function capture(mode) {
        if (!process.argv[4]) return;
        const ls = [];
        for (const key of Object.keys(full.renderer.layers)) {
            const l = full.renderer.layers[key];
            if (!l.visible) continue;
            const layer = cr.layers.get(l.ref);
            ls.push({target:layer.opts.target,rect:l.rect,key,z:layer.opts.z,dw:layer.opts.w,dh:layer.opts.h});
            fs.writeFileSync(path.join(process.argv[4], mode+'-'+key+'.rgba'),layer.image);
        }
        scene.modes[mode]=ls.sort((a,b)=>a.z-b.z);
        fs.writeFileSync(path.join(process.argv[4], 'layers.json'), JSON.stringify(scene));
    }
    capture('fullview_dials');
    full.configure({mapBezelFeather:'standard',turnCardPlate:'glass',etaPillPlate:'glass_light'});
    const beforeMoveAnchor = full.anchor;
    full.configure({wideEtaX:422, wideEtaY:-235,wideTurnX:400,wideTurnY:84});
    const restored = new ClusterFullview(opts);
    assert.deepStrictEqual([restored.values.wideEtaX,restored.values.wideEtaY,
        restored.values.wideTurnX,restored.values.wideTurnY],[422,-235,400,84]);
    const moved = full.renderer.layers.guidance_turn_card.rect;
    assert.deepStrictEqual([moved.x,moved.y],[card.x+400,card.y+84]);
    assert.deepStrictEqual([full.renderer.layers.eta_pill.rect.x,full.renderer.layers.eta_pill.rect.y],
        [eta.x+422,eta.y-235]);
    full.configure({wideEtaX:0,wideEtaY:0,wideTurnX:0,wideTurnY:0});
    assert.strictEqual(full.anchor,beforeMoveAnchor);
    await dualDisplay();
    full.configure({turnCardTriggerM:'200'});
    assert(!row('guidance_turn_card'), 'trigger distance applied without waiting for next turn');
    full.configure({turnCardTriggerM:'always'});
    assert(row('guidance_turn_card'));
    const originalAnchor = full.anchor;
    // Keep both navigation cards on the same host as speed comes and
    // goes. A legacy speed option must not introduce a duplicate layer.
    full.configure({mapBezelFeather:'wide'});
    await until('solid wide edge',()=>cr.layerHosts.get('map').msg.mask_feather===1);
    full.configure({mapBezelFeather:'custom',mapBezelFeatherCustomPx:84});
    await until('legacy custom 84',()=>cr.layerHosts.get('map').msg.mask_feather===84);
    const widths=require(path.join(src,'panel_settings')).fields.mapBezelFeatherCustomPx.options;
    for (const width of widths) {
        full.configure({mapBezelFeather:'custom',mapBezelFeatherCustomPx:width,clusterSpeedOverlay:'on'});
        await until('feather updated '+width,()=>cr.layerHosts.get('map').msg.mask_feather===width);
        for(const v of [0,9,72,99,100,238,330,null]) {
            speed(v);
            full._draw();
            assert.strictEqual(full.anchor,originalAnchor);
            assert.strictEqual(cr.layerHosts.get('map').msg.mask_mode,4);
            assert(!row('speed') && !row('map_speed') && row() && row('guidance_turn_card'));
        }
    }
    console.log('PASS',widths.length,'protected edges with live, missing and three-digit speed');
    clearInterval(frames);
    maps.drop(layer);
    // Deliver both requests together. A cached 'live' response must never
    // leave the new host waiting on a second phone frame or a new route.
    cr.sock.cork();
    try {
        full.configure({mapHostMode:'tall_panel',mapBezelFeatherCustomPx:52});
        full._update(last);
        assert(full.anchor && !full.live);
    } finally { cr.sock.uncork(); }
    await until('tall host',()=>host==='panel' && full.live && full.anchor && cr.layerHosts.get('map').msg.mask_mode===2);
    scene.tall=cr.layerHosts.get('map').msg;
    assert.deepStrictEqual(scene.tall,{op:'host',into:'panel',target:'map',x:724,y:112,w:472,h:496,
        src_x:316,src_y:0,src_w:456,src_h:480,shown:1,mask_mode:2,mask_feather:52});
    layer = maps.video({target:'panel',hosted:'map',x:724,y:112,w:472,h:496,vw:64,vh:32,stall_ms:1000});
    frames = setInterval(()=>maps.frame(layer,atlas,Date.now()), 50);
    await until('tall retains guidance',()=>full.state==='live' && row() && row('guidance_turn_card'));
    assert(!row('speed'));
    capture('tall_panel');
    await dualDisplay();
    // Switch the fake producer to 0x100 as the real map service does.
    clearInterval(frames);
    maps.drop(layer);
    full.configure({mapHostMode:'center_panel'});
    await until('center must release host',()=>!host && !full.anchor);
    layer = maps.video({target:'map',x:0,y:0,w:1088,h:480,vw:64,vh:32,stall_ms:1000,contend:true});
    frames = setInterval(()=>maps.frame(layer,atlas,Date.now()), 50);
    await until('center retains maneuver and trip',()=>full.state==='center' && row() && row('guidance_turn_card'));
    assert(!row('speed') && !cr.layerHosts.size);
    cr.g30=false;
    full.configure({mapHostMode:'fullview_dials'});
    await until('older renderer keeps map centered',()=>full.state==='center' && row() && row('guidance_turn_card'));
    assert(!host && !full.anchor && !cr.layerHosts.size && full.status().includes('Защита шкал'));
    full.configure({mapHostMode:'center_panel'});
    cr.g30=true;
    await until('center resumes after fallback',()=>full.state==='center' && row() && row('guidance_turn_card'));
    // The feature bit alone is not enough. Force the compositor to
    // reject a misplaced wide host, then verify the real fallback path.
    const hostMsg = cr._hostMsg;
    cr._hostMsg = function(msg, opts) {
        const h = hostMsg.call(this, msg, opts);
        h.x++;
        return h;
    };
    full.configure({mapHostMode:'fullview_dials'});
    await until('refused mask keeps map centered',()=>full.rejected && full.state==='center' &&
        row() && row('guidance_turn_card'));
    cr._hostMsg=hostMsg;
    assert.deepStrictEqual(error,['host unsupported G30 host geometry']);
    error.length=0;
    assert(!host && !full.anchor && !cr.layerHosts.size && !row('speed') && full.status().includes('Защита шкал'));
    full.configure({mapHostMode:'center_panel'});
    await until('center resumes after refusal',()=>!full.rejected && row() && row('guidance_turn_card'));
    capture('center_panel');
    await dualDisplay();
    full.configure({clusterSpeedOverlay:'on'});
    assert(!row('speed'));
    assert(!fs.existsSync(opts.zoomFile));
    full.configure({mapHostMode:'native', nativeMapZoom:'120', turnCardTextOffsetX:12});
    await until('BMW dials and guidance',()=>full.state==='native' && row('map_turn_card') && row('map_eta_pill'));
    assert(!host && !full.anchor && !row('speed') && !row('guidance_turn_card') && !row());
    assert([...cr.layers.values()].every(l=>l.opts.target==='map' && !l.opts.contend));
    assert.strictEqual(full.renderer.layers.map_turn_card.rect.y,12);
    capture('native');
    await dualDisplay();
    assert.strictEqual(fs.readFileSync(opts.zoomFile,'utf8').trim(),'120');
    fs.unlinkSync(opts.zoomFile);
    full.lastZoomCheck=-Infinity;
    full._poll();
    await until('restore explicitly saved zoom after volatile file loss',()=>fs.existsSync(opts.zoomFile));
    assert.strictEqual(fs.readFileSync(opts.zoomFile,'utf8').trim(),'120');
    assert.strictEqual(new ClusterFullview(opts).values.turnCardTextOffsetX,12);
    full.configure({clusterTurnCard:false, clusterEtaPill:false});
    assert(!row('map_turn_card') && !row('map_eta_pill') && on);
    full.configure({clusterTurnCard:true, clusterEtaPill:true, turnCardTextOffsetX:0});
    assert(row('map_turn_card') && row('map_eta_pill'));
    full.configure({mapHostMode:'center_panel'});
    await until('restore panel layers',()=>row() && row('guidance_turn_card') && !row('speed'));
    assert(!row('map_turn_card') && !row('map_eta_pill'));
    clearInterval(frames);
    maps.drop(layer);
    full.configure({mapHostMode:'fullview_dials',clusterSpeedOverlay:'auto'});
    await until('new full view',()=>host==='panel');
    layer = maps.video({target:'panel',hosted:'map',x:96,y:40,w:1728,h:600,vw:64,vh:32,stall_ms:1000});
    frames = setInterval(()=>maps.frame(layer,atlas,Date.now()), 50);
    await until('restored phone and maneuver',()=>!row('speed') && row('guidance_turn_card'));
    // Retain the same live producer and route. Drive only the read-only
    // BMW state inputs. A hidden panel must not move this video to another
    // visible slot or leave a stale ETA or maneuver above Check Control.
    {
        let tick = full.priority.now(), hiddenHost = false;
        const priority = full.priority;
        priority.now = () => tick;
        const visibility = (target, ev) => {
            if (target === 'map') hiddenHost = ev.into === 'panel' && !ev.shown;
        };
        maps.on('host',visibility);
        const pause = async (reason,hasRoute=true) => {
            await until('yield to BMW ' + reason, () => full.paused && hiddenHost && !full.video &&
                full.state === reason && !row() && !row('guidance_turn_card'));
            const m = cr.layerHosts.get('map').msg;
            assert(m.hide === 1 && m.shown === 0 && !m.mask_mode);
            assert(on && full.enabled());
            assert.strictEqual(Boolean(route.snapshot()),hasRoute);
        };
        const resume = async () => {
            full._draw();
            await until('resume same route', () => full.live && !hiddenHost && !full.paused &&
                row() && row('guidance_turn_card') && !row('speed'));
            assert.strictEqual(cr.layerHosts.get('map').msg.mask_mode,4);
        };
        const view = n => priority.view({statusNavigationDisplayType:n});
        const power = n => priority.condition({statusConditionVehicle:n}, true);
        view(2);
        power(10);
        const firstAnchor=full.anchor;
        selectMode('SPORT_DYNAMIC');
        await pause('driveMode');
        sendContacts({statusContactBootLid:1});
        selectMode('COMFORT');
        await pause('trunk');
        sendContacts({statusContactBootLid:0,statusContactBootLid2:true});
        await pause('trunk');
        sendContacts({statusContactBootLid2:false,statusDoorSwitchPSD:1});
        await pause('door');
        selectMode(7);
        sendContacts({statusDoorSwitchPSD:0});
        tick+=1250;
        full._draw();
        await pause('driveMode');
        selectMode(4);
        await resume();
        assert.strictEqual(firstAnchor,full.anchor);
        console.log('PASS Comfort only, concurrent boot, door and Eco, same route and host');
        // IMG_0739. No BMW view change, GPS movement, new route or
        // manual draw. Simulate an accepted but lost first upload.
        for (let cycle=0;cycle<2;cycle++) {
            full.telemetry.hub.callState = cycle === 0 ? 1 : 0;
            const originalAnchor=full.anchor, send=cr.pixels;
            priority.door({statusDoorSwitchDRD:1});
            await pause('door');
            const counts={guidance_turn_card:0,eta_pill:0};
            const seen=new Set();
            cr.pixels=function(ref,rects,px) {
                for (const k of Object.keys(counts)) {
                    const l=full.renderer && full.renderer.layers[k];
                    if (!l || l.ref!==ref || rects) continue;
                    assert(px.some(x=>x));
                    if (++counts[k]===1) return true;
                    seen.add(k);
                }
                return send.call(this,ref,rects,px);
            };
            try {
                priority.door({statusDoorSwitchDRD:0});
                tick+=1249;
                await pause('starting');
                tick++;
                await until('first identical trip and turn restored',()=>seen.size===2);
                await until('bounded navigation refresh',()=>!full.restore);
                assert.strictEqual(full.anchor,originalAnchor);
                assert.deepStrictEqual(counts,{guidance_turn_card:3,eta_pill:3});
                assert(full.video && row() && row('guidance_turn_card'));
            } finally { cr.pixels=send; }
        }
        console.log('PASS repeated door close, unchanged trip, lost turn and ETA, two bounded retries');
        priority.door({statusDoorSwitchDRD:1});
        await pause('door');
        priority.door({statusDoorSwitchPSDR:1,statusDoorSwitchDRD:0});
        await pause('door');
        view(0);
        priority.door({statusDoorSwitchPSDR:0});
        await pause('bmwView');
        view(14);
        tick+=1600;
        selectMode(4);
        await pause('bmwView');
        view('ANZEIGE_RADIOBUTTON_KARTENANSICHT_AKTIV');
        await resume();
        for(const n of [1,3]) {
            view(n);
            await pause('bmwView');
            view(2);
            await resume();
        }
        power(12);
        await pause('vehicle');
        power(5);
        power(8);
        await pause('vehicle');
        power(10);
        selectMode(4);
        tick+=2099;
        await pause('starting');
        tick++;
        await resume();
        // A cancelled or replaced trip during the pause must never
        // flash a saved bitmap from the old session on re-entry.
        full.configure({mapBezelFeather:'wide',turnCardPlate:'none',etaPillPlate:'none'});
        selectMode(4);
        await until('wide mask before opening',()=>cr.layerHosts.get('map').msg.mask_feather===1);
        priority.door({statusDoorSwitchPSD:1});
        await pause('door');
        tracker.field('carplay','projectedGuidanceActive',false,++now);
        navTracker.gate(tracker.navigationState());
        update();
        priority.door({statusDoorSwitchPSD:0});
        tick+=1250;
        await until('resume empty after cancellation',()=>full.video && !full.restore);
        assert(!row() && !row('guidance_turn_card'));
        priority.door({statusDoorSwitchDRDR:1});
        await pause('door',false);
        tracker.clear();
        const replacement=JSON.parse(JSON.stringify(waypoints));
        const destination=replacement.find(w=>w.isCheckeredFlag);
        destination.travelTime=46*60;
        destination.formattedDistance.distance='37';
        Object.assign(destination.estimatedArrivalTime.time,{hour:1,minute:3});
        startTrip(replacement,0,17);
        turn.intersection.direction='LEFT';
        turn.intersection.formattedDistance.distance='210';
        turn.intersection.description.elements[0].text='Заозёрная ул.';
        maneuver();
        assert(!row() && !row('guidance_turn_card'));
        priority.door({statusDoorSwitchDRDR:0});
        tick+=1250;
        await resume();
        const guide=full.telemetry.model(Date.now()).telemetry.hudNav.show;
        assert.strictEqual(guide.road,'Заозёрная ул.');
        assert.strictEqual(guide.dist,'210');
        assert.strictEqual(guide.dir,'LEFT');
        const trip=tracker.snapshot(now);
        assert.deepStrictEqual([trip.arrival,trip.duration,trip.distance],['01:03','46 мин','37 км']);
        assert.strictEqual(cr.layerHosts.get('map').msg.mask_feather,1);
        capture('resumed');
        // Camera reference trip. Only the phone manoeuvre changes between
        // samples, keeping the BMW scale and trip strip identical.
        const reference=JSON.parse(JSON.stringify(replacement));
        const stop=reference.find(w=>w.isCheckeredFlag);
        stop.travelTime=72*60;
        stop.formattedDistance.distance='39';
        Object.assign(stop.estimatedArrivalTime.time,{hour:14,minute:52});
        startTrip(reference,13,40);
        for (const [direction,view] of [['LEFT','left'],['RIGHT','right'],['STRAIGHT_ON','straight'],['UTURN_LEFT','uturn']]) {
            turn.intersection.direction=direction;
            maneuver(); full._draw();
            const nav=full.telemetry.model(Date.now()).telemetry.hudNav.show;
            assert.strictEqual(nav.dir,direction);
            assert.strictEqual(nav.road,'Заозёрная ул.');
            assert.strictEqual(nav.dist,'210');
            capture(view);
        }
        turn.intersection.direction='LEFT';
        const previousTurn=JSON.parse(JSON.stringify(turn.intersection));
        const next=JSON.parse(JSON.stringify(replacement));
        const end=next.find(w=>w.isCheckeredFlag);
        end.travelTime=41*60;
        end.formattedDistance.distance='35';
        Object.assign(end.estimatedArrivalTime.time,{hour:2,minute:54});
        startTrip(next,2,13);
        turn.intersection.direction='RIGHT';
        turn.intersection.formattedDistance={distance:'3.2',unit:'KM'};
        turn.intersection.description.elements[0].text='Направо';
        maneuver(); full._draw();
        const aligned=tracker.snapshot(now);
        assert.deepStrictEqual([aligned.arrival,aligned.duration,aligned.distance],['02:54','41 мин','35 км']);
        assert.strictEqual(full.telemetry.model(Date.now()).telemetry.hudNav.show.road,'Направо');
        assert.strictEqual(full.telemetry.model(Date.now()).telemetry.hudNav.show.unit,'km');
        capture('aligned');
        full.configure({turnCardPlate:'glass',etaPillPlate:'glass'});
        full._draw();
        capture('framed');
        if (process.env.FULL_TIMELINE || process.env.PARKED_TIMELINE) await parkedRoute(capture);
        full.configure({turnCardPlate:'none',etaPillPlate:'none'});
        turn.intersection=previousTurn;
        startTrip(replacement,0,17);
        maneuver(); full._draw();
        console.log('PASS cancellation and replacement while a door is open');
        maps.removeListener('host',visibility);
        console.log('PASS cluster yields for door, view, shutdown and startup, same CarPlay trip resumes');
    }
    const held=full.anchor, pill=row();
    const actualUnhost=cr.unhost.bind(cr);
    let transitions=0;
    cr.unhost = k => { transitions++; return actualUnhost(k); };
    // Change the real compositor state without changing the model. A
    // stopped or suspended layer must never be forced back over a warning.
    await until('initial bitmap retries done',()=>!full.restore);
    for (const name of ['guidance_turn_card','eta_pill']) {
        const id=row(name), other=row(name==='eta_pill'?'guidance_turn_card':'eta_pill');
        let hidden=false, restored=false, count=0;
        const ack=(ref,state)=>{
            if (ref!==id) return;
            if (state==='hidden') hidden=true;
            if (state==='shown' && hidden) restored=true;
        };
        const set=cr.set;
        cr.on('layer',ack);
        cr.set=function(ref,fields) {
            if (fields.visible===true) {
                assert.notStrictEqual(ref,other,'unaffected card was resent');
                if (ref===id) count++;
            }
            return set.call(this,ref,fields);
        };
        try {
            cr.emit('layer',id,'suspended','video overlap');
            full._draw();
            assert.strictEqual(count,0);
            cr.emit('layer',id,'shown');
            cr.set(id,{visible:false});
            await until(name+' external hide',()=>hidden);
            await until(name+' visible again on the same host',()=>restored);
            assert.strictEqual(count,1);
            assert.strictEqual(row(name),id);
            assert.strictEqual(full.anchor,held);
        } finally {
            cr.removeListener('layer',ack);
            cr.set=set;
        }
    }
    console.log('PASS independent loss of turn / ETA layer, real renderer acknowledgements');
    const originalHost = JSON.stringify(cr.layerHosts.get('map').msg);
    const phone = full.telemetry.hub;
    for (const sequence of [[1,0],[1,2,4,2,0],[3,2,0]]) {
        for (const state of sequence) {
            phone.callState = state;
            phone.callEndedAt = state ? 0 : Date.now();
            full._draw();
            full._poll();
            await wait(550);
            assert.strictEqual(host,'panel');
            assert.strictEqual(full.anchor,held);
            assert.strictEqual(row(),pill);
            assert(row('guidance_turn_card'));
            assert.strictEqual(JSON.stringify(cr.layerHosts.get('map').msg),originalHost);
            assert.strictEqual(transitions,0);
        }
        phone.callEndedAt -= 2100;
        full._draw();
        assert.strictEqual(full.anchor,held);
    }
    console.log('PASS incoming and declined, answered, held, ended CarPlay call without host changes');
    for(let i=0; i<120; ++i) {
        full.telemetry.hub.live.rpm = i%10 === 9 ? null : i%10*1000;
        speed(i%2 ? null : i);
        full.telemetry.at=-Infinity;
        full._update('');
        full._draw();
        assert(host==='panel' && full.anchor===held && row()===pill && !row('speed'));
        assert.strictEqual(JSON.stringify(cr.layerHosts.get('map').msg),originalHost);
    }
    full.telemetry.hub.live.rpm = 1600;
    console.log('PASS 120 RPM and speed changes without altering the map mask or rectangle');
    const snapshot=full.telemetry.model;
    full.telemetry.model=()=>{throw Error('test canvas input');};
    full._draw();
    assert(full.anchor===held && !row());
    full.telemetry.model=snapshot;
    await until('overlay retry without moving video',()=>row());
    full.lastStatus=-Infinity;
    full._poll();
    assert(!row() && full.anchor===held);
    await until('status recovered in place',()=>row());
    phone.callState = 1;
    status({state:'error',cluster:1});
    await until('temporary stream interruption during call',()=>!row());
    assert.strictEqual(full.anchor,held);
    status({state:'showing',cluster:1});
    await until('stream back during call',()=>row() && row('guidance_turn_card'));
    phone.callState = 0;
    // Reproduce a stale producer file on a live G30 video, then
    // verify the deadline, freeze and producer loss still take priority.
    const between = {state:'idle',cluster:1,hosted:1,reason:''};
    const before = [row(),row('guidance_turn_card'),full.anchor];
    status(between);
    await wait(550);
    assert.deepStrictEqual([row(),row('guidance_turn_card'),full.anchor],before);
    full.shownAt -= 1600;
    full._poll();
    await until('idle deadline',()=>!row());
    status({state:'showing',cluster:1});
    await until('after idle deadline',()=>row());
    status(Object.assign({},between,{reason:'host hidden'}));
    await until('reason always wins',()=>!row());
    status({state:'showing',cluster:1});
    await until('shown after hidden',()=>row());
    console.log('PASS transient idle with shown video, expiry and explicit loss');
    status({state:'idle',cluster:1});
    await until('between pictures',()=>!row());
    status({state:'showing',cluster:1});
    await until('end of idle gap',()=>row());
    assert.strictEqual(full.anchor,held);
    status({state:'frozen',cluster:1});
    await until('frozen feed left ETA',()=>!row());
    status({state:'showing',cluster:1});
    await until('resume feed',()=>row());
    assert.strictEqual(transitions,0);
    assert.strictEqual(full.anchor,held);
    cr.unhost = actualUnhost;
    const pendingRow = row();
    cr.emit('layer',pendingRow,'hidden');
    tracker.field('carplay', 'projectedGuidanceActive', false, ++now);
    update();
    assert(!row() && !row('guidance_turn_card') && full.live);
    assert.strictEqual(cr.layers.get(pendingRow).opts.visible,false,'cancellation wins over a pending repaint');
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
    const original=fs.readFileSync(opts.file,'utf8');
    full.telemetry.hub.callState=1;
    sendContacts({statusContactRearScreenLocal:1});
    await until('trunk hidden during call in native',()=>full.paused && full.state==='trunk' && host==='panel');
    full._update('status');
    full._draw();
    assert(full.paused && full.cr.layerHosts.get('map').msg.hide===1);
    assert.strictEqual(fs.readFileSync(opts.file,'utf8'),original);
    full.setEnabled(false);
    assert(!new ClusterFullview(opts).enabled());
    assert(!on && !full.telemetry && full.paused && full.monitoring());
    sendContacts({statusContactRearScreenLocal:0});
    await until('release stock map after boot close',()=>!host && !full.paused);
    selectMode(5);
    await until('stock mode blocked in Comfort Plus',()=>full.paused && host==='panel');
    status({state:'showing',cluster:0,hud:1});
    await until('HUD only stays off',()=>!full.monitoring() && !host);
    status({state:'showing',cluster:1});
    await until('stock map still blocked after re-enable',()=>full.monitoring() && full.paused && host==='panel');
    selectMode('4');
    await until('Comfort stock recovery',()=>!host && !full.paused);
    assert(!on && !full.telemetry);
    console.log('PASS trunk during call, keep veto without overlays, HUD-only and stock map recovery');
    // Round-trip each UI value through the packaged JSON writer, then
    // construct an entirely new instance as on a cold launch.
    const {fields}=require(path.join(src,'panel_settings'));
    let count=0;
    for(const k of Object.keys(fields)) {
        const f=fields[k];
        if (f.readOnly || f.button || k==='section') continue;
        // Exercise the full nominal range with the centred layout.
        if (k==='turnCardTextOffsetX') full.configure({turnCardAlign:'route_center'},false);
        for (const val of f.options||[true,false]) {
            full.configure({[k]:val},false);
            const cold=new ClusterFullview(opts);
            assert(!cold.enabled() && !cold.cr && !cold.charging);
            assert.strictEqual(cold.values[k],val,k);
            count++;
        }
    }
    assert.strictEqual(count,148);
    for(const wideAlign of fields.turnCardAlign.options) {
        full.configure({mapHostMode:'fullview_dials',wideAlign},false);
        assert.strictEqual(new ClusterFullview(opts).values.wideAlign,wideAlign);
    }
    console.log('PASS',count,'cold-start preference round trips');
    assert.deepStrictEqual(error,[]);
    console.log('PASS',process.version,'standalone map / early ETA / late phone / first trip / four modes / call / cancel / restart / expiry / freeze / reconnect / HUD only / Cockpit+ conflict / preference');
}
function done(e) {
    clearInterval(frames);
    cockpit.close(); maps.close(); full.stop(); server.stdin.end();
    if(e) { console.error(e.stack || e); process.exitCode = 1; }
}
run().then(()=>done(),done);
