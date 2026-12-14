#!/usr/bin/env node
'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {EventEmitter}=require('node:events');
const source=fs.readFileSync(path.join(__dirname,'../src/server/40-http-media.js'),'utf8');
const a=source.indexOf('function parseBody(req) {'),b=source.indexOf('// Read audio duration',a);
assert(a>=0&&b>a);
const parse=vm.runInNewContext(source.slice(a,b)+';parseBody',{require,Error});
function submit(chunks){
  const req=new EventEmitter(),result=parse(req);
  for(const chunk of chunks)req.emit('data',chunk);
  req.emit('end');return result;
}
async function main(){
  const data={text:'汉字🙂跨分片',nested:{n:12}};
  const raw=Buffer.from(JSON.stringify(data),'utf8');
  for(let i=0;i<=raw.length;i++){
    assert.equal(JSON.stringify(await submit([raw.subarray(0,i),raw.subarray(i)])),JSON.stringify(data));
  }
  assert.equal(JSON.stringify(await submit([...raw].map(x=>Buffer.from([x])))),JSON.stringify(data));
  assert.equal(JSON.stringify(await submit([])),'{}');
  assert.equal(JSON.stringify(await submit(['{"a":','1}'])),'{"a":1}');
  await assert.rejects(submit([Buffer.from('{')]),/JSON|Unexpected|property/);
  const limit=1024*1024,valid=JSON.stringify('汉'.repeat(limit-2));
  assert.equal(valid.length,limit);
  assert.equal(await submit([Buffer.from(valid)]),'汉'.repeat(limit-2));
  await assert.rejects(submit([Buffer.from(valid+' ')]),/请求过大/);
  const req=new EventEmitter(),rejected=assert.rejects(parse(req),/请求过大/);
  req.emit('data',Buffer.alloc(limit+1,97));
  await rejected;
  // Prove an oversized request stops inspecting/decoding any later chunk.
  const poison=new Proxy({}, {get(){throw Error('read after rejection');}});
  assert.doesNotThrow(()=>req.emit('data',poison));
  req.emit('end');req.emit('error',Error('late transport error'));
  const cut=new EventEmitter(),aborted=assert.rejects(parse(cut),/请求已中断/);
  cut.emit('data',Buffer.from('{"a":'));
  cut.emit('aborted');await aborted;
  const transport=new EventEmitter(),broken=assert.rejects(parse(transport),/network/);
  transport.emit('error',Error('network'));await broken;
  const reader=fs.readFileSync(path.join(__dirname,'../src/client/scripts/99-reading.js'),'utf8');
  const render=reader.slice(reader.indexOf('function jfDeskPagedRender(direction){'),reader.indexOf('let jfDeskTurnTimer=0;'));
  assert.equal((render.match(/window\.JFEpubPaperToc\?\.sync\(\)/g)||[]).length,1);
  assert(render.indexOf('if(first)jfDeskChapter=first.chapter')<render.indexOf('window.JFEpubPaperToc?.sync()'));
  assert(render.includes('const readVisible=progress>0;')&&render.includes('const unreadVisible=progress<1;'));
  console.log('PASS request body: all UTF-8 split points, bytewise chunks, exact character cap, invalid JSON, abort and overflow drain; single TOC sync');
}
main().catch(error=>{console.error(error);process.exitCode=1;});
