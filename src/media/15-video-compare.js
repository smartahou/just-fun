
// On-demand, local file comparison. No work on catalog scans, no frame cache
// on disk, no writes to source files or to the media catalog.
let jfCompareQuickJobs=0, jfCompareVerifying=false;
const jfCompareFormats='mov,matroska,avi,asf,flv,rm,mpegts,mpeg';
function jfCompareError(message,status=400){
  return Object.assign(new Error(message),{status});
}

function jfCompareFile(item,revision){
  if(!item||item.state!=='ready'||itemMediaKind(item)!=='video')
    throw jfCompareError('请重新选择本地视频',404);
  if(jfHlsIsPlaylist(item))throw jfCompareError('暂不支持分段播放列表，请选择单个视频文件');
  let file,stat;
  try{
    file=verifyIndexedMediaSource(item,{strictMedia:true});
    stat=fs.lstatSync(file);
  }catch{throw jfCompareError('文件不可用或已更改，请刷新媒体库',409);}
  const stamp=[stat.size,stat.mtimeMs,stat.ctimeMs,stat.ino].join('/');
  if(revision!==undefined&&stamp!==revision)throw jfCompareError('文件已变化，请重新打开对比',409);
  return {item,file,stamp,size:stat.size};
}

function jfCompareInput(file){
  return ['-protocol_whitelist','file','-format_whitelist',jfCompareFormats,'-i',file];
}

// Pipe binary PNGs and consume packet checksums incrementally. A disconnected
// client also cancels the current child, including a long whole-movie read.
function jfCompareRun(signal,command,args,timeout,limit,onChunk){
  signal.throwIfAborted();
  return new Promise((resolve,reject)=>{
    const child=spawn(command,args,{windowsHide:true,stdio:['ignore','pipe','ignore']});
    activeMediaChildren.add(child);
    let failure,size=0;
    const chunks=[];
    function stop(error){
      if(failure)return;
      failure=error;
      child.kill('SIGKILL');
    }
    const abort=()=>stop(new Error('已停止对比'));
    signal.addEventListener('abort',abort,{once:true});
    const timer=setTimeout(()=>stop(jfCompareError('读取视频超时，请重试',504)),timeout);
    child.on('error',()=>stop(jfCompareError('无法启动 '+command,503)));
    child.stdout.on('error',()=>stop(jfCompareError('读取视频失败',422)));
    child.stdout.on('data',chunk=>{
      if(failure)return;
      if(onChunk){
        try{onChunk(chunk);}catch(error){stop(error);}
      }else if((size+=chunk.length)>limit){
        stop(jfCompareError('媒体分析结果过大',413));
      }else chunks.push(chunk);
    });
    child.once('close',code=>{
      signal.removeEventListener('abort',abort);
      clearTimeout(timer);
      activeMediaChildren.delete(child);
      if(failure)reject(failure);
      else if(code!==0)reject(jfCompareError(command+' 无法完整读取此视频',422));
      else resolve(onChunk?null:Buffer.concat(chunks));
    });
  });
}

function jfCompareRate(raw){
  const [n,d=1]=String(raw||'').split('/').map(Number);
  return n>0&&d>0?n/d:0;
}
async function jfCompareInspect(source,signal){
  if(!HAS_FFPROBE)throw jfCompareError('需要安装 FFprobe 才能读取视频参数',503);
  const data=await jfCompareRun(signal,'ffprobe',['-v','error','-of','json','-show_entries',
    'format=duration,format_name:chapter=id:stream=index,codec_type,codec_name,profile,width,height,avg_frame_rate,r_frame_rate,duration,bit_rate,pix_fmt,bits_per_raw_sample,color_transfer,color_primaries,color_space,color_range,sample_aspect_ratio,channels,channel_layout,sample_rate:stream_tags=language,title,BPS,BPS-eng:stream_disposition=attached_pic,default,forced,comment,hearing_impaired:stream_side_data=rotation,side_data_type',
    ...jfCompareInput(source.file)],20000,4*1024*1024);
  const {streams=[],format={},chapters=[]}=JSON.parse(data.toString('utf8'));
  const videos=streams.filter(s=>s.codec_type==='video'&&!s.disposition?.attached_pic);
  const v=videos[0];
  if(!v?.width||!v.height)throw jfCompareError('未找到可对比的画面',422);
  const text=value=>String(value||'').trim().slice(0,160);
  const rate=s=>Number(s.bit_rate)||Number(s.tags?.BPS)||Number(s.tags?.['BPS-eng'])||0;
  const track=s=>({
    codec:text(s.codec_name),profile:text(s.profile),rate:rate(s),
    language:text(s.tags?.language),title:text(s.tags?.title),
    channels:text(s.channel_layout)||(s.channels?s.channels+' 声道':''),
    sampleRate:Number(s.sample_rate)||0,default:!!s.disposition?.default,forced:!!s.disposition?.forced,
    comment:!!s.disposition?.comment,hearingImpaired:!!s.disposition?.hearing_impaired
  });
  const audio=streams.filter(s=>s.codec_type==='audio').map(track);
  const subtitles=streams.filter(s=>s.codec_type==='subtitle').map(track);
  const side=v.side_data_list||[];
  const pix=text(v.pix_fmt);
  const depth=Number(v.bits_per_raw_sample)||Number(pix.match(/(?:p|gray|gbr|a|p0)(9|10|12|14|16)(?:le|be)?$/)?.[1])||
    (/^(yuvj?\d+p|nv12|nv21|rgb24|bgr24|gray|gbrp)$/.test(pix)?8:0);
  return {
    revision:source.stamp,size:source.size,container:text(source.item.originalExt).slice(1).toUpperCase(),
    duration:Number(v.duration)||Number(format.duration)||0,chapters:chapters.length,
    other:streams.length-1-audio.length-subtitles.length,
    video:{
      codec:text(v.codec_name),profile:text(v.profile),rate:rate(v),width:v.width,height:v.height,
      fps:jfCompareRate(v.avg_frame_rate)||jfCompareRate(v.r_frame_rate),
      rotation:Number(side.find(s=>s.rotation!=null)?.rotation)||0,sar:text(v.sample_aspect_ratio),
      pix,depth,transfer:text(v.color_transfer),primaries:text(v.color_primaries),
      matrix:text(v.color_space),range:text(v.color_range),
      dolby:side.some(s=>/DOVI/i.test(s.side_data_type))
    },audio,subtitles
  };
}

async function jfCompareFrame(source,time,signal){
  if(!Number.isFinite(time)||time<0||time>604800)throw jfCompareError('取帧时间无效');
  const frame=await jfCompareRun(signal,'ffmpeg',[
    '-nostdin','-v','error','-threads','2','-ss',time.toFixed(6),...jfCompareInput(source.file),
    '-map','0:V:0','-frames:v','1','-filter_threads','1',
    '-vf',"scale=w='min(iw,if(gte(iw,ih),3840,2160))':h='min(ih,if(gte(iw,ih),2160,3840))':force_original_aspect_ratio=decrease:flags=lanczos",
    '-pix_fmt','rgb24','-c:v','png','-compression_level','2','-threads','1','-f','image2pipe','pipe:1'
  ],30000,28*1024*1024);
  if(frame.length<24)throw jfCompareError('该时间没有可用画面，请换一个位置',422);
  return frame;
}

// framehash with stream copy hashes compressed packets, without decoding or
// re-encoding. Preserve packet boundaries and codec setup. Keep timing separate
// so a remux with a different time base can still have identical picture data.
async function jfComparePackets(source,signal,progress){
  const tracks=[];
  let buffer='',lastUpdate=0;
  const invalid=()=>jfCompareError('轨道校验不完整，无法判断是否相同',422);
  function header(line){
    const hit=/^#(tb|media_type|codec_id|extradata)\s+(\d+)[:,]\s*(.+)$/.exec(line);
    if(!hit)return;
    const [,type,id,value]=hit;
    const track=tracks[id]??={bytes:0,count:0,start:Infinity,end:-Infinity,
      payload:crypto.createHash('sha256'),timing:crypto.createHash('sha256')};
    if(type==='tb')track.unit=jfCompareRate(value);
    if(type==='media_type')track.kind=value.trim();
    if(type==='codec_id'||type==='extradata')track.payload.update(type+'='+value.replace(/\s/g,'')+'\n');
  }
  function consume(line){
    if(line.startsWith('#'))return header(line);
    if(!line.trim())return;
    const [id,,pts,duration,size,digest]=line.split(',',6).map(x=>x.trim());
    const track=tracks[id];
    if(!track?.unit||!Number.isSafeInteger(+size)||!/^[a-f0-9]{64}$/i.test(digest||''))throw invalid();
    track.count++;
    track.bytes+=Number(size);
    track.payload.update(size+':'+digest+'\n');
    const t=Number(pts)*track.unit,len=Number(duration)*track.unit;
    if(!Number.isFinite(t)||!Number.isFinite(len))throw invalid();
    track.timing.update(Math.round(t*1000)+'/'+Math.round(len*1000)+'\n');
    track.start=Math.min(track.start,t);
    track.end=Math.max(track.end,t+len);
    if(id==='0' && Date.now()-lastUpdate>300){
      lastUpdate=Date.now();
      progress(track.end-track.start);
    }
  }
  await jfCompareRun(signal,'ffmpeg',['-nostdin','-v','error','-xerror',...jfCompareInput(source.file),
    '-map','0:V:0','-map','0:a?','-map','0:s?','-c','copy','-f','framehash','-hash','sha256','pipe:1'
  ],2*60*60*1000,0,chunk=>{
    const lines=(buffer+chunk.toString('ascii')).split('\n');
    buffer=lines.pop();
    if(buffer.length>65536)throw invalid();
    for(const line of lines)consume(line);
  });
  if(buffer)consume(buffer);
  if(tracks[0]?.kind!=='video'||!tracks[0].bytes)throw invalid();
  return tracks.map(track=>({
    kind:track.kind,bytes:track.bytes,packets:track.count,
    seconds:track.count?track.end-track.start:0,
    payload:track.payload.digest('hex'),timing:track.timing.digest('hex')
  }));
}

async function jfVideoCompareRequest(req,res){
  const controller=new AbortController();
  res.once('close',()=>controller.abort());
  const signal=controller.signal;
  const write=data=>{if(!res.destroyed)res.write(JSON.stringify(data)+'\n');};
  let held='';
  try{
    const {action,keys,revisions,time}=await parseBody(req)||{};
    const count=action==='frame'?1:2;
    if(!['inspect','verify','frame'].includes(action)||!Array.isArray(keys)||keys.length!==count||
        keys.some(key=>typeof key!=='string'||!/^[a-f0-9]{16}$/.test(key))||new Set(keys).size!==count)
      throw jfCompareError('请选择两部不同的视频');
    if(action!=='inspect'&&(!Array.isArray(revisions)||revisions.length!==count||
       revisions.some(s=>typeof s!=='string')))throw jfCompareError('请重新打开对比');
    if(action!=='inspect'&&!HAS_FFMPEG)throw jfCompareError('需要安装 FFmpeg',503);
    const files=jfCatalogFindBatch(keys,()=>true).map((item,i)=>jfCompareFile(item,revisions?.[i]));
    const check=source=>jfCompareFile(source.item,source.stamp);
    if(action==='verify'){
      if(jfCompareVerifying)throw jfCompareError('已有影片正在核对，请稍后再试',429);
      jfCompareVerifying=true;
      held='verify';
      res.writeHead(200,{'Content-Type':'application/x-ndjson; charset=utf-8','Cache-Control':'no-store'});
      const results=[];
      for(const [index,file] of files.entries()){
        write({index,seconds:0});
        results.push(await jfComparePackets(file,signal,seconds=>write({index,seconds})));
      }
      files.forEach(check);
      write({results});
      res.end();
    }else{
      if(jfCompareQuickJobs+count>4)throw jfCompareError('正在读取画面，请稍后再试',429);
      jfCompareQuickJobs+=count;
      held=count;
      if(action==='inspect'){
        const items=await Promise.all(files.map(file=>jfCompareInspect(file,signal)));
        files.forEach(check);
        sendJson(res,{ok:true,items});
      }else{
        const frame=await jfCompareFrame(files[0],time,signal);
        check(files[0]);
        res.writeHead(200,{'Content-Type':'image/png','Content-Length':frame.length,'Cache-Control':'no-store'});
        res.end(frame);
      }
    }
  }catch(error){
    controller.abort();
    if(!res.destroyed){
      const payload={ok:false,error:error.status?error.message:'无法读取影片，请检查文件后重试'};
      if(res.headersSent){write(payload);res.end();}
      else sendJson(res,payload,error.status||422);
    }
  }finally{
    if(held==='verify')jfCompareVerifying=false;
    else if(held)jfCompareQuickJobs-=held;
  }
}
