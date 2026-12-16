// SPDX-License-Identifier: GPL-3.0-only
'use strict';
// Run the installed Lights driver with the G30 address map and individual
// request times from a capture. Door events and factory fades are simulated.
const assert = require('assert');
const load = name => require(require('path').resolve(process.argv[2], name));
const { Lights } = load('lights'), lin = load('lin'), G = load('g30'), LK = load('looks');
const trace = require('../../kit/tools/fixtures/ambient_sync_trace_20261208.json').requests;
const known = trace[0][7].map((loc,i) => Object.assign(lin.place(loc), {bus:0,nad:i+1})).reverse();
const addresses = known.map(l=>l.nad).sort((a,b)=>a-b);
const front = 'statusDoorSwitchDRD', rear = 'statusDoorSwitchPSDR';
const doors = [[front,9,8,7], ['statusDoorSwitchPSD',3,2,1], ['statusDoorSwitchDRDR',12,11,10], [rear,6,5,4]];
const ordered = xs => xs.slice().sort((a,b)=>a-b);
const idle = () => new Promise(resolve => setImmediate(resolve));
const equal = assert.deepStrictEqual;
const colour = (rgb, level=80) => [level].concat(rgb.map(c=>Math.min(254,c)));
const red = d => d[5]===254 && !d[6] && !d[7] && (d[4]===0 || d[4]===100);
const STEP = 450;
function stock(sent,nad) {
    assert(sent.length);
    for(let i=1;i<sent.length;i++) assert(sent[i].at-sent[i-1].at>=STEP, 'accelerated pulse on '+nad);
    sent.forEach(({d},i) => equal(d,lin.writeFrame(0,nad,[255,0,0],i%2 ? 0 : 100,5)));
}
const saved = i => LK.clean(JSON.parse(JSON.stringify([LK.of('Test', G.make(i,80), {}, {})])))[0].scene;
const log = { info(){}, warn(){} };
const { turns } = load('turns');

function bench() {
    const b = { now:1000, writes:[], busy:false, live:{}, count:0 };
    const diag = turns({async physical(address,sid,d,timeout,accept) {
        assert(!b.busy);
        b.busy = true;
        await idle();
        if (address===0x43) { b.busy=false; return null; } // another client
        if (++b.count>450) { b.out.stop(); b.stuck=true; return null; }
        const t = trace[1 + (b.count-1)%19];
        const at = b.now;
        b.now+= b.latency ? b.latency(b.count) : t[1]-t[0];
        b.writes.push({at,d});
        if(address!==64 || sid!==46 || d[0]!==218 || d[1]!==94 || !accept([110,218,94])) b.invalid=true;
        const fail = b.reject && b.reject(d);
        if (!fail) {
            for (const l of known) if (!d[2] || d[2]===l.nad) b.live[l.nad]=d[3]?d.slice(4,8):null;
        }
        // Keep the link occupied until the end of the call. A close here
        // races the acknowledgment of the last red flash.
        if (b.after) b.after(d);
        b.busy=false;
        return fail || [110,218,94];
    }});
    const out = b.out = new Lights({known,diag,now:()=>b.now,log});
    b.wait = async () => {
        // Freeze the simulated clock at frame completion, before a
        // real timer can start the next blink on a loaded test host.
        if (out.writing) await new Promise(resolve=>out._idle.push(resolve));
        clearTimeout(out._timer);
        assert(!out.writing && !b.stuck && !b.invalid && !b.busy, 'overlap or stuck writer');
    };
    b.tick = async ms => { b.now+=ms; out.redraw(); await b.wait(); };
    b.advance = async ms => {
        const end = b.now + ms;
        await b.wait();
        while (b.now < end) await b.tick(Math.min(100, Math.max(1,out._doorWait()), end-b.now));
    };
    b.untilWrite = async n => {
        for(let i=0; b.writes.length<n && i<n+5; i++) {
            const wait=out._doorWait();
            assert(isFinite(wait), 'lost the timer');
            await b.tick(Math.max(1,wait));
        }
        assert(b.writes.length>=n, 'stalled door warning');
    };
    b.reset = () => { b.writes=[]; };
    b.start = async scene => { out.show(scene); await b.wait(); await b.tick(850); b.reset(); };
    b.displace = (ids=addresses) => ids.forEach(n=>{b.live[n]='BMW';});
    b.order = () => b.writes.map(w => w.d[2]);
    return b;
}

async function run() {
    let checked=0;
    for (let i=0;i<G.pairs.length;i++) for (const [door,...ids] of doors) for (const signal of [false,true]) {
        const b=bench(), out=b.out;
        await b.start(saved(i));
        const before = Object.assign({},b.live);
        let close;
        const shut = () => {
            close=b.now;
            b.displace();
            out.doors([],signal,false);
        };
        out.doors([door],signal,false);
        await b.advance(12000);
        shut();
        await b.wait();
        const open = b.writes.filter(w=>w.at<close), returned=b.writes.filter(w=>w.at>=close);
        if (signal) {
            assert(open.length>=25);
            stock(open,ids[0]);
            open.forEach((w,i)=>equal(w.at-open[0].at,i*STEP,'uneven warning on '+ids[0]));
        } else {
            equal(open, [], 'disabled signal must keep the active colour without a release');
        }
        assert.strictEqual(returned[0].at,close);
        equal(returned.slice(0,3).map(w=>w.d[2]),ids,'closed strip and trim first');
        equal(ordered(returned.map(w=>w.d[2])),addresses);
        // Assert every transmission rather than just the final picture.
        returned.forEach(w=>equal(w.d.slice(4,8),before[w.d[2]],'wrong intermediate RGB on '+w.d[2]));
        assert(returned.every(w=>w.d[3]===1 && w.d[8]===60));
        equal(b.live,before);
        b.displace(); // the BDC's fade ends after a successful response
        b.reset();
        await b.tick(750);
        equal(ordered(b.order()),addresses,'one addressed refresh of every zone, no second colour sweep');
        equal(b.order()[0],ids[0]);
        assert(b.writes.every(w=>w.d[3] && w.d.slice(4,8).join()===before[w.d[2]].join()));
        equal(b.live,before);
        b.reset();
        await b.tick(4000);
        equal(b.writes,[]);
        assert(!out.doorBusy);
        out.stop();
        checked++;
    }
    // Keep the original warning, but schedule from dispatch. Neither redraw
    // nor repeated door reports may accelerate it. A long stall has no catch-up.
    {
        const b=bench(), out=b.out;
        await b.start(saved(1));
        const first=b.count+1;
        b.latency = i => [12,47,190,20,1150,80,40][i%7];
        out.doors([front],true,false);
        await b.wait();
        for(let i=0;i<30;i++) {
            out.doors([front],true,false);
            await b.tick(0);
        }
        equal(b.writes.length,1);
        await b.untilWrite(30);
        equal(b.writes.length,30);
        stock(b.writes,9);
        b.writes.forEach(({at},i)=>{
            if (i) equal(at-b.writes[i-1].at,Math.max(STEP,b.latency(first+i-1)+1));
        });
        b.reset();
        out.doors([front],false,false);
        await b.advance(2200);
        equal(b.order(), [9]);
        equal(b.writes[0].d.slice(4,8),colour(G.pairs[1][1]), 'turning off restores the current colour');
        assert(b.writes[0].d[3] && b.writes[0].d[8]===60);
        await b.advance(3000);
        equal(b.order(),[9]);
        b.reset(); out.doors([front],true,false); await b.wait();
        equal(b.order(),[9]); equal(b.writes[0].d[4],100);
        out.doors([],true,false); await b.wait();
        assert(b.writes.slice(1).every(w=>w.d[2] && w.d[3] && !red(w.d)));
        out.stop();
    }
    // Open during the grace period before the optional second pass.
    // A repeat of the already acknowledged cabin must not interrupt the blink.
    for (let i=0;i<G.pairs.length;i++) for(const [key,nad] of doors){
        const b=bench(), out=b.out;
        out.show(saved(i)); await b.wait();
        const before=Object.assign({},b.live);
        assert(out._checkAt>b.now);
        b.reset(); out.doors([key],true,false); await b.wait();
        await b.untilWrite(29);
        stock(b.writes,nad);
        assert(!out._checkAt && b.writes.length>=28);
        b.reset(); b.displace(); out.doors([],true,false); await b.wait();
        equal(ordered(b.order()),addresses);
        equal(b.live,before);
        out.stop();
    }
    // Reject a red or dark frame. A wrong echo must not be cached as
    // a success. Check both recovery and the entire subsequent cycle.
    for(const [key,nad] of doors) for(const failure of [[110,218,95],[127,46,34]]) {
        for(let edge=1;edge<=12;edge++) {
            const b=bench(), out=b.out;
            await b.start(saved(1));
            const before=Object.assign({},b.live);
            b.reject=()=>b.writes.length===edge ? failure : null;
            out.doors([key],true,false);
            await b.wait();
            await b.untilWrite(19);
            const accepted=b.writes.filter((_,i)=>i!==edge-1);
            assert(accepted.length>=17);
            // The first refusal leaves the cabin colour in the cache.
            // Thereafter a refused phase is retried when it next comes due.
            stock(b.writes.slice(0,edge),nad);
            stock(accepted,nad);
            equal(b.writes[edge].d,b.writes[edge-1].d);
            equal(b.writes[edge].at-b.writes[edge-1].at,STEP);
            out.doors([],true,false); await b.wait();
            equal(b.live,before);
            out.stop();
        }
    }
    // Each strip has its own deadline. A busy link may delay an edge,
    // but no door may speed up or lose a phase when another one opens.
    for (const latency of [null, 22, 100, 340]) for(let n=1;n<=4;n++) {
        const b=bench(), out=b.out;
        await b.start(saved(1));
        const before=Object.assign({},b.live);
        if (latency) b.latency=()=>latency;
        const active=doors.slice(0,n);
        out.doors(active.map(d=>d[0]),true,false);
        await b.wait();
        await b.untilWrite(21*n);
        equal(b.writes.length,21*n);
        for (const [,id] of active) {
            const sent=b.writes.filter(w=>w.d[2]===id);
            equal(sent.length,21);
            stock(sent,id);
        }
        for(let j=0;j<=20;j++) equal(ordered(b.order().slice(j*n,(j+1)*n)),ordered(active.map(d=>d[1])));
        b.reset();
        out.doors([],true,false); await b.wait();
        equal(ordered(b.order()),addresses);
        equal(b.live,before);
        out.stop();
    }
    // With no scene a warning is still local, even on a closing edge
    // that races the very first acknowledgment.
    for(const early of [false,true]) {
        const b=bench(), out=b.out;
        b.after=()=>{ if (early && b.writes.length===1) out.doors([],true,false,false); };
        out.doors([front],true,false,false);
        await b.wait();
        if(!early) { out.doors([],true,false,false); await b.wait(); }
        equal(b.order(),[9,9]);
        equal(b.writes[1].d,lin.releaseFrame(0,9));
        out.stop();
    }
    // A long open door overlaps the ordinary forty-second refresh. It
    // must not put any of the other 18 lights on a five-second timeout.
    {
        const b=bench(), out=b.out;
        await b.start(saved(1));
        let close;
        out.doors([front],true,false);
        await b.advance(49000);
        close=b.now; out.doors([],true,false);
        await b.wait();
        const renew=b.writes.filter(w=>w.at<close&&w.d[2]!==9);
        equal(renew.length,18);
        assert(renew.every(w=>w.d[8]===60&&w.d[2]));
        equal(b.writes.find(w=>w.at>=close).d[2],9);
        out.stop();
    }
    // A saved region takes precedence once the door is shut, never while
    // the warning is active. The second door must remain red.
    {
        const b=bench(), out=b.out;
        await b.start(saved(1));
        const custom = [27,130,244], accent = colour(custom,62);
        let first=false,second=false;
        b.after=d=>{
            if(b.writes.length===4) out.overlay('reg|frontDoors',l=>l.name.startsWith('Driver front door '),()=>({rgb:custom,bright:62}),true);
            if(!first && b.writes.length>=9 && d[2]===9) { first=b.now; out.doors([rear],true,false); }
            if(first && b.now-first>2300 && !second) { second=b.now; out.doors([],true,false); }
        };
        out.doors([front,rear],true,false);
        await b.advance(7000);
        assert(first && second);
        assert(b.writes.filter(w=>w.at<first&&w.d[2]===9).every(w=>red(w.d)));
        const after=b.writes.filter(w=>w.at>=first && w.at<second);
        equal(after[0].d.slice(2,9),[9,1].concat(accent,[60]));
        assert(after.some(w=>w.d[2]===6) && after.filter(w=>w.d[2]===6).every(w=>red(w.d)));
        for(const n of [7,8,9]) equal(b.live[n],accent);
        equal(b.live[6],colour(G.pairs[1][1]));
        out.stop();
    }
    // Give the link to another client before the transition. A queued
    // red pulse or old colour must be discarded when its door changes.
    for(const mode of ['blink','reopen','new','bmw','hold','stop']) {
        const b=bench(), out=b.out;
        await b.start(saved(0));
        const other = out.diag.physical(0x43,34,[1,2]);
        out.doors([front],mode==='blink',false);
        if(mode==='blink') await idle();
        out.doors([],true,false);
        if(mode==='new') out.show(saved(5));
        if(mode==='bmw') out.carColour();
        if(mode==='hold') out.hold('comfort',true);
        if(mode==='stop') out.stop();
        if(mode==='reopen') {
            b.after=()=>{ if(b.writes.length===3)out.doors([],true,false); };
            out.doors([front],true,false);
        }
        await other; await b.wait();await b.advance(2200);
        if(mode==='stop'||mode==='hold') equal(b.writes,[]);
        if(mode==='blink')assert(b.writes.every(w=>!red(w.d)) && b.order()[0]===9);
        if(mode==='reopen')assert(b.writes.slice(0,3).every(w=>w.d[2]===9&&red(w.d)));
        if(mode==='new') { equal(b.live[9],colour(G.pairs[5][1])); assert(!b.writes.some(w=>w.d[6]===254)); }
        if(mode==='bmw') assert(b.writes.length && b.writes.every(w=>w.d[3]===0));
        out.stop();
    }
    for(const failure of [[127,46,33], [110,218,95]]) {
        const b=bench(), out=b.out;
        await b.start(saved(6));
        out.doors([front],false,false);
        b.displace();
        b.reject=()=>b.writes.length===1 ? failure : null;
        out.doors([],false,false);
        await b.wait();
        equal(b.order().slice(0,2),[9,9]);
        equal(ordered(b.order().slice(1)),addresses, 'unconfirmed address never counts as applied');
        for (const n of addresses) equal(b.live[n],colour(G.pairs[6][G.accents.includes(n)?1:2]));
        out.stop();
    }
    // These are actual favourites (including a manual per-zone override).
    // No blanket colour over a warning, an exclusion or a partial report.
    for (const mode of ['partial','second','region','excluded','unlit','plain','held','disabled']) {
        const b=bench(), out=b.out, scene=saved(1);
        if(mode==='plain') { delete scene.g30; scene.lower=scene.upper; }
        await b.start(scene);
        if(mode==='region') {
            out.overlay('reg|dash', l=>l.nad===18, ()=>({rgb:[64,77,133], bright:42}),true);
            await b.wait(); await b.tick(850);
        }
        if(mode==='excluded') { out.carOwn('foot', l=>l.nad===13); await b.wait(); }
        if(mode==='unlit') { out.dim(0); await b.wait(); }
        if(mode==='held') await out.hold('search',true);
        b.reset();
        const before=Object.assign({},b.live), second=mode==='second';
        out.doors(second?[front,rear]:[front],false,false);
        b.displace();
        out.doors(second?[rear]:[],false,false,mode!=='disabled',mode!=='partial'&&!second);
        await b.wait();
        if(mode==='disabled') { equal(b.writes,[]); out.stop(); continue; }
        if(mode==='held') { equal(b.writes,[]); await out.hold('search',false); await b.wait(); }
        const excluded=second?[4,5,6]:mode==='excluded'?[13]:[];
        if(mode==='plain') equal(b.order(),[0]);
        else if(mode==='held') equal(b.order()[0],9);
        else equal(ordered(b.writes.filter(w=>w.d[3]).map(w=>w.d[2])),addresses.filter(n=>!excluded.includes(n)));
        for(const n of addresses) equal(b.live[n],excluded.includes(n)?'BMW':before[n],mode+' module '+n);
        if(second) {
            b.reset(); b.displace(); out.doors([],false,false); await b.wait();
            equal(b.order()[0],6); equal(b.live,before);
        }
        b.reset(); b.displace(); await b.tick(3000);
        if(mode==='plain') equal(b.order(),[0]);
        for(const n of addresses) equal(b.live[n],!second && excluded.includes(n)?'BMW':before[n]);
        assert(!out.doorBusy);
        out.stop();
    }
    // A second factory reset partway through the first pass overwrites
    // both contours and trim. No confirmation of an old colour is trusted.
    for (const offset of [1,3,7,12]) {
        const b=bench(), out=b.out;
        await b.start(saved(4));
        const before=Object.assign({},b.live);
        out.startVerified=true;
        b.after=()=>{ if(b.writes.length===offset) b.displace(); };
        out.doors([front,rear],false,false);
        b.displace(); out.doors([],false,false); await b.wait();
        equal(b.writes.length,19);
        assert(b.writes.every(w=>w.d[3] && w.d[4]===80));
        await b.tick(800);
        equal(b.live,before);
        equal(b.order().filter(n=>n===0).length,0);
        equal(b.writes.length,38);
        out.stop();
    }
    // If the user changes between two amber schemes during the handover,
    // a correct-looking cache must not lose the shared amber accents.
    for(const mode of ['after-strip','after-first','after-rejection','hand-over','hold']) {
        const b=bench(), out=b.out;
        await b.start(saved(1));
        b.displace();
        out.doors([front],false,false);
        if(mode==='after-rejection') b.reject=()=>b.writes.length===1 ? [127,46,33] : null;
        b.after=()=>{
            if (b.writes.length!==1) return;
            if (mode==='after-strip'||mode==='after-rejection') out.show(saved(3));
            if (mode==='hold') out.hold('comfort',true);
            if (mode==='hand-over') out.carColour();
        };
        out.doors([],false,false);
        await b.wait();
        if(mode==='after-first') { b.displace(); out.show(saved(3)); }
        if(mode==='hold') { equal(b.writes.length,1); await out.hold('comfort',false); }
        await b.wait(); await b.tick(3000);
        for (const n of addresses) equal(b.live[n],mode==='hand-over'?null:
            colour(G.pairs[mode==='hold'?1:3][G.accents.includes(n)?1:2]),mode+' module '+n);
        if(mode==='hand-over') assert(b.writes.slice(1).every(w=>!w.d[3]));
        out.stop();
    }
    let groups=0;
    // With the switch off, no door is handed back to the car. A long
    // opening must still allow normal colour renewals on every strip.
    for (let pair=0;pair<G.pairs.length;pair++) for (let mask=1;mask<16;mask++) {
        const b=bench(), out=b.out;
        await b.start(saved(pair));
        const expected = Object.assign({},b.live);
        const open = doors.filter((d,i)=>mask&(1<<i));
        const report = () => out.doors(open.map(d=>d[0]),false,false,true,false);
        report(); await b.wait();
        report(); await b.advance(5000);
        equal(b.writes,[]);
        await b.tick(41000);
        equal(ordered(b.order()),addresses);
        for (const {d} of b.writes) {
            assert(d[2] && d[3] && d[4]>0);
            equal(d.slice(4,8),expected[d[2]]);
        }
        equal(b.live,expected);
        b.reset();
        out.doors([],false,false,true,true); await b.wait();
        assert(b.writes.every(w=>w.d[2] && w.d[3] && w.d[4]>0));
        equal(b.live,expected);
        out.stop();
        groups++;
    }
    // With the signal enabled, close doors one by one while the gateway
    // takes a different amount of time for each acknowledgment.
    for (let pair=0;pair<G.pairs.length;pair++) for (let mask=1;mask<16;mask++) {
        const b=bench(), out=b.out;
        b.latency=n=>80+((n*113+mask*37+pair*47)%342);
        await b.start(saved(pair));
        const expected = Object.assign({},b.live);
        const open = doors.filter((d,i)=>mask&(1<<i));
        out.doors(open.map(d=>d[0]),true,false);
        await b.advance(3200);
        while(open.length) {
            for(const [,n] of open) assert(red([0,0,n,1].concat(b.live[n])), 'missing warning '+n);
            const closing=(pair+mask)%2 ? open.pop() : open.shift();
            b.reset();
            b.displace(closing.slice(1));
            out.doors(open.map(d=>d[0]),true,false);
            await b.wait();
            const remaining=open.map(d=>d[1]);
            for (const {d} of b.writes) {
                assert(d[2] && d[3], 'broadcast or release during a warning');
                if (remaining.includes(d[2])) assert(red(d));
                else equal(d.slice(4,8),expected[d[2]]);
            }
            for(const n of addresses) if(!remaining.includes(n)) equal(b.live[n],expected[n]);
        }
        equal(b.live,expected);
        groups++;
        out.stop();
    }
    console.log('Lights RU: '+checked+' G30 full cabin resets, '+groups+' door combinations, all 19 zones, late fades, long hold, regions, up to four doors, queued writes and failures OK');
}

// Close each door with a pulse in flight at every possible point. Simulate
// a late factory fade after recovery and a bad echo on the final red write.
async function stress() {
    let count=0;
    for (const [latency,period] of [[null,24],[100,32],[22,48]]) for (const [key,nad] of doors) {
        for (let edge=1;edge<=period;edge++) for (const fail of [false,true]) {
            const b=bench(), out=b.out;
            await b.start(saved(1));
            const original=Object.assign({},b.live);
            if (latency) b.latency=()=>latency;
            b.reject=()=>fail && b.writes.length===edge ? [110,218,95] : null;
            let closed=-1;
            b.after=d=>{
                if (b.writes.length!==edge) return;
                assert(d[2]===nad && red(d));
                closed=b.now;
                b.displace();
                out.doors([],true,false);
            };
            out.doors([key],true,false);
            await b.wait();
            await b.untilWrite(edge);
            assert(closed>=0 && !out._openDoors.length);
            stock(b.writes.slice(0,edge),nad);
            const after=b.writes.slice(edge);
            equal(after.length,19);
            equal(after[0].at,closed);
            equal(after[0].d[2],nad);
            assert(after.every(w=>w.d[2] && !red(w.d) && w.d[4]===80));
            equal(b.live,original);
            b.after=b.reject=null;
            b.reset();
            b.displace();
            const wait=Math.max(700,closed+2200-b.now);
            await b.tick(wait-1);
            equal(b.order(),[]);
            await b.tick(1);
            equal(b.live,original);
            equal(ordered(b.order()),addresses);
            out.stop();
            count++;
        }
    }
    console.log('Lights RU G30: '+count+' door closings with a pulse in flight OK');
}
(process.argv[3]==='--stress' ? stress : run)().catch(e=>{console.error(e);process.exit(1);});
