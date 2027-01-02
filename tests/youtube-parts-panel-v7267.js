'use strict';
// Exercise the MV3 action message handlers across navigation and worker restarts.
const assert=require('node:assert/strict');
const {test}=require('node:test');
const vm=require('node:vm');
const {readFileSync}=require('node:fs');
const {webcrypto}=require('node:crypto');
const source=['youtube.js','youtube-parts.js','clipper.js'].map(name=>
  readFileSync(require.resolve('../extensions/web-clipper/'+name),'utf8')).join('\n');
const watch='https://www.youtube.com/watch?v=localTEST01&token=PRIVATE',id='yt-localTEST01';
function setup(store={}){
  const events={},out=[],tab={id:22,active:true,url:watch},state={now:1000};
  const on=k=>({addListener:f=>events[k]=f}),noop=async()=>{};
  const session={
    async get(key){return {[key]:structuredClone(store[key])};},
    async set(items){Object.assign(store,structuredClone(items));},
    async remove(key){delete store[key];}
  };
  const chrome={
    runtime:{onInstalled:on('install'),onMessage:on('message'),getURL:name=>name,
      getManifest:()=>({action:{default_title:'default'}}),sendMessage:async m=>out.push(m)},
    contextMenus:{onClicked:on('click')},alarms:{onAlarm:on('alarm')},storage:{session},
    tabs:{onRemoved:on('close'),onUpdated:on('update'),get:async()=>({...tab}),
      query:async()=>[{id:100,url:'http://localhost:3866/',status:'complete'}]},
    action:{setBadgeText:noop,setTitle:noop,setBadgeBackgroundColor:noop},
    scripting:{executeScript:async({func,args})=>{
      if(func.name==='jfReadYouTubePlayer')return [{result:args[2]===true?{ad:true}:null}];
      return [{documentId:'library',result:args[1]==='probe'?{quick:true}:
        {library:'0'.repeat(24),youtubeFragments:true,youtubeFragmentHold:true}}];
    }}
  };
  const worker=vm.createContext({chrome,crypto:webcrypto,TextEncoder,URL,importScripts(){},Date:{now:()=>state.now}});
  vm.runInContext(source+'\nObject.assign(this,{segmentRuns,latest})',worker);
  worker.sendArticle=async()=>out.push({state:'new'});
  const run={tabId:tab.id,id,request:'first',text:'55%',title:'分段保存'};
  function start(){
    worker.segmentRuns.set(tab.id,run);
    worker.latest.set(tab.id,run.request);
  }
  async function finish(text,title){
    start();
    await worker.rememberPartsResult(run,text,title);
    worker.segmentRuns.delete(tab.id);
  }
  async function send(request,more){
    const count=out.length;
    const accepted=await new Promise(resolve=>events.message({capture:true,tabId:tab.id,request,...more},
      {url:'popup.html'},resolve));
    if(accepted){
      for(let i=0;out.length===count&&i<250;i++)await new Promise(resolve=>setTimeout(resolve,2));
      assert(out.length>count,'no action response');
    }
    return accepted;
  }
  function navigate(url){
    tab.url=url;
    events.update(tab.id,{url,status:'loading'},tab);
  }
  return {run,start,finish,tab,out,store,session,worker,events,send,navigate,state};
}
test('same work reload keeps Stop bound only to the current subscriber',async()=>{
  const {run,start,send,navigate}=setup();
  start();
  await send('panel');
  navigate(watch+'&t=0s');
  assert.equal(await send('first',{parts:'stop',id}),false);
  assert.equal(await send('panel',{parts:'stop',id}),true);
  assert(run.cancelled);
});
test('new video cannot subscribe to or stop a previous transfer',async()=>{
  const {run,start,send,navigate,out}=setup();
  start();
  navigate(watch.replace('TEST01','TEST02'));
  await send('newPanel');
  assert.notEqual(run.request,'newPanel');
  assert(!out.some(m=>m.text==='55%'));
  assert.equal(await send('newPanel',{parts:'stop',id:'yt-localTEST02'}),false);
});
test('live error can retry segmented delivery, but cancellation is final',async()=>{
  const {worker,run,tab,out,start}=setup();
  start();
  run.text='!';
  run.fingerprint=await worker.digest(tab.url);
  await worker.badge(run,'!','播放源已变化');
  assert.equal(out[0].work.parts,'offer');
  assert.equal(out[0].work.id,id);
  run.cancelled=true;
  await worker.badge(run,'!','分段保存已取消');
  assert(!out[1].work?.parts);
});
test('a delayed previous result cannot replace the latest action',async()=>{
  const {session,send,out,finish}=setup();
  await finish('✓','视频已存入媒体库');
  let release,entered;
  const gate=new Promise(resolve=>release=resolve),started=new Promise(resolve=>entered=resolve);
  const read=session.get;
  session.get=async key=>{
    const value=await read(key);
    entered();
    await gate;
    return value;
  };
  const stale=send('oldPanel');
  await started;
  await send('freshPanel',{fresh:true});
  release();
  await stale;
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(out,[{state:'new'}]);
});
test('error survives worker restart without replaying a download or storing page text',async()=>{
  const previous=setup();
  await previous.finish('!','播放源已变化 · PRIVATE');
  assert.doesNotMatch(JSON.stringify(previous.store),/PRIVATE|localTEST01|youtube\.com/);
  const {send,out,store}=setup(previous.store);
  await send('panel');
  assert.equal(out.length,1);
  assert.equal(out[0].state,'error');
  assert.match(out[0].title,/播放源/);
  assert.equal(out[0].work.parts,'offer');
  assert.equal(out[0].work.id,id);
  await send('again',{fresh:true});
  assert.equal(out.at(-1).state,'new');
  assert.deepEqual(store,{});
});
test('success is scoped to tab and video and expires after ten minutes',async()=>{
  const {finish,store}=setup();
  await finish('✓','视频已存入媒体库 · 1920×1080');
  for(const key of ['same','otherTab','otherVideo','expired']){
    const next=setup(structuredClone(store));
    if(key==='otherTab')next.tab.id++;
    if(key==='otherVideo')next.tab.url=watch.replace('TEST01','TEST02');
    if(key==='expired')next.state.now+=600001;
    await next.send('panel');
    assert.equal(next.out[0].state,key==='same'?'saved':'new',key);
  }
});
test('private and cancelled actions leave no result, closed or navigated tabs forget it',async()=>{
  for(const which of ['private','cancel','navigate','close']){
    const {run,finish,store,events,tab,navigate}=setup();
    run.incognito=which==='private';
    run.cancelled=which==='cancel';
    await finish('!',run.cancelled?'分段保存已取消':'媒体库响应超时');
    if(which==='navigate')navigate('https://example.org/');
    if(which==='close')events.close(tab.id);
    assert.deepEqual(store,{});
  }
});
test('ad before the video offers segments only for a compatible receiver',async()=>{
  const {worker,tab}=setup();
  const [target]=await worker.receivers();
  assert.equal(target.youtubeFragmentHold,true);
  worker.latest.set(tab.id,'panel');
  const item={tabId:tab.id,request:'panel',clip:{id},fingerprint:await worker.digest(tab.url)};
  for(const allowed of [true,false]){
    const info=await worker.youtubePlayerJob({...target,youtubeFragments:allowed},item);
    assert.equal(info.parts,allowed);
    assert.match(info.quality,/广告/);
  }
});

test('reopened timeout explains what stalled without storing the page message',async()=>{
  const {finish,store}=setup();
  await finish('!','等待画面分片超时 · PRIVATE');
  const {send,out}=setup(store);
  await send('panel');
  assert.match(out[0].title,/等待画面分片超时/);
  assert.doesNotMatch(out[0].title,/PRIVATE/);
});

test('pause is unavailable until an acknowledged checkpoint and a paused receipt offers resume',async()=>{
  const {run,start,send,out,finish,store}=setup();
  start();
  assert.equal(await send('first',{parts:'pause',id}),false);
  run.pausable=true;
  await send('panel');
  assert.equal(out.at(-1).work.pausable,true);
  assert.equal(await send('first',{parts:'pause',id}),false);
  assert.equal(await send('panel',{parts:'pause',id}),true);
  assert(run.paused&&run.cancelled);
  run.kept=true;
  await finish('!','分段保存已暂停 · PRIVATE');
  const again=setup(store);
  await again.send('new');
  assert.equal(again.out.at(-1).work.resume,true);
  assert.match(again.out.at(-1).title,/暂停/);
  assert.doesNotMatch(JSON.stringify(store),/PRIVATE|localTEST01|youtube\.com/);
});
test('only the current panel can initiate a separate viewing tab',async()=>{
  const {worker,out,send,tab}=setup();
  worker.latest.set(tab.id,'now');
  worker.saveYouTubeParts=async(tab,req,background)=>out.push({background});
  assert.equal(await send('old',{parts:'background',id}),false);
  assert.equal(await send('now',{parts:'background',id}),true);
  assert.equal(out.at(-1).background,true);
});
