'use strict';
/* Passive evidence checker for the stock brightness shutter experiment.
 * No BMW SDK, network, UDS, settings writes or vehicle control.
 * Input: BMW Diagnostics palette recording JSON, with or without a favourite.
 * Never equate transport ACK or an OEM brightness field with light output. */
const M=require('./ambient_sync_model');
const {FIELD,summarize}=require('../../apps/silin_cabin_diag/palette');
const eventData=e=>{try{return typeof e[2]==='string'?JSON.parse(e[2]):e[2];}catch(_){return null;}};
const int=(v,lo,hi)=>Number.isInteger(v)&&v>=lo&&v<=hi;
function inspect(rec){
    if(!rec||rec.mode!=='palette'||!Array.isArray(rec.events)||!Number.isSafeInteger(rec.startedAt))throw Error('not a palette recording');
    const events=rec.events.filter(Array.isArray);
    const palette=summarize(events);
    const {brightnessTransitions}=palette;
    const readings=[];
    for(const e of events){
        if(!Array.isArray(e)||!int(e[0],0,300000)||e[1]!=='ambient.statusAmbientLightInteriorColour')continue;
        const v=eventData(e);
        if(!v||!int(v[FIELD],0,254))continue;
        const state=[v.statusMenuAmbientePanoramicRoofInteriorLighting,v.statusModeAmbientePanoramicRoofInteriorLighting,
            v.statusHueInteriorLighting,v.statusHueValueLayer1IndividualGroup,v.statusHueValueLayer2IndividualGroup,v.statusHueValueLayer3IndividualGroup];
        if(state.some(x=>x===undefined))continue;
        const row={at:e[0],brightness:v[FIELD],state:JSON.stringify(state)};
        const last=readings[readings.length-1];
        if(!last||last.brightness!==row.brightness||last.state!==row.state)readings.push(row);
    }
    const favs=events.filter(e=>e[1]==='ambient.trace.favourite').map(eventData).filter(v=>v&&Number.isSafeInteger(v.sourceAt)&&Array.isArray(v.values));
    // A missing favourite in an active trace must not turn it into a stock-only test.
    const activeTrace=events.some(e=>/^ambient\.trace\.(?!connection$)/.test(e[1]));
    if(!activeTrace&&palette.count){
        const complete=rec.phase==='finished' && ['user-stop','time-limit'].includes(rec.end) && !rec.limit && !palette.gap;
        return {status:complete?'stock-colours':'incomplete-stock-colours',palette,
            brightnessTransitions,opticalSyncProven:false};
    }
    if(favs.length!==1)return {status:'not-one-favourite',palette,brightnessTransitions,opticalSyncProven:false};
    const fav=favs[0],chosen=fav.sourceAt-rec.startedAt,cycle=fav.cycle;
    const reqs=new Map(),acks=new Map(),issues=[];
    if(palette.gap)issues.push('status-gap');
    for(const e of events){
        if(e[1]==='ambient.trace.gap')issues.push('trace-gap');
        if(e[1]!=='ambient.trace.request'&&e[1]!=='ambient.trace.response')continue;
        const v=eventData(e);
        if(!v||v.cycle!==cycle||!Array.isArray(v.values)||!Number.isSafeInteger(v.sourceAt))continue;
        if(e[1]==='ambient.trace.request'){
            const q=v.values,nad=q[2],loc=q[9];
            if(q[0]!==64||q[1]!==0||!int(nad,0,19))issues.push('unexpected-address');
            if(nad>0&&(q[3]!==1||q[4]!==100||!Array.isArray(loc)||loc.length!==1||loc[0]!==M.LOCS[nad-1]))issues.push('unexpected-module');
            if(reqs.has(v.sequence))issues.push('duplicate-request');
            reqs.set(v.sequence,{nad,at:v.sourceAt-rec.startedAt,values:q});
        }else{
            if(acks.has(v.values[0]))issues.push('duplicate-ack');
            acks.set(v.values[0],{at:v.sourceAt-rec.startedAt,ok:v.values[2]==='ack'});
        }
    }
    const rows=[...reqs.entries()].map(([id,q])=>({q,a:acks.get(id)}));
    const individual=rows.filter(r=>r.q.nad>0);
    const counts=new Map();
    for(const r of individual){
        if(!r.a||!r.a.ok||r.a.at<r.q.at)issues.push('unconfirmed-write');
        else counts.set(r.q.nad,(counts.get(r.q.nad)||0)+1);
    }
    if(rec.phase!=='finished'||rec.end!=='user-stop'||rec.limit)issues.push('incomplete-capture');
    if(individual.length!==38||counts.size!==19||[...counts.values()].some(n=>n!==2))issues.push('incomplete-two-passes');
    if(rows.length!==39||rows.filter(r=>r.q.nad===0).length!==1||rows.some(r=>!r.a||!r.a.ok))issues.push('unconfirmed-sequence');
    const end=individual.reduce((max,r)=>Math.max(max,r.a?r.a.at:0),chosen);
    const low=readings.filter(r=>r.at<=chosen).slice(-1)[0];
    const restore=readings.find(r=>r.at>end&&low&&r.brightness>low.brightness);
    const mid=readings.filter(r=>r.at>chosen&&r.at<=end);
    const stable=low&&mid.every(r=>r.brightness===low.brightness&&r.state===low.state);
    const unchanged=restore&&low&&restore.state===low.state;
    const status=issues.length?'incomplete-evidence':!low?'brightness-unavailable':
        !restore?'no-brightness-restore-observed':!stable||!unchanged?'confounded-brightness-test':'ready-for-video-review';
    return {status,issues:[...new Set(issues)],favouriteSlot:fav.values[0],profile:fav.values[2],modules:counts.size,
        acknowledged:individual.filter(r=>r.a&&r.a.ok).length,chosenMs:chosen,confirmedMs:end,
        beforeBrightness:low?low.brightness:null,restoreBrightness:restore?restore.brightness:null,
        restoreMs:restore?restore.at:null,palette,brightnessTransitions,
        opticalSyncProven:false};
}
if(require.main===module){
    const fs=require('fs');
    if(process.argv.length!==3){console.error('Usage: node kit/tools/ambient_sync_evidence.js recording.json');process.exitCode=2;}
    else {try{console.log(JSON.stringify(inspect(JSON.parse(fs.readFileSync(process.argv[2],'utf8'))),null,2));}catch(e){console.error(e.message);process.exitCode=1;}}
}
module.exports={inspect,FIELD};
