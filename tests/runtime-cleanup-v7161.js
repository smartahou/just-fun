#!/usr/bin/env node
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const read=p=>fs.readFileSync(path.join(__dirname,'..',p),'utf8');
const router=read('src/server/60-http-router.js');
const start=router.indexOf('function jfCatalogFindBatch('),end=router.indexOf('function startServer()',start);
assert(start>=0&&end>start);
const rows=[{key:'a',state:'pending'},{key:'a',state:'ready',kind:'image'},{key:'a',state:'ready',kind:'video'},{key:'b',state:'ready',kind:'video'},{key:'c',state:'ready',kind:'image'}];
const catalog={items:rows};
const lookup=vm.runInNewContext(router.slice(start,end)+';jfCatalogFindBatch',{catalog});
for(const keys of [['b','a','b','missing'],['a','c'],[],['missing']]){
  for(const accept of [x=>x.state==='ready',x=>x.state==='ready'&&x.kind==='image']){
    const expected=keys.map(key=>rows.find(x=>x.key===key&&accept(x)));
    assert.deepEqual(Array.from(lookup(keys,accept)),expected);
  }
}
let visits=0;
catalog.items=Array.from({length:10000},(_,i)=>({key:String(i),state:'ready'}));
const keys=Array.from({length:300},(_,i)=>String(9700+i));
const count=lookup(keys,x=>{visits++;return x.state==='ready'});
assert.equal(count.length,300);assert.equal(count[0].key,'9700');assert.equal(count[299].key,'9999');
assert.equal(visits,300);
assert(router.includes('jfCatalogFindBatch(unique,')&&router.includes('jfCatalogFindBatch(keys,'));
const reader=read('src/server/46-reading-and-notes.js');
const p=reader.indexOf('function jfReadingPublic()'),q=reader.indexOf('function jfReadingIntegrity()',p);
const u=reader.indexOf('function jfReadingUpdate('),v=reader.indexOf('function jfReadingTextDecode(',u);
assert(p>=0&&q>p&&u>=0&&v>u);
let reads=0,saves=0,fail=false,stored={version:1,revision:0,progress:{},notes:[{id:'sample',quotes:[]}],marks:[]};
const ctx={jfReadingLoad:()=>{reads++;return JSON.parse(JSON.stringify(stored));},
 jfReadingSave:d=>{saves++;if(fail)throw Error('injected save failure');stored=JSON.parse(JSON.stringify(d));},
 jfReaderError:(status,msg)=>Object.assign(Error(msg),{status})};
const api=vm.runInNewContext(reader.slice(p,q)+'\n'+reader.slice(u,v)+'\n;({update:jfReadingUpdate,read:jfReadingPublic})',ctx);
const body={action:'progress',bookId:'a'.repeat(16),chapter:2,ratio:.5,total:6,revision:0};
const updated=api.update(body);
assert.equal(reads,1);assert.equal(saves,1);
assert.equal(JSON.stringify(updated),JSON.stringify(api.read()));
assert.equal(updated.revision,1);
assert.throws(()=>api.update(body),e=>e.status===409);
fail=true;assert.throws(()=>api.update({...body,revision:1}),/injected save failure/);
assert.equal(stored.revision,1);
console.log('PASS runtime cleanup: ordered first-match batch lookup, current catalog, committed snapshot parity, stale revision and save failure');
