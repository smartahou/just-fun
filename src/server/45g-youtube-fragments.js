// Explicit local uploads of two original, unencrypted, fragmented tracks.
// Never accept a file path, network address, command option or session data.
function jfYoutubeFragmentPlan(input,id){
  if(!input||input.id!==id||!Number.isFinite(input.duration)||input.duration<=0||
      ![input.width,input.height].every(n=>Number.isInteger(n)&&n>0&&n<=16384)||
      ['title','author'].some(k=>input[k]!==undefined&&typeof input[k]!=='string')||
      Object.keys(input).some(k=>!['id','title','author','duration','width','height'].includes(k)))
    throw jfReaderError(400,'原始分段的视频信息不完整');
  return {fragments:true,video:true,width:input.width,height:input.height,duration:input.duration,
    title:jfVideoCaption(input.title,120),channel:jfVideoCaption(input.author,40)};
}

// Both tracks share a single job and byte budget. Only the server chooses
// the destination. Acknowledgements refer to the selected track's next byte.
function jfYoutubeReceiveFragments(tracks,progress,signal){
  return new Promise((resolve,reject)=>{
    let timer,holdLimit,busy=false,closed=false,checkAt=0;
    const cancel=()=>finish(new JfVideoImportError('原始分段接收超时，未保存'));
    function finish(error){
      if(closed)return;
      closed=true;
      clearTimeout(timer);
      clearTimeout(holdLimit);
      signal.removeEventListener('abort',cancel);
      jfYoutubeTransfers.delete(progress);
      if(error)reject(error);else resolve();
    }
    function arm(){
      clearTimeout(timer);
      timer=setTimeout(cancel,180000);
    }
    // A waiting player can renew the idle timer, but only media bytes can
    // begin another six-minute window. Neither extends the job's own signal.
    function armAfterWrite(){
      clearTimeout(holdLimit);
      holdLimit=setTimeout(cancel,360000);
      arm();
    }
    signal.addEventListener('abort',cancel,{once:true});
    jfYoutubeTransfers.set(progress,async row=>{
      if(busy||closed)throw jfReaderError(409,'当前分段尚未写完');
      const allowed=keys=>Object.keys(row).every(k=>k==='job'||keys.includes(k));
      if(Object.hasOwn(row,'hold')){
        if(row.hold!==true||!allowed(['hold','video','audio'])||
            ![row.video,row.audio].every(n=>Number.isSafeInteger(n)&&n>=0))
          throw jfReaderError(400,'分段等待信息无效');
        if(row.video!==tracks.video.size||row.audio!==tracks.audio.size)
          throw jfReaderError(409,'传输位置已改变');
        arm();
        return {ok:true,held:true};
      }
      busy=true;
      try{
        if(row.abort===true&&allowed(['abort'])){
          finish(new JfVideoImportError('原始分段传输已取消'));
          return {ok:true};
        }
        if(row.end===true){
          if(!allowed(['end','video','audio'])||!row.video||!row.audio||
              row.video!==tracks.video.size||row.audio!==tracks.audio.size)
            throw new JfVideoImportError('音画分段不完整，未保存');
          progress.total=progress.bytes;
          finish();
          return {ok:true};
        }
        if(!allowed(['track','offset','data'])||!['video','audio'].includes(row.track))
          throw new JfVideoImportError('原始分段轨道无效');
        const track=tracks[row.track];
        if(row.offset!==track.size)throw jfReaderError(409,'传输位置已改变');
        const data=typeof row.data==='string'&&row.data.length<=699052&&Buffer.from(row.data,'base64');
        if(!data?.length||data.length>524288||data.toString('base64')!==row.data)
          throw new JfVideoImportError('原始分段数据无效');
        if(progress.bytes+data.length>JF_DLP_MAX)throw new JfVideoImportError(jfDlpLimit);
        clearTimeout(timer);
        clearTimeout(holdLimit);
        if(progress.bytes>=checkAt){
          const volume=await fs.promises.statfs(CACHE_DIR).catch(()=>null);
          if(volume&&volume.bsize*volume.bavail<progress.bytes+data.length*2)
            throw Object.assign(Error(),{code:'ENOSPC'});
          checkAt=progress.bytes+16*1024*1024;
        }
        signal.throwIfAborted();
        await track.handle.writeFile(data);
        signal.throwIfAborted();
        progress.bytes+=data.length;
        track.size+=data.length;
        armAfterWrite();
        return {ok:true,written:track.size};
      }catch(error){
        if(error.status===409)throw error;
        finish(error);
        throw jfReaderError(400,'原始分段传输已中止');
      }finally{
        busy=false;
      }
    });
    progress.phase='fragments';
    armAfterWrite();
  });
}

// A WebM SeekHead includes copies of element IDs. Inspect actual EBML
// elements, not byte patterns that might also occur inside a track UID.
async function jfYoutubeWebmInit(track,header,invalid){
  let count=0;
  function element(pos,limit){
    function vint(id){
      const bytes=Math.clz32(header[pos])-23;
      if(bytes>(id?4:8)||pos+bytes>limit)invalid();
      let n=header[pos++]&(id?255:255>>bytes);
      for(let i=1;i<bytes;i++)n=n*256+header[pos++];
      return n;
    }
    if(++count>4096)invalid();
    const id=vint(true),size=vint(false);
    return {id,start:pos,end:pos+size};
  }
  function children(root){
    const nodes=[];
    if(root.end>header.length)invalid();
    for(let pos=root.start;pos<root.end;){
      const item=element(pos,root.end);
      if(item.end>root.end)invalid();
      nodes.push(item);
      pos=item.end;
    }
    return nodes;
  }
  const ebml=element(0,header.length);
  const doc=children(ebml).find(n=>n.id===0x4282);
  if(!doc||header.toString('latin1',doc.start,doc.end)!=='webm')invalid();
  const segment=element(ebml.end,header.length);
  if(segment.id!==0x18538067)invalid();
  const limit=Math.min(segment.end,header.length);
  let found=false,hasCues=false;
  for(let pos=segment.start;pos<limit;){
    const item=element(pos,limit);
    if(item.id===0x114d9b74){
      hasCues=children(item).some(entry=>entry.id===0x4dbb&&children(entry).some(field=>
        field.id===0x53ab&&field.end-field.start===4&&header.readUInt32BE(field.start)===0x1c53bb6b));
    }
    if(item.id===0x1f43b675&&found){
      // A player may omit the seek index from its playback data. For a
      // finite Segment with a Cues reference, check that every remaining
      // element is a complete Cluster before correcting the outer size.
      // Leave open-ended WebM untouched. No sample bytes are rewritten.
      const sizeAt=ebml.end+4,width=segment.start-sizeAt;
      const unknown=header[sizeAt]===(0x1ff>>width)&&header.subarray(sizeAt+1,segment.start).every(x=>x===255);
      if(!unknown&&segment.end>track.size){
        if(!hasCues||segment.end-track.size>16*1024*1024)invalid();
        await jfYoutubeWebmClusters(track,pos,invalid);
        const length=Buffer.alloc(width);
        let size=track.size-segment.start;
        for(let i=width-1;i>=0;i--){length[i]=size%256;size=Math.floor(size/256);}
        length[0]|=128>>(width-1);
        if((await track.handle.write(length,0,width,sizeAt)).bytesWritten!==width)invalid();
      }
      return 'matroska,webm';
    }
    if(item.id===0x1654ae6b){
      const tracks=children(item).filter(n=>n.id===0xae);
      if(found||tracks.length!==1||children(tracks[0]).some(n=>n.id===0x6d80||n.id===0x5035))invalid();
      found=true;
    }
    pos=item.end;
  }
  invalid();
}

// Jump over each payload by its declared length. A truncated cluster, a
// second init or an unknown-length cluster cannot prove a clean boundary.
async function jfYoutubeWebmClusters(track,offset,invalid){
  const buf=Buffer.alloc(12);
  for(let i=0;offset<track.size;i++){
    if(i>=16384)invalid();
    const {bytesRead}=await track.handle.read(buf,0,buf.length,offset);
    if(bytesRead<5||buf.readUInt32BE(0)!==0x1f43b675)invalid();
    const n=Math.clz32(buf[4])-23;
    if(n>8||bytesRead<4+n)invalid();
    let size=buf[4]&(255>>n);
    for(let j=1;j<n;j++)size=size*256+buf[4+j];
    if(!size||size===2**(7*n)-1||size>track.size-offset-4-n)invalid();
    offset+=4+n+size;
  }
}

// Inspect only the bounded initialization area, before any compressed
// samples. FFmpeg also receives a matching, local-only demuxer allowlist.
async function jfYoutubeFragmentFormat(track){
  const raw=Buffer.alloc(Math.min(track.size,1024*1024));
  const {bytesRead}=await track.handle.read(raw,0,raw.length,0);
  const header=raw.subarray(0,bytesRead);
  const invalid=()=>{throw new JfVideoImportError('原始分段缺少可用的未加密初始化信息');};
  if(header.length<32)invalid();
  if(header.readUInt32BE(0)===0x1a45dfa3)return jfYoutubeWebmInit(track,header,invalid);
  if(header.toString('latin1',4,8)!=='ftyp')invalid();
  let movie=false;
  for(let pos=0;pos+8<=header.length;){
    const size=header.readUInt32BE(pos),type=header.toString('latin1',pos+4,pos+8);
    if(size<8||type==='pssh')invalid();
    if(type==='moof'&&movie)return 'mov';
    if(pos+size>header.length)invalid();
    if(type==='moov'){
      const init=header.subarray(pos,pos+size).toString('latin1');
      if(movie||!init.includes('mvex')||/pssh|encv|enca|sinf|tenc|senc/.test(init))invalid();
      movie=true;
    }
    pos+=size;
  }
  invalid();
}

// Container duration alone can still match after an entire cluster was
// omitted. Inspect decode order for continuity and presentation time for
// coverage; reordered H.264 B-frames need not have monotone PTS.
async function jfYoutubeFragmentTimeline(track,kind,plan,signal){
  const video=kind==='video';
  let line='',bad=false,streams=0,count=0,start=Infinity,end=-Infinity;
  let prior,step=0,priorDuration=0;
  const value=(s,k)=>s.split('|').find(x=>x.startsWith(k+'='))?.slice(k.length+1);
  function inspect(s){
    if(!s||bad)return;
    if(s.startsWith('stream|')){
      streams++;
      const codec=value(s,'codec_name');
      if(value(s,'codec_type')!==kind||!(video?['h264','av1','vp9','hevc']:['aac','opus']).includes(codec))
        bad=true;
      return;
    }
    if(!s.startsWith('packet|'))return;
    const pts=Number(value(s,'pts_time')),dts=Number(value(s,'dts_time'));
    const duration=Number(value(s,'duration_time'));
    if(value(s,'stream_index')!=='0'||!Number.isFinite(pts)||!Number.isFinite(dts)||
        /Encryption|Encrypted/i.test(s)||value(s,'flags')?.includes('C'))bad=true;
    if(count++>0){
      const delta=dts-prior;
      if(delta<=0||delta>(priorDuration||step||0.1)+0.08)bad=true;
      step=delta;
    }
    prior=dts;
    priorDuration=Number.isFinite(duration)&&duration>0?duration:0;
    start=Math.min(start,pts);
    end=Math.max(end,pts+(priorDuration||step));
  }
  const onStdout=chunk=>{
    if(bad)return;
    const rows=(line+chunk).split('\n');
    line=rows.pop();
    if(line.length>16384)bad=true;
    for(const row of rows)inspect(row.trim());
  };
  const {stderr}=await runCommand('ffprobe',['-v','error',...track.options,
    '-show_packets','-show_entries','packet=stream_index,pts_time,dts_time,duration_time,flags:stream=codec_type,codec_name',
    '-of','compact',track.file],{signal,timeoutMs:300000,onStdout});
  inspect(line.trim());
  if(stderr.trim()||bad||streams!==1||!count||Math.abs(start)>0.15||
      Math.abs(end-plan.duration)>1.05)
    throw new JfVideoImportError((video?'视频':'音频')+'分段不完整或时间不连续，未保存');
  return end;
}

async function jfYoutubeSaveFragments(directory,plan,progress,signal){
  const tracks={video:{file:path.join(directory,'picture'),size:0},audio:{file:path.join(directory,'sound'),size:0}};
  const values=Object.values(tracks);
  try{
    for(const t of values)t.handle=await fs.promises.open(t.file,'wx+',0o600);
    Object.assign(progress,{width:plan.width,height:plan.height});
    await jfYoutubeReceiveFragments(tracks,progress,signal);
    progress.phase='verify';
    for(const t of values){
      const stat=await t.handle.stat();
      if(stat.size!==t.size||!stat.isFile())throw new JfVideoImportError('分段文件已变化，未保存');
      const format=await jfYoutubeFragmentFormat(t);
      t.options=['-protocol_whitelist','file','-format_whitelist',format];
    }
  }finally{
    await Promise.all(values.map(t=>t.handle?.close()));
  }
  try{
    const videoEnd=await jfYoutubeFragmentTimeline(tracks.video,'video',plan,signal);
    const audioEnd=await jfYoutubeFragmentTimeline(tracks.audio,'audio',plan,signal);
    if(Math.abs(videoEnd-audioEnd)>0.35)throw new JfVideoImportError('分段音画长度不一致，未保存');
    progress.phase='merge';
    await runCommand('ffmpeg',['-nostdin','-v','error','-xerror','-n',
      ...values.flatMap(t=>[...t.options,'-i',t.file]),'-map','0:v:0','-map','1:a:0',
      '-map_metadata','-1','-map_chapters','-1','-c','copy',path.join(directory,'video.mp4')],
      {signal,timeoutMs:600000});
    return plan;
  }catch(error){
    if(error instanceof JfVideoImportError)throw error;
    throw new JfVideoImportError('原始音画分段校验或合并失败，未保存');
  }
}
