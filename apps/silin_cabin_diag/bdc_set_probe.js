'use strict';
// BDC_G05 (SGBD 0F2680), LENKRAD_MFL_TASTEN / RES_0XE4B4_D.
// https://github.com/emdzej/ediabasx-docs-sgbd/blob/main/docs/sgbd/BDC_G05.md#table-res-0xe4b4-d
// Read-only, bounded, explicitly started by the user. No vehicle actuation.
const IFACE='com.harman.infotainment.systemfunctions.tasu.tasu.InternalTasu', INSTANCE='SystemFunctionsInternalTasuInst1';
const ECU=0x40, INDEX=0xF150, DID=0xE4B4, LIMIT=48, WINDOW=40000, INTERVAL=750;
const hex=b=>('0'+b.toString(16).toUpperCase()).slice(-2);
const bytes=v=>Array.isArray(v)||Buffer.isBuffer(v)||v instanceof Uint8Array?Array.prototype.slice.call(v):[];
function decode(reply){
    const b=bytes(reply);
    if(b.length===3&&b[0]===0x7F&&b[1]===0x22)return {status:'refused',nrc:hex(b[2])};
    // Schema contains exactly 18 unsigned chars; SET is first. No guesses
    // about other revisions, extra bytes, offsets or invalid status values.
    if(b.length!==21||b[0]!==0x62||b[1]!==0xE4||b[2]!==0xB4)return {status:'unexpected',length:b.length};
    const v=b[3];
    return {status:v===0||v===1?'valid':v===0xFD?'not-coded':v===0xFF?'invalid':'unknown',value:hex(v)};
}
function identify(reply){
    const b=bytes(reply);
    return b.length>=6&&b[0]===0x62&&b[1]===0xF1&&b[2]===0x50?b.slice(3,6).map(hex).join(''):null;
}
// Narrow guard at the transport boundary as well as ReadOnlyDiag's own
// service allowlist. Prevent new sends even inside a delayed TASU retry
// after Stop, deadline or process/session change.
function guardedLink(signals,log,allowed){
    return openReadLink(signals,log,allowed,false);
}
// Separate single-use scope. A SET capture cannot read the vehicle order,
// and the manual 1CR check cannot access the BDC or any other gateway DID.
function orderLink(signals,log,allowed){
    return openReadLink(signals,log,allowed,true);
}
function openReadLink(signals,log,allowed,order){
    const {ReadOnlyDiag}=require('./kit/readonly-diag');
    let p=null,closed=false,attempts=0;
    const shutdown=q=>{if(q&&q.shutdown)Promise.resolve().then(()=>q.shutdown()).catch(()=>{});};
    const guard={
        async proxy(iface,instance){
            if(closed||!allowed()||iface!==IFACE||instance!==INSTANCE)throw Error('BDC source closed');
            const q=await signals.proxy(iface,instance);
            if(closed||!allowed()){shutdown(q);throw Error('BDC source closed');}
            p=q;return q;
        },
        on(q,name,fn,l){if(q!==p||name!=='sendTasuResponse'||closed)throw Error('BDC source closed');return signals.on(q,name,fn,l);},
        onAvailable(q,fn){if(q!==p||closed)throw Error('BDC source closed');return signals.onAvailable(q,fn);},
        call(q,name,arg,ms){
            const d=bytes(arg&&arg.udsData);
            const permitted=order?attempts===0&&d[0]===0x3F&&d[1]===0x06:
                attempts<LIMIT+1&&((d[0]===0xF1&&d[1]===0x50)||(d[0]===0xE4&&d[1]===0xB4));
            if(closed||!allowed()||!p||q!==p||name!=='sendTasuRequest'||!arg||arg.targetAddress!==(order?0x10:ECU)||
                arg.sourceAddress!==0xF2||arg.serviceID!==0x22||arg.subroutineID!==0||arg.udsDataLength!==2||d.length!==2||
                !permitted)throw Error('blocked diagnostic request');
            attempts++;return signals.call(q,name,arg,Math.min(ms||2000,2000));
        }
    };
    const link=new ReadOnlyDiag(guard,log,{gapMs:INTERVAL,busyMs:100,silentAfter:1});
    return {link,close(){if(closed)return;closed=true;link.cancel();shutdown(p);p=null;}};
}
function startSetProbe(emit,entry,opt){
    const now=opt.now||Date.now, live=opt.live||(()=>true), start=now(), deadline=start+WINDOW;
    let active=true,busy=false,next=start,stage='init',handle=null,previous=null,reads=0;
    const allowed=()=>active&&live()&&now()<deadline;
    function status(s,detail){
        entry.status=s;
        if(detail!==undefined)entry.detail=detail;
        emit('bdc.connection',s+(detail?': '+detail:''),true);
    }
    function stop(why){
        if(!active)return;
        active=false;entry.end=why;
        if(handle)handle.close();
    }
    function fail(s,detail){status(s,detail);stop(s);}
    async function run(){
        if(!allowed()||busy||now()<next)return;
        busy=true;
        try{
            if(stage==='init'){
                handle=(opt.linkFactory||guardedLink)(opt.signals,opt.log,allowed);
                await handle.link.init();
                if(!allowed())return;
                if(!handle.link.ready||handle.link.error){const reason=/no SOME\/IP config/i.test(String(handle.link.error||''))?'TASU native config missing after install':'TASU native proxy or response subscription failed';fail('unavailable',reason);return;}
                stage='identity';return;
            }
            if(!handle.link.available){if(now()-start>=8000)fail('unavailable','TASU provider not available');return;}
            if(stage==='identity'){
                const identityReply=await handle.link.read(ECU,INDEX,1200),id=identify(identityReply);
                if(!allowed())return;
                if(!id){
                    const b=bytes(identityReply);
                    if(b.length===3&&b[0]===0x7F&&b[1]===0x22)entry.identityNrc=hex(b[2]);
                    emit('bdc.identity-status',{length:b.length,nrc:entry.identityNrc||null},true);
                }
                entry.index=id;emit('bdc.identity',id||'no verified identity',true);
                if(id!=='0F2680'){fail('unavailable','unexpected BDC identity');return;}
                stage='sample';return;
            }
            if(reads>=LIMIT){stop('sample-limit');return;}
            reads++;
            const reply=await handle.link.read(ECU,DID,1200);
            if(!allowed())return;
            if(!reply){fail('unavailable','no BDC reply');return;}
            const sample=decode(reply);
            entry.samples=(entry.samples||0)+1;entry.lastValue=sample.value||null;
            if(sample.value!==undefined){entry.installed=['STAT_FGR_SET'];entry.observed=entry.observed||{};entry.observed.STAT_FGR_SET=(entry.observed.STAT_FGR_SET||0)+1;}
            emit('bdc.STAT_FGR_SET',sample,true);
            if(sample.status==='refused')entry.setNrc=sample.nrc;
            if(sample.status==='refused'||sample.status==='unexpected'){fail('unavailable',sample.status+(sample.nrc?' NRC '+sample.nrc:''));return;}
            if(sample.status!=='valid'){
                previous=null;
                if(entry.status!=='invalid')status('invalid',sample.status);
                return;
            }
            // Only a valid released-to-pressed transition counts. Initial
            // pressed state, invalid gaps and repeated samples are not presses.
            if(previous==='00'&&sample.value==='01'){
                entry.presses=(entry.presses||0)+1;emit('bdc.SET.press',entry.presses,true);
            }
            if(previous==='01'&&sample.value==='00'){
                entry.releases=(entry.releases||0)+1;emit('bdc.SET.release',entry.releases,true);
            }
            previous=sample.value;
            if(entry.status!=='available')status('available','verified BDC, valid SET samples');
        }catch(e){if(allowed())fail('unavailable','read-only diagnostic transport failed');}
        finally{busy=false;next=now()+INTERVAL;}
    }
    function poll(){
        if(!active)return;
        if(!allowed()){stop('time-limit');return;}
        if(reads>=LIMIT&&!busy){stop('sample-limit');return;}
        return run();
    }
    entry.status='connecting';entry.samples=0;entry.presses=0;entry.releases=0;
    return {poll,stop:()=>stop('session-ended')};
}
module.exports={startSetProbe,decode,identify,ECU,INDEX,DID,LIMIT,WINDOW,INTERVAL,guardedLink,orderLink};
