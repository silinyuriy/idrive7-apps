'use strict';
const assert=require('assert'),C=require('./core');
const a=require('../fixtures/ambient_sync_trace_20261208.json'),b=require('./fixtures/trace-20261209.json');
const x=C.audit(a),y=C.audit(b);
assert.strictEqual(x.commands,39);assert.strictEqual(y.commands,39);
assert.strictEqual(x.medianMs,201);assert.strictEqual(y.medianMs,202);
assert.deepStrictEqual(x.first,{count:19,busyMs:4009,gapsMs:55,elapsedMs:4064,ackSpreadMs:3872});
assert.deepStrictEqual(y.first,{count:19,busyMs:4004,gapsMs:83,elapsedMs:4087,ackSpreadMs:3887});
assert.strictEqual(y.finalAckMs,10085);
const now=10000,cap={exclusiveOwner:true,rgbReadbackComparable:true};
const current=x.rows.map(l=>Object.assign({},l,{owned:true,fault:false,observedAt:now,validUntil:now+20000}));
// This health and ownership is a TEST assumption, not derived from ACK.
const target=x.rows.map(l=>Object.assign({},l,{rgb:l.rgb[0]?[254,0,0]:l.rgb.slice()}));
assert.strictEqual(C.plan(x.rows,current,now,cap).length,0);
assert.strictEqual(C.plan(target,current,now,cap).length,7);
assert.strictEqual(C.plan(x.rows.map(l=>Object.assign({},l,{rgb:[1,2,3]})),current,now,cap).length,19);
for(const [field,val] of [['owned',false],['fault',true],['observedAt',now-1001],['validUntil',now],['rgb',[255,0,0]]]){
    const bad=current.map(l=>Object.assign({},l));bad[0][field]=val;
    assert.throws(()=>C.plan(target,bad,now,cap));
}
assert.throws(()=>C.plan(target,current,now,{}));
assert.throws(()=>C.plan(target,current.slice(1),now,cap));
const s=new C.SerialPlan();assert.strictEqual(s.load(target,current,now,cap),7);
const first=s.next();assert(first);assert.strictEqual(s.next(),null);
s.invalidate();assert.strictEqual(s.next(),null);assert.throws(()=>s.load(target,current,now,cap));
s.complete(first,true);assert.strictEqual(s.state,'fresh-readback-required');assert.strictEqual(s.next(),null);
s.load(target,current,now,cap);s.complete(s.next(),false);assert.strictEqual(s.state,'fresh-readback-required');
s.load(target,current,now,cap);let count=0,t;while((t=s.next())){count++;s.complete(t,true);}
assert.strictEqual(count,7);assert.strictEqual(s.state,'verify-readback');
const corrupt=JSON.parse(JSON.stringify(b));corrupt.requests[2][0]=corrupt.requests[1][1]-1;assert.throws(()=>C.audit(corrupt));
const observed=require('../fixtures/ambient_sync_map_20261209_2027.json');
const flagged=observed.records.map(([nad,h])=>{const v=Array.from(Buffer.from(h,'hex'));return {bus:0,nad,loc:v[0],rgb:[v[3],v[2],v[1]],bright:v[4],fault:v.slice(6).some(Boolean),owned:true,observedAt:now,validUntil:now+1000};});
assert.strictEqual(flagged.filter(l=>l.fault).length,10);assert.throws(()=>C.plan(target,flagged,now,cap));
console.log(JSON.stringify({capture1:{median:x.medianMs,first:x.first},capture2:{median:y.medianMs,first:y.first},hostOnly:true},null,2));
console.log('PASS: independent host core, trace timing, delta plan, invalidation, one outstanding, readback required, real fault rejection');
