'use strict';
const assert=require('assert'),fs=require('fs'),os=require('os'),path=require('path'),zlib=require('zlib'),crypto=require('crypto');
const {Recorder,report,scrub,DURATIONS,MAX_EVENTS}=require('../../apps/silin_cabin_diag/recorder');
const {statusLines,statusRows,statusKey,logLine,frame}=require('../../apps/silin_cabin_diag/scene_probe');
const plans=require('../../apps/silin_cabin_diag/record_plans'),manifest=require('../../apps/silin_cabin_diag/app.json');
const {reportPages}=require('../../apps/silin_cabin_diag/catalog'),qr=require('../runtime/qr');
const vm=require('vm');
for(const group of Object.keys(plans))for(const p of plans[group]){
    assert.strictEqual(manifest.signals[p.iface]._instances,p.instance);
    for(const n of p.fields)assert.strictEqual(manifest.signals[p.iface][n],'rs');
    assert(!Object.keys(manifest.signals[p.iface]).some(k=>k==='_methods'||k==='_broadcasts'));
}
assert.deepStrictEqual(statusLines('slot 0x105 status 2: 0x1000310 class 0 map 1\ntarget guide_auto: slot 0x105\nuser address'),['slot 0x105 status 2: 0x1000310 class 0 map 1','target guide_auto: slot 0x105']);
assert(logLine('dcsm: slot 0x105 scene 0x1000310 mapped foreground'));assert(!logLine('unrelated secret'));
const shown='layer 17 video of waze-on-cluster-hud on hud, content z 0: shown';
const waitingLayer='layer 18 text of maps_x400_eta on hud, overlay z 1, guide_hold 0: suspended - target not shown';
const hidden='layer 18 text of maps_x400_eta on hud, overlay z 1, guide_hold 0: hidden';
const unrelated='layer 99 text of some-other-app on hud, overlay z 1: shown - arbitrary address';
assert.deepStrictEqual(statusLines([shown,waitingLayer,unrelated,'road destination','layer 1 text of waze-on-cluster on hud, overlay z 1: shown'].join('\n')),[shown,waitingLayer]);
assert.strictEqual(statusKey(waitingLayer),statusKey(hidden));assert.notStrictEqual(statusKey(waitingLayer),statusKey(shown));
const crowded=statusRows(Array.from({length:82},(_,i)=>'slot 0x'+(256+i).toString(16)+' status 1').concat([shown,waitingLayer]).join('\n'));
assert.strictEqual(crowded.slots.length,82);assert.strictEqual(crowded.selected.length,82);assert.strictEqual(crowded.selected[80],shown);
const manyLayers=statusRows(Array.from({length:26},(_,i)=>'layer '+(100+i)+' text of maps_x400_eta on hud, overlay z 1: shown').join('\n'));
assert.strictEqual(manyLayers.layers.length,26);assert.strictEqual(manyLayers.selected.length,24);
assert(logLine('2026-12-09 INFO CarPlay guide prepare: start (unmapped preload only)'));
assert(logLine('2026-12-09 INFO CarPlay guide prepare: cancel (unmapped preload only)'));
assert(!logLine('CarPlay guide prepare: unrelated destination'));
assert.strictEqual(frame({op:'status'}).slice(5).toString(),'{"op":"status"}');
assert.strictEqual(scrub({latitude:33,streetName:'test',state:'ACTIVE',operation:1},0).state,'ACTIVE');
assert(!Object.keys(scrub({latitude:33,streetName:'test'},0)).length);
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'bmw-capture-'));
let time=100000,pid=11,alive=new Set([11]),handlers={},shut=0,emitScene,probeStops=0,bdcStarts=0,bdcStops=0;
const signals={loadConfig(iface){const p=Object.keys(plans).map(k=>plans[k]).reduce((a,b)=>a.concat(b),[]).find(q=>q.iface===iface);
    const fields={};p.fields.forEach(n=>{fields[n]={getter:{id:1},notifier:{id:32769}};});return {fields};},
    watch(iface,inst,h){handlers[iface]=h;return Promise.resolve({proxy:{},available:true,shutdown(){shut++;return Promise.resolve();}});}};
const opts=()=>({pid,ambientProbeFactory(emit,entry){entry.status='available';let n=0;return{poll(){emit('ambient.trace.test',{sequence:++n},true);},stop(){}};},bdcEnabled:true,setProbeFactory(emit,entry){bdcStarts++;entry.status='available';return{poll(){},stop(){bdcStops++;}};},now:()=>time,pidAlive:p=>alive.has(p),setInterval:()=>1,clearInterval(){},probeFactory(emit){emitScene=emit;return{poll(){},stop(){probeStops++;}};}});
const bg={dataDir:dir,signals,log:{warn(){}}};
const wait=()=>new Promise(r=>setImmediate(r));
const unpack=s=>{const parts=s.split('\n\n');const b=zlib.inflateRawSync(Buffer.from(parts[1].trim(),'base64'));
    assert(parts[0].includes(crypto.createHash('sha256').update(b).digest('hex')));return JSON.parse(b.toString('ascii'));};
async function run(){
    let w=new Recorder(bg,opts()).start(),viewer=new Recorder(bg,Object.assign(opts(),{pid:22})).start();
    assert(w.owner&&!viewer.owner);assert(!w.snapshot().session);assert.strictEqual(bdcStarts,0);
    assert(viewer.request('set'));w.tick();await wait();w.tick();assert.strictEqual(bdcStarts,1);
    const h=handlers[plans.set[0].iface];assert(h);
    for(let i=0;i<3;i++){h.statusSpecialFunctionButton({operation:1});time+=100;h.statusSpecialFunctionButton({operation:0});time+=100;}
    w.tick();assert(w.snapshot().session.events.filter(e=>e[1]==='wheel.statusSpecialFunctionButton').length===6);
    // View leaves and returns, background keeps the same session and samples.
    viewer.close();viewer=new Recorder(bg,Object.assign(opts(),{pid:23})).start();assert(!viewer.owner);
    assert(viewer.view('set').active.id===w.snapshot().session.id);
    assert(viewer.request('set'));w.tick();assert(!w.snapshot().session);assert.strictEqual(bdcStops,1);
    const set=w.view('set').report;assert(set.end==='user-stop');
    assert(unpack(report(set)).events.filter(e=>e[1]==='wheel.statusSpecialFunctionButton').length===6);
    assert(viewer.request('cluster'));w.tick();await wait();w.tick();assert.strictEqual(bdcStarts,1);
    const original=w.snapshot().session.id;
    handlers[plans.cluster[1].iface].projectedGuidanceActive(true);
    handlers[plans.cluster[0].iface].visualizationInKombiNonNaviEnabled(false);
    handlers[plans.cluster[0].iface].junction3dViewInKombiEnabled(true);
    handlers[plans.cluster[2].iface].statusConfigurationKombi5({statusNavigationDisplayType:'ANZEIGE_RADIOBUTTON_M_ANSICHT_AKTIV'});
    handlers[plans.cluster[2].iface].statusHUDSelection({statusAdditionalDisplayHUD:'NAVIGATIONSKARTE'});
    emitScene('renderer.event','dcsm: slot 0x105 scene 0x1000310 mapped foreground',true);
    time+=3000;w.tick();
    // Closing foreground client does not stop recording; process crash is distinguished.
    viewer.close();handlers[plans.cluster[1].iface].projectedGuidanceActive(false);
    emitScene('renderer.event','dcsm: slot 0x105 scene 0x1000310 unmapped',true);w.tick();
    w.close();alive.delete(11);pid=33;alive.add(33);w=new Recorder(bg,opts()).start();await wait();w.tick();
    assert.strictEqual(w.snapshot().session.id,original);assert(w.snapshot().session.events.some(e=>/worker restarted/.test(e[2])));
    assert(w.request('cluster'));const result=w.view('cluster').report;assert(result&&result.end==='user-stop');
    assert(result.events.some(e=>e[1]==='carplay.projectedGuidanceActive'&&e[2]==='true')&&result.events.some(e=>e[1]==='carplay.projectedGuidanceActive'&&e[2]==='false'));
    assert(result.events.some(e=>e[1]==='renderer.event'&&/unmapped/.test(e[2])));
    assert(w.view('set').report.id===set.id);
    assert(result.events.some(e=>e[1]==='guidance.visualizationInKombiNonNaviEnabled'&&e[2]==='false'));
    assert(result.events.some(e=>e[1]==='guidance.junction3dViewInKombiEnabled'&&e[2]==='true'));
    assert(result.events.some(e=>e[1]==='kombi.statusConfigurationKombi5'&&JSON.parse(e[2]).statusNavigationDisplayType==='ANZEIGE_RADIOBUTTON_M_ANSICHT_AKTIV'));
    assert(result.events.some(e=>e[1]==='kombi.statusHUDSelection'&&JSON.parse(e[2]).statusAdditionalDisplayHUD==='NAVIGATIONSKARTE'));
    const packed=report(result),pages=reportPages(packed,'cluster-live',qr.capacity(15,'M'));
    assert(pages.every(b=>qr.encode(b,{version:15,ecl:'M'}).size===77));
    assert.deepStrictEqual(unpack(pages.map(b=>b.toString('ascii').split('\n').slice(1).join('\n')).join('')),unpack(packed));
    assert(w.request('palette'));await wait();time+=DURATIONS.palette+1;w.tick();assert(w.view('palette').report.end==='time-limit');assert(w.view('palette').report.events.some(e=>e[1]==='ambient.trace.test'));
    assert(w.request('set'));await wait();for(let i=0;i<MAX_EVENTS+1;i++)w.append('fixture',String(i),true);assert(w.view('set').report.end==='record-limit');w.close();
    // BMW can send colours before watch resolves, or never finish connecting.
    // A missing separate Ambient log must not prevent starting and stopping.
    const pal=plans.palette[0],field=pal.fields[0],testDir=fs.mkdtempSync(path.join(os.tmpdir(),'bmw-palette-'));
    let settle,receive,down=0;
    const slow=new Recorder({dataDir:testDir,signals:{loadConfig:signals.loadConfig,watch(iface,inst,h,log,o){
        assert.strictEqual(iface,pal.iface);assert.strictEqual(o.pollMs,2000);
        receive=h[field];return new Promise(resolve=>{settle=resolve;});
    }}},Object.assign(opts(),{ambientProbeFactory(){return{poll(){throw Error('journal missing');},stop(){}};}})).start();
    assert(slow.request('palette'));assert.strictEqual(slow.view('palette').active.phase,'recording');
    await wait();
    receive({slot:2});receive({slot:2});receive({slot:12});time+=750;slow.tick();
    assert(slow.request('palette'));
    const saved=slow.view('palette').report;
    assert.strictEqual(saved.end,'user-stop');
    assert.strictEqual(saved.sources[0].status,'unavailable');
    assert.deepStrictEqual(saved.events.filter(e=>e[1]==='ambient.'+field).map(e=>JSON.parse(e[2]).slot),[2,12]);
    receive({slot:9});settle({proxy:{},available:true,shutdown(){down++;}});await wait();
    assert.strictEqual(down,1);assert.deepStrictEqual(slow.view('palette').report,saved);
    slow.close();
    // A delayed start must not be replayed after the UI offered a retry.
    const worker=new Recorder(bg,opts()).start(),client=new Recorder(bg,Object.assign(opts(),{pid:44})).start();
    assert(client.request('palette'));assert(client.view('palette').pending);
    time+=5000;assert(client.view('palette').missed);worker.tick();
    assert(!client.view('palette').active);assert(client.view('palette').missed);
    const nextViewer=new Recorder(bg,Object.assign(opts(),{pid:45})).start();
    assert(!nextViewer.view('palette').missed && !nextViewer.view('palette').active);
    nextViewer.close();
    assert(client.request('palette'));worker.tick();await wait();
    assert.strictEqual(client.view('palette').active.phase,'recording');
    assert(!client.view('palette').missed);assert(client.request('palette'));worker.tick();
    assert.strictEqual(client.view('palette').report.end,'user-stop');
    worker.close();client.close();
    // A previous ignition cycle left a PID that belongs to a different
    // process now, a half-written file, or a suspended owner. No retry tap.
    for(const contents of ['', '{', JSON.stringify({pid:33}),JSON.stringify({pid:44,token:'old'})]){
        const d=fs.mkdtempSync(path.join(os.tmpdir(),'bmw-prior-boot-'));
        const lock=path.join(d,'bmw-live-owner');
        fs.writeFileSync(lock,contents);
        const session=new Recorder({dataDir:d,signals},Object.assign(opts(),{pid:44,pidAlive:()=>true})).start();
        assert(!session.owner);
        assert(session.request('palette'));
        time+=1500;session.tick();assert(session.view('palette').pending&&!session.owner);
        time+=750;session.tick();await wait();
        assert(session.owner&&session.view('palette').active.phase==='recording');
        handlers[pal.iface][field]({statusMenuAmbientePanoramicRoofInteriorLighting:'FARBAUSWAHL_8'});
        assert(session.snapshot().session.events.some(e=>e[1]==='ambient.'+field && e[2].indexOf('FARBAUSWAHL_8')>=0));
        assert(session.request('palette'));
        assert(session.view('palette').report.events.some(e=>e[1]==='ambient.'+field));
        session.close();assert(!fs.existsSync(lock));
    }
    const stalled={dataDir:fs.mkdtempSync(path.join(os.tmpdir(),'bmw-stalled-')),signals};
    const back=new Recorder(stalled,opts()).start();
    const ui=new Recorder(stalled,Object.assign(opts(),{pid:44})).start();
    alive.add(44);
    assert(ui.request('palette'));
    time+=3000;ui.tick();await wait();
    const activeId=ui.view('palette').active.id;
    assert(!back.save());back.tick();back.close();
    assert(ui.owner&&ui.view('palette').active.id===activeId);
    assert(ui.request('palette'));assert.strictEqual(ui.view('palette').report.id,activeId);
    ui.close();
    // Healthy background, then a stall on stop. No competing recorder may
    // overwrite the persisted report after the owner has changed.
    const host=new Recorder(stalled,opts()).start();
    const app=new Recorder(stalled,Object.assign(opts(),{pid:44})).start();
    assert(app.request('palette'));time+=750;host.tick();await wait();
    const started=app.view('palette').active.id;
    time+=3000;app.tick();assert(!app.owner);
    assert(app.request('palette'));time+=2250;app.tick();await wait();
    assert(app.owner&&!app.view('palette').active);
    host.tick();host.close();assert.strictEqual(app.view('palette').report.id,started);
    assert.strictEqual(app.view('palette').report.end,'user-stop');app.close();
    // UI wiring: no live service required, mock a durable completed report.
    let impl,clicks={},labels=[],frames=0,encoded=[],published=0;
    const url='http://192.168.10.1:8476/0123456789abcdef0123456789abcdef/bmw-diagnostics.tar.gz';
    const code=fs.readFileSync(path.join(__dirname,'../../apps/silin_cabin_diag/main.js'),'utf8');
    const captureReport=Object.assign({},result,{mode:'set',events:result.events.concat(Array.from({length:80},(_,i)=>[i,'fixture',crypto.createHash('sha256').update(String(i)).digest('hex')]))});
    let requested;
    const fscReport={id:'fsc-check',end:'checked',events:[],endedAt:time,fsc017C:{status:'accepted',index:'0F26E8',state:'02',upgrade:'0001'}};
    const rec={view:mode=>({active:null,report:mode==='set'?captureReport:mode==='fsc'&&requested==='fsc'?fscReport:null,pending:false,now:time}),request:mode=>{requested=mode;return true;},dir,snapshot:()=>({reports:{set:captureReport}})};
    const cv={clear(){return this;},textWidth(s,z){return s.length*z*0.6;},text(s){labels.push(s);},fillRect(){},textScale:1};
    vm.runInNewContext(code,{require(n){if(n==='./kit/mgu')return{run:x=>{impl=x;}};if(n==='./kit/qr')return Object.assign({},qr,{encode(b,o){assert(Buffer.isBuffer(b));encoded.push(b.toString('ascii'));return qr.encode(b,o);}});if(n==='./catalog')return Object.assign({},require('../../apps/silin_cabin_diag/catalog'),{readCatalog:()=>({ok:true,set:'set schema'})});if(n==='./recorder')return require('../../apps/silin_cabin_diag/recorder');if(n==='./page')return require('../../apps/silin_cabin_diag/page');if(n==='./ambient_probe')return {exteriorObservations(){
        const at=Date.now();
        const moving={at:at-200,mode:'strobe',reason:'negative-reply',nrc:'22',speedSample:'nonzero',stage:'output',unit:'bdc',
            startAt:at-250,trigger:'screen',confirmedOutputs:0,startSpeed:'zero',speedAgeMs:10};
        const stopped=Object.assign({},moving,{at,reason:'set-pressed',nrc:undefined,speedSample:'zero',stage:'active'});
        return {latest:moving,history:[moving,stopped],supported:true};
    }};if(n==='./archive')return require('../../apps/silin_cabin_diag/archive');if(n==='./export_client')return {publish(b){assert(Buffer.isBuffer(b));published++;return Promise.resolve({ok:true,url,expiresAt:Date.now()+60000});}};throw Error(n);},Date,Buffer,setImmediate});
    await impl.start({background:rec,ui:{onClick(k,fn){clicks[k]=fn;},image(){frames++;return Promise.resolve();}},theme:()=>({bg:'#000',text:'#fff',dim:'#ccc'}),canvas:()=>cv,loop(){}});
    assert(labels.some(s=>s.startsWith('QR 1 из')));
    await clicks.BTN_NEXT();assert(labels.some(s=>s.startsWith('QR 2 из')));
    await clicks.BTN_QR_PREV();assert(labels.filter(s=>s.startsWith('QR 1 из')).length>=2);
    await clicks.BTN_MODE();assert(labels.includes('Приборная панель'));await clicks.BTN_MODE();assert(labels.includes('Штатные цвета'));
    await clicks.BTN_MODE();assert(labels.includes('Автозапуск · 1CR'));
    const before=encoded.length;
    await clicks.BTN_MODE();assert(labels.includes('Автозапуск · FSC 017C'));assert.strictEqual(requested,undefined);
    await clicks.BTN_REFRESH();assert.strictEqual(requested,'fsc');assert(labels.some(s=>s.includes('Блок двигателя принял код')));
    assert.strictEqual(encoded.length,before,'FSC result must be readable without QR');
    await clicks.BTN_MODE();assert(labels.includes('Журнал стробоскопа'));
    assert(labels.some(s=>s.includes('Событие 2 из 2')),'first show most recent problem in motion');
    await clicks.BTN_QR_PREV();assert(labels.some(s=>s.includes('Нажата кнопка SET')));
    await clicks.BTN_NEXT();assert(labels.some(s=>s.includes('В момент события — есть движение')));
    await clicks.BTN_REFRESH();assert.strictEqual(published,0,'browsing history must never start export');
    labels.length=0;
    await clicks.BTN_MODE();assert(labels.includes('Архив журналов'));
    assert(labels.some(s=>s.includes('NRC 22')&&s.includes('условия не выполнены')));
    assert.strictEqual(published,0,'reading the local reason must not open a download');
    clicks.BTN_REFRESH();await wait();await wait();await wait();
    assert.strictEqual(published,1);assert(encoded.includes(url));assert(labels.includes('Архив готов'));
    console.log('BMW live recorder: foreground return, exclusive worker, restart gap, six SET transitions, route start/end, scene trace, saved reports, timeout, limits and QR UI passed');
}
run().catch(e=>{console.error(e.stack);process.exitCode=1;});
