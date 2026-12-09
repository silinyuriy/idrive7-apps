'use strict';
// A monitor of the existing renderer: only hello/status on its local socket,
// and a bounded tail of its own log. No layer, mapping, coding or SOME/IP writes.
const fs=require('fs'),net=require('net');
const SOCKET='/dev/shm/cluster-render/render.sock';
const LOG='/var/opt/cluster-render/log/cluster-render.log';
const MAX_FRAME=256*1024,MAX_READ=32*1024;
function frame(op){
    const body=Buffer.from(JSON.stringify(op),'utf8'), b=Buffer.alloc(body.length+5);
    b.writeUInt32LE(body.length+1,0);b[4]=0x4a;body.copy(b,5);return b;
}
function safeLine(s){return String(s).replace(/(?:\b[0-9]{1,3}\.){3}[0-9]{1,3}\b/g,'[ip]').replace(/\b(?:[0-9a-f]{2}:){5}[0-9a-f]{2}\b/ig,'[mac]').replace(/\b[A-HJ-NPR-Z0-9]{17}\b/g,'[id]').replace(/\b(?:token|password|ssid|vin)\s*[:=]\s*\S+/ig,'[redacted]').replace(/[^\x20-\x7e]/g,'?').slice(0,420);}
// Keep slot coverage independent of the number of renderer layers. The
// native format_status() layer rows contain class, z, policy, state and
// reason, never the displayed text or the video pixels. Only the two
// reviewed navigation producers are recorded; unrelated apps are omitted.
const isSlot=l=>/^slot 0x[0-9a-f]+\s+status\b/i.test(l)||/^target (?:map|hud|guide(?:_auto)?|panel):\s/i.test(l);
const isNavLayer=l=>/^layer \d+ video of waze-on-cluster(?:-hud)? on (?:map|hud), [^\r\n:]{1,100}: [a-z_]+(?: - [^\r\n]*)?$/.test(l)||
    /^layer \d+ text of maps_x400_eta on hud, [^\r\n:]{1,100}: [a-z_]+(?: - [^\r\n]*)?$/.test(l);
function statusRows(s){
    const lines=String(s||'').split('\n'),slots=lines.filter(isSlot),layers=lines.filter(isNavLayer);
    return {slots,layers,selected:slots.slice(0,80).concat(layers.slice(0,24)).map(safeLine)};
}
function statusLines(s){return statusRows(s).selected;}
function statusKey(l){
    const layer=/^layer (\d+) /.exec(l);
    return layer?'layer '+layer[1]:l.split(/:\s|\sstatus\s/)[0];
}
function logLine(s){
    // Exact start/cancel event introduced by the X400 preloader.
    if(/CarPlay guide prepare: (?:start|cancel) \(unmapped preload only\)$/.test(String(s).trim()))return safeLine(s);
    if(!/\b(?:dcsm|target (?:map|hud|guide(?:_auto)?|panel)|INCIDENT target (?:map|hud|guide(?:_auto)?|panel))\b/i.test(s))return null;
    if(!/\b(?:slot|scene|content|mapped|unmapped|foreground|parked|take.over|acquir|yield|locked|request|release|shown|back after)\w*/i.test(s))return null;
    return safeLine(s);
}
class LogTail{
    constructor(emit,io){this.emit=emit;this.fs=io||fs;this.offset=null;this.identity=null;this.carry='';this.error=null;}
    poll(){
        let fd;
        try{
            fd=this.fs.openSync(LOG,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW|fs.constants.O_NONBLOCK);
            const st=this.fs.fstatSync(fd);
            if(!st.isFile())throw Error('not-file');
            const ident=String(st.dev)+':'+String(st.ino);
            if(this.offset===null){this.offset=st.size;this.identity=ident;this.emit('renderer.log','attached at end');}
            else if(this.identity!==ident||st.size<this.offset){
                this.emit('renderer.log','rotation or truncation; possible gap');
                this.offset=0;this.identity=ident;this.carry='';
            }
            if(this.error){this.emit('renderer.log','readable again');this.error=null;}
            if(st.size-this.offset>MAX_READ){this.emit('renderer.log','read limit; gap');this.offset=st.size-MAX_READ;this.carry='';}
            const n=Math.max(0,Math.min(MAX_READ,st.size-this.offset));
            if(!n)return;
            const b=Buffer.alloc(n),read=this.fs.readSync(fd,b,0,n,this.offset);this.offset+=read;
            const lines=(this.carry+b.slice(0,read).toString('utf8')).split('\n');this.carry=lines.pop().slice(-1024);
            for(const l of lines){const v=logLine(l);if(v)this.emit('renderer.event',v,true);}
        }catch(e){const code=String(e.code||'unavailable');if(this.error!==code){this.error=code;this.emit('renderer.log','unavailable '+code);}}
        finally{if(fd!==undefined)try{this.fs.closeSync(fd);}catch(e){}}
    }
}
function startSceneProbe(emit,opts){
    const o=opts||{},io=o.fs||fs,connect=o.connect||net.createConnection,now=o.now||Date.now;
    let sock=null,buf=Buffer.alloc(0),ready=false,closed=false,retry=0,lastAsk=-Infinity,previous=new Map(),lastSeen=-Infinity,asked=false;
    const tail=new LogTail(emit,io);
    function close(){
        const s=sock;sock=null;ready=false;asked=false;buf=Buffer.alloc(0);previous.clear();
        if(s)try{s.destroy();}catch(e){}
    }
    function open(){
        if(closed||sock||now()<retry)return;
        retry=now()+5000;
        try{
            const s=connect(SOCKET);sock=s;lastSeen=now();
            s.on('connect',()=>{if(sock===s)s.write(frame({op:'hello',app:'silin_bmw_diag',proto:1}));});
            s.on('error',()=>{if(sock===s){emit('renderer.socket','unavailable');close();}});
            s.on('close',()=>{if(sock===s){emit('renderer.socket','disconnected');close();}});
            s.on('data',d=>{
                if(sock!==s)return;
                if(buf.length+d.length>MAX_FRAME){emit('renderer.socket','frame limit');close();return;}
                buf=Buffer.concat([buf,d]);
                while(buf.length>=5){
                    const len=buf.readUInt32LE(0);if(len<1||len>MAX_FRAME-4){close();return;}
                    if(buf.length<len+4)break;
                    const kind=buf[4],body=buf.slice(5,4+len);buf=buf.slice(4+len);
                    if(kind!==0x4a)continue;
                    let e;try{e=JSON.parse(body.toString('utf8'));}catch(err){continue;}
                    lastSeen=now();
                    if(e.ev==='hello'){ready=true;emit('renderer.socket','connected; status only');}
                    if(e.ev==='status'){
                        asked=false;const next=new Map();
                        const rows=statusRows(e.text),all=rows.slots.concat(rows.layers);
                        emit('renderer.status.poll', 'lines='+rows.slots.length+' omitted='+Math.max(0,rows.slots.length-80)+' long='+all.filter(l=>l.length>420).length+' navLayers='+rows.layers.length+' navOmitted='+Math.max(0,rows.layers.length-24),true);
                        for(const l of rows.selected){
                            const k=statusKey(l);next.set(k,l);
                            if(previous.get(k)!==l)emit('renderer.status',l,true);
                        }
                        for(const k of previous.keys())if(!next.has(k))emit('renderer.status',k+' absent',true);
                        previous=next;
                    }
                    if(e.ev==='target'&&/^(map|hud|guide(?:_auto)?|panel)$/.test(e.target||'')){
                        const pick={target:e.target,state:e.state,holder:e.holder,reason:e.reason,disabled:e.disabled,rendering:e.rendering,retry_in_ms:e.retry_in_ms};
                        emit('renderer.target',safeLine(JSON.stringify(pick)),true);
                    }
                }
            });
        }catch(e){emit('renderer.socket','unavailable');close();}
    }
    return {poll(){
        if(closed)return;tail.poll();open();
        if(sock&&now()-lastSeen>6000){emit('renderer.socket','response timeout');close();return;}
        if(sock&&ready&&!asked&&now()-lastAsk>=750){lastAsk=now();asked=true;try{sock.write(frame({op:'status'}));}catch(e){close();}}
    },stop(){closed=true;close();}};
}
module.exports={startSceneProbe,LogTail,statusLines,statusRows,statusKey,logLine,frame,LOG,SOCKET};
