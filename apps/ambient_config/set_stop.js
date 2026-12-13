'use strict';
/* BDC_G05 SET stop-only input. Owner's archive: 0F2680, 62 E4 B4,
 * exactly 18 data bytes, first byte 00/01. No writes or session changes.
 * Called serially BETWEEN timed BDC flashes, never from a parallel timer.
 * Not a replacement for the existing physical stop paths. */
const GAP_MS=750, MAX_SAMPLE_GAP_MS=3500, ID=[0xF1,0x50], SET=[0xE4,0xB4];
// Only the read-only stop input uses this predicate. Zero is still mandatory
// for the stationary RGB trial. SET never starts a pattern or changes cruise.
function canReadStop(speedRaw, speedAge) {
    return Number.isInteger(speedRaw) && speedRaw >= 0 && speedRaw < 65535 &&
        Number.isFinite(speedAge) && speedAge >= 0 && speedAge <= 3000;
}
const bytes=v=>Array.isArray(v)||Buffer.isBuffer(v)||v instanceof Uint8Array?Array.prototype.slice.call(v):[];
const positive=(r,d)=>r[0]===0x62&&r[1]===d[0]&&r[2]===d[1];
function decode(r){r=bytes(r);return r.length===21&&positive(r,SET)&&(r[3]===0||r[3]===1)?r[3]:null;}
function identity(r){r=bytes(r);return r.length>=6&&positive(r,ID)&&r[3]===0x0F&&r[4]===0x26&&r[5]===0x80;}
class SetStop {
    constructor(o){this.diag=o.diag;this.eligible=o.eligible;this.now=o.now||Date.now;this.log=o.log||{info(){},warn(){}};this.begin();}
    begin(){this.readNrc=null;this.verified=false;this.disabled=false;this.prev=null;this.last=null;this.next=-Infinity;this.busy=false;this.generation=(this.generation||0)+1;}
    async read(d){
        const accept=u=>positive(u,d)||(u[0]===0x7F&&u[1]===0x22);
        return this.diag.physical(0x40,0x22,d.slice(),1200,accept,
            {maxRetries:0,callTimeoutMs:1200,pendingTimeoutMs:1200,hardTimeoutMs:1600});
    }
    async poll(live){
        if(!live()||!this.eligible()){this.prev=null;this.last=null;return null;}
        if(this.disabled||this.busy||this.now()<this.next)return null;
        const gen=this.generation;
        this.busy=true;
        try{
            const r=await this.read(this.verified?SET:ID);
            if(gen!==this.generation||!live()||!this.eligible()){this.prev=null;this.last=null;return null;}
            if(!this.verified){
                if(!identity(r)){this.disabled=true;this.log.warn('SET stop: BDC identity unavailable or unsupported; existing stop inputs unchanged');return null;}
                this.verified=true;this.log.info('SET stop: BDC 0F2680 confirmed');
                return null;
            }
            const value=decode(r),t=this.now();
            if(value===null){
                if(r&&r.length===3&&r[0]===0x7f&&r[1]===0x22&&Number.isInteger(r[2])&&r[2]>0&&r[2]<256&&r[2]!==0x78)
                    this.readNrc=('0'+r[2].toString(16).toUpperCase()).slice(-2);
                this.disabled=true;this.log.warn('SET stop: invalid or unavailable BDC sample, ending timed strobe');return 'unavailable';
            }
            const pressed=this.prev===0&&value===1&&this.last!==null&&t>=this.last&&t-this.last<=MAX_SAMPLE_GAP_MS;
            this.prev=value;this.last=t;
            if(pressed){this.disabled=true;return 'pressed';}
            return null;
        }catch(e){
            if(gen!==this.generation||!live())return null;
            this.disabled=true;this.prev=null;this.last=null;
            this.log.warn('SET stop: diagnostic read failed; '+(this.verified?'ending timed strobe':'existing stop inputs unchanged'));
            return this.verified?'unavailable':null;
        }finally{
            if(gen===this.generation){this.busy=false;this.next=this.now()+GAP_MS;}
        }
    }
}
module.exports={SetStop,canReadStop,decode,identity,GAP_MS,MAX_SAMPLE_GAP_MS};
