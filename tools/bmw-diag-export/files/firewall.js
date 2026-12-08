'use strict';
/* SPDX-License-Identifier: GPL-3.0-or-later
 * Fixed, scoped hotspot rule. Based on the reviewed WOC logs firewall
 * lifecycle (Robert Nisipeanu, GPL-3.0-or-later); no input from clients.
 */
const cp=require('child_process');
const TAG='silin-bmw-diag-export';
const run=args=>new Promise((res,rej)=>cp.execFile('nft',args,{timeout:5000,maxBuffer:1024*1024},(e,out)=>e?rej(e):res(out)));
async function close(nft){
    const out=await nft(['-a','list','chain','ip','filter','input']);
    const handles=out.split('\n').filter(l=>l.includes('comment "'+TAG+'"')).map(l=>/# handle (\d+)\s*$/.exec(l)).filter(Boolean);
    for(const h of handles)await nft(['delete','rule','ip','filter','input','handle',h[1]]);
}
async function open(nft){
    await close(nft);
    await nft(['insert','rule','ip','filter','input','iifname','"wlan_bridge"','tcp','dport','8476','accept','comment','"'+TAG+'"']);
}
if(require.main===module){const op=process.argv[2];if(op!=='open'&&op!=='close')process.exit(2);
    (op==='open'?open(run):close(run)).catch(()=>{process.exitCode=1;});}
module.exports={open,close,TAG};
