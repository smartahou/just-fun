// Share the same single-video parser between the MV3 worker and action panel.
// Keep playlists, timestamps, share tokens and transient player URLs out of the queue.
const jfYouTubeHosts=['www.youtube.com','youtube.com','m.youtube.com','youtu.be',
  'www.youtube-nocookie.com','youtube-nocookie.com'];
function jfYouTubePage(raw){
  let page;
  try{page=new URL(raw);}catch{return null;}
  if(!jfYouTubeHosts.includes(page.hostname))return null;
  if(page.protocol!=='https:'||page.username||page.password||page.port)return {};
  const path=page.pathname;
  let id;
  if(page.hostname==='youtu.be')id=/^\/([^/]+)\/?$/.exec(path)?.[1];
  else if(page.hostname.endsWith('youtube-nocookie.com'))id=/^\/embed\/([^/]+)\/?$/.exec(path)?.[1];
  else if(/^\/watch\/?$/.test(path)){
    const videos=page.searchParams.getAll('v');
    if(videos.length===1)id=videos[0];
  }else id=/^\/(?:shorts|embed|live)\/([^/]+)\/?$/.exec(path)?.[1];
  if(!/^[\w-]{11}$/.test(id||''))return {};
  return {id:'yt-'+id,url:'https://www.youtube.com/watch?v='+id};
}

// Runs once in the active YouTube document if anonymous collection failed.
// Never inspect credentials or alter media URLs. A player can expose a
// complete file, separate tracks, or only an opaque playback stream.
function jfReadYouTubePlayer(expectedUrl,id,reportAd=false){
  if(location.href!==expectedUrl)return null;
  const root=document.querySelector('ytd-reel-video-renderer[is-active] .html5-video-player')||
    document.getElementById('movie_player');
  if(root?.classList.contains('ad-showing')||root?.classList.contains('ad-interrupting'))
    return reportAd&&location.pathname==='/watch'&&new URL(location.href).searchParams.get('v')===id?{ad:true}:null;
  const video=root?.querySelector('video.html5-main-video')||root?.querySelector('video');
  if(video?.mediaKeys)return null;
  const current=root?.getVideoData?.()?.video_id;
  if(current&&current!==id)return null;
  const initial=globalThis.ytInitialPlayerResponse;
  const live=root?.getPlayerResponse?.();
  const response=live?.videoDetails?live:initial;
  function eligible(r){
    const d=r?.videoDetails,s=r?.streamingData;
    return d?.videoId===id&&r.playabilityStatus?.status==='OK'&&s&&
      !d.isLive&&!d.isUpcoming&&!d.isPrivate&&!d.isPaid&&!d.isRental&&!d.isMembersOnly&&
      !s.drmFamilies?.length&&!s.licenseInfos?.length&&!r.playabilityStatus.desktopLegacyAgeGateReason;
  }
  if(!eligible(response))return null;
  const details=response.videoDetails,duration=Number(details.lengthSeconds);
  if(!(duration>0&&Number.isFinite(duration)))return null;
  // Some SPA navigations leave the initial data pointing to the previous
  // work. Only supplement a current, eligible response with a matching one.
  const lists=[response.streamingData];
  if(initial!==response&&eligible(initial)&&Number(initial.videoDetails.lengthSeconds)===duration)
    lists.push(initial.streamingData);
  const sources=[],seen=new Set();
  let listed=0,linked=0,sabr=false,width=0,height=0;
  for(const streams of lists){
    sabr||=!!streams.serverAbrStreamingUrl;
    for(const [rows,combined] of [[streams.formats,true],[streams.adaptiveFormats,false]]){
      if(!Array.isArray(rows))continue;
      for(const f of rows.slice(0,128)){
        if(!f||f.drmFamilies?.length||f.drmTrackType||f.type==='FORMAT_STREAM_TYPE_OTF'||f.targetDurationSec)continue;
        const edge=Math.min(Number(f.width),Number(f.height));
        if(edge>listed&&[f.width,f.height].every(n=>Number.isInteger(n)&&n>0&&n<=16384)){
          width=f.width;height=f.height;listed=edge;
        }
        if(typeof f.url!=='string'||!f.url||f.url.length>4096||f.signatureCipher||f.cipher||seen.has(f.url))continue;
        if(Number.isInteger(edge)&&edge>0&&edge<=16384)linked=Math.max(linked,edge);
        seen.add(f.url);
        sources.push({url:f.url,combined,mime:String(f.mimeType||'').split(';')[0],itag:Number(f.itag),
          width:Number(f.width),height:Number(f.height),fps:Number(f.fps)||0,
          bitrate:Number(f.bitrate)||0,primary:!!f.audioTrack?.audioIsDefault,language:String(f.audioTrack?.id||'').slice(0,96)});
      }
    }
  }
  if(video?.currentSrc?.startsWith('https:')&&video.currentSrc.length<=4096&&current===id&&
      video.videoWidth&&video.videoHeight&&!sources.some(s=>s.url===video.currentSrc))
    sources.push({url:video.currentSrc,mime:'video/mp4',width:video.videoWidth,height:video.videoHeight,
      combined:true,bitrate:0,fps:0});
  return {id,duration,listed,linked,sabr,width,height,position:video?.currentTime,title:String(details.title||'').slice(0,256),author:String(details.author||'').slice(0,100),sources};
}

// Normalize the untrusted MAIN-world response again in the worker. Do not
// infer a full video from a byte range, a manifest, or a different work.
function jfYouTubeStreams(data,id,allowAlternates=false){
  if(!data||data.id!==id||!Array.isArray(data.sources)||!Number.isFinite(data.duration)||data.duration<=0)return;
  const audio=[],video=[];
  for(const row of data.sources.slice(0,513)){
    if(typeof row?.url!=='string'||row.url.length>4096)continue;
    let u;
    try{u=new URL(row.url);}catch{continue;}
    const q=u.searchParams,length=q.get('clen');
    if(u.protocol!=='https:'||u.username||u.password||u.port||u.hash||
        !/^[a-z0-9-]+\.googlevideo\.com$/.test(u.hostname)||u.pathname!=='/videoplayback'||
        ['range','sq','rn','sabr','s','redirect_counter'].some(k=>q.has(k))||
        q.getAll('id').length!==1||!/^[\w.-]{1,512}$/.test(q.get('id'))||q.getAll('itag').length!==1||
        !/^\d{1,5}$/.test(q.get('itag'))||row.itag&&String(row.itag)!==q.get('itag')||
        q.has('expire')&&!(Number(q.get('expire'))>Date.now()/1000)||
        q.has('dur')&&!(Math.abs(Number(q.get('dur'))-data.duration)<=Math.max(2,data.duration*.01))||
        q.has('mime')&&(q.getAll('mime').length!==1||q.get('mime')!==row.mime)||
        length!==null&&(q.getAll('clen').length!==1||!/^\d+$/.test(length)||
          String(Number(length))!==length||Number(length)>8*1024**3))continue;
    const src={...row,key:q.get('id'),itag:q.get('itag')};
    if(row.mime==='audio/mp4'&&!row.combined)audio.push(src);
    if((row.mime==='video/mp4'||row.mime==='video/webm'&&!row.combined&&q.get('mime')===row.mime)&&
        [row.width,row.height].every(n=>Number.isInteger(n)&&n>0&&n<=16384))
      video.push(src);
  }
  audio.sort((a,b)=>Number(b.primary)-Number(a.primary)||b.bitrate-a.bitrate);
  video.sort((a,b)=>Math.min(b.width,b.height)-Math.min(a.width,a.height)||
    b.width*b.height-a.width*a.height||b.fps-a.fps||b.bitrate-a.bitrate);
  for(const row of video){
    const sound=!row.combined&&audio.find(track=>track.key===row.key&&track.itag!==row.itag);
    if(!row.combined&&!sound)continue;
    const plan={id,title:data.title,author:data.author,duration:data.duration,
      width:row.width,height:row.height,video:row.url,...(sound?{audio:sound.url}:{})};
    // Different encodes of the same track only. Do not silently change
    // resolution, frame rate, audio language or split vs. combined layout.
    const seen=new Set([row.itag,sound?.itag]);
    function alternatives(kind,first,rows){
      const urls=[];
      for(const other of rows){
        if(other.key!==first.key||seen.has(other.itag)||other.combined!==first.combined)continue;
        if(kind==='video'?(other.width!==first.width||other.height!==first.height||other.fps!==first.fps):
            (other.language!==first.language||other.primary!==first.primary))continue;
        seen.add(other.itag);
        urls.push(other.url);
        if(urls.length===2)break;
      }
      if(urls.length)plan[kind+'Alternates']=urls;
    }
    if(allowAlternates){
      alternatives('video',row,video);
      if(sound)alternatives('audio',sound,audio);
    }
    return plan;
  }
}

// Executed in the extension's ISOLATED world, in the original document.
// A normal CORS fetch, with no credentials, redirects or page-script bridge.
// Keep one stream and return at most 512 KiB for each acknowledged request.
async function jfYouTubeReadPart(expectedUrl,key,url){
  const cache=globalThis.jfYouTubeReaders??=new Map();
  const limit=524288;
  async function* read(signal){
    const response=await fetch(url,{signal,mode:'cors',credentials:'omit',redirect:'error',cache:'no-store'});
    const type=response.headers.get('content-type')?.split(';')[0].trim();
    const length=response.headers.get('content-length'),size=Number(length);
    const range=response.headers.get('content-range');
    // A CORS response can hide Content-Range. Require explicit proof that a
    // 206 covers the entire file. Only the local downloader can join ranges.
    if(response.status===206){
      const span=/^bytes 0-(\d+)\/(\d+)$/i.exec(range||'');
      if(!span||Number(span[1])!==size-1||Number(span[2])!==size)return {abort:true,status:206};
    }else if(response.status!==200)return {abort:true,status:response.status};
    else if(range!==null)throw Error();
    if(!response.body||!/^\d+$/.test(length)||
        !['video/mp4','video/webm','audio/mp4','application/octet-stream'].includes(type)||
        !Number.isSafeInteger(size)||size<=0||size>8*1024**3)throw Error();
    const reader=response.body.getReader();
    const block=new Uint8Array(limit);
    let used=0,received=0;
    while(true){
      const {value,done}=await reader.read();
      if(done)break;
      received+=value.length;
      if(received>size)throw Error();
      for(let start=0;start<value.length;){
        const n=Math.min(value.length-start,limit-used);
        block.set(value.subarray(start,start+n),used);
        used+=n;
        start+=n;
        if(used===limit){yield {size,data:await encode(block)};used=0;}
      }
    }
    if(received!==size)throw Error();
    if(used)yield {size,data:await encode(block.subarray(0,used))};
    return {size,end:true};
  }
  function encode(buffer){
    return new Promise((resolve,reject)=>{
      const reader=new FileReader();
      reader.onload=()=>resolve(reader.result.split(',')[1]);
      reader.onerror=reject;
      reader.readAsDataURL(new Blob([buffer]));
    });
  }
  if(url){
    const controller=new AbortController();
    cache.set(key,{controller,stream:read(controller.signal)});
  }
  const slot=cache.get(key);
  if(!slot)return;
  const close=()=>{
    clearTimeout(slot.timer);
    slot.controller.abort();
    cache.delete(key);
  };
  if(location.href!==expectedUrl||url===false)return close();
  clearTimeout(slot.timer);
  slot.timer=setTimeout(close,25000);
  try{
    const {value,done}=await slot.stream.next();
    if(done)close();
    if(location.href!==expectedUrl)return close();
    return value;
  }catch{close();}
}

function jfYouTubeQuality(data,plan){
  const edge=plan?Math.min(plan.width,plan.height):0;
  const listed=Number(data?.listed);
  if(!Number.isInteger(listed)||listed<=edge||listed>16384)return '';
  return listed+'p'+(data.linked<listed?(data.sabr?' 仅播放流':' 未提供文件地址'):' 缺少可配对的音画');
}

// Context menu check. The page only sees an ephemeral, non-sensitive result.
// Unlike an import this never reads a whole file or assumes it can be saved.
async function jfYouTubeCheckFiles(page,quality,tracks,notice){
  if(location.href!==page)return;
  const panel=document.createElement('div');
  panel.setAttribute('role','status');
  panel.style.cssText='position:fixed;bottom:28px;left:50%;transform:translateX(-50%);z-index:2147483647;'+
    'padding:12px 20px;border-radius:22px;background:#111e32ee;color:#f6faff;border:1px solid #bcd9ff70;'+
    'font:500 14px/1.6 system-ui,sans-serif;max-width:85vw;text-align:center;backdrop-filter:blur(14px);'+
    'box-shadow:0 6px 28px #0003;pointer-events:none';
  const box=panel.attachShadow({mode:'closed'});
  const label=document.createElement('span');
  box.append(label);
  function show(message){
    label.textContent=message;
    panel.setAttribute('aria-label',message);
  }
  show('Just Fun · 正在检查原文件');
  document.body.append(panel);
  const deadline=AbortSignal.timeout(20000);
  try{
    const lines=[];
    for(const {name,urls} of tracks){
      const results=[];
      let stop=false;
      for(const url of urls){
        if(location.href!==page||!panel.isConnected)return panel.remove();
        if(deadline.aborted){results.push('检查超时');stop=true;break;}
        const controller=new AbortController();
        const cancel=()=>controller.abort();
        deadline.addEventListener('abort',cancel,{once:true});
        try{
          const res=await fetch(url,{mode:'cors',credentials:'omit',redirect:'error',cache:'no-store',
            signal:controller.signal});
          const tag=new URL(url).searchParams.get('itag');
          if(![200,206].includes(res.status)){
            results.push(tag+' HTTP '+res.status);
            if([403,502,503,504].includes(res.status))continue;
            stop=true;break;
          }
          const type=res.headers.get('content-type')?.split(';')[0].trim();
          const length=res.headers.get('content-length'),size=Number(length);
          const range=res.headers.get('content-range');
          if(!/^\d+$/.test(length)||size<=0||size>8*1024**3||
              (res.status===206?range?.toLowerCase()!=='bytes 0-'+(size-1)+'/'+size:range!==null)){
            results.push(tag+' 未确认完整长度');
          }else if(!/^(?:video\/(?:mp4|webm)|audio\/mp4|application\/octet-stream)$/.test(type)){
            results.push(tag+' 格式不符');
          }else{
            const first=await res.body?.getReader().read();
            results.push(tag+' '+(first?.value?.length?'首段可读':'无数据'));
          }
          break;
        }catch{results.push(deadline.aborted?'检查超时':'未能读取');stop=true;break;}
        finally{controller.abort();deadline.removeEventListener('abort',cancel);}
      }
      lines.push(name+' '+results.join(' / '));
      if(stop)break;
    }
    if(location.href!==page)return panel.remove();
    show(['Just Fun',notice,quality,...lines].filter(Boolean).join(' · ')+
      (quality?'':' · 未找到完整音画地址'));
  }finally{setTimeout(()=>panel.remove(),18000);}
}
