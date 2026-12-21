// SPDX-License-Identifier: GPL-3.0-only
// Test the files inside the archive, with the HMI and MediaPlayer clocks separated.
'use strict';
const fs=require('fs'), path=require('path'), assert=require('assert');
const root=path.resolve(process.argv[2]);
const MediaTracker=require(path.join(root,'javascript/media_tracker')).MediaTracker;
const icon=fs.readFileSync(path.join(root,'rhmiData/variantGroups/Common/images/id7_cockpit_plus_icon.png'));
const realNow=Date.now;
let t=1700000000000, count=0;
function push(mt,source,id){
 const title='Song '+id,artist='Artist '+id;
 if(source==='hmi')mt.feedHmiMetadata({firstLineText:title,firstLineType:3,secondLineText:artist,secondLineType:1,trackId:id},t);
 else mt.feedMediaPlayerMetadata([{key:'TITLE',value:title},{key:'ARTIST',value:artist}],t);
}
try {
 Date.now=()=>t;
 for(const first of ['hmi','player'])for(const gap of [0,1,7,500,1100,1200])for(const changed of [false,true]){
  const mt=new MediaTracker();
  try{
   assert.strictEqual(mt.feedHmiCoverArt({coverArtId:2,totalSize:icon.length,offset:0,coverArt:icon},true,false),true);
   t+=1;
   push(mt,first,1);
   assert.strictEqual(mt._coverPending,false);
   t+=gap;
   push(mt,first==='hmi'?'player':'hmi',changed?2:1);
   const detail=[first,gap,changed].join(' ');
   assert.strictEqual(mt._coverPending,changed,detail);
   assert(mt.cover);
   if(!changed){
    mt.feedHmiCoverArt({totalSize:0,coverArt:[]},false,true);
    assert(mt.snapshot(t+6000,false).cover,detail);
   }
   count++;
  } finally {mt.stop();t+=8000;}
 }
} finally { Date.now=realNow; }
console.log('PASS cover before metadata, two orders, same and changed tracks:',count);
