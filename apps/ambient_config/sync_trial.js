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
const WINDOW_MS=45000,STAGE_MAX_MS=14000,VIEW_MS=2500;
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
function topologyReason(ls){
    if(!Array.isArray(ls)||ls.length!==19)return 'inventory-count';
    for(let i=0;i<LOCS.length;i++){
        const found=ls.filter(l=>l&&l.nad===i+1);
        if(found.length!==1||found[0].bus!==0||found[0].loc!==LOCS[i]||found[0].blind)return 'inventory-address';
    }
    return null;
}
function exactMap(ls){return !topologyReason(ls)&&ls.every(l=>l.fault===false);}
// The ordinary colour writer can keep an earlier inventory on a silent bus;
// its cached fault flags are not a fresh health observation. Never use that
// cache to select targets for this experiment. Read and verify the actual
// BDC map before the first write, then again at every verification barrier.
function inspectMap(raw,observeFaults){
    const r=bytes(raw),bad=reason=>({reason,lamps:null});
    if(!r.length)return bad('readback-no-answer');
    if(r[0]===0x7f)return bad('readback-refused');
    if(!positive(r,0x22,READ))return bad('readback-unexpected');
    // 26 ten-byte NAD records, optionally followed by auto-addressing method.
    if(r.length!==263&&r.length!==264)return bad('readback-length');
    const lamps=Lin.parseStatus(0,r,'0F2680');
    const topology=topologyReason(lamps);
    if(topology)return bad(topology);
    // Never equate 07 with healthy. Preserve all four raw fault bytes
    // when evaluating the restricted, single healthy console module probe.
    // Unknown or active white entry lighting always blocks.
    if(!observeFaults&&!exactMap(lamps))return bad('inventory-fault');
    for(const l of lamps){
        const at=3+(l.nad-1)*10;
        if(l.loc>=1&&l.loc<=4&&r[at+5]!==0)return bad('white-light-active');
        l.faultBytes=r.slice(at+6,at+10);
    }
    return {reason:null,lamps};
}
function readMap(raw){return inspectMap(raw).lamps;}
// Two measured 9 December inventories show that the paired 07 statuses
// can clear independently (13 flagged, later 10; NAD3/6/9 cleared).
// The historically observed address set is an upper bound, not a required
// exact fault pattern. This predicate is ONLY for the isolated NAD14
// reference experiment; it does not certify the other lamps as healthy.
// Every unknown/new fault tuple or nonzero status on another address
// still blocks. exactMap remains the mandatory full-group health gate.
const FLAGGED=Object.freeze([1,2,3,4,5,6,7,8,9,10,11,13,19]);
function observed07(ls){
    return !topologyReason(ls)&&ls.some(l=>l.fault===true)&&ls.every(l=>{
        const b=l.faultBytes;
        if(!Array.isArray(b)||b.length!==4)return false;
        if(l.fault===false)return b.every(v=>v===0);
        return l.fault===true&&FLAGGED.indexOf(l.nad)>=0&&
            b[0]===7&&b[1]===0&&b[2]===7&&b[3]===0;
    });
}
function moduleMatches(lamps,expected,bright){
    if(topologyReason(lamps))return false;
    const l=lamps.find(x=>x.nad===expected.nad);
    return !!l&&l.fault===false&&l.loc===expected.loc&&l.bright===bright&&eqRgb(l.rgb,expected.rgb);
}
// Same-brightness comparison: the DA5F response is a reported LED output,
// not a guaranteed copy of the input bytes. A and B must be distinct actual
// readbacks at 10%, not just distinct requests. No calibration tolerance or
// inferred RGB conversion is used. Only NAD14, never an extra target.
function consoleSample(lamps,bright){
    if(!observed07(lamps)&&!exactMap(lamps))return {reason:'inventory-fault'};
    const l=lamps.find(x=>x.nad===14&&x.loc===29);
    if(!l||l.fault!==false||l.bright!==bright||!goodRgb(l.rgb)||l.rgb.some(v=>v===255))
        return {reason:'reference-readback-unverified'};
    return {reason:null,rgb:l.rgb.slice()};
}
const hexByte=n=>Number.isInteger(n)&&n>=0&&n<=255?('0'+n.toString(16)).slice(-2):'xx';
function cacheNotes(ls){
    if(!Array.isArray(ls))return ['sync-cache-invalid'];
    const notes=['sync-cache-count-'+ls.length];
    for(const l of ls.slice(0,52)){
        if(!l||typeof l!=='object'){notes.push('sync-cache-invalid-row');continue;}
        notes.push('sync-cache-b'+hexByte(l.bus)+'-n'+hexByte(l.nad)+'-l'+hexByte(l.loc)+'-f'+(l.fault===true?'1':l.fault===false?'0':'x')+'-blind'+Number(!!l.blind));
    }
    return notes;
}
function readNotes(raw,phase){
    const r=bytes(raw),prefix='sync-map-'+phase;
    const notes=[prefix+'-len'+r.length];
    if(!r.length)return notes;
    if(r[0]===0x7f){notes.push(prefix+'-nrc'+hexByte(r[2]));return notes;}
    if(!positive(r,0x22,READ))return notes;
    for(let i=0;i<26;i++){
        const row=r.slice(3+i*10,3+(i+1)*10);
        if(row.length===10&&row[0]!==255)notes.push(prefix+'-n'+hexByte(i+1)+'-'+row.map(hexByte).join(''));
    }
    return notes;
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
    let status='blocked',phase='preflight',reason='not-ready',restored=true,verified=[];
    const evidence=s=>{if(o.note)try{o.note(s);}catch(e){}};
    const note=(p)=>{phase=p;log.info('ambient sync trial: '+p);evidence('sync-'+p);};
    const fail=r=>{throw Error(r);};
    const live=()=>o.live()&&now()>=started&&now()-started<=WINDOW_MS;
    const check=()=>{if(!live())fail('cancelled');};
    const diag=async(s,d,initial)=>{
        check();
        // The normal discovery uses a 15 s pending allowance for this
        // read-only LIN poll. Allow the initial inventory the same time,
        // before any override exists; subsequent barriers keep the old
        // short limit so the staged/revealed TTL is not overrun.
        const raw=await o.diag.physical(BDC,s,d.slice(),initial?15000:3500,
            u=>positive(u,s,d)||(u[0]===0x7F&&u[1]===s),
            {maxRetries:0,callTimeoutMs:1500,pendingTimeoutMs:initial?15000:3000,hardTimeoutMs:initial?15500:3800});
        check();return bytes(raw);
    };
    const get=async(label,initial,observeFaults)=>{
        const raw=await diag(0x22,READ,initial);
        readNotes(raw,label).forEach(evidence);
        const got=inspectMap(raw,observeFaults);
        if(got.reason)fail(got.reason);
        return got.lamps;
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
        if(!sceneOk(o.scene)||!o.live())fail('not-ready');
        cacheNotes(o.known).forEach(evidence);
        check();note('identity');
        const id=await diag(0x22,ID);
        if(!positive(id,0x22,ID)||id.length<6||id[3]!==15||id[4]!==38||id[5]!==128)fail('unsupported-bdc');
        note('inventory');
        let ls=await get('initial',true,true);
        // Fresh, exact healthy LIN1 inventory is authoritative for writes.
        // If a second bus or a blind address is known, do not claim a
        // complete 19-module vehicle inventory or run a group experiment.
        if(Array.isArray(o.known)&&o.known.some(l=>!l||l.bus!==0||l.blind))fail('other-bus-known');
        let probeOnly=false;
        if(!exactMap(ls)){
            // The observed paired 07 may clear independently. Count the
            // flagged modules at each read; reject every unrecognized fault.
            if(!observed07(ls))fail('inventory-fault');
            evidence('sync-07-initial-count-'+ls.filter(l=>l.fault).length);
            note('repeat-inventory');
            await sleep(1000);check();
            ls=await get('repeat',true,true);
            if(!exactMap(ls)){
                if(!observed07(ls))fail('inventory-fault');
                probeOnly=true;
                evidence('sync-07-repeat-count-'+ls.filter(l=>l.fault).length);
                evidence('sync-group-blocked-persistent-07');
            }
        }
        verified=ls;
        const want=ls.map(l=>{
            const part=Profiles.partOf(o.scene,l);
            if(part!=='upper'&&part!=='lower')fail('inventory-profile');
            return Object.assign({},l,{rgb:exact(o.scene[part].rgb)});
        });
        const tray=ls.find(l=>l.loc===0x1d);
        if(!tray||tray.nad!==14||tray.fault!==false)fail('no-console-probe');
        // Restricted console experiment: the real 9 December test returned
        // [11,24,28] after staging [17,39,71] and asking for 10%. We cannot
        // tell if FF changed the colour or the LED readback is transformed.
        // Establish two references by direct writes at the SAME brightness,
        // verify the dark stage, and compare the FF result against A.
        // Regardless of the result, there is no promotion to group ON.
        const probeRgb=eqRgb(tray.rgb,[17,39,71])?[41,73,19]:[17,39,71];
        if(probeOnly){
            const otherRgb=eqRgb(probeRgb,[17,39,71])?[41,73,19]:[17,39,71];
            const sample=async(label,bright)=>{
                const got=consoleSample(await get(label,false,true),bright);
                if(got.reason)fail(got.reason);
                return got.rgb;
            };
            note('reference-a');
            await write(Lin.writeFrame(0,tray.nad,probeRgb,10,STAGE_S),[tray]);
            const a=await sample('ref-a',10);
            note('reference-b');
            await write(Lin.writeFrame(0,tray.nad,otherRgb,10,STAGE_S),[tray]);
            const b=await sample('ref-b',10);
            if(eqRgb(a,b)||a.every(v=>v===0)||b.every(v=>v===0))fail('reference-not-distinct');
            note('probe-dark');
            await write(Lin.writeFrame(0,tray.nad,probeRgb,0,STAGE_S),[tray]);
            await sample('ref-dark',0);
            note('probe');
            await write(brightnessOnly(tray.nad,10,STAGE_S),[tray]);
            const actual=await sample('probe',10);
            if(!eqRgb(actual,a))fail('sentinel-reference-mismatch');
            status='probe-only';reason='group-health-unconfirmed';
            evidence('sync-probe-only-reference-ok');
        }else{
        // Full path retains every previous exact RGB and health barrier.
        note('probe');
        await write(Lin.writeFrame(0,tray.nad,probeRgb,0,STAGE_S),[tray]);
        await write(brightnessOnly(tray.nad,10,STAGE_S),[tray]);
        const probed=await get('probe',false,false);
        const expectedTray=Object.assign({},tray,{rgb:probeRgb});
        if(!matches(probed,[expectedTray],10))fail('sentinel-unverified');
        note('stage');
        const stageAt=now();
        // Keep the entire batch serial. Tray first to extinguish the probe.
        const order=[want.find(l=>l.nad===tray.nad)].concat(want.filter(l=>l.nad!==tray.nad));
        for(const l of order)await write(Lin.writeFrame(0,l.nad,l.rgb,0,STAGE_S),[l]);
        note('verify-dark');
        const prepared=await get('dark',false);
        if(!matches(prepared,want,0)||now()-stageAt>STAGE_MAX_MS)fail('dark-stage-unverified');
        check();note('reveal');
        // Only here, after the exact fresh inventory and single-module proof.
        // Broadcast ON is never part of ordinary favourites or renewals.
        await write(brightnessOnly(0,o.scene.upper.bright,REVEAL_S),want);
        note('verify-reveal');
        if(!matches(await get('reveal',false),want,o.scene.upper.bright))fail('reveal-unverified');
        status='verified-readback';reason='optical-test-required';note('readback-ok');
        const until=now()+VIEW_MS;
        while(now()<until&&live())await sleep(Math.min(100,until-now()));
        if(!live()){status='cancelled';reason='cancelled';}
        }
    }catch(e){reason=String(e&&e.message||'error');status=reason==='cancelled'?'cancelled':touched.size?'failed':'blocked';log.warn('ambient sync trial: '+phase+' '+reason);}
    finally{
        if(touched.size){
            // Only release the trial's own override. Existing carColour uses
            // the same bus-wide OFF when several individual lights are owned.
            const nad=touched.size===1?[...touched][0]:0,frame=Lin.releaseFrame(0,nad);
            note('restore');
            const observation=o.trace?o.trace.request({frame,lights:verified.filter(l=>touched.has(l.nad))},BDC):null;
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
module.exports={run,sceneOk,topologyReason,exactMap,inspectMap,readMap,observed07,moduleMatches,consoleSample,cacheNotes,readNotes,matches,brightnessOnly,safeDoors,safeIndicators,indicatorState,LOCS,STAGE_S,REVEAL_S};
