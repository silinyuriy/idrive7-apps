'use strict';
const assert=require('assert'),C=require('../../apps/silin_cabin_diag/catalog'),V=require('../../apps/silin_cabin_diag/voice_capture');
let n=0;
function ok(v,s){assert.ok(v,s);n++;}
const db={interfaces:{[C.PTT_IFACE]:{serviceId:46341,fields:{[C.PTT_FIELD]:{dataRef:'Wrap',getter:{id:4},notifier:{id:32772}}}},
    'de.bmw.infotainment.misc.ComfortFunctionIuK':{serviceId:46354,fields:{ambientLightInteriorColour:{dataRef:'Colour',setter:{id:26}},statusAmbientLightInteriorColour:{dataRef:'Colour',getter:{id:3}}}},
    'de.bmw.body.interiorillumination.AmbientLight':{serviceId:45214,fields:{ambientLightActive:{dataRef:'Bool',getter:{id:3},setter:{id:4}}}}},
    instanceIDs:{[C.PTT_IFACE]:{'1':1}},datatypes:{Wrap:{type:'struct',members:[{name:C.PTT_MEMBER,dataRef:'PTT'}]},PTT:{type:'enum',baseType:'UInt8',items:{PTT_RELEASED:0,PTT_PRESSED:1,PTT_TOUCHED:2,SIGNAL_INVALID:3}},
    Colour:{type:'struct',members:[{name:'controlHueValueLayer1IndividualGroup',dataRef:'UInt8'},{name:'controlHueValueLayer2IndividualGroup',dataRef:'UInt8'}]}}};
const p=C.exactPtt(db);
ok(p.verified&&p.instance==='1','verified catalog only');
ok(p.text.includes('PTT_RELEASED=0')&&p.text.includes('SIGNAL_INVALID=3'),'all four enum values exported in fixture');
ok(p.allowed.includes('PTT_PRESSED'),'only enum names from schema accepted');
ok(C.exactAmbient(db).includes('controlHueValueLayer2IndividualGroup:UInt8'),'full colour wrapper detail');
ok(C.exactAmbient(db).includes('ambientLightActive get=3 notify=- set=4'),'illumination field access');
db.instanceIDs[C.PTT_IFACE].rear=2;ok(C.exactPtt(db).instance===null,'multiple instances not guessed');delete db.instanceIDs[C.PTT_IFACE].rear;
db.interfaces[C.PTT_IFACE].serviceId=1;ok(!C.exactPtt(db).verified,'different service refused');db.interfaces[C.PTT_IFACE].serviceId=46341;
ok(V.scalar({[C.PTT_MEMBER]:'PTT_PRESSED',secret:'private'},p.allowed)==='PTT_PRESSED','only selected scalar');
ok(V.scalar({other:'private'},p.allowed)==='unknown','no other fields read');
ok(V.scalar('random speech',p.allowed)==='unknown','no free text exported');
const tick=()=>new Promise(r=>setImmediate(r));
async function run(){
    let now=1000,handler,phases=[],shutdown=0,nextTimer=0,timers=new Map();
    const opts={now:()=>now,setTimeout(fn,ms){timers.set(++nextTimer,{fn,ms});return nextTimer;},clearTimeout(k){timers.delete(k);}};
    const sig={watch(iface,instance,handlers){ok(iface===C.PTT_IFACE&&instance==='1'&&Object.keys(handlers).join()===C.PTT_FIELD,'only verified read interface');handler=handlers[C.PTT_FIELD];return Promise.resolve({available:true,proxy:{getValue:()=>Promise.resolve({[C.PTT_MEMBER]:'PTT_RELEASED'})},shutdown(){shutdown++;}});}};
    const c=V.capture(sig,p,x=>phases.push(x),opts);await tick();await tick();
    ok(phases.join()==='connecting,recording','ready after setup');
    now+=100;handler({[C.PTT_MEMBER]:'PTT_PRESSED'});handler({[C.PTT_MEMBER]:'PTT_PRESSED'});
    now+=250;handler({[C.PTT_MEMBER]:'PTT_RELEASED'});
    now+=800;handler({[C.PTT_MEMBER]:2});
    const timer=Array.from(timers.values())[0];ok(timer.ms===V.MAX_MS,'bounded capture timer');
    timer.fn();const txt=await c.done;await tick();
    ok(txt.includes('100ms PTT_PRESSED')&&txt.includes('350ms PTT_RELEASED')&&txt.includes('1150ms 2'),'relative transitions retained');
    ok(txt.includes('events=4 overflow=0'),'baseline and distinct transitions');
    ok(shutdown===1&&timers.size===0,'subscription and timeout released');
    handler({[C.PTT_MEMBER]:'PTT_PRESSED'});ok(shutdown===1,'late callback ignored');
    let invoked=false;
    const off=V.capture({watch(){invoked=true;}},null,()=>{},opts);
    ok((await off.done).includes('no-verified-instance')&&!invoked,'unknown catalog no subscription');
    let resolve;const slow=V.capture({watch(){return new Promise(r=>{resolve=r;});}},p,()=>{},opts);await tick();
    slow.stop('cancelled');await slow.done;resolve({proxy:{},shutdown(){shutdown++;}});await tick();await tick();
    ok(shutdown===2,'late setup after stop is closed');
    console.log('Exact PTT and palette test: '+n+' checks passed (simulated signal only)');
}
run().catch(e=>{console.error(e.stack);process.exitCode=1;});
