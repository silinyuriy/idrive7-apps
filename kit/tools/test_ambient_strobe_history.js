'use strict';
// Exercise the producer, controller, offline consumer, archive and UI as one
// chain with a virtual clock. Never connect to a car.
const assert=require('assert'), fs=require('fs'), os=require('os'), path=require('path');
const zlib=require('zlib'), crypto=require('crypto');
const {Strobe}=require('../../apps/ambient_config/strobe');
const {SetStop}=require('../../apps/ambient_config/set_stop');
const {AmbientTrace}=require('../../apps/ambient_config/diagnostic_trace');
const {exteriorObservations,FILE}=require('../../apps/silin_cabin_diag/ambient_probe');
const {drawPage,preferredEvent}=require('../../apps/silin_cabin_diag/page');
const {collect}=require('../../apps/silin_cabin_diag/archive');
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'strobe-events-'));
const file=path.join(dir,'bridge.json');
const now0=Date.now()-3*3600000;
let t=now0, moving=false, ageMs=100;
const now=()=>t,sample=()=>({moving,ageMs}),opts={now,sample,file,dataDir:dir};
const log={info(){},warn(){}};
function connect(trace,diag,extra){
    const s=new Strobe(Object.assign({log,now,allowed:()=>null,diag,observe:trace.history.observe.bind(trace.history),
        sleep:async ms=>{t+=ms;}},extra));
    s.kind='fn';
    s.on('outcome',(note,src)=>trace.exterior(note,src,moving));
    return s;
}
function get(){return exteriorObservations(file,t);}
function last(){return get().history.slice(-1)[0];}
function archive(){
    const open=fs.openSync;
    try{
        fs.openSync=(fn,flags,mode)=>open(fn===FILE?file:fn,flags,mode);
        return collect(dir,{},null);
    }finally{fs.openSync=open;}
}
function page(history,supported){
    const rows=[];
    const cv={textWidth:(s,z)=>s.length*(z*0.68+1),text(s,x,y,z){rows.push({s,x,y,z,w:this.textWidth(s,z)});}};
    drawPage(cv,{text:'white',dim:'grey'},{mode:'strobe',history,supported,page:preferredEvent(history)});
    rows.forEach((v,i)=>{
        assert(v.x+v.w<=1491&&v.y<=480&&v.z>=16,JSON.stringify(v));
        if(i)assert(v.y-rows[i-1].y>=Math.max(v.z,rows[i-1].z));
    });
    return rows.map(v=>v.s).join(' ');
}
async function run(){
    let trace=new AmbientTrace(opts);
    assert.strictEqual(get().supported,true);
    assert(page([],true).includes('событий нет'));
    assert(page([],false).includes('недоступен'));
    const calls=[];
    let replies=0;
    const diag={async physical(unit,sid,data){
        calls.push(sid);t+=35;
        if(sid===0x10&&data[0]===3)return [0x50,3];
        if(sid===0x2e&&++replies===1){
            trace.history.observe('beam',true);
            return [0x6e,0xd5,0x42];
        }
        if(replies===2&&sid===0x2e){
            moving=true;trace.history.observe('beam',false);
            return [0x7f,sid,0x22];
        }
        // Speed and a different refusal after the failed operation are not its result.
        moving=false;return [0x7f,sid,0x31];
    }};
    let s=connect(trace,diag);
    await s.start({pattern:'both',lights:'high'},'lever');
    const event=last();
    assert.deepStrictEqual(calls,[0x10,0x2e,0x2e,0x2e,0x10]);
    assert.deepStrictEqual([event.reason,event.stage,event.unit,event.nrc,event.trigger,event.confirmedOutputs],
        ['negative-reply','output','bdc','22','lever',1]);
    assert.deepStrictEqual([event.startSpeed,event.speedSample,event.speedAgeMs,event.beamSignal],['zero','nonzero',100,'changed']);
    assert.strictEqual(event.at,t-70);
    assert.strictEqual(get().latest.speedSample,'nonzero');
    assert.strictEqual(s.running,null);
    assert(/NRC 22/.test(page([event],true)));
    for(const [reply,reason] of [[null,'no-data'],[[0x7f,0x2e],'invalid-reply'],
        [[0x7f,0x10,0x22],'invalid-reply'],[[0x7f,0x2e,0x78],'pending'],
        ['pending','pending'],['exception','transport-error'],[[0x7f,0x2e,0x31],'negative-reply']]){
        s=connect(trace,{async physical(a,sid,data,ms,accept,options){
            if(sid===0x10)return [0x50,data[0]];
            if(reply==='pending'){options.onPending();return null;}
            if(reply==='exception')throw Error('sensitive raw data');
            return reply;
        }});
        await s.start({pattern:'both'});
        assert.strictEqual(last().reason,reason);
        assert.strictEqual(last().nrc,reason==='negative-reply'?'31':undefined);
        assert.strictEqual(last().stage,'output');
        page([last()],true);
    }
    ageMs=3001;
    const quiet=connect(trace,{async physical(){throw Error('unexpected');}});
    quiet.leverBlocked();
    assert.deepStrictEqual([last().stage,last().reason,last().speedSample,last().speedAgeMs],
        ['gate','stationary-check','unknown',null]);
    trace.leverDenied(true);
    assert.strictEqual(last().reason,'controller-unavailable');
    const reversed=get().history.reverse();
    assert.strictEqual(reversed[preferredEvent(reversed)].nrc,'22');
    trace.exterior('Light show stopped',null,false);
    assert.strictEqual(last().reason,'controller-unavailable','a show cannot displace the strobe history');
    ageMs=27;moving=true;
    const noSession=connect(trace,{async physical(a,sid,data){return data[0]===3?[0x7f,0x10,0x22]:[0x50,1];}});
    await noSession.start({});
    assert.strictEqual(last().stage,'session');
    assert.strictEqual(last().nrc,'22');
    assert.strictEqual(last().trigger,'screen');
    const stop=new SetStop({now,eligible:()=>true,log,diag:{async physical(a,sid,d){
        return d[0]===0xf1?[0x62,0xf1,0x50,0x0f,0x26,0x80]:[0x7f,0x22,0x22];
    }}});
    const stopRig=connect(trace,{async physical(a,sid){t+=550;return sid===0x10?[0x50,3]:[0x6e,0xd5,0x42];}},{setStop:stop});
    await stopRig.start({pattern:'both'});
    assert.strictEqual(last().reason,'set-unavailable');
    assert.strictEqual(last().nrc,undefined);
    assert.strictEqual(last().setReadNrc,'22');
    assert(page([last()],true).includes('при чтении SET'));
    // A restart and the expiry of the single-result snapshot don't erase history.
    const expected=get().history;
    t+=2*3600000;
    trace=new AmbientTrace(opts);
    assert.deepStrictEqual(get().history,expected);
    assert.strictEqual(get().latest,null);
    assert.strictEqual(fs.statSync(trace.history.file).mode&0o777,0o600);
    const bad=JSON.parse(fs.readFileSync(file,'utf8'));
    bad.strobeHistory[0].private='raw data';
    bad.strobeHistory.push(...[{at:t+10000000},{nrc:'78'},{startAt:-1},{speedAgeMs:3001}].map(m=>Object.assign({},event,m)));
    fs.writeFileSync(file,JSON.stringify(bad));
    assert.deepStrictEqual(get().history,expected);
    const built=archive(),raw=zlib.gunzipSync(built.packed),name='observations/strobe-history.json';
    const b=Buffer.from(JSON.stringify({schema:1,events:expected})+'\n');
    assert(!raw.includes('raw data')&&raw.includes(b)&&raw.includes(name));
    assert.strictEqual(built.manifest.files.find(f=>f.name===name).sha256,crypto.createHash('sha256').update(b).digest('hex'));
    assert.strictEqual(built.manifest.recordings.length,0);
    for(let i=0;i<19;i++){t++;trace.leverDenied(false);}
    assert.strictEqual(get().history.length,16);
    assert.strictEqual(get().history[0].at,t-15);
    t+=86400001;
    assert.deepStrictEqual(get().history,[]);
    trace=new AmbientTrace(opts);
    assert.strictEqual(trace.history.rows.length,0);
    assert.throws(()=>archive(),/no-reports/);
    const old={schema:1,producer:'ambient_config',epoch:'0'.repeat(24),rows:[],lastExterior:event};
    fs.writeFileSync(file,JSON.stringify(old));
    assert.strictEqual(exteriorObservations(file,event.at).supported,false);
    assert.strictEqual(exteriorObservations(file,event.at).latest.nrc,'22');
    console.log('Strobe history: moving refusal, trigger, no false NRC, cleanup, SET, restart, export, UI, limits and compatibility passed');
}
run().then(()=>{
    for(const f of fs.readdirSync(dir))fs.unlinkSync(path.join(dir,f));
    fs.rmdirSync(dir);
},e=>{console.error(e);process.exitCode=1;});
