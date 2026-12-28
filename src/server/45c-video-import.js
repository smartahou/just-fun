// Public Douyin MP4s only. Keep signed URLs in the running task, never in
// the catalog, status responses, logs, or filenames.
const jfVideoJobs=new Map();
const JF_VIDEO_MAX=512*1024*1024;
// A nearly complete transfer can still reset. Leave room for a full retry
// at the same bitrate without increasing the maximum file on disk.
const JF_VIDEO_TRANSFER_MAX=2*JF_VIDEO_MAX;
class JfVideoImportError extends Error {}

function jfVideoId(id){
  if(typeof id!=='string'||!/^\d{1,24}$/.test(id))throw jfReaderError(400,'抖音作品编号无效');
  return id;
}
function jfVideoImported(id){
  const marker='[dy-'+jfVideoId(id)+'].mp4';
  return catalog.items.some(item=>item.douyinId===id||String(item.originalName||'').endsWith(marker));
}
function jfVideoCdn(raw,base){
  const url=jfWebUrl(raw,base);
  if(url.protocol!=='https:'||!/(?:^|\.)douyinvod\.com$/.test(url.hostname))
    throw jfReaderError(403,'仅支持抖音公开视频直链');
  return url;
}
function jfVideoCaption(value,limit){
  if(typeof value!=='string'||/(?:https?:|www\.|cookie|authorization|signature|token\s*=)/i.test(value))return '';
  const text=value.replace(/\[dy-\d+\]/gi,'').replace(/[\x00-\x1f\x7f\\/:*?"<>|\u202a-\u202e\u2066-\u2069]/g,' ')
    .replace(/\s+/g,' ').trim().replace(/^\.+/,'');
  return Array.from(text).slice(0,limit).join('').trim();
}

// Read just the BMFF headers and a bounded movie index. Never hand an
// external URL to ffprobe/ffmpeg. Reject audio-only, encrypted, externally
// referenced and fragmented tracks; these are not standalone MP4 downloads.
async function jfVideoCheckMp4(handle,length){
  const check=ok=>{if(!ok)throw new JfVideoImportError('视频不完整或不是独立的 MP4 文件');};
  async function read(pos,count){
    const buffer=Buffer.alloc(count);
    let at=0;
    while(at<count){
      const {bytesRead}=await handle.read(buffer,at,count-at,pos+at);
      check(bytesRead>0);at+=bytesRead;
    }
    return buffer;
  }
  let count=0;
  function header(bytes,remaining){
    check(++count<=4096&&bytes.length>=8);
    const size=bytes.readUInt32BE(0),start=size===1?16:8;
    check(bytes.length>=start);
    const end=size===1?Number(bytes.readBigUInt64BE(8)):size||remaining;
    check(end>=start&&end<=remaining);
    return {type:bytes.toString('latin1',4,8),start,end};
  }
  function boxes(bytes,offset=0){
    const result=[];
    while(offset<bytes.length){
      const {type,start,end}=header(bytes.subarray(offset),bytes.length-offset);
      result.push({type,body:bytes.subarray(offset+start,offset+end)});
      offset+=end;
    }
    return result;
  }
  function child(list,type,min=0){
    const body=list.find(box=>box.type===type)?.body;
    check(body&&body.length>=min);
    return body;
  }
  const ranges=[];
  let movie,mediaBytes=0;
  for(let at=0;at<length;){
    const {type,start,end}=header(await read(at,Math.min(16,length-at)),length-at);
    if(!at){
      check(type==='ftyp'&&end-start>=8&&end-start<=256);
      const brand=(await read(start,4)).toString('latin1');
      check(/^(?:iso[m2-9]|mp4[12]|avc1|M4V |MSNV)$/.test(brand));
    }else if(type==='moov'){
      check(!movie&&end-start<=16*1024*1024);
      movie=boxes(await read(at+start,end-start));
    }else if(type==='mdat'){
      check(end>start&&ranges.length<16);
      ranges.push([at+start,at+end]);mediaBytes+=end-start;
    }else check(type!=='moof'&&type!=='ftyp');
    at+=end;
  }
  check(movie&&mediaBytes>0);
  let video=false;
  for(const track of movie.filter(box=>box.type==='trak')){
    const mdia=boxes(child(boxes(track.body),'mdia'));
    const minf=boxes(child(mdia,'minf'));
    const refs=boxes(child(boxes(child(minf,'dinf')),'dref',8),8);
    check(refs.length&&refs.every(r=>r.type==='url '&&r.body.length===4&&(r.body[3]&1)));
    const table=boxes(child(minf,'stbl'));
    const entries=boxes(child(table,'stsd',8),8);
    check(entries.every(box=>!['encv','enca'].includes(box.type)));
    if(child(mdia,'hdlr',12).toString('latin1',8,12)!=='vide')continue;
    check(entries.length&&entries.every(({type,body})=>
      ['avc1','avc3','hvc1','hev1','vp09','av01','mp4v'].includes(type)&&
      body.length>=78&&body.readUInt16BE(24)>0&&body.readUInt16BE(26)>0));
    const sizes=child(table,'stsz',12);
    const fixed=sizes.readUInt32BE(4),samples=sizes.readUInt32BE(8);
    check(samples>0&&samples<=2000000&&(fixed||sizes.length>=12+samples*4));
    let total=fixed*samples;
    if(!fixed)for(let i=0;i<samples;i++)total+=sizes.readUInt32BE(12+4*i);
    check(total>0&&total<=mediaBytes);
    const wide=table.some(box=>box.type==='co64');
    const offsets=child(table,wide?'co64':'stco',8);
    const chunks=offsets.readUInt32BE(4);
    check(chunks>0&&chunks<=samples&&offsets.length>=8+chunks*(wide?8:4));
    for(let i=0;i<chunks;i++){
      const pos=wide?Number(offsets.readBigUInt64BE(8+i*8)):offsets.readUInt32BE(8+i*4);
      check(ranges.some(([lo,hi])=>pos>=lo&&pos<hi));
    }
    video=true;
  }
  check(video);
}

async function jfVideoDownload(url,handle,progress,signal,budget){
  function checkSize(fileBytes,transferLeft){
    if(!Number.isSafeInteger(fileBytes)||fileBytes<0)throw new JfVideoImportError('视频长度无效');
    if(fileBytes>JF_VIDEO_MAX)throw new JfVideoImportError('单个视频超过 512 MiB');
    if(transferLeft<0)throw new JfVideoImportError('视频累计下载量超过 1024 MiB');
  }
  for(let hop=0;hop<=4;hop++){
    signal.throwIfAborted();
    let firstResponse,timedOut=false;
    const response=await new Promise((resolve,reject)=>{
      const req=require('node:https').get(url,{
        agent:false,lookup:jfWebLookup,signal,rejectUnauthorized:true,
        headers:{Accept:'video/mp4, application/octet-stream','Accept-Encoding':'identity','User-Agent':'Just-Fun/1.0'}
      },resolve);
      const timeout=()=>{
        if(timedOut)return;
        timedOut=true;
        const error=new JfVideoImportError('视频下载超时，请重试');
        req.destroy(error);
        reject(error);
      };
      req.once('error',reject);
      // Socket inactivity alone does not cover DNS or the initial connection.
      // Bound this hop so a silent host cannot consume all fallback time.
      firstResponse=setTimeout(timeout,20000);
      req.setTimeout(20000,timeout);
    }).finally(()=>clearTimeout(firstResponse));
    try{
      const {statusCode:status,headers}=response;
      if([301,302,303,307,308].includes(status)&&headers.location){
        url=jfVideoCdn(headers.location,url);
        continue;
      }
      if(status!==200||headers['content-range'])throw new JfVideoImportError('直链失效或作品未开放下载');
      const type=(headers['content-type']||'').split(';')[0].trim().toLowerCase();
      if(!['video/mp4','application/octet-stream'].includes(type)||
         (headers['content-encoding']||'identity').toLowerCase()!=='identity')
        throw new JfVideoImportError('直链没有返回 MP4 视频');
      const size=Number(headers['content-length']||0);
      checkSize(size,budget.left-size);
      for await(const chunk of response){
        signal.throwIfAborted();
        if(size&&!progress.total){
          // Keep the stream's error handler attached during the volume
          // check. Reserve the remaining bytes of the other active job.
          const volume=await fs.promises.statfs(CACHE_DIR).catch(()=>null);
          if(volume&&volume.bsize>0&&volume.bavail>=0){
            let free=volume.bsize*volume.bavail;
            for(const {progress:other} of jfVideoJobs.values()){
              if(other!==progress&&other.stage==='downloading')free-=Math.max(0,other.total-other.bytes);
            }
            if(size>free)throw Object.assign(new Error('Insufficient disk space'),{code:'ENOSPC'});
          }
          progress.total=size;
        }
        budget.left-=chunk.length;
        checkSize(progress.bytes+chunk.length,budget.left);
        let at=0;
        while(at<chunk.length){
          const {bytesWritten}=await handle.write(chunk,at,chunk.length-at,progress.bytes);
          if(!bytesWritten)throw new JfVideoImportError('写入媒体库失败');
          at+=bytesWritten;progress.bytes+=bytesWritten;
        }
      }
      if(response.complete===false||!progress.bytes||(size&&progress.bytes!==size))
        throw new JfVideoImportError('视频下载不完整');
      await jfVideoCheckMp4(handle,progress.bytes);
      return;
    }catch(error){
      if(signal.aborted)throw signal.reason;
      if(timedOut)throw new JfVideoImportError('视频下载超时，请重试');
      if(error.code==='ECONNRESET'||error.code==='ERR_STREAM_PREMATURE_CLOSE')
        throw new JfVideoImportError('视频下载中断，请重试');
      throw error;
    }finally{response.destroy();}
  }
  throw new JfVideoImportError('视频直链跳转次数过多');
}

function jfVideoPublish(tmp,stat,{id,author,title}){
  if(jfVideoImported(id))return true;
  const suffix=' [dy-'+id+'].mp4';
  const base=Array.from((author?author+' - ':'')+title);
  while(Buffer.byteLength(base.join('')+suffix)>240)base.pop();
  const name=safeOriginalFilename(base.join('')+suffix);
  const item=jfScannedMedia(name,'',stat);
  // A subsequent library rename can replace originalName in original-name
  // mode. Retain the stable work ID without retaining its download URL.
  item.douyinId=id;item.creator=author;item.title=title;
  // Hash imports stage under an opaque name, even if interrupted before the
  // normal pending journal is written. Never replace a file at the destination.
  if(HASH_ENABLED)item.managedName='import-'+crypto.randomBytes(16).toString('hex')+'.mp4';
  const file=path.join(targetDir,item.managedName);
  try{fs.linkSync(tmp,file);}
  catch(error){
    if(error.code==='EEXIST')throw new JfVideoImportError('同名文件已存在，已停止导入');
    throw new JfVideoImportError('媒体库不支持安全写入，请检查磁盘格式与权限');
  }
  try{jfCommitMediaImports([{item,file,stat,fresh:true}]);}
  catch{
    // A failed final Hash save still has a recoverable on-disk journal.
    // Only unwind a failed *first* save and only remove our own link.
    if(!catalog.items.includes(item)){
      const current=fs.lstatSync(file);
      if(current.dev===stat.dev&&current.ino===stat.ino)fs.unlinkSync(file);
    }
    throw new JfVideoImportError('媒体库索引保存失败，请检查磁盘空间');
  }
  setImmediate(()=>scanAll('视频已导入').catch(()=>{}));
  return false;
}

async function jfVideoRun(task,sources,progress){
  const signal=AbortSignal.timeout(600000),budget={left:JF_VIDEO_TRANSFER_MAX};
  const tmp=path.join(CACHE_DIR,'.video-'+crypto.randomBytes(16).toString('hex')+'.part');
  let handle,owned;
  try{
    const cache=await fs.promises.lstat(CACHE_DIR);
    if(!cache.isDirectory()||cache.isSymbolicLink())throw new JfVideoImportError('媒体库缓存目录不可用');
    handle=await fs.promises.open(tmp,'wx+',0o600);
    owned=await handle.stat();
    // Test no-replace publication on this volume before consuming bandwidth.
    // An unsafe replace or partial copy must never be a fallback.
    const probe=tmp+'.check';
    try{fs.linkSync(tmp,probe);}
    catch{throw new JfVideoImportError('无法创建硬链接，请检查媒体库磁盘格式与权限');}
    fs.unlinkSync(probe);
    for(let i=0;i<sources.length;i++){
      progress.bytes=progress.total=0;
      try{await jfVideoDownload(sources[i],handle,progress,signal,budget);break;}
      catch(error){
        if(signal.aborted||budget.left<=0||i+1===sources.length||error.code==='ENOSPC')throw error;
        await handle.truncate(0);
      }
    }
    await handle.sync();
    await handle.close();handle=null;
    signal.throwIfAborted();
    const stat=fs.lstatSync(tmp);
    if(!stat.isFile()||stat.dev!==owned.dev||stat.ino!==owned.ino||stat.size!==progress.bytes)
      throw new JfVideoImportError('临时文件已变化，已停止导入');
    if(jfVideoPublish(tmp,stat,task))progress.existing=true;
    progress.total=progress.bytes;
  }finally{
    if(handle)await handle.close().catch(()=>{});
    if(owned)try{
      const current=fs.lstatSync(tmp);
      if(current.dev===owned.dev&&current.ino===owned.ino)fs.unlinkSync(tmp);
    }catch{}
  }
}

function jfVideoImportStatus(job){
  const progress=jfVideoJobs.get(job)?.progress;
  if(!progress)throw jfReaderError(404,'找不到视频导入任务');
  return {ok:true,...progress};
}
function jfVideoImport(body){
  const id=jfVideoId(body?.id);
  const page=jfWebUrl(body.url);
  if(page.protocol!=='https:'||!['www.douyin.com','douyin.com'].includes(page.hostname)||
      page.pathname.replace(/\/$/,'')!=='/video/'+id)throw jfReaderError(400,'抖音作品链接与编号不匹配');
  if(jfVideoImported(id))return {ok:true,existing:true};
  let running=0;
  for(const [job,state] of jfVideoJobs){
    if(state.progress.stage!=='downloading')continue;
    if(state.id===id)return {ok:true,job};
    running++;
  }
  if(running>=2)throw jfReaderError(429,'正在导入其他视频，请稍后再试');
  if(!Array.isArray(body.urls)||!body.urls.length||body.urls.length>6)
    throw jfReaderError(400,'需要 1 至 6 条公开视频直链');
  const sources=Array.from(new Set(body.urls)).map(raw=>jfVideoCdn(raw));
  const task={id,author:jfVideoCaption(body.author,40),title:jfVideoCaption(body.title,88)||'抖音视频'};
  const job=crypto.randomBytes(12).toString('hex');
  const progress={stage:'downloading',bytes:0,total:0};
  jfVideoJobs.set(job,{id,progress});
  jfVideoRun(task,sources,progress).then(()=>{progress.stage='done';},error=>{
    progress.stage='failed';
    progress.error=error instanceof JfVideoImportError?error.message:
      error.code==='ENOSPC'?'媒体库磁盘空间不足':
      error.name==='TimeoutError'||error.name==='AbortError'?'视频下载超时':'无法下载视频，请检查网络与直链';
  }).finally(()=>setTimeout(()=>jfVideoJobs.delete(job),600000).unref());
  return {ok:true,job};
}
