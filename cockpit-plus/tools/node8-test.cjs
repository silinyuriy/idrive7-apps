// Test harness only. Node 8 has no matchAll/fromEntries and expects a thunk for rejects.
if (!String.prototype.matchAll) String.prototype.matchAll = function(rx) {
 const arr = []; let m; if(!rx.global) throw Error('global expression expected');
 while ((m=rx.exec(this)) !== null) {arr.push(m);if(!m[0])rx.lastIndex++;}
 return arr;
};
if (!Object.fromEntries) Object.fromEntries = entries=>Array.from(entries).reduce((a,p)=>{a[p[0]]=p[1];return a;},{});
const assert=require('assert'); const rejects=assert.rejects;
assert.rejects=(p,...args)=>rejects(typeof p === 'function' ? p : ()=>p,...args);
