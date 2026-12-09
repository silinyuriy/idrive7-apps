'use strict';
const assert=require('assert'),fs=require('fs'),os=require('os'),path=require('path');
const {SyncSession,vehicleReason,ARM_MS}=require('../../apps/ambient_config/sync_session');
const {AmbientTrace}=require('../../apps/ambient_config/diagnostic_trace');
const {read,validRow}=require('../../apps/silin_cabin_diag/ambient_probe');
const ok={panicked:false,stateSeen:true,away:false,speedRaw:0,speedAge:1,gearAvailable:true,gearP:true,doorsAvailable:true,doorsClosed:true,indicatorsAvailable:true,indicatorIdle:true,comfort:false,strobeEnabled:false,strobeRunning:false};
assert.strictEqual(vehicleReason(ok),null);
for(const [field,value,reason] of [
    ['panicked',true,'stop-all'],['stateSeen',false,'vehicle-state-unknown'],['away',true,'vehicle-away'],
    ['speedRaw',null,'speed-unknown'],['speedAge',3001,'speed-unknown'],['speedAge',-1,'speed-unknown'],['speedRaw',1,'speed-nonzero'],
    ['gearAvailable',false,'gear-unknown'],['gearP',false,'gear-not-p'],['doorsAvailable',false,'doors-unknown'],
    ['doorsClosed',false,'doors-not-closed'],['indicatorsAvailable',false,'indicators-unknown'],
    ['indicatorIdle',false,'indicators-not-idle'],['comfort',true,'other-ambient-owner'],['strobeEnabled',true,'strobe-enabled'],
    ['strobeRunning',true,'strobe-running']])assert.strictEqual(vehicleReason(Object.assign({},ok,{[field]:value})),reason);
async function run(){
    let now=1000,fn=null,reason='gear-not-p',writer=null,commands=0,stops=0,normal=0,changed=0,complete;
    const dir=fs.mkdtempSync(path.join(os.tmpdir(),'sync-session-')),file=path.join(dir,'trace.json');
    try{
        const tr=new AmbientTrace({file,now:()=>now});
        const s=new SyncSession({now:()=>now,setTimer:f=>{fn=f;return 1;},clearTimer:()=>{fn=null;},vehicleReason:()=>reason,writerReason:()=>writer,
            sceneOk:x=>!!x,start:()=>{commands++;return new Promise(resolve=>{complete=resolve;});},cancel:()=>{stops++;},
            change:()=>{changed++;},note:(kind,why,begin)=>tr.syncEvent(kind,why,begin)});
        const tap=()=>{if(!s.select(0,true))normal++;};
        tap();assert.strictEqual(normal,1);
        s.arm();assert.strictEqual(s.status,'blocked');assert.strictEqual(s.reason,'gear-not-p');
        tap();tap();assert.strictEqual(normal,1);assert.strictEqual(commands,0);
        tr.syncIndicators({active:'BLINKEN_AUS',control:0,hasControl:true});
        // Existing target format transports complete bounded inventory notes.
        tr.target('sync-map-initial-n01-0f010203640000000000');
        assert(read(file).rows.some(r=>r[4][0]==='sync-map-initial-n01-0f010203640000000000'));
        tr.syncIndicators({active:'private untrusted value',hasControl:false});
        let rows=read(file).rows;
        assert(rows.some(r=>r[4][0]==='sync-ind-active-BLINKEN_AUS'));
        assert(rows.some(r=>r[4][0]==='sync-ind-control-0'));
        assert(rows.some(r=>r[4][0]==='sync-ind-active-unknown'));
        assert(rows.some(r=>r[4][0]==='sync-ind-control-absent'));
        assert(rows.every(validRow));assert(rows.some(r=>r[3]==='target'&&r[4][0]==='sync-ui-arm-blocked-gear-not-p'));
        reason=null;writer='restore-pending';s.arm();assert.strictEqual(s.reason,'restore-pending');
        writer=null;s.arm();assert.strictEqual(s.status,'armed');now+=ARM_MS;fn();assert.strictEqual(s.reason,'expired');
        tap();assert.strictEqual(commands,0);assert.strictEqual(normal,1);
        s.arm();reason='doors-not-closed';tap();assert.strictEqual(s.reason,'doors-not-closed');assert.strictEqual(commands,0);
        reason=null;s.arm();assert(s.select(0,false));assert.strictEqual(s.reason,'unsupported-favourite');
        s.arm();tap();assert.strictEqual(commands,1);assert.strictEqual(s.status,'running');
        s.exit();assert.strictEqual(stops,1);assert.strictEqual(s.status,'running');tap();assert.strictEqual(stops,2);
        complete({status:'failed',reason:'sentinel-unverified',restored:true});await Promise.resolve();
        assert.strictEqual(s.reason,'sentinel-unverified');tap();assert.strictEqual(normal,1);
        s.exit();assert.strictEqual(s.status,'idle');tap();assert.strictEqual(normal,2);
        s.arm();tap();complete({status:'verified-readback',reason:'optical-test-required',restored:true});await Promise.resolve();
        assert.strictEqual(s.status,'verified-readback');tap();assert.strictEqual(normal,2);s.exit();
        assert.strictEqual(commands,2);assert(changed>10);
        rows=read(file).rows;assert(rows.every(validRow));assert(rows.some(r=>r[4][0]==='sync-ui-result-failed-sentinel-unverified'));
        console.log('Ambient sync session: unchanged vehicle gates, precise refusal, expired/blocked/completed selection consumed, explicit exit, Diagnostics-compatible passive trace passed');
    }finally{try{fs.unlinkSync(file);}catch(e){}try{fs.rmdirSync(dir);}catch(e){}}
}
run().catch(e=>{console.error(e.stack);process.exitCode=1;});
