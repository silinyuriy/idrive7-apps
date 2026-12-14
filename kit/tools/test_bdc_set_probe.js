'use strict';
const assert=require('assert'),P=require('../../apps/silin_cabin_diag/bdc_set_probe');
const r=v=>[0x62,0xE4,0xB4,v].concat(new Array(17).fill(0));
assert.deepStrictEqual(P.decode(r(0)),{status:'valid',value:'00'});
assert.deepStrictEqual(P.decode(r(1)),{status:'valid',value:'01'});
assert.strictEqual(P.decode(r(0xFD)).status,'not-coded');
assert.strictEqual(P.decode(r(0xFF)).status,'invalid');
assert.strictEqual(P.decode(r(2)).status,'unknown');
assert.strictEqual(P.decode(r(1).slice(0,-1)).status,'unexpected');
assert.strictEqual(P.decode([0x7F,0x22,0x31]).nrc,'31');
assert.strictEqual(P.identify([0x62,0xF1,0x50,0x0F,0x26,0x80]),'0F2680');
async function run(){
    let now=1000,closed=0,calls=[],events=[],entry={},q=[0,1,1,0,1,0,1,0],ident=[0x62,0xF1,0x50,0x0F,0x26,0x80];
    const make=()=>P.startSetProbe((k,v)=>events.push([k,v]),entry,{now:()=>now,live:()=>true,linkFactory(){
        return {link:{ready:true,available:true,async init(){},async read(ecu,did){calls.push([ecu,did]);assert.strictEqual(ecu,P.ECU);return did===P.INDEX?ident:Array.isArray(q[0])?q.shift():r(q.shift());}},close(){closed++;}};
    }});
    let p=make();
    async function step(){await p.poll();now+=P.INTERVAL;}
    for(let i=0;i<10;i++)await step();
    assert.strictEqual(entry.presses,3);assert.strictEqual(entry.releases,3);assert.strictEqual(entry.samples,8);
    assert.deepStrictEqual(calls.map(x=>x[1]),[P.INDEX].concat(new Array(8).fill(P.DID)));
    p.stop();await step();assert.strictEqual(calls.length,9);assert.strictEqual(closed,1);
    entry={};calls=[];ident=[0x62,0xF1,0x50,0x0F,0x20,0x50];p=make();
    await step();await step();await step();assert.strictEqual(entry.status,'unavailable');assert.deepStrictEqual(calls,[[P.ECU,P.INDEX]]);
    entry={};calls=[];ident=[0x7F,0x22,0x22];p=make();
    await step();await step();await step();
    assert.strictEqual(entry.identityNrc,'22');assert.strictEqual(entry.setNrc,undefined);
    assert.deepStrictEqual(calls,[[P.ECU,P.INDEX]]);
    entry={};calls=[];ident=[0x62,0xF1,0x50,0x0F,0x26,0x80];q=[[0x7F,0x22,0x31]];p=make();
    await step();await step();await step();
    assert.strictEqual(entry.identityNrc,undefined);assert.strictEqual(entry.setNrc,'31');
    assert.deepStrictEqual(calls,[[P.ECU,P.INDEX],[P.ECU,P.DID]]);
    entry={};calls=[];ident=[0x62,0xF1,0x50,0x0F,0x26,0x80];q=[1,0,0xFF,1,0,1];p=make();
    for(let i=0;i<8;i++)await step();
    assert.strictEqual(entry.presses,1,'no synthetic press on initial held or invalid gap');
    now+=P.WINDOW;await step();assert.strictEqual(entry.end,'time-limit');
    // Exercise the guard itself with a mocked native transport; a stopped
    // session cannot issue even a delayed retry through the ReadOnlyDiag proxy.
    const vm=require('vm'),fs=require('fs'),path=require('path');
    let guard,actual=[],shutdowns=0,allowed=true;
    const proxy={shutdown(){shutdowns++;return Promise.resolve();}};
    const file=path.join(__dirname,'../../apps/silin_cabin_diag/bdc_set_probe.js');
    const ctx={module:{exports:{}},Buffer,Uint8Array,Date,require(n){
        assert.strictEqual(n,'./kit/readonly-diag');
        return {ReadOnlyDiag:class{constructor(g){guard=g;}cancel(){}}};
    }};
    vm.runInNewContext(fs.readFileSync(file,'utf8'),ctx);
    const guarded=ctx.module.exports.guardedLink({proxy:async()=>proxy,call(q,n,a){actual.push(a.serviceID);return Promise.resolve('NO_ERROR');}}, {},()=>allowed);
    const pxy=await guard.proxy('com.harman.infotainment.systemfunctions.tasu.tasu.InternalTasu','SystemFunctionsInternalTasuInst1');
    const read={targetAddress:0x40,sourceAddress:0xF2,serviceID:0x22,subroutineID:0,udsDataLength:2,udsData:Buffer.from([0xE4,0xB4])};
    await guard.call(pxy,'sendTasuRequest',read,500);
    for(const patch of [{serviceID:0x2E},{targetAddress:0x29},{udsData:Buffer.from([0x11,0x22])}])assert.throws(()=>guard.call(pxy,'sendTasuRequest',Object.assign({},read,patch),500));
    allowed=false;assert.throws(()=>guard.call(pxy,'sendTasuRequest',read,500));
    guarded.close();await Promise.resolve();assert.strictEqual(shutdowns,1);assert.deepStrictEqual(actual,[0x22]);
    allowed=true;
    const single=ctx.module.exports.orderLink({proxy:async()=>proxy,call(q,n,a){actual.push(a.targetAddress);return Promise.resolve('NO_ERROR');}}, {},()=>allowed);
    const gateway=await guard.proxy('com.harman.infotainment.systemfunctions.tasu.tasu.InternalTasu','SystemFunctionsInternalTasuInst1');
    const order=Object.assign({},read,{targetAddress:0x10,udsData:Buffer.from([0x3f,0x06])});
    for(const patch of [{serviceID:0x2e},{targetAddress:0x40},{udsData:read.udsData},{udsDataLength:3},{sourceAddress:0xf1}])
        assert.throws(()=>guard.call(gateway,'sendTasuRequest',Object.assign({},order,patch),500));
    await guard.call(gateway,'sendTasuRequest',order,500);
    assert.throws(()=>guard.call(gateway,'sendTasuRequest',order,500));
    single.close();assert.deepStrictEqual(actual,[0x22,0x10]);
    console.log('BDC SET: exact ID and length, three press/release cycles, invalid and initial state, identity mismatch, stop and deadline passed');
}
run().catch(e=>{console.error(e.stack);process.exitCode=1;});
