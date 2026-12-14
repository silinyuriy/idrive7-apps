'use strict';
const fs=require('fs'),path=require('path'),crypto=require('crypto'),zlib=require('zlib');
// Use the packaged version on the MGU and the source manifest in local tests.
const VERSION=fs.existsSync(path.join(__dirname,'kit','app-spec.json'))?
    require('./kit/app-spec.json').version:require('./app.json').version;
const MAX_RAW=6*1024*1024,MAX_GZIP=3*1024*1024,MAX_REPORT=1200*1024;
const MODE=/^(set|cluster|palette|order|fsc)$/;
const REPORT=/^bmw-live-(set|cluster|palette|order|fsc)-([0-9a-f]{24})\.json$/;
const {expansion}=require('./read_plan');
const {exteriorObservations}=require('./ambient_probe');
const digest=b=>crypto.createHash('sha256').update(b).digest('hex');
function safeRead(file,max){
    let fd;
    try{fd=fs.openSync(file,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW|fs.constants.O_NONBLOCK);
        const st=fs.fstatSync(fd);if(!st.isFile()||st.size>max)throw Error('file-limit');
        const b=Buffer.alloc(st.size);let pos=0;while(pos<b.length){const n=fs.readSync(fd,b,pos,b.length-pos,pos);if(!n)throw Error('short-read');pos+=n;}
        return b;
    }finally{if(fd!==undefined)fs.closeSync(fd);}
}
function atomic(file,b){
    const temp=file+'.'+process.pid+'.'+crypto.randomBytes(4).toString('hex')+'.tmp';
    try{fs.writeFileSync(temp,b,{flag:'wx',mode:0o600});fs.renameSync(temp,file);}
    finally{try{fs.unlinkSync(temp);}catch(e){}}
}
function valid(s){return !!s&&MODE.test(s.mode)&&/^[0-9a-f]{24}$/.test(s.id||'')&&Array.isArray(s.events)&&Number.isFinite(s.startedAt)&&Number.isFinite(s.endedAt);}
function filename(s){return 'bmw-live-'+s.mode+'-'+s.id+'.json';}
function retain(dir,s,meta){
    if(!valid(s))return;
    const b=Buffer.from(JSON.stringify(s),'utf8');if(b.length>MAX_REPORT)throw Error('report-limit');
    atomic(path.join(dir,filename(s)),b);
    // A one-shot FSC check must not evict a saved drive or SET test.
    // Each pool rotates independently; recorder state also keeps each mode's latest report.
    const fsc=s.mode==='fsc',limit=fsc?3:9;
    const names=fs.readdirSync(dir).filter(n=>{
        const match=REPORT.exec(n);
        return match&&(match[1]==='fsc')===fsc;
    }).map(n=>({n,st:fs.lstatSync(path.join(dir,n))}))
        .filter(x=>x.st.isFile()).sort((a,b)=>b.st.mtimeMs-a.st.mtimeMs||(a.n===filename(s)?-1:b.n===filename(s)?1:b.n.localeCompare(a.n)));
    for(const a of names.slice(limit)){fs.unlinkSync(path.join(dir,a.n));meta.historyPruned=(meta.historyPruned||0)+1;}
}
function tarEntry(name,data){
    if(!/^[a-zA-Z0-9_.\/-]+$/.test(name)||name.includes('..')||name.length>99)throw Error('tar-name');
    const h=Buffer.alloc(512),oct=(v,n)=>v.toString(8).padStart(n-1,'0')+'\0';
    h.write(name,0,100,'ascii');h.write(oct(0o600,8),100,'ascii');h.write(oct(0,8),108,'ascii');h.write(oct(0,8),116,'ascii');
    h.write(oct(data.length,12),124,'ascii');h.write(oct(0,12),136,'ascii');h.fill(32,148,156);h[156]=48;
    h.write('ustar\0',257,'ascii');h.write('00',263,'ascii');
    const sum=h.reduce((a,v)=>a+v,0);h.write(sum.toString(8).padStart(6,'0')+'\0 ',148,'ascii');
    return [h,data,Buffer.alloc((512-data.length%512)%512)];
}
function collect(dir,state,catalog){
    if(state.session)throw Error('recording-active');
    const reports=new Map(),notes=[],entries=[];
    for(const n of fs.readdirSync(dir).filter(n=>REPORT.test(n))){
        try{const s=JSON.parse(safeRead(path.join(dir,n),MAX_REPORT).toString('utf8'));if(valid(s)&&filename(s)===n)reports.set(s.id,s);else notes.push(n+': invalid report');}
        catch(e){notes.push(n+': unavailable');}
    }
    for(const s of Object.values(state.reports||{}))if(valid(s))reports.set(s.id,s);
    const {latest:exterior,history}=exteriorObservations();
    if(!reports.size&&!exterior&&!history.length)throw Error('no-reports');
    const ordered=Array.from(reports.values()).sort((a,b)=>a.startedAt-b.startedAt);
    const add=(name,value)=>{const b=Buffer.isBuffer(value)?value:Buffer.from(value,'utf8');entries.push({name,b});};
    for(const s of ordered)add('recordings/'+s.mode+'-'+s.id+'.json',JSON.stringify(s,null,0)+'\n');
    if(exterior)add('observations/last-exterior.json',JSON.stringify(exterior)+'\n');
    if(history.length)add('observations/strobe-history.json',JSON.stringify({schema:1,events:history})+'\n');
    if(catalog&&catalog.ok){for(const k of ['set','cluster','palette'])if(typeof catalog[k]==='string')add('catalog/'+k+'.txt',catalog[k]);}
    else notes.push('catalog unavailable: '+(catalog&&catalog.reason||'not read'));
    add('catalog/read-plan.json',JSON.stringify(expansion,null,2)+'\n');
    add('README.txt','BMW Diagnostics '+VERSION+'\nAll retained, completed read-only captures, timestamps and source coverage.\nEvent row: [milliseconds since session start, source, value]. Values may be redacted.\nNot a complete vehicle network trace. See source status, limit and gap markers.\nCatalog is metadata, not live values. 1CR in the vehicle order does not prove activation.\nFSC check: fsc017C is the result for DME1 SWID 017C0001 only. Only an explicit absent state means absent. Fault 1F2113 may be historical. No engine start is attempted.\nOptional last-exterior.json: single Ambient outcome within one hour before export, independent of recordings. at = Unix ms. Speed sample at reporting does not establish cause.\nOptional strobe-history.json: up to 16 completed attempts over 24 h, oldest first. startAt/at = Unix ms at request and event, speedAgeMs = sample age at event. confirmedOutputs counts acknowledged output requests, not physical flashes. A nonzero sample is not a cause code.\n');
    const manifest={schema:1,app:'silin_cabin_diag',version:VERSION,createdAt:new Date().toISOString(),
        scope:'retained completed captures; selected SOME/IP notifications/getters, manual 1CR and DME1 FSC 017C checks, bounded BDC SET reads, passive Ambient journal and renderer log/status; no full bus trace',
        historyPruned:state.historyPruned||0,notes,recordings:ordered.map(s=>({id:s.id,mode:s.mode,startedAt:s.startedAt,endedAt:s.endedAt,end:s.end,events:s.events.length,limit:!!s.limit})),
        files:entries.map(x=>({name:x.name,bytes:x.b.length,sha256:digest(x.b)}))};
    add('manifest.json',JSON.stringify(manifest,null,2)+'\n');
    const chunks=[];let total=1024;
    for(const e of entries){const c=tarEntry(e.name,e.b);total+=c.reduce((n,b)=>n+b.length,0);if(total>MAX_RAW)throw Error('archive-raw-limit');chunks.push.apply(chunks,c);}
    chunks.push(Buffer.alloc(1024));
    const packed=zlib.gzipSync(Buffer.concat(chunks,total),{level:6});
    if(packed.length>MAX_GZIP)throw Error('archive-compressed-limit');
    atomic(path.join(dir,'bmw-diagnostics-latest.tar.gz'),packed);
    return {packed,manifest,exterior,history};
}
module.exports={collect,retain,valid,filename,MAX_GZIP,MAX_REPORT,tarEntry};
