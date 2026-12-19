// SPDX-License-Identifier: GPL-3.0-only
'use strict';
// Run the packaged driver, not just its planner. Bus latency & locations are
// from the captured requests. All LED behaviour below is explicitly simulated.
const assert = require('assert'), path = require('path');
const load = name => require(path.resolve(process.argv[2], name));
const G = load('g30'), lin = load('lin'), Start = load('g30_start'), { Lights } = load('lights');
const turns = load('turns');
const trace = require('../../kit/tools/fixtures/ambient_sync_trace_20261208.json').requests;
const records = [
    require('../../kit/tools/fixtures/ambient_sync_map_20261209.json'),
    require('../../kit/tools/fixtures/ambient_sync_map_20261209_2027.json')
];
const known = trace[0][7].map((loc,i) => Object.assign(lin.place(loc), {bus:0, nad:i+1, fault:false})).reverse();
const assertEqual = assert.deepStrictEqual;
const rgb = v => v.map(c => Math.min(254, c));
const colours = (i, bright) => trace[0][7].map((_, n) =>
    [bright].concat(rgb(G.pairs[i][[3,6,9,12,15,16,18].includes(n+1) ? 1 : 2])));
const idle = () => new Promise(resolve => setImmediate(resolve));
const ff = d => d[5] === 255 && d[6] === 255 && d[7] === 255;
const reveal = d => d[2] === 0 && ff(d);
const dark = d => d[3] === 1 && d[4] === 0;
const log = { info(){}, warn(){} };
let count=0;
function bench(options) {
    const b = Object.assign({ t:1000, writes:[], snapshots:[], calls:0, reads:0, proof:null,
        live:known.map(() => [0,0,0,0]), active:0, peak:0, pending:null, denied:null }, options);
    b.map = () => {
        const ret = [0x62,0xda,0x5f];
        b.live.forEach((v,i) => {
            // Different LED transfer function, even on the same RGB request.
            const c = v.slice(1).map(x => Math.floor(x * (0.72 + i/100)));
            ret.push(trace[0][7][i],c[2],c[1],c[0],v[0],0,0,0,0,0);
        });
        while (ret.length < 263) ret.push(255,0,0,0,0,0,0,0,0,0);
        return ret;
    };
    b.diag = turns.turns({async physical(target,sid,d,timeout,accept,opts) {
        b.peak = Math.max(b.peak, ++b.active);
        try {
            const n = ++b.calls;
            await idle();
            if (n>130) { b.overflow=true; b.out.stop(); return null; }
            if (b.before) await b.before(n,sid,d);
            if (target !== 0x40) { b.extra=n; return null; }
            if (sid === 0x19) {
                if (d.join() !== '2,13' || !accept([89,2,255]) || accept([89,6,255]) ||
                    accept([98,2,13]) || !accept([127,25,34]) || opts.maxRetries !== 0 ||
                    timeout > 1800 || opts.hardTimeoutMs !== timeout) b.bad = true;
                b.t += 150;
                b.memoryCalls = (b.memoryCalls || 0) + 1;
                return b.memory ? b.memory(b.memoryCalls) : null;
            }
            if (sid === 0x22) {
                b.t+=500;
                if (d.join() === '241,80') return [0x62,0xf1,0x50,15,38,b.badId ? 127 : 128];
                if (d.join() !== '218,95') b.bad = true;
                const m = b.map();
                b.reads++;
                return b.read ? b.read(b.reads,m) : m;
            }
            if (sid !== 0x2e || d[0] !== 218 || d[1] !== 94 || d.length !== 9 ||
                d.some(v => !Number.isInteger(v) || v<0 || v>255) || d[2] > 19 ||
                (d[3] && (d[4]>100 || !d[8])) || !accept([110,218,94]) || accept([110,218,95])) b.bad = true;
            const dt=trace[(b.writes.length%19)+1];
            b.t+=dt[1]-dt[0];
            b.writes.push(d.slice());
            if (b.refuse) {
                const r = b.refuse(d,b.writes.length);
                if (r !== undefined) return r;
            }
            b.live = b.live.map((v,i) => {
                if (d[2] && d[2] !== i+1) return v;
                if (!d[3]) return [0,0,0,0];
                const keep = ff(d) && !(b.badFF && (d[2] === b.badFF || b.badFF === 'all'));
                return [d[4]].concat(keep ? v.slice(1) : d.slice(5,8));
            });
            b.snapshots.push(b.live);
            if (b.after) b.after(d,b.writes.length);
            return [110,218,94];
        } finally { b.active--; }
    }});
    b.out = new Lights({known:b.known || known,diag:b.diag,now:()=>b.t,log,
        sleep:async ms=>{b.t+=ms;}, startGate:()=>b.denied, startProof:b.proof, autoStart:b.autoStart, saveStart:x=>{b.proof=x;}});
    b.wait = async () => {
        // Freeze the simulated clock at frame completion, before a
        // real timer can start the next blink on a loaded test host.
        if (b.out.writing) await new Promise(resolve=>b.out._idle.push(resolve));
        clearTimeout(b.out._timer);
        assert(!b.out.writing && !b.overflow && !b.bad && b.peak<=1, 'hung, concurrent or invalid request');
        count++;
    };
    b.show = async i => {b.out.show(G.make(i,80));await b.wait();};
    b.settle = async () => { b.t+=1000; b.out.redraw(); await b.wait(); b.reset(); };
    b.test = async () => {b.out.checkStart();await b.wait();};
    b.reset = () => { b.snapshots=[]; b.writes=[]; b.reads=b.calls=0; };
    return b;
}

// A rejected group may release the bus, but must never send a visible
// addressed colour, even when the ordinary 60 s hold later expires.
function noSweep(c) {
    assert(c.writes.every(d=>dark(d) || reveal(d) || (!d[2] && !d[3])), JSON.stringify(c.writes));
}
async function failedStart(c) {
    noSweep(c);
    assert(!c.out._groupChange && !c.out.scene && !c.out._startPending);
    const n=c.writes.length;
    c.t+=61000;
    c.out.redraw(); await c.wait();
    assertEqual(c.writes.length,n,'failed pair replayed on renewal');
}

// Compare the two requested contours, including a stronger attenuation
// on the blue channel. Persistently swapped colours must still fail.
async function petrolReadback() {
    let checked = 0;
    for (const pair of [2,6,9,13]) {
        const upper = pair >= 7;
        for (let nad=1;nad<=19;nad++) {
            if (G.accents.includes(nad) !== upper) continue;
            for (const stage of [8,9]) for (const mode of ['petrol','corrected','stale','opposite','dim-opposite']) {
                const b=bench({autoStart:true});
                let seen=0;
                b.read=(_,frame)=>{
                    if (b.writes.length!==stage) return frame;
                    seen++;
                    // Status records put B before G and R.
                    if (mode==='stale' && seen>1) return frame;
                    const bgr=mode==='petrol' ? [63,58,0] : mode==='corrected' ? [42,58,0] :
                        rgb(G.pairs[pair][upper?2:1]).map(c=>mode==='dim-opposite'? Math.round(c/4):c).reverse();
                    frame.splice(4+(nad-1)*10,3,...bgr);
                    return frame;
                };
                await b.show(pair);
                const paint = b.writes.find(d=>d[2]===(upper?nad:0));
                assertEqual(paint.slice(5,8),[0,95,106]);
                const current = mode==='petrol' || mode==='corrected';
                assertEqual(seen,current ? 1 : 2);
                if (current || mode==='stale') {
                    assertEqual(b.writes.map(d=>d[2]),[0,3,6,9,12,15,16,18,0]);
                    assert(b.out.startNote.includes('проверены во всех 19 зонах'));
                } else {
                    assert(b.out.startNote.includes('Зона '+nad+'. Не совпал цвет ('));
                    assert(!b.proof);
                    assertEqual(b.writes.filter(reveal).length,stage===8?0:1);
                }
                if (current || mode==='stale') assertEqual(b.live,colours(pair,80));
                else await failedStart(b);
                b.out.stop();
                checked++;
            }
        }
    }
    // A cached 0.6.173 look differs only by four blue counts. Selecting
    // the built-in pair must still repaint every affected zone.
    for (const pair of [2,6,9,13]) {
        const old = G.make(pair,80), upper = pair >= G.pageSize;
        const previous = upper ? old.upper : old.lower;
        previous.rgb = [0,95,102];
        const b = bench({autoStart:true});
        b.out.show(old);
        await b.wait();
        const zones = upper ? G.accents : known.map(l=>l.nad).filter(n=>!G.accents.includes(n));
        for (const n of zones) assertEqual(b.live[n-1],[80,0,95,102]);
        await b.settle();
        await b.show(pair);
        for (const n of zones) assertEqual(b.live[n-1],[80,0,95,106]);
        assertEqual(b.live,colours(pair,80));
        assertEqual(previous.rgb,[0,95,102]);
        b.out.stop();
    }
    const saved=G.make(6,80);
    saved.upper.rgb=[255,215,0];
    saved.lower.rgb=[0,122,77];
    const b=bench({autoStart:true});
    b.out.show(saved);
    await b.wait();
    assert(b.out.startNote.includes('проверены во всех 19 зонах'));
    assertEqual(b.live[0],[80,0,122,77]);
    b.out.stop();
    console.log('Lights RU G30: '+checked+' petrol readbacks and original gold/emerald favourite OK');
}

const capture = (rec,m,flagsOnly) => {
    const offset = flagsOnly ? 6 : 0;
    rec.records.forEach(([nad,row])=>m.splice(3+(nad-1)*10+offset,
        10-offset,...Buffer.from(row,'hex').slice(offset)));
    return m;
};

// The captured NAD14 probe was a different colour. Use its unequal
// channel gains to simulate a possible response, not as calibration.
const probe = require('../../kit/tools/fixtures/ambient_sync_probe_20261209.json');
const row = Buffer.from(probe.probe,'hex');
const gains = probe.writes[0].rgb.map((v,i)=>row[3-i]/v);
function correct(m,i,v) {
    const rgb = v.slice(1).map((x,k)=>Math.round(x*gains[k]));
    m.splice(4+i*10,3,...rgb.reverse());
}
function oneStart(c,i) {
    assert(c.proof && /проверены во всех 19 зонах/.test(c.out.startNote),i+' '+c.out.startNote);
    assert(c.writes.slice(0,-1).every(dark) && reveal(c.writes[c.writes.length-1]));
    assert(c.snapshots.slice(0,-1).every(ls=>ls.every(v=>v[0]===0)));
    assertEqual(c.live,colours(i,80));
}
async function recoverG30() {
    let checked = 0;
    for (let i=0;i<G.pairs.length;i++) {
        for (const mode of ['tray','all','partial','paired','paired14','pairedOld','dim']) {
            const c=bench({autoStart:true,live:colours((i+1)%14,80)});
            c.read=(index,m)=>{
                if (mode.startsWith('paired') && !c.writes.length && !c.proof)
                    return capture(records[1],m,false);
                c.live.forEach((v,n)=>{
                    if (n===13 || !['tray','partial','paired14'].includes(mode)) correct(m,n,v);
                    if (mode==='dim' && v[0]) {
                        const pos = 4+10*n;
                        for (let k=pos;k<=pos+3;k++) m[k]=Math.round(m[k]*0.7);
                    }
                });
                if (mode==='pairedOld' && index===3) return capture(records[1],m,true);
                if (mode==='partial' && !c.live[0][0]) m.fill(0,4,7);
                return m;
            };
            await c.show(i);
            oneStart(c,i);
            assertEqual(c.writes.map(d=>d[2]),[0,...G.accents,0]);
            c.reset();
            await c.show(i);
            assertEqual(c.writes,[],mode+' '+i+' '+c.out.startNote);
            c.out.stop();
            checked++;
        }
        // Every combination and address. The command was acknowledged
        // but one module is still returning the opposite strip at zero.
        for (let nad=1;nad<=19;nad++) {
            const c=bench({autoStart:true});
            c.read=(index,m)=>{
                if (index===2)
                    m.splice(4+10*(nad-1),3,...rgb(G.pairs[i][G.accents.includes(nad)?2:1]).reverse());
                return m;
            };
            await c.show(i);
            oneStart(c,i);
            assertEqual(c.writes.map(d=>d[2]),[0,...G.accents,0]);
            c.out.stop();
            checked++;
        }
    }
    for (const fault of ['white','lit','flag','lost','stop','late','denied','replaced','stuck','post','refused','missing']) {
        const c=bench({autoStart:true});
        c.refuse=(_,n)=>{
            if (n===7 && fault==='refused') return [0x7f,0x2e,0x22];
            if (n===8 && fault==='missing') return null;
        };
        c.read=(_,m)=>{
            correct(m,13,c.live[13]);
            if (c.writes.length===8 && c.reads===2) {
                if (fault==='white') m[8]=25;
                if (fault==='lit') m[7]=30;
                if (fault==='flag') m[9]=7;
                if (fault==='lost') return null;
                if (fault==='late') c.t+=10000;
                if (fault==='stop') c.out.stop();
                if (fault==='denied') c.denied='Дверь открыта.';
                if (fault==='replaced') c.out.show(G.make(1,80));
            }
            if ((fault==='stuck' && c.writes.length===8) || (fault==='post' && c.writes.some(reveal)))
                m.splice(134,3,0,0,220);
            return m;
        };
        await c.show(2);
        if (fault==='replaced') oneStart(c,1);
        else {
            assert(!c.proof && c.writes.filter(reveal).length===(fault==='post'?1:0),fault);
            if (fault==='stop') assert(c.writes.every(dark));
            else await failedStart(c);
        }
        c.out.stop();
        checked++;
    }
    console.log('Lights RU G30: '+checked+' unequal RGB gains, reselect, delayed colours and recovery faults OK');
}

// The second report is *after* zero-level preparation. Replay the two
// captured entry maps plus a model matching the 12/19 photo. The photo
// doesn't show all addresses, subsequent RGB data or BDC fault memory.
async function persistentG30() {
    const ids = [1,2,3,4,5,6,7,8,9,10,11,19];
    const mark = (m, addresses) => {
        for (const n of addresses) m[9+(n-1)*10] = m[11+(n-1)*10] = 7;
        return m;
    };
    const healthy = [89,2,255];
    const dtc = (code, state) => healthy.concat([code>>16,(code>>8)&255,code&255,state]);
    const maps = records.map(rec=>rec.records.filter(([,row])=>row.endsWith('07000700')).map(([n])=>n));
    maps.push(ids);
    for (const [j,set] of maps.entries()) for (let i=0;i<G.pairs.length;i++) {
        const c = bench({autoStart:true,live:colours((i+1)%14,80)});
        c.read = (n,m) => {
            if (n<=2 && j<2) return capture(records[j],m,false);
            if (j===0 && (n===3 || n===4)) {
                for (let k=0;k<19;k++) m.splice(4+k*10,3,0,0,0);
            }
            if (j===1 && n>=5) for (let k=0;k<19;k++) m[7+k*10]=25+k;
            return mark(m,set);
        };
        const steps=[];
        c.memory = () => {
            steps.push([c.reads,c.writes.filter(reveal).length]);
            // Supported mask may differ from request. Unrelated codes
            // must not be reported as a cabin lighting failure.
            return j===0 ? Buffer.from([89,2,12]) : j===1 ? dtc(0x8044a4,9) : healthy;
        };
        await c.show(i);
        oneStart(c,i);
        assertEqual(c.writes.filter(reveal).length,1);
        assertEqual(steps,[[4,0],[j===1 ? 7 : 6,1]]);
        assert(c.out.startNote.includes('Статус 07 у '+set.length));
        c.reset();
        if (j===2) {
            await c.show(i);
            assertEqual(c.writes,[]);
            assertEqual(c.memoryCalls,3);
            assert(c.out.startNote.includes('уже включена'));
            c.memory=()=>i%2 ? dtc(0x8044bc,1) : null;
            await c.show(i);
            assert(!c.proof && c.memoryCalls===4 && !c.out._last.size);
            assert(c.writes.length && c.writes.every(d=>!d[2] && !d[3]));
            await failedStart(c);
        }
        c.out.stop();
    }
    const invalid = [null,[],[127,25,34],[89,6,255],[89,2],[89,2,1],[89,2,4],[89,2,8],
        [89,2,255,1,1,1],dtc(0,8),dtc(0xffffff,8),dtc(0x8044a4,0),dtc(0x8044a4,256),
        [89,2,12,128,68,164,1], [89,2,12,128,68,164,9]];
    for (const code of [0x8040af,0x8042dc,0x8044bc,0x8044ce,0x8044d6,0x8044d7,
        0x8044e1,0x8044fc,0xd90c00,0xd90c30,0xd90d37,0xd90d63]) {
        for (const st of [1,4,8]) invalid.push(dtc(0x8044a4,9).concat(dtc(code,st).slice(3)));
    }
    for (const response of invalid) for (const when of [1,2]) {
        const c=bench({autoStart:true,memory:n=>n===when?response:healthy,read:(_,m)=>mark(m,ids)});
        await c.show(1);
        assert(!c.proof && c.memoryCalls===when);
        if (response && response.length===11) assert(c.out.startNote.includes('Код BDC '));
        assertEqual(c.writes.filter(reveal).length,when-1);
        assert(!c.writes[c.writes.length-1][3], 'whole bus handback');
        await failedStart(c);
        c.out.stop();
    }
    for (const mode of ['changed','alone','hot','white','new','old','glow','mixed','black',
        'missing','level','after','return','swapped','cancel','late','lock','wait','door','cleared']) {
        const c=bench({autoStart:true});
        c.read=(n,m)=>{
            if ((mode==='new' && n===1) || (mode==='return' && n===5) || (mode==='cleared' && n>=5)) return m;
            mark(m,ids);
            if (n===4) {
                if (mode==='changed') {m[9]=m[11]=0; mark(m,[12]);}
                if (mode==='alone') {m[9]=0;}
                if (mode==='hot') m[10]=1;
                if (mode==='white') m[8]=30;
                if (mode==='level') m[7]=101;
                if (mode==='glow') m[7]=1;
                if (mode==='mixed') m[9+12*10]=1;
                if (mode==='missing') m[3+11*10]=255;
            }
            if (mode==='black' && n>=3) m.splice(4,3,0,0,0);
            if (mode==='old' && n===3) m.splice(4,3,0,179,254);
            if (mode==='after' && n===6) mark(m,[12]);
            if (mode==='swapped' && n>=5) m.splice(4,3,0,179,254);
            return m;
        };
        c.memory = n=>{
            if (mode==='cancel') c.out.stop();
            if (mode==='late' && n===2) c.out.stop();
            if (mode==='wait') c.t+=10000;
            if (mode==='lock') c.denied='Автомобиль заперт.';
            if (mode==='door') c.denied='Дверь открыта.';
            return healthy;
        };
        await c.show(1);
        if (mode==='cleared') {
            oneStart(c,1);
            assert(!c.out.startNote.includes('Статус 07'));
        } else {
            const post = ['after','return','swapped','late'].includes(mode);
            assert(!c.proof,mode+' '+c.out.startNote);
            assertEqual(c.writes.filter(reveal).length,post?1:0,mode);
            noSweep(c);
            if (!['cancel','late'].includes(mode)) await failedStart(c);
        }
        c.out.stop();
    }
    console.log('Lights RU G30: persistent 07/00/07/00, '+maps.length*G.pairs.length+
        ' starts, '+invalid.length*2+' rejected memory checks and live changes OK');
}

// The two photos show address 1 and 12 paired reports, not the other
// addresses. Simulate all lower strips, changes from both recorded maps
// and 1.006/1.104 s map latencies from the earlier diagnostic recordings.
async function darkLatencyG30() {
    const lower = known.map(l=>l.nad).reverse().filter(n=>!G.accents.includes(n));
    const mark = (m,ids) => {
        for (const n of ids) m[9+(n-1)*10] = m[11+(n-1)*10] = 7;
        return m;
    };
    const physical = [0,...G.accents,0];
    const modes = ['persistent','lost-flags','reduced','new','stale','old-rgb','fewer','before-lit',
        'returned','early','post-cache','post-fewer','slow'];
    for (const mode of modes) for (let i=0;i<G.pairs.length;i++) {
        const c = bench({autoStart:true,live:colours((i+1)%G.pairs.length,80)});
        const previous = c.map();
        const delay = mode==='slow' ? 1700 : i%2 ? 1104 : 1006;
        let begin, elapsed, darkReads=0, liveReads=0, memory=[];
        c.before = (_,sid) => { if (!begin && sid===46) begin=c.t; };
        c.after = d => { if (reveal(d)) elapsed=c.t-begin; };
        c.memory = () => {
            memory.push([darkReads,liveReads]);
            c.t+=450;
            return [89,2,255];
        };
        c.read = (_,m) => {
            c.t+=delay-500;
            if (!c.writes.length) {
                if (mode==='new') return m;
                if (mode==='early') {m[188]=35;return m;}
                if (mode==='before-lit') return capture(records[1],m,false);
                if (mode==='reduced') return capture(records[0],m,false);
                return mark(m,lower);
            }
            if (!c.writes.some(reveal)) {
                darkReads++;
                if (mode==='stale' && darkReads===1) return mark(previous.slice(),lower);
                if (mode==='old-rgb' && darkReads===1) {
                    const p=4+(i%19)*10;
                    m.splice(p,3,...previous.slice(p,p+3));
                }
                if (mode==='returned' && darkReads===1) return m;
            } else {
                liveReads++;
                if (mode==='post-cache' && liveReads===1) for (let n=0;n<19;n++) m[7+n*10]=0;
            }
            if (mode==='lost-flags' && darkReads>1) return m;
            if (mode==='reduced') return mark(m,[1,2,3,4,5,6,7,8,10,11,13,19]);
            if (mode==='fewer' && darkReads>1 || mode==='post-fewer' && liveReads) return mark(m,lower.slice(1));
            return mark(m,lower);
        };
        c.out.show(G.make(i,80),false,false,false,()=>mode==='early');
        await c.wait();
        assert(c.proof, mode+' '+i+' '+c.out.startNote);
        oneStart(c,i);
        assertEqual(c.writes.map(d=>d[2]),physical,mode);
        assert(darkReads>=2 && darkReads<=3 && elapsed>0 && elapsed<9500,mode);
        if (mode==='lost-flags') assertEqual(memory,[]);
        else {
            assert(liveReads>=2);
            assertEqual(memory,[[darkReads,0],[darkReads,liveReads]],mode);
        }
        c.out.stop();
    }
    const blocked = ['new-black','new-dark','unstable','stale-forever','stale-changed','late',
        'missing-second','extra-white','mixed','lone','empty','dtc-timeout','no-car','door','overheat'];
    for (const mode of blocked) {
        const c = bench({autoStart:true,live:colours(0,80),memory:()=>[89,2,255]});
        const previous = c.map();
        let k=0;
        c.read = (n,m) => {
            c.t+=604;
            if (!c.writes.length) {
                if (mode==='new-black') return m;
                if (mode==='new-dark') {m[7]=0;return m;}
                if (mode==='extra-white') m[188]=20;
                return mark(m,lower);
            }
            k++;
            if (mode==='stale-forever') return mark(previous.slice(),lower);
            if (mode==='stale-changed' && k===1) {previous[7]--;return mark(previous,lower);}
            if (mode==='new-black') m.fill(0,4,7);
            if (mode==='lone') return mark(m,[1]);
            if (mode==='unstable' && k===2) return mark(m,lower.slice(0,-1).concat(18));
            if (mode==='empty') return mark(m,lower).slice(0,233);
            if (mode==='late' && k===2) c.t+=6000;
            if (mode==='missing-second' && k===2) return null;
            if (mode==='mixed') m[29]=7;
            if (mode==='overheat' && k===2) m[10]=1;
            return mark(m,lower);
        };
        c.memory = () => {
            if (mode==='dtc-timeout') c.t+=9501;
            if (mode==='no-car') c.denied='Автомобиль заперт.';
            if (mode==='door') c.denied='Открыта дверь.';
            return [89,2,255];
        };
        await c.show(1);
        assert(!c.proof && !c.writes.some(reveal),mode+' '+c.out.startNote);
        if (mode==='extra-white') assert(!c.writes.length && c.out.startNote.includes('Белый свет'));
        if (mode==='unstable') assert(c.out.startNote.includes('изменился список'));
        if (mode==='late') assert(c.out.startNote.includes('Истекло время'));
        await failedStart(c);
        c.out.stop();
    }
    console.log('Lights RU G30: '+modes.length*G.pairs.length+' delayed shared starts, '+blocked.length+' blocked faults OK');
}

// The earlier photo gives only the first nonzero byte and a count. Model
// different address sets, including 12/19, with the *full* captured codes.
async function variablePairedG30() {
    const flagged = (m,ids) => {
        for (const nad of ids) m[9+(nad-1)*10] = m[11+(nad-1)*10] = 7;
        return m;
    };
    const seen = records[0].records.filter(([,row])=>row.endsWith('07000700')).map(([n])=>n);
    assertEqual(seen.length,13);
    const all = Array.from({length:19},(_,i)=>i+1);
    const maps = seen.slice(1).map(omit=>seen.filter(n=>n!==omit));
    maps.push(all.slice(7), [3,14], all);
    for (const ids of maps) for (let i=0;i<G.pairs.length;i++) {
        const c = bench({autoStart:true});
        const stale = i%2;
        c.read=(n,m)=>n<=2+stale ? flagged(m,ids) : m;
        c.after=(d,n)=>{
            if (n===1) assertEqual(c.reads,2);
            if (reveal(d)) assertEqual(c.reads,4+stale);
        };
        await c.show(i);
        oneStart(c,i);
        assertEqual(c.writes.map(d=>d[2]),[0,...G.accents,0]);
        assertEqual(c.reads,5+stale);
        c.out.stop();
    }
    const ids = maps[0];
    assertEqual(ids.length,12);
    for (const mode of ['move','single','white','hot','internal','short','open','level','missing',
        'return','stuck','slow','second','second-lit','second-white','second-fault','second-colour']) {
        const c=bench({autoStart:true});
        c.read=(n,m)=>{
            if (n<=2 || mode==='single') {
                if (mode==='return' && n===2) return m;
                flagged(m,mode==='single' ? [1] : mode==='move' && n===2 ? maps[1] : ids);
                if (mode==='level' && n===1) m[7]=101;
                if (mode==='missing') m[3+11*10]=255;
                if (mode==='white') m[8+12*10]=30;
                const end=9+18*10;
                if (mode==='hot') m[end+1]=1;
                if (mode==='internal') m[end+3]=1;
                if (mode==='short') m[end+2]=0;
                if (mode==='open') m[end]=0;
            }
            if (mode==='slow' && n===3) {
                c.t+=8200;
                return flagged(m,ids);
            }
            if (mode==='stuck' || (mode==='second' && n===4) || (mode==='return' && n===3)) flagged(m,ids);
            if (n===4) {
                if (mode==='second-lit') m[7]=1;
                if (mode==='second-white') m[8]=30;
                if (mode==='second-fault') m[10]=1;
                if (mode==='second-colour') m.splice(4,3,0,0,200);
            }
            return m;
        };
        await c.show(2);
        assert(!c.proof && !c.writes.some(reveal),mode+' '+c.out.startNote);
        if (mode==='slow') assertEqual(c.reads,3);
        if (mode==='stuck' || mode==='slow' || mode.startsWith('second')) assert(c.writes.some(dark),mode);
        else assertEqual(c.writes,[],mode);
        if (mode==='move') assert(c.out.startNote.includes('Зона 1, код 07/00/07/00. Флаги у 12 из 19.'));
        if (mode==='hot') assert(c.out.startNote.includes('Зона 19, код 07/01/07/00. Разные флаги у 12 из 19.'));
        await failedStart(c);
        c.out.stop();
    }
    console.log('Lights RU G30: variable paired flags, '+maps.length*G.pairs.length+' group starts and adverse maps OK');
}

// Replay the two observed entry inventories verbatim. What happens after
// zero-output preparation is simulated, including stale and adverse replies.
async function automaticG30() {
    for (const rec of records) for (let i=0;i<G.pairs.length;i++) {
        const c = bench({autoStart:true});
        c.read=(n,m)=>{
            if (!c.writes.length) capture(rec,m,false);
            if (n===3 && i%2) capture(rec,m,true);
            return m;
        };
        await c.show(i);
        assertEqual(c.writes.length,9,c.out.startNote);
        assertEqual(c.reads,5+i%2);
        assert(c.writes.slice(0,-1).every(dark) && reveal(c.writes[8]));
        assert(c.snapshots.slice(0,-1).every(ls=>ls.every(v=>v[0]===0)));
        assertEqual(c.live,colours(i,80));
        assert(c.proof);
        c.out.stop();
    }
    for (const mode of ['persistent','again','new','white','other','unpaired','mixed','failed','stop']) {
        const c = bench({autoStart:true});
        c.read=(n,m)=>{
            if (n<=2) {
                capture(records[1],m,false);
                if (mode==='white') m[8+18*10]=25;
                if (mode==='other') m[9]=9;
                if (mode==='unpaired') m[11]=0;
                if (mode==='mixed' && n===2) capture(records[0],m,false);
            }
            if (mode==='persistent' || (mode==='again' && n===4)) capture(records[1],m,true);
            if (n===3) {
                if (mode==='new') m[9+11*10]=m[11+11*10]=7;
                if (mode==='failed') return null;
                if (mode==='stop') c.out.stop();
            }
            return m;
        };
        await c.show(1);
        assert(!c.proof && !c.writes.some(reveal),mode+' '+c.out.startNote);
        if (mode==='stop') assert(c.writes.every(dark));
        else await failedStart(c);
        if (['white','other','unpaired','mixed'].includes(mode)) assert(!c.writes.some(dark));
        c.out.stop();
    }
    for (const partial of [false,true]) {
        const c=bench({autoStart:true});
        c.read=(n,m)=>{
            if (partial && c.writes.length===8) m[4]=m[5]=m[6]=0;
            return m;
        };
        await c.show(1);
        assertEqual(c.writes.filter(reveal).length,1);
        assertEqual(c.live,colours(1,80));
        c.read=null;
        c.reset();
        await c.show(1);
        assertEqual(c.writes,[]);
        c.live=colours(3,80);
        c.reset();
        await c.show(1);
        assertEqual(c.writes.filter(reveal).length,1,c.out.startNote);
        assertEqual(c.live,colours(1,80));
        c.out.stop();
    }
    console.log('Lights RU G30: automatic start on both recorded entry maps, faults and reselect OK');
}

// The welcome channel may be the last one to go out on any of the
// 19 modules. A single clear reply between two bright ones is not enough.
async function welcomeG30() {
    for (let i=0;i<G.pairs.length;i++) for (let n=1;n<=19;n++) {
        const c = bench({autoStart:true});
        const choice = G.make(i,80);
        let attempts=0, before=0;
        c.out.on('entryWait',s=>{assert.strictEqual(s,choice);attempts++;});
        const white = m=>{m[8+(n-1)*10]=25;return m;};
        c.read=(_,m)=>white(m);
        c.out.show(choice,false);
        await c.wait();
        assertEqual(attempts,1);
        assertEqual(c.writes,[]);
        assert(!c.out._groupChange && !c.out.scene);
        c.reset();
        c.read=(k,m)=>k===2 ? white(m) : m;
        c.out.show(choice,false,true);
        await c.wait();
        assertEqual(attempts,2);
        assertEqual(c.writes,[]);
        c.reset();
        c.read=null;
        c.refuse=(_,k)=>{if(k===1)before=c.reads;};
        c.out.show(choice,false,true);
        await c.wait();
        assertEqual(before,2);
        oneStart(c,i);
        assertEqual(c.writes.map(d=>d[2]),[0,...G.accents,0]);
        c.out.stop();
    }
    for (const mode of ['fault','white-fault','partial','stop','late','bad-release','refused','obsolete','after-reveal']) {
        const c=bench({autoStart:true});
        const choice=G.make(1,80);
        let resumed=0;
        c.out.on('entryWait',(scene,released)=>{
            assertEqual(mode,'late');
            assert.strictEqual(scene,choice);
            assert(released);
            assertEqual(c.writes.length,9);
            assert(!c.writes[8][3]);
            resumed++;
        });
        c.refuse=d=>{
            if (d[3]) return;
            if (mode==='obsolete') c.out.cancelStart();
            if (mode==='bad-release') return [110,218,95];
            if (mode==='refused') return [127,46,34];
        };
        c.read=(k,m)=>{
            if (mode==='after-reveal' ? c.writes.some(reveal) : c.writes.length) m[8]=25;
            if (mode==='white-fault') m[8]=25;
            if (mode.includes('fault')) m[9]=1;
            if (mode==='stop' && k===2) c.out.stop();
            return m;
        };
        c.out.show(choice,false,true,mode==='partial');
        await c.wait();
        assertEqual(resumed,mode==='late' ? 1 : 0);
        if (mode==='after-reveal') assertEqual(c.writes.filter(reveal).length,1);
        else if (mode.includes('fault') || mode==='stop') assertEqual(c.writes,[]);
        else assert(c.writes.length && c.writes.every(d=>dark(d) || !d[3]));
        c.out.stop();
    }
    // The two captured paired maps already require two matching white-free
    // scans before zero-output staging, then two clean dark scans.
    for (const rec of records) for (let i=0;i<G.pairs.length;i++) {
        const c=bench({autoStart:true});
        c.read=(_,m)=>c.writes.length ? m : capture(rec,m,false);
        c.out.show(G.make(i,80),false,true);
        await c.wait();
        oneStart(c,i);
        assertEqual(c.writes.map(d=>d[2]),[0,...G.accents,0]);
        assertEqual(c.reads,5);
        c.out.stop();
    }
}

// The entry exception authorises only darkness and never substitutes for
// either clean map. Exercised independently of the transport's clock.
async function quickG30() {
    for (let i=0;i<G.pairs.length;i++) for (const feet of [[13],[19],[13,19]]) {
        for (const lingering of [0,1]) {
            const c=bench({autoStart:true});
            const choice=G.make(i,80);
            let dispatch=0, clean=0;
            c.read=(k,m)=>{
                if (k<=1+lingering) for (const n of feet) m[8+(n-1)*10]=n===13 ? 100 : 1;
                else if (c.writes.length===8) clean++;
                return m;
            };
            c.refuse=(d,n)=>{
                if (n===1) assertEqual(c.reads,1);
                if (reveal(d)) assertEqual(clean,2);
            };
            c.out.show(choice,false,false,false,()=>{dispatch++;return true;});
            await c.wait();
            oneStart(c,i);
            assertEqual(dispatch,1);
            assertEqual(c.writes.map(d=>d[2]),[0,...G.accents,0]);
            c.out.stop();
        }
    }
    for (const mode of ['unconfirmed','another','range','bright','fault','partial','deferred','recovered',
        'bad-id','white','returned','wrong','lit','fault-dark','lost','stop','lost-release','denied']) {
        const c=bench({autoStart:true,badId:mode==='bad-id'});
        const choice=G.make(1,80);
        let resumes=0;
        c.out.on('entryWait',(scene,released)=>{
            assert.strictEqual(scene,choice);
            if (released) resumes++;
        });
        c.read=(k,m)=>{
            if (!c.writes.length) {
                m[128]=mode==='range' ? 255 : 40;
                if (mode==='another') m[8]=25;
                if (mode==='fault') m[9]=7;
                if (mode==='bright') m[7]=255;
                if (mode==='partial') return m.slice(0,123);
            } else {
                if (mode==='white' || mode==='lost-release' || (mode==='returned' && k===3)) m[188]=10;
                if (mode==='lit') m[7]=1;
                if (mode==='wrong') m.splice(4,3,200,200,200);
                if (mode==='fault-dark') m[9]=7;
                if (mode==='stop') c.out.stop();
                if (mode==='denied') c.denied='Недоступно';
            }
            return m;
        };
        c.refuse=(d,k)=>{
            if (mode==='lost' && k===4) return null;
            if (mode==='lost-release' && !d[3]) return [110,218,95];
        };
        c.out.show(choice,false,mode==='deferred',mode==='recovered',()=>mode!=='unconfirmed');
        await c.wait();
        assert(!c.writes.some(reveal),mode);
        if (['unconfirmed','another','range','bright','fault','partial','deferred','recovered','bad-id'].includes(mode))
            assertEqual(c.writes,[],mode);
        if (['white','returned','lost-release'].includes(mode)) {
            assertEqual(c.writes.length,9,mode);
            assert(!c.writes[8][3] && !c.writes[8][2]);
        }
        assertEqual(resumes,['white','returned'].includes(mode) ? 1 : 0,mode);
        noSweep(c);
        c.out.stop();
    }
    console.log('Lights RU G30: early dark entry, both footwells, 14 pairs and 18 negative cases OK');
}

// The owner's 1/19 photo shows NAD 9 on the driver's door. Use the
// recorded entry RGB/brightness with the flags isolated on one address.
// Status changes, subsequent colours and DTC replies are simulated.
async function isolatedG30() {
    const ok = [89,2,255], fault = ok.concat([0x80,0x44,0xc4,4]);
    const mark = (m,nad) => { m[9+(nad-1)*10]=m[11+(nad-1)*10]=7;return m; };
    let starts=0;
    for (let nad=1;nad<=19;nad++) for (let i=0;i<G.pairs.length;i++) {
        const c=bench({autoStart:true});
        const checks=[];
        c.memory=()=>{checks.push([c.reads,c.writes.length]);return ok;};
        c.read=(k,m)=>{
            c.t+=604;
            if (!c.writes.length) {
                capture(records[0],m,false);
                for (let x=9;x<199;x+=10) m.fill(0,x,x+4);
            }
            return mark(m,nad);
        };
        await c.show(i);
        oneStart(c,i);
        assertEqual(c.writes.map(d=>d[2]),[0,...G.accents,0]);
        assertEqual(checks,[[3,0],[5,8],[7,9]]);
        assert(c.out.startNote.includes('у 1 зоны.'));
        c.out.stop();
        starts++;
    }
    for (const kind of ['clear','shrink','stable','vanish','live-subset','white','gap','drift','unlit',
        'busy','missing','rejected','hot','replaced','short','open','black','new','unstable','no-memory',
        'before','dark','live','stop','lost-write']) {
        const c=bench({autoStart:true,live:colours(0,80)});
        const events=[], checks=[];
        const choice=G.make(2,80);
        c.out.on('startWait',(s,why)=>events.push([s===choice,why]));
        c.out.on('entryWait',s=>events.push([s===choice,'white']));
        c.read=(k,m)=>{
            const before=!c.writes.length, lit=c.writes.some(reveal);
            if (kind==='clear' && k>2 || kind==='vanish' && !before || kind==='gap' && k===2) return m;
            if (kind==='busy' && k===2) return [127,34,33];
            if (kind==='missing' && k===2) return null;
            if (kind==='rejected' && k===2) return [127,34,49];
            if (kind==='shrink' && k===1 || kind==='live-subset' && !lit) mark(m,1);
            if (kind==='replaced' && k===2 || kind==='new' && !before) return mark(m,1);
            mark(m,9);
            if (kind==='white') m[188]=35;
            if (kind==='hot') m[90]=1;
            if (kind==='short') m[91]=0;
            if (kind==='open') m[89]=0;
            if (kind==='drift') m[86]=30+k*3;
            if (kind==='unlit') m[87]=0;
            if (kind==='black' && !before) m.fill(0,84,87);
            if (kind==='unstable' && k===5) m[87]=1;
            if (kind==='stop' && k===2) c.out.cancelStart();
            return m;
        };
        c.memory=k=>{
            checks.push(c.writes.length);
            if (kind==='no-memory') return null;
            return kind===['before','dark','live'][k-1] ? fault : ok;
        };
        if (kind==='lost-write') c.refuse=(d,n)=>n===2?null:undefined;
        c.out.show(choice); await c.wait();
        const why={white:'white',gap:'map',drift:'map',unlit:'map',busy:'probe',missing:'probe'}[kind];
        assertEqual(events,why?[[true,why]]:[],kind);
        if (['clear','shrink','stable','vanish','live-subset'].includes(kind)) {
            oneStart(c,2);
            if (kind==='clear') { assertEqual(checks,[]); assertEqual(c.reads,6); }
            else assertEqual(checks,kind==='live-subset'?[8,9]:[0,8,9],kind);
            if (kind==='stable') {
                c.reset(); await c.show(2);
                assertEqual(c.writes,[],'never black out a proven unchanged look');
            }
        } else {
            assert(!c.proof,kind);
            assertEqual(c.writes.filter(reveal).length,kind==='live'?1:0,kind);
            if (!['live','dark','black','new','unstable','lost-write'].includes(kind)) assertEqual(c.writes,[],kind);
            if (['before','dark','live'].includes(kind)) assert(c.out.startNote.includes('8044C4'));
            await failedStart(c);
        }
        c.out.stop();
    }
    console.log('Lights RU G30: '+starts+' isolated paired starts and driver-door failure checks OK');
}

async function run() {
    await isolatedG30();
    await quickG30();
    await welcomeG30();
    await automaticG30();
    await persistentG30();
    await variablePairedG30();
    await darkLatencyG30();
    await petrolReadback();
    await recoverG30();
    // On first use restore the previously working seven lines in one
    // normal write. No second broadcast when refreshing the twelve others.
    for(let i=0;i<G.pairs.length;i++) {
        const b=bench();
        await b.show(i);
        const expected=colours(i,80);
        assertEqual(b.live,expected);
        assertEqual(b.writes.length,13);
        assertEqual(b.writes[0],lin.writeFrame(0,0,G.pairs[i][1],80,60));
        assert(b.writes.slice(1).every(d=>d[2] && !G.accents.includes(d[2]) && !dark(d) && !ff(d)));
        assertEqual(b.writes.slice(1,6).map(d=>d[2]),[17,2,8,1,7], 'front strips together before footwells');
        for (const v of b.snapshots) for(const n of G.accents) assertEqual(v[n-1],expected[n-1]);
        b.reset();
        await b.show(i);
        assertEqual(b.writes,[]);
        b.t+=41000; b.out.redraw(); await b.wait();
        assert(b.writes.length===19 && b.writes.every(d=>d[2] && !dark(d) && !ff(d)));
        await b.settle();
        await b.test();
        assertEqual(b.proof,Start.PROOF,b.out.startNote);
        assertEqual(b.writes.filter(reveal).length,1);
        assertEqual(b.live,expected);
        assert(!b.writes.some(d=>d[5]===255&&!ff(d)));
        // A restart uses only the saved proof, not a stale readback.
        const c=bench({proof:b.proof});
        await c.show(i);
        assertEqual(c.live,expected);
        assertEqual(c.writes.length,9,c.out.startNote);
        assertEqual(c.writes.map(d=>d[2]),[0,3,6,9,12,15,16,18,0]);
        assert(c.writes.slice(0,8).every(dark));
        assert(c.snapshots.slice(0,8).every(v=>v.every(l=>l[0]===0)));
        assertEqual(c.snapshots[8],expected);
        assert(reveal(c.writes[8]));
        assertEqual(c.writes[8][4],80);
        c.reset();
        await c.show(i);
        assertEqual(c.writes,[]);
        c.t+=41000;c.out.redraw();await c.wait();
        assertEqual(c.writes.length,19);
        assert(c.writes.every(d=>d[2]&&!dark(d)&&!ff(d)));
        c.snapshots.forEach(v=>assertEqual(v,expected));
        c.reset();
        await c.show((i+1)%G.pairs.length);
        assertEqual(c.live,colours((i+1)%G.pairs.length,80));
        assertEqual(c.writes.filter(reveal).length,1);
        assert(c.snapshots.slice(0,-1).every(v=>v.every(l=>l[0]===0)));
        c.out.checkStart();
        assert(!c.proof);
        c.out.stop(); b.out.stop();
    }
    // Stop all while staging, including before the first successful
    // scene has a cache. Give back once, never finish the old selection.
    for (let i=0;i<G.pairs.length;i++) for (let step=1;step<=9;step++) {
        const c=bench({autoStart:true});
        if (step%2===0) { await c.show((i+1)%G.pairs.length); c.reset(); }
        c.after=(_,n)=>{ if (n===step) c.out.carColour(); };
        await c.show(i);
        noSweep(c);
        assertEqual(c.writes.slice(step),[lin.releaseFrame(0,0)]);
        assertEqual(c.writes.filter(reveal).length,step===9?1:0);
        await failedStart(c);
        c.out.stop();
    }
    // No action on an invalid layout or rejected preflight. The active
    // pair persists and the next valid attempt is one group again.
    for (let i=0;i<G.pairs.length;i++) {
        const c=bench({autoStart:true});
        const next=(i+1)%G.pairs.length;
        await c.show(i); c.reset();
        const active=c.out.scene;
        c.badId=true;
        await c.show(next);
        assert.strictEqual(c.out.scene,active);
        assertEqual(c.writes,[]);
        assertEqual(c.live,colours(i,80));
        c.badId=false;
        await c.show(next); oneStart(c,next);
        c.reset();
        c.out.show(G.make(next,60)); await c.wait();
        noSweep(c);
        assertEqual(c.writes.filter(reveal).length,1);
        assertEqual(c.live,colours(next,60));
        c.out.stop();
    }
    // Launch from an empty store and change between every pair of schemes.
    // No checkStart call, proof injection, console probe or visible sweep.
    for (let from=0;from<G.pairs.length;from++) for (let to=0;to<G.pairs.length;to++) {
        const c = bench({autoStart:true});
        const grouped = i => {
            assertEqual(c.writes.map(d=>d[2]),[0,3,6,9,12,15,16,18,0],c.out.startNote);
            assert(c.writes.slice(0,8).every(dark) && reveal(c.writes[8]));
            assert(c.snapshots.slice(0,8).every(f=>f.every(l=>l[0]===0)));
            assertEqual(c.live,colours(i,80));
            assertEqual(c.proof,Start.PROOF);
        };
        await c.show(from);
        grouped(from);
        c.reset();
        await c.show(to);
        if (from===to) assertEqual(c.writes,[]);
        else grouped(to);
        await c.settle();
        assertEqual(c.live,colours(to,80));
        c.t+=61000;
        await c.show(to);
        grouped(to);
        c.out.stop();
    }
    for (const stale of [false,true]) {
        const c=bench({autoStart:true});
        let darkMap;
        c.read=(n,m)=>{
            if (n===2) darkMap=m.slice();
            if (stale && n===3) return darkMap;
            if (n>=3) for (let i=0;i<19;i++) m[3+10*i+4]=20+i;
            return m;
        };
        await c.show(1);
        assert(c.proof && c.proof.level===80,c.out.startNote);
        assertEqual(c.proof.levels,Array.from({length:19},(_,i)=>20+i));
        assertEqual(c.writes.filter(reveal).length,1);
        c.reset(); c.read=null;
        c.out.show(G.make(0,70)); await c.wait();
        assertEqual(c.writes.filter(reveal).length,1);
        assertEqual(c.live,colours(0,70));
        assertEqual(c.proof,Start.PROOF);
        c.out.stop();
    }
    {
        const c=bench({autoStart:true});
        c.out.saveStart=()=>{throw new Error('storage unavailable');};
        await c.show(1);
        assert(c.out.startVerified && !c.proof);
        assertEqual(c.writes.length,9);
        assertEqual(c.live,colours(1,80));
        c.out.stop();
    }
    for (const opts of [{badId:true},{denied:'Нет данных о скорости.'},{badFF:'all'}]) {
        const c=bench(Object.assign({autoStart:true},opts));
        await c.show(2);
        assert(!c.proof);
        assertEqual(c.writes.filter(reveal).length,opts.badFF ? 1 : 0);
        await failedStart(c);
        c.out.stop();
    }
    for (const rec of records) {
        const b=bench();
        await b.show(1);await b.settle();
        b.read=(_,m)=>{
            rec.records.forEach(([nad,row])=>m.splice(3+10*(nad-1),10,...Buffer.from(row,'hex')));
            return m;
        };
        await b.test();
        assert(!b.proof && /код 07/.test(b.out.startNote),b.out.startNote);
        assert.strictEqual(b.reads,2);
        assertEqual(b.writes,[]);
        b.out.stop();
    }
    // The photo shows NAD 19 and only the first nonzero 07 byte.
    // Exercise both individual indicators as well as the recorded pair.
    // No staging on an unresolved flag or a single clean sample.
    const foot = 3 + 18*10;
    for (const fault of [[7,0,7,0],[7,0,0,0],[0,0,7,0]]) {
        for (const mode of ['after-three','flicker','persistent','hot','missing','white','moving','cancel','other']) {
            const c=bench();
            await c.show(1); await c.settle();
            c.read=(n,m)=>{
                if (n===1 || (mode==='after-three' && n<=3) || mode==='persistent' ||
                    (mode==='flicker' && n%2)) m.splice(foot+6,4,...fault);
                if (n===2) {
                    if (mode==='missing') return null;
                    if (mode==='hot') m[foot+7]=7;
                    if (mode==='other') m[9]=m[11]=7;
                    if (mode==='white') m[foot+5]=1;
                    if (mode==='moving') c.denied='Автомобиль движется.';
                    if (mode==='cancel') c.out.checkStart();
                }
                return m;
            };
            const at=[];
            c.after=()=>at.push(c.reads);
            await c.test();
            if (mode==='after-three') {
                assertEqual(at[0],5);
                assertEqual(c.proof,Start.PROOF,c.out.startNote);
                assertEqual(c.writes.filter(reveal).length,1);
                assertEqual(c.live,colours(1,80));
            } else {
                assert(!c.proof && c.reads<=5,mode);
                assertEqual(c.writes,[],mode);
                if (mode==='persistent'||mode==='flicker') {
                    assert(/Карта зон.*№19.*07.*Без общего старта/.test(c.out.startNote),c.out.startNote);
                    assert(c.out.startNote.includes(fault.map(x=>x?'07':'00').join('/')));
                }
            }
            c.out.stop();
        }
    }
    // Do not block a real warning through the module-19 settling delay.
    {
        const c=bench();
        await c.show(1); await c.settle();
        c.read=(_,m)=>{m[foot+6]=m[foot+8]=7;return m;};
        let elapsed=0;
        c.out.sleep=async ms=>{
            elapsed+=ms; c.t+=ms;
            c.out.doors(['statusDoorSwitchPSD'],true,false);
        };
        await c.test();
        assert(elapsed>0 && elapsed<=75 && !c.proof);
        assertEqual(c.reads,1);
        assertEqual(c.writes,[lin.writeFrame(0,3,[255,0,0],100,5)]);
        c.out.doors([],true,false);await c.wait();
        assertEqual(c.live,colours(1,80));
        c.out.stop();
    }
    // A flag can first appear at any read barrier, even after the tray
    // check. Re-read only, never issue a second group brightness command.
    for (let phase=1;phase<=6;phase++) for (const persistent of [true,false]) {
        const c=bench();
        await c.show(1); await c.settle();
        c.read=(n,m)=>{
            if(n===phase || (persistent && n>phase)) m[foot+6]=m[foot+8]=7;
            return m;
        };
        await c.test();
        assertEqual(!!c.proof,!persistent,c.out.startNote);
        assertEqual(c.writes.filter(reveal).length,!persistent || phase===6 ? 1 : 0);
        if (persistent) assert(c.out.startNote.includes('№19'));
        assertEqual(c.live,colours(1,80));
        c.out.stop();
    }
    for (let pair=0;pair<G.pairs.length;pair++) {
        const c=bench({proof:Start.PROOF});
        c.read=(n,m)=>{
            if (n<=2) m[foot+6]=m[foot+8]=7;
            return m;
        };
        await c.show(pair);
        assertEqual(c.writes.filter(reveal).length,1);
        assertEqual(c.snapshots.length,9);
        assert(c.snapshots.slice(0,8).every(s=>s.every(v=>v[0]===0)));
        assertEqual(c.snapshots[8],colours(pair,80));
        c.out.stop();
    }
    const b=bench();
    await b.show(1);await b.settle();
    b.badFF=14;await b.test();
    assert(!b.proof && b.writes.every(d=>d[2]===14) && /не сохранил/.test(b.out.startNote));
    assertEqual(b.live,colours(1,80));
    b.reset();b.badFF='all';
    b.read=(n,m)=>{if(n===1)m[3+5]=1;return m;};
    await b.test();assert(!b.proof && b.writes.length===0);
    b.out.stop();
    // Interrupt every possible dark stage, including the last ACK.
    for(let n=1;n<=8;n++){
        const c=bench({proof:Start.PROOF});
        c.refuse=(d,index)=>index===n ? [0x7f,0x2e,0x22] : undefined;
        await c.show(4);
        assert(!c.writes.some(reveal));
        assertEqual(c.live,colours(4,80));
        c.out.stop();
        const d=bench({proof:Start.PROOF});
        d.after=(_,i)=>{if(i===n)d.out.show(G.make(5,80));};
        await d.show(0);
        assertEqual(d.writes.filter(reveal).length,1);
        assertEqual(d.live,colours(5,80));
        assert(d.snapshots.slice(0,-1).every(v=>v.every(l=>l[0]===0)));
        d.out.stop();
    }
    for (const what of ['none','wrong','white','bad-id','flag','flag-dark','incomplete','still-on',
        'slow','negative','bad-echo','busy','stop','hold','off','change','own','door','interrupt','cancel']) {
        const c=bench({proof:Start.PROOF, badId:what==='bad-id'});
        c.read=(n,m)=>{
            if (what==='none') return null;
            if (what==='wrong') m[3]=16;
            if (what==='white') m[8]=21;
            if (what==='flag'||(n===2 && what==='flag-dark'))m[10]=1;
            if (what==='incomplete') return m.slice(0,193);
            if (what==='still-on'&&n===2)m[7]=30;
            if (what==='slow'&&n===2)c.t+=11000;
            return m;
        };
        c.refuse=(d,n)=>{
            if (n===3 && what==='negative')return null;
            if (n===3 && what==='bad-echo')return [110,218,95];
            if (n===3 && what==='busy') throw Error('BUSY');
        };
        c.after=(d,n)=>{
            if (n!==3) return;
            if (what==='stop') c.out.stop();
            if (what==='hold') c.out.hold('comfort',true);
            if (what==='off') c.out.carColour();
            if (what==='change') c.out.dim(0.7);
            if (what==='own') c.out.carOwn('car',l=>l.nad===3);
            if (what==='door') c.out.overlay('door',l=>l.nad===6,()=>({rgb:[254,0,0],bright:90}),true);
            if (what==='interrupt')c.denied='Дверь открыта.';
            if (what==='cancel')c.out.checkStart();
        };
        await c.show(1);
        assert(!c.writes.some(reveal), what);
        if(['none','wrong','white','bad-id','flag','incomplete'].includes(what))assert(!c.writes.some(dark),what);
        if(['stop','hold'].includes(what))assertEqual(c.writes.length,3,what);
        else if(what==='off') assert(c.writes.slice(3).length && c.writes.slice(3).every(d=>!d[3]));
        else if(what==='change') assertEqual(c.live,colours(1,56));
        else if(what==='own') assert(!c.writes.slice(3).some(d=>!d[2]||d[2]===3));
        else if(what==='door') assertEqual(c.live[5],[90,254,0,0]);
        else assertEqual(c.live,colours(1,80),what);
        c.out.stop();
    }
    // Opening at any step of a staged start cancels it. Only the app
    // signal may replace the door colour. Never release or darken a zone.
    for (const signal of [false,true]) for (let n=1;n<=9;n++) {
        const c=bench({proof:Start.PROOF});
        c.after=(_,i)=>{if(i===n)c.out.doors(['statusDoorSwitchDRD'],signal,false);};
        await c.show(1);
        assert(c.writes.slice(n).every(d=>d[2] && d[3] && !dark(d) && !ff(d)));
        if (signal) assert(c.writes.slice(n).some(d=>d[2]===9 && d[5]===254 && !d[6] && !d[7]));
        else assertEqual(c.live,colours(1,80));
        c.out.doors([],signal,false);await c.wait();
        assertEqual(c.live,colours(1,80));
        c.out.stop();
    }
    // A changed colour on just one module after the group command must
    // prevent learning the capability, even if brightness is right.
    for(const mode of ['one','all']){
        const c=bench();
        await c.show(2); await c.settle();
        c.read=(n,m)=>{
            if(n===6) {
                if(mode==='one')m[3+11*10+2]++;
                else for(let j=0;j<19;j++)m.splice(4+10*j,3,30,30,30);
            }
            return m;
        };
        await c.test();
        assert(!c.proof && c.writes.some(reveal));
        assertEqual(c.live,colours(2,80));
        c.out.stop();
    }
    // At entry a single reply with white footwell lights used to send
    // a verified G30 down the 19-write fallback without a second look.
    // Use the two captured locations and approximate 1 s map turnaround.
    for (const manual of [true,false]) for (const mode of ['driver','passenger','both','steady',
        'flicker','again','other','warning','drop','cancel','motion','paired','new-fault',
        'new-07','white-07','changed-07']) {
        const c = bench({proof:manual ? null : Start.PROOF});
        if (manual) { await c.show(1); await c.settle(); }
        const firstWrite = [];
        const valid = ['driver','passenger','both','again','paired'].includes(mode);
        c.after=()=>firstWrite.push(c.reads);
        c.read=(n,m)=>{
            c.t+=550;
            if (mode==='paired'||mode==='new-fault') {
                if (n<=2) {
                    // Copy only the flags, in the order of the captures.
                    const which = mode==='paired' ? n-1 : 2-n;
                    records[which].records.forEach(([nad,row])=>
                        m.splice(9+(nad-1)*10,4,...Buffer.from(row,'hex').slice(6,10)));
                }
            } else if (mode==='changed-07') {
                if (n===1) m[foot+6]=7;
                if (n===2) m[foot+8]=7;
            } else if (n===1 || mode==='steady' || (mode==='both'&&n<=3) ||
                (mode==='flicker'&&n%2) || (mode==='again'&&n===3)) {
                if (mode!=='passenger') m[8+12*10]=25;
                if (mode!=='driver') m[8+18*10]=30;
                if (mode==='other') m[8]=25;
                if (mode==='warning') m[10+18*10]=1;
                if (mode==='white-07') m[foot+6]=7;
            }
            if (n===2) {
                if (mode==='new-07') m[foot+6]=7;
                if (mode==='drop') return null;
                if (mode==='cancel') c.out.cancelStart();
                if (mode==='motion') c.denied='Нет нулевой скорости.';
            }
            return m;
        };
        if (manual) await c.test(); else await c.show(1);
        if (valid) {
            assertEqual(firstWrite[0],mode==='both'||mode==='again'?5:mode==='paired'?4:3,mode);
            assertEqual(c.writes.filter(reveal).length,1,mode);
            assert(c.proof && /19/.test(c.out.startNote));
            if (!manual) assert(c.snapshots.slice(0,8).every(s=>s.every(l=>!l[0])));
        } else {
            assert(c.reads<=5 && !c.writes.some(w=>!w[2]||ff(w)||dark(w)),mode);
            if (mode.endsWith('-07')) {
                assertEqual(c.reads,mode==='white-07'?1:2,mode);
                assert(/№19.*07.*Без общего старта/.test(c.out.startNote),c.out.startNote);
            }
            if (manual) assert(!c.proof && !c.writes.length);
        }
        assertEqual(c.live,colours(1,80));
        c.out.stop();
    }
    // An identical old LIN frame can arrive on either side of the
    // brightness-only write. The command itself must never be repeated.
    for (const mode of ['old','partial','dark','both','stuck','wrong','missing','hot','slow','post-stuck']) {
        const c=bench({proof:Start.PROOF,live:colours(0,80)});
        const post = mode==='dark'||mode==='post-stuck';
        let before, zero, restored=false;
        c.read=(n,m)=>{
            if (n===1) { before=m.slice(); return m; }
            if (!c.writes.some(reveal)) {
                for(let i=0;i<19;++i) m.fill(0,4+10*i,7+10*i);
                zero=m.slice();
                if (post) return m;
                if (n===2 || mode==='stuck') {
                    if (mode==='slow') c.t+=4500;
                    if (mode==='wrong') before[7]--;
                    if (mode==='partial') {
                        m.splice(3,10,...before.slice(3,13));
                        return m;
                    }
                    return before.slice();
                }
                if (mode==='missing') return null;
                if (mode==='hot') m[10]=1;
            } else if (mode==='post-stuck' || (!restored && (post||mode==='both'))) {
                restored=true;
                return zero.slice();
            }
            return m;
        };
        await c.show(1);
        const success = ['old','partial','dark','both'].includes(mode);
        assertEqual(c.writes.filter(reveal).length,success||post?1:0,mode);
        if (success) {
            assertEqual(c.writes.length,9,mode);
            assert(c.proof && /Цвета и яркость проверены во всех 19 зонах/.test(c.out.startNote));
        } else assert(/Без общего старта/.test(c.out.startNote),mode);
        assertEqual(c.live,colours(1,80));
        c.out.stop();
    }
    const retry=bench({proof:Start.PROOF});
    retry.read=(n,m)=>{
        if(n===1) m[9]=m[11]=7;
        if(n===4) for(let j=0;j<19;j++)m.splice(4+10*j,3,0,0,0);
        return m;
    };
    await retry.show(1);
    assertEqual(retry.reads,5); // flag, two clean maps, zero, final
    assertEqual(retry.writes.filter(reveal).length,1);
    assertEqual(retry.live,colours(1,80));
    retry.out.stop();
    // Late acknowledgment, lost reply or rejection of the first bus
    // write: handle an immediate owner change and repair individually.
    for(const mode of ['off','lost','nrc','wrong','own']) {
        const c=bench();
        c.refuse=(_,n)=>{
            if (n!==1) return;
            if (mode==='lost') { c.out.carColour(); return null; }
            if (mode==='nrc') return [127,46,33];
            if (mode==='wrong') return [110,218,95];
        };
        c.after=(_,n)=>{
            if (n!==1) return;
            if (mode==='off') c.out.carColour();
            if (mode==='own') c.out.carOwn('one', l=>l.nad===3);
        };
        await c.show(2);
        if(mode==='off'||mode==='lost') {
            assert.strictEqual(c.writes.length,2);
            assertEqual(c.writes[1],lin.releaseFrame(0,0));
            assert.strictEqual(c.out._last.size,0);
        } else if (mode==='own') {
            assertEqual(c.writes[1],lin.releaseFrame(0,3));
            assertEqual(c.live[2],[0,0,0,0]);
        } else {
            assertEqual(c.writes.length,20);
            assertEqual(c.writes[0][2],0);
            assert(c.writes.slice(1).every(d=>d[2] && !dark(d) && !ff(d)));
            assertEqual(c.live,colours(2,80));
        }
        c.out.stop();
    }
    // Two pairs share amber. A change to the background alone, a level
    // change or a door interruption cannot leak the line colour again.
    {
        const c=bench();
        await c.show(1); await c.settle();
        await c.show(3);
        assertEqual(c.writes.length,12);
        assert(c.writes.every(d=>d[2] && !G.accents.includes(d[2])));
        assertEqual(c.live,colours(3,80));
        await c.settle();
        c.out.show(G.make(3,60)); await c.wait();
        assert(c.writes.length===19 && c.writes.every(d=>d[2]));
        await c.settle(); await c.show(4);
        assertEqual(c.writes[0],lin.writeFrame(0,0,G.pairs[4][1],80,60));
        assertEqual(c.live,colours(4,80));
        c.out.stop();
    }
    for (const mode of ['opened','closed','stale','slow','region','hold','boot-open']) {
        const c=bench();
        const key='statusDoorSwitchDRD';
        if (mode==='boot-open') c.out.doors([key],false,false);
        c.out.show(G.make(1,80));
        if (mode==='opened'||mode==='closed') c.out.doors([key],false,false);
        if (mode==='closed') c.out.doors([],false,false);
        if (mode==='stale') c.out.doorsReady=()=>false;
        if (mode==='slow') c.t+=3500;
        if (mode==='region') c.out.overlay('reg|dash',l=>l.nad===15,()=>({rgb:[1,2,3],bright:90}),true);
        if (mode==='hold') { c.out.hold('comfort',true); c.out.hold('comfort',false); }
        await c.wait();
        assert(c.writes.length && c.writes.every(d=>d[2] && !ff(d) && !dark(d)), mode);
        if (mode==='opened'||mode==='boot-open') {
            assert(c.writes.every(d=>d[3]));
            assertEqual(c.live,colours(1,80));
            c.out.doors([],false,false);await c.wait();
            assert(c.writes.every(d=>d[2]));
        }
        if (mode!=='region') assertEqual(c.live,colours(1,80));
        c.out.stop();
    }
    // A brightness-normalising module cannot distinguish two blue
    // intensities. Real change of hue, one stale read, no change at all,
    // a wrong colour, and a wrong brightness must remain distinguishable.
    for(const mode of ['normalised','stale-once','ignored','wrong','level','red','abort']) {
        const c=bench();
        await c.show(1); await c.settle();
        const i=3+13*10;
        let old;
        c.read=(n,m)=>{
            if(n===1) old=m.slice(i+1,i+5);
            if(mode==='normalised' && m[i+1]) m[i+1]=254;
            if (n===2 || n===3) {
                if(mode==='ignored'||(mode==='stale-once' && n===2)) m.splice(i+1,4,...old);
                if(mode==='wrong') m.splice(i+1,3,0,0,0);
                if(mode==='red') m.splice(i+1,3,0,0,204);
                if(mode==='level') m[i+4]=43;
                if(mode==='abort') c.out.checkStart();
            }
            return m;
        };
        await c.test();
        assertEqual(c.writes[0],lin.writeFrame(0,14,[0,254,0],80,14));
        assertEqual(c.writes.filter(d=>d[6]===254).length,1);
        if(mode==='normalised'||mode==='stale-once') {
            assertEqual(c.proof,Start.PROOF,c.out.startNote);
            assertEqual(c.writes.filter(reveal).length,1);
            assertEqual(c.reads,mode==='normalised'?6:7);
        } else {
            assert(!c.proof && c.writes.every(d=>d[2]===14 && !ff(d) && !dark(d)),mode);
            if(mode!=='abort') {
                const expected=mode==='ignored'?'RGB не изменился':mode==='level'?'Яркость 43':'Другой цвет';
                assert(c.out.startNote.includes('№14. '+expected),c.out.startNote);
                assertEqual(c.reads,3);
            }
        }
        assertEqual(c.live,colours(1,80)); c.out.stop();
    }
    // Slow gateway, stale reference after a fade, saturated blue
    // telemetry, and stable (lower) individual levels are separate cases.
    for(const mode of ['silence','missing-once','busy-once','lag','scaled','saturated','black',
        'wrong-hue','zero','high','unstable','stale-change','bad-trial','changed-level','denied']) {
        const c=bench();
        await c.show(1); await c.settle();
        c.read=(n,m)=>{
            const i = 3 + 10 * 7; // lower light #8
            if (mode==='silence'||(n===1 && mode==='missing-once')) return null;
            if (n===1 && mode==='busy-once') return [127,34,33];
            if (mode==='denied') return [127,34,34];
            if(n===1 && mode==='lag') { m[i+4]=0; m[i+1]=0; }
            if(mode==='saturated' && m[i+1]>0) m[i+1]=255;
            if(mode==='black') m[i+1]=0;
            if(mode==='wrong-hue') m.splice(i+1,3,0,180,254);
            if(mode==='zero') m[i+4]=0;
            if(mode==='high') m[i+4]=92;
            if(mode==='unstable') m[i+4]=n%2 ? 50 : 49;
            if(mode==='stale-change') { m[i+4]=50; if(n%2===0) m[i+1]-=4; }
            if(mode==='bad-trial' && n===2) return null;
            if((mode==='scaled'||mode==='changed-level') && m[i+4]>0) m[i+4]=mode==='changed-level' && n>=7 ? 51 : 52;
            return m;
        };
        await c.test();
        const note = c.out.startNote;
        if(['lag','busy-once','missing-once','saturated','scaled'].includes(mode)) {
            assert(c.proof && c.writes.filter(reveal).length===1,mode+' '+note);
            if(mode==='lag') assertEqual(c.writes[0],lin.writeFrame(0,8,[0,0,255],80,60));
            if(mode==='scaled'){
                assert(Start.calibration(c.proof));
                const r=bench({proof:JSON.parse(JSON.stringify(c.proof))});
                r.read=c.read;
                await r.show(1);
                assertEqual(r.writes.filter(reveal).length,1);
                assert(r.proof);
                r.reset();
                r.out.show(G.make(0,70)); await r.wait();
                assert(!r.writes.some(reveal) && !r.writes.some(dark));
                assertEqual(r.live,colours(0,70));
                r.out.stop();
            }
        } else {
            assert(!c.proof,mode);
            if(mode==='silence') assert(c.reads===2 && /Карта зон.*Нет ответа/.test(note),note);
            else if(mode==='denied') assert(c.reads===1 && /Отказ BDC 22/.test(note),note);
            else if(mode==='bad-trial') assert(c.reads===2 && /Консоль.*Нет ответа/.test(note),note);
            else assert(/Зона 8/.test(note),note);
            if(mode!=='changed-level') assert(!c.writes.some(reveal),mode);
        }
        // Green is allowed on the tray alone during the parked test.
        for(const v of c.snapshots) v.forEach(([level,r,g,b],i)=>{
            if(i===13 && !r && g===254 && !b) return;
            if(level>0) assert(G.accents.includes(i+1) ? !b && r && g : !r && !g && b,mode);
        });
        assertEqual(c.live,colours(1,80));
        c.out.stop();
    }
    // Owner's screen: first zone reports 21 for a 70 request. The
    // other levels and settling patterns are simulated. Previously any
    // unstable zone silently discarded calibration for ALL the others.
    for (const mode of ['steady','early','fade','tray-off','tray-on','late','drift','wrong','moved','post',
        'jitter','low','after-colour','shift','small-shift','tray-shift']) {
        const c = bench(), pair = 1;
        c.out.show(G.make(pair,70)); await c.wait(); await c.settle();
        // Simulate a 70% request with the relative levels in the December
        // maps. Do not copy their LED fault flags into this healthy bench.
        const levels = records[0].records.map(r=>Math.floor(Buffer.from(r[1],'hex')[4]*0.7));
        assertEqual(levels[0],21);
        const ix = nad => 3 + (nad-1)*10;
        let green;
        c.read=(n,m)=>{
            levels.forEach((v,i)=>{ if (m[ix(i+1)+4]) m[ix(i+1)+4]=v; });
            if (mode==='jitter' && m[ix(1)+1]) {
                m[ix(1)+1]=30+(n%2)*3;
                if (m[ix(14)+1]) m[ix(14)+1]=31+(n%2);
            }
            if (mode==='low' && m[ix(1)+1]) m[ix(1)+1]=10+(n%2)*2;
            if (mode==='after-colour' && n>=7) m[ix(12)+3]-=4;
            if (mode==='shift' && n>=7) m.splice(ix(12)+1,3,200,0,0);
            if (mode==='small-shift' && n>=7 && m[ix(12)+3]) m[ix(12)+3]-=3;
            if (mode==='tray-shift' && n===5) m[ix(14)+1]-=4;
            if (mode==='early' && n===1) m[ix(1)+4]=70;
            if (mode==='fade' && n===1) m[ix(12)+4]=41;
            if (mode==='tray-off' && n===3) green=m.slice(ix(14),ix(14)+10);
            if (mode==='tray-off' && n===4) m.splice(ix(14),10,...green);
            if (mode==='tray-on' && n===5) m[ix(14)+4]=0;
            if (mode==='late' && n===7) m[ix(1)+4]=20;
            if (mode==='drift') m[ix(12)+4]=40+n;
            if (mode==='wrong') m[ix(12)+4]=0;
            if (mode==='moved' && n===3) c.denied='Дверь открыта.';
            if (mode==='moved' && n===1) m[ix(12)+4]=41;
            if (mode==='post' && n>=7) m[ix(12)+4]=41;
            return m;
        };
        await c.test();
        const note = c.out.startNote;
        if (['low','tray-shift','after-colour','shift'].includes(mode)) {
            assert(!c.proof,mode);
            if (mode==='low') assert(note.includes('До старта. Зона 1.'),note);
            else if (mode==='tray-shift') assert(note.includes('не сохранил цвет'),note);
            else assert(note.includes('После старта. Зона 12.'),note);
            assertEqual(c.writes.filter(reveal).length,mode==='low'||mode==='tray-shift'?0:1);
        } else if (['drift','wrong','moved','post'].includes(mode)) {
            assert(!c.proof,mode);
            if (mode==='moved') assert(/открыта/.test(note),note);
            else assert(note.includes((mode==='post'?'После':'До')+' старта. Зона 12.'),note);
            assertEqual(c.writes.filter(reveal).length,mode==='post'?1:0);
        } else {
            assertEqual(c.proof,{model:Start.PROOF,level:70,levels},mode+' '+note);
            if(mode==='steady') assertEqual(c.writes[0][2],14,'do not rewrite correctly scaled zones');
            assertEqual(c.writes.filter(reveal).length,1);
            const boot=bench({proof:JSON.parse(JSON.stringify(c.proof))});
            boot.read=(_,m)=>c.read(10,m);
            boot.out.show(G.make(pair,70)); await boot.wait();
            assert(boot.proof && boot.writes.filter(reveal).length===1,mode+' '+boot.out.startNote);
            assertEqual(boot.snapshots.length,9);
            assert(boot.snapshots.slice(0,8).every(v=>v.every(l=>l[0]===0)));
            assertEqual(boot.snapshots[8],colours(pair,70));
            boot.out.stop();
        }
        assertEqual(c.live,colours(pair,70));
        c.out.stop();
    }
    for (const bad of [null,{}, {model:Start.PROOF,level:80,levels:[]},
        {model:Start.PROOF,level:80,levels:Array(19).fill(0)},
        {model:Start.PROOF,level:80,levels:Array(19).fill(81)}]) assert(!Start.calibration(bad));
    const level=bench({proof:Start.PROOF});
    await level.show(0);level.reset();
    level.out.show(G.make(0,70));await level.wait();
    assertEqual(level.live,colours(0,70));
    assert(level.writes.every(d=>d[2]&&!dark(d)&&!ff(d)));
    level.snapshots.forEach(v=>v.forEach((l,i)=>assertEqual(l.slice(1),colours(0,70)[i].slice(1))));
    level.out.stop();
    const precise=bench();
    await precise.show(1); await precise.settle();
    precise.out.show(G.make(1,79));await precise.wait();
    await precise.test();
    assert(precise.proof && precise.writes.some(reveal),precise.out.startNote);
    assertEqual(precise.live,colours(1,79));
    precise.out.stop();
    const late=bench();
    late.after=(_,n)=>{ if(n===1)late.t+=20000; };
    late.out.show(G.make(1,80));await late.test();
    assert(!late.proof && !late.out._startTest && /15 секунд/.test(late.out.startNote));
    assert(!late.writes.some(d=>dark(d)||ff(d)));
    late.out.stop();
    const partial=bench({proof:Start.PROOF});
    partial.read=(n,m)=>{ if(n===2)m.splice(4,3,0,0,0); return m; };
    await partial.show(1);
    assert(!partial.writes.some(reveal));
    assertEqual(partial.live,colours(1,80));
    partial.out.stop();
    const delayed=bench();
    delayed.out.show(G.make(4,80));
    await delayed.test(); // tapped while the very first write was in flight
    assert(delayed.proof && delayed.writes.filter(reveal).length===1,delayed.out.startNote);
    delayed.out.stop();
    const blocked=bench({proof:Start.PROOF,denied:'Нет данных о скорости.'});
    await blocked.show(3);
    assert(!blocked.writes.some(d=>dark(d)||ff(d)));
    blocked.out.stop();
    for(const inv of [known.slice(1), lin.sample(), known.concat(Object.assign({},known[0],{bus:1})),
        [Object.assign({},known[0],{blind:true})].concat(known.slice(1))]){
        const c=bench({proof:Start.PROOF,known:inv});
        await c.show(1);
        assertEqual(c.writes,[]);
        c.out.stop();
    }
    // Another diagnostic client of this app cannot get between preparation
    // and reveal, and cancelling before the transport turn emits no start.
    const queued=bench({proof:Start.PROOF});
    queued.after=(_,n)=>{if(n===1)queued.pending=queued.diag.physical(0x43,0x22,[1,2]);};
    await queued.show(1); await queued.pending;
    assertEqual(queued.extra,14);
    queued.out.stop();
    const stop=bench({proof:Start.PROOF});
    const p=stop.diag.physical(0x43,0x22,[1,2]);
    stop.out.show(G.make(0,80));
    stop.out.stop();await p;await stop.wait();
    assertEqual(stop.writes,[]);
    const one=bench({proof:Start.PROOF});
    one.out.show({upper:{rgb:[0,0,255],bright:55},lower:{rgb:[0,0,255],bright:55},kind:'solid'});
    await one.wait();assertEqual(one.writes,[[218,94,0,1,55,0,0,254,60]]);
    one.out.stop();
    // Every ordered pair, including unchanged scenes and shared accents.
    // The control path must never depend on polling order on the bus.
    for (const proof of [null, Start.PROOF]) for (let from=0;from<G.pairs.length;from++) {
        for (let to=0;to<G.pairs.length;to++) {
            const c=bench({proof,known:known.slice(from).concat(known.slice(0,from))});
            await c.show(from);
            c.reset();
            await c.show(to);
            const expected=colours(to,80);
            assertEqual(c.live,expected);
            if (from===to) assertEqual(c.writes,[]);
            else if (proof) {
                assertEqual(c.writes.filter(reveal).length,1);
                assert(c.snapshots.slice(0,-1).every(frame=>frame.every(zone=>zone[0]===0)));
                assertEqual(c.snapshots[c.snapshots.length-1],expected);
            } else {
                assert(c.writes.every(d=>!dark(d)&&!ff(d)));
                if (G.pairs[from][1].join()===G.pairs[to][1].join())
                    assert(c.writes.every(d=>d[2]&&!G.accents.includes(d[2])));
            }
            c.out.stop();
        }
    }
    // A speed sample can expire at any of the eight preparatory writes.
    // Do not reveal an incomplete layout. Repair every zone individually.
    for (let n=1;n<=8;n++) {
        const c=bench({proof:Start.PROOF});
        c.after=(_,i)=>{if(i===n)c.denied='Нет свежих данных о скорости.';};
        await c.show(1);
        assert(!c.writes.some(reveal));
        assert(c.writes.slice(n).every(d=>d[2]&&!dark(d)&&!ff(d)));
        assertEqual(c.live,colours(1,80));
        c.out.stop();
    }

    // A real calibration can be restricted to one brightness. The user's
    // stored brightness always wins. No extra door/renewal broadcasts.
    for (const denied of [null,'Нет данных о скорости.']) for(const level of [60,80]) {
        const proof={model:Start.PROOF,level:70,levels:Array(19).fill(21)};
        const c=bench({proof,denied});
        c.out.show(G.make(1,level));await c.wait();
        assertEqual(c.live,colours(1,level));
        assertEqual(c.proof,proof);
        assert(c.writes.every(d=>!dark(d)&&!ff(d)));
        assertEqual(c.writes.filter(d=>!d[2]).length,denied?0:1);
        if (!denied) {
            assertEqual(c.writes[0],lin.writeFrame(0,0,G.pairs[1][1],level,60));
            assertEqual(c.writes.length,13);
            assert(c.writes.slice(1).every(d=>d[2] && !G.accents.includes(d[2])));
        }
        c.reset();
        c.out.show(G.make(1,level+10));await c.wait();
        assertEqual(c.live,colours(1,level+10));
        assert(c.writes.every(d=>d[2]&&!dark(d)&&!ff(d)));
        c.reset();
        c.out.doors(['statusDoorSwitchDRD'],true,false);await c.wait();
        c.out.doors([],true,false);await c.wait();
        assertEqual(c.live,colours(1,level+10));
        assert(c.writes.every(d=>d[2]));
        c.out.stop();
    }
    // Initial permission is not enough if the gateway is occupied.
    for (const reason of ['speed','door']) {
        const c=bench({proof:{model:Start.PROOF,level:70,levels:Array(19).fill(21)}});
        const busy=c.diag.physical(0x43,0x22,[1,2]);
        c.out.show(G.make(1,80));
        if (reason==='speed') c.denied='Нет свежих данных о скорости.';
        else c.out.doors(['statusDoorSwitchDRD'],true,false);
        await busy;await c.wait();
        assert(c.writes.length && c.writes.every(d=>d[2]&&!ff(d)));
        if (reason==='door') {
            // Paget96 sends one warning for the door per frame.
            assertEqual(c.writes.filter(d=>d[2]===9),[lin.writeFrame(0,9,[255,0,0],100,5)]);
            assertEqual(c.live[8],[100,254,0,0]);
            c.out.doors([],true,false);await c.wait();
        }
        assertEqual(c.live,colours(1,80));
        c.out.stop();
    }
    console.log('Lights RU G30: '+count+' driver runs, capture timing, '+G.pairs.length+' palettes, fresh inventory, retries and cancellation OK');
}
// Optional exhaustive combinations. Leave the regular offline Store check
// fast on both runtimes, including the Node 8 build used by the head unit.
async function stress() {
    const n = G.pairs.length;
    for (let level=10;level<=100;level++) for (let pair=0;pair<n;pair++) {
        const expected = colours(pair,level);
        for (const mode of ['unscaled','scaled','stale','auto','autoScaled','autoSaved']) {
            const autoStart = mode.startsWith('auto');
            const proof = autoStart && mode!=='autoSaved' ? null : mode==='unscaled' ? Start.PROOF :
                {model:Start.PROOF,level:70,levels:Array(19).fill(21)};
            const c=bench({autoStart,proof,denied:mode==='stale'?'Нет свежих данных.':null});
            const measured = Math.round(level*0.3);
            if (mode==='scaled' || mode==='autoScaled' || mode==='autoSaved') c.read=(_,m)=>{
                for (let j=7;j<193;j+=10) if (m[j]) m[j]=autoStart ? measured : 21;
                return m;
            };
            c.out.show(G.make(pair,level));await c.wait();
            assertEqual(c.live,expected);
            if (mode==='stale') assert(c.writes.every(d=>d[2]&&!dark(d)&&!ff(d)));
            else if (autoStart) {
                assertEqual(c.writes.length,9);
                assert(c.writes.slice(0,8).every(dark) && reveal(c.writes[8]));
                assertEqual(c.proof,mode==='auto' ? Start.PROOF : {model:Start.PROOF,level,levels:Array(19).fill(measured)});
            }
            else if (mode==='unscaled' || level===70) assertEqual(c.writes.filter(reveal).length,1);
            else {
                assertEqual(c.writes.length,13);
                assertEqual(c.writes[0],lin.writeFrame(0,0,G.pairs[pair][1],level,60));
                assert(c.writes.slice(1).every(d=>d[2]&&!G.accents.includes(d[2])));
            }
            c.reset();
            c.out.show(G.make(pair,level));await c.wait();
            assertEqual(c.writes,[]);
            if (!autoStart) assertEqual(c.proof,proof);
            c.out.stop();
        }
    }
    // Inject each interruption at every write, including the reveal itself.
    const failures=['lost','refused','exception','late','door','replace'];
    for(let pair=0;pair<n;pair++) for(let index=1;index<=9;index++) for(const mode of failures) {
        const c=bench({autoStart:true});
        const latest=mode==='replace'?(pair+1)%n:pair;
        c.refuse=(_,i)=>{
            if (i!==index) return;
            if (mode==='lost') return null;
            if (mode==='refused') return [0x7f,0x2e,0x22];
            if (mode==='exception') throw new Error('test session ended');
        };
        c.after=(_,i)=>{
            if (i!==index) return;
            if (mode==='late') c.t+=11000;
            if (mode==='door') {
                c.denied='Дверь открыта.';
                c.out.doors(['statusDoorSwitchDRD'],true,false);
            }
            if (mode==='replace') c.out.show(G.make(latest,80));
        };
        await c.show(pair);
        if (mode==='door') {
            c.denied=null;
            c.out.doors([],true,false);await c.wait();
            assert(c.writes.every(d=>dark(d)||reveal(d)||!d[3]||(d[2]===9 && !d[6] && !d[7])),JSON.stringify(c.writes));
        } else if (mode!=='replace') await failedStart(c);
        if (mode!=='replace') {
            c.reset(); c.after=null; c.refuse=null;
            await c.show(pair);
        }
        noSweep(c);
        assertEqual(c.live,colours(latest,80),[pair,index,mode].join('/'));
        c.out.stop();
    }
    console.log('Lights RU G30 stress: '+(n*91*6)+' starts with repeat, '+(9*n*failures.length)+' interruptions OK');
}
// Insert a single bad status in either inventory at entry, while dark,
// or after the group command. Never renew a rejected frame. Loss of
// the very first reply is recoverable before any output was changed.
async function statusFaults() {
    const ids=known.map(l=>l.nad);
    const lower=ids.filter(n=>!G.accents.includes(n));
    const faults=['thermal','internal','short','missing','length','lost','reserved','white'];
    let passed=0;
    for (const n of ids) for (let position=1;position<=6;position++) for (const type of faults) {
        const c=bench({autoStart:true,memory:()=>[89,2,255],live:colours(0,80)});
        c.read=(k,m)=>{
            c.t+=604;
            for (const x of lower) m[9+(x-1)*10]=m[11+(x-1)*10]=7;
            if (k!==position) return m;
            const from=3+(n-1)*10;
            switch (type) {
            case 'thermal': m[from+7]=1; break;
            case 'internal': m[from+9]=1; break;
            case 'short': m[from+6]=1; break;
            case 'missing': m[from]=255; break;
            case 'length': return m.slice(0,192);
            case 'lost': return null;
            case 'reserved': m[from+4]=101; break;
            case 'white': m[from+5]=50; break;
            }
            return m;
        };
        const i=(n+position)%G.pairs.length;
        await c.show(i);
        const msg=[n,position,type,c.reads,c.out.startNote].join(' ');
        if (type==='lost' && position===1) {
            assert(c.reads===7 && c.memoryCalls===2,msg);
            oneStart(c,i);
        } else {
            assert(!c.proof,msg);
            assertEqual(c.writes.filter(reveal).length,position>=5?1:0,msg);
            await failedStart(c);
        }
        c.out.stop();
        passed++;
    }
    assert.strictEqual(passed,912);
    console.log('Lights RU G30: '+passed+' injected status errors OK');
}

// Optional exhaustive check of every 12-of-19 status layout. The photo
// only gives a count and the first address. Rotate schemes, use 1104 ms
// per DA5F and 500 ms per memory reply, and keep the original deadline.
async function pairedMaps() {
    const byScheme = G.pairs.map(()=>0);
    const expected = [0,...G.accents,0];
    let matched=0, worst=0;
    for (let bits=(1<<12)-1;bits<(1<<19);bits++) {
        let n=0;
        for (let mask=bits;mask;mask&=mask-1) n++;
        if (n!==12) continue;
        const i=matched%byScheme.length;
        const c=bench({autoStart:true});
        let start=0, end=0;
        c.memory = () => { c.t+=350; return [89,2,255]; };
        c.read = (_,m) => {
            c.t+=604;
            for (let j=0;j<19;j++) if (bits & (1<<j)) m[9+j*10]=m[11+j*10]=7;
            return m;
        };
        c.before = (_,sid) => { if (!start && sid===0x2e) start=c.t; };
        c.after = (d,k) => {
            if (k===1) assert.strictEqual(c.reads,2);
            if (reveal(d)) { assert.strictEqual(c.reads,4); end=c.t; }
        };
        try {
            await c.show(i);
            oneStart(c,i);
            assertEqual(c.writes.map(d=>d[2]),expected);
            assert.strictEqual(c.reads,6);
            assert.strictEqual(c.memoryCalls,2);
            assert(end>start && end-start<=9500);
        } catch (e) {
            console.error('G30 status mask',bits.toString(16),'scheme',i,c.out.startNote);
            throw e;
        } finally { c.out.stop(); }
        worst=Math.max(worst,end-start);
        matched++;
        byScheme[i]++;
    }
    assert.strictEqual(matched,50388);
    assert(byScheme.length===14 && byScheme.every(n=>n>=3599));
    console.log('Lights RU G30: '+matched+' paired status layouts OK, longest simulated dark interval '+worst+' ms');
}
const suite = process.argv[3]==='--maps' ? pairedMaps :
    process.argv[3]==='--faults' ? statusFaults : process.argv[3]==='--stress' ? stress : run;
suite().catch(e=>{console.error(e);process.exit(1);});
