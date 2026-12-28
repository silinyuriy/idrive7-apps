// SPDX-License-Identifier: GPL-3.0-only
// Off-car regression tests. No network, vehicle, native proxies or files written.
'use strict';
const assert = require('assert');
const { PanelPriority, PanelTelemetry } = require('../src/panel_telemetry');
const { SharedNavigation, PanelTracker } = require('../src/panel_navigation');
const { fields, validate, feather, move, available } = require('../src/panel_settings');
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
    const read=n._read;
    let reads=0;
    n._read=()=>{reads++;};
    n.raw={};
    for (const key of ['failures','busy']) {
        n[key]=1;
        n.resumePanel();
        n[key]=0;
    }
    assert.strictEqual(reads,0);
    n.resumePanel();
    assert.strictEqual(reads,1);
    n.raw=null;
    n.resumePanel();
    assert.strictEqual(reads,1);
    n._read=read;
    await n.readAlternate();
    assert.strictEqual(n.snapshot(),null);
    assert.strictEqual(n.guidance().road,'Мойка');
    assert.strictEqual(n.guidance().dir,'LEFT');
    now += 1000;
    dart.maneuver.intersection.turnDirection='HARD_LEFT';
    dart.maneuver.intersection.direction='NONE';
    await n.readAlternate();
    assert.strictEqual(n.guidance().dir,'HARD_LEFT');
    assert.strictEqual(n.snapshot(),null);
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
    assert.strictEqual(n.snapshot().dir,'HARD_LEFT');
    assert.strictEqual(n.guidance().dir,'HARD_LEFT');
    for (const wrong of [pair([{bogus:{}},alt]),pair([{intersection:alt.intersection,other:{}}]),
        pair([{intersection:Object.assign({},alt.intersection,{unreliable:true})}]),
        Object.assign(pair([alt]),{GuidanceEventListError:'UNAVAILABLE'})]) {
        t.receive(wrong, now, t.sequence);
        assert.strictEqual(n.snapshot(),null);
        assert.strictEqual(n.guidance(),null);
    }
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
    const token = {};
    const parked = new PanelTracker({tracker:{epoch:4}, stopToken:()=>token,
        sameStop:k=>k===token, snapshot:()=>({distance:'6 км'})});
    parked.gate({active:true,epoch:4});
    parked.receive(pair([turn(190,'RIGHT')]),now,parked.sequence);
    assert(parked.snapshot(now));
    assert.strictEqual(parked.snapshot(now+3000),null);
    parked.receive(pair([]),now+4000,parked.sequence);
    assert.strictEqual(parked.snapshot(now+4000),null,'an empty poll cannot revive an expired turn');
    t.gate({epoch:5,warming:true,probe:true});
    t.receive(pair([turn(180,'LEFT')]),now,t.sequence);
    assert.strictEqual(n.guidance().dir,'LEFT');
    t.gate(null);
    assert.strictEqual(n.guidance(),null);
}

async function prioritySignals() {
    let now=0, updates=0, closed=0, late, lateMode, reads=0;
    const push={};
    const route={_native:fn=>Promise.resolve().then(fn),_within:p=>p,
        builders:{buildTypedProxy:(name,inst)=>{
            assert.strictEqual(allow[name].inst,inst);
            const p={init(){},waitUntilAvailable(){},shutdown(){closed++;}};
            for(const k of Object.keys(allow[name].attrs)) {
                p[k]={
                    subscribe(cb){push[k]=cb;return k;}, unsubscribe(id){assert.strictEqual(id,k);},
                    getValue(){
                        if(k==='statusFESVehicleDynamicSwitchHMI') return new Promise(resolve=>{lateMode=resolve;});
                        if(k==='statusConfigurationKombi5') return new Promise(resolve=>{late=resolve;});
                        reads++;
                        throw new Error('G30 has no getter for '+k);
                    }
                };
            }
            return p;
        }}};
    const g=new PanelPriority(route,()=>updates++,()=>now);
    g.start();
    try {
        assert.strictEqual(g.reason(),'starting');
        for(let i=0;i<60 && (!late || !lateMode || !push.vehicleConditionNoCrc);i++) await wait(10);
        const mode=v=>push.statusFESVehicleDynamicSwitchHMI({actualValueModeDrivingExperience:v});
        const view=v=>push.statusConfigurationKombi5({statusNavigationDisplayType:v});
        const door=v=>push.CentralLockingSystemAndPanelStatus(v);
        const power=v=>push.VehicleCondition({statusConditionVehicle:v});
        assert.strictEqual(g.power,undefined);
        power('FAHREN');
        view('ANZEIGE_RADIOBUTTON_AUS_AKTIV');
        late({statusNavigationDisplayType:2});
        await wait(5);
        now=2250;
        for(const bad of [14,15,undefined,null,'',' ',1.5,{},false]) {
            view(bad);
            assert.strictEqual(g.reason(),'bmwView');
        }
        view('2');
        assert.strictEqual(g.reason(),'modeUnknown');
        mode('SPORT_DYNAMIC');
        lateMode({actualValueModeDrivingExperience:4});
        await wait(5);
        assert.strictEqual(g.reason(),'driveMode','a late Comfort getter must not override a notification');
        for (const v of [4,'4','COMFORT',' Comfort ']) {
            mode(v);
            assert.strictEqual(g.reason(),'');
        }
        for(const v of [1,2,3,5,6,7,8,9,10,19,23,28,'5','SPORT','SPORT_INDIVIDUAL','ADAPTIVE',
            'ECO_PRO_PLUS','COMFORT_PLUS','COMFORT_INDIVIDUAL','PHEV_HYBRID_COMFORT',
            'SIGNAL_UNBEFUELLT',0,61,62,63,255,'','04','4.0',null,undefined,true,false,[4],{value:4}]) {
            mode(4);
            mode(v);
            assert(g.reason(),'must not display in '+String(v));
        }
        mode(4);
        now+=5499;
        assert.strictEqual(g.reason(),'');
        now++;
        assert.strictEqual(g.reason(),'modeUnknown');
        mode(4);
        assert.strictEqual(g.reason(),'');
        door({statusCentralLockingSystemBootlid:1});
        assert.strictEqual(g.reason(),'');
        for (const k of ['statusContactBootLid','statusContactBootLid2','statusContactRearScreenLocal']) {
            for (const v of [1,'1',true,'HECKKLAPPE_OFFEN','OPEN','opened','KONTAKT_GEOEFFNET','AUF']) {
                door({[k]:v});
                for(const invalid of [2,3,null,undefined,'SIGNAL_UNBEFUELLT','NOT_CLOSED']) door({[k]:invalid});
                door({statusCentralLockingSystemBootlid:0,statusDoorSwitchPSD:0});
                assert.strictEqual(g.reason(),'trunk',k+' '+v);
                door({[k]:'CLOSED'});
                now+=1249;
                assert.strictEqual(g.reason(),'starting');
                now++;
                mode(4);
                assert.strictEqual(g.reason(),'');
            }
        }
        door({statusContactBootLid:1,statusContactBootLid2:1,statusDoorSwitchDRD:1});
        door({statusContactBootLid:false,statusContactRearScreenLocal:1});
        door({statusContactBootLid2:'0'});
        assert.strictEqual(g.reason(),'trunk');
        door({statusContactRearScreenLocal:'ZU'});
        assert.strictEqual(g.reason(),'door');
        door({statusDoorSwitchDRD:0});
        mode('ADAPTIVE');
        now+=1250;
        assert.strictEqual(g.reason(),'driveMode');
        mode(4);
        assert.strictEqual(g.power,10);
        for(const k of ['DRD','PSD','DRDR','PSDR']) {
            const field='statusDoorSwitch'+k;
            mode(4);
            door({[field]:'TUER_OFFEN'});
            door({[field]:3});
            assert.strictEqual(g.reason(),'door');
            door({[field]:'TUER_GESCHLOSSEN'});
            now+=1249;
            assert.strictEqual(g.reason(),'starting');
            now++;
            assert.strictEqual(g.reason(),'');
        }
        for(const k of [1,2,3,5,'FAHRBEREITSCHAFT_HERSTELLEN','FAHRBEREITSCHAFT_BEENDEN']) {
            power(k);
            assert.strictEqual(g.reason(),'vehicle');
        }
        power(10);
        assert.strictEqual(g.reason(),'starting');
        now+=2100;
        assert.strictEqual(g.reason(),'modeUnknown');
        mode(4);
        assert.strictEqual(g.reason(),'');
        power(10);
        push.vehicleConditionNoCrc({statusConditionVehicle:12});
        assert.strictEqual(g.reason(),'vehicle');
        power(5);
        push.vehicleConditionNoCrc({statusConditionVehicle:10});
        assert.strictEqual(g.reason(),'vehicle');
        power('SIGNAL_UNBEFUELLT');
        push.vehicleConditionNoCrc({statusConditionVehicle:'FAHREN'});
        mode('COMFORT');
        assert.strictEqual(g.reason(),'starting');
        now+=2100;
        assert.strictEqual(g.reason(),'');
    } finally { g.close(); }
    const before=updates;
    push.statusConfigurationKombi5({statusNavigationDisplayType:1});
    await wait(5);
    assert.strictEqual(updates,before);
    assert.strictEqual(closed,4);
    assert.strictEqual(reads,0);
    const offline=new PanelPriority({},()=>{},()=>now);
    offline.start();
    assert.strictEqual(offline.reason(),'modeUnknown');
    offline.close();
    console.log('PASS FES Comfort only, missing/stale/late mode, four doors, both boot contacts, rear window and wake');
}

async function modeRecovery() {
    // No push support. A read issued before wake can finish after the
    // startup hold, and a failed service can reconnect in a different mode.
    let now=0, attempts=0, pending, broken=false, value=4;
    const route={_native:fn=>Promise.resolve().then(fn),_within:p=>p,
        builders:{buildTypedProxy:name=>{
            const p={init(){},waitUntilAvailable(){},shutdown(){}};
            if (name==='de.bmw.infotainment.drivingexcitement.FES') {
                attempts++;
                p.statusFESVehicleDynamicSwitchHMI={
                    getValue(){
                        if(!pending) return new Promise(resolve=>{pending=resolve;});
                        if(broken) throw Error('offline');
                        return value;
                    }
                };
            }
            return p;
        }}};
    const g=new PanelPriority(route,()=>{},()=>now);
    const until=async fn=>{for(let i=0;i<200 && !fn();i++) await wait(15); assert(fn());};
    g.start();
    try {
        await until(()=>!!pending);
        g.condition({statusConditionVehicle:12},true);
        g.condition({statusConditionVehicle:10},true);
        now+=2100;
        pending({actualValueModeDrivingExperience:'COMFORT'});
        await wait(5);
        assert.strictEqual(g.reason(),'modeUnknown');
        await until(()=>g.reason()==='');
        broken=true;
        await until(()=>g.reason()==='modeUnknown');
        broken=false;
        value='ADAPTIVE';
        await until(()=>attempts===2 && g.reason()==='driveMode');
        value='COMFORT';
        await until(()=>g.reason()==='');
        assert.strictEqual(attempts,2);
    } finally { g.close(); }
    console.log('PASS discard prior-cycle FES read, offline, reconnected Adaptive and fresh Comfort');
}

async function notificationsOnly() {
    // Independent capability fixture: never derive the G30 permissions from the app.
    const door='de.bmw.body.DoorsWindowsRoofMirrors', power='de.bmw.infrastructure.VehicleCondition';
    const events = {
        [door]: ['CentralLockingSystemAndPanelStatus'],
        [power]: ['VehicleCondition','vehicleConditionNoCrc']
    };
    for (const name of Object.keys(events)) for (const key of events[name]) {
        assert.strictEqual(proxies[name].attributes[key],'s',name+'.'+key);
        assert.strictEqual(allow[name].attrs[key],'s',name+'.'+key);
    }
    let now=2500, tries=0, requests=0, backup, main, stale, onDoor, released=0;
    const route={_native:fn=>Promise.resolve().then(fn),_within:p=>p,
        builders:{buildTypedProxy:name=>{
            const p={init(){},waitUntilAvailable(){},shutdown(){}};
            if (name===door) p.CentralLockingSystemAndPanelStatus={
                subscribe(cb){onDoor=cb;return 0;},unsubscribe(){released++;}
            };
            if (name===power) {
                p.VehicleCondition={
                    subscribe(cb){
                        if (++tries===1) {stale=cb;return Promise.reject(Error('not ready'));}
                        main=cb;return 1;
                    },unsubscribe(){released++;}
                };
                p.vehicleConditionNoCrc={
                    subscribe(cb){requests++;backup=cb;return 2;},unsubscribe(){released++;}
                };
            }
            if(name==='de.bmw.infotainment.drivingexcitement.FES') p.statusFESVehicleDynamicSwitchHMI={
                getValue(){return {actualValueModeDrivingExperience:'COMFORT'};}
            };
            if(name==='de.bmw.infotainment.KombiIF') p.statusConfigurationKombi5={
                getValue(){return {statusNavigationDisplayType:2};}
            };
            return p;
        }}};
    const g=new PanelPriority(route,()=>{},()=>now);
    g.start();
    try {
        for(let i=0;i<60 && !(backup && onDoor);i++) await wait(10);
        now+=2100;
        backup({statusConditionVehicle:10});
        assert.strictEqual(g.reason(),'');
        onDoor({statusDoorSwitchPSD:1});
        assert.strictEqual(g.reason(),'door');
        onDoor({statusDoorSwitchPSD:0});
        now+=1250;
        for(let i=0;i<250 && !main;i++) await wait(10);
        assert.strictEqual(tries,2);
        assert.strictEqual(requests,1);
        stale({statusConditionVehicle:12});
        assert.strictEqual(g.reason(),'');
        main({statusConditionVehicle:12});
        assert.strictEqual(g.reason(),'vehicle');
        main({statusConditionVehicle:10});
        now+=2100;
        for(let i=0;i<80 && g.reason();i++) await wait(10);
        assert.strictEqual(g.reason(),'');
    } finally { g.close(); }
    await wait(5);
    assert.strictEqual(released,3);
    console.log('PASS G30 subscription-only manifest, failed subscription, live backup, retry and cleanup');
}

async function speed(instruments = true) {
    const observed = [];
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
    route.observeSpeed = value => observed.push(value);
    const t = new PanelTelemetry(route,null,validate({instruments}),log,v=>{last=v;});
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
        assert.deepStrictEqual(observed,[0,72]);
        push({statusCarSpeed2:{speedVehicleCentreOfGravity:0}});
        assert.strictEqual(last,0);
        push({statusCarSpeed2:{speedVehicleCentreOfGravity:64}});
        assert.strictEqual(last,1);
        for(const bad of [{statusCarSpeed2:{}},{statusCarSpeed2:0},0,
            {speedVehicleCentreOfGravity:64,statusCarSpeed2:{speedVehicleCentreOfGravity:0}}]) {
            push(bad);
            assert(!t.fresh(),'ambiguous or missing speed cannot establish standstill');
        }
        if (!instruments) assert(t.readers.subs.size<=2,'only speed and phone state');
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
    assert.strictEqual(observed[observed.length-1],null);
    push({speedVehicleCentreOfGravity:90*64});
    assert.strictEqual(last,0);
    assert.strictEqual(t.readers.subs.size,0);
}

function layout(){
    const tracker = new PanelTracker();
    tracker.gate({active:true,epoch:1});
    const cfg = validate({mapHostMode:'fullview_dials'}), clock=Date.now();
    const eta = {arrival:'19:23',duration:'25 мин',distance:'15 км'};
    const panel = new PanelTelemetry({snapshot:()=>eta},{guidance:()=>tracker.guide},Object.assign({},cfg),log,()=>{});
    panel.hub.ctx.speed(72);
    panel.now = () => panel.at;
    Object.assign(panel.hub.live,{stage:'D',rpm:1450,gear:5,tripDistKm:42.1,tripMinutes:50,
        oilTempC:90,coolantTempC:88,frangeKm:417,soc12:88,avgFuelL100:7.8,bcFuelLPer100km:7.5});
    const renderer = new OverlayRenderer({log});
    let index=0, uploads=0;
    const sent={};
    renderer.cr = {image:opts=>{sent[++index]=opts;return index;},pixels:()=>{uploads++;return true;},
        set(ref,o){Object.assign(sent[ref],o);},drop(ref){delete sent[ref];}};
    renderer.wazeShowing=true;
    renderer.hostingState='live';
    function paint(values) {
        Object.assign(panel.values,values);
        renderer.render(panel.model(clock),values,clock);
        for(const name of Object.keys(renderer.layers)){
            const r=sent[renderer.layers[name].ref];
            if (renderer.layers[name].visible && r.target === 'panel') {
                // Check every panel widget (including optional instruments)
                // against the OEM readout and tachometer. Compare
                // display bounds, not the unscaled drawing buffer.
                // The G30 underline ends on row 404. Keep a clear pixel below it.
                const low = name==='eta_pill' || name==='guidance_turn_card' ? 406 : 427;
                assert(r.x+r.w<=292 || r.x>=737 || r.y+r.h<=(low===406?318:298) || r.y>=low,
                    'BMW speed collision: '+name+' '+JSON.stringify(r));
                assert(r.x+r.w<=1590 || r.x>=1750 || r.y+r.h<=199 || r.y>=490,
                    'tachometer collision: '+name+' '+JSON.stringify(r));
                assert(r.x+r.w<=478 || r.x>=622 || r.y+r.h<=532 || r.y>=673,
                    'speed sign collision: '+name+' '+JSON.stringify(r));
            }
            assert.strictEqual(r.iw*r.ih*4,renderer.layers[name].cv.d.length,name+' texture size');
            assert.notStrictEqual(name,'right_widget','right dial is reserved for BMW');
            assert(r.x>=0 && r.y>=0 && r.x+r.w<=1920 && r.y+r.h<=720, name+JSON.stringify(r));
        }
    }
    const seen={};
    let guideChecks = 0;
    function verticalInk(cv, icon) {
        let first = cv.h, last = -1;
        for (let i=0; i<cv.d.length; i+=4) {
            if (cv.d[i+3]<96 || (!icon && cv.d[i+1]<130)) continue;
            const row = Math.floor(i/(4*cv.w));
            first = Math.min(first,row);
            last = Math.max(last,row);
        }
        assert(last>=first);
        return [first,last];
    }
    for (const s of samples) {
        tracker.receive(s.reply,clock,tracker.sequence);
        assert(tracker.guide && tracker.guide.distance && tracker.guide.road,'missing guide line '+s.line);
        assert.strictEqual(tracker.guide.distance,tracker.current.distance);
        seen[tracker.guide.kind]=(seen[tracker.guide.kind]||0)+1;
        for (const size of fields.turnCardScale.options) {
            paint(validate({mapHostMode:'fullview_dials',turnCardScale:size,turnCardPlate:'none'}));
            const icon=verticalInk(renderer._wideIcon,true);
            const first=verticalInk(renderer._turnRows[0],false)[0];
            const last=verticalInk(renderer._turnRows[1],false)[1];
            assert.strictEqual(icon[1]-icon[0],last-first,[s.line,tracker.guide.kind,size].join(' '));
            guideChecks++;
        }
        paint(cfg);
        const box=renderer.layers.guidance_turn_card.rect;
        assert.deepStrictEqual([box.x+box.w/2,box.y+box.h],[589,314]);
        const etaBox = renderer.layers.eta_pill.rect;
        assert.deepStrictEqual([etaBox.x+etaBox.w/2,etaBox.y],[589,417]);
    }
    assert.deepStrictEqual(seen,{turn:90,branch:41,roundabout:13,destination:5});
    console.log('PASS',guideChecks,'two-line symbol heights across recorded guidance and all scales');
    const corner=turn(85,'RIGHT');
    corner.intersection.description=street('Приморское шоссе, набережная реки Фонтанки');
    tracker.receive(pair([corner]),clock,tracker.sequence);
    // Inspect the painted surfaces, not just the saved preferences. A warm
    // renderer must change the same frame the user selects an option.
    const short = turn(85,'RIGHT');
    short.intersection.description=street('Мойка');
    tracker.receive(pair([short]),clock,tracker.sequence);
    const digest = name => {
        const l=renderer.layers[name];
        return l && l.visible && JSON.stringify(l.rect)+require('crypto').createHash('sha256').update(l.cv.d).digest('hex');
    };
    for (const wideAlign of fields.turnCardAlign.options) {
        const signatures=new Set();
        for (const turnCardTextOffsetX of [-1,0,1]) {
            paint(validate({mapHostMode:'fullview_dials',wideAlign,turnCardTextOffsetX}));
            signatures.add(digest('guidance_turn_card'));
        }
        assert.strictEqual(signatures.size,3,'single pixel adjustments '+wideAlign);
    }
    let effects=0;
    for (const mode of fields.mapHostMode.options) {
        const map=mode==='native', top=map?'map_turn_card':'guidance_turn_card', bottom=map?'map_eta_pill':'eta_pill';
        const base=validate({mapHostMode:mode});
        paint(base);
        const initialTop=digest(top), initialBottom=digest(bottom);
        assert(initialTop && initialBottom);
        for (const k of ['turnCardPlate','turnCardScale','turnCardAlign','etaPillScale','etaPillPlate']) {
            const signatures=new Set(), isTop=k.indexOf('turn')===0;
            for (const val of fields[k].options) {
                paint(validate(Object.assign({},base,{[k==='turnCardAlign' && mode==='fullview_dials'?'wideAlign':k]:val})));
                signatures.add(digest(isTop?top:bottom));
                assert.strictEqual(digest(isTop?bottom:top),isTop?initialBottom:initialTop,mode+' independent '+k);
                effects++;
            }
            assert.strictEqual(signatures.size,fields[k].options.length,mode+' distinct '+k);
        }
        paint(validate(Object.assign({},base,{clusterTurnCard:false})));
        assert(!digest(top) && digest(bottom)===initialBottom);
        paint(validate(Object.assign({},base,{clusterEtaPill:false})));
        assert(digest(top)===initialTop && !digest(bottom));
        for (const target of ['turn_card','turn_card_text','eta_pill','cluster_all']) {
            const a=Object.assign({},base,{posTarget:target,posStep:'1'});
            for(const step of ['left','right','up','down']) {
                const b=validate(Object.assign({},a,move(a,step)));
                paint(b);
                assert.strictEqual(digest(top)!==initialTop,target!=='eta_pill',mode+' '+target+' '+step+' top');
                assert.strictEqual(digest(bottom)!==initialBottom,target==='eta_pill'||target==='cluster_all',
                    mode+' '+target+' '+step+' bottom');
                paint(validate(Object.assign({},b,move(b,'reset'))));
                assert.strictEqual(digest(top),initialTop);
                assert.strictEqual(digest(bottom),initialBottom);
                effects++;
            }
        }
        for(const trigger of fields.turnCardTriggerM.options) {
            for(const dist of [Number(trigger)||850,(Number(trigger)||850)+1]) {
                tracker.receive(pair([turn(dist,'LEFT')]),clock,tracker.sequence);
                paint(validate(Object.assign({},base,{turnCardTriggerM:trigger})));
                assert.strictEqual(!!digest(top),trigger==='always'||dist<=Number(trigger),mode+' '+trigger+' '+dist);
                effects++;
            }
        }
        tracker.receive(pair([short]),clock,tracker.sequence);
    }
    console.log('PASS',effects,'frame updates across '+fields.mapHostMode.options.length+' views');
    // Check visible RGBA, independently of the card rectangles.
    let checks=0;
    for (const dir of ['LEFT','RIGHT','SLIGHT_LEFT','SLIGHT_RIGHT','HARD_LEFT','HARD_RIGHT','UTURN_LEFT','UTURN_RIGHT','STRAIGHT_ON']) for (const name of
        ['Направо','Заозёрная ул.','Налево','Невский проспект','Подъезд к мосту','Мойка']) {
        const demo=turn(230,dir);
        if (dir==='RIGHT') demo.intersection.formattedDistance={distance:'3.2',unit:'KM'};
        demo.intersection.description=street(name);
        tracker.receive(pair([demo]),clock,tracker.sequence);
        assert.strictEqual(tracker.guide.road,name);
        assert.strictEqual(tracker.guide.unit,dir==='RIGHT'?'km':'m');
        for (const size of fields.turnCardScale.options) {
            paint(validate({mapHostMode:'fullview_dials',turnCardScale:size,etaPillScale:size,
                turnCardPlate:'none',etaPillPlate:'none'}));
            const l=renderer.layers.guidance_turn_card, ep=renderer.layers.eta_pill;
            function ink(layer) {
                const out=[],cv=layer.cv;
                for (let i=0;i<cv.d.length;i+=4) if(cv.d[i+3]>=96 && cv.d[i+1]>=130)
                    out.push({x:i/4%cv.w,y:Math.floor(i/4/cv.w),red:cv.d[i],blue:cv.d[i+2]});
                assert(out.length);
                return out;
            }
            const data=ink(l), etaPixels=ink(ep);
            assert(ep.rect.y>=415 && ep.rect.y+Math.min(...etaPixels.map(p=>p.y))>=417,
                'trip ink below BMW underline '+size);
            assert(etaPixels.every(p=>p.blue-p.red<16),'no blue arrival');
            const right=pts=>Math.max(...pts.map(p=>p.x));
            const bottom=pts=>Math.max(...pts.map(p=>p.y));
            assert.strictEqual(ep.rect.x+right(etaPixels),694,'ETA right ink '+size);
            const columns=new Set(data.map(p=>p.x));
            let gap=0, split=0;
            for(let x=Math.min(...columns);x<=Math.max(...columns);x++) {
                gap=columns.has(x)?0:gap+1;
                if(gap>=Math.round(l.cv.h*0.075)) { split=x;break; }
            }
            assert(split>0,'visible gap at arrow '+size);
            const arrow=data.filter(p=>p.x<split), text=data.filter(p=>p.x>split);
            const top=text.filter(p=>p.y<l.cv.h*0.54), streetInk=text.filter(p=>p.y>=l.cv.h*0.54);
            const first=pts=>Math.min(...pts.map(p=>p.y));
            assert.strictEqual(first(arrow),first(top),'tip vs distance '+[name,dir,size,first(arrow),first(top)]);
            assert.strictEqual(bottom(arrow),bottom(streetInk),'foot vs street '+[name,dir,size,bottom(arrow),bottom(streetInk)]);
            assert(first(streetInk)>bottom(top)+1,'separate rows '+[name,dir,size]);
            assert(l.rect.y+bottom(streetInk)<314 && l.rect.y+bottom(streetInk)>277);
            assert(text.every(p=>p.blue-p.red<16),'white text and units');
            for (const group of [top,streetInk]) assert.strictEqual(l.rect.x+right(group),694,'align '+[dir,name,size]);
            // Black plates use their rim for alignment. Very faint drop
            // shadows do not count. Check actual raster ink independently.
            paint(validate({mapHostMode:'fullview_dials',turnCardScale:size,etaPillScale:size,
                turnCardPlate:'glass',etaPillPlate:'glass',wideAlign:'right'}));
            const framed = [renderer.layers.guidance_turn_card,renderer.layers.eta_pill];
            assert(framed[1].rect.y>=415 && framed[1].rect.y<=417,'plate below BMW underline '+size);
            const ends = framed.map(layer=>{
                let rim=-1;
                const cv=layer.cv;
                for(let i=3;i<cv.d.length;i+=4) if(cv.d[i]>=160) rim=Math.max(rim,((i-3)/4)%cv.w);
                assert.strictEqual(layer.rect.x+rim,694,'dark plate vs h '+[name,dir,size]);
                return layer.rect.x+right(ink(layer));
            });
            assert(ends[0]<694 && ends[0]>670 && Math.abs(ends[0]-ends[1])<=1,
                'framed text inset '+[name,dir,size,ends]);
            checks++;
        }
    }
    console.log('PASS',checks,'G30 right edges, full arrow height and white ETA at all scales');
    tracker.receive(pair([corner]),clock,tracker.sequence);
    const hub=panel.hub, bc=hub.mediaTracker;
    const widgets=validate({instruments:true,widgetMedia:true,widgetTrip:true,widgetTpms:true,smartAlerts:true});
    for (const k of ['widgetMedia','widgetTrip','widgetTpms','smartAlerts']) assert.strictEqual(widgets[k],false);
    for(const mode of fields.mapHostMode.options) {
        const v=validate({mapHostMode:mode,clusterTurnCard:true,clusterEtaPill:true,
            belowSpeedLine1:'efficiency',belowSpeedLine2:'power',gearDisplay:'below_speed'});
        const prefix=mode==='native' ? 'map_' : '';
        const name=prefix+'eta_pill', card=prefix? 'map_turn_card':'guidance_turn_card';
        paint(v);
        const first=[digest(name),digest(card)];
        assert(first.every(Boolean));
        for (const enabled of [true,false,true,false]) {
            paint(Object.assign({},v,{instruments:enabled,widgetTrip:true,widgetMedia:true,widgetTpms:true,smartAlerts:true}));
            assert.deepStrictEqual([digest(name),digest(card)],first,mode+' stable trip & maneuver');
            assert(!renderer.layers.right_widget);
            assert.strictEqual(!!digest('below_speed'),enabled && mode!=='native');
            if (enabled && mode==='fullview_dials') {
                const b=renderer.layers.below_speed.rect,r=renderer.layers.eta_pill.rect;
                assert(b.y>=r.y+r.h && b.y+b.h<=532);
            }
        }
    }
    console.log('PASS optional readings toggle does not move the trip or turn in four modes');
    paint(widgets);
    assert.strictEqual(renderer.lastSummary.rightWidgetPage,'off');
    bc.feedStalk(0,clock,'isc');
    bc.feedStalk(64,clock+10,'isc');
    bc.feedStalk(0,clock+110,'isc');
    paint(widgets);
    assert.strictEqual(renderer.lastSummary.rightWidgetPage,'off');
    bc.feedStalk(64,clock+300,'isc');
    bc.feedStalk(0,clock+1800,'isc');
    paint(widgets);
    assert.strictEqual(renderer.lastSummary.rightWidgetPage,'off','long press does not change page');
    hub.chargingRaw.lscStatus='active';
    hub.chargingRaw.residualMin=45;
    paint(widgets);
    assert(!renderer.lastSummary.isCharging,'ignore stale charging signal in D');
    Object.assign(hub.live,{stage:'P',rpm:0,speedKmh:0});
    hub.ctx.speed(0);
    paint(widgets);
    assert.strictEqual(renderer.lastSummary.rightWidgetPage,'off');
    hub.chargingRaw.lscStatus='done';
    paint(widgets);
    assert.strictEqual(renderer.lastSummary.rightWidgetPage,'off');
    Object.assign(hub.live,{stage:'D',rpm:1450,speedKmh:72});
    hub.ctx.speed(72);
    bc.bcStep=0;
    let choices=0;
    for(const k of Object.keys(fields)){
        const f=fields[k];
        if(f.button || f.readOnly || k==='section')continue;
        if(f.options)assert.strictEqual(f.labels.length,f.options.length,k);
        for(const v of f.options||[true,false]){
            const a=validate({instruments:true,[k]:v});
            assert.strictEqual(a[k],v,k);
            paint(a);
            choices++;
        }
    }
    for (const scale of fields.etaPillScale.options) for(const offset of [-500,500]) {
        const a = validate({mapHostMode:'fullview_dials',etaPillScale:scale,etaPillNudgeY:offset,clusterNudgeY:offset,etaPillNudgeX:offset});
        paint(a);
        const pill=renderer.layers.eta_pill.rect;
        assert(pill.y>=414 && pill.y+pill.h<=530 && pill.x+pill.w<=888 && pill.x>=386);
        paint(Object.assign({},a,{instruments:true,gearDisplay:'below_speed'}));
        const top=renderer.layers.eta_pill.rect;
        assert.deepStrictEqual(top,pill,'unchanged trip geometry when showing readings');
        assert(top.y > renderer.layers.guidance_turn_card.rect.y+renderer.layers.guidance_turn_card.rect.h);
    }
    // Exercise both quads on the real renderer and compare the panel
    // layer sent to the compositor, including the 1 px adjustments.
    let moves=0;
    for (const turn of [true,false]) for (const scale of fields.turnCardScale.options) {
        const name = turn ? 'guidance_turn_card' : 'eta_pill';
        const other = turn ? 'eta_pill' : 'guidance_turn_card';
        const posTarget = turn ? 'turn_card' : 'eta_pill';
        const prefix = turn ? 'wideTurn' : 'wideEta';
        const start = validate({mapHostMode:'fullview_dials',turnCardScale:scale,etaPillScale:scale,posTarget});
        const read = () => Object.assign({},sent[renderer.layers[name].ref]);
        paint(start);
        const first=read(), fixed=digest(other);
        for (const step of ['1','10','80']) {
            let v=Object.assign({},start,{posStep:step});
            // Travel away from the initial position, then back toward it.
            for (const dir of ['right',turn?'down':'up','left',turn?'up':'down']) {
                const horiz=dir==='right'||dir==='left';
                const key=horiz?'x':'y', side=horiz?'y':'x';
                const before=read();
                const d=move(v,dir);
                v=validate(Object.assign({},v,d));
                paint(v);
                const after=read(), delta=after[key]-before[key];
                assert(Math.abs(delta)<=Number(step) && before[side]===after[side]);
                if (dir==='right') assert.strictEqual(delta,Number(step));
                assert.strictEqual(digest(other),fixed);
                ++moves;
            }
            paint(start);
        }
        let v=Object.assign({},start,{posStep:'80'});
        for (let n=0;n<12;n++) v=validate(Object.assign({},v,move(v,'right')));
        paint(v);
        assert(read().x-first.x>=400, [posTarget,scale,read().x,first.x].join(' '));
        assert(!available('right',v,true));
        assert.deepStrictEqual(validate(Object.assign({},v,move(v,'right'))),v);
        const saved=validate(JSON.parse(JSON.stringify(v)));
        assert.strictEqual(saved[prefix+'X'],v[prefix+'X']);
        assert.strictEqual(validate(Object.assign({},saved,move(saved,'reset')))[prefix+'X'],0);
        assert.strictEqual(validate(Object.assign({},saved,{mapHostMode:'native'}))[prefix+'X'],v[prefix+'X']);
        for (const instruments of [true,false]) for (const x of [-5000,0,350,489,5000]) {
            for (const y of [-5000,-150,0,130,5000]) {
                const state=validate(Object.assign({},start,{instruments,[prefix+'X']:x,[prefix+'Y']:y}));
                assert.deepStrictEqual(validate(state),state,'layout must survive restart');
                paint(state);
                const r=read();
                const t=sent[renderer.layers[other].ref];
                assert(r.x>=t.x+t.w || t.x>=r.x+r.w || r.y>=t.y+t.h || t.y>=r.y+r.h,
                    'overlapping guidance '+JSON.stringify([posTarget,scale,instruments,x,y,r,t]));
                assert(r.x>=386 && r.x+r.w<=1408 && r.y>=166 && r.y+r.h<=530);
                assert(r.x>=1028 || r.x+r.w<=892 || r.y+r.h<=472,'covers low GPS pointer');
                for (const name of ['gear_badge','below_speed']) {
                    const l=renderer.layers[name];
                    if (l && l.visible) {
                        const q=sent[l.ref];
                        assert(q.x>=r.x+r.w || r.x>=q.x+q.w || q.y>=r.y+r.h || r.y>=q.y+q.h,name);
                    }
                }
                assert(r.x+r.w<=1200 || r.y+r.h<=298 || r.y>=430,'over right dial');
                ++moves;
            }
        }
    }
    console.log('PASS',moves,'G30 position, boundary and scale cases');
    // The pure stock dial mode is a real 1088x480 map surface, not OFF.
    paint(validate({mapHostMode:'native'}));
    for (const n of ['map_turn_card','map_eta_pill']) {
        const l=renderer.layers[n],r=l.rect;
        assert(l.visible && r.x+r.w<=1088 && r.y+r.h<=480,n);
    }
    assert(!renderer.layers.speed && !renderer.layers.eta_pill.visible);
    assert.strictEqual(renderer.layers.map_turn_card.rect.y,12);
    const stock=validate({mapHostMode:'native'});
    const adjusted=validate(Object.assign({},stock,move(stock,'down')));
    paint(adjusted);
    assert.strictEqual(renderer.layers.map_turn_card.rect.y,22);
    assert.strictEqual(adjusted.turnCardNudgeY,118);
    assert.deepStrictEqual(validate(Object.assign({},adjusted,move(adjusted,'resetAll'))),
        validate({mapHostMode:'native',turnCardNudgeY:118}));
    paint(validate({mapHostMode:'native',clusterTurnCard:false,clusterEtaPill:false}));
    assert(!renderer.layers.map_turn_card.visible && !renderer.layers.map_eta_pill.visible);
    paint(cfg);
    for(const mode of fields.mapHostMode.options) for(const speed of [0,9,72,99,100,238,330,null]){
        panel.hub.ctx.speed(speed);
        paint(Object.assign({},cfg,{mapHostMode:mode,clusterSpeedOverlay:'on',instruments:true}));
        assert(!renderer.layers.speed && !renderer.layers.map_speed && !renderer.lastSummary.showClusterSpeed);
    }
    const zero=validate();
    for(const target of fields.posTarget.options) {
        const a=validate(Object.assign({},zero,{posTarget:target}));
        let v=a;
        for(const key of ['down','right']) v=validate(Object.assign({},v,move(v,key)));
        assert.notDeepStrictEqual(v,a);
        assert.deepStrictEqual(validate(Object.assign({},v,move(v,'reset'))),a);
    }
    const all=validate({turnCardNudgeX:105,turnCardNudgeY:225,turnCardTextOffsetX:-6,gearNudgeY:130,
        gearNudgeX:35,etaPillNudgeY:-32,etaPillNudgeX:41,speedOverlayNudgeX:210,speedOverlayNudgeY:137,
        clusterNudgeX:10,clusterNudgeY:-11,posTarget:'turn_card_text'});
    const moved=Object.assign({},all,move(all,'up'),move(all,'left'));
    assert.strictEqual(moved.turnCardNudgeY,148);
    assert.strictEqual(moved.turnCardTextOffsetX,-16);
    assert.strictEqual(moved.turnCardNudgeX,96);
    assert.deepStrictEqual(validate(Object.assign({},moved,move(moved,'resetAll'))),
        Object.assign({},zero,{posTarget:'turn_card_text'}));
    assert.strictEqual(feather(validate({mapBezelFeather:'custom',mapBezelFeatherCustomPx:96})),96);
    assert.strictEqual(validate({mapHostMode:'x',clusterTurnCard:'false'}).clusterTurnCard,true);
    assert(uploads>25);
    console.log('PASS panel renderer',seen,choices,'options',uploads,'uploads');
}

function upstream() {
    const ref=require('./fixtures/panel-0.9.29.json');
    const actions={BTN_COCKPIT_NAV:'toMap', BTN_LAYOUT_POS:'toLayout', BTN_NAV_TO_POS:'navToPos',
        POS_STATUS:'position', WIDGET_CHARGING:'charging', BTN_POS_LEFT:'left', BTN_POS_RIGHT:'right',
        BTN_POS_UP:'up', BTN_POS_DOWN:'down', BTN_POS_RESET_ONE:'reset', BTN_POS_RESET_ALL:'resetAll'};
    const original=validate(move(validate(),'originalTurn'));
    assert.strictEqual(Object.keys(ref.settings).length,35);
    for(const page of Object.keys(ref.screens)) for(const key of ref.screens[page]) {
        const f=fields[actions[key]||key];
        if (['widgetMedia','mediaBackdrop','mediaShowAlbum','widgetTrip','widgetTpms','WIDGET_CHARGING','clusterSpeedOverlay','speedFontStyle','speedScale','speedDisplayOffset','speedPlate'].includes(key)){
            assert(!f); continue;
        }
        assert(f,page+' '+key);
        if(actions[key]) {
            assert(f.button || f.readOnly);
            assert(!(actions[key] in original));
            continue;
        }
        const spec=ref.settings[key];
        assert.strictEqual(original[key],key==='mapHostMode'?'center_panel':spec.default,key);
        const options=(f.options||[false,true]).filter(x=>x!=='route_center' && x!=='tall_panel' && x!=='right');
        if (key==='posStep') {
            assert.deepStrictEqual(options,['1','10','80']);
            assert.strictEqual(validate({posStep:'2'}).posStep,'1');
            assert.strictEqual(validate({posStep:'30'}).posStep,'80');
            continue;
        }
        assert.deepStrictEqual(options,spec.choices.filter(x=>!['hud_all','speed_overlay','v12','iat'].includes(x) && !(key==='mapBezelFeatherCustomPx' && x>96)),key);
    }
    assert.strictEqual(fields.charging,undefined);
    assert.deepStrictEqual(fields.section.options,[0,1,2,3,4,5]);
    assert.strictEqual(feather(validate({mapHostMode:'fullview_dials',mapBezelFeather:'wide'})),1);
    assert.strictEqual(feather(validate({mapHostMode:'tall_panel',mapBezelFeather:'wide'})),84);
    assert.strictEqual(feather(validate({mapHostMode:'fullview_dials',mapBezelFeather:'custom',mapBezelFeatherCustomPx:84})),84);
    assert.strictEqual(fields.limits.status,true);
    assert.deepStrictEqual(validate(Object.assign({},original,move(original,'g30Turn'))),validate());
    console.log('PASS supported panel settings, actions, indicators and intentional exclusions vs Cockpit+',ref.version);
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
    await speed(false);
    await prioritySignals();
    await modeRecovery();
    await notificationsOnly();
    upstream();
    layout();
    console.log('PASS panel',process.version,'navigation, stale data, speed, settings and layout');
}
run().catch(e=>{console.error(e.stack);process.exitCode=1;});
