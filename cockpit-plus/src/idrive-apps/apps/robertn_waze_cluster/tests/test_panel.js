// SPDX-License-Identifier: GPL-3.0-only
// Off-car regression tests. No network, vehicle, native proxies or files written.
'use strict';
const assert = require('assert');
const { PanelTelemetry } = require('../src/panel_telemetry');
const { SharedNavigation, PanelTracker } = require('../src/panel_navigation');
const { fields, validate, feather, move } = require('../src/panel_settings');
const { allow } = require('../src/panel_inputs');
const { OverlayRenderer } = require('../src/panel_renderer');
const { samples } = require('./fixtures/recorded-carplay-maneuvers.json');
const { proxies } = require('../package/manifest.json');
const log = { info(){}, warn(){}, error(){} };
const format = (d) => ({distance:String(d),unit:'METER',rawDistance:1});
const turn = (d,dir) => ({intersection:{direction:dir,formattedDistance:format(d)}});
const pair = entries => ({ viewContent:[{eventsInView:entries}] });
const street = name => ({ elements:[{text:name}] });
const wait = ms => new Promise(resolve => setTimeout(resolve,ms));

async function alternate() {
    let now = 0, dart = {maneuver:turn(200,'LEFT')}, ni = {distance:format(200),intersection:street('Мойка')};
    const proxy = {conclusiveDart:{getValue:()=>dart},nextIntersection:{getValue:()=>ni}};
    const route = {records:[{service:{source:'guidance'},proxy}],_within:p=>p};
    const n = new SharedNavigation({},log,{route,now:()=>now});
    const t = n.tracker;
    n.panel = n.running = true;
    t.gate({active:true,epoch:1});
    await n.readAlternate();
    assert.strictEqual(n.snapshot(),null);
    assert.strictEqual(n.guidance().road,'Мойка');
    assert.strictEqual(n.guidance().dir,'LEFT');
    now += 1000;
    t.receive(pair([turn(250,'RIGHT')]),now,t.sequence);
    await n.readAlternate();
    assert.strictEqual(n.guidance().road,'Направо');
    assert.strictEqual(n.guidance().distance,'250 м');
    now += 1000;
    ni.distance = format(250);
    await n.readAlternate();
    assert.strictEqual(n.guidance().road,'Мойка');
    const alt = turn(140,'NONE');
    alt.intersection.turnDirection = 'HARD_LEFT';
    t.receive(pair([alt]),now,t.sequence);
    assert.strictEqual(n.snapshot(),null);
    assert.strictEqual(n.guidance().dir,'HARD_LEFT');
    t.receive(pair([{bogus:{}},turn(300,'RIGHT')]),now,t.sequence);
    assert.strictEqual(n.guidance(),null);
    t.gate({active:false,epoch:2});
    now += 2000;
    await n.readAlternate();
    assert.strictEqual(n.guidance(),null);
    t.gate({active:true,epoch:3});
    let resolve;
    dart = new Promise(r=>{resolve=r;});
    const pending = n.readAlternate();
    await Promise.resolve();
    t.gate({active:true,epoch:4});
    resolve({maneuver:turn(250,'LEFT')});
    await pending;
    assert.strictEqual(n.guidance(),null);
    t.receive(pair([turn(120,'RIGHT')]),now,t.sequence);
    assert.strictEqual(n.guidance().dir,'RIGHT');
    now += 3000;
    assert.strictEqual(n.guidance(),null);
    assert.strictEqual(n.snapshot(),null);
    t.gate({epoch:5,warming:true,probe:true});
    t.receive(pair([turn(180,'LEFT')]),now,t.sequence);
    assert.strictEqual(n.guidance().dir,'LEFT');
    t.gate(null);
    assert.strictEqual(n.guidance(),null);
}

async function speed() {
    let now = 0, push, closed = 0, last;
    const iface = 'de.bmw.infotainment.vehicle.Vehicle2';
    const route = {snapshot:()=>null,_native:fn=>Promise.resolve().then(fn),_within:p=>p,
        builders:{buildTypedProxy:(name,inst)=>{
            assert(allow[name] && allow[name].inst===inst);
            const p={init(){},waitUntilAvailable(){},shutdown(){closed++;}};
            if(name===iface) p.statusCarSpeed2 = {
                subscribe(cb){push=cb;return 12;},unsubscribe(id){assert.strictEqual(id,12);},
                getValue(){return {speedVehicleCentreOfGravity:0};}
            };
            return p;
        }}};
    const t = new PanelTelemetry(route,null,validate(),log,v=>{last=v;});
    t.now=()=>now;
    assert(!t.fresh());
    t.start();
    try {
        for(let i=0;i<20 && !t.fresh();i++) await wait(10);
        assert.strictEqual(last,0);
        assert(t.fresh());
        push({speedVehicleCentreOfGravity:64*72});
        assert.strictEqual(last,72);
        assert.strictEqual(t.model(0).telemetry.speedKmh,72);
        for (const bad of [null,NaN,-1,'900',65535,400*64+1,1.3,undefined]) {
            push({speedVehicleCentreOfGravity:bad});
            assert(!t.fresh());
        }
        push({speedVehicleCentreOfGravity:45*64});
        now += 2300;
        assert.strictEqual(t.model(now).telemetry.speedKmh,null);
        assert(!t.fresh());
        push({speedVehicleCentreOfGravity:0});
        assert.strictEqual(last,0);
    } finally { t.stop(); }
    await wait(5);
    assert(closed>=1);
    push({speedVehicleCentreOfGravity:90*64});
    assert.strictEqual(last,0);
    assert.strictEqual(t.readers.subs.size,0);
}

function layout(){
    const tracker = new PanelTracker();
    tracker.gate({active:true,epoch:1});
    const cfg = validate(), clock=Date.now();
    const eta = {arrival:'19:23',duration:'25 мин',distance:'15 км'};
    const panel = new PanelTelemetry({snapshot:()=>eta},{guidance:()=>tracker.guide},cfg,log,()=>{});
    panel.hub.ctx.speed(72);
    panel.now = () => panel.at;
    Object.assign(panel.hub.live,{stage:'D',rpm:1450,gear:5,tripDistKm:42.1,tripMinutes:50,
        oilTempC:90,coolantTempC:88,frangeKm:417,soc12:88,avgFuelL100:7.8,bcFuelLPer100km:7.5});
    const renderer = new OverlayRenderer({log});
    let index=0, uploads=0;
    renderer.cr = {image:()=>++index,pixels:()=>{uploads++;return true;},set(){},drop(){}};
    renderer.wazeShowing=true;
    renderer.hostingState='live';
    function paint(values) {
        renderer.render(panel.model(clock),values,clock);
        for(const name of Object.keys(renderer.layers)){
            const r=renderer.layers[name].rect;
            assert(r.x>=0 && r.y>=0 && r.x+r.w<=1920 && r.y+r.h<=720, name+JSON.stringify(r));
        }
    }
    const seen={};
    for (const s of samples) {
        tracker.receive(s.reply,clock,tracker.sequence);
        assert(tracker.guide && tracker.guide.distance && tracker.guide.road,'missing guide line '+s.line);
        assert.strictEqual(tracker.guide.distance,tracker.current.distance);
        seen[tracker.guide.kind]=(seen[tracker.guide.kind]||0)+1;
        paint(cfg);
        const box=renderer.layers.guidance_turn_card.rect;
        assert(box.x+box.w/2===960 && box.y>=130);
        const etaBox = renderer.layers.eta_pill.rect;
        assert(etaBox.x+etaBox.w/2===960 && etaBox.y>=626 && etaBox.y+etaBox.h<=716);
    }
    assert.deepStrictEqual(seen,{turn:90,branch:41,roundabout:13,destination:5});
    const corner=turn(85,'RIGHT');
    corner.intersection.description=street('Приморское шоссе, набережная реки Фонтанки');
    tracker.receive(pair([corner]),clock,tracker.sequence);
    let choices=0;
    for(const k of Object.keys(fields)){
        const f=fields[k];
        if(f.button || k==='section')continue;
        if(f.options)assert.strictEqual(f.labels.length,f.options.length,k);
        for(const v of f.options||[true,false]){
            const a=validate({[k]:v});
            assert.strictEqual(a[k],v,k);
            paint(a);
            choices++;
        }
    }
    for (const scale of fields.etaPillScale.options) for(const offset of [-500,500]) {
        const a = validate({etaPillScale:scale,etaPillNudgeY:offset,clusterNudgeY:offset,etaPillNudgeX:offset});
        paint(a);
        const pill=renderer.layers.eta_pill.rect;
        assert(pill.y>=626 && pill.y+pill.h<=716 && pill.x+pill.w<=1378);
    }
    for(const target of fields.posTarget.options){
        const a=validate({posTarget:target});
        const down=validate(Object.assign({},a,move(a,'down')));
        assert.deepStrictEqual(validate(Object.assign({},down,move(down,'reset'))),a);
    }
    assert.strictEqual(feather(validate({mapBezelFeather:'custom',mapBezelFeatherCustomPx:145})),145);
    assert.strictEqual(validate({mapHostMode:'x',clusterTurnCard:'false'}).clusterTurnCard,true);
    assert(uploads>25);
    console.log('PASS panel renderer',seen,choices,'options',uploads,'uploads');
}

async function run(){
    Object.keys(allow).forEach(name=>{
        const rule=allow[name], spec=proxies[name];
        assert(spec === '*' || (spec && spec.instances.includes(rule.inst)),name);
        Object.keys(rule.attrs).forEach(k=>{
            assert(/^(r|s|rs)$/.test(rule.attrs[k]) && (spec==='*' || spec.attributes[k]===rule.attrs[k]),name+'.'+k);
        });
    });
    await alternate();
    await speed();
    layout();
    console.log('PASS panel',process.version,'navigation, stale data, speed, settings and layout');
}
run().catch(e=>{console.error(e.stack);process.exitCode=1;});
