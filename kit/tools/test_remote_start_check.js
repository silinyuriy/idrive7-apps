'use strict';
const assert=require('assert'),fs=require('fs'),os=require('os'),path=require('path'),zlib=require('zlib');
const {option1CR,startCheck}=require('../../apps/silin_cabin_diag/remote_start_check');
const {Recorder}=require('../../apps/silin_cabin_diag/recorder');
const {collect}=require('../../apps/silin_cabin_diag/archive');

function packed(options,series,marker){
    const encode=text=>text.split('').map(c=>('00000'+(c.charCodeAt(0)-32).toString(2)).slice(-6)).join('');
    let b=encode('0322'+(series||'G030')+'71BH0475KGSW')+(marker||'1000')+encode(options)+'0000000000';
    while(b.length%8)b+='0';
    const data=[3].concat(b.match(/.{8}/g).map(s=>parseInt(s,2)));
    return Buffer.from([0x62,0x3f,6,data.length>>8,data.length%256].concat(data));
}
const fa=packed('2051CR4UR');
assert.strictEqual(option1CR(packed('205'.repeat(120)+'1CR')),'present');
for(const v of [0,255]){
    const bad=Buffer.from(fa);bad[5]=v;
    assert.strictEqual(option1CR(bad),'unknown-format');
}
const truncated=Buffer.from(fa.slice(0,-2));
truncated[4]=truncated.length-5;
assert.strictEqual(option1CR(truncated),'unknown-format');
for(const codes of ['1CR','2051CR','1CR205','2051CR4UR'])assert.strictEqual(option1CR(packed(codes)),'present');
for(const codes of ['1CA2054UR','1C11R0','X1CR00'])assert.strictEqual(option1CR(packed(codes)),'not-listed');
for(const invalid of [null,[],fa.slice(0,-1),packed(''),packed('1CR','G020'),packed('1CR','G030','0100'),
    packed('1CR?11'),[0x7f,0x22,0x31],Buffer.concat([fa,Buffer.from([0])])]){
    assert(['refused','unknown-format','no-response'].includes(option1CR(invalid)));
}
async function test(){
    let reads=0,stops=0,resolve,now=4000;
    const wait=()=>new Promise(done=>setImmediate(done));
    const open=()=>({close(){stops++;},link:{ready:true,available:true,async init(){},
        read(unit,did){assert.deepStrictEqual([unit,did],[0x10,0x3f06]);reads++;return new Promise(f=>{resolve=f;});}}});
    const dir=fs.mkdtempSync(path.join(os.tmpdir(),'order-'));
    const make=()=>new Recorder({dataDir:dir},{now:()=>now,bdcEnabled:true,
        checkFactory:opts=>startCheck(Object.assign({open},opts))});
    let rec=make();
    try{
        rec.tick();assert.strictEqual(reads,0);
        assert(rec.request('order'));await wait();rec.tick();
        assert.strictEqual(reads,1);
        assert(!rec.request('cluster'));
        resolve(fa);await wait();
        const report=rec.view('order').report;
        assert.strictEqual(report.option1CR,'present');assert.strictEqual(stops,1);
        assert(!rec.view('order').active);
        const data=zlib.gunzipSync(collect(dir,rec.snapshot(),null).packed);
        assert(data.includes('recordings/order-'));assert(data.includes('"option1CR":"present"'));
        for(const v of [fa,'71BH','KGSW','4UR',fa.toString('hex')])assert(!data.includes(v));
        assert(rec.request('order'));await wait();assert(rec.request('order'));
        resolve(fa);await wait();assert.strictEqual(rec.view('order').report.end,'user-stop');
        assert(rec.request('order'));await wait();now+=16000;rec.tick();
        resolve(fa);await wait();assert.strictEqual(rec.view('order').report.end,'time-limit');
        assert(rec.request('order'));await wait();rec.close();
        rec=make();rec.tick();resolve(fa);await wait();
        assert.strictEqual(rec.view('order').report.end,'interrupted');assert.strictEqual(reads,4);
        assert.strictEqual(stops,4);
        console.log('1CR: G30 FA, one manual read, cancellation, timeout, restart and minimal export passed');
    }finally{
        rec.close();
        for(const file of fs.readdirSync(dir))fs.unlinkSync(path.join(dir,file));
        fs.rmdirSync(dir);
    }
}
test().catch(err=>{console.error(err);process.exitCode=1;});
