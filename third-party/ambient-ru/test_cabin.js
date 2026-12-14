'use strict';
// Run the packaged app against a private copy of existing settings. No SDK, car,
// timers, live files or background workers. Only the transport is mocked.
const assert = require('assert'), fs = require('fs'), path = require('path');
const root = path.resolve(process.argv[2]), load = name => require(path.join(root, name));
const L = load('looks'), C = load('cabin'), P = load('pages'), lin = load('lin');
const trace = require('../../kit/tools/fixtures/ambient_sync_trace_20261208.json');
const lights = trace.requests[0][7].map((loc, i) => Object.assign(lin.place(loc), { bus: 0, nad: i + 1 }));
const accent = [3,6,9,12,15,16,18];
const pairs = [['#ffb300','#0000ff'],['#ff0000','#00d5e8'],['#ffb300','#b52aff']];
const quiet = {info(){},warn(){},error(s){throw Error(s);}};
const copy = v => JSON.parse(JSON.stringify(v));
assert.deepStrictEqual(P.SWATCHES.slice(32).map(P.hexOf), ['#ffb300','#b52aff','#00d5e8']);
assert.strictEqual(C.make(0, lights.slice(1)), null);
assert.strictEqual(C.make(0, lights.slice(0,18).concat(lights[0])), null);
assert.strictEqual(C.make(0, lights.map(l => Object.assign({ blind: true },l))), null);
function checkLook(look, list, pair, bright = 70) {
    list.forEach((l, i) => {
        const color = P.colorAt(look, l, 0);
        assert.strictEqual(P.hexOf(color.rgb), pair[accent.includes(i + 1) ? 0 : 1], 'dot ' + (i + 1));
        assert.strictEqual(color.bright, bright);
    });
}
const previous = L.cleanLook({color:{rgb:[255,0,255],bright:70},lights:{},power:{on:false,color:{rgb:[30,42,50],bright:60}}});
for (const id of accent) previous.lights['0.'+id]={rgb:[0,255,160],bright:70};
const swapped = lights.slice().reverse();
checkLook(C.make(2,swapped,previous),swapped,pairs[2]);
const {Lights}=load('lights');
async function writes(look, fault) {
    const sent=[];
    const r = new Lights({known:lights,now:()=>5000,log:quiet,diag:load('gate').gate({
        physical(target,sid,data) {
            sent.push(data[2]);
            return Promise.resolve([0x6e,data[0],data[1]]);
        }
    })});
    r._kick=()=>{};
    if(fault)r.lights[4].fault=true;
    const scene=L.sceneOf(look,load('zones').zoneOf,load('scenes').partOf);
    r.carOwn('zones',scene.car,true);
    r.show(scene.scene);
    await r._run();
    r.stop();
    assert.strictEqual(r._last.size,19);
    r.lights.forEach(l=>assert.deepStrictEqual(r._last.get(l).rgb,P.colorAt(look,l,0).rgb));
    assert.deepStrictEqual(sent.slice(fault?0:1,fault?7:8),[3,15,16,18,9,6,12]);
    assert.strictEqual(sent.includes(0),!fault);
    assert.strictEqual(sent.length,fault?19:8);
}
async function exercise(){
    for(const look of [previous].concat(pairs.map((p,i)=>C.make(i,lights,previous)))) {
        await writes(look,false);
        await writes(look,true);
    }
    const dir=fs.mkdtempSync(path.join(require('os').tmpdir(),'cabin-'));
    const file=path.join(dir,'looks.json'), known=path.join(dir,'lights.json');
    const looks=L.createLooks({file,log:quiet});
    looks.update('shared',s=>{
        s.base=copy(previous);
        for(let i=1;i<=8;i++)s.presets.push({name:'Схема '+i,look:i===8?copy(previous):copy(s.modes.sport)});
    });
    looks.update('driver1',s=>{s.presets[0].name='Моя схема';});
    const read=()=>JSON.parse(fs.readFileSync(file,'utf8'));
    const before=read();
    fs.writeFileSync(known,JSON.stringify({lights}));
    let def,frame;
    const fake=(id,exports)=>{require.cache[require.resolve(path.join(root,id))]={loaded:true,exports};};
    fake('kit/mgu',{run:d=>{def=d;}});
    fake('kit/diag',{Diag:class{async init(){return this;} physical(){throw Error('unexpected write');}}});
    fake('others',{othersWrite:()=>false});
    const noop=()=>{}, Recorder=load('kit/record').Recorder,theme=load('kit/themes').theme;
    const later=global.setTimeout,repeat=global.setInterval,queue=[];
    global.setTimeout=(f,ms)=>{if(!ms)queue.push(f);};
    global.setInterval=noop;
    try{
        load('app');
        await def.start({log:quiet,dataDir:dir,theme,settings:{get:k=>k==='syncStart',onChange:noop},
            signals:{watch:async()=>({})},canvas:(w,h)=>new Recorder(w,h),
            ui:{onVisible:noop,isVisible:()=>true,image:(key,rec)=>{frame=rec;}}});
        const draw=()=>{while(queue.length)queue.shift()();};
        const press=key=>{const item=frame.targets.find(t=>t.key===key);assert(item,key);item.run();draw();};
        draw();
        press('view:presets');
        assert.deepStrictEqual(read(),before);
        assert(!frame.targets.find(t=>t.key==='presetSave'));
        pairs.forEach((pair,i)=>{
            press('cabin:'+i);
            const data=read();
            checkLook(data.shared.base, lights, pair);
            assert.deepStrictEqual(data.shared.presets,before.shared.presets);
            assert.deepStrictEqual(data.shared.modes,before.shared.modes);
            assert.deepStrictEqual(data.shared.base.power,before.shared.base.power);
            assert.deepStrictEqual(data.profiles,before.profiles);
        });
        press('presetUse:7');
        checkLook(read().shared.base,lights,['#00ffa0','#ff00ff']);
        press('view:look');
        press('edit:sport');
        press('view:presets');
        press('cabin:1');
        checkLook(read().shared.modes.sport,lights,pairs[1],before.shared.modes.sport.color.bright);
        assert.deepStrictEqual(read().shared.base,before.shared.base);
        assert.deepStrictEqual(L.createLooks({file,log:quiet}).set('shared').presets,before.shared.presets);
    }finally{
        global.setTimeout=later;global.setInterval=repeat;
        [file,known].forEach(name=>fs.unlinkSync(name));fs.rmdirSync(dir);
    }
    console.log('Ambient: three 19-light schemes, original look, eight slots, modes, profile, paired front writes passed');
}
exercise().catch(e=>{console.error(e.stack);process.exitCode=1;});
