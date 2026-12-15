// SPDX-License-Identifier: GPL-3.0-only
'use strict';
// Run the installed Lights driver with the G30 address map and individual
// request times from a capture. Door events and factory fades are simulated.
const assert = require('assert');
const load = name => require(require('path').resolve(process.argv[2], name));
const { Lights } = load('lights'), lin = load('lin'), G = load('g30'), LK = load('looks');
const trace = require('../../kit/tools/fixtures/ambient_sync_trace_20261208.json').requests;
const known = trace[0][7].map((loc,i) => Object.assign(lin.place(loc), {bus:0,nad:i+1})).reverse();
const front = 'statusDoorSwitchDRD', rear = 'statusDoorSwitchPSDR';
const doors = [[front,9,8,7], ['statusDoorSwitchPSD',3,2,1], ['statusDoorSwitchDRDR',12,11,10], [rear,6,5,4]];
const idle = () => new Promise(resolve => setImmediate(resolve));
const equal = assert.deepStrictEqual;
const colour = (rgb, level=80) => [level].concat(rgb.map(c=>Math.min(254,c)));
const red = d => d[5]===254 && !d[6] && !d[7];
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
        b.now+=t[1]-t[0];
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
        for(let i=0;i<600 && out.writing;i++)await idle();
        clearTimeout(out._timer);
        assert(!out.writing && !b.stuck && !b.invalid && !b.busy, 'overlap or stuck writer');
    };
    b.tick = async ms => { b.now+=ms; out.redraw(); await b.wait(); };
    b.reset = () => { b.writes=[]; };
    b.start = async scene => { out.show(scene); await b.wait(); await b.tick(850); b.reset(); };
    b.displace = ids => ids.forEach(n=>{b.live[n]='BMW';});
    b.order = () => b.writes.map(w => w.d[2]);
    return b;
}

async function run() {
    let checked=0;
    for (let i=0;i<7;i++) for (const [door,...ids] of doors) for (const signal of [false,true]) {
        const b=bench(), out=b.out;
        await b.start(saved(i));
        const before = Object.assign({},b.live), start = b.now;
        let close;
        const shut = () => {
            close=b.now;
            b.displace(ids);
            out.doors([],signal,false);
        };
        b.after=()=>{ if (!close && b.now-start>=12000) shut(); };
        out.doors([door],signal,false);
        if(!signal) { await b.tick(12000); shut(); }
        await b.wait();
        const open = b.writes.filter(w=>w.at<close), returned=b.writes.filter(w=>w.at>=close);
        assert(signal ? open.length>1 : open.length===0);
        assert(open.every(w=>w.d[2]===ids[0] && red(w.d) && w.d[8]===5), 'unrelated short refresh');
        assert.strictEqual(returned[0].at,close);
        equal(returned.map(w=>w.d[2]),ids,'strip first, before trim');
        assert(returned.every(w=>w.d[3]===1 && w.d[8]===60));
        equal(b.live,before);
        b.displace(ids); // the BDC's fade ends after a successful response
        b.reset();
        await b.tick(750);
        equal(b.order(),ids);
        equal(b.live,before);
        b.reset();
        await b.tick(4000);
        equal(b.writes,[]);
        assert(!out.doorBusy);
        out.stop();
        checked++;
    }
    // A long open door overlaps the ordinary forty-second refresh. It
    // must not put any of the other 18 lights on a five-second timeout.
    {
        const b=bench(), out=b.out;
        await b.start(saved(1));
        const start=b.now;
        let close;
        b.after=()=>{ if(!close && b.now-start>49000) { close=b.now; out.doors([],true,false); } };
        out.doors([front],true,false);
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
        await b.wait();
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
        await other; await b.wait();await b.tick(2200);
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
        b.displace([9]);
        b.reject=()=>b.writes.length===1 ? failure : null;
        out.doors([],false,false);
        await b.wait();
        equal(b.order().slice(0,2),[9,9]);
        equal(b.live[9],colour(G.pairs[6][1]));
        out.stop();
    }
    console.log('Lights RU: '+checked+' G30 door/scene/signal combinations, late fades, long hold, regions, two doors, queued writes and failures OK');
}
run().catch(e=>{console.error(e);process.exit(1);});
