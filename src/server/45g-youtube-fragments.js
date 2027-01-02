// Explicit local uploads of two original, unencrypted, fragmented tracks.
// Never accept a file path, network address, command option or session data.
function jfYoutubeFragmentPlan(input,id){
  if(!input||input.id!==id||!Number.isFinite(input.duration)||input.duration<=0||
      ![input.width,input.height].every(n=>Number.isInteger(n)&&n>0&&n<=16384)||
      ['title','author'].some(k=>input[k]!==undefined&&typeof input[k]!=='string')||
      input.resume!==undefined&&input.resume!==true||
      Object.keys(input).some(k=>!['id','title','author','duration','width','height','resume'].includes(k)))
    throw jfReaderError(400,'原始分段的视频信息不完整');
  return {fragments:true,video:true,id,resume:input.resume===true,width:input.width,height:input.height,duration:input.duration,
    title:jfVideoCaption(input.title,120),channel:jfVideoCaption(input.author,40)};
}

// A checkpoint contains compressed tracks only. Its key binds the library,
// work and rendition, never a URL, title, credential or user-supplied path.
const jfYoutubeResumeRoot=path.join(CACHE_DIR,'.yt-resume');
const jfYoutubeActivePrefixes=new Set();
const jfYoutubeTail=32768;
let jfYoutubeSweep=Promise.resolve();
function jfYoutubeJoinFailure(){
  return new JfVideoImportError('原始音画与断点不匹配，请从头重试');
}
async function jfYoutubeDiscardPrefix(dir){
  // Only remove files with known names, never recurse into a replaced tree.
  if(!(await fs.promises.lstat(dir)).isDirectory())return;
  for(const name of ['picture','sound','state.json','state.tmp']){
    await fs.promises.unlink(path.join(dir,name)).catch(error=>{if(error.code!=='ENOENT')throw error;});
  }
  await fs.promises.rmdir(dir);
}
async function jfYoutubePrefixInfo(dir,key){
  const file=path.join(dir,'state.json');
  const stat=await fs.promises.lstat(file);
  if(!stat.isFile()||stat.nlink!==1||stat.size>2048)return;
  const row=JSON.parse(await fs.promises.readFile(file,'utf8'));
  const age=Date.now()-row.saved;
  if(row.key!==key||!Number.isFinite(age)||age<0||age>=86400000||
      !Number.isFinite(row.through)||row.through<20)return;
  for(const t of [row.video,row.audio]){
    if(!Number.isSafeInteger(t?.size)||t.size<65536||!/^[a-f0-9]{64}$/.test(t.hash))return;
  }
  return row;
}
// Serialize *metadata* operations, never the actual transfers. The idle
// budget is shared by all renditions, including after a server restart.
function jfYoutubeSweepCheckpoints(acquire,release){
  const task=jfYoutubeSweep.then(async()=>{
    if(release)jfYoutubeActivePrefixes.delete(release);
    if(!(await fs.promises.lstat(CACHE_DIR)).isDirectory())throw Error();
    if(acquire)await fs.promises.mkdir(jfYoutubeResumeRoot,{mode:0o700}).catch(e=>{if(e.code!=='EEXIST')throw e;});
    const root=await fs.promises.lstat(jfYoutubeResumeRoot).catch(e=>{if(e.code!=='ENOENT')throw e;});
    if(!root)return;
    if(!root.isDirectory())throw Error();
    const entries=[];
    for(const child of await fs.promises.readdir(jfYoutubeResumeRoot,{withFileTypes:true})){
      if(!child.isDirectory()||!/^[a-f0-9]{64}$/.test(child.name)||jfYoutubeActivePrefixes.has(child.name))continue;
      const dir=path.join(jfYoutubeResumeRoot,child.name);
      const info=await jfYoutubePrefixInfo(dir,child.name).catch(()=>null);
      if(info)entries.push({dir,info});
      else await jfYoutubeDiscardPrefix(dir).catch(()=>{});
    }
    let count=0,remaining=JF_DLP_MAX,prior;
    for(const {dir,info} of entries.sort((a,b)=>b.info.saved-a.info.saved)){
      const size=info.audio.size+info.video.size;
      if(count>=2||size>remaining){
        await jfYoutubeDiscardPrefix(dir).catch(()=>{});
        continue;
      }
      count++;
      remaining-=size;
      if(info.key===(acquire||release))prior=info;
    }
    if(acquire)jfYoutubeActivePrefixes.add(acquire);
    return prior;
  });
  jfYoutubeSweep=task.catch(()=>{});
  return task;
}
async function jfYoutubeOpenPrefix(track,info,signal){
  const before=await fs.promises.lstat(track.file);
  if(!before.isFile()||before.nlink!==1||before.size<info.size)throw jfYoutubeJoinFailure();
  track.handle=await fs.promises.open(track.file,'r+');
  const opened=await track.handle.stat();
  if(opened.dev!==before.dev||opened.ino!==before.ino||opened.nlink!==1)throw jfYoutubeJoinFailure();
  track.size=info.size;
  const initSize=await jfYoutubeFragmentFormat(track,true);
  if(initSize+jfYoutubeTail>track.size)throw jfYoutubeJoinFailure();
  const init=Buffer.alloc(initSize),tail=Buffer.alloc(jfYoutubeTail);
  if((await track.handle.read(init,0,init.length,0)).bytesRead!==init.length||
      (await track.handle.read(tail,0,tail.length,track.size-tail.length)).bytesRead!==tail.length)
    throw jfYoutubeJoinFailure();
  // Validate all retained bytes, not just the join point. Reuse the rolling
  // hash for a second pause. Ignore uncommitted bytes from a crashed retry.
  const block=Buffer.alloc(1024*1024);
  for(let at=0;at<track.size;){
    signal.throwIfAborted();
    const {bytesRead}=await track.handle.read(block,0,Math.min(block.length,track.size-at),at);
    if(!bytesRead)throw jfYoutubeJoinFailure();
    track.hash.update(block.subarray(0,bytesRead));
    at+=bytesRead;
  }
  if(track.hash.copy().digest('hex')!==info.hash)throw jfYoutubeJoinFailure();
  if(opened.size>track.size)await track.handle.truncate(track.size);
  track.join={init,tail,carry:Buffer.alloc(0),matched:false};
}
// Require byte-identical initialization AND a 32 KiB match at the exact
// end of this track. Search across arbitrary message boundaries. A repeated
// match is ambiguous, even on a later message, so never publish that input.
function jfYoutubeMatchPrefix(track,data){
  const join=track.join;
  const header=Math.max(0,Math.min(data.length,join.init.length-track.received));
  if(header&&!data.subarray(0,header).equals(join.init.subarray(track.received,track.received+header)))
    throw jfYoutubeJoinFailure();
  const input=data.subarray(header);
  const offset=join.carry.length;
  const window=offset?Buffer.concat([join.carry,input]):input;
  const pos=window.indexOf(join.tail);
  join.carry=Buffer.from(window.subarray(1-jfYoutubeTail));
  if(pos<0)return join.matched?input:input.subarray(0,0);
  if(join.matched||window.indexOf(join.tail,pos+1)>=0)throw jfYoutubeJoinFailure();
  join.matched=true;
  return input.subarray(pos+jfYoutubeTail-offset);
}
async function jfYoutubeKeepPrefix(cache,tracks){
  const row={key:cache.key,through:cache.through,saved:Date.now()};
  if(row.through<20||row.through<=(cache.prior?.through||0)||
      Object.values(tracks).some(t=>t.size<65536||t.join&&!t.join.matched))return !!cache.prior;
  for(const [kind,t] of Object.entries(tracks)){
    if(!t.join&&(await jfYoutubeFragmentFormat(t,true))+jfYoutubeTail>t.size)return false;
    await t.handle.sync();
    row[kind]={size:t.size,hash:t.hash.copy().digest('hex')};
  }
  const temp=path.join(cache.dir,'state.tmp');
  await fs.promises.writeFile(temp,JSON.stringify(row),{flag:'wx',mode:0o600});
  await fs.promises.rename(temp,path.join(cache.dir,'state.json'));
  cache.prior=row;
  return true;
}

// Both tracks share a single job and byte budget. Only the server chooses
// the destination. Acknowledgements refer to the selected track's next byte.
function jfYoutubeReceiveFragments(tracks,progress,signal,cache){
  return new Promise((resolve,reject)=>{
    let timer,holdLimit,busy=false,closed=false,checkAt=0;
    const cancel=()=>{
      if(cache)cache.keep=true;
      if(!busy)finish(new JfVideoImportError('原始分段接收超时，未保存'));
    };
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
        if(row.video!==tracks.video.received||row.audio!==tracks.audio.received)
          throw jfReaderError(409,'传输位置已改变');
        arm();
        return {ok:true,held:true};
      }
      busy=true;
      try{
        if(row.abort===true&&(allowed(['abort'])||cache&&row.keep===true&&allowed(['abort','keep']))){
          if(cache)cache.keep=row.keep===true;
          finish(new JfVideoImportError('原始分段传输已取消'));
          return {ok:true};
        }
        if(row.end===true){
          if(!allowed(['end','video','audio'])||!row.video||!row.audio||
              row.video!==tracks.video.received||row.audio!==tracks.audio.received)
            throw new JfVideoImportError('音画分段不完整，未保存');
          if(Object.values(tracks).some(t=>t.join&&!t.join.matched))throw jfYoutubeJoinFailure();
          progress.total=progress.bytes=tracks.audio.size+tracks.video.size;
          finish();
          return {ok:true};
        }
        if(!allowed(cache?['track','offset','data','through']:['track','offset','data'])||
            !['video','audio'].includes(row.track))
          throw new JfVideoImportError('原始分段轨道无效');
        const track=tracks[row.track];
        if(row.offset!==track.received)throw jfReaderError(409,'传输位置已改变');
        if(row.through!==undefined&&(!Number.isFinite(row.through)||
            row.through<cache.through||row.through>cache.duration+2))
          throw new JfVideoImportError('原始分段进度无效');
        const data=typeof row.data==='string'&&row.data.length<=699052&&Buffer.from(row.data,'base64');
        if(!data?.length||data.length>524288||data.toString('base64')!==row.data)
          throw new JfVideoImportError('原始分段数据无效');
        if(progress.bytes+data.length>JF_DLP_MAX)throw new JfVideoImportError(jfDlpLimit);
        clearTimeout(timer);
        clearTimeout(holdLimit);
        // Offsets on the wire always start at zero. Disk offsets include
        // any saved prefix and exclude all replayed initialization/overlap.
        const append=track.join?jfYoutubeMatchPrefix(track,data):data;
        const stored=tracks.audio.size+tracks.video.size;
        if(stored+append.length>JF_DLP_MAX)throw new JfVideoImportError(jfDlpLimit);
        if(stored>=checkAt){
          const volume=await fs.promises.statfs(CACHE_DIR).catch(()=>null);
          if(volume&&volume.bsize*volume.bavail<stored+append.length*2)
            throw Object.assign(Error(),{code:'ENOSPC'});
          checkAt=stored+16*1024*1024;
        }
        signal.throwIfAborted();
        for(let at=0;at<append.length;){
          const {bytesWritten}=await track.handle.write(append,at,append.length-at,track.size+at);
          if(!bytesWritten)throw new JfVideoImportError('分段文件写入失败');
          at+=bytesWritten;
        }
        signal.throwIfAborted();
        progress.bytes+=data.length;
        track.size+=append.length;
        track.received+=data.length;
        if(cache){
          track.hash.update(append);
          cache.through=row.through??cache.through;
          // Also survive sudden service exit. Commit a small manifest at
          // the first eligible point and then at most twice a minute.
          // The tracks stay in place; neither is recopied or rehashed.
          if(cache.through>=20&&cache.through>(cache.prior?.through||0)&&
              (!cache.checkpointAt||Date.now()-cache.checkpointAt>=30000)&&
              tracks.video.size>=65536&&tracks.audio.size>=65536&&
              Object.values(tracks).every(t=>!t.join||t.join.matched)){
            cache.checkpointAt=Date.now();
            await jfYoutubeKeepPrefix(cache,tracks).catch(()=>{});
            signal.throwIfAborted();
          }
        }
        armAfterWrite();
        // Replayed overlap is acknowledged on the wire, but it does not
        // count as new media on disk or advance the joint saved clock.
        return {ok:true,written:track.received,...(track.join?{
          stored:tracks.audio.size+tracks.video.size,
          joined:tracks.audio.join.matched&&tracks.video.join.matched
        }:{})};
      }catch(error){
        if(error.status===409)throw error;
        finish(error);
        throw jfReaderError(400,error instanceof JfVideoImportError?error.message:'原始分段传输已中止');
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
async function jfYoutubeWebmInit(track,header,invalid,prefixOnly){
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
      if(prefixOnly)return pos;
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
async function jfYoutubeFragmentFormat(track,prefixOnly=false){
  const raw=Buffer.alloc(Math.min(track.size,1024*1024));
  const {bytesRead}=await track.handle.read(raw,0,raw.length,0);
  const header=raw.subarray(0,bytesRead);
  const invalid=()=>{throw new JfVideoImportError('原始分段缺少可用的未加密初始化信息');};
  if(header.length<32)invalid();
  if(header.readUInt32BE(0)===0x1a45dfa3)return jfYoutubeWebmInit(track,header,invalid,prefixOnly);
  if(header.toString('latin1',4,8)!=='ftyp')invalid();
  let movie=0;
  for(let pos=0;pos+8<=header.length;){
    const size=header.readUInt32BE(pos),type=header.toString('latin1',pos+4,pos+8);
    if(size<8||type==='pssh')invalid();
    // A DASH fragment may have its own styp/sidx before moof. Those
    // boxes describe the selected position and are not initialization.
    if(type==='moof'&&movie)return prefixOnly?movie:'mov';
    if(pos+size>header.length)invalid();
    if(type==='moov'){
      const init=header.subarray(pos,pos+size).toString('latin1');
      if(movie||!init.includes('mvex')||/pssh|encv|enca|sinf|tenc|senc/.test(init))invalid();
      movie=pos+size;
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
  let cache;
  if(plan.resume){
    const key=crypto.createHash('sha256').update(JSON.stringify([
      catalog.libraryId,plan.id,plan.width,plan.height,plan.duration
    ])).digest('hex');
    const prior=await jfYoutubeSweepCheckpoints(key);
    cache={key,dir:path.join(jfYoutubeResumeRoot,key),duration:plan.duration,through:0,prior};
  }
  const track=name=>({file:path.join(cache?.dir||directory,name),size:0,received:0});
  const tracks={video:track('picture'),audio:track('sound')};
  const values=Object.values(tracks);
  const close=async()=>{
    for(const t of values){
      await t.handle?.close();
      t.handle=null;
    }
  };
  let owned=false;
  try{
    if(cache?.prior){
      owned=true;
      try{
        const prior=cache.prior;
        if(prior.through>plan.duration+2)throw jfYoutubeJoinFailure();
        await fs.promises.unlink(path.join(cache.dir,'state.tmp')).catch(e=>{if(e.code!=='ENOENT')throw e;});
        for(const [kind,t] of Object.entries(tracks)){
          t.hash=crypto.createHash('sha256');
          await jfYoutubeOpenPrefix(t,prior[kind],signal);
        }
        progress.resume={from:Math.floor(prior.through)-12,through:prior.through,
          bytes:prior.video.size+prior.audio.size};
      }catch{
        // No player bytes have been requested yet. A stale or modified file
        // is safe to discard here and begin a completely new transfer.
        await close();
        await jfYoutubeDiscardPrefix(cache.dir);
        owned=false;
        cache.prior=null;
        signal.throwIfAborted();
      }
    }
    if(!cache?.prior){
      if(cache){
        await fs.promises.mkdir(cache.dir,{mode:0o700});
        owned=true;
      }
      for(const t of values){
        t.size=0;
        if(cache){t.hash=crypto.createHash('sha256');t.join=null;}
        t.handle=await fs.promises.open(t.file,'wx+',0o600);
      }
    }
    Object.assign(progress,{width:plan.width,height:plan.height});
    signal.throwIfAborted();
    try{
      await jfYoutubeReceiveFragments(tracks,progress,signal,cache);
    }catch(error){
      if(cache?.keep&&await jfYoutubeKeepPrefix(cache,tracks).catch(()=>!!cache.prior)){
        for(const [kind,t] of Object.entries(tracks)){
          if(t.size>cache.prior[kind].size)await t.handle.truncate(cache.prior[kind].size);
        }
        progress.kept=true;
      }
      throw error;
    }
    progress.phase='verify';
    for(const t of values){
      const stat=await t.handle.stat();
      if(stat.size!==t.size||!stat.isFile())throw new JfVideoImportError('分段文件已变化，未保存');
      const format=await jfYoutubeFragmentFormat(t);
      t.options=['-protocol_whitelist','file','-format_whitelist',format];
    }
    await close();
    return await jfYoutubeMuxFragments(directory,tracks,plan,progress,signal);
  }finally{
    await close().catch(()=>{});
    if(cache){
      if(owned&&!progress.kept)await jfYoutubeDiscardPrefix(cache.dir).catch(()=>{});
      const retained=await jfYoutubeSweepCheckpoints(null,cache.key).catch(()=>null);
      if(!retained)delete progress.kept;
    }
  }
}
async function jfYoutubeMuxFragments(directory,tracks,plan,progress,signal){
  const values=Object.values(tracks);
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
