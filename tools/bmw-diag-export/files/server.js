'use strict';
/* SPDX-License-Identifier: GPL-3.0-or-later
 * One explicit publication over a group-restricted local socket. The
 * service does not read arbitrary paths, unpack uploads or execute commands.
 */
const http=require('http'),net=require('net'),os=require('os'),crypto=require('crypto');
const PORT=8476,MAX=3*1024*1024,LINE=Math.ceil(MAX/3)*4+1024,TTL=5*60000,IDLE=20000;
function address(){
    const a=(os.networkInterfaces().wlan_bridge||[]).find(x=>(x.family==='IPv4'||x.family===4)&&!x.internal);
    return a&&privateIP(a.address)?a.address:null;
}
function privateIP(a){return net.isIP(a)===4&&(/^(?:10\.|192\.168\.|172\.(?:1[6-9]|2[0-9]|3[01])\.)/.test(a));}
function decode(s){
    if(typeof s!=='string'||s.length>Math.ceil(MAX/3)*4||s.length%4||!/^[A-Za-z0-9+/]+={0,2}$/.test(s))return null;
    const b=Buffer.from(s,'base64');return b.length>=18&&b.length<=MAX&&b[0]===31&&b[1]===139&&b[2]===8&&b.toString('base64')===s?b:null;
}
class Transfer{
    constructor(opts){const o=opts||{};this.address=o.address||address;this.port=o.port===undefined?PORT:o.port;this.now=o.now||Date.now;
        this.active=null;this.server=null;this.sockets=new Set();this.pending=false;this.lastActivity=this.now();this.requests=0;}
    clear(){if(this.server){try{this.server.close();}catch(e){}this.sockets.forEach(s=>s.destroy());}this.server=null;this.active=null;this.sockets.clear();}
    publish(b,reply){
        if(this.pending){reply({ok:false,error:'busy'});return;}
        const addr=this.address();if(!addr){reply({ok:false,error:'hotspot-off'});return;}
        this.clear();this.pending=true;const token=crypto.randomBytes(16).toString('hex'),expiresAt=this.now()+TTL;
        const server=http.createServer((req,res)=>this.handle(req,res));
        this.server=server;server.maxConnections=8;server.setTimeout(15000);server.keepAliveTimeout=2000;
        server.on('connection',s=>{this.sockets.add(s);s.on('close',()=>this.sockets.delete(s));});
        server.on('clientError',(e,s)=>s.destroy());
        server.once('error',()=>{if(this.server===server){this.pending=false;this.clear();reply({ok:false,error:'listen-failed'});}});
        server.listen(this.port,addr,()=>{
            if(this.server!==server)return;
            this.pending=false;const host=addr+':'+server.address().port;
            this.active={b,token,host,expiresAt};this.requests=0;this.lastActivity=this.now();
            reply({ok:true,url:'http://'+host+'/'+token+'/bmw-diagnostics.tar.gz',expiresAt});
        });
    }
    handle(req,res){
        const a=this.active;
        const reject=(code)=>{res.writeHead(code,{'Cache-Control':'no-store','Content-Length':'0'});res.end();};
        if(!a||this.now()>=a.expiresAt)return reject(404);
        if(++this.requests>100)return reject(429);
        if(req.method!=='GET'&&req.method!=='HEAD')return reject(405);
        if(req.headers.host!==a.host)return reject(421);
        const m=/^\/([0-9a-f]{32})\/bmw-diagnostics\.tar\.gz$/.exec(req.url||'');
        if(!m||!crypto.timingSafeEqual(Buffer.from(m[1],'ascii'),Buffer.from(a.token,'ascii')))return reject(404);
        res.writeHead(200,{'Content-Type':'application/gzip','Content-Length':a.b.length,
            'Content-Disposition':'attachment; filename="bmw-diagnostics.tar.gz"','Cache-Control':'no-store',
            'X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'});
        res.end(req.method==='HEAD'?undefined:a.b);
    }
    tick(){if(this.active&&(this.now()>=this.active.expiresAt||this.address()!==this.active.host.split(':')[0]))this.clear();}
}
function control(transfer){
    let clients=0;
    return net.createServer(sock=>{
        if(clients>=2){sock.destroy();return;}clients++;transfer.lastActivity=transfer.now();
        let parts=[],size=0,ended=false;
        const respond=v=>{if(!sock.destroyed)sock.end(JSON.stringify(v)+'\n');};
        sock.setTimeout(12000,()=>sock.destroy());sock.on('error',()=>{});sock.on('close',()=>{clients--;transfer.lastActivity=transfer.now();});
        sock.on('data',b=>{
            if(ended){sock.destroy();return;}
            size+=b.length;if(size>LINE){ended=true;respond({ok:false,error:'archive-limit'});return;}
            parts.push(b);if(b.indexOf(10)<0)return;
            ended=true;let msg;try{const raw=Buffer.concat(parts,size).toString('utf8');if(raw.indexOf('\n')!==raw.length-1)throw Error();msg=JSON.parse(raw);}
            catch(e){respond({ok:false,error:'invalid-request'});return;}
            parts=[];const bytes=msg&&msg.cmd==='publish'&&Object.keys(msg).length===2?decode(msg.data):null;
            if(!bytes){respond({ok:false,error:'invalid-archive'});return;}
            transfer.publish(bytes,respond);
        });
    });
}
function main(){
    if(process.env.LISTEN_FDS!=='1'||Number(process.env.LISTEN_PID)!==process.pid)process.exit(2);
    const t=new Transfer(),s=control(t);s.listen({fd:3});
    const end=()=>{t.clear();s.close();process.exit(0);};
    setInterval(()=>{t.tick();if(!t.active&&!t.pending&&Date.now()-t.lastActivity>=IDLE)end();},1000);
    process.on('SIGTERM',end);process.on('SIGINT',end);
}
if(require.main===module)main();
module.exports={Transfer,control,decode,privateIP,PORT,MAX,TTL};
