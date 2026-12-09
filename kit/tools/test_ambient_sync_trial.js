'use strict';
const assert=require('assert'),M=require('../../apps/ambient_config/sync_trial'),L=require('../../apps/ambient_config/lin'),P=require('../../apps/ambient_config/profiles');
const scene=P.createChampagneIndigo(),make=()=>M.LOCS.map((loc,i)=>Object.assign(L.place(loc),{bus:0,nad:i+1,loc,rgb:[1,2,3],bright:80,fault:false}));
const observed=require('./fixtures/ambient_sync_map_20261209.json');
const latest=require('./fixtures/ambient_sync_map_20261209_2027.json');
const fixtureRows=fixture=>fixture.records.map(([nad,h])=>{
    const a=Array.from(Buffer.from(h,'hex'));
    return Object.assign(L.place(a[0]),{bus:0,nad,loc:a[0],rgb:[a[3],a[2],a[1]],bright:a[4],white:a[5],
        fault:a.slice(6).some(Boolean),faultBytes:a.slice(6)});
});
const observedRows=fixtureRows(observed),latestRows=fixtureRows(latest);
function reply(rows){const r=[0x62,0xDA,0x5F];for(let i=1;i<=26;i++){const l=rows.find(x=>x.nad===i);r.push(...(l?[l.loc,l.rgb[2],l.rgb[1],l.rgb[0],l.bright,l.white||0].concat(l.faultBytes||[0,0,0,0]):[255,0,0,0,0,0,0,0,0,0]));}return r;}
const measured=reply(observedRows).concat([0]); // absent rows / tail are synthetic
assert.strictEqual(measured.length,observed.replyLength);
assert.strictEqual(M.inspectMap(measured).reason,'inventory-fault');
const observedMap=M.inspectMap(measured,true).lamps;
assert(M.observed07(observedMap));assert.strictEqual(observedMap.filter(l=>l.fault).length,13);
assert(!M.exactMap(observedMap));
const latestRaw=reply(latestRows).concat([0]),latestMap=M.inspectMap(latestRaw,true).lamps;
assert.strictEqual(latestRaw.length,latest.replyLength);
assert.strictEqual(M.inspectMap(latestRaw).reason,'inventory-fault');
assert.strictEqual(latestMap.filter(l=>l.fault).length,10);
assert(M.observed07(latestMap));assert(!M.exactMap(latestMap));
const historic=observedMap.filter(l=>l.fault).map(l=>l.nad);
assert.deepStrictEqual(historic.filter(n=>!latestMap.find(l=>l.nad===n).fault),[3,6,9]);
// Exhaust every subset of the 13 historically flagged addresses. This
// is a classification-only test: no ECU access or writes. No subset
// containing a nonzero flag may pass the full-group health gate.
for(let mask=0;mask<(1<<historic.length);mask++){
    const ls=observedMap.map(l=>{
        const i=historic.indexOf(l.nad),bad=i>=0&&!!(mask&(1<<i));
        return Object.assign({},l,{fault:bad,faultBytes:bad?[7,0,7,0]:[0,0,0,0]});
    });
    assert.strictEqual(M.observed07(ls),mask!==0);
    assert.strictEqual(M.exactMap(ls),mask===0);
}
for(const nad of [12,14,15,16,17,18]){
    const ls=latestMap.map(l=>l.nad===nad?Object.assign({},l,{fault:true,faultBytes:[7,0,7,0]}):l);
    assert(!M.observed07(ls));assert(!M.exactMap(ls));
}
for(const flags of [[1,0,1,0],[7,1,7,0],[7,0,0,0],[0,0,0,1],[255,0,255,0]]){
    const ls=latestMap.map(l=>l.nad===1?Object.assign({},l,{fault:true,faultBytes:flags}):l);
    assert(!M.observed07(ls));assert(!M.exactMap(ls));
}
const realProbe=require('./fixtures/ambient_sync_probe_20261209.json');
const recorded=observedRows.map(l=>Object.assign({},l));
const rawTray=Array.from(Buffer.from(realProbe.probe,'hex'));
Object.assign(recorded.find(l=>l.nad===14),{rgb:[rawTray[3],rawTray[2],rawTray[1]],bright:rawTray[4],fault:false});
const recordedProbe=M.inspectMap(reply(recorded),true).lamps;
assert.deepStrictEqual(M.consoleSample(recordedProbe,10),{reason:null,rgb:[11,24,28]});
assert(!M.moduleMatches(recordedProbe,{nad:14,loc:29,rgb:[17,39,71]},10));
assert(M.sceneOk(scene));assert(!M.sceneOk(Object.assign({},scene,{upper:{rgb:[1,2,3],bright:80}})));
assert(M.exactMap(make()));assert(!M.exactMap(make().slice(1)));assert(!M.readMap(reply(make()).slice(0,-1)));
assert.strictEqual(M.inspectMap(reply(make()).slice(0,-1)).reason,'readback-length');
assert.strictEqual(M.inspectMap([0x7f,0x22,0x31]).reason,'readback-refused');
assert.strictEqual(M.inspectMap([]).reason,'readback-no-answer');
assert.strictEqual(M.inspectMap([0x62,0x01,0x02]).reason,'readback-unexpected');
assert.strictEqual(M.inspectMap(reply(make().slice(0,-1))).reason,'inventory-count');
const swapped=make();swapped[0].loc=13;swapped[1].loc=15;
assert.strictEqual(M.inspectMap(reply(swapped)).reason,'inventory-address');
for(const i of [6,7,8,9]){
    const raw=reply(make());raw[3+i]=1;
    assert.strictEqual(M.inspectMap(raw).reason,'inventory-fault');
}
const white=reply(make());white[3+(13-1)*10+5]=255;
assert.strictEqual(M.inspectMap(white).reason,'white-light-active');
assert(M.readNotes(reply(make()),'initial').some(x=>x.startsWith('sync-map-initial-n01-0f')));
assert.deepStrictEqual(M.readNotes([0x7f,0x22,0x31],'initial'),['sync-map-initial-len3','sync-map-initial-nrc31']);
const cachedFault=make();cachedFault[0].fault=true;
assert(M.cacheNotes(cachedFault).includes('sync-cache-b00-n01-l0f-f1-blind0'));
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
    opt=opt||{};let now=0,live=true,rows=(opt.latest?latestRows:opt.observed?observedRows:make()).map(l=>Object.assign({},l)),reads=0,active=0,group=0;const calls=[],notes=[];
    // Synthetic response transformation, NOT a BMW calibration model.
    // The A sample matches the old capture only for regression coverage.
    const reported=rgb=>opt.calibrated?(rgb[0]===17&&rgb[1]===39&&rgb[2]===71?[11,24,28]:
        rgb[0]===41&&rgb[1]===73&&rgb[2]===19?[29,37,8]:rgb.map(v=>Math.floor(v/2))):rgb;
    const diag={async physical(a,s,d,ms,accept,opts){
        assert.strictEqual(a,64);assert.strictEqual(++active,1);assert.strictEqual(opts.maxRetries,0);calls.push([s,d.slice()]);now+=210;let ans;
        if(s===0x22&&d[0]===0xf1)ans=opt.wrongId?[0x62,0xf1,0x50,15,32,80]:[0x62,0xf1,0x50,15,38,128];
        else if(s===0x22){
            reads++;
            if(opt.clearOnRepeat&&reads===2)rows=make();
            if(opt.latestOnRepeat&&reads===2)rows=latestRows.map(l=>Object.assign({},l));
            if(opt.previousOnRepeat&&reads===2)rows=observedRows.map(l=>Object.assign({},l));
            if(opt.clearAfterReference&&reads===3)rows=rows.map(l=>Object.assign({},l,{fault:false,faultBytes:[0,0,0,0]}));
            if(opt.partialClearDuringProbe&&reads===4)rows=rows.map(l=>[3,6,9].indexOf(l.nad)>=0?Object.assign({},l,{fault:false,faultBytes:[0,0,0,0]}):l);
            if(opt.newFaultOnRepeat&&reads===2)rows=rows.map(l=>l.nad===12?Object.assign({},l,{fault:true,faultBytes:[7,0,7,0]}):l);
            if(opt.probeFault&&reads===3)rows=rows.map(l=>l.nad===14?Object.assign({},l,{fault:true,faultBytes:[0,1,0,0]}):l);
            const visibleRows=rows.map(l=>l.nad===14&&opt.calibrated?Object.assign({},l,{rgb:reported(l.rgb)}):l);
            ans=reply(visibleRows);
            if(opt.sameReference&&reads===4) {
                const at=3+(14-1)*10;
                ans[at+1]=71;ans[at+2]=39;ans[at+3]=17;
            }
            if(opt.darkNotZero&&reads===5)ans[3+(14-1)*10+4]=10;
            if(opt.changed07&&reads===2)ans[3+6]=1;
            if(opt.short&&reads===1)ans=ans.slice(0,33);
            if(opt.freshFault&&reads===1)ans[3+6]=1;
            if(opt.initialNrc&&reads===1)ans=[0x7f,0x22,0x31];
            if(opt.missing&&reads===1)ans=reply(rows.slice(0,-1));
            if(opt.wrongMap&&reads===1){const bad=rows.map(l=>Object.assign({},l));bad[0].loc=13;ans=reply(bad);}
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
    return {calls,notes,group:()=>group,run:()=>M.run({scene,known:opt.cache||make(),diag,live:()=>live,now:()=>now,sleep:ms=>{now+=ms;return Promise.resolve();},note:p=>notes.push(p),log:{info(){},warn(){}}})};
}
(async()=>{
    let x=rig(),r=await x.run();assert.strictEqual(r.status,'verified-readback',JSON.stringify({result:r,notes:x.notes,calls:x.calls}));assert(r.restored);assert.strictEqual(x.group(),1);
    const group=x.calls.findIndex(c=>c[0]===0x2e&&c[1][2]===0&&c[1][3]===1);
    assert(group>0&&x.calls[group][1].slice(5,8).every(v=>v===255));assert.strictEqual(x.calls.filter(c=>c[0]===0x2e&&c[1][3]===1&&c[1][4]===0).length,20);
    assert.deepStrictEqual(x.calls[x.calls.length-1],[0x2e,L.releaseFrame(0,0)]);
    // Prior healthy address trace is not proof of fresh health. A stale
    // cached fault cannot prevent read-only discovery, but a fresh fault,
    // incomplete inventory or another bus must block every write.
    x=rig({cache:cachedFault});r=await x.run();assert.strictEqual(r.status,'verified-readback');assert.strictEqual(x.group(),1);
    x=rig({cache:make().slice(0,-1)});r=await x.run();assert.strictEqual(r.status,'verified-readback');
    for(const [opt,reason] of [[{freshFault:true},'inventory-fault'],[{initialNrc:true},'readback-refused'],
        [{missing:true},'inventory-count'],[{wrongMap:true},'inventory-address'],[{cache:make().concat([{bus:1,nad:1,loc:1,fault:false}])},'other-bus-known']]){
        x=rig(opt);r=await x.run();assert.strictEqual(r.reason,reason);assert.strictEqual(r.status,'blocked');
        assert(x.calls.every(c=>c[0]===0x22),reason+' must perform no writes');
    }
    for(const opt of [{wrongId:true},{short:true},{white:true},{ffWrong:true},{darkMismatch:true},{cancel:true},{refuse:true}]){
        x=rig(opt);r=await x.run();assert.notStrictEqual(r.status,'verified-readback',JSON.stringify(opt));assert.strictEqual(x.group(),0,JSON.stringify(opt));
        if(x.calls.some(c=>c[0]===0x2e&&c[1][3]===1))assert.strictEqual(x.calls[x.calls.length-1][1][3],0,'restore after partial test');
    }
    // Replay the actual observed inventory without treating any 07 as healthy.
    x=rig({observed:true});r=await x.run();assert.strictEqual(r.status,'probe-only');
    assert.strictEqual(r.reason,'group-health-unconfirmed');assert.strictEqual(x.group(),0);assert(r.restored);
    assert.deepStrictEqual(x.calls.filter(c=>c[0]===0x2e).map(c=>c[1][2]),[14,14,14,14,14]);
    assert.deepStrictEqual(x.calls.filter(c=>c[0]===0x2e&&c[1][3]===1).map(c=>c[1][4]),[10,10,0,10]);
    x=rig({observed:true,calibrated:true});r=await x.run();assert.strictEqual(r.status,'probe-only');
    assert.strictEqual(x.group(),0);assert(x.notes.includes('sync-probe-only-reference-ok'));
    for(const [opt,why] of [[{sameReference:true},'reference-not-distinct'],[{darkNotZero:true},'reference-readback-unverified']]){
        x=rig(Object.assign({observed:true},opt));r=await x.run();assert.strictEqual(r.reason,why);
        assert.strictEqual(x.group(),0);
        assert(x.calls.filter(c=>c[0]===0x2e).every(c=>c[1][2]===14));
        assert(!x.calls.some(c=>c[0]===0x2e&&c[1][5]===255));
    }
    assert.deepStrictEqual(x.calls[x.calls.length-1],[0x2e,L.releaseFrame(0,14)]);
    // Replay both actual maps and changes between reads. Restricted
    // mode may NEVER be promoted after references have started.
    for(const opt of [{latest:true},{observed:true,latestOnRepeat:true},{latest:true,previousOnRepeat:true},
        {latest:true,clearAfterReference:true},{observed:true,partialClearDuringProbe:true}]){
        x=rig(opt);r=await x.run();
        assert.strictEqual(r.status,'probe-only',JSON.stringify({opt,r,notes:x.notes}));
        assert.strictEqual(x.group(),0);
        assert.deepStrictEqual(x.calls.filter(c=>c[0]===0x2e).map(c=>c[1][2]),[14,14,14,14,14]);
        assert.deepStrictEqual(x.calls[x.calls.length-1],[0x2e,L.releaseFrame(0,14)]);
    }
    x=rig({latest:true,newFaultOnRepeat:true});r=await x.run();
    assert.strictEqual(r.reason,'inventory-fault');assert(x.calls.every(c=>c[0]===0x22));
    x=rig({observed:true,clearOnRepeat:true});r=await x.run();assert.strictEqual(r.status,'verified-readback');assert.strictEqual(x.group(),1);
    x=rig({observed:true,changed07:true});r=await x.run();assert.strictEqual(r.reason,'inventory-fault');assert(x.calls.every(c=>c[0]===0x22));
    x=rig({observed:true,probeFault:true});r=await x.run();assert.strictEqual(r.reason,'inventory-fault');assert.strictEqual(x.group(),0);
    assert(x.calls.filter(c=>c[0]===0x2e).every(c=>c[1][2]===14));
    x=rig({observed:true,ffWrong:true});r=await x.run();assert.strictEqual(r.reason,'reference-readback-unverified');assert.strictEqual(x.group(),0);
    x=rig({observed:true,calibrated:true,ffWrong:true});r=await x.run();assert.strictEqual(r.reason,'sentinel-reference-mismatch');assert.strictEqual(x.group(),0);
    x=rig({observed:true,restoreFail:true});r=await x.run();assert.strictEqual(r.status,'restore-unconfirmed');assert.strictEqual(x.group(),0);
    x=rig({restoreFail:true});r=await x.run();assert.strictEqual(r.status,'restore-unconfirmed');assert.strictEqual(r.restored,false);
    console.log('Ambient sync live adapter: addressed FF probe, fresh exact 19-module dark barrier, single reveal, readback, rollback, safety gates and no speculative broadcast on rejection passed');
})().catch(e=>{console.error(e.stack);process.exitCode=1;});
