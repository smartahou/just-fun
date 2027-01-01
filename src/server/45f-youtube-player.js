// Short-lived fallback for complete public files exposed by the active player.
// Keep the original HTTPS URLs intact. Validate every redirect just as strictly.
function jfYoutubeTrackURL(url,track){
  const q=url.searchParams;
  const same=(key,value)=>q.getAll(key).length===1&&q.get(key)===value;
  if(url.protocol!=='https:'||!/^[a-z0-9-]+\.googlevideo\.com$/.test(url.hostname)||
      url.pathname!=='/videoplayback'||!same('id',track.key)||!same('itag',track.itag)||
      !/^[\w.-]{1,512}$/.test(track.key)||!/^\d{1,5}$/.test(track.itag)||
      q.has('mime')&&!same('mime',track.mime)||q.has('clen')&&!same('clen',String(track.length))||
      q.has('expire')&&!(Number(q.get('expire'))>Date.now()/1000)||
      ['range','sq','rn','sabr','s','redirect_counter'].some(key=>q.has(key)))
    throw jfReaderError(400,'当前视频没有可用的完整媒体地址');
  return url;
}
function jfYoutubePlan(input,id){
  if(!input||input.id!==id||!Number.isFinite(input.duration)||input.duration<=0||
      ![input.width,input.height].every(n=>Number.isInteger(n)&&n>0&&n<=16384)||
      Object.keys(input).some(k=>!['id','title','author','duration','width','height','video','audio'].includes(k)))
    throw jfReaderError(400,'当前视频信息不完整');
  function track(raw,kind){
    const url=jfWebUrl(raw),q=url.searchParams;
    const mime=kind==='video'&&q.get('mime')==='video/webm'?'video/webm':kind+'/mp4';
    const part={mime,key:q.get('id')||'',itag:q.get('itag')||'',length:Number(q.get('clen')||0)};
    if(!Number.isSafeInteger(part.length)||part.length<0||part.length>JF_DLP_MAX||
        q.has('dur')&&!(Math.abs(Number(q.get('dur'))-input.duration)<=Math.max(2,input.duration*.01)))
      throw jfReaderError(400,'音视频长度不符');
    jfYoutubeTrackURL(url,part);
    return {...part,url};
  }
  const video=track(input.video,'video');
  const audio=input.audio===undefined?null:track(input.audio,'audio');
  if(video.mime==='video/webm'&&!audio)throw jfReaderError(400,'视频缺少音轨');
  if(audio&&(audio.key!==video.key||audio.itag===video.itag))
    throw jfReaderError(400,'音轨与视频不匹配');
  return {video,audio,width:input.width,height:input.height,duration:input.duration,
    title:jfVideoCaption(input.title,120),channel:jfVideoCaption(input.author,40)};
}

async function jfYoutubeSaveTracks(directory,task,progress){
  const plan=task.player,signal=AbortSignal.timeout(2*60*60*1000);
  const budget={left:JF_DLP_MAX},file=path.join(directory,'video.mp4');
  const total=plan.video.length+(plan.audio?.length||0);
  if(total>JF_DLP_MAX)throw new JfVideoImportError(jfDlpLimit);
  Object.assign(progress,{phase:'download',width:plan.width,height:plan.height,
    total:plan.video.length&&(!plan.audio||plan.audio.length)?total:0});
  const volume=await fs.promises.statfs(directory).catch(()=>null);
  if(volume&&volume.bsize*volume.bavail<total*(plan.audio?2:1))
    throw new JfVideoImportError('媒体库空间不足以下载并合并音画');
  async function save(track,name,last=true){
    const handle=await fs.promises.open(name,'wx+',0o600);
    try{
      await jfVideoDownload(track.url,handle,progress,signal,budget,{youtubeTrack:{...track,last}});
    }finally{await handle.close();}
  }
  if(plan.audio){
    const webm=plan.video.mime==='video/webm';
    const picture=path.join(directory,webm?'picture.webm':'picture.mp4'),audio=path.join(directory,'sound.m4a');
    await save(plan.video,picture,false);
    await save(plan.audio,audio);
    progress.phase='merge';
    const local=(name,format)=>['-protocol_whitelist','file','-format_whitelist',format,'-i',name];
    await runCommand('ffmpeg',['-nostdin','-v','error','-n',
      ...local(picture,webm?'matroska,webm':'mov'),...local(audio,'mov'),
      '-map','0:v:0','-map','1:a:0','-map_metadata','-1','-c','copy',file],
      {signal,timeoutMs:600000}).catch(()=>{throw new JfVideoImportError('音画合并失败，未保存');});
  }else await save(plan.video,file);
  // The regular publication path measures MP4 dimensions and both durations.
  return plan;
}
