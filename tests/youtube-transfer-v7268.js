'use strict';
// Exercise the real worker. The two document bridges are the only simulated I/O.
const {readFileSync}=require('node:fs');
const {test}=require('node:test');
const vm=require('node:vm');
const assert=require('node:assert/strict');
const code=['youtube.js','youtube-parts.js'].map(name=>
  readFileSync(require.resolve('../extensions/web-clipper/'+name),'utf8')).join('\n');
const url='https://www.youtube.com/watch?v=sampleyt001&feature=PRIVATE';
const block=65536,data=Buffer.alloc(block,11).toString('base64');
function pair(n){
  const row={through:n*30,audioEnd:n*30,videoEnd:n*30,audioBytes:n*block,videoBytes:n*block,tracks:2};
  return [{...row,track:'audio',data},{...row,track:'video',data}];
}
const end={...pair(3)[0],through:90,end:true,data:undefined};
const resumed={from:48,through:60,bytes:4*block};
async function transfer({steps=[[...pair(1),...pair(2),...pair(3),end]],resume,incognito=false,legacy=false,
  background=false,afterWrite,wrongAck=false,unmatched=false,changed=false}={}){
  let now=100000,job=0,reading=0,writing=0,closed=false,peakWrites=0,peakReads=0;
  const events=[],status=[],tabs=[],tickets=[],posts=[];
  const tab={id:4,windowId:10,url,active:true,incognito,mutedInfo:{muted:false}};
  const chrome={runtime:{id:'test'},tabs:{
    get:async()=>tab,
    create:async opts=>{tabs.push(opts);return {id:5};},
    update:async(id,opts)=>{tab.mutedInfo={extensionId:'test',...opts};}
  },scripting:{executeScript:async({func,args,target})=>{
    let result;
    if(func.name==='jfReadYouTubePlayer')result={duration:90,width:changed&&job?320:640,height:360,position:19.7};
    else if(args[0]==='next'){
      events.push('read');peakReads=Math.max(peakReads,++reading);
      await Promise.resolve();
      reading--;now+=1200;
      result=steps[job-1]?.shift()||{error:'不能读取原始音画'};
    }else{
      events.push([args[0],args[4],target.tabId]);
      result={started:true};
    }
    return [{documentId:'pinned',result}];
  }}};
  const call=async(_,name,body)=>{
    if(name==='clip-video'){tickets.push(body.youtubeFragments);return {ok:true,job:String(++job)};}
    if(name.startsWith('clip-video?'))return {ok:true,stage:closed?'done':'downloading',width:640,height:360,
      phase:'fragments',resume:job>1?resumed:resume};
    posts.push(body);
    if(body.abort)return {ok:true,kept:body.keep};
    if(body.end){closed=true;return {ok:true};}
    peakWrites=Math.max(peakWrites,++writing);
    events.push('send');
    await new Promise(resolve=>setImmediate(resolve));
    now+=400;writing--;
    events.push('ack');
    afterWrite?.(vm.runInContext('segmentRuns.get(4)',worker),posts.length);
    return {ok:true,written:body.offset+block+(wrongAck?1:0),
      ...(resume||job>1?{joined:!unmatched,stored:4*block+(unmatched?0:posts.length*block)}:{})};
  };
  const worker=vm.createContext({chrome,URL,call,latest:new Map(),crypto:require('node:crypto').webcrypto,
    receivers:async()=>[{youtubeFragments:true,youtubeFragmentHold:true,youtubeResume:!legacy}],
    digest:async s=>s,rememberPartsResult:async()=>{},badge:async(run,label,title)=>status.push({
      label,title,ack:events.filter(e=>e==='ack').length,pausable:run.pausable}),
    Date:{now:()=>now},wait:async ms=>{now+=ms;},setTimeout,clearTimeout});
  vm.runInContext(code,worker);
  await worker.saveYouTubeParts(tab,'panel',background);
  assert.equal(tab.mutedInfo.muted,false);
  return {events,status,tabs,tickets,posts,peakWrites,peakReads,final:status.at(-1),
    starts:events.filter(e=>e[0]==='start').map(e=>e[1])};
}
test('overlap exactly one read with a pending write; never display queued coverage as saved',async()=>{
  const t=await transfer();
  assert.equal(t.final.label,'✓',t.final.title);
  assert.equal(t.peakWrites,1);assert.equal(t.peakReads,1);
  assert.equal(t.events.slice(0,t.events.indexOf('ack')).filter(e=>e==='read').length,2);
  for(const row of t.status.filter(s=>s.label.endsWith('%'))){
    assert(parseInt(row.label)<=Math.floor(row.ack/2)*100/3,JSON.stringify(row));
  }
  assert(t.status.some(row=>row.label==='66%'&&row.pausable&&/iB\/s/.test(row.title)&&/剩余/.test(row.title)),JSON.stringify(t.status));
  assert.deepEqual(t.posts.filter(p=>p.track).map(p=>p.through),[0,30,30,60,60,90]);
  assert.equal(t.posts.at(-1).video,block*3);
});
test('resume seeks to overlap, resets local offsets and never opens the watch copy twice',async()=>{
  const t=await transfer({resume:resumed,background:true});
  assert.equal(t.tickets[0].resume,true);
  assert.deepEqual(t.starts,[48]);
  assert.equal(t.posts[0].offset,0);
  assert(t.status.some(row=>row.label==='66%'&&/续/.test(row.title)));
  assert.equal(t.tabs.length,1);
  assert.equal(t.tabs[0].url,'https://www.youtube.com/watch?v=sampleyt001&t=19s');
  assert.equal(t.tabs[0].active,true);
});
test('a replaced ad source retries once from a confirmed checkpoint, never loops',async()=>{
  const fail={error:'广告后播放源已变化，无法安全续接'};
  const t=await transfer({steps:[[...pair(1),...pair(2),{ad:true},fail],[...pair(1),...pair(2),fail]]});
  assert.deepEqual(t.starts,[0,48]);
  assert.equal(t.final.label,'!');
  assert.equal(t.posts.filter(p=>p.abort&&p.keep).length,2);
  assert(!t.posts.some(p=>p.end));
});
test('pause retains acknowledged bytes, stop discards, neither flushes prefetched data',async()=>{
  for(const pause of [true,false]){
    const t=await transfer({afterWrite:(run,n)=>{if(n===4){run.cancelled=true;run.paused=pause;}}});
    assert.equal(t.posts.length,5);
    assert(t.posts.at(-1).abort);
    assert.equal(!!t.posts.at(-1).keep,pause);
    assert.match(t.final.title,pause?/暂停/:/取消/);
  }
});
test('private mode and old servers transfer without checkpoints',async()=>{
  for(const options of [{incognito:true},{legacy:true}]){
    const t=await transfer({...options,steps:[[...pair(1),{error:'原视频页已关闭或刷新'}]]});
    assert(!('resume' in t.tickets[0]));
    assert(t.posts.every(p=>!('through' in p)&&!('keep' in p)));
    assert.equal(t.final.label,'!');
  }
});
test('reject a mismatched acknowledgement before writing the prefetched block',async()=>{
  const t=await transfer({wrongAck:true});
  assert.equal(t.final.label,'!');
  assert.equal(t.posts.filter(p=>p.track).length,1);
  assert(!t.posts.some(p=>p.end));
});

test('replayed bytes that do not overlap never advance the saved timestamp or total',async()=>{
  const t=await transfer({resume:resumed,unmatched:true,steps:[[...[...pair(1),...pair(2)].map(row=>
    ({...row,through:90,audioEnd:90,videoEnd:90})),{error:'原视频页已关闭或刷新'}]]});
  const progress=t.status.filter(row=>row.label.endsWith('%'));
  assert(progress.every(row=>row.label==='66%'),JSON.stringify(progress));
  assert(progress.some(row=>row.ack>0&&/核对/.test(row.title)&&/0\.3 MiB/.test(row.title)));
});
test('no progress for 30s with a checkpoint retries once before the hard timeout',async()=>{
  const idle={...pair(1)[0],data:undefined};
  const t=await transfer({steps:[[...pair(1),...Array(200).fill(idle)],[...pair(3),end]]});
  assert.equal(t.final.label,'✓',t.final.title);
  assert.deepEqual(t.starts,[0,48]);
  assert.equal(t.posts.filter(p=>p.keep).length,1);
});

test('recovery must not silently switch to a lower resolution after an ad',async()=>{
  const t=await transfer({changed:true,steps:[[...pair(1),{error:'播放源已切换，已停止保存'}]]});
  assert.equal(t.final.label,'!');
  assert.match(t.final.title,/画质/);
  assert.equal(t.tickets.length,1);
  assert(t.posts.at(-1).keep);
});
