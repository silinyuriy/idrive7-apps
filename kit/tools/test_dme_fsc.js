'use strict';
// Synthetic TASU frames only. Also runs against the staged app after build.py.
const assert=require('assert'),path=require('path'),fs=require('fs'),os=require('os'),vm=require('vm'),zlib=require('zlib');
const source=path.resolve(__dirname,'../../apps/silin_cabin_diag');
const dir=process.argv[2]?path.resolve(process.argv[2]):source;
const {Recorder}=require(path.join(dir,'recorder'));
const {collect}=require(path.join(dir,'archive'));
const {drawPage}=require(path.join(dir,'page'));
const {decodeFsc,remoteStartFault}=require(path.join(dir,'dme_fsc'));
const {Diag}=require(process.argv[2]?path.join(dir,'kit/diag'):'../runtime/diag');
const version=require(path.join(source,'app.json')).version;
const ID='22F150',SWT='31010F1F04',DTC='19020C';
const who='62F1500F26E8',header='71010F1F0400000002',other='ABCD1234569876';
const record='017C0001000201',good=header+other+record,withFault='5902FF123456091F211309';
const buf=h=>Buffer.from(h,'hex');
const wait=()=>new Promise(resolve=>setImmediate(resolve));
const mockSource=fs.readFileSync(path.join(dir,'dme_fsc.js'),'utf8');
function load(Diagnostic){
    const wrapper={exports:{}};
    vm.runInNewContext(mockSource,{module:wrapper,Buffer,Uint8Array,require(n){
        assert.strictEqual(n,'./kit/diag');return {Diag:Diagnostic};
    }});
    return wrapper.exports.startFscCheck;
}
const start=process.argv[2]?require(path.join(dir,'dme_fsc')).startFscCheck:load(Diag);

// Keep the status distinct from the certificate byte, type and global states.
for(const [state,status] of ['absent','loaded','accepted','rejected','cancelled','unknown-state'].entries()){
    const raw=buf(header+other+'017C0001020'+state+'01'+other);
    for(const input of [raw,Array.from(raw),new Uint8Array(raw)]){
        assert.deepStrictEqual(decodeFsc(input),{status,upgrade:'0001',state:'0'+state});
    }
}
assert.deepStrictEqual(decodeFsc(buf(header+'017C000100FF01')),{status:'unknown-state',upgrade:'0001',state:'FF'});
assert.deepStrictEqual(decodeFsc(buf(header+'017C0002000201')),{status:'other-index',upgrade:'0002'});
assert.deepStrictEqual(decodeFsc(buf('7F317F')),{status:'refused',nrc:'7F'});
assert.deepStrictEqual(decodeFsc(buf('71010F1F0403')),{status:'swt-error',swt:'03'});
assert.strictEqual(decodeFsc(null).status,'no-response');
assert.strictEqual(decodeFsc(buf('7F3178')).status,'no-response');
assert.strictEqual(decodeFsc(buf(header)).status,'not-listed');
assert.strictEqual(decodeFsc(buf(header+'0000017C000201')).status,'not-listed');
assert.strictEqual(decodeFsc(buf(good+record)).status,'ambiguous');
assert.strictEqual(decodeFsc(buf(good+'017C0002000301')).status,'ambiguous');
for(const raw of ['','0000','7F227F','7F3131FF',header.slice(0,-2),good.slice(0,-2),good+'00',
    good.replace('1F04','1F05'),good.replace('7101','7103'),good.replace('7101','6201')]){
    assert.strictEqual(decodeFsc(buf(raw)).status,'unknown-format');
}
for(const bad of [256,-1,NaN,null,undefined,1.5,'1',true]){
    const raw=Array.from(buf(good));raw[9]=bad;assert.strictEqual(decodeFsc(raw).status,'unknown-format');
}
assert.strictEqual(remoteStartFault(buf(withFault)),'reported');
assert.strictEqual(remoteStartFault(buf('5902FF1F211304')),'reported');
assert.strictEqual(remoteStartFault(buf('5902FF1F21130900')),'unavailable');
assert.strictEqual(remoteStartFault(buf('590AFF1F211309')),'unavailable');
assert.strictEqual(remoteStartFault(buf('5902FF1F211409')),'not-reported');
assert.strictEqual(remoteStartFault(buf('5902FF1F211300')),'not-reported');
assert.strictEqual(remoteStartFault(buf('5902001F211309')),'unavailable');
assert.strictEqual(remoteStartFault(buf('7F1931')),'unavailable');

function fixture(hook,custom){
    let frame;
    const link={calls:[],results:[],closed:0,now:1000,alive:true};
    const proxy={shutdown(){link.closed++;}};
    const signals={
        async proxy(iface,instance){
            assert.strictEqual(iface,'com.harman.infotainment.systemfunctions.tasu.tasu.InternalTasu');
            assert.strictEqual(instance,'SystemFunctionsInternalTasuInst1');
            return proxy;
        },
        async on(p,n,receive){assert.strictEqual(p,proxy);assert.strictEqual(n,'sendTasuResponse');frame=receive;},
        async onAvailable(p,fn){assert.strictEqual(p,proxy);fn(true);},
        async call(p,n,a,ms){
            assert.strictEqual(n,'sendTasuRequest');assert.strictEqual(p,proxy);
            assert.strictEqual(a.targetAddress,0x12);assert.strictEqual(a.sourceAddress,0xF2);
            assert.strictEqual(a.deadlockTime,0);assert.strictEqual(a.subroutineID,0);
            assert(ms<=1800);assert.strictEqual(a.udsDataLength,a.udsData.length);
            const bytes=Buffer.concat([Buffer.from([a.serviceID]),a.udsData]).toString('hex').toUpperCase();
            link.calls.push(bytes);
            return hook(bytes,link)||'NO_ERROR';
        }
    };
    link.frame=(raw,addr=0x12)=>frame({udsResponse:Buffer.concat([Buffer.from([0,0,0,0,0,0,addr,0,0]),buf(raw)]),errorCode:0});
    link.options={signals,start:1000,deadline:16000,now:()=>link.now,live:()=>link.alive,done:v=>link.results.push(v)};
    link.check=(custom||start)(link.options);
    return link;
}
async function run(answers,expect,status){
    const f=fixture((q,l)=>{if(answers[q])l.frame(answers[q]);});
    for(let i=0;i<5;i++)await f.check.poll();
    assert.deepStrictEqual(f.calls,expect);assert.strictEqual(f.closed,1);
    assert.strictEqual(f.results.length,1);assert.strictEqual(f.results[0].status,status);
    return f.results[0];
}
async function protocol(){
    const map=require('../../apps/live_data/builtin/sgbd_index.json');
    for(const key of Object.keys(map).filter(k=>k.slice(0,3)==='12 ')){
        if(map[key]==='DME8FF_R')await run({[ID]:'62F150'+key.slice(3),[SWT]:good},[ID,SWT],'accepted');
        else await run({[ID]:'62F150'+key.slice(3)},[ID],'unsupported');
    }
    await run({[ID]:'62F1500F2680'},[ID],'unsupported');
    await run({[ID]:who+'01'},[ID],'unknown-format');
    await run({[ID]:'7F2231'},[ID],'refused');
    const negative=await run({[ID]:who,[SWT]:'7F317E',[DTC]:withFault},[ID,SWT,DTC],'refused');
    assert.strictEqual(negative.nrc,'7E');assert.strictEqual(negative.fault1F2113,'reported');
    const missing=await run({[ID]:who,[SWT]:header+other,[DTC]:'5902FF'},[ID,SWT,DTC],'not-listed');
    assert.strictEqual(missing.fault1F2113,'not-reported');
    await run({[ID]:who,[SWT]:'7F3121'},[ID,SWT],'refused');
    const busy=fixture(()=>'APP_REQUEST_TEMPORARILY_NOT_ACCEPTED');
    await busy.check.poll();await busy.check.poll();
    assert.deepStrictEqual(busy.calls,[ID]);assert.strictEqual(busy.results[0].status,'busy');
    const unavailable=fixture(()=>{throw Error('private data');});
    await unavailable.check.poll();assert.strictEqual(unavailable.results[0].status,'transport-error');
    assert(!JSON.stringify(unavailable.results).includes('private'));
    const f=fixture((q,l)=>{
        if(q===ID){l.frame(who,0x63);l.frame('62F1510F2680');l.frame(who);}
        if(q===SWT){
            l.frame('7F3178');l.frame('7F2211');l.frame('71010F1F0300');l.frame(good,0x63);l.frame(good,0x40);
            l.frame(header+'017C0001020301');
        }
    });
    await Promise.all([f.check.poll(),f.check.poll()]);assert.deepStrictEqual(f.calls,[ID]);
    await f.check.poll();assert.strictEqual(f.results[0].status,'rejected');
    assert.deepStrictEqual(f.calls,[ID,SWT]);
    const noReply=fixture((q,l)=>{if(q===ID)l.frame(who);else l.frame(good,0x63);});
    await noReply.check.poll();await noReply.check.poll();
    assert.strictEqual(noReply.results[0].status,'no-response');
    assert.deepStrictEqual(noReply.calls,[ID,SWT]);
}
async function boundary(){
    // Exercise guard itself, including changes to the SWT operation in the
    // SDK, target ECU, service, a duplicate call and a delayed call on Stop.
    let checks=0,last;
    const guarded=load(class extends Diag{
        async send(target,sid,data,options){
            const request={sourceAddress:0xF2,targetAddress:target,serviceID:sid,subroutineID:0,
                udsData:Buffer.from(data),udsDataLength:data.length,deadlockTime:0};
            const send=patch=>this.signals.call(this.p,'sendTasuRequest',Object.assign({},request,patch),1200);
            for(const patch of [{sourceAddress:0xF1},{targetAddress:0x63},{targetAddress:0xDF},{serviceID:0x10},
                {serviceID:0x14},{serviceID:0x2E},{serviceID:0x27},{udsDataLength:data.length+1},{subroutineID:1},
                {udsData:buf('010F1F01')},{udsData:buf('010F1F0400')},{udsData:buf('F190')},
                {serviceID:0x31,udsData:buf('010F1F03'),udsDataLength:4}]){
                assert.throws(()=>send(patch),/blocked DME/);checks++;
            }
            const verdict=await super.send(target,sid,data,options);
            assert.throws(()=>send({}),/blocked DME/);last=send;return verdict;
        }
    });
    const f=fixture((q,l)=>l.frame({[ID]:who,[SWT]:'7F3131',[DTC]:withFault}[q]),guarded);
    for(let i=0;i<4;i++)await f.check.poll();
    assert.deepStrictEqual(f.calls,[ID,SWT,DTC]);assert.strictEqual(checks,39);
    assert.throws(()=>last({}),/blocked DME/);assert.strictEqual(f.results[0].nrc,'31');
    let ready;
    const late=fixture(()=>{});
    const p={shutdown(){late.closed++;}};
    late.options.signals.proxy=()=>new Promise(resolve=>{ready=resolve;});
    const waiting=late.check.poll();late.check.stop();ready(p);await waiting;
    assert.strictEqual(late.closed,1);assert.deepStrictEqual(late.calls,[]);
    const deadline=fixture((q,l)=>l.frame(who));
    await deadline.check.poll();deadline.now=16000;await deadline.check.poll();deadline.check.stop();
    assert.deepStrictEqual(deadline.calls,[ID]);assert.deepStrictEqual(deadline.results,[]);
}
async function recorder(){
    const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'fsc-g30-'));
    let now=1000,slow=false,stage='ok',cancelPanic;
    const link=fixture((q,l)=>{
        if(q===ID)l.frame(who);
        if(q===SWT&&!slow)l.frame(stage==='ok'?good:'7F317F');
        if(q===DTC)l.frame(withFault);
    });
    const make=enabled=>new Recorder({dataDir,signals:link.options.signals,onPanic:fn=>{cancelPanic=fn;}},
        {now:()=>now,bdcEnabled:enabled,fscFactory:start});
    let rec=make(true);
    function tick(){now+=750;rec.tick();return wait();}
    async function begin(){
        assert(rec.request('fsc'));assert(!rec.request('order'));await wait();await tick();
    }
    try{
        await tick();assert.deepStrictEqual(link.calls,[],'no automatic read');
        await begin();
        assert.deepStrictEqual(link.calls,[ID,SWT]);
        const saved=rec.view('fsc').report;
        assert.strictEqual(saved.fsc017C.status,'accepted');assert.strictEqual(saved.fsc017C.index,'0F26E8');
        assert.strictEqual(saved.end,'checked');assert.strictEqual(link.closed,1);
        stage='nrc';await begin();await tick();
        const report=rec.view('fsc').report;
        assert.strictEqual(report.fsc017C.nrc,'7F');assert.strictEqual(report.fsc017C.fault1F2113,'reported');
        assert.strictEqual(report.fsc017C.status,'refused');
        const built=collect(dataDir,rec.snapshot(),null);
        const archive=zlib.gunzipSync(built.packed);
        assert.strictEqual(built.manifest.version,version);assert.strictEqual(built.manifest.recordings.length,2);
        assert(archive.includes('recordings/fsc-'+saved.id+'.json'));
        assert(archive.includes('"fsc017C"'));assert(archive.includes('BMW Diagnostics '+version));
        for(const bytes of [good,other,withFault]){
            assert(!archive.includes(buf(bytes)));assert(!archive.includes(bytes));assert(!archive.includes(bytes.toLowerCase()));
            assert(!archive.includes(buf(bytes).toString('base64')));assert(!archive.includes(Array.from(buf(bytes)).join(',')));
        }
        // Stop, watchdog and worker restart must never reuse the previous
        // result or launch another read, even if an old response arrives.
        slow=true;
        await begin();assert(rec.request('fsc'));link.frame(good);await tick();
        assert.strictEqual(rec.view('fsc').report.end,'user-stop');assert(!rec.view('fsc').report.fsc017C);
        await begin();now+=16000;await tick();link.frame(good);await tick();
        assert.strictEqual(rec.view('fsc').report.end,'time-limit');assert(!rec.view('fsc').report.fsc017C);
        await begin();cancelPanic(true);link.frame(good);await tick();
        assert.strictEqual(rec.view('fsc').report.end,'panic');assert(!rec.view('fsc').report.fsc017C);
        await begin();rec.close();const n=link.calls.length;
        rec=make(true);await tick();link.frame(good);await tick();
        assert.strictEqual(rec.view('fsc').report.end,'interrupted');assert.strictEqual(n,link.calls.length);
        rec.close();rec=make(false);await tick();assert(rec.request('fsc'));await tick();
        assert.strictEqual(rec.view('fsc').report.end,'unavailable');assert.strictEqual(n,link.calls.length);
    }finally{
        rec.close();for(const name of fs.readdirSync(dataDir))fs.unlinkSync(path.join(dataDir,name));fs.rmdirSync(dataDir);
    }
}
function layout(){
    const theme={text:'#FFFFFF',dim:'#919DAC',ok:'#35D688',warn:'#F9B12A'};
    const fixtures=['accepted','absent','loaded','rejected','cancelled','not-listed','other-index','ambiguous',
        'unknown-format','unknown-state','unsupported','refused','swt-error','no-response','busy','transport-error',
        'unavailable','user-stop','time-limit','interrupted','panic'];
    const Scaled=process.argv[2]&&require(path.join(dir,'kit/canvas')).ScaledCanvas;
    for(const scale of [0.65,1,1.5]){
        const cv=Scaled?new Scaled(1600,520,scale):{textWidth:(s,z)=>s.length*z*0.68};
        const draw=cv.text&&cv.text.bind(cv);
        for(const status of fixtures){
            const lines=[];
            const r={status,index:'0F26E8'};
            if(status==='refused'){r.nrc='7E';r.fault1F2113='reported';}
            if(status==='accepted'){r.upgrade='0001';r.state='02';}
            if(status==='not-listed')r.fault1F2113='not-reported';
            cv.text=(s,x,y,z,c,o)=>{
                assert(x>=0&&x+cv.textWidth(s,z,o)<=1491&&z>=21&&y<=480,s);
                if(lines.length)assert(y-lines[lines.length-1].y>=z,s);
                lines.push({s,y});if(draw)draw(s,x,y,z,c,o);
            };
            const report={endedAt:1797242449000,end:status,fsc017C:r};
            drawPage(cv,theme,{mode:'fsc',phase:'ready',report});
            const visible=lines.map(r=>r.s).join(' ');
            assert(visible.includes('UTC'));assert(visible.includes('0F26E8'));
            assert.strictEqual(visible.includes('принял код'),status==='accepted');
            assert.strictEqual(visible.includes('об отсутствии кода'),status==='absent');
            if(status==='refused'){
                assert(visible.includes('NRC 7E')&&visible.includes('1F2113'));
                assert(visible.includes('DME отклонил')&&visible.includes('Статус FSC неизвестен')&&visible.includes('ISTA'));
            }
        }
    }
}
(async()=>{
    await protocol();await boundary();await recorder();layout();
    console.log('DME 017C: identity, SWT states, isolation, NRC, 1F2113, cancellation, minimal export and UI passed');
})().catch(err=>{console.error(err);process.exitCode=1;});
