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
function jfReadYouTubePlayer(expectedUrl,id){
  if(location.href!==expectedUrl)return null;
  const root=document.querySelector('ytd-reel-video-renderer[is-active] .html5-video-player')||
    document.getElementById('movie_player');
  if(root?.classList.contains('ad-showing')||root?.classList.contains('ad-interrupting'))return null;
  const video=root?.querySelector('video.html5-main-video')||root?.querySelector('video');
  if(video?.mediaKeys)return null;
  const current=root?.getVideoData?.()?.video_id;
  if(current&&current!==id)return null;
  let response=root?.getPlayerResponse?.();
  if(!response?.videoDetails)response=window.ytInitialPlayerResponse;
  const details=response?.videoDetails,streams=response?.streamingData;
  if(details?.videoId!==id||response.playabilityStatus?.status!=='OK'||!streams||
      details.isLive||details.isUpcoming||details.isPrivate||details.isPaid||details.isRental||details.isMembersOnly||
      streams.drmFamilies?.length||streams.licenseInfos?.length||response.playabilityStatus.desktopLegacyAgeGateReason)
    return null;
  const duration=Number(details.lengthSeconds);
  if(!(duration>0&&Number.isFinite(duration)))return null;
  const sources=[];
  for(const [rows,combined] of [[streams.formats,true],[streams.adaptiveFormats,false]]){
    if(!Array.isArray(rows))continue;
    for(const f of rows.slice(0,128)){
      if(typeof f?.url!=='string'||f.url.length>4096||f.signatureCipher||f.cipher||
          f.drmFamilies?.length||f.drmTrackType||f.type==='FORMAT_STREAM_TYPE_OTF'||f.targetDurationSec)continue;
      sources.push({url:f.url,combined,mime:String(f.mimeType||'').split(';')[0],itag:Number(f.itag),
        width:Number(f.width),height:Number(f.height),fps:Number(f.fps)||0,
        bitrate:Number(f.bitrate)||0,primary:!!f.audioTrack?.audioIsDefault});
    }
  }
  if(video?.currentSrc?.startsWith('https:')&&video.currentSrc.length<=4096&&current===id&&
      video.videoWidth&&video.videoHeight&&!sources.some(s=>s.url===video.currentSrc))
    sources.push({url:video.currentSrc,mime:'video/mp4',width:video.videoWidth,height:video.videoHeight,
      combined:true,bitrate:0,fps:0});
  return {id,duration,title:String(details.title||'').slice(0,256),author:String(details.author||'').slice(0,100),sources};
}

// Normalize the untrusted MAIN-world response again in the worker. Do not
// infer a full video from a byte range, a manifest, or a different work.
function jfYouTubeStreams(data,id){
  if(!data||data.id!==id||!Array.isArray(data.sources)||!Number.isFinite(data.duration)||data.duration<=0)return;
  const audio=[],video=[];
  for(const row of data.sources.slice(0,257)){
    if(typeof row?.url!=='string'||row.url.length>4096)continue;
    let u;
    try{u=new URL(row.url);}catch{continue;}
    const q=u.searchParams;
    if(u.protocol!=='https:'||u.username||u.password||u.port||u.hash||
        !/^[a-z0-9-]+\.googlevideo\.com$/.test(u.hostname)||u.pathname!=='/videoplayback'||
        ['range','sq','rn','sabr','s','redirect_counter'].some(k=>q.has(k))||
        q.getAll('id').length!==1||!/^[\w.-]{1,512}$/.test(q.get('id'))||q.getAll('itag').length!==1||
        !/^\d{1,5}$/.test(q.get('itag'))||row.itag&&String(row.itag)!==q.get('itag')||
        q.has('expire')&&!(Number(q.get('expire'))>Date.now()/1000)||
        q.has('dur')&&!(Math.abs(Number(q.get('dur'))-data.duration)<=Math.max(2,data.duration*.01))||
        q.has('mime')&&q.get('mime')!==row.mime)continue;
    const src={...row,key:q.get('id')};
    if(row.mime==='audio/mp4'&&!row.combined)audio.push(src);
    if((row.mime==='video/mp4'||row.mime==='video/webm'&&!row.combined&&q.get('mime')===row.mime)&&
        [row.width,row.height].every(n=>Number.isInteger(n)&&n>0&&n<=16384))
      video.push(src);
  }
  audio.sort((a,b)=>Number(b.primary)-Number(a.primary)||b.bitrate-a.bitrate);
  video.sort((a,b)=>Math.min(b.width,b.height)-Math.min(a.width,a.height)||
    b.width*b.height-a.width*a.height||b.fps-a.fps||b.bitrate-a.bitrate);
  for(const row of video){
    const sound=!row.combined&&audio.find(track=>track.key===row.key);
    if(!row.combined&&!sound)continue;
    return {id,title:data.title,author:data.author,duration:data.duration,
      width:row.width,height:row.height,video:row.url,...(sound?{audio:sound.url}:{})};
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
    const size=Number(response.headers.get('content-length'));
    if(response.status!==200)return {abort:true,status:response.status};
    if(!response.body||response.headers.has('content-range')||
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
