// Injected on the explicit "分段保存" action only. The player loads the
// original, compressed media. No network hooks, credentials, capture or codecs.
async function jfYouTubeParts(command,id,key,seconds){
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
  const check=()=>{
    root??=document.getElementById('movie_player');
    const r=response(),d=r?.videoDetails,s=r?.streamingData;
    return location.pathname==='/watch'&&new URL(location.href).searchParams.get('v')===id&&
      document.getElementById('movie_player')===root&&root?.getVideoData?.()?.video_id===id&&
      d?.videoId===id&&r.playabilityStatus?.status==='OK'&&s&&video()&&!video().mediaKeys&&
      !d.isLive&&!d.isUpcoming&&!d.isPrivate&&!d.isPaid&&!d.isRental&&!d.isMembersOnly&&
      !s.drmFamilies?.length&&!s.licenseInfos?.length&&!r.playabilityStatus.desktopLegacyAgeGateReason&&
      !root.classList.contains('ad-showing')&&!root.classList.contains('ad-interrupting');
  };
  if(!window.MediaSource||!early&&(!check()||typeof root.loadVideoById!=='function'))
    return {error:'请在可播放的公开点播视频页操作'};
  const duration=early?seconds:Number(response().videoDetails.lengthSeconds);
  if(!Number.isFinite(duration)||duration<=0)return {error:'缺少视频时长'};
  const tracks={},queue=[],urls=new WeakMap(),restore=[];
  let bytes=0,failed='',last=Date.now(),timer,source;
  function detach(){
    for(const undo of restore.splice(0))undo();
  }
  function stop(){
    clearInterval(timer);
    try{if(check())video().pause();}catch{}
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
    const track=tracks[kind]={end:0,buffer};
    const append=buffer.appendBuffer;
    replace(buffer,'appendBuffer',function(input){
      const result=append.apply(this,arguments);
      if(this!==buffer||failed)return result;
      try{
        if(!check()||urls.get(source)!==video().currentSrc)return fail('视频已切换或不可用');
        const view=ArrayBuffer.isView(input)?new Uint8Array(input.buffer,input.byteOffset,input.byteLength):new Uint8Array(input);
        if(bytes+view.length>32*1024**2)return fail('本机接收速度不足');
        if(view.length){
          queue.push({kind,view:view.slice(),offset:0});
          bytes+=view.length;
        }
      }catch{fail('不能读取原始音画');}
      return result;
    });
    listen(buffer,'error',()=>fail('原视频加载出错'));
    listen(buffer,'updateend',()=>{
      try{
        const spans=buffer.buffered;
        for(let i=0;i<spans.length;i++){
          if(!early&&spans.start(i)>track.end+.25&&track.end<6)return fail('播放器已续播');
          if(spans.start(i)>track.end+.25)return fail('音画中间缺少分片');
          track.end=Math.max(track.end,spans.end(i));
        }
      }catch{fail('播放器已切换音画');}
    });
  }
  async function next(){
    last=Date.now();
    if(!source&&!check()&&!failed)return {through:0,total:duration,tracks:0};
    if(!check())fail('视频已切换或不可用');
    if(failed)return {error:failed};
    const film=video();
    const through=Math.min(tracks.audio?.end||0,tracks.video?.end||0);
    const total=Number.isFinite(film.duration)&&Math.abs(film.duration-duration)<=1.1?film.duration:duration;
    const state={through,total,tracks:Object.keys(tracks).length,width:film.videoWidth,height:film.videoHeight};
    // Keep startup bytes local until the two tracks have settled. A
    // resumed position can follow an otherwise valid first audio packet.
    if(!early&&through<Math.min(6,total-.12)&&bytes<8*1024**2)return state;
    if(queue.length){
      const part=queue[0],block=part.view.subarray(part.offset,part.offset+524288);
      part.offset+=block.length;
      bytes-=block.length;
      if(part.offset===part.view.length)queue.shift();
      const data=await new Promise((resolve,reject)=>{
        const reader=new FileReader();
        reader.onload=()=>resolve(reader.result.split(',')[1]);
        reader.onerror=reject;
        reader.readAsDataURL(new Blob([block]));
      });
      return {...state,track:part.kind,data};
    }
    if(through>0&&through>=total-.12&&Object.values(tracks).every(t=>!t.buffer.updating)){
      detach();
      film.pause();
      return {...state,end:true};
    }
    // Advance inside already loaded audio AND video only. Never seek past
    // a gap, or manufacture a missing segment from another rendition.
    if(!film.seeking&&through>film.currentTime+8&&through<total-.12)
      film.currentTime=through-1;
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
        if(!source)listen(video(),'encrypted',()=>fail('受保护的视频无法保存'));
        source=this;
        watch(buffer,kind);
      }
      return buffer;
    });
    listen(window,'pagehide',stop);
    if(!early)root.loadVideoById(id,0);
    return {started:true};
  }catch{stop();return {error:'播放器无法重新加载'};}
}

// Keep this operation out of the automatic queue. It has one explicit
// tab grant, one work and one loopback destination. Each document is pinned.
const segmentRuns=new Map();
async function saveYouTubeParts(tab,request=crypto.randomUUID()){
  const tabId=tab.id,clip=jfYouTubePage(tab.url);
  if(!clip?.id)return;
  const previous=segmentRuns.get(tabId);
  if(previous){if(!previous.finalizing)previous.cancelled=true;return;}
  const run={tabId,request};
  segmentRuns.set(tabId,run);
  latest.set(tabId,request);
  const id=clip.id.slice(3),key=crypto.randomUUID(),muted=tab.mutedInfo?.muted;
  let target,job,documentId,complete=false,started=false,changedMute=false;
  const show=async(text,title,color='#155783')=>{
    const page=await chrome.tabs.get(tabId).catch(()=>null);
    if(jfYouTubePage(page?.url)?.id===clip.id)run.fingerprint=await digest(page.url);
    run.text=text;run.title=title;
    await badge(run,text,title,color);
  };
  function checkCancelled(){
    if(run.cancelled)throw Error('分段保存已取消');
  }
  // The page and its player can disappear, stall or return arbitrary strings.
  async function execute(options,timeout=12000){
    let timer;
    const limit=new Promise((_,reject)=>{
      timer=setTimeout(()=>reject(Error('播放器响应超时')),timeout);
    });
    try{
      return await Promise.race([chrome.scripting.executeScript({world:'MAIN',injectImmediately:true,...options}),limit]);
    }finally{clearTimeout(timer);}
  }
  const invoke=async cmd=>{
    const [row]=await execute({target:{tabId,documentIds:[documentId]},func:jfYouTubeParts,args:[cmd,id,key]},cmd==='stop'?2000:12000);
    if(!row?.result)throw Error('原视频页已关闭');
    if(row.result.error&&![
      '播放器已续播','原视频页已关闭或刷新','当前页正在分段保存','请在可播放的公开点播视频页操作',
      '缺少视频时长','音画格式发生变化','视频已切换或不可用','本机接收速度不足','不能读取原始音画',
      '原视频加载出错','音画中间缺少分片','播放器已切换音画','受保护的视频无法保存','播放器无法重新加载'
    ].includes(row.result.error))throw Error('分段保存已中止');
    return row.result;
  };
  const send=async body=>call(target,'clip-video-chunk',{job,...body});
  const poll=async()=>{
    const status=await call(target,'clip-video?job='+encodeURIComponent(job));
    if(!status.ok||status.stage==='failed')throw new Error(status.error||'媒体库连接中断');
    return status;
  };
  // The web player can ignore startSeconds and fetch the saved watch
  // position. Reopen this same work once with an explicit URL timestamp.
  async function fromBeginning(duration){
    const link=new URL(tab.url);
    link.search='?v='+id+'&t=0s';
    link.hash='';
    await show('…','正在从片头重新加载');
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
          func:jfYouTubeParts,args:['prepare',id,key,duration]});
        if(!ready?.result?.started)throw Error('播放器无法重新加载');
        return;
      }
      await wait(50);
    }
    throw Error('无法从片头加载');
  }
  try{
    run.fingerprint=await digest(tab.url);
    await show('…','正在检查原始分片');
    const matches=(await receivers(false,tab.incognito)).filter(t=>t.youtubeFragments);
    if(matches.length!==1)throw Error(matches.length?'请只保留一个接收媒体库':'请在此浏览器打开新版 Just Fun · 分段保存需要本机服务 7.266 或以上版本');
    target=matches[0];
    const [row]=await execute({target:{tabId},func:jfReadYouTubePlayer,args:[tab.url,id]});
    const data=row?.result;
    documentId=row?.documentId;
    if(!documentId||!data||!data.width||!data.height)throw Error('当前视频没有可用的公开音画');
    const {title,author,width,height,duration}=data;
    const ticket=await call(target,'clip-video',{...clip,youtubeFragments:{id,title,author,width,height,duration}});
    if(!ticket.job)throw Error(ticket.error||'无法开始分段保存');
    job=ticket.job;
    let status=await poll();
    while(status.stage==='downloading'&&status.phase!=='fragments'){
      checkCancelled();
      await wait(250);status=await poll();
    }
    if(status.stage==='done'){
      complete=true;
      return await show('✓','媒体库已收录此视频','#196958');
    }
    checkCancelled();
    if(!muted){
      await chrome.tabs.update(tabId,{muted:true});
      changedMute=true;
    }
    checkCancelled();
    started=true;
    const start=await invoke('start');
    if(!start.started)throw Error(start.error||'无法开始接收');
    const sizes={audio:0,video:0};
    let changed=Date.now(),painted=0,reloaded=false;
    while(true){
      checkCancelled();
      const part=await invoke('next');
      checkCancelled();
      if(!reloaded&&!sizes.audio&&!sizes.video&&part.error==='播放器已续播'){
        reloaded=true;
        await invoke('stop');
        await fromBeginning(duration);
        changed=Date.now();
        continue;
      }
      if(part.error)throw Error(part.error);
      if(!Number.isFinite(part.through)||part.through<0||part.through>duration+2||
          !Number.isInteger(part.tracks)||part.tracks<0||part.tracks>2||
          part.width&&![part.width,part.height].every(n=>Number.isInteger(n)&&n>0&&n<=16384))
        throw Error('分片信息异常');
      if(part.through&&part.width&&(part.width<width||part.height<height))
        throw Error('播放画质过低 · 请在播放器选择 '+Math.min(width,height)+'p 后重试');
      if(Date.now()-painted>900){
        painted=Date.now();
        const size=((sizes.video+sizes.audio)/1048576).toFixed(1);
        const percent=Math.min(99,Math.floor(100*part.through/duration))+'%';
        await show(percent,'正在保存原始分片 · '+(part.width?part.width+'×'+part.height+' · ':'')+
          size+' MiB · '+Math.floor(part.through)+' / '+duration+' 秒');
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
        const ack=await send({track,data,offset});
        if(!ack.ok||!(ack.written>offset))throw Error(ack.error||'分片写入失败');
        sizes[track]=ack.written;
        changed=Date.now();
      }else{
        if(Date.now()-changed>60000)throw Error('未收到新的原始分片 · '+part.tracks+' 条音画轨道');
        await wait(250);
      }
    }
    await show('…','正在校验分段并合并音画');
    status=await poll();
    while(status.stage==='downloading'){await wait(600);status=await poll();}
    if(status.stage!=='done')throw Error('未能确认保存结果');
    complete=true;
    await show('✓','视频已存入媒体库 · '+status.width+'×'+status.height,'#196958');
  }catch(error){
    const reason=error.message||'分段保存失败';
    await show('!',/^[\u4e00-\u9fff]/.test(reason)?reason:'分段保存已中止 · 请保持原页和媒体库打开','#a73734');
  }finally{
    if(started)await invoke('stop').catch(()=>{});
    if(changedMute){
      const current=await chrome.tabs.get(tabId).catch(()=>null);
      if(current?.mutedInfo?.extensionId===chrome.runtime.id)await chrome.tabs.update(tabId,{muted:false}).catch(()=>{});
    }
    if(job&&!complete)await send({abort:true}).catch(()=>{});
    segmentRuns.delete(tabId);
  }
}
