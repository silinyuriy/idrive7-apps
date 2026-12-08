'use strict';
/* Experimental staging model. Deliberately a HOST-ONLY model: there is no
 * TASU adapter or broadcast command. Never infer atomic hardware behavior
 * from successful addressed ACKs. Require independently established
 * stage/verify/commit capability, a complete owned inventory, and rollback.
 * Owner archive: 19 addressed modules on LIN bus 0; exact NAD/location map. */
const LOCS=Object.freeze([15,13,12,18,17,16,8,6,5,11,10,9,1,29,23,21,22,19,3]);
function fail(reason){throw Error(reason);}
const validRgb=rgb=>Array.isArray(rgb)&&rgb.length===3&&rgb.every(x=>Number.isInteger(x)&&x>=0&&x<=255);
const exactRgb=rgb=>rgb.map(x=>Math.min(x,254));
function plan(inventory,cap){
    if(!cap||cap.darkStageKeepsRgb!==true||cap.atomicRevealKeepsRgb!==true||cap.completeInventory!==true)
        fail('hardware staging/reveal semantics not verified');
    if(!Array.isArray(inventory)||inventory.length!==LOCS.length)fail('incomplete inventory');
    const seen=new Set(),rows=[];
    for(const l of inventory){
        if(!l||l.bus!==0||!Number.isInteger(l.nad)||l.nad<1||l.nad>LOCS.length||
            LOCS[l.nad-1]!==l.loc||seen.has(l.nad)||l.owned!==true||l.fault!==false||
            !validRgb(l.rgb)||!Number.isInteger(l.bright)||l.bright<1||l.bright>100)
            fail('unknown, excluded, faulty or malformed module');
        seen.add(l.nad);
        rows.push({bus:0,nad:l.nad,loc:l.loc,rgb:exactRgb(l.rgb),bright:l.bright});
    }
    const bright=rows[0].bright;
    if(!rows.every(l=>l.bright===bright))fail('common reveal requires equal brightness');
    const stage=rows.map(l=>({bus:l.bus,nad:l.nad,loc:l.loc,rgb:l.rgb.slice(),bright:0}));
    return {stage,expected:rows,brightness:bright};
}
function verifiedRows(readback,expected,brightness){
    if(!Array.isArray(readback)||readback.length!==expected.length)return false;
    const rows=new Map();
    for(const l of readback){
        if(!l||rows.has(l.nad)||l.bus!==0||l.fault!==false||!validRgb(l.rgb))return false;
        rows.set(l.nad,l);
    }
    return expected.every(e=>{
        const l=rows.get(e.nad);
        return l&&l.loc===e.loc&&l.bright===brightness&&e.rgb.every((v,i)=>v===l.rgb[i]);
    });
}
/* This contract intentionally has no vehicle binding. An ACK is not optical
 * proof. Commit is symbolic, and is ONLY implemented by the test simulator.
 * A new selection, warning/door, unavailable transport or changed inventory
 * invalidates the batch before reveal. */
async function run(inventory,cap,adapter,live){
    const p=plan(inventory,cap);
    if(!live())return {status:'not-started'};
    let started=false;
    const check=()=>{if(!live())fail('selection/ownership changed');};
    try{
        for(const row of p.stage){
            check();started=true;
            if(await adapter.stage(row)!==true)fail('stage refused');
            check();
        }
        check();
        if(!verifiedRows(await adapter.readBack(),p.expected,0))fail('stage not verified');
        check();
        // Atomic reveal is a capability contract, not an invented DID.
        if(await adapter.reveal({brightness:p.brightness,preserveRgb:true})!==true)fail('reveal refused');
        check();
        if(!verifiedRows(await adapter.readBack(),p.expected,p.brightness))fail('reveal mismatch');
        return {status:'verified-model',modules:p.expected.length};
    }catch(e){
        if(started){
            try{await adapter.restore();}catch(restoreError){return {status:'rollback-failed',reason:e.message};}
        }
        return {status:'aborted',reason:e.message};
    }
}
module.exports={LOCS,plan,run,verifiedRows};
