'use strict';
// Integration test of the actual 1.1.5 packaged recorder, signals.js,
// ReadOnlyDiag and Diag. Only the native SOME/IP binding and ECU are simulated.
// No hardware, vehicle network or production service is contacted.
const assert=require('assert'),fs=require('fs'),path=require('path'),os=require('os'),Module=require('module');
const root=path.resolve(__dirname,'../..','dist/silin_cabin_diag');
const src=path.join(root,'source'),js=path.join(src,'javascript');
const IFACE='com.harman.infotainment.systemfunctions.tasu.tasu.InternalTasu',INSTANCE='SystemFunctionsInternalTasuInst1';
const manifest=JSON.parse(fs.readFileSync(path.join(src,'manifest.json'),'utf8'));
const plan=JSON.parse(fs.readFileSync(path.join(js,'diagnostic-plan.json'),'utf8'));
assert.strictEqual(plan.bdcProbe,true,'fixture must enable BDC via actual build');
assert.deepStrictEqual(manifest.proxies[IFACE],{instances:INSTANCE,methods:['sendTasuRequest'],broadcasts:['sendTasuResponse']});
const cfgDir=path.join(root,'someipInterfaces'),cfgFile=path.join(cfgDir,IFACE.replace(/\./g,'_')+'.json');
if(!fs.existsSync(cfgDir))fs.mkdirSync(cfgDir);
// A mock installer-generated definition, not an actual BMW native interface file.
fs.writeFileSync(cfgFile,JSON.stringify({name:IFACE,fixture:true}));
let mode='ok',calls=[],samples=[],shutdowns=0,proxies=0,active=false;
const native={
  async buildProxy(cfg,instance){
    assert.strictEqual(cfg.fixture,true);assert.strictEqual(cfg.name,IFACE);assert.strictEqual(instance,INSTANCE);
    proxies++;let handler=null,closed=false;
    const proxy={
      async init(){},
      async subscribe(o){assert.strictEqual(o.name,'sendTasuResponse');handler=o.onReceive;},
      async subscribeToAvailability(fn){fn(mode!=='no-provider');},
      isAvailable(){return mode!=='no-provider';},
      async shutdown(){closed=true;shutdowns++;},
      async callMethod(name,arg){
        assert(!closed);assert(active,'no traffic outside explicit recording');
        assert.strictEqual(name,'sendTasuRequest');assert.strictEqual(arg.targetAddress,0x40);
        assert.strictEqual(arg.sourceAddress,0xf2);assert.strictEqual(arg.serviceID,0x22);
        assert.strictEqual(arg.subroutineID,0);assert.strictEqual(arg.udsDataLength,2);
        const did=Buffer.from(arg.udsData).toString('hex').toUpperCase();
        assert(['F150','E4B4'].includes(did));calls.push({did,at:Date.now()});
        let uds;
        if(did==='F150'){
          uds=mode==='wrong-index'?[0x62,0xf1,0x50,0x0f,0x20,0x50]:[0x62,0xf1,0x50,0x0f,0x26,0x80];
        }else if(mode==='nrc'){uds=[0x7f,0x22,0x31];}
        else if(mode==='short'){uds=[0x62,0xe4,0xb4,1];}
        else if(mode==='timeout'){return 'NO_ERROR';}
        else{assert(samples.length>0,'unexpected extra sampling');uds=[0x62,0xe4,0xb4,samples.shift()].concat(new Array(17).fill(0));}
        // Exercise the real diag.js decoder: native event includes its 9-byte
        // TASU transport header, source ECU at byte 6, UDS payload from byte 9.
        const header=Buffer.alloc(9);header[6]=0x40;
        setImmediate(()=>{if(!closed&&handler)handler({errorCode:'NO_ERROR',udsResponse:Buffer.concat([header,Buffer.from(uds)])});});
        return 'NO_ERROR';
      }
    };
    return proxy;
  }
};
const original=Module._load;
Module._load=function(n,parent,isMain){if(n==='someip')return native;return original.apply(this,arguments);};
const signals=require(path.join(js,'kit','signals.js'));
const {Recorder}=require(path.join(js,'recorder.js'));
Module._load=original;
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function waitFor(fn,timeout){
  const end=Date.now()+timeout;
  while(Date.now()<end){if(fn())return;await sleep(20);}
  throw Error('condition timed out');
}
const log={info(){},warn(){},error(){}};
async function runCase(which,values,predicate,check,missing){
  mode=which;calls=[];samples=values.slice();active=false;
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'bdc-e2e-'));
  if(missing)fs.unlinkSync(cfgFile);
  const rec=new Recorder({dataDir:dir,signals,log},{setInterval:fn=>setInterval(fn,30)}).start();
  try{
    await sleep(100);assert.strictEqual(calls.length,0,'autostart must not query BDC');
    active=true;assert(rec.request('set'));
    await waitFor(()=>{const s=rec.snapshot().session;return s&&predicate(s.sources.find(q=>q.tag==='bdc-set'));},15000);
    assert(rec.request('set'));active=false;
    const finished=rec.snapshot().reports.set;
    assert(finished&&finished.end==='user-stop');
    const before=calls.length;await sleep(900);assert.strictEqual(calls.length,before,'stop must end sampling');
    check(finished.sources.find(q=>q.tag==='bdc-set'),finished.events,calls);
    console.log('PASS '+which+' '+JSON.stringify({calls:calls.map(q=>q.did),entry:finished.sources.find(q=>q.tag==='bdc-set')}));
  }finally{active=false;rec.close();if(missing)fs.writeFileSync(cfgFile,JSON.stringify({name:IFACE,fixture:true}));}
}
async function run(){
  await runCase('ok',[0,1,1,0,1,0,1,0],e=>e&&e.presses===3&&e.releases===3,(e,events,req)=>{
    assert.strictEqual(e.index,'0F2680');assert.strictEqual(e.samples,8);
    assert.deepStrictEqual(req.map(q=>q.did),['F150'].concat(new Array(8).fill('E4B4')));
    assert.strictEqual(events.filter(x=>x[1]==='bdc.SET.press').length,3);
    assert.strictEqual(events.filter(x=>x[1]==='bdc.SET.release').length,3);
    assert(req.slice(1).every((q,i)=>q.at-req[i].at>=700),'pacing respected');
  });
  const unavailable=e=>e&&e.status==='unavailable'&&e.end;
  await runCase('wrong-index',[],unavailable,(e,ev,c)=>assert.deepStrictEqual(c.map(q=>q.did),['F150']));
  await runCase('nrc',[],unavailable,(e,ev,c)=>{assert(e.detail.includes('NRC 31'));assert.deepStrictEqual(c.map(q=>q.did),['F150','E4B4']);});
  await runCase('short',[],unavailable,(e,ev,c)=>{assert(e.detail.includes('unexpected'));assert.strictEqual(c.length,2);});
  await runCase('timeout',[],unavailable,(e,ev,c)=>{assert(e.detail.includes('no BDC reply'));assert.strictEqual(c.length,2);});
  await runCase('missing-native-config',[],unavailable,(e,ev,c)=>{assert(e.detail.includes('native config missing'));assert.strictEqual(c.length,0);},true);
  assert(shutdowns>=5);
  console.log('End-to-end simulation: actual package, manifest, native proxy initialization, UDS decoder, persistence and stop passed. No real BDC tested.');
}
run().catch(e=>{console.error(e.stack);process.exitCode=1;});
