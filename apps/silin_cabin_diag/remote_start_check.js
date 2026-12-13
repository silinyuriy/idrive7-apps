'use strict';
// One user-initiated read of Standard FA. The gateway may refuse or return a
// different layout. Never infer absence from an incomplete or unknown reply.
// Layout reference: https://github.com/Viaszx/BMW_StandardFA/blob/main/src/FAHelper.cs
const {orderLink}=require('./bdc_set_probe');

function option1CR(reply){
    if(!Array.isArray(reply)&&!Buffer.isBuffer(reply)&&!(reply instanceof Uint8Array))return 'no-response';
    const b=Array.from(reply);
    if(b.length===3&&b[0]===0x7f&&b[1]===0x22)return 'refused';
    if(b.length<25||b.length>4101||b.some(v=>!Number.isInteger(v)||v<0||v>255)||
        b[0]!==0x62||b[1]!==0x3f||b[2]!==6||b[3]*256+b[4]!==b.length-5||
        b[5]===0||b[5]===0xff)return 'unknown-format';
    // Skip the length and version. Five fixed fields each occupy 24 bits.
    // Decode the option group only. No raw bytes or other options leave here.
    const bits=b.slice(6).map(v=>('00000000'+v.toString(2)).slice(-8)).join('');
    function word(offset,count){
        let out='';
        for(let i=0;i<count;i++,offset+=6)out+=String.fromCharCode(32+parseInt(bits.slice(offset,offset+6),2));
        return out;
    }
    if(!/^(0[1-9]|1[012])[0-9]{2}$/.test(word(0,4))||!/^G030$/.test(word(24,4))||
        bits.slice(120,124)!=='1000')return 'unknown-format';
    let found=false;
    for(let i=124;i+2<=bits.length;i+=18){
        if(bits.slice(i,i+2)==='00'){
            if(i===124||i+10>bits.length)return 'unknown-format';
            return found?'present':'not-listed';
        }
        if(i+18>bits.length)return 'unknown-format';
        const code=word(i,3);
        if(!/^[A-Z0-9]{3}$/.test(code))return 'unknown-format';
        if(code==='1CR')found=true;
    }
    return 'unknown-format';
}

function startCheck(options){
    const now=options.now,live=options.live;
    let stage='open',busy=false,closed=false,handle=null;
    const allowed=()=>!closed&&live()&&now()>=options.start&&now()<options.deadline;
    function stop(){
        if(closed)return;
        closed=true;
        if(handle)handle.close();
    }
    function finish(result){
        if(!allowed())return;
        stop();options.done(result);
    }
    async function poll(){
        if(!allowed()||busy)return;
        busy=true;
        try{
            if(stage==='open'){
                // Keep the FA out of both the archive and general SDK logs.
                const quiet={info(){},debug(){},warn(){},error(){}};
                handle=(options.open||orderLink)(options.signals,quiet,allowed);
                await handle.link.init();
                if(!allowed())return;
                if(!handle.link.ready||handle.link.error)return finish('unavailable');
                stage='read';
            }
            if(!handle.link.available)return;
            const result=await handle.link.read(0x10,0x3F06,3000);
            if(allowed())finish(option1CR(result));
        }catch(e){finish('unavailable');}
        finally{busy=false;}
    }
    return {poll,stop};
}
module.exports={option1CR,startCheck};
