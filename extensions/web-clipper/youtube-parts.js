// Injected on the explicit "分段保存" action only. The player loads the
// original, compressed media. No network hooks, credentials, capture or codecs.
async function jfYouTubeParts(command,id,key,seconds,from=0){
  const slot=Symbol.for('justfun.youtube.parts');
  const previous=window[slot];
  const early=command==='prepare';
  if(command!=='start'&&!early){
    if(previous?.key!==key)return {error:'原视频页已关闭或刷新'};
    return command==='stop'?previous.stop():previous.next();
  }
  if(previous)return {error:'当前页正在分段保存'};
  let root=document.getElementById('movie_player');
  const video=()=>(root??=document.getElementById('movie_player'))?.querySelector('video.html5-main-video');
  const response=()=>root?.getPlayerResponse?.()||window.ytInitialPlayerResponse;
  const sameWork=()=>location.pathname==='/watch'&&new URL(location.href).searchParams.get('v')===id;
  const advertising=()=>{
    const live=document.getElementById('movie_player');
    return live?.classList.contains('ad-showing')||live?.classList.contains('ad-interrupting');
  };
  const check=()=>{
    root??=document.getElementById('movie_player');
    const r=response(),d=r?.videoDetails,s=r?.streamingData;
    return sameWork()&&
      document.getElementById('movie_player')===root&&root?.getVideoData?.()?.video_id===id&&
      d?.videoId===id&&r.playabilityStatus?.status==='OK'&&s&&video()&&!video().mediaKeys&&
      !d.isLive&&!d.isUpcoming&&!d.isPrivate&&!d.isPaid&&!d.isRental&&!d.isMembersOnly&&
      !s.drmFamilies?.length&&!s.licenseInfos?.length&&!r.playabilityStatus.desktopLegacyAgeGateReason&&
      !advertising();
  };
  if(!early&&sameWork()&&advertising())return {ad:true};
  if(!window.MediaSource||!early&&(!check()||typeof root.loadVideoById!=='function'))
    return {error:'请在可播放的公开点播视频页操作'};
  const duration=early?seconds:Number(response().videoDetails.lengthSeconds);
  if(!Number.isFinite(duration)||duration<=0)return {error:'缺少视频时长'};
  if(!Number.isFinite(from)||from<0||from>=duration)return {error:'播放器无法重新加载'};
  const tracks={},queue=[],urls=new WeakMap(),restore=[],blockSize=512*1024;
  let bytes=0,failed='',last=Date.now(),timer,source,main;
  let adSeen=false,returnAt=0,covered=0,advancedAt=last;
  // YouTube can temporarily prepend a separate ad player. A matching
  // watch URL alone does not mean that our original buffers are still live.
  function attached(){
    if(!source)return true;
    return main===video()&&urls.get(source)===main.currentSrc&&source.readyState!=='closed'&&
      Object.values(tracks).every(t=>Array.from(source.sourceBuffers).includes(t.buffer));
  }
  function detach(){
    for(const undo of restore.splice(0))undo();
    for(const track of Object.values(tracks))track.tail=track.spare=null;
  }
  function stop(){
    clearInterval(timer);
    try{if(check()&&attached())video().pause();}catch{}
    detach();
    queue.length=0;
    if(window[slot]?.key===key)delete window[slot];
    return {stopped:true};
  }
  function fail(reason){
    if(!failed)failed=reason;
    detach();
    queue.length=0;
  }
  function replace(object,name,wrapper){
    const old=Object.getOwnPropertyDescriptor(object,name);
    Object.defineProperty(object,name,{configurable:true,writable:true,value:wrapper});
    restore.push(()=>{
      if(object[name]!==wrapper)return;
      if(old)Object.defineProperty(object,name,old);
      else delete object[name];
    });
  }
  function listen(target,name,fn){
    target.addEventListener(name,fn);
    restore.push(()=>target.removeEventListener(name,fn));
  }
  function watch(buffer,kind){
    if(tracks[kind])return fail('音画格式发生变化');
    const track=tracks[kind]={end:0,appended:0,endBytes:0,buffer};
    const append=buffer.appendBuffer;
    replace(buffer,'appendBuffer',function(input){
      const result=append.apply(this,arguments);
      if(this!==buffer||failed)return result;
      try{
        // Never accept ambiguous bytes, even for an ad shorter than one poll.
        if(advertising())return fail('广告期间正片轨道发生变化，已停止保存');
        if(!check()||!attached())return fail('播放源已切换，已停止保存');
        const view=ArrayBuffer.isView(input)?new Uint8Array(input.buffer,input.byteOffset,input.byteLength):new Uint8Array(input);
        if(bytes+view.length>32*1024**2)return fail('本机接收速度不足');
        // Pack even interleaved appends directly into their own track's
        // tail. At most two partial blocks share the 32 MiB backlog.
        for(let i=0;i<view.length;){
          if(!track.tail||track.tail.size===blockSize){
            track.tail={kind,block:track.spare||new Uint8Array(blockSize),size:0};
            track.spare=null;
            queue.push(track.tail);
          }
          const part=track.tail,n=Math.min(view.length-i,blockSize-part.size);
          part.block.set(view.subarray(i,i+n),part.size);
          part.size+=n;
          i+=n;
        }
        track.appended+=view.length;
        bytes+=view.length;
      }catch{fail('不能读取原始音画');}
      return result;
    });
    listen(buffer,'error',()=>fail('原视频加载出错'));
    listen(buffer,'updateend',()=>{
      try{
        const spans=buffer.buffered;
        for(let i=0;i<spans.length;i++){
          const start=spans.start(i),end=spans.end(i);
          // A seek can land on a keyframe just before or after the
          // target. Keep at least eight seconds for byte matching.
          // Only the first span of each track gets this allowance.
          if(from&&!track.end){
            if(start<from-12||start>from+4)return fail('播放器已续播');
          }else if(start>track.end+.25){
            if(!early&&!from&&track.end<6)return fail('播放器已续播');
            return fail('音画中间缺少分片');
          }
          if(end>track.end){
            track.end=end;
            track.endBytes=track.appended;
          }
        }
      }catch{fail('播放器已切换音画');}
    });
  }
  async function next(){
    last=Date.now();
    if(!sameWork())fail('视频已切换或不可用');
    if(!failed&&advertising()){
      adSeen=true;
      returnAt=0;
      return {ad:true};
    }
    if(!failed&&adSeen){
      // The ad class can disappear before the original element is visible.
      if(!check()||!attached()){
        returnAt||=last;
        if(last-returnAt<6000)return {ad:true};
        fail('广告后播放源已变化，无法安全续接');
      }
      adSeen=false;
      advancedAt=last;
    }
    if(!source&&!check()&&!failed)return {through:0,total:duration,tracks:0};
    if(!failed&&!check())fail('视频已切换或不可用');
    if(!failed&&!attached())fail('播放源已切换，已停止保存');
    if(failed)return {error:failed};
    const film=video();
    const through=Math.min(tracks.audio?.end||0,tracks.video?.end||0);
    const total=Number.isFinite(film.duration)&&Math.abs(film.duration-duration)<=1.1?film.duration:duration;
    if(through>covered){covered=through;advancedAt=last;}
    const state={through,total,tracks:Object.keys(tracks).length,width:film.videoWidth,height:film.videoHeight,
      audioEnd:tracks.audio?.end||0,videoEnd:tracks.video?.end||0,paused:film.paused,
      audioBytes:tracks.audio?.endBytes||0,videoBytes:tracks.video?.endBytes||0};
    // A requested seek is ready once both first spans match. For a
    // fresh start, playback history can follow a valid first audio packet.
    if(from&&!through)return state;
    if(!from&&!early&&through<Math.min(6,total-.12)&&bytes<8*1024**2)return state;
    if(queue.length){
      const part=queue.shift(),track=tracks[part.kind];
      if(track.tail===part)track.tail=null;
      bytes-=part.size;
      // Blob snapshots the used range synchronously, so the next append
      // can reuse this storage while FileReader encodes it.
      const payload=new Blob([part.block.subarray(0,part.size)]);
      track.spare=part.block;
      const data=await new Promise((resolve,reject)=>{
        const reader=new FileReader();
        reader.onload=()=>resolve(reader.result.split(',')[1]);
        reader.onerror=reject;
        reader.readAsDataURL(payload);
      });
      if(failed)return {error:failed};
      if(window[slot]?.key!==key)return {error:'原视频页已关闭或刷新'};
      return {...state,track:part.kind,data};
    }
    if(through>0&&through>=total-.12&&Object.values(tracks).every(t=>!t.buffer.updating)){
      detach();
      film.pause();
      return {...state,end:true};
    }
    // Advance inside already loaded audio AND video only. Never seek past
    // a gap, or manufacture a missing segment from another rendition.
    const gap=through-film.currentTime;
    if(!film.seeking&&through<total-.12&&(gap>8||gap>2&&last-advancedAt>=5000)){
      const to=through-1;
      if(Object.values(tracks).every(({buffer})=>{
        const spans=buffer.buffered;
        for(let i=0;i<spans.length;i++)if(spans.start(i)<=to&&to<spans.end(i))return true;
        return false;
      }))film.currentTime=to;
    }
    return state;
  }
  window[slot]={key,next,stop};
  timer=setInterval(()=>{if(Date.now()-last>45000)stop();},5000);
  try{
    const create=URL.createObjectURL,add=MediaSource.prototype.addSourceBuffer;
    replace(URL,'createObjectURL',function(obj){
      const url=create.apply(this,arguments);
      if(obj instanceof MediaSource)urls.set(obj,url);
      return url;
    });
    replace(MediaSource.prototype,'addSourceBuffer',function(mime){
      const buffer=add.apply(this,arguments);
      const kind=/^(audio|video)\/(?:mp4|webm)\b/i.exec(mime)?.[1];
      if(kind&&urls.has(this)&&[video()?.currentSrc,video()?.src].includes(urls.get(this))){
        if(!check()||source&&source!==this)return buffer;
        if(!source){
          main=video();
          listen(main,'encrypted',()=>fail('受保护的视频无法保存'));
        }
        source=this;
        watch(buffer,kind);
      }
      return buffer;
    });
    listen(window,'pagehide',stop);
    if(!early)root.loadVideoById(id,from);
    return {started:true};
  }catch{stop();return {error:'播放器无法重新加载'};}
}

// A buffered timestamp may refer to several blocks still in the page.
// Cross it only when the corresponding bytes of BOTH tracks are on disk.
function jfPartsMeter(duration,resume,sizes){
  const saved=resume?.through||0;
  let stored=resume?.bytes||0,joined=!resume;
  const clocks=['video','audio'].map(kind=>({kind,seconds:0,pending:[]}));
  const count=()=>resume?stored:sizes.video+sizes.audio;
  const samples=[];
  let seconds=saved;
  function sample(){
    const now=Date.now();
    while(samples.length&&samples[0].now<now-15000)samples.shift();
    if(!samples.length||now-samples.at(-1).now>=500)samples.push({now,bytes:count(),seconds});
  }
  sample();
  function confirm(ack){
    if(ack&&resume){
      if(!Number.isSafeInteger(ack.stored)||ack.stored<stored||typeof ack.joined!=='boolean'||
          joined&&!ack.joined)throw Error('断点确认异常');
      stored=ack.stored;
      joined=ack.joined;
    }
    for(const clock of clocks){
      while(clock.pending.length&&clock.pending[0].at<=sizes[clock.kind])
        clock.seconds=clock.pending.shift().end;
    }
    if(joined)seconds=Math.max(saved,Math.min(duration,clocks[0].seconds,clocks[1].seconds));
    sample();
  }
  return {
    confirm,
    get seconds(){return seconds;},
    get matching(){return !joined;},
    reset(){samples.length=0;sample();},
    observe(part){
      for(const {kind,pending,seconds:done} of clocks){
        const end=part[kind+'End'],at=part[kind+'Bytes'],last=pending.at(-1);
        if(!end||end<=(last?.end||done))continue;
        if(!Number.isFinite(end)||end>duration+2||!Number.isSafeInteger(at)||at<1||at<(last?.at||0))
          throw Error('分片时间异常');
        // Retaining only earlier marks and the newest one is conservative.
        if(last?.at===at||pending.length>=128)pending.pop();
        pending.push({at,end});
      }
      confirm();
    },
    project(track,next){
      return Math.max(saved,Math.min(duration,...clocks.map(({kind,pending,seconds})=>{
        if(kind===track)for(const mark of pending){
          if(mark.at>next)break;
          seconds=mark.end;
        }
        return seconds;
      })));
    },
    describe(idle){
      const first=samples[0],dt=(Date.now()-first.now)/1000;
      const rate=(count()-first.bytes)/dt;
      let text=(count()/1048576).toFixed(1)+' MiB';
      if(dt>=2&&rate>0&&idle<6000){
        text+=' · '+(rate>=1048576?(rate/1048576).toFixed(1)+' MiB/s':Math.ceil(rate/1024)+' KiB/s');
        if(dt>=4&&seconds>first.seconds&&seconds<duration){
          const eta=Math.ceil((duration-seconds)*dt/(seconds-first.seconds));
          text+=' · 剩余约 '+(eta>=60?Math.ceil(eta/60)+' 分钟':eta+' 秒');
        }
      }
      return text;
    }
  };
}

// Keep this operation out of the automatic queue. It has one explicit
// tab grant, one work and one loopback destination. Each document is pinned.
const segmentRuns=new Map();
async function saveYouTubeParts(tab,request=crypto.randomUUID(),background=false){
  const tabId=tab.id,clip=jfYouTubePage(tab.url);
  if(!clip?.id)return;
  const previous=segmentRuns.get(tabId);
  if(previous){if(!previous.finalizing)previous.cancelled=true;return;}
  const run={tabId,request,id:clip.id,incognito:!!tab.incognito};
  segmentRuns.set(tabId,run);
  latest.set(tabId,request);
  const id=clip.id.slice(3),key=crypto.randomUUID(),muted=tab.mutedInfo?.muted;
  let target,job,documentId,result,complete=false,started=false,changedMute=false;
  let canResume=false,recovered=false,from=0,quality;
  const show=async(text,title,color='#155783')=>{
    const page=await chrome.tabs.get(tabId).catch(()=>null);
    if(jfYouTubePage(page?.url)?.id===clip.id)run.fingerprint=await digest(page.url);
    run.text=text;run.title=title;
    if(text==='!'||text==='✓')await rememberPartsResult(run,text,title);
    await badge(run,text,title,color);
  };
  function checkCancelled(){
    if(run.cancelled)throw Error('分段保存已取消');
  }
  // The page and its player can disappear, stall or return arbitrary strings.
  async function bounded(task,timeout,reason){
    let timer;
    const limit=new Promise((_,reject)=>{
      timer=setTimeout(()=>reject(Error(reason)),timeout);
    });
    try{
      return await Promise.race([task,limit]);
    }finally{clearTimeout(timer);}
  }
  const execute=(options,timeout=12000)=>bounded(
    chrome.scripting.executeScript({world:'MAIN',injectImmediately:true,...options}),timeout,'播放器响应超时');
  // A frozen receiver may never even start the injected fetch. Keep the
  // outer deadline below the source document's 45s cleanup watchdog.
  const library=(action,body,timeout=20000)=>bounded(call(target,action,body),timeout,'本机媒体库响应超时');
  const invoke=async cmd=>{
    const [row]=await execute({target:{tabId,documentIds:[documentId]},func:jfYouTubeParts,args:[cmd,id,key,0,from]},cmd==='stop'?2000:12000);
    if(!row?.result)throw Error('原视频页已关闭');
    if(row.result.error&&![
      '播放器已续播','原视频页已关闭或刷新','当前页正在分段保存','请在可播放的公开点播视频页操作',
      '缺少视频时长','音画格式发生变化','视频已切换或不可用','本机接收速度不足','不能读取原始音画',
      '播放源已切换，已停止保存','广告期间正片轨道发生变化，已停止保存','广告后播放源已变化，无法安全续接',
      '原视频加载出错','音画中间缺少分片','播放器已切换音画','受保护的视频无法保存','播放器无法重新加载'
    ].includes(row.result.error))throw Error('分段保存已中止');
    return row.result;
  };
  const send=async body=>library('clip-video-chunk',{job,...body},body.abort&&!body.keep?2000:20000);
  const poll=async()=>{
    const status=await library('clip-video?job='+encodeURIComponent(job));
    if(!status.ok||status.stage==='failed')throw new Error(status.error||'媒体库连接中断');
    return status;
  };
  async function readMainVideo(){
    let adStart=0,returnAt=0,painted=0;
    while(true){
      checkCancelled();
      const page=await chrome.tabs.get(tabId);
      if(jfYouTubePage(page.url)?.id!==clip.id)throw Error('视频已切换或不可用');
      const [row]=await execute({target:documentId?{tabId,documentIds:[documentId]}:{tabId},
        func:jfReadYouTubePlayer,args:[page.url,id,true]});
      checkCancelled();
      documentId=row?.documentId;
      const data=row?.result;
      if(!documentId)throw Error('原视频页已关闭');
      if(!data?.ad&&data?.width&&data.height)return data;
      const now=Date.now();
      if(data?.ad){
        adStart||=now;
        returnAt=0;
      }else{
        returnAt||=now;
        if(!adStart||now-returnAt>6000)throw Error('当前视频没有可用的公开音画');
      }
      if(now-adStart>=300000)throw Error('等待广告结束超时');
      if(!painted||now-painted>=1000){
        painted=now;
        await show('…','等待广告结束 · '+Math.floor((now-adStart)/1000)+' 秒');
      }
      await wait(500);
    }
  }
  // The web player can ignore startSeconds and fetch the saved watch
  // position. Reopen this same work once with an explicit URL timestamp.
  async function reloadAtPosition(duration){
    const link=new URL(tab.url);
    link.search='?v='+id+'&t='+from+'s';
    link.hash='';
    await show('…',from?'正在返回断点':'正在从片头重新加载');
    checkCancelled();
    const current=await chrome.tabs.get(tabId);
    if(jfYouTubePage(current.url)?.id!==clip.id)throw Error('视频已切换或不可用');
    await chrome.tabs.update(tabId,{url:link.href});
    for(let i=0;i<150;i++){
      checkCancelled();
      const [test]=await execute({target:{tabId},func:()=>location.href}).catch(()=>[]);
      if(test?.documentId&&test.documentId!==documentId){
        if(jfYouTubePage(test.result)?.id!==clip.id)throw Error('视频已切换或不可用');
        documentId=test.documentId;
        const [ready]=await execute({target:{tabId,documentIds:[documentId]},
          func:jfYouTubeParts,args:['prepare',id,key,duration,from]});
        if(!ready?.result?.started)throw Error('播放器无法重新加载');
        return;
      }
      await wait(50);
    }
    throw Error('无法返回指定播放位置');
  }
  async function release(keep){
    if(started)await invoke('stop').catch(()=>{});
    started=false;
    if(!job||complete)return !complete&&recovered&&!run.cancelled;
    const reply=await send({abort:true,...(keep?{keep:true}:{})}).catch(()=>null);
    job=null;
    return reply?.kept===true;
  }
  async function transfer({title,author,width,height,duration,position}){
    const ticket=await library('clip-video',{...clip,youtubeFragments:{id,title,author,width,height,duration,...(canResume?{resume:true}:{})}});
    if(!ticket.job)throw Error(ticket.error||'无法开始分段保存');
    job=ticket.job;
    let status=await poll();
    while(status.stage==='downloading'&&status.phase!=='fragments'){
      checkCancelled();
      await wait(250);status=await poll();
    }
    if(status.stage==='done'){
      complete=true;
      result=['✓','媒体库已收录此视频','#196958'];
      return;
    }
    checkCancelled();
    const resume=canResume&&status.resume;
    if(resume&&(!Number.isSafeInteger(resume.from)||resume.from<0||!Number.isFinite(resume.through)||
        resume.through<=resume.from||resume.through>duration||!Number.isSafeInteger(resume.bytes)||resume.bytes<1))throw Error('断点信息异常');
    from=resume?.from||0;
    if(background){
      // activeTab is scoped to the original document. Keep that grant there
      // and let the user continue watching in an independent, untouched tab.
      const current=await chrome.tabs.get(tabId);
      if(jfYouTubePage(current.url)?.id!==clip.id)throw Error('视频已切换或不可用');
      const at=Number.isFinite(position)&&position>0&&position<duration?Math.floor(position):0;
      await chrome.tabs.create({windowId:tab.windowId,active:current.active,url:clip.url+'&t='+at+'s'});
      background=false;
      checkCancelled();
    }
    if(!muted&&!changedMute){
      await chrome.tabs.update(tabId,{muted:true});
      changedMute=true;
    }
    checkCancelled();
    started=true;
    const sizes={audio:0,video:0};
    const meter=jfPartsMeter(duration,resume,sizes);
    let changed=Date.now(),painted=0,reloaded=false,confirmed=changed,starting=true;
    let coverage=0,advanced=changed,adStart=0,prefetch,delay=50;
    run.pausable=!!resume;
    const percent=()=>Math.min(99,Math.floor(100*meter.seconds/duration))+'%';
    if(resume)await show(percent(),'正在续传 · 核对音画重叠段');
    while(true){
      checkCancelled();
      const part=await (prefetch||invoke(starting?'start':'next'));
      prefetch=null;
      if(part.fault)throw part.fault;
      checkCancelled();
      const now=Date.now();
      if(part.ad===true&&!part.error){
        if(!adStart){adStart=now;painted=0;}
        const elapsed=now-adStart;
        if(elapsed>=300000||now-changed>=(target.youtubeFragmentHold?325000:150000))
          throw Error('等待广告结束超时');
        if(!painted||now-painted>=1000){
          painted=now;
          await show(percent(),'等待广告结束 · '+Math.floor(elapsed/1000)+' 秒');
        }
        if(target.youtubeFragmentHold&&now-confirmed>=30000){
          const ack=await send({hold:true,...sizes});
          if(!ack.ok||!ack.held)throw Error(ack.error||'媒体库连接中断');
          confirmed=Date.now();
        }
        await wait(500);
        continue;
      }
      if(adStart){
        advanced+=now-adStart;
        meter.reset();
        painted=adStart=0;
      }
      if(starting){
        if(!part.started)throw Error(part.error||'无法开始接收');
        starting=false;
        continue;
      }
      if(!reloaded&&!sizes.audio&&!sizes.video&&part.error==='播放器已续播'){
        reloaded=true;
        await invoke('stop');
        await reloadAtPosition(duration);
        advanced=Date.now();
        coverage=painted=0;
        continue;
      }
      if(part.error)throw Error(part.error);
      if(!Number.isFinite(part.through)||part.through<0||part.through>duration+2||
          !Number.isInteger(part.tracks)||part.tracks<0||part.tracks>2||
          part.width&&![part.width,part.height].every(n=>Number.isInteger(n)&&n>0&&n<=16384))
        throw Error('分片信息异常');
      if(part.through&&part.width&&(part.width<width||part.height<height))
        throw Error('播放画质过低 · 请在播放器选择 '+Math.min(width,height)+'p 后重试');
      // Audio traffic cannot mask a stalled picture (or vice versa). The
      // clock tracks common playable coverage, not bytes or a rounded %.
      if(part.through>coverage){coverage=part.through;advanced=now;}
      meter.observe(part);
      const idle=now-advanced;
      const waiting=part.audioEnd>part.videoEnd?'画面分片':part.videoEnd>part.audioEnd?'音频分片':'音画分片';
      if(!part.end&&(idle>=90000||now-confirmed>=120000||
          !recovered&&run.pausable&&idle>=30000&&!part.data&&!part.paused))
        throw Error('等待'+waiting+'超时 · 请确认正片能继续播放');
      if(!painted||now-painted>900){
        painted=now;
        const label=idle>=6000?'等待'+waiting+' · '+Math.floor(idle/1000)+' 秒'+
          (part.paused?' · 正片已暂停':''):meter.matching?'正在核对断点':resume?'正在续传原始分片':'正在保存原始分片';
        await show(percent(),label+' · '+(part.width?part.width+'×'+part.height+' · ':'')+
          meter.describe(idle));
      }
      if(part.end){
        checkCancelled();
        run.finalizing=true;
        const done=await send({end:true,...sizes});
        if(!done.ok)throw Error(done.error||'分片不完整');
        break;
      }
      if(part.data){
        const {track,data}=part;
        if(!['video','audio'].includes(track)||typeof data!=='string'||data.length>699052)throw Error('分片异常');
        const offset=sizes[track];
        const length=data.length/4*3-(data.endsWith('==')?2:data.endsWith('=')?1:0);
        if(!Number.isInteger(length)||length<1||length>524288)throw Error('分片异常');
        // Only one read may overlap a write. The result (including errors)
        // is consumed after the exact expected acknowledgement, never before.
        checkCancelled();
        prefetch=invoke('next').catch(fault=>({fault}));
        const next=offset+length;
        const through=meter.project(track,next);
        const ack=await send({track,data,offset,...(canResume?{through}:{})});
        if(!ack.ok||ack.written!==next)throw Error(ack.error||'分片写入失败');
        sizes[track]=next;
        meter.confirm(ack);
        if(canResume&&through>=20&&Math.min(sizes.audio,sizes.video)>=65536)run.pausable=true;
        changed=confirmed=Date.now();
        delay=50;
      }else{
        await wait(delay);
        delay=Math.min(250,delay*2);
      }
    }
    await show('…','正在校验分段并合并音画');
    status=await poll();
    while(status.stage==='downloading'){await wait(600);status=await poll();}
    if(status.stage!=='done')throw Error('未能确认保存结果');
    complete=true;
    result=['✓','视频已存入媒体库 · '+status.width+'×'+status.height,'#196958'];
  }
  try{
    run.fingerprint=await digest(tab.url);
    await show('…','正在检查原始分片');
    const matches=(await bounded(receivers(false,tab.incognito),20000,'本机媒体库响应超时')).filter(t=>t.youtubeFragments);
    if(matches.length!==1)throw Error(matches.length?'请只保留一个接收媒体库':'请在此浏览器打开新版 Just Fun · 分段保存需要本机服务 7.266 或以上版本');
    target=matches[0];
    canResume=target.youtubeResume===true&&!run.incognito;
    while(true){
      checkCancelled();
      const info=await readMainVideo();
      if(quality&&['width','height','duration'].some(field=>info[field]!==quality[field]))
        throw Error('画质或时长已变化，请恢复原画质后继续');
      quality={width:info.width,height:info.height,duration:info.duration};
      try{
        await transfer(info);
        break;
      }catch(error){
        // Only retry this same work after confirmed progress. Never loop
        // on a replacement player, an incompatible stream or an ad break.
        if(run.cancelled||run.finalizing||recovered||!run.pausable||
            !/^(广告期间正片轨道发生变化|广告后播放源已变化|播放源已切换|等待(音画|画面|音频)分片超时)/.test(error.message))
          throw error;
        run.pausable=false;
        await show('…','正在恢复分段保存');
        checkCancelled();
        if(!await release(true))throw error;
        recovered=true;
      }
    }
  }catch(error){
    const reason=error.message||'分段保存失败';
    result=['!',/^[\u4e00-\u9fff]/.test(reason)?reason:'分段保存已中止 · 请保持原页和媒体库打开','#a73734'];
  }finally{
    const kept=await release(canResume&&(!run.cancelled||run.paused));
    run.kept=kept;
    if(run.paused)result=kept?['!','分段保存已暂停','#155783']:['!','未能保留断点，请重新保存','#a73734'];
    else if(kept)result[1]+=' · 断点已保留';
    if(changedMute){
      const current=await chrome.tabs.get(tabId).catch(()=>null);
      if(current?.mutedInfo?.extensionId===chrome.runtime.id)await chrome.tabs.update(tabId,{muted:false}).catch(()=>{});
    }
    // A retry must not collide with the exclusive job that just failed.
    try{await show(...result);}
    finally{segmentRuns.delete(tabId);}
  }
}
