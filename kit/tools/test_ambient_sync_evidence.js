'use strict';
const assert=require('assert'),{inspect,FIELD}=require('./ambient_sync_evidence');
const trace=require('./fixtures/ambient_sync_trace_20261208.json');
const rec=()=>({mode:'palette',phase:'finished',end:'user-stop',limit:false,startedAt:100000,events:[]});
function status(r,ms,b,mode='EIN'){
    r.events.push([ms,'ambient.statusAmbientLightInteriorColour',JSON.stringify({[FIELD]:b,statusMenuAmbientePanoramicRoofInteriorLighting:'FARBAUSWAHL_10',
        statusModeAmbientePanoramicRoofInteriorLighting:mode,statusHueInteriorLighting:0,statusHueValueLayer1IndividualGroup:2,
        statusHueValueLayer2IndividualGroup:255,statusHueValueLayer3IndividualGroup:255})]);
}
function fill(opt){
    opt=opt||{};const r=rec(),t0=10000;
    status(r,100,opt.low===undefined?254:opt.low);
    r.events.push([t0,'ambient.trace.favourite',JSON.stringify({sourceAt:r.startedAt+t0,sequence:1,cycle:3,values:[1,'solid','champagne-indigo-v1',255,179,0,100,0,0,255,100]})]);
    trace.requests.forEach((q,i)=>{
        const id=i*2+2;
        r.events.push([q[0]+t0,'ambient.trace.request',JSON.stringify({sourceAt:r.startedAt+t0+q[0],sequence:id,cycle:3,values:[64,q[2],q[3],q[4],q[5],...q[6],60,q[7]]})]);
        if(i!==opt.missing)r.events.push([q[1]+t0,'ambient.trace.response',JSON.stringify({sourceAt:r.startedAt+t0+q[1],sequence:id+1,cycle:3,values:[id,q[1]-q[0],'ack',null]})]);
    });
    if(opt.restore!==undefined)status(r,20000,opt.restore,opt.mode);
    if(opt.mid)status(r,12000,50);
    r.events.sort((a,b)=>a[0]-b[0]);return r;
}
let v=inspect(fill());assert.strictEqual(v.status,'no-brightness-restore-observed');assert.strictEqual(v.modules,19);assert.strictEqual(v.acknowledged,38);assert.strictEqual(v.opticalSyncProven,false);
v=inspect(fill({low:5,restore:254}));assert.strictEqual(v.status,'ready-for-video-review');assert.strictEqual(v.opticalSyncProven,false);
assert.strictEqual(inspect(fill({low:5,restore:254,mode:'AUS'})).status,'confounded-brightness-test');
assert.strictEqual(inspect(fill({low:5,restore:254,mid:true})).status,'confounded-brightness-test');
assert.strictEqual(inspect(fill({low:5,restore:254,missing:10})).status,'incomplete-evidence');
const g=fill({low:5,restore:254});g.events.push([21000,'ambient.trace.gap','{}']);assert.strictEqual(inspect(g).status,'incomplete-evidence');
console.log('Ambient sync evidence: measured trace replay, baseline-only detection, stable brightness shutter, missing ACK, changed OEM mode, early brightness change and gap rejection passed. Optical confirmation always required.');

// BMW menu changes need no favourite and must never count as brightness
// changes. Use synthetic times, independent of any vehicle or recording ID.
{
    const r=rec(),key='statusMenuAmbientePanoramicRoofInteriorLighting';
    const choose=(code,brightness=254)=>{
        status(r,100+1500*r.events.length,brightness);
        const row=r.events[r.events.length-1],raw=JSON.parse(row[2]);
        raw[key]='FARBAUSWAHL_'+code;
        row[2]=JSON.stringify(raw);
    };
    [3,8,7,10,12,8,3].forEach(code=>choose(code));
    const a=inspect(r);
    assert.strictEqual(a.status,'stock-colours');
    assert.strictEqual(a.opticalSyncProven,false);
    assert.strictEqual(a.brightnessTransitions,0);
    assert.strictEqual(a.palette.count,7);
    assert.strictEqual(a.palette.switches,6);
    assert.strictEqual(a.palette.distinct,5);
    assert.deepStrictEqual(a.palette.sequence.map(q=>q.code),[3,8,7,10,12,8,3]);
    assert.deepStrictEqual(a.palette.sequence.map(q=>q.ms),[100,1600,3100,4600,6100,7600,9100]);
    choose(3,180);choose(3,180);choose(3,255);
    assert.strictEqual(inspect(r).brightnessTransitions,1);
    assert.strictEqual(inspect(r).palette.switches,6);
    r.events.push([16000,'ambient.connection','waiting-provider']);
    r.events.push([16500,'ambient.connection','available']);
    choose(8,145);
    const b=inspect(r);
    assert.strictEqual(b.status,'incomplete-stock-colours');
    assert.strictEqual(b.palette.gap,true);
    assert.strictEqual(b.brightnessTransitions,1);
    assert.strictEqual(b.palette.switches,6);
    assert.strictEqual(b.palette.sequence[7].baseline,true);
    choose(7,150);
    assert.strictEqual(inspect(r).palette.switches,7);
    assert.strictEqual(inspect(r).brightnessTransitions,2);
}
{
    const r=rec();
    r.events=[null,[],[1,'ambient.statusAmbientLightInteriorColour','FARBAUSWAHL_1'],
        [2,'ambient.statusAmbientLightInteriorColour',12],[3,'ambient.statusAmbientLightInteriorColour','FARBAUSWAHL_13'],
        [4,'ambient.statusAmbientLightInteriorUserSetting','FARBAUSWAHL_10']];
    assert.strictEqual(inspect(r).palette.switches,1);
    assert.strictEqual(inspect(r).palette.brightnessSamples,0);
    r.limit=true;
    assert.strictEqual(inspect(r).status,'incomplete-stock-colours');
    r.limit=false;
    r.events.push([5,'ambient.trace.connection','unavailable']);
    assert.strictEqual(inspect(r).status,'stock-colours');
    r.events.push([6,'ambient.trace.request','{}']);
    assert.strictEqual(inspect(r).status,'not-one-favourite');
    r.events.pop();
    r.events.push([7,'ambient.trace.favourite','invalid']);
    assert.strictEqual(inspect(r).status,'not-one-favourite');
    const mixed=fill({low:5,restore:254});
    mixed.events.push([19000,'capture','worker restarted; possible gap']);
    assert.strictEqual(inspect(mixed).status,'incomplete-evidence');
    assert.strictEqual(inspect(fill({low:5,restore:254})).brightnessTransitions,1);
    const modeOnly=fill({restore:254,mode:'AUS'});
    assert.strictEqual(inspect(modeOnly).brightnessTransitions,0);
}
console.log('Stock palette history, gaps, mixed events and independent brightness changes passed.');
