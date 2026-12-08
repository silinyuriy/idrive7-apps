'use strict';
const net=require('net');
const {MAX_GZIP}=require('./archive');
const SOCKET='/dev/shm/silin-bmw-diag-export/export.sock';
function publish(packed,connect){
    return new Promise((resolve,reject)=>{
        if(!Buffer.isBuffer(packed)||!packed.length||packed.length>MAX_GZIP){reject(Error('archive-limit'));return;}
        const open=connect||net.createConnection;let s,buf='',done=false;
        const timer=setTimeout(()=>end(Error('export-timeout')),15000);
        function end(err,v){if(done)return;done=true;clearTimeout(timer);if(s)s.destroy();err?reject(err):resolve(v);}
        try{s=open(SOCKET);
            s.on('connect',()=>{s.write(JSON.stringify({cmd:'publish',data:packed.toString('base64')})+'\n');});
            s.on('error',()=>end(Error('service-unavailable')));
            s.on('close',()=>end(Error('service-closed')));
            s.on('data',d=>{
                buf+=d.toString('utf8');if(buf.length>2048){end(Error('invalid-response'));return;}
                const i=buf.indexOf('\n');if(i<0)return;
                let v;try{v=JSON.parse(buf.slice(0,i));}catch(e){end(Error('invalid-response'));return;}
                if(!v.ok){end(Error(/^[a-z-]{1,48}$/.test(v.error||'')?v.error:'export-failed'));return;}
                if(!/^http:\/\/(?:[0-9]{1,3}\.){3}[0-9]{1,3}:8476\/[0-9a-f]{32}\/bmw-diagnostics\.tar\.gz$/.test(v.url||'')||!Number.isFinite(v.expiresAt)){end(Error('invalid-response'));return;}
                end(null,v);
            });
        }catch(e){end(Error('service-unavailable'));}
    });
}
module.exports={publish,SOCKET};
