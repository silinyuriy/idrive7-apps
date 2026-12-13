'use strict';
const assert=require('assert');
const {SetStop,canReadStop,decode,identity,GAP_MS}=require('../../apps/ambient_config/set_stop');
const {Strobe}=require('../../apps/ambient_config/strobe');
const ident=[0x62,0xF1,0x50,0x0F,0x26,0x80];
assert(canReadStop(0, 0));
assert(canReadStop(64 * 40, 3000), 'fresh nonzero speed permits only the stop input');
for (const raw of [null, undefined, -1, 0.1, 65535, NaN]) assert(!canReadStop(raw, 0));
for (const age of [-1, 3001, Infinity, NaN]) assert(!canReadStop(0, age));
const sample=v=>[0x62,0xE4,0xB4,v].concat(new Array(17).fill(0));
assert(identity(ident));assert(!identity([0x62,0xF1,0x50,0x0F,0x20,0x50]));
assert.strictEqual(decode(sample(0)),0);assert.strictEqual(decode(sample(1)),1);
for(const r of [null,sample(0xFF),sample(0xFD),sample(1).slice(0,-1),[0x7F,0x22,0x31]])assert.strictEqual(decode(r),null);
function rig(q){
    let t=1000,eligible=true,live=true;const calls=[];
    const diag={async physical(a,s,d,ms,accept,opt){
        assert.strictEqual(a,0x40);assert.strictEqual(s,0x22);assert.strictEqual(opt.maxRetries,0);
        calls.push(d.slice());const r=q.shift();if(r instanceof Error)throw r;
        if(r)assert(accept(r));return r;
    }};
    const p=new SetStop({diag,eligible:()=>eligible,now:()=>t});
    return {p,calls,step:async(ms)=>{const r=await p.poll(()=>live);t+=ms===undefined?GAP_MS:ms;return r;},
        eligible:v=>{eligible=v;},live:v=>{live=v;}};
}
async function run(){
    let r=rig([ident,sample(0),sample(1)]);
    assert.strictEqual(await r.step(),null);assert.strictEqual(await r.step(),null);
    assert.strictEqual(await r.step(),'pressed');assert.strictEqual(await r.step(),null);
    assert.deepStrictEqual(r.calls,[[0xF1,0x50],[0xE4,0xB4],[0xE4,0xB4]]);
    r=rig([ident,sample(1),sample(1),sample(0),sample(1)]);
    for(let i=0;i<4;i++)assert.strictEqual(await r.step(),null);
    assert.strictEqual(await r.step(),'pressed');
    r=rig([ident,sample(0),sample(1)]);await r.step();await r.step(4000);
    assert.strictEqual(await r.step(),null,'a stale released state must not cause a press');
    r=rig([ident,sample(0),sample(1)]);await r.step();await r.step();
    r.eligible(false);assert.strictEqual(await r.step(),null);assert.strictEqual(r.calls.length,2);
    r.eligible(true);assert.strictEqual(await r.step(),null);
    r=rig([[0x62,0xF1,0x50,0x0F,0x20,0x50]]);await r.step();await r.step();assert.strictEqual(r.calls.length,1);
    r=rig([ident,null]);await r.step();assert.strictEqual(await r.step(),'unavailable');
    r=rig([ident,new Error('refused')]);await r.step();assert.strictEqual(await r.step(),'unavailable');
    r=rig([ident]);r.live(false);await r.step();assert.strictEqual(r.calls.length,0);
    // Integration: virtual clock, actual Strobe.start(), mocked transport.
    let now=0,reads=0,traffic=[],active=0;
    const diag={async physical(a,s,d,ms,accept,opt){
        assert.strictEqual(++active,1,'no concurrent diagnostic requests');traffic.push([s,d.slice()]);
        now+=210;let ans;
        if(s===0x22){reads++;ans=d[0]===0xF1?ident:sample(reads>=3?1:0);}
        else if(s===0x10)ans=[0x50,d[0]];
        else if(s===0x2E)ans=[0x6E,d[0],d[1]];
        else throw Error('unexpected service '+s);
        active--;return ans;
    }};
    const log={info(){},warn(){}},p=new SetStop({diag,eligible:()=>canReadStop(64 * 40, 100),now:()=>now,log});
    const s=new Strobe({diag,log,setStop:p,allowed:()=>null,now:()=>now,sleep:ms=>{now+=ms;return Promise.resolve();}});
    const outcomes=[];
    s.on('outcome',(note,source)=>outcomes.push([note,source]));
    s.kind='fn';await s._stopFromSet();
    s.running='sequence';await s._stopFromSet();
    s.kind='other';s.running='strobe';await s._stopFromSet();
    assert.strictEqual(traffic.length,0,'no SET reads while stopped, in another mode or with another output');
    s.running=null;
    s.kind='fn';await s.start({pattern:'both',lights:'high',rate:'fast'});
    assert.strictEqual(s.running,null);assert.strictEqual(reads,3);
    const stopIndex=traffic.findIndex((v,i)=>v[0]===0x22&&v[1][0]===0xE4&&i>traffic.findIndex(x=>x[0]===0x22&&x[1][0]===0xE4));
    assert(stopIndex>=0);
    assert(traffic.slice(stopIndex+1).every(v=>v[0]===0x10&&v[1][0]===1||v[0]===0x2E&&v[1].slice(-2).every(b=>b===0)),'only original cleanup after SET');
    assert.deepStrictEqual(traffic[traffic.length-1],[0x10,[1]]);
    assert(s.restUntil>now,'rest protection preserved');
    assert.deepStrictEqual(outcomes,[['Strobe stopped','set-pressed']]);
    // Missing data must still cause the same fail-safe stop, with its own reason.
    const missing=new Strobe({diag,log,setStop:{begin(){},async poll(){return 'unavailable';}},
        allowed:()=>null,now:()=>now});
    missing.on('outcome',(note,source)=>outcomes.push([note,source]));
    missing.kind='fn';const before=traffic.length;
    await missing.start({pattern:'both'});
    assert.strictEqual(missing.running,null);
    assert.strictEqual(missing.stopSource,'set-unavailable');
    assert.deepStrictEqual(traffic.slice(before),[[0x10,[3]],[0x10,[1]]]);
    assert.deepStrictEqual(outcomes.pop(),['Strobe stopped','set-unavailable']);
    missing.leverBlocked();
    assert.deepStrictEqual(outcomes.pop(),['Strobe not started: standstill not confirmed',null]);
    assert.strictEqual(traffic.length,before+2);
    missing.running='strobe';missing._stop=false;missing._say('Strobe starting...');
    assert.strictEqual(missing.stopSource,null);
    missing.stop('indicator');missing.stop('beam-signal');
    assert.strictEqual(missing.stopSource,'indicator','first stop request wins');
    // A positive cleanup or a different cleanup refusal cannot mask the original result.
    for (const [reply,expected] of [
        [[0x7f,0x10,0x22],'22'],[[0x7f,0x10,0x31],'31'],[null,null],
        [[0x7f,0x10],null],[[0x7f,0x10,0x78],null],[[0x7f,0x22,0x22],null],[[0x62,0x00,0x22],null]
    ]) {
        const calls=[];
        const refused=new Strobe({log,allowed:()=>null,now:()=>now,diag:{async physical(a,sid,d){
            calls.push([sid,d[0]]);
            return d[0]===3 ? reply : [0x7f,0x10,0x12];
        }}});
        refused.kind='fn';
        let report;
        refused.on('outcome',note=>{report=note;});
        await refused.start({pattern:'both'});
        assert.deepStrictEqual(calls,[[0x10,3],[0x10,1]]);
        assert(report.includes('refused the diagnostic session'));
        assert(expected?report.endsWith('(NRC '+expected+')'):!report.includes('NRC'));
    }
    console.log('BDC SET stop: identity, exact bytes, edges, stale/moving/unsupported/refused, serialized stop and cleanup passed');
}
run().catch(e=>{console.error(e.stack);process.exitCode=1;});
