'use strict';
const assert=require('assert'),M=require('../../apps/ambient_config/sync_trial'),L=require('../../apps/ambient_config/lin'),P=require('../../apps/ambient_config/profiles');
const scene=P.createChampagneIndigo(),make=()=>M.LOCS.map((loc,i)=>Object.assign(L.place(loc),{bus:0,nad:i+1,loc,rgb:[1,2,3],bright:80,fault:false}));
function reply(rows){const r=[0x62,0xDA,0x5F];for(let i=1;i<=26;i++){const l=rows.find(x=>x.nad===i);r.push(...(l?[l.loc,l.rgb[2],l.rgb[1],l.rgb[0],l.bright,0,0,0,0,0]:[255,0,0,0,0,0,0,0,0,0]));}return r;}
assert(M.sceneOk(scene));assert(!M.sceneOk(Object.assign({},scene,{upper:{rgb:[1,2,3],bright:80}})));
assert(M.exactMap(make()));assert(!M.exactMap(make().slice(1)));assert(!M.readMap(reply(make()).slice(0,-1)));
assert(M.safeDoors({statusDoorSwitchDRD:0,statusDoorSwitchPSD:'TUER_GESCHLOSSEN',statusDoorSwitchDRDR:0,statusDoorSwitchPSDR:0}));
assert(!M.safeDoors({statusDoorSwitchDRD:0}));assert(!M.safeDoors({statusDoorSwitchDRD:1,statusDoorSwitchPSD:0,statusDoorSwitchDRDR:0,statusDoorSwitchPSDR:0}));
assert(M.safeIndicators({activeFunctionIndicateDirection:0}));
assert(M.safeIndicators({activeFunctionIndicateDirection:'BLINKEN_AUS'}));
assert(M.safeIndicators({activeFunctionIndicateDirection:0,controlIndicateDirection:'BLINKEN_AUS'}));
assert(M.safeIndicators({activeFunctionIndicateDirection:'BLINKEN_AUS',controlIndicateDirection:0}));
for(const v of [undefined,null,{},[],false,'0','AUS','KEINE_FUNKTION','SIGNAL_UNBEFUELLT',253,254,255])assert(!M.safeIndicators(v),String(v));
for(let i=1;i<=26;i++)assert(!M.safeIndicators({activeFunctionIndicateDirection:i,controlIndicateDirection:0}),String(i));
for(const v of ['WARNBLINKEN_MANUELL','CRASH_BLINKEN','DAUERBLINKEN_LINKS','FAS_WARNBLINKEN_AUSPRAEGUNG_2','QUITTIERUNGSBLINKEN_SCHAERFEN'])
    assert(!M.safeIndicators({activeFunctionIndicateDirection:v,controlIndicateDirection:'BLINKEN_AUS'}),v);
for(const v of [1,2,3,4,8,13,14,15,'DAUER_BLINKEN_LINKS_EIN','BEIDSEITIGES_BLINKEN_EIN','unknown',null,undefined])
    assert(!M.safeIndicators({activeFunctionIndicateDirection:'BLINKEN_AUS',controlIndicateDirection:v}),String(v));
assert.deepStrictEqual(M.indicatorState({activeFunctionIndicateDirection:'BLINKEN_AUS',controlIndicateDirection:0}),{active:'BLINKEN_AUS',control:0,hasControl:true});
assert.strictEqual(M.indicatorState({activeFunctionIndicateDirection:0}).hasControl,false);
function rig(opt){
    opt=opt||{};let now=0,live=true,rows=make(),reads=0,active=0,group=0;const calls=[],notes=[];
    const diag={async physical(a,s,d,ms,accept,opts){
        assert.strictEqual(a,64);assert.strictEqual(++active,1);assert.strictEqual(opts.maxRetries,0);calls.push([s,d.slice()]);now+=210;let ans;
        if(s===0x22&&d[0]===0xf1)ans=opt.wrongId?[0x62,0xf1,0x50,15,32,80]:[0x62,0xf1,0x50,15,38,128];
        else if(s===0x22){
            reads++;ans=reply(rows);
            if(opt.short&&reads===1)ans=ans.slice(0,33);
            if(opt.white&&reads===1)ans[3+(13-1)*10+5]=1;
            if(opt.darkMismatch&&reads===3)ans[3+4]=7;
        }else if(s===0x2e){
            assert.deepStrictEqual(d.slice(0,2),[0xDA,0x5E]);const nad=d[2],on=d[3],b=d[4],rgb=d.slice(5,8),ttl=d[8];
            if(on===1){assert(ttl<=20);if(nad===0){group++;assert.strictEqual(notes[notes.length-1],'sync-reveal');assert(rows.every(l=>l.bright===0));}
                rows=rows.map(l=>nad===0||l.nad===nad?Object.assign({},l,{rgb:rgb.map((v,i)=>v===255&&!opt.ffWrong?l.rgb[i]:v),bright:b}):l);
                if(opt.cancel&&calls.filter(c=>c[0]===0x2e&&c[1][3]===1).length===5)live=false;
                if(opt.refuse&&nad===8)ans=[0x7f,0x2e,0x22];
            }else{rows=make();if(opt.restoreFail)ans=[0x7f,0x2e,0x22];}
            ans=ans||[0x6e,0xDA,0x5E];
        }else throw Error('unexpected service');
        active--;return ans;
    }};
    return {calls,notes,group:()=>group,run:()=>M.run({scene,known:make(),diag,live:()=>live,now:()=>now,sleep:ms=>{now+=ms;return Promise.resolve();},note:p=>notes.push(p),log:{info(){},warn(){}}})};
}
(async()=>{
    let x=rig(),r=await x.run();assert.strictEqual(r.status,'verified-readback',JSON.stringify({result:r,notes:x.notes,calls:x.calls}));assert(r.restored);assert.strictEqual(x.group(),1);
    const group=x.calls.findIndex(c=>c[0]===0x2e&&c[1][2]===0&&c[1][3]===1);
    assert(group>0&&x.calls[group][1].slice(5,8).every(v=>v===255));assert.strictEqual(x.calls.filter(c=>c[0]===0x2e&&c[1][3]===1&&c[1][4]===0).length,20);
    assert.deepStrictEqual(x.calls[x.calls.length-1],[0x2e,L.releaseFrame(0,0)]);
    for(const opt of [{wrongId:true},{short:true},{white:true},{ffWrong:true},{darkMismatch:true},{cancel:true},{refuse:true}]){
        x=rig(opt);r=await x.run();assert.notStrictEqual(r.status,'verified-readback',JSON.stringify(opt));assert.strictEqual(x.group(),0,JSON.stringify(opt));
        if(x.calls.some(c=>c[0]===0x2e&&c[1][3]===1))assert.strictEqual(x.calls[x.calls.length-1][1][3],0,'restore after partial test');
    }
    x=rig({restoreFail:true});r=await x.run();assert.strictEqual(r.status,'restore-unconfirmed');assert.strictEqual(r.restored,false);
    console.log('Ambient sync live adapter: addressed FF probe, fresh exact 19-module dark barrier, single reveal, readback, rollback, safety gates and no speculative broadcast on rejection passed');
})().catch(e=>{console.error(e.stack);process.exitCode=1;});
