'use strict';
/* Bounded, user-triggered, read-only capture independent of RHMI visibility.
 * Persist request, active session and the last report in each section. A single
 * background instance owns the recording. Only the requesting instance
 * can reclaim an unanswered colour capture. An interrupted worker resumes with a gap.
 */
const fs=require('fs'),path=require('path'),crypto=require('crypto'),zlib=require('zlib');
const READ_PLAN=require('./read_plan'),PLANS=Object.assign({},READ_PLAN.plans,{order:[],fsc:[]});
const {startSetProbe}=require('./bdc_set_probe');
const {startCheck}=require('./remote_start_check');
const {startFscCheck}=require('./dme_fsc');
const {retain}=require('./archive');
const {startSceneProbe}=require('./scene_probe');
const {startAmbientProbe}=require('./ambient_probe');
const DURATIONS={set:90000,cluster:300000,palette:180000,order:15000,fsc:15000};
const MAX_EVENTS=4096,MAX_BYTES=256*1024,MAX_STATE=2*1024*1024;
const MODE_NAMES=Object.keys(DURATIONS);
// Three missed poll intervals leave time for local recovery before the
// existing five-second button deadline. Only a fresh palette request can
// trigger this handoff. Never restart a manual diagnostic on a timeout.
const POLL_MS=750, TAKEOVER_MS=3*POLL_MS;
// A palette request belongs to this button press. Never replay a timed-out
// start later when the worker restarts or the head-unit clock changes.
function fresh(cmd,now){
    const age=now-cmd.at;
    return age>=0 && age<(cmd.mode==='palette'?5000:30000);
}
const ascii=s=>String(s).replace(/[^\x20-\x7e]/g,'?').slice(0,480);
function scrub(v,depth){
    if(depth>4)return '[depth-limit]';
    if(typeof v==='number')return Number.isFinite(v)?v:null;
    if(typeof v==='boolean'||v===null)return v;
    // Allow enum symbols, not free-text destinations, locations or personal data.
    if(typeof v==='string')return /^[A-Z][A-Z0-9_]{0,100}$/.test(v)?v:'[text omitted]';
    if(Array.isArray(v))return v.slice(0,12).map(x=>scrub(x,depth+1));
    if(v&&typeof v==='object'){
        const out=Object.create(null);
        for(const k of Object.keys(v).sort().slice(0,32)){
            if(!/^[A-Za-z][A-Za-z0-9_]{0,100}$/.test(k)||/vin|password|token|address|street|destination|latitude|longitude|coord|location|phone|account|name|text|position/i.test(k))continue;
            out[k]=scrub(v[k],depth+1);
        }return out;
    }
    return null;
}
function read(file,fallback){
    try{const s=fs.statSync(file);if(!s.isFile()||s.size>MAX_STATE)return fallback;return JSON.parse(fs.readFileSync(file,'utf8'));}catch(e){return fallback;}
}
function write(file,value){
    const temp=file+'.'+process.pid+'.'+crypto.randomBytes(4).toString('hex')+'.tmp';
    try{fs.writeFileSync(temp,JSON.stringify(value),{mode:0o600,flag:'wx'});fs.renameSync(temp,file);}
    finally{try{fs.unlinkSync(temp);}catch(e){}}
}
const manualChecks={
    order:{field:'option1CR',event:'order.1CR',scope:'1CR listing in Standard FA only; not activation or eligibility'},
    fsc:{field:'fsc017C',event:'dme.fsc017C',scope:'DME1 SWID 017C0001 status; optional 1F2113 indication only'}
};
function report(s){
    const raw=Buffer.from(JSON.stringify({schema:1,mode:s.mode,id:s.id,startedAt:s.startedAt,endedAt:s.endedAt||null,
        end:s.end||'active',durationMs:Math.max(0,(s.endedAt||s.lastTick)-s.startedAt),limit:s.limit||false,
        sources:s.sources||[],events:s.events||[],scope:manualChecks[s.mode]?manualChecks[s.mode].scope:'observed notifications, bounded BDC SET reads, passive Ambient journal and renderer log/status; not a full bus trace'}),'ascii');
    return ['schema=1 live '+s.mode+' capture','codec=deflate-raw-base64','rawBytes='+raw.length,
        'rawSha256='+crypto.createHash('sha256').update(raw).digest('hex'),
        'events='+s.events.length+' end='+(s.end||'active'),'',zlib.deflateRawSync(raw,{level:9}).toString('base64')].join('\n')+'\n';
}
class Recorder{
    constructor(bg,opts){
        const o=opts||{};this.dir=bg.dataDir;this.signals=bg.signals;this.log=bg.log;
        this.checks={order:o.checkFactory||startCheck,fsc:o.fscFactory||startFscCheck};this.manualProbe=null;
        this.now=o.now||Date.now;this.pid=o.pid||process.pid;this.pidAlive=o.pidAlive||((pid)=>{try{process.kill(pid,0);return true;}catch(e){return e.code!=='ESRCH';}});
        this.probeFactory=o.probeFactory||startSceneProbe;this.ambientProbeFactory=o.ambientProbeFactory||startAmbientProbe;this.setProbeFactory=o.setProbeFactory||startSetProbe;this.bdcEnabled=o.bdcEnabled!==undefined?o.bdcEnabled:READ_PLAN.expansion.bdcProbe===true;this.schedule=o.setInterval||setInterval;this.cancel=o.clearInterval||clearInterval;
        this.stateFile=path.join(this.dir,'bmw-live-state.json');this.commandFile=path.join(this.dir,'bmw-live-command.json');this.lockFile=path.join(this.dir,'bmw-live-owner');
        this.token=crypto.randomBytes(16).toString('hex');
        this.posted=null;this.lastPalettePress=null;
        this.owner=false;this.closed=false;this.state=null;this.subs=[];this.probe=null;this.setProbe=null;this.ambientProbe=null;this.generation=0;this.last=new Map();this.dirty=false;this.bytes=0;this.pending=0;this.timer=null;
        if(bg.app&&bg.app.on)bg.app.on('shutdown',()=>this.close());
        if(bg.onPanic)bg.onPanic(on=>{if(on&&this.owner&&this.state&&this.state.session)this.finish('panic');});
    }
    snapshot(){const s=read(this.stateFile,null);return s&&s.schema===1&&s.reports&&typeof s.reports==='object'?s:{schema:1,session:null,reports:{},lastCommand:null};}
    view(mode){
        const state=this.snapshot(),cmd=read(this.commandFile,null);
        if(cmd&&state.lastCommand===cmd.id)this.posted=null;
        const now=this.now(),waiting=cmd&&cmd.id!==state.lastCommand&&MODE_NAMES.includes(cmd.mode);
        const pending=!!(waiting&&fresh(cmd,now));
        const active=state.session,rec=state.reports[mode]||null;
        // A command left over from an older ignition cycle is not a new failure.
        const missed=mode==='palette'&&cmd&&cmd.id===this.lastPalettePress&&cmd.mode===mode&&!pending&&
            (waiting||state.missedPalette===cmd.id);
        return {active,report:rec,pending,commandMode:pending?cmd.mode:null,commandOp:pending?cmd.op:null,
            missed:!!missed,now};
    }
    request(mode){
        if(MODE_NAMES.indexOf(mode)<0)return false;
        const s=this.snapshot(),prev=read(this.commandFile,null);
        if(prev&&prev.id!==s.lastCommand&&fresh(prev,this.now()))return false;
        if(s.session&&s.session.mode!==mode)return false;
        const command={id:crypto.randomBytes(12).toString('hex'),mode,op:s.session?'stop':'start',at:this.now()};
        write(this.commandFile,command);
        this.posted=command.id;
        if(mode==='palette')this.lastPalettePress=command.id;
        this.tick();
        return true;
    }
    ownsLock(){
        if(!this.owner)return false;
        const lock=read(this.lockFile,null);
        if(lock&&lock.token===this.token)return true;
        // A paused worker can wake up after the foreground has taken over.
        // Fence its pending callbacks and never publish its stale snapshot.
        this.owner=false;
        this.stopSources();
        this.state=null;
        return false;
    }
    recoverPalette(){
        if(!this.posted)return false;
        const cmd=read(this.commandFile,null),now=this.now();
        if(!cmd||cmd.id!==this.posted||cmd.mode!=='palette'||!fresh(cmd,now)||now-cmd.at<TAKEOVER_MS)return false;
        const s=this.snapshot();
        if(s.lastCommand===cmd.id)return false;
        return cmd.op==='start'?!s.session:cmd.op==='stop'&&s.session&&s.session.mode==='palette';
    }
    acquire(){
        if(this.ownsLock())return true;
        const create=()=>fs.writeFileSync(this.lockFile,JSON.stringify({pid:this.pid,token:this.token}),{mode:0o600,flag:'wx'});
        try{create();}catch(e){
            if(e.code!=='EEXIST')return false;
            const old=read(this.lockFile,null);
            // After a reboot, the PID in the data directory may have been
            // reused. A crash can also leave an empty lock. Only the client
            // that posted this still-unanswered button press may recover it.
            const gone=old&&Number.isInteger(old.pid)&&old.pid>0&&!this.pidAlive(old.pid);
            if(!gone&&!this.recoverPalette())return false;
            try{
                const again=read(this.lockFile,null);
                if(JSON.stringify(again)!==JSON.stringify(old))return false;
                if(!gone&&!this.recoverPalette())return false;
                fs.unlinkSync(this.lockFile);
                create();
            }catch(err){return false;}
        }
        this.posted=null;
        this.owner=true;this.state=this.snapshot();
        if(this.state.session){
            const s=this.state.session;
            const cmd=read(this.commandFile,null);
            // On a recovered stop, finish the saved capture without reconnecting sources.
            if(s.mode==='palette'&&cmd&&cmd.op==='stop'&&cmd.mode===s.mode&&cmd.id!==this.state.lastCommand&&
                /^[0-9a-f]{24}$/.test(cmd.id)&&fresh(cmd,this.now()))return true;
            if(manualChecks[s.mode]){this.finish('interrupted');}
            else if(this.now()<s.startedAt||this.now()>=s.deadline){this.finish('interrupted-deadline');}
            else{this.bytes=JSON.stringify(s.events).length;this.append('capture','worker restarted; possible gap since last saved tick',true);this.openSources();}
        }
        return true;
    }
    start(){
        if(this.timer!==null)return this;
        this.tick();this.timer=this.schedule(()=>this.tick(),POLL_MS);return this;
    }
    save(){
        if(!this.ownsLock()||!this.state)return;
        try{write(this.stateFile,this.state);this.dirty=false;return true;}catch(e){if(this.log&&this.log.warn)this.log.warn('bmw capture save failed');return false;}
    }
    append(key,value,always){
        if(!this.owner||!this.state||!this.state.session)return;
        const s=this.state.session,ms=Math.max(0,this.now()-s.startedAt);
        const val=typeof value==='string'?ascii(value):JSON.stringify(value);
        if(!always&&this.last.get(key)===val)return;
        this.last.set(key,val);const row=[ms,key,val];const n=JSON.stringify(row).length+1;
        if(s.events.length>=MAX_EVENTS||this.bytes+n>MAX_BYTES){s.limit=true;this.finish('record-limit');return;}
        this.bytes+=n;s.events.push(row);this.dirty=true;
    }
    openSources(){
        if(!this.state.session)return;
        const s=this.state.session,g=++this.generation;this.last.clear();this.subs=[];this.pending=PLANS[s.mode].length;
        if(s.sources&&s.sources.length){s.sourceEpochs=(s.sourceEpochs||[]).concat([{atMs:Math.max(0,this.now()-s.startedAt),sources:s.sources}]).slice(-8);}
        s.phase='connecting';s.sources=[];
        const live=()=>this.owner&&this.state.session===s&&this.generation===g;
        const emit=(key,v,a)=>{if(live())this.append(key,v,a);};
        const check=manualChecks[s.mode];
        if(check){
            // Persist first. A process restart must never replay a manual read.
            if(!this.bdcEnabled||!this.save()){this.finish('unavailable');return;}
            s.phase='recording';
            this.manualProbe=this.checks[s.mode]({signals:this.signals,now:this.now,start:s.startedAt,deadline:s.deadline,live,
                done:result=>{
                    if(!live())return;
                    s[check.field]=result;
                    emit(check.event,result,true);
                    this.finish('checked');
                }});
            this.save();return;
        }
        if(s.mode==='cluster'){this.probe=this.probeFactory(emit,{now:this.now});}
        if(s.mode==='palette'){
            const entry={tag:'ambient-trace',iface:'ambient_config',instance:'passive-journal',requested:['favourite','scene','request','response','drain'],installed:[],observed:{},status:'connecting'};
            s.sources.push(entry);s.ambientTraceCursor=s.ambientTraceCursor||{};
            // The local capture and the BMW subscription are independent.
            // Persist the running session before starting either source. A
            // watch may deliver values even while its promise is pending.
            s.phase='recording';
            this.dirty=true;
            if(!this.save())return this.finish('save-failed');
            try{
                this.ambientProbe=this.ambientProbeFactory(emit,entry,{now:this.now,startedAt:s.startedAt,live,cursor:s.ambientTraceCursor});
                this.pollAmbient();
            }catch(e){entry.status='unavailable';emit('ambient.trace.connection','unavailable',true);}
            if(!live())return;
        }
        if(s.mode==='set'){
            const entry={tag:'bdc-set',iface:'BDC_G05',instance:'40',requested:['STAT_FGR_SET'],installed:[],observed:{},status:'unavailable'};
            s.sources.push(entry);
            if(this.bdcEnabled&&!s.bdcAttempted){
                // Persist the attempt marker before the first read; a restarted worker never starts another BDC poll automatically.
                s.bdcAttempted=true;
                if(this.save()){
                    this.setProbe=this.setProbeFactory(emit,entry,{now:this.now,live,signals:this.signals,log:this.log});
                    this.setProbe.poll();
                }else{entry.detail='attempt marker not saved';emit('bdc.connection',entry.detail,true);}
            }else{entry.detail=s.bdcAttempted?'interrupted; start a new manual test':'TASU declaration unavailable in build';emit('bdc.connection',entry.detail,true);}
        }
        if(this.pending===0)s.phase='recording';
        for(const p of PLANS[s.mode]){
            const entry={tag:p.tag,iface:p.iface,instance:p.instance,requested:p.fields,installed:[],observed:{},status:'connecting'};
            s.sources.push(entry);
            Promise.resolve().then(()=>{
                if(!live())return null;
                if(!this.signals||typeof this.signals.loadConfig!=='function'||typeof this.signals.watch!=='function')throw Error('no SDK');
                const cfg=this.signals.loadConfig(p.iface);
                const fields=p.fields.filter(n=>cfg&&cfg.fields&&cfg.fields[n]&&(cfg.fields[n].getter||cfg.fields[n].notifier));
                entry.installed=fields;
                if(!fields.length)throw Error('no installed fields');
                const palette=s.mode==='palette'&&p.tag==='ambient';
                let lastSelector;
                const handlers={};fields.forEach(n=>{handlers[n]=v=>{
                    if(!live())return;
                    entry.observed[n]=(entry.observed[n]||0)+1;
                    // Some units expose only getters. Sample them without
                    // filling the journal with identical colour readings.
                    emit(p.tag+'.'+n,scrub(v,0),!palette);
                    // A worker can be suspended the moment iDrive switches
                    // screens. Persist each distinct selector before yielding,
                    // without writing a file on every brightness update.
                    if(palette&&n==='statusAmbientLightInteriorColour'&&live()){
                        const selector=v&&typeof v==='object'?v.statusMenuAmbientePanoramicRoofInteriorLighting:v;
                        if(selector!==lastSelector && /^(?:FARBAUSWAHL_)?([1-9]|1[0-2])$/.test(String(selector))
                            &&this.save())lastSelector=selector;
                    }
                };});
                return this.signals.watch(p.iface,p.instance,handlers,{info(){},warn:msg=>{if(live()){const n=fields.find(k=>String(msg).indexOf(k)>=0);emit(p.tag+'.source-warning',n?'field '+n+' warning':'source warning',true);}}},
                    palette?{pollMs:2000}:undefined);
            }).then(res=>{
                if(!live()){if(res&&res.shutdown)Promise.resolve().then(()=>res.shutdown()).catch(()=>{});return;}
                if(!res||res.error||!res.proxy){entry.status='unavailable';if(res&&res.shutdown)Promise.resolve().then(()=>res.shutdown()).catch(()=>{});}
                else{entry.status=res.available?'available':'waiting-provider';this.subs.push({res,entry});}
                emit(p.tag+'.connection',entry.status,true);
            },()=>{if(live()){entry.status='unavailable';emit(p.tag+'.connection','unavailable',true);}}).then(()=>{
                if(live()&&--this.pending===0){s.phase='recording';emit('capture','subscriptions set up; see per-source status',true);this.save();}
            });
        }
        this.dirty=true;this.save();
    }
    pollAmbient(){
        if(!this.ambientProbe)return;
        try{this.ambientProbe.poll();}catch(e){
            const s=this.state.session,entry=s&&s.sources.find(p=>p.tag==='ambient-trace');
            if(entry&&entry.status!=='unavailable'){
                entry.status='unavailable';this.append('ambient.trace.connection','unavailable',true);
            }
        }
    }
    begin(cmd){
        const t=this.now();
        this.bytes=0;this.last.clear();
        this.state.session={id:cmd.id,mode:cmd.mode,startedAt:t,deadline:t+DURATIONS[cmd.mode],lastTick:t,phase:'connecting',events:[],sources:[],limit:false};
        this.append('capture','user started; bounded read-only diagnostics and existing renderer observations',true);this.openSources();
    }
    stopSources(){
        ++this.generation;
        if(this.manualProbe)this.manualProbe.stop();
        this.manualProbe=null;
        for(const q of this.subs){try{Promise.resolve(q.res.shutdown()).catch(()=>{});}catch(e){}}
        this.subs=[];if(this.probe)try{this.probe.stop();}catch(e){}this.probe=null;if(this.setProbe)try{this.setProbe.stop();}catch(e){}this.setProbe=null;if(this.ambientProbe)try{this.ambientProbe.stop();}catch(e){}this.ambientProbe=null;this.pending=0;this.last.clear();
    }
    finish(why){
        if(!this.ownsLock()||!this.state||!this.state.session)return;
        const s=this.state.session;s.endedAt=this.now();s.lastTick=s.endedAt;s.end=why;s.phase='finished';
        this.stopSources();this.state.reports[s.mode]=s;this.state.session=null;
        try{retain(this.dir,s,this.state);}catch(e){s.historySaveFailed=true;}
        this.dirty=true;this.save();
    }
    tick(){
        if(this.closed||!this.acquire())return;
        try{
            const cmd=read(this.commandFile,null),s=this.state.session;
            if(cmd&&typeof cmd.id==='string'&&/^[0-9a-f]{24}$/.test(cmd.id)&&cmd.id!==this.state.lastCommand&&MODE_NAMES.indexOf(cmd.mode)>=0){
                this.state.lastCommand=cmd.id;this.dirty=true;
                if(cmd.mode==='palette'&&!fresh(cmd,this.now()))this.state.missedPalette=cmd.id;
                else if(cmd.op==='start'&&!s&&fresh(cmd,this.now()))this.begin(cmd);
                else if(cmd.op==='stop'&&s&&s.mode===cmd.mode){this.pollAmbient();if(this.state.session===s)this.finish('user-stop');}
            }
            const a=this.state.session;
            if(a){
                if(this.now()<a.startedAt||this.now()>=a.deadline){this.finish('time-limit');return;}
                if(this.manualProbe){this.manualProbe.poll();return;}
                a.lastTick=this.now();
                if(this.pending&&this.now()-a.startedAt>25000&&a.phase==='connecting'){
                    a.phase='recording';this.append('capture','some subscriptions still pending; see source status',true);
                }
                for(const q of this.subs){const st=q.res.available?'available':'waiting-provider';if(q.entry.status!==st){q.entry.status=st;this.append(q.entry.tag+'.connection',st,true);}}
                if(this.probe)this.probe.poll();if(this.setProbe)this.setProbe.poll();this.pollAmbient();
                // Heartbeat once a few seconds; every changed event persists on the next tick.
                if(this.dirty||this.now()-(this.savedAt||0)>=3000){this.savedAt=this.now();this.save();}
            }else if(this.dirty)this.save();
        }catch(e){if(this.log&&this.log.warn)this.log.warn('bmw capture tick failed');}
    }
    close(){
        if(this.closed)return;this.closed=true;if(this.timer!==null)this.cancel(this.timer);this.timer=null;
        if(this.ownsLock()){
            if(this.state.session){this.append('capture','worker shutdown; recording gap possible',true);if(this.state.session)this.state.session.lastTick=this.now();}
            this.stopSources();this.save();try{const v=read(this.lockFile,null);if(v&&v.token===this.token)fs.unlinkSync(this.lockFile);}catch(e){}
        }
        this.owner=false;
    }
}
module.exports={Recorder,report,scrub,DURATIONS,MAX_EVENTS,MAX_BYTES};
