'use strict';
// Read only the fixed, bounded passive journal published by Ambient config.
// Never follow symlinks, open arbitrary logs, read private app settings or send UDS.
const fs=require('fs');
const FILE='/tmp/silin-ambient-diagnostic-v1.json',MAX=128*1024,LIMIT=384;
const sizes={ready:0,original:0,favourite:11,target:1,scene:15,request:10,response:4,drain:7};
const scalar=v=>v===null||typeof v==='number'&&Number.isFinite(v)&&Math.abs(v)<=Number.MAX_SAFE_INTEGER||typeof v==='string'&&/^[A-Za-z0-9_-]{1,60}$/.test(v);
function validRow(r){
    return Array.isArray(r)&&r.length===5&&Number.isSafeInteger(r[0])&&r[0]>0&&Number.isSafeInteger(r[1])&&r[1]>=0&&
        Number.isSafeInteger(r[2])&&r[2]>=0&&Object.prototype.hasOwnProperty.call(sizes,r[3])&&Array.isArray(r[4])&&r[4].length===sizes[r[3]]&&
        r[4].every((v,i)=>scalar(v)||(r[3]==='request'&&i===9&&Array.isArray(v)&&v.length<=32&&v.every(n=>Number.isInteger(n)&&n>=0&&n<=255)));
}
function read(file){
    let fd;
    try{
        fd=fs.openSync(file,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW|fs.constants.O_NONBLOCK);
        const st=fs.fstatSync(fd);
        if(!st.isFile()||st.size>MAX||st.size<1)throw Error('journal-size');
        const b=Buffer.alloc(st.size);let pos=0;
        while(pos<b.length){const n=fs.readSync(fd,b,pos,b.length-pos,pos);if(!n)throw Error('short-read');pos+=n;}
        const d=JSON.parse(b.toString('utf8'));
        if(!d||d.schema!==1||d.producer!=='ambient_config'||!/^[0-9a-f]{24}$/.test(d.epoch)||!Array.isArray(d.rows)||d.rows.length>LIMIT||
            !d.rows.every((r,i)=>validRow(r)&&(!i||r[0]>d.rows[i-1][0])))throw Error('journal-schema');
        return d;
    }finally{if(fd!==undefined)fs.closeSync(fd);}
}
// This result predates the export. Never count it as a new recording or
// forward arbitrary producer keys. Older versions simply have no snapshot.
function latestExterior(file,now){
    try{
        const r=read(file||FILE).lastExterior,t=now===undefined?Date.now():now;
        if(!r||!Number.isSafeInteger(r.at)||r.at<=0||r.at>t||t-r.at>3600000||
            !['strobe','show'].includes(r.mode)||!['zero','nonzero','unknown'].includes(r.speedSample)||
            !['stationary-check','session-unconfirmed','no-data','negative-reply','temperature','cooldown',
                'output-mismatch','time-limit','set-pressed','set-unavailable','indicator','beam-signal',
                'stopped','app-check','unknown'].includes(r.reason))return null;
        const out={at:r.at,mode:r.mode,speedSample:r.speedSample,reason:r.reason};
        if(r.reason==='negative-reply'){
            if(typeof r.nrc!=='string'||!/^[0-9A-F]{2}$/.test(r.nrc))return null;
            out.nrc=r.nrc;
            if(r.stage==='session'){
                out.stage='session';
                if(['bdc','headlights'].includes(r.unit))out.unit=r.unit;
            }
        }
        return out;
    }catch(e){return null;}
}
function startAmbientProbe(emit,entry,opt){
    const file=opt.file||FILE,now=opt.now||Date.now,live=opt.live||(()=>true),cursor=opt.cursor||{},startedAt=opt.startedAt;
    let closed=false;
    function status(s,detail){
        if(entry.status!==s||entry.detail!==detail){
            entry.status=s;entry.detail=detail;emit('ambient.trace.connection',{status:s,detail},true);
        }
    }
    return {poll(){
        if(closed||!live())return;
        let d;
        try{d=read(file);}catch(e){status('unavailable','passive ambient journal absent or invalid; install Ambient 2.8.37');return;}
        status('available','passive journal readable; not a live bus trace');
        entry.installed=['passive-journal'];
        if(cursor.epoch&&cursor.epoch!==d.epoch){emit('ambient.trace.gap','producer restarted; possible missing events',true);cursor.seq=0;}
        cursor.epoch=d.epoch;
        const first=d.rows[0];
        if(first&&first[0]>(cursor.seq||0)+1&&first[1]>=startedAt)emit('ambient.trace.gap','journal ring overwritten; possible missing events',true);
        for(const row of d.rows){
            if(closed||!live())break;
            if(row[0]<=(cursor.seq||0))continue;
            if(row[1]>=startedAt&&row[1]<=now()){
                const event={sourceAt:row[1],sequence:row[0],cycle:row[2],values:row[4]};
                emit('ambient.trace.'+row[3],event,true);
                entry.observed=entry.observed||{};entry.observed[row[3]]=(entry.observed[row[3]]||0)+1;entry.lastEventAt=row[1];
            }else if(row[1]>now())break; // do not silently consume a future event
            cursor.seq=row[0];
        }
    },stop(){closed=true;}};
}
module.exports={startAmbientProbe,read,validRow,latestExterior,FILE};
