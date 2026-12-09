'use strict';
/* Manual, stationary, short-lived synchronization experiment for the EXACT
 * BDC_G05 / 19-module inventory in the owner's 2026-12-08 trace. No coding,
 * no exterior lighting, no new DID, no permanent changes. FF is a proposed
 * RGB "no change" sentinel from upstream lin.js, not yet verified on this
 * car. Never try the group ON until an addressed tray probe and fresh dark
 * readback prove the necessary prerequisites. The result is register-level
 * evidence, NOT proof of simultaneous physical illumination. */
const Lin=require('./lin'),Profiles=require('./profiles');
const LOCS=Object.freeze([15,13,12,18,17,16,8,6,5,11,10,9,1,29,23,21,22,19,3]);
const BDC=0x40,ID=[0xF1,0x50],READ=[0xDA,0x5F],STAGE_S=20,REVEAL_S=8;
const WINDOW_MS=28000,STAGE_MAX_MS=14000,VIEW_MS=2500;
const goodRgb=rgb=>Array.isArray(rgb)&&rgb.length===3&&rgb.every(x=>Number.isInteger(x)&&x>=0&&x<=255);
const eqRgb=(a,b)=>a&&b&&a.length===3&&b.every((v,i)=>a[i]===v);
const exact=rgb=>rgb.map(v=>Math.min(v,254));
const bytes=v=>Array.isArray(v)||Buffer.isBuffer(v)||v instanceof Uint8Array?Array.prototype.slice.call(v):[];
const positive=(r,s,d)=>r&&r[0]===s+0x40&&r[1]===d[0]&&r[2]===d[1];
function sceneOk(s){
    return !!s&&s.kind==='solid'&&Profiles.usesAllOtherZones(s)&&s.upper&&s.lower&&
        goodRgb(s.upper.rgb)&&goodRgb(s.lower.rgb)&&!eqRgb(exact(s.upper.rgb),exact(s.lower.rgb))&&
        Number.isInteger(s.upper.bright)&&s.upper.bright>=5&&s.upper.bright<=100&&s.upper.bright===s.lower.bright;
}
function exactMap(ls){
    return Array.isArray(ls)&&ls.length===19&&LOCS.every((loc,i)=>{
        const matches=ls.filter(l=>l&&l.nad===i+1);
        return matches.length===1&&matches[0].bus===0&&matches[0].loc===loc&&!matches[0].blind&&matches[0].fault===false;
    });
}
function readMap(raw){
    const r=bytes(raw);
    // 26 ten-byte NAD records, optionally followed by auto-addressing method.
    if(!positive(r,0x22,READ)||(r.length!==263&&r.length!==264))return null;
    const lamps=Lin.parseStatus(0,r,'0F2680');
    if(!exactMap(lamps))return null;
    // Do not touch the interior ambience while a separate white footwell
    // entry/reading LED is reported on or its status is unfilled.
    for(const l of lamps)if(l.loc>=1&&l.loc<=4&&r[3+(l.nad-1)*10+5]!==0)return null;
    return lamps;
}
function matches(lamps,expected,bright){
    return exactMap(lamps)&&expected.every(e=>{
        const l=lamps.find(x=>x.nad===e.nad);
        return l&&l.loc===e.loc&&l.bright===bright&&eqRgb(l.rgb,e.rgb);
    });
}
function brightnessOnly(nad,bright,secs){
    if(!Number.isInteger(nad)||nad<0||nad>19||!Number.isInteger(bright)||bright<0||bright>100||
        !Number.isInteger(secs)||secs<1||secs>STAGE_S)throw Error('invalid brightness-only frame');
    // Explicit, experimental exception to Lin.writeFrame's normal FE clamp.
    // Same documented DA5E function, no new diagnostic service or DID.
    return Lin.BUSES[0].write.concat([nad,1,bright,255,255,255,secs]);
}
function safeDoors(v){
    return ['statusDoorSwitchDRD','statusDoorSwitchPSD','statusDoorSwitchDRDR','statusDoorSwitchPSDR']
        .every(k=>v&&(v[k]===0||/^(?:GESCHLOSSEN|ZU|[A-Z0-9_]+_(?:GESCHLOSSEN|ZU))$/.test(String(v[k]))));
}
// BodyTypes.ActiveFunctionIndicateDirection and ControlIndicateDirection:
 // BLINKEN_AUS = 0. The native binding can return the name or number.
 // Evidence: asloocod/bmw-mgu-apps-public, 09811db24372ab0b363a108a261ffcde6893a50b,
 // tools/vr-hud-turn/signal.js; ALMSTRA/idv7lol 6ea6e491fab2290e7e73b76d18f685b81f2c819a,
 // apps/idv7lol/signals.js. Only the exact documented OFF is accepted;
 // never infer idle from an unknown, missing, or unfilled enum.
function indicatorState(v){
    const struct=!!v&&typeof v==='object'&&!Array.isArray(v);
    const hasControl=struct&&Object.prototype.hasOwnProperty.call(v,'controlIndicateDirection');
    const active=struct?v.activeFunctionIndicateDirection:v;
    const control=hasControl?v.controlIndicateDirection:undefined;
    return {active,control,hasControl};
}
function safeIndicators(v){
    const s=indicatorState(v),off=x=>x===0||x==='BLINKEN_AUS';
    // Some reports include the requested direction as well. If it is
    // present it must also explicitly be OFF (no start during a transition).
    return off(s.active)&&(!s.hasControl||off(s.control));
}
async function run(o){
    const now=o.now||Date.now,sleep=o.sleep||(ms=>new Promise(r=>setTimeout(r,ms)));
    const started=now(),touched=new Set(),log=o.log||{info(){},warn(){}};
    let status='blocked',phase='preflight',reason='not-ready',restored=true;
    const note=(p)=>{phase=p;log.info('ambient sync trial: '+p);if(o.note)o.note('sync-'+p);};
    const fail=r=>{throw Error(r);};
    const live=()=>o.live()&&now()>=started&&now()-started<=WINDOW_MS;
    const check=()=>{if(!live())fail('cancelled');};
    const diag=async(s,d)=>{
        check();
        const raw=await o.diag.physical(BDC,s,d.slice(),s===0x22?3500:1200,
            u=>positive(u,s,d)||(u[0]===0x7F&&u[1]===s),
            {maxRetries:0,callTimeoutMs:1500,pendingTimeoutMs:3000,hardTimeoutMs:s===0x22?3800:1600});
        check();return bytes(raw);
    };
    const get=async()=>{
        const got=readMap(await diag(0x22,READ));if(!got)fail('inventory-or-readback');return got;
    };
    const write=async(frame,ls)=>{
        check();
        ls.forEach(l=>touched.add(l.nad)); // accepted or uncertain: restore on either
        const observation=o.trace?o.trace.request({frame,lights:ls},BDC):null;
        let reply=null;
        try{
            reply=await o.diag.physical(BDC,0x2e,frame.slice(),1200,
                u=>positive(u,0x2e,frame)||(u[0]===0x7f&&u[1]===0x2e),
                {maxRetries:0,callTimeoutMs:1500,pendingTimeoutMs:1200,hardTimeoutMs:1600});
        }finally{if(o.trace)o.trace.response(observation,reply);}
        if(!positive(reply,0x2e,frame))fail('write-refused');
        check();
    };
    try{
        if(!sceneOk(o.scene)||!exactMap(o.known)||!o.live())fail('not-ready');
        check();note('identity');
        const id=await diag(0x22,ID);
        if(!positive(id,0x22,ID)||id.length<6||id[3]!==15||id[4]!==38||id[5]!==128)fail('unsupported-bdc');
        const ls=await get();
        const want=ls.map(l=>Object.assign({},l,{rgb:exact(o.scene[Profiles.partOf(o.scene,l)].rgb)}));
        const tray=ls.find(l=>l.loc===0x1d);
        if(!tray||tray.nad!==14)fail('no-console-probe');
        // One non-door/non-footwell lamp: set a distinct RGB and then change
        // brightness alone. If FF is interpreted differently, stop here.
        const probeRgb=eqRgb(tray.rgb,[17,39,71])?[41,73,19]:[17,39,71];
        note('probe');
        await write(Lin.writeFrame(0,tray.nad,probeRgb,0,STAGE_S),[tray]);
        await write(brightnessOnly(tray.nad,10,STAGE_S),[tray]);
        const probed=await get();
        if(!matches(probed,[Object.assign({},tray,{rgb:probeRgb})],10))fail('sentinel-unverified');
        note('stage');
        const stageAt=now();
        // Keep the entire batch serial. Tray first to extinguish the probe.
        const order=[want.find(l=>l.nad===tray.nad)].concat(want.filter(l=>l.nad!==tray.nad));
        for(const l of order)await write(Lin.writeFrame(0,l.nad,l.rgb,0,STAGE_S),[l]);
        note('verify-dark');
        const prepared=await get();
        if(!matches(prepared,want,0)||now()-stageAt>STAGE_MAX_MS)fail('dark-stage-unverified');
        check();note('reveal');
        // Only here, after the exact fresh inventory and single-module proof.
        // Broadcast ON is never part of ordinary favourites or renewals.
        await write(brightnessOnly(0,o.scene.upper.bright,REVEAL_S),want);
        note('verify-reveal');
        if(!matches(await get(),want,o.scene.upper.bright))fail('reveal-unverified');
        status='verified-readback';reason='optical-test-required';note('readback-ok');
        const until=now()+VIEW_MS;
        while(now()<until&&live())await sleep(Math.min(100,until-now()));
        if(!live()){status='cancelled';reason='cancelled';}
    }catch(e){reason=String(e&&e.message||'error');status=reason==='cancelled'?'cancelled':touched.size?'failed':'blocked';log.warn('ambient sync trial: '+phase+' '+reason);}
    finally{
        if(touched.size){
            // Only release the trial's own override. Existing carColour uses
            // the same bus-wide OFF when several individual lights are owned.
            const nad=touched.size===1?[...touched][0]:0,frame=Lin.releaseFrame(0,nad);
            note('restore');
            const observation=o.trace?o.trace.request({frame,lights:o.known.filter(l=>touched.has(l.nad))},BDC):null;
            let reply=null;
            try{reply=await o.diag.physical(BDC,0x2e,frame,1200,
                u=>positive(u,0x2e,frame)||(u[0]===0x7f&&u[1]===0x2e),
                {maxRetries:0,callTimeoutMs:1500,pendingTimeoutMs:1200,hardTimeoutMs:1600});}
            catch(e){/* finite module TTL returns ownership if transport lost */}
            finally{if(o.trace)o.trace.response(observation,reply);}
            restored=!!positive(reply,0x2e,frame);
            if(!restored){status='restore-unconfirmed';log.warn('ambient sync trial: restore unconfirmed; finite override timeout');}
        }
        note(status);log.info('ambient sync trial result: '+status+'; '+reason+'; restored='+Number(restored));
    }
    return {status,reason,restored};
}
module.exports={run,sceneOk,exactMap,readMap,matches,brightnessOnly,safeDoors,safeIndicators,indicatorState,LOCS,STAGE_S,REVEAL_S};
