'use strict';
const assert=require('assert'),M=require('./ambient_sync_model');
const upper=new Set([5,9,12,16,19,21,23]);
const inventory=M.LOCS.map((loc,i)=>({bus:0,nad:i+1,loc,owned:true,fault:false,rgb:upper.has(loc)?[255,179,0]:[0,0,255],bright:100}));
const cap={darkStageKeepsRgb:true,atomicRevealKeepsRgb:true,completeInventory:true};
function sim(opt){
    opt=opt||{};let calls=[],rows=inventory.map(l=>Object.assign({},l,{rgb:[1,2,3],bright:80})),pending=0,live=true;
    const adapter={
        async stage(row){assert.strictEqual(++pending,1);calls.push(['stage',row.nad]);
            if(opt.refuse===row.nad){pending--;return false;}
            rows[row.nad-1]=Object.assign({},rows[row.nad-1],row);pending--;
            if(opt.cancel===row.nad)live=false;return true;},
        async readBack(){calls.push(['read']);let r=rows.map(l=>Object.assign({},l,{rgb:l.rgb.slice()}));if(opt.mismatch&&calls.filter(c=>c[0]==='read').length===1)r[0].rgb=[9,9,9];return r;},
        async reveal(o){calls.push(['reveal',o]);assert(rows.every(l=>l.bright===0));assert.strictEqual(calls.filter(c=>c[0]==='stage').length,19);
            if(opt.noReveal)return false;rows=rows.map(l=>Object.assign({},l,{bright:o.brightness}));return true;},
        async restore(){calls.push(['restore']);rows=inventory.map(l=>Object.assign({},l,{rgb:[1,2,3],bright:80}));}
    };
    return {adapter,calls,live:()=>live,rows:()=>rows};
}
async function test(){
    assert.throws(()=>M.plan(inventory,{}),/not verified/);
    assert.throws(()=>M.plan(inventory.slice(0,18),cap),/incomplete/);
    assert.throws(()=>M.plan(inventory.map((l,i)=>Object.assign({},l,{owned:i!==0})),cap),/excluded/);
    assert.throws(()=>M.plan(inventory.map((l,i)=>Object.assign({},l,{bright:i?100:80})),cap),/equal brightness/);
    assert.throws(()=>M.plan(inventory.map((l,i)=>Object.assign({},l,{loc:i?l.loc:99})),cap),/unknown/);
    const p=M.plan(inventory,cap);assert.strictEqual(p.stage.length,19);
    assert(p.stage.every(l=>l.bright===0&&l.rgb.every(v=>v<=254)));
    let s=sim(),r=await M.run(inventory,cap,s.adapter,s.live);
    assert.deepStrictEqual(r,{status:'verified-model',modules:19});
    assert.strictEqual(s.calls.filter(c=>c[0]==='reveal').length,1);
    assert.deepStrictEqual(s.calls.slice(-3).map(c=>c[0]),['read','reveal','read']);
    for(const opt of [{refuse:10},{cancel:7},{mismatch:true},{noReveal:true}]){
        s=sim(opt);r=await M.run(inventory,cap,s.adapter,s.live);
        assert.strictEqual(r.status,'aborted');assert.strictEqual(s.calls[s.calls.length-1][0],'restore');
        if(!opt.noReveal)assert(!s.calls.some(c=>c[0]==='reveal'));
    }
    console.log('Ambient sync host model: exact 19-module inventory, prepare at zero, readback barrier, atomic reveal contract, cancellation, rollback passed; no vehicle binding');
}
test().catch(e=>{console.error(e.stack);process.exitCode=1;});
