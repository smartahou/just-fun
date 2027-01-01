// First try the watch ID alone. Only the local downloader chooses its options.
// Player files take a separate validated path and never reach the CLI as URLs.
const JF_DLP_MAX=8*1024**3;
const jfDlpLimit='最高画质超过 8 GiB，未保存';
function jfDlpProblem(log,site){
  // Do not return stderr. It can contain signed URLs and local paths.
  if(/no space left|not enough space|disk full/i.test(log))return '媒体库磁盘空间不足';
  if(/larger than max|exceeds.*file.?size/i.test(log))return jfDlpLimit;
  if(/no such option|unrecognized arguments|javascript runtime|challenge solving failed/i.test(log))
    return '请更新 yt-dlp 并确认本机可运行 Deno 或 Node.js';
  if(site==='B 站'&&/\bHTTP (?:Error )?412\b|risk control|请求被拦截|风控/i.test(log))return 'B 站暂时拒绝访问 · 请稍后重试';
  if(/requested format|no video formats/i.test(log))return '未找到可用的音画版本 · 请检查视频或更新 yt-dlp';
  if(/DRM|digital rights management/i.test(log))return '受保护的视频无法保存';
  if(site==='YouTube'&&/not available|unavailable|removed by|has been removed/i.test(log))return 'YouTube 视频不可用 · 请检查原视频和地区限制';
  if(site==='B 站'&&/private video|supporter.only|大会员|充电专属|登录|付费|members.only|sign.in|log.in|not available|unavailable|age.restricted|premium/i.test(log))
    return site+' 视频不可用或需要授权 · 仅支持无需登录的公开视频';
  if(/timed out|network|proxy|connection|unable to download|resolve host/i.test(log))
    return '无法连接 '+site+' · 请检查本机网络与代理';
  if(/ffmpeg|postprocessing/i.test(log))return '音画合并失败 · 请检查 FFmpeg 和剩余空间';
  return site+' 保存失败 · 请检查网络并更新 yt-dlp';
}

function jfDlpFailure(log,site,authorized){
  // A preceding warning about signing in must not mask the actual failure.
  const failure=log.split(/(?:^|\n)ERROR:\s*/i).at(-1);
  const limited=/\bHTTP (?:Error )?429\b/i.test(failure);
  const restricted=/DRM|digital rights management|private|members?(?:ship|.only)|premium|join this channel|paid|paywall|purchase|rental|subscriber|subscription|age.restricted|confirm your age|geo.restricted|not available in your country|removed|私享|私人视频|会员|付费|年龄限制/i.test(failure);
  const login=/sign[ -]?in|log[ -]?in|authenticat|needs_auth|需要登录|请登录|登录以|登录后/i.test(failure);
  if(site==='YouTube'&&(limited||/too many requests/i.test(failure)))
    return new JfVideoImportError('YouTube 请求过于频繁，请稍后再试'+(limited?' · HTTP 429':''));
  if(site==='YouTube'&&!/\bDRM\b|digital rights management|removed by|has been removed|requested format|no video formats/i.test(failure)){
    if(authorized&&/cookie.*(?:invalid|expired|rotated|no longer valid)|failed to load cookies/i.test(failure))
      return jfYoutubeLogin('本机授权已失效 · 请更新 YouTube 授权文件');
    if(!restricted&&/confirm you.re not a bot|confirm you are not a bot|确认[您你]不是(?:聊天)?机器人/i.test(failure))
      return Object.assign(jfYoutubeLogin('YouTube 要求验证 · 请先在 YouTube 网页完成验证并播放后重试'),{youtubePlayer:!authorized});
    if(login||/private video|members[ -]only|premium[ -]only|join this channel|age[ -]restricted|confirm your age|仅限会员/i.test(failure))
      return jfYoutubeLogin(authorized?'账号无权访问或授权已过期 · 请检查账号和授权文件':
        /private video/i.test(failure)?'私享视频不可用 · 需要获准访问的 YouTube 账号':'YouTube 需要登录验证');
  }
  // Only a failed media transfer after public format selection can offer the
  // player here. A refusal of the webpage or an account request cannot.
  if(site==='YouTube'&&!restricted&&!login&&/\bHTTP (?:Error )?403\b/i.test(failure)){
    const media=/unable to download video data:\s*HTTP (?:Error )?403\b/i.test(failure);
    const error=new JfVideoImportError(media?'YouTube 拒绝了文件请求 · HTTP 403':'YouTube 拒绝了请求 · HTTP 403');
    if(media&&!authorized)error.youtubePlayer=true;
    return error;
  }
  const error=new JfVideoImportError(jfDlpProblem(failure,site));
  if(site==='YouTube'&&!authorized&&/requested format|no video formats|unable to extract|unable to download webpage|challenge solving failed/i.test(failure)&&
      !restricted&&!login)
    error.youtubePlayer=true;
  return error;
}

// The extractor uses a bare BV for a single video and BV_pN for a part.
// AV links must be corroborated by the extractor's archive ID for that part.
// Only the canonical BV is published, so a second URL cannot create a duplicate.
function jfDlpMatches(source,info){
  if(source.extractor==='youtube')return info.id===source.work;
  const match=/^(BV[A-Za-z0-9]{10})(?:_p([1-9]\d{0,3}))?$/.exec(info.id||'');
  if(!match||(match[2]||'1')!==source.part)return false;
  if(source.work.startsWith('BV'))return source.work===match[1];
  const expected='bilibili '+source.work.slice(2)+'_part'+source.part;
  return Array.isArray(info._old_archive_ids)&&info._old_archive_ids.some(id=>String(id).toLowerCase()===expected);
}

function jfDlpArgs({page,extractor},probe,proxy,session){
  const youtube=extractor==='youtube';
  const vod='!is_live & live_status!=?is_upcoming & live_status!=?post_live & !has_drm';
  const filters=session?[vod]:[vod+' & availability=?public'];
  if(youtube&&!session)filters.push(vod+' & availability=unlisted');
  const args=[
    '--ignore-config','--no-plugin-dirs','--no-remote-components','--no-cache-dir','--no-update',
    '--no-playlist','--use-extractors',extractor,
    ...(extractor==='youtube'?['--js-runtimes','node:'+process.execPath]:['--no-js-runtimes']),
    '--socket-timeout','20','--retries','2','--fragment-retries','2','--abort-on-unavailable-fragments',
    ...filters.flatMap(filter=>['--match-filters',filter]),
    ...(session?['--cookies',session]:youtube?
      ['--print','pre_process:JF_ACCESS:%(.{id,availability,live_status,is_live,has_drm})j']:[]),
    '--quiet','--newline','--encoding','utf-8','--color','never',
    // Rank pixels ahead of extractor preference, even when a smaller
    // combined stream is preferred. Keep audio language ahead of bitrate.
    '--format-sort-force','-S','res,fps,lang,br','-f','bv*+ba[ext=m4a]/bv*+ba/b',
    '--print','video:JF_META:%(.{id,_old_archive_ids,title,channel,uploader,width,height,availability,live_status,is_live,has_drm,filesize,filesize_approx,duration,acodec,vcodec})j'
  ];
  if(proxy)args.push('--proxy','http://'+(proxy.host==='::1'?'[::1]':proxy.host)+':'+proxy.port);
  if(probe)args.push('--simulate');
  else args.push('--no-simulate','--no-overwrites','--max-filesize',String(JF_DLP_MAX),
    '--progress','--progress-delta','0.5','--progress-template','download:JF_BYTES:%(info.format_id)j %(progress.downloaded_bytes)j',
    '--print','post_process:JF_MERGE:%(id)s','--print','after_move:JF_DONE:%(id)s',
    '--merge-output-format','mp4','--remux-video','mp4','-o','video.%(ext)s');
  return [...args,'--',page];
}

async function jfDlpFetch(directory,task,progress,probe,proxy){
  const {source}=task;
  const {site}=source;
  const args=jfDlpArgs(source,probe,proxy,task.session);
  const volume=probe?null:await fs.promises.statfs(directory).catch(()=>null);
  return new Promise((resolve,reject)=>{
    const child=spawn('yt-dlp',args,{cwd:directory,windowsHide:true,stdio:['ignore','pipe','pipe']});
    activeMediaChildren.add(child);
    let error,meta,complete=false,partial='',log='';
    const bytes=new Map();
    function stop(reason){
      if(error)return;
      error=reason instanceof JfVideoImportError?reason:new JfVideoImportError(reason);
      child.kill('SIGKILL');
    }
    const timer=setTimeout(()=>stop(site+' 处理超时，请重试'),probe?90000:2*60*60*1000);
    function parse(line){
      // The availability filter may reject a private entry before video:
      // is printed. Read its type only, never a stream URL or an account.
      if(line.startsWith('JF_META:')||line.startsWith('JF_ACCESS:')){
        const access=line.startsWith('JF_ACCESS:');
        const info=JSON.parse(line.slice(access?10:8));
        if(meta||!jfDlpMatches(source,info))
          return stop(source.part?'B 站稿件或分 P 不符，未保存':'YouTube 视频已变化，请重新收藏');
        if(info.has_drm||info.is_live||['is_live','is_upcoming','post_live'].includes(info.live_status))
          return stop('直播、预告和受保护视频无法保存');
        if(info.availability&&info.availability!=='public'){
          if(source.extractor!=='youtube')return stop('只支持公开且已完成处理的 '+site+' 视频');
          if(info.availability!=='unlisted'){
            if(!['needs_auth','private','premium_only','subscriber_only'].includes(info.availability))
              return stop('未知的访问权限，未保存');
            if(!task.session)return stop(jfYoutubeLogin('YouTube 需要登录验证'));
          }
        }
        if(access)return;
        if(!Number.isSafeInteger(info.width)||!Number.isSafeInteger(info.height)||
            info.width<=0||info.height<=0||info.width>16384||info.height>16384||
            info.vcodec==='none'||info.acodec==='none')return stop('未找到完整的 '+site+' 音画版本');
        if(!probe&&task.target.width&&!jfVideoMeets(info,task.target))return stop('最高画质已变化，未改存低清版本');
        meta=info;
        if(probe)return;
        progress.width=info.width;
        progress.height=info.height;
        progress.phase='download';
        const size=Number(info.filesize||info.filesize_approx);
        if(info.filesize>JF_DLP_MAX)return stop(jfDlpLimit);
        if(size>0&&Number.isFinite(size)){
          progress.total=Math.min(size,JF_DLP_MAX);
          // Muxing temporarily needs space for both inputs and the output.
          if(volume?.bsize>0&&volume.bavail>=0){
            let free=volume.bsize*volume.bavail;
            for(const {progress:other} of jfVideoJobs.values()){
              if(other!==progress&&other.stage==='downloading')
                free-=Math.max(0,other.total*(other.phase?2:1)-other.bytes);
            }
            if(progress.total*2>free)return stop('媒体库空间不足以下载并合并音画');
          }
        }
      }else if(line.startsWith('JF_BYTES:')){
        // Progress restarts at zero when switching from video to audio.
        const match=/^JF_BYTES:("[^"]{1,128}") (\d+)$/.exec(line);
        if(!match)return;
        bytes.set(match[1],Number(match[2]));
        progress.bytes=[...bytes.values()].reduce((a,b)=>a+b,0);
        if(progress.bytes>JF_DLP_MAX)stop(jfDlpLimit);
      }else if(meta&&line==='JF_MERGE:'+meta.id)progress.phase='merge';
      else if(meta&&line==='JF_DONE:'+meta.id)complete=true;
    }
    child.stdout.setEncoding('utf8');
    child.stdout.on('data',chunk=>{
      if(error)return;
      const lines=(partial+chunk).split(/\r?\n/);
      partial=lines.pop();
      if(partial.length>65536)return stop('yt-dlp 返回的数据过长');
      try{for(const line of lines)parse(line);}
      catch{stop('无法读取 yt-dlp 返回的视频信息');}
    });
    child.stderr.setEncoding('utf8');
    child.stderr.on('data',chunk=>{log=(log+chunk).slice(-8192);});
    child.once('error',err=>{
      const missing=err.code==='ENOENT';
      const issue=new JfVideoImportError(missing?'未找到 yt-dlp · 安装后重启 Just Fun':'无法启动 yt-dlp');
      if(missing&&site==='YouTube'&&!task.session)issue.youtubePlayer=true;
      stop(issue);
    });
    child.once('close',code=>{
      clearTimeout(timer);
      activeMediaChildren.delete(child);
      if(error)return reject(error);
      if(code!==0)return reject(jfDlpFailure(log,site,!!task.session));
      if(!meta&&site==='YouTube')return reject(new JfVideoImportError('无法保存此视频 · 不支持直播、预告或受保护内容'));
      if(!meta)return reject(new JfVideoImportError('仅支持 '+site+' 公开点播视频 · 直播、预告和受限视频不支持'));
      if(!probe&&!complete)return reject(new JfVideoImportError(site+' 视频未下载完整，请重试'));
      resolve(meta);
    });
  });
}

// Do not trust the requested stream size or the CLI's exit status alone.
async function jfDlpCheck(file,meta){
  const handle=await fs.promises.open(file,'r');
  let actual,stat;
  try{
    stat=await handle.stat();
    if(stat.size>JF_DLP_MAX)throw new JfVideoImportError(jfDlpLimit);
    actual=await jfVideoCheckMp4(handle,stat.size);
    if(!jfVideoMeets(actual,meta))throw new JfVideoImportError('文件低于所选清晰度，未保存');
  }finally{await handle.close();}
  const {stdout}=await runCommand('ffprobe',['-v','error','-protocol_whitelist','file','-format_whitelist','mov',
    '-show_entries','stream=codec_type,duration','-of','json',file],{captureStdout:true,timeoutMs:20000});
  const {streams}=JSON.parse(stdout);
  for(const type of ['video','audio']){
    const seconds=Number(streams.find(s=>s.codec_type===type)?.duration);
    if(!Number.isFinite(seconds)||!(seconds>0)||meta.duration>0&&(meta.video?Math.abs(seconds-meta.duration)>Math.max(1,meta.duration*.01):
        seconds+Math.max(3,meta.duration*.01)<meta.duration))
      throw new JfVideoImportError('视频或音轨不完整，未保存');
  }
  const current=await fs.promises.lstat(file);
  if(!current.isFile()||current.dev!==stat.dev||current.ino!==stat.ino||
    current.size!==stat.size||current.mtimeMs!==stat.mtimeMs)
    throw new JfVideoImportError('临时文件已变化，未保存');
  return {actual,stat};
}

async function jfDlpRun(task,progress){
  progress.phase='inspect';
  if(!HAS_FFMPEG||!HAS_FFPROBE)throw new JfVideoImportError('请安装 FFmpeg 和 FFprobe 后重启 Just Fun');
  const cache=await fs.promises.lstat(CACHE_DIR);
  if(!cache.isDirectory()||cache.isSymbolicLink())throw new JfVideoImportError('媒体库缓存目录不可用');
  const proxy=task.player?null:await jfVideoSystemProxy(new URL(task.source.page).hostname);
  const directory=await fs.promises.mkdtemp(path.join(CACHE_DIR,'.'+task.source.extractor.toLowerCase()+'-'));
  try{
    if(task.youtubeAuth){
      progress.phase='authorize';
      task.session=await jfYoutubeSession(task.youtubeAuth);
      progress.phase='inspect';
    }
    const legacy=task.source.part&&task.source.work.startsWith('av');
    if(task.player&&task.known.existing&&(!jfVideoImproves(task.known,task.player)||jfVideoMeets(task.known,task.player))){
      Object.assign(progress,task.known);
      return;
    }
    if(!task.player&&(legacy||task.known.existing)){
      // Resolve a legacy ID or recheck a rendition without fetching its bytes.
      const best=await jfDlpFetch(directory,task,progress,true,proxy);
      if(legacy){
        const id='bili-'+best.id.split('_')[0]+'-p'+task.source.part;
        task={...task,id,source:jfVideoSource(id),known:jfVideoLookup(id)};
      }
      if(task.known.existing&&(!jfVideoImproves(task.known,best)||jfVideoMeets(task.known,best))){
        Object.assign(progress,jfVideoLookup(task.id));
        if(!progress.existing)throw new JfVideoImportError('原视频已移除，请重新收藏');
        return;
      }
      task.target=jfVideoTarget({width:best.width,height:best.height});
    }
    const check=path.join(directory,'link-test');
    await fs.promises.writeFile(check,'',{flag:'wx',mode:0o600});
    jfVideoTestLink(check);
    const meta=task.player?await jfYoutubeSaveTracks(directory,task,progress):
      await jfDlpFetch(directory,task,progress,false,proxy);
    progress.phase='verify';
    const file=path.join(directory,'video.mp4');
    if(!(await fs.promises.lstat(file)).isFile())throw new JfVideoImportError('未生成独立 MP4 文件');
    const {stat,actual}=await jfDlpCheck(file,meta);
    task.target=jfVideoTarget({width:meta.width,height:meta.height});
    task.title=jfVideoCaption(meta.title,120)||task.source.site+' 视频';
    task.author=jfVideoCaption(task.source.part?meta.uploader:meta.channel||meta.uploader,40);
    const existing=jfVideoPublish(file,stat,task,actual);
    Object.assign(progress,existing||actual,{bytes:stat.size,total:stat.size,title:task.title});
    if(!existing&&task.known.existing)progress.upgraded=true;
  }catch(error){
    if(task.player&&['download','merge','verify'].includes(progress.phase)&&error.code!=='ENOSPC'){
      const issue=error instanceof JfVideoImportError?error:new JfVideoImportError('未能取得完整音画 · 请播放后重试');
      if(task.loginFallback&&[401,403].includes(issue.httpStatus)){
        issue.youtubeAuth=task.loginFallback;
        issue.message+=' · 匿名需验证';
      }
      throw issue;
    }
    if(error instanceof JfVideoImportError||error.code==='ENOSPC')throw error;
    throw new JfVideoImportError('无法读取下载文件 · 请检查 FFmpeg 和媒体库权限');
  }finally{
    jfYoutubeDiscard(task.session);
    await fs.promises.rm(directory,{recursive:true,force:true,maxRetries:3}).catch(()=>{});
  }
}
