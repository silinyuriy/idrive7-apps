'use strict';
// Manual, single-flight DME1 status check. Sources and limits in
// docs/g30-2026-12-13.md. 017C is an application number, NOT a UDS DID.
// No session changes, retries, coding, certificate transfers or engine control.
const ECU=0x12, IFACE='com.harman.infotainment.systemfunctions.tasu.tasu.InternalTasu';
const INSTANCE='SystemFunctionsInternalTasuInst1';
// Address 12 / DME8FF_R in apps/live_data/builtin/sgbd_index.json.
// A new variant must be checked before being allowed to run SWTGetStatus.
const DME8=new Set([
    '0F2422','0F2424','0F2426','0F2427','0F2428','0F2429','0F242A','0F242C','0F242E',
    '0F2460','0F25A0','0F25A2','0F26B4','0F26B8','0F26BC','0F26E0','0F26E4','0F26E8','0F2930'
]);
const ID=Object.freeze([0x22,0xF1,0x50]);
const STATUS=Object.freeze([0x31,0x01,0x0F,0x1F,0x04]); // Only SWTGetStatus (04)
const FAULTS=Object.freeze([0x19,0x02,0x0C]); // pending / confirmed, normal memory
const STATES=['absent','loaded','accepted','rejected','cancelled'];
const hex=v=>v.toString(16).toUpperCase().padStart(2,'0');
function bytes(b){
    if(!(Array.isArray(b)||Buffer.isBuffer(b)||b instanceof Uint8Array)||!b.length||b.length>4095)return false;
    for(let i=0;i<b.length;i++)if(!Number.isInteger(b[i])||b[i]<0||b[i]>255)return false;
    return true;
}
function matches(b,request){
    if(!b)return false;
    if(b[0]===0x7F)return b.length===3&&b[1]===request[0];
    // Match the operation byte too. All TASU clients receive other apps' frames.
    const echo=request===FAULTS?2:request.length;
    if(b[0]!==request[0]+0x40||b.length<echo)return false;
    for(let i=1;i<echo;i++)if(b[i]!==request[i])return false;
    return true;
}
function failure(b,request){
    if(b==null)return {status:'no-response'};
    if(!bytes(b)||!matches(b,request))return {status:'unknown-format'};
    if(b[0]===0x7F)return b[2]===0x78?{status:'no-response'}:{status:'refused',nrc:hex(b[2])};
    return null;
}
function decodeFsc(b){
    const err=failure(b,STATUS);
    if(err)return err;
    if(b.length<6)return {status:'unknown-format'};
    if(b[5]!==0)return {status:'swt-error',swt:hex(b[5])};
    // After the operation result come three global statuses. Then 7 bytes
    // per SWID: application, upgrade index, cert status, FSC status, type.
    if(b.length<9||(b.length-9)%7!==0)return {status:'unknown-format'};
    let at=-1;
    for(let i=9;i<b.length;i+=7){
        if(b[i]!==0x01||b[i+1]!==0x7C)continue;
        if(at!==-1)return {status:'ambiguous'};
        at=i;
    }
    if(at===-1)return {status:'not-listed'};
    const upgrade=hex(b[at+2])+hex(b[at+3]);
    if(upgrade!=='0001')return {status:'other-index',upgrade};
    const state=b[at+5];
    return {status:STATES[state]||'unknown-state',upgrade,state:hex(state)};
}
// Optional corroboration when no definite FSC status was returned. This
// fault may be historical. Its presence or absence never sets the FSC state.
function remoteStartFault(b){
    if(failure(b,FAULTS)||b.length<3||(b.length-3)%4!==0||!(b[2]&0x0C))return 'unavailable';
    for(let i=3;i<b.length;i+=4){
        if(b[i]===0x1F&&b[i+1]===0x21&&b[i+2]===0x13&&(b[i+3]&b[2]&0x0C))return 'reported';
    }
    return 'not-reported';
}
function startFscCheck(opt){
    const quiet={info(){},debug(){},warn(){},error(){}};
    const signals=opt.signals;
    let closed=false,busy=false,proxy=null,diag=null,stage='identity',expected=null,index=null,result=null;
    const live=()=>!closed&&opt.live()&&opt.now()>=opt.start&&opt.now()<opt.deadline;
    const shutdown=p=>{if(p&&p.shutdown)Promise.resolve().then(()=>p.shutdown()).catch(()=>{});};
    function stop(){
        if(closed)return;
        closed=true;expected=null;shutdown(proxy);proxy=null;
    }
    function finish(value){
        if(!live())return;
        stop();
        opt.done(Object.assign({stage:result?'status':stage,index},value));
    }
    // ReadOnlyDiag intentionally excludes routine control. Keep the shared
    // policy intact and check the exact single-use packet at the TASU boundary.
    const guard={
        async proxy(iface,instance){
            if(!live()||proxy||iface!==IFACE||instance!==INSTANCE)throw Error('DME proxy unavailable');
            const p=await signals.proxy(iface,instance);
            if(!live()){shutdown(p);throw Error('DME check ended');}
            proxy=p;return p;
        },
        on(p,name,fn,log){
            if(!live()||!proxy||p!==proxy||name!=='sendTasuResponse')throw Error('DME check ended');
            return signals.on(p,name,fn,log);
        },
        onAvailable(p,fn){
            if(!live()||!proxy||p!==proxy)throw Error('DME check ended');
            return signals.onAvailable(p,fn);
        },
        call(p,name,a,ms){
            const r=expected;
            if(!live()||!proxy||p!==proxy||!r||name!=='sendTasuRequest'||!a||a.sourceAddress!==0xF2||
                a.targetAddress!==ECU||a.subroutineID!==0||a.deadlockTime!==0||a.serviceID!==r[0]||
                a.udsDataLength!==r.length-1||!Buffer.isBuffer(a.udsData)||!a.udsData.equals(Buffer.from(r.slice(1)))||
                (r!==ID&&!DME8.has(index)))throw Error('blocked DME request');
            expected=null;
            return signals.call(p,name,a,Math.min(ms,1800));
        }
    };
    async function read(request){
        expected=request;
        // Never retry on BUSY. A 78 can extend the wait, not the hard deadline.
        const reply=await diag.physical(ECU,request[0],request.slice(1),2000,b=>matches(b,request),
            {maxRetries:0,callTimeoutMs:1800,hardTimeoutMs:3500,pendingTimeoutMs:2500});
        expected=null;
        return reply;
    }
    async function poll(){
        if(busy||!live())return;
        busy=true;
        try{
            if(!diag){
                const {Diag}=require('./kit/diag');
                diag=new Diag(guard,quiet);diag.quiet=true;diag.busyLog=false;
                await diag.init();
                if(!live())return;
                if(!diag.p||diag.error)return finish({status:'unavailable'});
            }
            if(!diag.available){
                if(result)return finish(Object.assign(result,{fault1F2113:'unavailable'}));
                if(opt.now()-opt.start>=4000)return finish({status:'unavailable'});
                return;
            }
            if(stage==='identity'){
                const b=await read(ID);
                if(!live())return;
                const err=failure(b,ID);
                if(err)return finish(err);
                if(b.length!==6)return finish({status:'unknown-format'});
                index=hex(b[3])+hex(b[4])+hex(b[5]);
                if(!DME8.has(index))return finish({status:'unsupported'});
                stage='status';return;
            }
            if(stage==='status'){
                const b=await read(STATUS);
                if(!live())return;
                result=decodeFsc(b);
                if(STATES.includes(result.status)||result.status==='no-response'||result.nrc==='21')return finish(result);
                // Only if there was a final reply and time remains. Do not lose
                // the primary result to an optional, slow fault-memory check.
                if(opt.deadline-opt.now()<5000)return finish(result);
                stage='fault';return;
            }
            if(opt.deadline-opt.now()<4000)return finish(result);
            const b=await read(FAULTS);
            if(live())finish(Object.assign(result,{fault1F2113:remoteStartFault(b)}));
        }catch(e){
            if(!live())return;
            if(result)return finish(Object.assign(result,{fault1F2113:'unavailable'}));
            finish({status:/TEMPORARILY_NOT_ACCEPTED|BUSY/i.test(String(e))?'busy':'transport-error'});
        }finally{busy=false;}
    }
    return {stop,poll};
}
module.exports={startFscCheck,decodeFsc,remoteStartFault};
