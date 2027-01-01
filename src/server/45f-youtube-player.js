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
// Each response must start at the first unwritten byte of the same file.
// If the origin supplies a validator, require it on all subsequent responses.
function jfYoutubeRange(headers,previous){
  const range=/^bytes (\d+)-(\d+)\/(\d+)$/i.exec(headers['content-range']||'');
  const [start,end,total]=(range||[]).slice(1).map(Number);
  const validator=/^"[^"]+"$/.test(headers.etag)?headers.etag:headers['last-modified'];
  const count=(previous?.count||0)+1;
  if(![start,end,total].every(Number.isSafeInteger)||start!==(previous?.next||0)||
      end<start||end>=total||count>8192||
      headers['content-length']!==undefined&&Number(headers['content-length'])!==end-start+1||
      previous&&(previous.total!==total||previous.validator!==validator))
    throw new JfVideoImportError('视频分段不连续或文件已变化，未保存');
  return {next:end+1,total,validator,count};
}
function jfYoutubeHttpError(status){
  const title=({401:'YouTube 需要登录',403:'YouTube 拒绝了文件请求',404:'视频文件不存在',
    410:'视频链接已过期',416:'视频分段不可用',429:'YouTube 请求过于频繁，请稍后再试'})[status]||
    'YouTube 视频源暂不可用';
  return Object.assign(new JfVideoImportError(title+' · HTTP '+status),{httpStatus:status});
}

function jfYoutubePlan(input,id){
  if(!input||input.id!==id||!Number.isFinite(input.duration)||input.duration<=0||
      ![input.width,input.height].every(n=>Number.isInteger(n)&&n>0&&n<=16384)||
      Object.keys(input).some(k=>!['id','title','author','duration','width','height','video','audio','browser'].includes(k)))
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
  return {video,audio,browser:input.browser===true,width:input.width,height:input.height,duration:input.duration,
    title:jfVideoCaption(input.title,120),channel:jfVideoCaption(input.author,40)};
}

// An opted-in extension can pass bytes that the *same* public player is
// permitted to read through CORS. The server never exposes a source URL or
// upload path. The channel exists only while this one track is waiting.
const jfYoutubeTransfers=new WeakMap();
async function jfYoutubeChunk(row){
  const progress=jfVideoJobs.get(row?.job)?.progress;
  const put=jfYoutubeTransfers.get(progress);
  if(!put||row.track!==progress.browserTrack)
    throw jfReaderError(409,'当前视频任务未在等待此音轨或画面');
  return {ok:true,written:await put(row)};
}
function jfYoutubeReceive(progress,handle,track,last,signal,budget,original){
  return new Promise((resolve,reject)=>{
    const base=progress.bytes;
    let size=0,written=0,busy=false,timer;
    function finish(error){
      clearTimeout(timer);
      jfYoutubeTransfers.delete(progress);
      delete progress.browserTrack;
      progress.phase='download';
      if(error)reject(error);else resolve();
    }
    const arm=()=>{timer=setTimeout(()=>finish(original),35000);};
    progress.browserTrack=track.mime==='audio/mp4'?'audio':'video';
    jfYoutubeTransfers.set(progress,async row=>{
      if(busy||row.offset!==written)throw jfReaderError(409,'传输位置已改变');
      busy=true;
      clearTimeout(timer);
      try{
        signal.throwIfAborted();
        if(row.abort===true){
          const status=Number.isInteger(row.status)&&row.status>=100&&row.status<600?row.status:null;
          const local='HTTP '+original.httpStatus;
          const reason=status===original.httpStatus?'本机与原页 '+local:
            '本机 '+local+' · '+(status?'原页 HTTP '+status:'原页读取失败');
          const failure=new JfVideoImportError('未能取得完整视频 · '+reason);
          failure.httpStatus=status||original.httpStatus;
          return finish(failure);
        }
        if(!Number.isSafeInteger(row.size)||row.size<=0||track.length&&track.length!==row.size||
            size&&row.size!==size)throw new JfVideoImportError('浏览器返回的文件长度不符');
        if(!size){
          size=row.size;
          if(size>budget.left)throw new JfVideoImportError(jfDlpLimit);
          if(last)progress.total=base+size;
          const volume=await fs.promises.statfs(CACHE_DIR).catch(()=>null);
          if(volume&&volume.bsize*volume.bavail<size)throw Object.assign(Error(),{code:'ENOSPC'});
        }
        if(row.end===true){
          if(written!==size||row.data)throw new JfVideoImportError('视频下载不完整');
          return finish();
        }
        const data=typeof row.data==='string'&&row.data.length<=699052&&Buffer.from(row.data,'base64');
        if(!data?.length||data.length>524288||written+data.length>size||data.toString('base64')!==row.data)
          throw new JfVideoImportError('视频分块数据无效');
        await handle.writeFile(data);
        budget.left-=data.length;
        progress.bytes+=data.length;
        written+=data.length;
        busy=false;
        arm();
        return written;
      }catch(error){
        finish(error);
        throw jfReaderError(400,'当前文件传输已中止');
      }
    });
    arm();
  });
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
    const before=progress.bytes;
    try{
      await jfVideoDownload(track.url,handle,progress,signal,budget,{youtubeTrack:{...track,last}});
    }catch(error){
      // Never restart after any bytes, rate limits, auth challenges or bad ranges.
      if(!plan.browser||progress.bytes!==before||![403,502,503,504].includes(error.httpStatus))throw error;
      await jfYoutubeReceive(progress,handle,track,last,signal,budget,error);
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
