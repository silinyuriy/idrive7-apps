'use strict';
// Host-only: replay the measured RGB command/ACK sequence, never a vehicle adapter.
// A positive BDC ACK is not evidence that an LED physically changed.
const assert=require('assert');
const M=require('./ambient_sync_model');
const T=require('./fixtures/ambient_sync_trace_20261208.json');
function replay(trace){
    const q=trace.requests, n=M.LOCS.length;
    assert.strictEqual(q.length,1+2*n);
    const reset=q[0], first=q.slice(1,n+1), second=q.slice(n+1);
    assert.deepStrictEqual(reset.slice(2,8),[0,0,0,0,[0,0,0],M.LOCS.slice()]);
    for(let i=0;i<q.length;i++){
        const r=q[i];assert(r[1]>=r[0]&&r[8]==='ack');
        if(i)assert(r[0]>=q[i-1][1],'transport was serial');
    }
    const seen=new Set(), expected=[];
    first.forEach((r,i)=>{
        const [send,ack,bus,nad,on,bright,rgb,loc]=r;
        assert.strictEqual(bus,0);assert.strictEqual(on,1);assert.strictEqual(bright,100);
        assert.strictEqual(nad>=1&&nad<=n,true);assert(!seen.has(nad));seen.add(nad);
        assert.deepStrictEqual(loc,[M.LOCS[nad-1]]);
        assert.deepStrictEqual(second[i].slice(2),r.slice(2),'repeat must target same module and RGB');
        assert([[254,179,0],[0,0,254]].some(c=>c.every((v,k)=>rgb[k]===v)));
        // Ownership and fault status below are TEST assumptions; not certified by ACK.
        expected.push({bus,nad,loc:loc[0],owned:true,fault:false,rgb:rgb.slice(),bright});
    });
    const firstBusy=first.reduce((s,r)=>s+r[1]-r[0],0);
    const gaps=first[first.length-1][1]-first[0][0]-firstBusy;
    return {expected,firstBusy,gaps,firstAckMs:first[0][1],lastAckMs:first[n-1][1],
        finalAckMs:q[q.length-1][1],firstAckSpreadMs:first[n-1][1]-first[0][1]};
}
const data=replay(T);
if(require.main===module){
    assert.strictEqual(data.expected.length,19);
    assert.strictEqual(data.firstBusy,4009);
    assert.strictEqual(data.gaps,55);
    assert.strictEqual(data.firstAckSpreadMs,3872);
    assert.strictEqual(data.lastAckMs,4852);
    assert.strictEqual(data.finalAckMs,9527);
    console.log('Real trace replay: 39 serial acknowledged commands; first RGB pass busy '+data.firstBusy+' ms, gaps '+data.gaps+' ms, ACK spread '+data.firstAckSpreadMs+' ms. No optical timing inferred.');
}
module.exports={replay,data};
