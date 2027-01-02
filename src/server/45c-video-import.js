// Shared jobs and publication. Keep signed URLs in the running task, never in
// the catalog, status responses, logs, or filenames.
const jfVideoJobs=new Map();
const JF_VIDEO_MAX=512*1024*1024;
// A nearly complete transfer can still reset. Leave room for a full retry
// at the same resolution without increasing the maximum file on disk.
const JF_VIDEO_TRANSFER_MAX=2*JF_VIDEO_MAX;
class JfVideoImportError extends Error {}

// Keep numeric Douyin IDs compatible with previous extensions. Each video
// in an X post has its own media ID, independent of position in the post.
function jfVideoSource(id){
  if(typeof id==='string'){
    if(/^\d{1,24}$/.test(id))return {field:'douyinId',marker:'[dy-'+id+'].mp4'};
    const x=/^x-(\d{1,24})-(\d{1,24})$/.exec(id);
    if(x)return {field:'xVideoId',marker:'['+id+'].mp4',postId:x[1],mediaId:x[2]};
    const yt=/^yt-([\w-]{11})$/.exec(id);
    if(yt)return {field:'youtubeId',marker:'['+id+'].mp4',extractor:'youtube',site:'YouTube',work:yt[1],
      page:'https://www.youtube.com/watch?v='+yt[1]};
    const bili=/^bili-(BV[A-Za-z0-9]{10}|av[1-9]\d{0,15})-p([1-9]\d{0,3})$/.exec(id);
    if(bili)return {field:'bilibiliId',marker:'['+id+'].mp4',extractor:'BiliBili',site:'B 站',
      work:bili[1],part:bili[2],page:'https://www.bilibili.com/video/'+bili[1]+'/'+(bili[2]==='1'?'':'?p='+bili[2])};
  }
  throw jfReaderError(400,'视频作品编号无效');
}
function jfVideoLookup(id){
  const {field,marker}=jfVideoSource(id);
  let existing=false,width=0,height=0;
  for(const item of catalog.items){
    if(item[field]!==id&&!String(item.originalName||'').endsWith(marker))continue;
    existing=true;
    const w=item.width,h=item.height;
    if(!Number.isSafeInteger(w)||!Number.isSafeInteger(h)||w<=0||h<=0)continue;
    const edge=Math.min(w,h),best=Math.min(width,height);
    if(edge>best||edge===best&&w*h>width*height){width=w;height=h;}
  }
  return {existing,width,height};
}
function jfVideoImported(id){
  return jfVideoLookup(id).existing;
}
function jfVideoTarget({width=0,height=0,qualityShortEdge=0}){
  if(![width,height,qualityShortEdge].every(n=>Number.isInteger(n)&&n>=0&&n<=16384))
    throw jfReaderError(400,'视频目标分辨率无效');
  return width&&height?{width,height}:{qualityShortEdge};
}
// Short-edge labels work for both orientations. Some encoders advertise
// padded frame sizes (e.g. 1088 instead of 1080). Apply the same tolerance
// at import and at lookup so a valid file won't be downloaded repeatedly.
function jfVideoMeets({width,height},target){
  const min=n=>n-Math.min(8,Math.floor(n/100));
  const edge=Math.min(width,height);
  if(!target.width||!target.height)return edge>=min(target.qualityShortEdge||0);
  return edge>=min(Math.min(target.width,target.height))&&width*height>=min(target.width)*min(target.height);
}
function jfVideoImproves(known,target){
  if(!known.width||!known.height)return false;
  const before=Math.min(known.width,known.height),pixels=known.width*known.height;
  if(!target.width||!target.height)return target.qualityShortEdge>before;
  const after=Math.min(target.width,target.height),next=target.width*target.height;
  return after>=before&&next>=pixels&&(after>before||next>pixels);
}
function jfVideoCdn(raw,source,base){
  const url=jfWebUrl(raw,base);
  if(source.youtubeTrack)return jfYoutubeTrackURL(url,source.youtubeTrack);
  if(source.mediaId){
    // Check the path on every hop as well as the exact origin. The CDN
    // also hosts playlist fragments, previews and unrelated attachments.
    const match=/^\/(?:ext_tw_video|amplify_video)\/(\d{1,24})\/(?:pu\/)?vid\/(?:[a-zA-Z][\w.-]{0,31}\/)?(?:\d{1,5}x\d{1,5}\/)?[\w.-]+\.mp4$/i.exec(url.pathname);
    if(url.origin!=='https://video.twimg.com'||match?.[1]!==source.mediaId)
      throw jfReaderError(403,'仅支持与当前 X 视频匹配的公开 MP4 直链');
  }else if(url.protocol!=='https:'||!/(?:^|\.)douyinvod\.com$/.test(url.hostname))
    throw jfReaderError(403,'仅支持抖音公开视频直链');
  return url;
}
function jfVideoCaption(value,limit){
  if(typeof value!=='string'||/(?:https?:|www\.|cookie|authorization|signature|token\s*=)/i.test(value))return '';
  const text=value.replace(/\[(?:dy-\d+|x-\d+-\d+|yt-[\w-]{11}|bili-BV[A-Za-z0-9]{10}-p\d{1,4})\]/gi,'').replace(/[\x00-\x1f\x7f\\/:*?"<>|\u202a-\u202e\u2066-\u2069]/g,' ')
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
  let video;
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
    // Match probeVideo's first video stream, not a larger secondary track.
    // Continue validating all tracks, including later encrypted entries.
    if(!video)video={width:entries[0].body.readUInt16BE(24),height:entries[0].body.readUInt16BE(26)};
  }
  check(video);
  return video;
}

// A browser may be using the Windows user's local HTTP proxy while
// node:https goes direct. Read only Proxy* settings for X and YouTube.
// Never accept a proxy endpoint from an import, a redirect or page data.
function jfVideoProxySettings(raw,host='video.twimg.com'){
  const settings={};
  for(const line of raw.split(/\r?\n/)){
    const row=/^\s*(ProxyEnable|ProxyOverride|ProxyServer)\s+REG_(?:DWORD|SZ)\s+(.+?)\s*$/i.exec(line);
    if(row)settings[row[1].toLowerCase()]=row[2];
  }
  if(Number(settings.proxyenable)!==1||!settings.proxyserver)return null;
  for(let rule of (settings.proxyoverride||'').toLowerCase().split(';')){
    rule=rule.trim().replace(/^https:\/\//,'').replace(/:443$/,'');
    if(!rule||!/^[a-z0-9.*?-]+$/.test(rule))continue;
    const pattern=rule.replace(/\./g,'\\.').replace(/\*+/g,'.*').replace(/\?/g,'.');
    if(new RegExp('^'+pattern+'$').test(host))return null;
  }
  let value=settings.proxyserver;
  if(value.includes('='))value=/(?:^|;)\s*https\s*=\s*([^;]+)/i.exec(value)?.[1]||'';
  const proxy=/^(?:http:\/\/)?(127\.0\.0\.1|localhost|\[::1\]):(\d{1,5})$/i.exec(value.trim());
  if(!proxy||Number(proxy[2])<1||Number(proxy[2])>65535)return null;
  return {host:proxy[1]==='[::1]'?'::1':'127.0.0.1',port:Number(proxy[2])};
}

async function jfVideoSystemProxy(host){
  if(process.platform!=='win32'||!process.env.SystemRoot)return null;
  const reg=path.join(process.env.SystemRoot,'System32','reg.exe');
  const key='HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings';
  return new Promise(resolve=>{
    require('node:child_process').execFile(reg,['query',key,'/v','Proxy*'],
      {windowsHide:true,timeout:1500,maxBuffer:65536},(err,out)=>resolve(err?null:jfVideoProxySettings(out,host)));
  });
}

// CONNECT receives only a validated public IP and port. TLS and the HTTP
// Host inside the tunnel still identify the original video CDN.
function jfVideoTunnel(proxy,signal,done,host='video.twimg.com'){
  jfWebLookup(host,{all:true},(error,answers)=>{
    if(error||signal.aborted)return done(error||signal.reason);
    const ip=answers.find(a=>a.family===4)||answers[0];
    const address=(ip.family===6?'['+ip.address+']':ip.address)+':443';
    const tunnel=require('node:http').request({
      host:proxy.host,port:proxy.port,agent:false,signal,
      method:'CONNECT',path:address,headers:{Host:address}
    });
    const fail=()=>done(signal.aborted?signal.reason:new JfVideoImportError('无法连接系统代理，请检查代理设置'));
    tunnel.once('error',fail);
    tunnel.once('connect',(response,socket,head)=>{
      tunnel.off('error',fail);
      if(signal.aborted||response.statusCode!==200||head.length){
        socket.destroy();
        return fail();
      }
      done(null,require('node:tls').connect({socket,servername:host,rejectUnauthorized:true}));
    });
    tunnel.end();
  });
}

async function jfVideoDownload(url,handle,progress,signal,budget,source){
  const track=source.youtubeTrack,offset=progress.bytes;
  function checkSize(fileBytes,transferLeft){
    if(!Number.isSafeInteger(fileBytes)||fileBytes<0)throw new JfVideoImportError('视频长度无效');
    if(track){
      if(transferLeft<0||fileBytes>JF_DLP_MAX)throw new JfVideoImportError(jfDlpLimit);
      return;
    }
    if(fileBytes>JF_VIDEO_MAX)throw new JfVideoImportError('单个视频超过 512 MiB');
    if(transferLeft<0)throw new JfVideoImportError('视频累计下载量超过 1024 MiB');
  }
  const primaryProxy=source.mediaId?await jfVideoSystemProxy():null;
  let span=null;
  for(let hop=0;hop<=4;){
    signal.throwIfAborted();
    const proxy=track?await jfVideoSystemProxy(url.hostname):primaryProxy;
    let firstResponse,timedOut=false;
    const connecting=proxy?new AbortController():null;
    const response=await new Promise((resolve,reject)=>{
      const route=proxy?{
        // Supplying createConnection bypasses the HTTPS agent's port defaults.
        defaultPort:443,port:443,
        createConnection(_options,done){
          jfVideoTunnel(proxy,AbortSignal.any([signal,connecting.signal]),done,url.hostname);
        }
      }:{agent:false,lookup:jfWebLookup};
      const req=require('node:https').get(url,{
        ...route,signal,rejectUnauthorized:true,
        headers:{Accept:(track?.mime||'video/mp4')+', application/octet-stream','Accept-Encoding':'identity',
          'User-Agent':'Just-Fun/1.0',...(track?{Referer:'https://www.youtube.com/',
            Range:'bytes='+(span?.next||0)+'-',...(span?.validator?{'If-Range':span.validator}:{})}:{})}
      },resolve);
      const timeout=()=>{
        if(timedOut)return;
        timedOut=true;
        const error=new JfVideoImportError(source.mediaId&&!progress.bytes?
          '连接 X 视频源超时，请检查网络与系统代理':'视频下载超时，请重试');
        req.destroy(error);
        reject(error);
      };
      req.once('error',reject);
      // Socket inactivity alone does not cover DNS or the initial connection.
      // Bound this hop so a silent host cannot consume all fallback time.
      firstResponse=setTimeout(timeout,20000);
      req.setTimeout(20000,timeout);
    }).finally(()=>{
      clearTimeout(firstResponse);
      connecting?.abort();
    });
    try{
      const {statusCode:status,headers}=response;
      if([301,302,303,307,308].includes(status)&&headers.location){
        hop++;
        url=jfVideoCdn(headers.location,source,url);
        continue;
      }
      if(track){
        if(status!==200&&status!==206)throw jfYoutubeHttpError(status);
        if(status===206)span=jfYoutubeRange(headers,span);
        else if(span||headers['content-range'])throw new JfVideoImportError('视频分段位置不符，未保存');
      }else if(status!==200||headers['content-range'])throw new JfVideoImportError('直链失效或作品未开放下载');
      const type=(headers['content-type']||'').split(';')[0].trim().toLowerCase();
      if(![track?.mime||'video/mp4','application/octet-stream'].includes(type)||
         (headers['content-encoding']||'identity').toLowerCase()!=='identity')
        throw new JfVideoImportError(track?'当前链接没有返回完整音视频':'直链没有返回 MP4 视频');
      const size=span?.total??Number(headers['content-length']||0);
      checkSize(size,budget.left-(size-(progress.bytes-offset)));
      if(track?.length&&size&&track.length!==size)throw new JfVideoImportError('音视频长度不符，未保存');
      for await(const chunk of response){
        signal.throwIfAborted();
        if(size&&progress.bytes===offset){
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
          if(!track||track.last)progress.total=offset+size;
        }
        if(span&&progress.bytes-offset+chunk.length>span.next)
          throw new JfVideoImportError('视频分段超出范围，未保存');
        budget.left-=chunk.length;
        checkSize(progress.bytes+chunk.length,budget.left);
        let at=0;
        while(at<chunk.length){
          const {bytesWritten}=await handle.write(chunk,at,chunk.length-at,progress.bytes-offset);
          if(!bytesWritten)throw new JfVideoImportError('写入媒体库失败');
          at+=bytesWritten;progress.bytes+=bytesWritten;
        }
      }
      const received=progress.bytes-offset;
      if(span&&span.next<size&&response.complete!==false&&received===span.next)continue;
      if(response.complete===false||!received||(size&&received!==size)||(track?.length&&received!==track.length))
        throw new JfVideoImportError('视频下载不完整');
      if(track)return;
      return await jfVideoCheckMp4(handle,received);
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

function jfVideoPublish(tmp,stat,{id,author,title,known,target,source},actual){
  const current=jfVideoLookup(id);
  if(current.existing&&(!known.existing||jfVideoMeets(current,target)||!jfVideoImproves(current,actual)))return current;
  if(known.existing&&!current.existing)throw new JfVideoImportError('原视频已移除，请重新收藏');
  const {width,height}=actual,resolution=width+'×'+height;
  const suffix=(known.existing?' ['+resolution+']':'')+' '+source.marker;
  const base=Array.from((author?author+' - ':'')+title);
  while(Buffer.byteLength(base.join('')+suffix)>240)base.pop();
  const name=safeOriginalFilename(base.join('')+suffix);
  const item=jfScannedMedia(name,'',stat);
  // A subsequent library rename can replace originalName in original-name
  // mode. Retain the stable work ID without retaining its download URL.
  item[source.field]=id;item.creator=author;item.title=title;
  if(source.page)item.sourceUrl=source.page;
  Object.assign(item,{width,height,resolution});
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

// Verify publication support before downloading any bytes.
function jfVideoTestLink(tmp){
  const probe=tmp+'.check';
  try{fs.linkSync(tmp,probe);}
  catch{throw new JfVideoImportError('无法创建硬链接，请检查媒体库磁盘格式与权限');}
  fs.unlinkSync(probe);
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
    jfVideoTestLink(tmp);
    let actual,resolutionError;
    for(let i=0;i<sources.length;i++){
      progress.bytes=progress.total=0;
      try{
        actual=await jfVideoDownload(sources[i],handle,progress,signal,budget,task.source);
        const {known,target}=task;
        const meets=jfVideoMeets(actual,target);
        if(meets&&(!known.existing||jfVideoImproves(known,actual)))break;
        const wanted=target.width?target.width+'×'+target.height:target.qualityShortEdge+'p';
        const reason=meets?'未超过本地 '+known.width+'×'+known.height:'低于目标 '+wanted;
        resolutionError=new JfVideoImportError('实际分辨率 '+actual.width+'×'+actual.height+' '+reason+'，未保存');
        throw resolutionError;
      }catch(error){
        if(signal.aborted||error.code==='ENOSPC')throw error;
        if(budget.left<=0||i+1===sources.length)throw resolutionError||error;
        await handle.truncate(0);
      }
    }
    await handle.sync();
    await handle.close();handle=null;
    signal.throwIfAborted();
    const stat=fs.lstatSync(tmp);
    if(!stat.isFile()||stat.dev!==owned.dev||stat.ino!==owned.ino||stat.size!==progress.bytes)
      throw new JfVideoImportError('临时文件已变化，已停止导入');
    const existing=jfVideoPublish(tmp,stat,task,actual);
    Object.assign(progress,existing||actual);
    if(!existing&&task.known.existing)progress.upgraded=true;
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
function jfVideoImport(body,boundLocal=false){
  const id=body?.id,source=jfVideoSource(id);
  const page=jfWebUrl(body.url);
  let retry,player;
  const fragments=Object.hasOwn(body,'youtubeFragments');
  if(fragments){
    if(!boundLocal)throw jfReaderError(403,'请使用当前本机媒体库传输视频');
    if(source.extractor!=='youtube'||body.url!==source.page||
        Object.keys(body).some(k=>!['id','url','youtubeFragments'].includes(k)))
      throw jfReaderError(400,'原始分段必须对应当前 YouTube 视频');
    player=jfYoutubeFragmentPlan(body.youtubeFragments,source.work);
  }
  const fromPage=Object.hasOwn(body,'youtubePlayer');
  if(fromPage&&!Object.hasOwn(body,'youtubeRetry'))throw jfReaderError(400,'缺少原视频任务');
  if(Object.hasOwn(body,'youtubeRetry')){
    // A failed anonymous lookup can issue a single player or account retry.
    // Never accept a caller-selected file, credentials or account mode.
    const previous=boundLocal&&source.extractor==='youtube'&&typeof body.youtubeRetry==='string'&&
      jfVideoJobs.get(body.youtubeRetry);
    if(!previous||previous.id!==id||previous.progress.stage!=='failed'||
        !(fromPage?previous.progress.youtubePlayer:previous.progress.youtubeAuth)||
        previous.retried||Date.now()>=previous.retryUntil)
      throw jfReaderError(409,fromPage?'原视频任务已失效，请重新收藏':'授权请求已失效，请在原视频重新收藏');
    if(fromPage)player=jfYoutubePlan(body.youtubePlayer,source.work);
    retry=previous;
  }
  if(source.extractor){
    // Always reconstruct the watch URL. A separate player retry accepts
    // only validated, work-bound CDN files, never CLI options or credentials.
    if(!fragments&&(body.url!==source.page||Object.keys(body).some(k=>k!=='id'&&k!=='url'&&k!=='youtubeRetry'&&k!=='youtubePlayer')))
      throw jfReaderError(400,source.site+' 视频链接与编号不匹配');
  }else if(source.postId){
    const post=/^\/([A-Za-z0-9_]{1,15})\/status\/(\d{1,24})\/?$/.exec(page.pathname);
    if(page.origin!=='https://x.com'||post?.[2]!==source.postId)
      throw jfReaderError(400,'X 帖子链接与编号不匹配');
    source.page='https://x.com/'+post[1]+'/status/'+source.postId;
  }else if(page.protocol!=='https:'||!['www.douyin.com','douyin.com'].includes(page.hostname)||
      page.pathname.replace(/\/$/,'')!=='/video/'+id)throw jfReaderError(400,'抖音作品链接与编号不匹配');
  const known=jfVideoLookup(id),target=jfVideoTarget(player||body);
  if(!source.extractor&&known.existing&&(jfVideoMeets(known,target)||!jfVideoImproves(known,target)))return {ok:true,...known};
  let running=0;
  for(const [job,state] of jfVideoJobs){
    if(state.progress.stage!=='downloading')continue;
    if(state.id===id){
      if(fragments||retry||state.exclusive)throw jfReaderError(409,'这个视频正在保存，请稍后查看');
      // A lower-quality in-flight job cannot fulfill a higher-quality request.
      const edge=target.width?Math.min(target.width,target.height):target.qualityShortEdge;
      const enough=state.target.width?jfVideoMeets(state.target,target):state.target.qualityShortEdge>=edge;
      if(!enough)throw jfReaderError(409,'此作品正在导入其他清晰度，请稍后重试');
      return {ok:true,job};
    }
    running++;
  }
  if(running>=2)throw jfReaderError(429,'正在导入其他视频，请稍后再试');
  if(!source.extractor&&(!Array.isArray(body.urls)||!body.urls.length||body.urls.length>6))
    throw jfReaderError(400,'需要 1 至 6 条公开视频直链');
  const sources=source.extractor?[]:Array.from(new Set(body.urls)).map(raw=>jfVideoCdn(raw,source));
  const task={id,source,target,known};
  if(player)task.player=player;
  if(retry){
    retry.retried=true;
    if(player)task.loginFallback=retry.progress.youtubeAuth;
    else task.youtubeAuth=retry.progress.youtubeAuth;
  }
  if(!source.extractor){
    task.author=jfVideoCaption(body.author,40);
    task.title=jfVideoCaption(body.title,source.postId?280:88)||(source.postId?'X 视频':'抖音视频');
  }
  const job=crypto.randomBytes(12).toString('hex');
  const progress={stage:'downloading',bytes:0,total:0};
  const state={id,progress,target:task.target,exclusive:fragments||!!retry&&!player};
  jfVideoJobs.set(job,state);
  const run=source.extractor?jfDlpRun(task,progress):jfVideoRun(task,sources,progress);
  state.finished=run.then(()=>{progress.stage='done';},error=>{
    progress.stage='failed';
    if(source.extractor==='youtube'&&error instanceof JfVideoImportError&&(error.youtubeAuth||error.youtubePlayer)){
      if(error.youtubeAuth)progress.youtubeAuth=error.youtubeAuth;
      if(error.youtubePlayer&&!retry)progress.youtubePlayer=true;
      state.retryUntil=Date.now()+600000;
    }
    progress.error=error instanceof JfVideoImportError?error.message:
      error.code==='ENOSPC'?'媒体库磁盘空间不足':
      error.name==='TimeoutError'||error.name==='AbortError'?'视频下载超时':'无法下载视频，请检查网络与直链';
  }).finally(()=>setTimeout(()=>jfVideoJobs.delete(job),600000).unref());
  return {ok:true,job};
}
