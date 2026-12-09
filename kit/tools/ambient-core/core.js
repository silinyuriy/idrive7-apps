'use strict';
// Independent host-only ambient planning kernel, not a vehicle adapter.
// Copyright (c) 2026 contributors to silinyuriy/idrive7-apps. MIT.
// All requests are symbolic. Never infer optical timing or health from ACK.
const LOCS=Object.freeze([15,13,12,18,17,16,8,6,5,11,10,9,1,29,23,21,22,19,3]);
const N=LOCS.length;
const validRgb=x=>Array.isArray(x)&&x.length===3&&x.every(v=>Number.isInteger(v)&&v>=0&&v<=254);
const validLevel=x=>Number.isInteger(x)&&x>=0&&x<=100;
const same=(a,b)=>a.bright===b.bright&&a.rgb.every((v,i)=>v===b.rgb[i]);
function inventory(rows){
    if(!Array.isArray(rows)||rows.length!==N)throw Error('inventory-count');
    const map=new Map();
    for(const l of rows){
        if(!l||l.bus!==0||!Number.isInteger(l.nad)||l.nad<1||l.nad>N||
            l.loc!==LOCS[l.nad-1]||l.blind||map.has(l.nad))throw Error('inventory-address');
        map.set(l.nad,l);
    }
    return map;
}
function audit(trace){
    if(!trace||!Array.isArray(trace.requests)||trace.requests.length!==1+2*N)throw Error('trace-length');
    const q=trace.requests, first=q.slice(1,N+1), second=q.slice(N+1);
    if(JSON.stringify(q[0].slice(2,8))!==JSON.stringify([0,0,0,0,[0,0,0],LOCS]))throw Error('trace-reset');
    for(let i=0;i<q.length;i++){
        const r=q[i];
        if(!Number.isFinite(r[0])||!Number.isFinite(r[1])||r[0]<0||r[1]<r[0]||
            r[8]!=='ack'||(i&&r[0]<q[i-1][1]))throw Error('trace-unconfirmed-or-overlapping');
    }
    const rows=first.map(r=>({bus:r[2],nad:r[3],loc:r[7][0],rgb:r[6].slice(),bright:r[5]}));
    inventory(rows);
    if(first.some((r,i)=>r[4]!==1||r[7].length!==1||!validRgb(r[6])||!validLevel(r[5])||
        JSON.stringify(r.slice(2))!==JSON.stringify(second[i].slice(2))))throw Error('trace-targets');
    const pass=rs=>{
        const times=rs.map(r=>r[1]-r[0]),busy=times.reduce((a,b)=>a+b,0),
            elapsed=rs[rs.length-1][1]-rs[0][0];
        return {count:rs.length,busyMs:busy,gapsMs:elapsed-busy,elapsedMs:elapsed,
            ackSpreadMs:rs[rs.length-1][1]-rs[0][1]};
    };
    const durations=q.map(r=>r[1]-r[0]).sort((a,b)=>a-b);
    return {rows,commands:q.length,medianMs:durations[Math.floor(durations.length/2)],
        first:pass(first),repeat:pass(second),finalAckMs:q[q.length-1][1]};
}
// Strictly hypothetical planning. The adapter would need to establish
// ownership, freshness and reliable correspondence between desired RGB and
// readback; a positive diagnostic reply alone is NOT sufficient.
// No broadcast, no direct RGB command construction, no automatic writes.
function plan(desired,confirmed,now,cap){
    if(!cap||cap.rgbReadbackComparable!==true||cap.exclusiveOwner!==true||
        !Number.isSafeInteger(now))throw Error('unverified-capability');
    const targets=inventory(desired), live=inventory(confirmed);
    const out=[];
    for(const [nad,t] of targets){
        const c=live.get(nad);
        if(c.fault!==false||c.owned!==true||!validRgb(c.rgb)||!validLevel(c.bright)||
            !Number.isSafeInteger(c.observedAt)||c.observedAt>now||now-c.observedAt>1000||
            !Number.isSafeInteger(c.validUntil)||c.validUntil<=now||
            !validRgb(t.rgb)||!validLevel(t.bright))throw Error('unsafe-or-stale-state');
        if(!same(t,c))out.push(Object.freeze({bus:0,nad,loc:t.loc,rgb:Object.freeze(t.rgb.slice()),bright:t.bright}));
    }
    return out;
}
// Pure single-in-flight state machine. A newer intent or a refusal
// invalidates outstanding assumptions; drain the outstanding transaction
// and request a fresh readback before planning again. This is intentionally
// not hooked up to BDC and supplies no rollback commands.
class SerialPlan{
    constructor(){this.generation=0;this.queue=[];this.inflight=null;this.state='fresh-readback-required';}
    load(desired,confirmed,now,cap){
        if(this.inflight)throw Error('transaction-in-flight');
        const next=plan(desired,confirmed,now,cap);
        this.generation++;this.queue=next.slice();this.state=next.length?'planned':'no-change';
        return this.queue.length;
    }
    next(){
        if(this.inflight||this.state!=='planned')return null;
        const row=this.queue.shift();
        if(!row){this.state='verify-readback';return null;}
        this.inflight=Object.freeze({generation:this.generation,row});
        return this.inflight;
    }
    complete(token,ack){
        if(!this.inflight||token!==this.inflight)throw Error('unexpected-completion');
        this.inflight=null;
        if(token.generation!==this.generation||ack!==true){
            this.queue=[];this.state='fresh-readback-required';return;
        }
        // ACK permits queue progress, not a verified physical colour.
        if(!this.queue.length)this.state='verify-readback';
    }
    invalidate(){this.generation++;this.queue=[];this.state='fresh-readback-required';}
}
module.exports={LOCS,audit,plan,SerialPlan};
