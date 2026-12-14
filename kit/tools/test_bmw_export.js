'use strict';
const assert=require('assert'),fs=require('fs'),os=require('os'),path=require('path'),zlib=require('zlib'),crypto=require('crypto'),net=require('net'),http=require('http');
const {collect,retain}=require('../../apps/silin_cabin_diag/archive');
const {Transfer,control,decode,privateIP,TTL}=require('../../tools/bmw-diag-export/files/server');
const firewall=require('../../tools/bmw-diag-export/files/firewall');
const app=require('../../apps/silin_cabin_diag/app.json'),repo=require('../../mgu-repo.json'),tool=require('../../tools/bmw-diag-export/component.json');
assert.strictEqual(app.requires[tool.id],tool.version);
assert(repo.components.some(c=>c.id===tool.id&&c.path==='tools/bmw-diag-export'));
assert(privateIP('192.168.10.1')&&!privateIP('127.0.0.1')&&!privateIP('8.8.8.8'));
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'bmw-export-'));
const s=(i,mode)=>({id:i.toString(16).padStart(24,'0'),mode,startedAt:i*1000,endedAt:i*1000+100,end:'user-stop',events:[[0,'sample','1'],[10,'sample','1'],[50,'sample','0']]});
function untar(b){
    const raw=zlib.gunzipSync(b),files={};let p=0;
    while(p+512<=raw.length&&raw[p]){
        const h=raw.slice(p,p+512),name=h.slice(0,100).toString().split('\0')[0],len=parseInt(h.slice(124,136).toString(),8);
        const expected=parseInt(h.slice(148,156).toString(),8),copy=Buffer.from(h);copy.fill(32,148,156);
        assert.strictEqual(copy.reduce((n,x)=>n+x,0),expected);files[name]=raw.slice(p+512,p+512+len);
        p+=512+Math.ceil(len/512)*512;
    }return files;
}
function get(url,method,host){
    return new Promise((resolve,reject)=>{const u=require('url').parse(url),q=http.request({hostname:u.hostname,port:u.port,path:u.path,method:method||'GET',headers:host?{Host:host}:{}},r=>{
        const parts=[];r.on('data',b=>parts.push(b));r.on('end',()=>resolve({status:r.statusCode,body:Buffer.concat(parts)}));});q.on('error',reject);q.end();});
}
async function run(){
    const meta={};for(let i=1;i<=11;i++)retain(dir,s(i,'set'),meta);
    assert.strictEqual(meta.historyPruned,2);const state={reports:{set:s(11,'set'),cluster:s(12,'cluster'),palette:s(13,'palette')},historyPruned:meta.historyPruned};
    const a=collect(dir,state,{ok:true,set:'set schema',cluster:'cluster schema',palette:'palette schema'});
    assert(fs.readFileSync(path.join(dir,'bmw-diagnostics-latest.tar.gz')).equals(a.packed));
    assert.strictEqual(a.manifest.recordings.length,11);const files=untar(a.packed);
    for(const f of a.manifest.files)assert.strictEqual(crypto.createHash('sha256').update(files[f.name]).digest('hex'),f.sha256);
    assert.strictEqual(JSON.parse(files['recordings/cluster-'+s(12,'cluster').id+'.json']).events.length,3);
    // A full existing history, then several short FSC checks and a new drive.
    // Each rotation must preserve the other pool, including file contents.
    for(let i=14;i<=18;i++)retain(dir,s(i,'fsc'),state);
    const mixed=collect(dir,state,null),after=untar(mixed.packed);
    assert.strictEqual(mixed.manifest.historyPruned,4);
    for(const key of Object.keys(files).filter(k=>k.startsWith('recordings/')))assert(files[key].equals(after[key]));
    const fsc=Object.keys(after).filter(k=>k.startsWith('recordings/fsc-'));
    assert.strictEqual(fsc.length,3);
    assert(fsc.includes('recordings/fsc-'+s(18,'fsc').id+'.json'));
    retain(dir,s(19,'cluster'),state);
    const final=collect(dir,state,null),rotated=untar(final.packed);
    assert.strictEqual(final.manifest.historyPruned,5);
    for(const key of fsc)assert(after[key].equals(rotated[key]));
    assert.throws(()=>collect(dir,{session:s(1,'set')},null),/recording-active/);
    assert(decode(a.packed.toString('base64')).equals(a.packed));assert.strictEqual(decode('bad'),null);
    let time=1000;const t=new Transfer({address:()=> '127.0.0.1',port:0,now:()=>time}),srv=control(t);
    await new Promise(r=>srv.listen(0,'127.0.0.1',r));
    const client=net.connect(srv.address().port,'127.0.0.1');
    const v=await new Promise((resolve,reject)=>{let buf='';client.on('error',reject);client.on('connect',()=>client.write(JSON.stringify({cmd:'publish',data:a.packed.toString('base64')})+'\n'));client.on('data',b=>{buf+=b;if(buf.includes('\n'))resolve(JSON.parse(buf));});});
    assert(v.ok);assert((await get(v.url)).body.equals(a.packed));
    assert.strictEqual((await get(v.url,'HEAD')).body.length,0);
    assert.strictEqual((await get(v.url.replace(/\/[0-9a-f]{32}\//,'/00000000000000000000000000000000/'))).status,404);
    assert.strictEqual((await get(v.url,'POST')).status,405);assert.strictEqual((await get(v.url,'GET','evil.invalid')).status,421);
    time+=TTL+1;t.tick();assert.strictEqual(t.active,null);client.destroy();srv.close();
    const calls=[],nft=async args=>{calls.push(args);return 'tcp dport 9999 accept comment "other" # handle 8\n tcp dport 8476 accept comment "'+firewall.TAG+'" # handle 12\n';};
    await firewall.open(nft);assert(calls.some(x=>x.join(' ').includes('handle 12')));assert(!calls.some(x=>x.join(' ').includes('handle 8')));assert(calls[calls.length-1].includes('"wlan_bridge"')&&calls[calls.length-1].includes('8476'));
    console.log('BMW archive: retained sessions, exact duplicate events, USTAR SHA-256, token-protected real HTTP transfer, expiry and scoped firewall passed');
}
run().catch(e=>{console.error(e.stack);process.exit(1);});
