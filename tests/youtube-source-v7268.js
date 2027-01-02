'use strict';
// Exercise the injected function in isolation. No network, browser profile or user media.
const {readFileSync}=require('node:fs');
const vm=require('node:vm');
const assert=require('node:assert/strict');
const {test}=require('node:test');
const code=readFileSync(require.resolve('../extensions/web-clipper/youtube-parts.js'),'utf8');
const block=512*1024,id='sampleyt001';

function setup(from=0){
  let loaded,reads=0;
  const tags=new Set(),film=Object.assign(new EventTarget(),{
    currentTime:0,duration:100,videoWidth:640,videoHeight:360,pause(){}
  });
  class Source extends EventTarget{
    sourceBuffers=[];
    addSourceBuffer(){
      const sb=new EventTarget();
      sb.appendBuffer=()=>{sb.updating=true;};
      sb.update=(start,end)=>{
        sb.buffered={length:1,start:()=>start,end:()=>end};
        sb.updating=false;
        sb.dispatchEvent(new Event('updateend'));
      };
      this.sourceBuffers.push(sb);
      return sb;
    }
  }
  class TestURL extends URL{static createObjectURL(){return 'blob:fixture';}}
  class FileReader{
    async readAsDataURL(blob){
      reads++;
      this.result=','+Buffer.from(await blob.arrayBuffer()).toString('base64');
      this.onload();
    }
  }
  const root={classList:{contains:name=>tags.has(name)},querySelector:()=>film,
    getPlayerResponse:()=>({playabilityStatus:{status:'OK'},videoDetails:{videoId:id,lengthSeconds:'100'},streamingData:{}}),
    getVideoData:()=>({video_id:id}),loadVideoById:(work,start)=>{loaded={work,start};}};
  const page=vm.createContext({window:Object.assign(new EventTarget(),{MediaSource:Source}),MediaSource:Source,
    location:new URL('https://www.youtube.com/watch?v='+id),document:{getElementById:()=>root},
    URL:TestURL,Blob,FileReader,setInterval(){},clearInterval(){}});
  vm.runInContext(code,page);
  function attach(){
    const source=new Source();
    film.currentSrc=TestURL.createObjectURL(source);
    return {audio:source.addSourceBuffer('audio/webm'),video:source.addSourceBuffer('video/mp4')};
  }
  return {attach,tags,reads:()=>reads,loaded:()=>loaded,cmd:name=>page.jfYouTubeParts(name,id,'key',100,from)};
}

test('mixed tiny appends pack into capped blocks with exact bytes, including slices and large inputs',async()=>{
  const p=setup();
  assert((await p.cmd('start')).started);
  const tracks=p.attach(),input={audio:[],video:[]},output={audio:[],video:[]};
  function append(kind,length,n){
    const data=new Uint8Array(length+2).fill(n).subarray(1,length+1);
    input[kind].push(Buffer.from(data));
    tracks[kind].appendBuffer(data);
    data.fill(0);
    tracks[kind].update(0,n);
  }
  for(let n=1;n<=64;n++){
    append('audio',2048,n);
    append('video',65536,n);
  }
  append('video',block+17,100);
  append('audio',23,100);
  for(let i=0;i<132;i++){
    const row=await p.cmd('next');
    if(row.end)break;
    assert.equal(row.videoBytes,9*block+17);
    assert.equal(row.audioBytes,64*2048+23);
    const part=Buffer.from(row.data,'base64');
    assert(part.length>0&&part.length<=block);
    output[row.track].push(part);
  }
  for(const kind of ['video','audio'])assert.deepEqual(Buffer.concat(output[kind]),Buffer.concat(input[kind]));
  assert.equal(p.reads(),11,'10 video blocks + one audio block');
});

test('byte clocks advance only with their buffered span, even while a larger block is still in flight',async()=>{
  const p=setup();
  await p.cmd('start');
  const {video,audio}=p.attach();
  video.appendBuffer(new Uint8Array(block+1));video.update(0,40);
  audio.appendBuffer(new Uint8Array(10));audio.update(0,45);
  const first=p.cmd('next');
  video.appendBuffer(new Uint8Array(99));
  const row=await first;
  assert.equal(row.videoBytes,block+1);
  assert.equal(row.audioBytes,10);
  assert.equal(row.through,40);
  const pending=await p.cmd('next');
  assert.equal(pending.videoEnd,40);
  assert.equal(pending.videoBytes,block+1);
  video.update(0,55);
  const ready=await p.cmd('next');
  assert.equal(ready.videoBytes,block+100);
  assert.equal(ready.videoEnd,55);
  assert.equal(ready.through,45);
});

test('only the requested seek can start off zero and a later hole still fails',async()=>{
  for(const command of ['start','prepare']){
    const p=setup(80);
    assert((await p.cmd(command)).started);
    if(command==='start')assert.deepEqual(p.loaded(),{work:id,start:80});
    else assert.equal(p.loaded(),undefined);
    const {video,audio}=p.attach();
    video.appendBuffer(new Uint8Array([1]));video.update(76,89);
    audio.appendBuffer(new Uint8Array([2]));audio.update(79.5,90);
    for(const track of ['video','audio']){
      const row=await p.cmd('next');
      assert.equal(row.track,track);
      assert.equal(row.through,89);
    }
    video.appendBuffer(new Uint8Array([3]));video.update(93,100);
    assert.equal((await p.cmd('next')).error,'音画中间缺少分片');
  }
});

test('a small resume buffer can drain immediately and reused storage cannot alter an in-flight block',async()=>{
  const p=setup(80);
  await p.cmd('start');
  const {video,audio}=p.attach();
  video.appendBuffer(new Uint8Array([1]));video.update(79,82);
  assert(!(await p.cmd('next')).data,'wait for the other track to validate its first span');
  audio.appendBuffer(new Uint8Array([2]));audio.update(79,82);
  const first=p.cmd('next');
  video.appendBuffer(new Uint8Array([3]));video.update(79,84);
  for(const [row,n] of [[await first,1],[await p.cmd('next'),2],[await p.cmd('next'),3]])
    assert.equal(row.data,Buffer.from([n]).toString('base64'));
});

test('the two tracks still share the original 32 MiB backlog limit',async()=>{
  const p=setup();
  await p.cmd('start');
  const {video,audio}=p.attach(),input=new Uint8Array(block);
  for(let i=0;i<64;i++)video.appendBuffer(input);
  audio.appendBuffer(new Uint8Array([1]));
  assert.equal((await p.cmd('next')).error,'本机接收速度不足');
  assert.equal(p.reads(),0);
});

test('wrong history position requests reload before sending data, invalid resume rejected',async()=>{
  for(const start of [0,45,90]){
    const p=setup(80);
    await p.cmd('start');
    const {video}=p.attach();
    video.appendBuffer(new Uint8Array([1]));video.update(start,start+5);
    assert.equal((await p.cmd('next')).error,'播放器已续播');
    assert.equal(p.reads(),0);
  }
  for(const from of [-1,100,101,Infinity,NaN]){
    const p=setup(from);
    assert((await p.cmd('start')).error);
    assert.equal(p.loaded(),undefined);
  }
});

test('even a short ad during asynchronous encoding invalidates the affected queue',async()=>{
  const p=setup();
  await p.cmd('start');
  const {video,audio}=p.attach();
  video.appendBuffer(new Uint8Array([1]));video.update(0,12);
  audio.appendBuffer(new Uint8Array([2]));audio.update(0,12);
  const pending=p.cmd('next');
  p.tags.add('ad-interrupting');
  video.appendBuffer(new Uint8Array([3]));
  p.tags.clear();
  for(const row of [await pending,await p.cmd('next')]){
    assert.match(row.error||'',/广告/);
    assert(!row.data);
  }
});

test('a keyframe just beyond the requested time still leaves enough overlap for verification',async()=>{
  const p=setup(70);
  await p.cmd('start');
  const {video,audio}=p.attach();
  video.appendBuffer(new Uint8Array([1]));video.update(72,80);
  audio.appendBuffer(new Uint8Array([2]));audio.update(70,80);
  const first=await p.cmd('next');
  assert.equal(first.through,80);
  assert.equal(first.track,'video');
});
