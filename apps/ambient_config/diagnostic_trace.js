'use strict';
// A bounded, passive journal in RAM, readable by the companion diagnostics app.
// No new vehicle commands, no raw bus traffic, no private settings or user data.
// Each record is [sequence, producer timestamp ms, selection cycle, kind, values].
const fs=require('fs'),crypto=require('crypto');
const {StrobeHistory}=require('./strobe_history');
const FILE='/tmp/silin-ambient-diagnostic-v1.json', LIMIT=384, MAX=128*1024, WINDOW=45000;
const token=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,60}$/.test(v)?v:'none';
const number=v=>Number.isFinite(v)?Math.round(v):null;
function rgb(p){return p&&Array.isArray(p.rgb)&&p.rgb.length===3&&p.rgb.every(v=>Number.isInteger(v)&&v>=0&&v<=255)?p.rgb.slice():[null,null,null];}
function look(s){return [token(s&&s.kind),token(s&&s.profile)].concat(rgb(s&&s.upper),[number(s&&s.upper&&s.upper.bright)],rgb(s&&s.lower),[number(s&&s.lower&&s.lower.bright)]);}
// Restrict the snapshot to known outcomes. In particular a session without a
// positive reply is not proof of a rejection by the body controller.
function exteriorResult(note,source,moving){
    const result={mode:/^Light show\b/.test(note)?'show':'strobe',
        speedSample:moving===true?'nonzero':moving===false?'zero':'unknown',reason:'unknown'};
    const nrc=/refused( the diagnostic session)? \(NRC ([0-9A-F]{2})\)$/.exec(note);
    if(nrc){
        result.reason='negative-reply';result.nrc=nrc[2];
        if(nrc[1]){
            result.stage='session';
            if(/: (the body controller|40) refused/.test(note))result.unit='bdc';
            else if(/: (the headlights|43|44) refused/.test(note))result.unit='headlights';
        }
    }
    else if(/standstill not confirmed|the car standing still/.test(note))result.reason='stationary-check';
    else if(/refused the diagnostic session/.test(note))result.reason='session-unconfirmed';
    else if(/invalid reply/.test(note))result.reason='invalid-reply';
    else if(/response pending/.test(note))result.reason='pending';
    else if(/no headlight or lamp output control/.test(note))result.reason='controller-unavailable';
    else if(/no answer|no channel reading/.test(note))result.reason='no-data';
    else if(/headlights (are|got) hot/.test(note))result.reason='temperature';
    else if(/lights rest|lights have flashed/.test(note))result.reason='cooldown';
    else if(/high beams did not follow/.test(note))result.reason='output-mismatch';
    else if(/ done \(/.test(note))result.reason='time-limit';
    else if(note==='Strobe stopped'&&['set-pressed','set-unavailable','indicator','beam-signal'].includes(source))result.reason=source;
    else if(/ stopped$/.test(note))result.reason='stopped';
    else if(/not started|Stopped by Stop all/.test(note))result.reason='app-check';
    return result;
}
class AmbientTrace{
    constructor(o){
        o=o||{};this.file=o.file||FILE;this.now=o.now||Date.now;
        this.history=new StrobeHistory(o);
        this.epoch=crypto.randomBytes(12).toString('hex');this.seq=0;this.cycle=0;this.until=-Infinity;this.rows=[];
        this.note('ready',[],true);
    }
    active(){return this.now()<=this.until;}
    // Independent of the palette ring. Keep just the last result since this
    // instance started. No settings, raw messages, exact speed or location.
    exterior(note,source,moving){
        try{
            this.lastExterior=Object.assign({at:this.now()},exteriorResult(note,source,moving));
            if(this.lastExterior.mode==='strobe'){
                const row=this.history.complete(this.lastExterior,note);
                // Preserve the v1 timestamp of the sample before cleanup as well.
                if(row)this.lastExterior={at:row.at,mode:row.mode,reason:row.reason,speedSample:row.speedSample,
                    nrc:row.nrc,stage:row.stage,unit:row.unit};
            }
            this.save();
        }catch(e){} // the observation cannot interrupt the original controls
    }
    leverDenied(unavailable){
        try{
            this.history.observe('begin','lever');
            this.exterior('Strobe not started: '+(unavailable?'no headlight or lamp output control found':'application check'),
                null,this.history.run.startSpeed==='unknown'?null:this.history.run.startSpeed==='nonzero');
        }catch(e){}
    }
    save(){
        const data=Buffer.from(JSON.stringify({schema:1,producer:'ambient_config',epoch:this.epoch,rows:this.rows,
            lastExterior:this.lastExterior,strobeHistory:this.history.rows}),'utf8');
        if(data.length>MAX)return false;
        const temp=this.file+'.'+process.pid+'.'+crypto.randomBytes(6).toString('hex')+'.tmp';
        try{fs.writeFileSync(temp,data,{flag:'wx',mode:0o644});fs.chmodSync(temp,0o644);fs.renameSync(temp,this.file);}
        finally{try{fs.unlinkSync(temp);}catch(e){}}
        return true;
    }
    note(kind,values,force,cycle){
        if(!force&&!this.active())return null;
        try{
            const row=[++this.seq,this.now(),cycle===undefined?this.cycle:cycle,kind,values];
            this.rows.push(row);if(this.rows.length>LIMIT)this.rows.shift();
            return this.save()?row[0]:null;
        }catch(e){return null;} // observation must never interfere with light control
    }
    begin(kind,values){this.cycle++;this.until=this.now()+WINDOW;return this.note(kind,values,true);}
    favourite(slot,s){this.begin('favourite',[slot].concat(look(s)));}
    original(){this.begin('original',[]);}
    target(why){this.note('target',[token(why)]);}
    // Existing target record type: compatible with Diagnostics 1.1.5+.
    // Log attempts and refusal even before a favourite starts a trace cycle.
    syncEvent(kind,why,begin){
        const value=['sync-ui-'+token(kind)+(why?'-'+token(why):'')];
        value[0]=token(value[0]);
        if(begin)this.begin('target',value);
        else this.note('target',value,true);
    }
    // Record only the two bounded enum members, never the full payload.
    // These are existing target rows readable by Diagnostics 1.1.6.
    syncIndicators(state){
        const scalar=v=>Number.isInteger(v)&&v>=0&&v<=255?String(v):
            typeof v==='string'&&/^[A-Z][A-Z0-9_]{0,40}$/.test(v)?v:'unknown';
        this.note('target',['sync-ind-active-'+scalar(state&&state.active)],true);
        this.note('target',['sync-ind-control-'+(state&&state.hasControl?scalar(state.control):'absent')],true);
    }
    scene(s,reason,lights,gate,held){
        const values=[token(reason),token(gate),Number(!!held),lights.filter(l=>l.bus===0).length,lights.filter(l=>l.bus===1).length].concat(look(s));
        if(reason==='startup'||reason==='wake')this.begin('scene',values);
        else this.note('scene',values);
    }
    request(w,bdc){
        if(!this.active()||!w||!Array.isArray(w.frame)||w.frame.length!==9)return null;
        const b=w.frame;
        const bus=b[0]===0xda&&b[1]===0x5e?0:b[0]===0xe3&&b[1]===0xd1?1:null;
        if(bus===null||!b.every(v=>Number.isInteger(v)&&v>=0&&v<=255))return null;
        const loc=(w.lights||[]).map(l=>l.loc).filter(v=>Number.isInteger(v)&&v>=0&&v<=255).slice(0,32);
        const sentAt=this.now(),cycle=this.cycle;
        // Invocation of the existing transport call, not the physical LIN transmit time.
        const id=this.note('request',[number(bdc),bus].concat(b.slice(2),[loc]));
        return id===null?null:{id,sentAt,cycle};
    }
    response(q,reply){
        if(!q)return;
        const outcome=reply&&reply[0]===0x6e?'ack':reply&&reply[0]===0x7f?'nrc':reply?'unexpected':'no-reply';
        this.note('response',[q.id,Math.max(0,this.now()-q.sentAt),outcome,outcome==='nrc'?number(reply[2]):null],true,q.cycle);
    }
    drain(reason,gate,trace){
        this.note('drain',[token(reason),token(gate),number(trace.first),number(trace.last),trace.acked.size,trace.expected.length,trace.refused]);
    }
}
module.exports={AmbientTrace,FILE,LIMIT,MAX,WINDOW,look};
