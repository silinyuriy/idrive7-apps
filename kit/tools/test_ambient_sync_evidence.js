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
