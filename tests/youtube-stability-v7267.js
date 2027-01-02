'use strict';
// Unusual MSE transitions with a deterministic clock. Actual decoding and the
// MV3 action use Chromium in youtube-parts-v7266.py.
const {readFileSync}=require('node:fs');
const vm=require('node:vm');
const assert=require('node:assert/strict');
const {test}=require('node:test');
const code=['youtube.js','youtube-parts.js'].map(file=>
  readFileSync(require.resolve('../extensions/web-clipper/'+file),'utf8')).join('\n');
const id='sampleyt001',url='https://www.youtube.com/watch?v='+id;
function setup(){
  const tags=new Set(),location=new URL(url);
  let now=100000,serial=0,infoId=id,paused=false;
  class Source extends EventTarget{
    sourceBuffers=[];
    addSourceBuffer(){
      const sb=new EventTarget();
      sb.appendBuffer=()=>{};
      sb.push=(end,start=0)=>{
        sb.appendBuffer(new Uint8Array([10,20,30]));
        sb.buffered={length:1,start:()=>start,end:()=>end};
        sb.dispatchEvent(new Event('updateend'));
      };
      this.sourceBuffers.push(sb);
      return sb;
    }
  }
  class FileReader{
    async readAsDataURL(blob){
      this.result=','+Buffer.from(await blob.arrayBuffer()).toString('base64');
      this.onload();
    }
  }
  const film=Object.assign(new EventTarget(),{currentTime:0,duration:100,videoWidth:640,videoHeight:360,
    pause(){paused=true;}});
  const data={playabilityStatus:{status:'OK'},videoDetails:{videoId:id,lengthSeconds:'100'},
    streamingData:{adaptiveFormats:[{width:640,height:360}]}};
  const root={querySelector:()=>film,classList:{contains:x=>tags.has(x)},getPlayerResponse:()=>data,
    getVideoData:()=>({video_id:infoId}),loadVideoById:()=>attach()};
  class TestUrl extends URL{static createObjectURL(){return 'blob:test/'+(++serial);}}
  function attach(){
    const src=new Source();
    film.src=film.currentSrc=TestUrl.createObjectURL(src);
    return {video:src.addSourceBuffer('video/webm'),audio:src.addSourceBuffer('audio/webm'),src};
  }
  const page=vm.createContext({window:Object.assign(new EventTarget(),{MediaSource:Source}),location,URL:TestUrl,MediaSource:Source,Blob,FileReader,
    document:{getElementById:()=>root,querySelector:()=>null},Date:{now:()=>now},setInterval(){},clearInterval(){}});
  vm.runInContext(code,page);
  const cmd=name=>page.jfYouTubeParts(name,id,'test',100);
  return {page,film,location,tags,attach,cmd,paused:()=>paused,elapse:ms=>{now+=ms;},select:v=>{infoId=v;}};
}
async function playing(){
  const p=setup();
  assert((await p.cmd('prepare')).started);
  const tracks=p.attach();
  tracks.audio.push(55);
  tracks.video.push(55);
  for(const kind of ['audio','video']){
    const item=await p.cmd('next');
    assert.equal(item.track,kind);assert.equal(item.through,55);
  }
  return {...p,...tracks};
}
test('a pre-roll reports waiting without exposing its own formats',()=>{
  const p=setup();
  p.tags.add('ad-showing');p.select('samplead001');
  assert.equal(p.page.jfReadYouTubePlayer(url,id),null);
  const result=p.page.jfReadYouTubePlayer(url,id,true);
  assert.deepEqual({...result},{ad:true});
  assert.equal(p.page.jfReadYouTubePlayer(url+'x',id,true),null);
});
test('an ad uses a separate source, then returns to the exact two original buffers',async()=>{
  const p=await playing(),src=p.film.currentSrc;
  p.tags.add('ad-interrupting');p.select('samplead001');
  const other=p.attach();
  other.video.push(9);other.audio.push(9);
  const part=await p.cmd('next');
  assert.equal(part.ad,true,JSON.stringify(part));
  assert.equal(part.data,undefined);assert.equal(p.film.currentTime,0);
  assert(!p.paused());
  p.tags.clear();
  assert((await p.cmd('next')).ad,'allow the main player to reattach');
  p.film.src=p.film.currentSrc=src;p.select(id);
  p.audio.push(80);p.video.push(80);
  for(const track of ['audio','video']){
    const row=await p.cmd('next');
    assert.equal(row.through,80);assert.equal(row.track,track);
  }
  assert.equal((await p.cmd('next')).data,undefined);
});
test('an observed ad write to the original track makes resuming unsafe even between polls',async()=>{
  const p=await playing();
  p.tags.add('ad-showing');p.video.push(70);p.tags.clear();
  const part=await p.cmd('next');
  assert.match(part.error||'',/广告/);assert(!part.data);
});
test('a new player source or detached track never reports the old progress',async()=>{
  for(const change of [p=>p.attach(),p=>p.src.sourceBuffers.pop()]){
    const p=await playing();
    change(p);
    const part=await p.cmd('next');
    assert(part.error,JSON.stringify(part));
    assert.equal(p.film.currentTime,0);
    await p.cmd('stop');
    assert(!p.paused(),'do not pause a replacement player');
  }
});
test('an ad must not hide navigation to a different work',async()=>{
  const p=await playing();
  p.tags.add('ad-showing');p.location.search='?v=sampleyt002';
  assert((await p.cmd('next')).error);
});
test('when a small buffer stalls, advance only inside both tracks, never past the common edge',async()=>{
  const p=await playing();
  p.film.currentTime=50;
  await p.cmd('next');
  assert.equal(p.film.currentTime,50);
  p.elapse(7000);
  await p.cmd('next');
  assert(p.film.currentTime>50&&p.film.currentTime<55,p.film.currentTime);
  p.elapse(20000);
  await p.cmd('next');
  assert(p.film.currentTime<55);
});

// Worker clock advances on asynchronous delivery, not on real sleep.
async function runJob({initial=0,parts,freeze=false,hold=true,startAd=false}){
  let now=100000,closed=false,calls=0;
  const seen=[],uploads=[];
  const tab={id:5,url,mutedInfo:{muted:false}};
  const chrome={runtime:{id:'test'},tabs:{
    get:async()=>tab,
    update:async(_,change)=>{tab.mutedInfo={muted:change.muted,extensionId:'test'};}
  },scripting:{executeScript:async({func,args})=>{
    let result;
    if(func.name==='jfReadYouTubePlayer'){
      result=now<100000+initial?{ad:true}:{width:640,height:360,duration:100};
    }else if(args[0]==='next'){
      calls++;
      assert(calls<2000);
      result=parts(calls,now-100000);
    }else if(args[0]==='start'&&startAd&&now<102000)result={ad:true};
    else result={started:true};
    return [{documentId:'doc',result}];
  }}};
  const call=async(_,name,body)=>{
    if(name==='clip-video'){
      assert(now>=100000+initial,'job allocated during pre-roll');
      return {ok:true,job:'one'};
    }
    if(name.startsWith('clip-video?'))return {ok:true,phase:'fragments',
      stage:closed?'done':'downloading',width:640,height:360};
    uploads.push(body);
    if(body.end)closed=true;
    if(freeze&&body.track)return new Promise(()=>{});
    if(body.hold)return {ok:true,held:true};
    return {ok:true,written:body.offset+1};
  };
  const worker=vm.createContext({chrome,URL,call,latest:new Map(),crypto:require('node:crypto').webcrypto,
    receivers:async()=>[{youtubeFragments:true,youtubeFragmentHold:hold}],digest:async s=>s,
    rememberPartsResult:async()=>{},badge:async(_,label,title)=>seen.push({label,title,ready:closed||uploads.some(r=>r.abort)}),
    Date:{now:()=>now},wait:async ms=>{now+=ms;},setTimeout:fn=>setImmediate(fn),clearTimeout:clearImmediate});
  vm.runInContext(code,worker);
  // Account for time spent transferring incoming bytes even on a fast sender.
  const original=chrome.scripting.executeScript;
  chrome.scripting.executeScript=async options=>{
    const rows=await original(options);
    if(rows[0].result.data)now+=1500;
    return rows;
  };
  await worker.saveYouTubeParts(tab);
  assert(!tab.mutedInfo.muted);
  return {seen,uploads,calls,elapsed:now-100000};
}
const part={width:640,height:360,through:55,tracks:2,audioEnd:55,videoEnd:55,audioBytes:1,videoBytes:1};
const one=track=>({...part,track,data:'AA=='});
test('pre-roll allocates no job, 90s mid-roll keeps exact offsets, then both tracks finish',async()=>{
  const {seen,uploads}=await runJob({initial:2000,parts:(n,ms)=>
    n<3?one(n===1?'audio':'video'):ms<95000?{ad:true}:{...part,through:100,end:true}});
  assert.match(seen[1].title,/广告/);
  assert(seen.some(row=>row.label==='55%'&&row.title.includes('广告')),JSON.stringify(seen.slice(-3)));
  assert(uploads.some(row=>row.hold&&row.audio===1&&row.video===1));
  assert.equal(seen.at(-1).label,'✓',JSON.stringify(seen.at(-1)));
});
test('continuous audio cannot conceal a frozen video track',async()=>{
  const {seen,uploads,elapsed}=await runJob({parts:n=>n>100?{...part,end:true}:
    n===1?one('video'):{...one('audio'),audioEnd:Math.min(100,55+n),audioBytes:n-1}});
  assert.equal(seen.at(-1).label,'!');
  assert.match(seen.at(-1).title,/画面分片/);
  assert(seen.some(row=>row.label==='55%'&&row.title.includes('画面分片')));
  assert(elapsed<130000&&uploads.at(-1).abort);
});
test('a frozen receiver cannot leave the source running past its own watchdog',async()=>{
  const result=await Promise.race([runJob({freeze:true,parts:()=>one('audio')}),
    new Promise(resolve=>setTimeout(()=>resolve(null),200))]);
  assert(result,'no worker-side receiver deadline');
  assert.match(result.seen.at(-1).title,/媒体库响应超时/);
  assert(result.uploads.at(-1).abort);
});
test('an endless ad times out visibly and does not save a partial result',async()=>{
  const {seen,uploads,elapsed}=await runJob({parts:()=>({ad:true})});
  assert(elapsed>120000&&elapsed<=310000,elapsed);
  assert.match(seen.at(-1).title,/广告/);
  assert(uploads.at(-1).abort&&!uploads.some(r=>r.end));
});

test('an ad starting between player inspection and transfer waits before starting',async()=>{
  const {seen}=await runJob({startAd:true,parts:n=>n<3?one(n===1?'audio':'video'):{...part,through:100,end:true}});
  assert(seen.some(row=>row.title.includes('广告')));
  assert.equal(seen.at(-1).label,'✓',JSON.stringify(seen.at(-1)));
});
test('retry is offered only after the previous job has been released',async()=>{
  const {seen}=await runJob({parts:()=>({error:'播放源已切换，已停止保存'})});
  assert.equal(seen.at(-1).label,'!');
  assert(seen.at(-1).ready);
});
test('an ad that never returns to the pinned player cannot advance or finish',async()=>{
  const p=await playing();
  p.tags.add('ad-showing');p.attach();
  assert((await p.cmd('next')).ad);
  p.tags.clear();
  assert((await p.cmd('next')).ad);
  p.elapse(7000);
  const state=await p.cmd('next');
  assert.match(state.error,/广告/);
  assert(!state.end&&!state.data);
});
