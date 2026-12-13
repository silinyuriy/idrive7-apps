'use strict';
const assert=require('assert'),fs=require('fs'),os=require('os'),path=require('path');
const {AmbientTrace,WINDOW}=require('../../apps/ambient_config/diagnostic_trace');
const {startAmbientProbe,read,latestExterior,FILE}=require('../../apps/silin_cabin_diag/ambient_probe');
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ambient-trace-')),file=path.join(dir,'trace.json');
let now=1000,events=[],entry={},cursor={};
const scene={kind:'solid',profile:'tiffany-pink-v2',upper:{rgb:[22,255,225],bright:100},lower:{rgb:[255,45,170],bright:100}};
const trace=new AmbientTrace({file,now:()=>now});
trace.original();now=2000;
const probe=startAmbientProbe((k,v)=>events.push([k,v]),entry,{file,now:()=>now,startedAt:now,cursor});
probe.poll();assert.strictEqual(entry.status,'available');assert(!events.some(e=>e[0]==='ambient.trace.original'));
now+=10;trace.favourite(3,scene);trace.target('own');trace.scene(scene,'favourite',[{bus:0},{bus:1}],'ready',false);
now+=10;const q=trace.request({frame:[0xda,0x5e,1,1,100,22,254,225,60],lights:[{loc:5}]},0x40);
now+=200;trace.response(q,[0x6e,0xda,0x5e]);trace.drain('first-drain','ready',{first:220,last:220,acked:new Set([1]),expected:[1],refused:0});
probe.poll();
const actual=events.filter(e=>e[0]!=='ambient.trace.connection');
assert.deepStrictEqual(actual.map(e=>e[0]),['ambient.trace.favourite','ambient.trace.target','ambient.trace.scene','ambient.trace.request','ambient.trace.response','ambient.trace.drain']);
assert.deepStrictEqual(actual[0][1].values,[3,'solid','tiffany-pink-v2',22,255,225,100,255,45,170,100]);
assert.deepStrictEqual(actual[3][1].values,[64,0,1,1,100,22,254,225,60,[5]]);
assert.deepStrictEqual(actual[4][1].values,[q.id,200,'ack',null]);
const n=events.length;probe.poll();assert.strictEqual(events.length,n,'no duplicate polls');
const resumed=startAmbientProbe((k,v)=>events.push([k,v]),entry,{file,now:()=>now,startedAt:2000,cursor});resumed.poll();assert.strictEqual(events.length,n,'resume uses persisted cursor');
now+=WINDOW+1;assert.strictEqual(trace.request({frame:[0xda,0x5e,1,1,100,22,254,225,60]},64),null);
const second=new AmbientTrace({file,now:()=>now});resumed.poll();assert(events.some(e=>e[0]==='ambient.trace.gap'),'producer restart gap');
assert.strictEqual(latestExterior(file,now),null);
const expected=[
    ['Strobe stopped','set-pressed','set-pressed'],
    ['Strobe stopped','set-unavailable','set-unavailable'],
    ['Strobe stopped','beam-signal','beam-signal'],
    ['Strobe stopped','indicator','indicator'],
    ['Strobe stopped','untrusted source','stopped'],
    ['Strobe stopped: refused (no answer)',null,'no-data'],
    ['Strobe not started: standstill not confirmed',null,'stationary-check'],
    ['Light show stopped: the car standing still (light show): no',null,'stationary-check'],
    ['Strobe: the body controller refused the diagnostic session',null,'session-unconfirmed'],
    ['Strobe not started: the lights rest 15 s more',null,'cooldown'],
    ['Strobe stopped: the headlights got hot (105 °C)',null,'temperature'],
    ['Strobe done (30 s)',null,'time-limit']
];
for(const [note,src,reason] of expected){
    second.exterior(note,src,null);
    assert.deepStrictEqual(latestExterior(file,now),{at:now,mode:note.startsWith('Light')?'show':'strobe',reason,speedSample:'unknown'});
}
assert.strictEqual(read(file).rows.length,1,'no palette events injected');
assert.strictEqual(latestExterior(file,now-1),null);
assert.strictEqual(latestExterior(file,now+3600001),null);
for(const [target,unit] of [['the body controller','bdc'],['40','bdc'],['the headlights','headlights'],['43','headlights']]){
    second.exterior('Strobe: '+target+' refused the diagnostic session (NRC 22)',null,null);
    assert.deepStrictEqual(latestExterior(file,now),{at:now,mode:'strobe',reason:'negative-reply',nrc:'22',
        speedSample:'unknown',stage:'session',unit});
}
second.lastExterior.unit='unexpected';second.original();
assert.strictEqual(latestExterior(file,now).unit,undefined);
now=Date.now()-50;
second.exterior('Strobe stopped: refused (NRC 22)',null,true);
second.lastExterior.private='never export this';second.original();
const outcome={at:now,mode:'strobe',speedSample:'nonzero',reason:'negative-reply',nrc:'22'};
assert.deepStrictEqual(latestExterior(file,now),outcome);
const {collect}=require('../../apps/silin_cabin_diag/archive');
const open=fs.openSync;
try{
    fs.openSync=(fn,flags,mode)=>open(fn===FILE?file:fn,flags,mode);
    const a=collect(dir,{},null);
    assert.deepStrictEqual(a.exterior,outcome);
    const raw=require('zlib').gunzipSync(a.packed).toString('utf8');
    assert(raw.includes('observations/last-exterior.json')&&raw.includes(JSON.stringify(outcome)));
    assert(!raw.includes('never export this')&&!raw.includes('set-pressed'));
    assert.strictEqual(a.manifest.recordings.length,0);
    second.lastExterior.nrc='unknown';second.original();
    assert.throws(()=>collect(dir,{},null),/no-reports/);
}finally{fs.openSync=open;}
fs.unlinkSync(path.join(dir,'bmw-diagnostics-latest.tar.gz'));
second.exterior('Strobe stopped','set-pressed',false);
assert.strictEqual(latestExterior(file,now).speedSample,'zero');
new AmbientTrace({file,now:()=>now});
assert.strictEqual(latestExterior(file,now),null,'restart clears previous snapshot');
fs.unlinkSync(file);fs.symlinkSync('/etc/passwd',file);assert.throws(()=>read(file));resumed.poll();assert.strictEqual(entry.status,'unavailable');
fs.unlinkSync(file);fs.writeFileSync(file,Buffer.alloc(129*1024));assert.throws(()=>read(file));fs.unlinkSync(file);fs.rmdirSync(dir);
console.log('Ambient trace: exact saved RGB versus transmitted bytes, timestamps, responses, pre-test exclusion, restart/cursor and safe reads passed');
