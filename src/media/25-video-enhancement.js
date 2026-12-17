const JF_ENHANCE_PROFILES=Object.freeze({fast:720,balanced:960,quality:1440,extreme:Infinity});
function jfEnhanceProfile(value){
  if(value===undefined)return 'quality'; // existing callers keep the previous quality
  if(typeof value!=='string'||!Object.hasOwn(JF_ENHANCE_PROFILES,value))throw Error('推理档位无效');
  return value;
}
function jfEnhancePlan(w,h,mode='auto',strength='natural',profile='quality'){
  if(!Number.isInteger(w)||!Number.isInteger(h)||w<32||h<32||Math.max(w,h)>4096)throw Error('暂支持宽高 32–4096 的短视频');
  if(!['auto','native','2x','4x'].includes(mode)||!['natural','strong'].includes(strength))throw Error('增强参数无效');
  const long=Math.max(w,h),even=n=>Math.max(2,Math.round(n/2)*2);
  const requested=mode==='auto'?(long<=1280?2:1):mode==='native'?1:Number(mode[0]);
  profile=jfEnhanceProfile(profile);
  const factor=Math.min(requested,Math.max(1,4096/long)),modelFactor=Math.min(1,JF_ENHANCE_PROFILES[profile]/long);
  // Full-resolution x4 intermediate, bounded explicitly instead of silently rescaling.
  if(profile==='extreme'&&long>2048)throw Error('极致画质暂支持原片长边≤2048：4倍无损中间画面超过8192，需分块引擎。请选择高画质或等待分块支持，不会自动缩小原片。');
  return {w:even(w*factor),h:even(h*factor),aiW:profile==='extreme'?w:even(w*modelFactor),aiH:profile==='extreme'?h:even(h*modelFactor),mix:strength==='strong'?.90:.65,model:'realesrgan-plus',profile,requested,factor,exportCrf:profile==='extreme'?10:16};
}

function jfEnhanceExportArgs(plan){
  return plan.profile==='extreme'?['-c:v','libx264','-preset','slow','-crf','10','-fps_mode','passthrough']:jfVideoExportH264Args();
}
function jfEnhanceDiskEstimate(plan,frames){
  // Estimate only, not a codec worst-case guarantee. Extreme also monitors actual free space.
  const GiB=1024**3;
  if(plan.profile==='extreme')return Math.ceil(2*GiB+frames*(17*plan.aiW*plan.aiH*1.5+plan.w*plan.h*.5));
  return Math.max(512*1024*1024,Math.ceil(frames*plan.aiW*plan.aiH*16*.65));
}
function jfEnhanceFreeBytes(dir){
  if(typeof fs.statfsSync!=='function')return null;
  const s=fs.statfsSync(dir);return Number(s.bavail)*Number(s.bsize);
}

function jfEnhanceRate(rate){
  const m=String(rate||'').match(/^(\d+)\/(\d+)$/);
  if(!m)throw Error('无法识别原始帧率');
  let num=Number(m[1]),den=Number(m[2]);const fps=num/den;
  if(!Number.isSafeInteger(num)||!Number.isSafeInteger(den)||!Number.isFinite(fps)||fps<1||fps>120.01)throw Error('暂支持 1–120 FPS 视频');
  if(num>1000000||den>1000000){den=1000;num=Math.round(fps*den);}
  const gcd=(a,b)=>b?gcd(b,a%b):a,g=gcd(num,den);return {num:num/g,den:den/g,fps};
}

function jfEnhanceClock(meta){
  const video=meta.streams.find(s=>s.codec_type==='video');
  if(!video)throw Error('视频流不存在');
  const rate=jfEnhanceRate(video.avg_frame_rate!=='0/0'?video.avg_frame_rate:video.r_frame_rate);
  const frames=meta.frames||[],start=Number(meta.format?.start_time)||0;
  if(frames.length<2||frames.length>14400)throw Error('仅支持 2–14400 帧的短视频');
  const pts=frames.map(f=>Math.round((Number(f.best_effort_timestamp_time)-start)*1e6));
  if(pts.some((x,i)=>!Number.isSafeInteger(x)||x< -2000||(i&&x<=pts[i-1])))throw Error('原视频时间戳不连续或无效，未进行增强');
  if(pts[0]<0){const shift=-pts[0];for(let i=0;i<pts.length;i++)pts[i]+=shift;}
  if((pts.at(-1)-pts[0])/1e6>180)throw Error('当前版本支持最长 3 分钟视频');
  const endFrame=frames.at(-1),lastSeconds=Number(endFrame.duration_time||endFrame.pkt_duration_time);
  const lastDuration=Number.isFinite(lastSeconds)&&lastSeconds>0?Math.round(lastSeconds*1e6):Math.round(1e6/rate.fps);
  if(lastDuration<1||lastDuration>1000000)throw Error('末帧时长无效');
  return {rate,pts,lastDuration};
}

function jfEnhancePtsExpression(pts){
  const step=(pts.at(-1)-pts[0])/(pts.length-1);
  if(Number.isInteger(step)&&pts.every((p,i)=>p===pts[0]+i*step))return `${pts[0]}+N*${step}`;
  // Even 60fps alternates 16666/16667 microseconds. Preserve the exact
  // integer timeline instead of fitting a fractional slope that FFmpeg truncates.
  function branch(lo,hi){
    if(lo===hi)return String(pts[lo]);
    const mid=(lo+hi)>>1;
    return `if(lte(N,${mid}),${branch(lo,mid)},${branch(mid+1,hi)})`;
  }
  return branch(0,pts.length-1);
}

function jfEnhanceBlendFilter(plan,clock,rotate=''){
  const {w,h,mix}=plan,{num,den}=clock.rate;
  const common=`scale=${w}:${h}:flags=lanczos,setsar=1,format=yuv444p,settb=1/${num},setpts=N*${den}`;
  const suffix=`blend=all_expr='A*${(1-mix).toFixed(2)}+B*${mix.toFixed(2)}':shortest=1,settb=1/1000000,setpts='${jfEnhancePtsExpression(clock.pts)}',format=yuv420p[out]`;
  return `[0:v:0]${rotate?rotate+',':''}${common}[original];[1:v:0]${common}[enhanced];[original][enhanced]${suffix}`;
}
/* Explicit local, externally installed Video2X 6.4.x CLI. No shell, no
 * downloading/executing arbitrary URLs, no silent fake AI fallback. */
const JF_ENHANCE_DOWNLOAD='https://github.com/k4yt3x/video2x/releases/download/6.4.0/video2x-windows-amd64.zip';
const JF_ENHANCE_DOCS='https://docs.video2x.org/installing/windows.html';
const JF_ENHANCE_PACKAGE_BYTES=196989277;
const JF_ENHANCE_PACKAGE_SHA256='0337b6dcae2bad2fd13e43fbdb73ef728d2f6289f37cc3617e87ac3a1a5cf793';
let jfEnhanceInstalling=false;
function jfEnhanceInstallRoot(){
  return process.platform==='win32'&&process.env.LOCALAPPDATA?path.join(process.env.LOCALAPPDATA,'JustFun','ai-engines','video2x'):null;
}
function jfEnhanceLocalRequest(req){
  return ['127.0.0.1','::1','::ffff:127.0.0.1'].includes(String(req?.socket?.remoteAddress||''));
}
function jfEnhancePackageValid(size,sha){
  return size===JF_ENHANCE_PACKAGE_BYTES&&sha===JF_ENHANCE_PACKAGE_SHA256;
}
function jfEnhanceLaunchDiagnostic(result){
 const raw=String(result?.stdout||'')+' '+String(result?.stderr||'');
 const status=result?.status,hex=Number.isInteger(status)?(status>>>0).toString(16).padStart(8,'0').toUpperCase():'';
 const version=raw.match(/Video2X\s+version\s+(6\.4\.\d+)/i)?.[1]||'';
 if(status===0&&version)return {ok:true,version};
 let hint='请检查官方引擎及 Windows 运行库';
 if(['C0000135','C0000139','C0000005','C000007B'].includes(hex))hint='可能缺少或不兼容的 DLL；请修复微软最新版 Visual C++ x64 运行库，并检查 Vulkan 显卡驱动';
 if(hex==='C000001D')hint='CPU 指令集不兼容（官方预编译包需要 AVX2）';
 if(result?.error?.code==='ETIMEDOUT')hint='引擎启动超时，请检查安全软件或系统弹窗';
 if(['EACCES','EPERM'].includes(result?.error?.code))hint='系统拒绝运行，请检查文件权限或安全软件拦截记录';
 if(status===0&&!version)hint='程序退出正常，但未返回可识别的 Video2X 6.4 版本';
 const detail=[Number.isInteger(status)?'退出码 '+status+' (0x'+hex+')':'',result?.signal?'信号 '+result.signal:'',result?.error?.code||'',raw.trim().slice(0,500)].filter(Boolean).join('；');
 return {ok:false,version:'',message:hint+(detail?'；'+detail:'')};
}
function jfEnhanceProbeEngine(file){
  return jfEnhanceLaunchDiagnostic(spawnSync(file,['--version'],{cwd:path.dirname(file),encoding:'utf8',windowsHide:true,timeout:15000,maxBuffer:128*1024}));
}
let jfEnhanceLastDiagnostic='';
async function jfEnhanceInstall(id){
  const root=jfEnhanceInstallRoot();
  if(!root)throw Error('自动安装暂支持 Windows，请参照官方安装说明');
  if(jfEnhanceInstalling||jfEnhanceJobs.size)throw Error('已有安装或增强任务正在运行');
  if(jfEnhanceFindEngine())return jfEnhanceStatus();
  const target=path.join(root,'6.4.0');
  if(fs.existsSync(target))throw Error('引擎文件已安装，但启动检测未通过。无需重新下载；修复运行库后点重新检测。'+(jfEnhanceLastDiagnostic?' '+jfEnhanceLastDiagnostic:''));
  jfEnhanceInstalling=true;
  let staging=null,handle=null,timer=null,committed=false;
  const controller=new AbortController();
  try{
    assertMediaNotCancelled(id);
    fs.mkdirSync(root,{recursive:true});
    if(typeof fs.statfsSync==='function'){
      const disk=fs.statfsSync(root);if(Number(disk.bavail)*Number(disk.bsize)<768*1024*1024)throw Error('安装 AI 引擎至少需要约 768 MB 可用空间');
    }
    staging=fs.mkdtempSync(path.join(root,'.install-'));
    const zip=path.join(staging,'official.zip'),dest=path.join(staging,'engine');
    fs.mkdirSync(dest);
    timer=setInterval(()=>{if(mediaProgressJobs.get(id)?.cancelRequested)controller.abort();},500);timer.unref?.();
    jfEnhanceProgress(id,1,'安装 AI 引擎 · 下载官方包');
    const response=await fetch(JF_ENHANCE_DOWNLOAD,{redirect:'follow',signal:AbortSignal.any([controller.signal,AbortSignal.timeout(10*60*1000)])});
    if(!response.ok||!response.body)throw Error('下载官方引擎失败：HTTP '+response.status);
    const finalUrl=new URL(response.url);
    if(finalUrl.protocol!=='https:'||!['github.com','release-assets.githubusercontent.com','objects.githubusercontent.com'].includes(finalUrl.hostname))throw Error('官方包下载地址异常');
    const declared=Number(response.headers.get('content-length')||0);
    if(declared&&declared!==JF_ENHANCE_PACKAGE_BYTES)throw Error('官方包大小与固定版本不符');
    handle=await fs.promises.open(zip,'wx');
    const hash=crypto.createHash('sha256');let size=0;
    for await(const chunk of response.body){
      assertMediaNotCancelled(id);size+=chunk.length;
      if(size>JF_ENHANCE_PACKAGE_BYTES)throw Error('下载包大小超出限制');
      const bytes=Buffer.from(chunk);hash.update(bytes);await handle.writeFile(bytes);
      jfEnhanceProgress(id,2+80*size/JF_ENHANCE_PACKAGE_BYTES);
    }
    await handle.close();handle=null;
    if(!jfEnhancePackageValid(size,hash.digest('hex')))throw Error('官方包 SHA-256 校验失败，已拒绝安装');
    assertMediaNotCancelled(id);jfEnhanceProgress(id,85,'安装 AI 引擎 · 解压已校验包');
    const powershell=path.join(process.env.SystemRoot||'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe');
    // No interpolated commands or user-supplied paths. Exact official ZIP hash
    // was checked before expansion. Reject paths escaping the staging directory.
    const ps="$ErrorActionPreference='Stop'; Add-Type -AssemblyName System.IO.Compression.FileSystem; "+
      "$root=[IO.Path]::GetFullPath($env:JF_VIDEO2X_DEST)+[IO.Path]::DirectorySeparatorChar; "+
      "$archive=[IO.Compression.ZipFile]::OpenRead($env:JF_VIDEO2X_ZIP); try { "+
      "foreach($entry in $archive.Entries){ $name=$entry.FullName; $full=[IO.Path]::GetFullPath([IO.Path]::Combine($root,$name)); "+
      "if($name.Contains(':') -or -not $full.StartsWith($root,[StringComparison]::OrdinalIgnoreCase)){throw 'Unsafe archive entry'} } "+
      "} finally {$archive.Dispose()}; [IO.Compression.ZipFile]::ExtractToDirectory($env:JF_VIDEO2X_ZIP,$env:JF_VIDEO2X_DEST)";
    await runCommand(powershell,['-NoLogo','-NoProfile','-NonInteractive','-Command',ps],{stdio:['ignore','ignore','pipe'],progressId:id,env:{...process.env,JF_VIDEO2X_ZIP:zip,JF_VIDEO2X_DEST:dest}});
    assertMediaNotCancelled(id);
    for(const rel of ['video2x.exe','models/realesrgan/realesrgan-plus-x4.param','models/realesrgan/realesrgan-plus-x4.bin'])if(!fs.statSync(path.join(dest,rel)).isFile())throw Error('官方包文件结构不符');
    jfEnhanceProgress(id,96,'安装 AI 引擎 · 验证');
    // Preserve the verified installation even if OS dependencies prevent launch.
    assertMediaNotCancelled(id);
    fs.writeFileSync(path.join(dest,'justfun-install.json'),JSON.stringify({version:'6.4.0',sha256:JF_ENHANCE_PACKAGE_SHA256,source:JF_ENHANCE_DOWNLOAD},null,2),'utf8');
    fs.renameSync(dest,target);committed=true;jfEnhanceEngineCache=null;
    const result=jfEnhanceStatus();if(!result.version)throw Error('引擎文件已安装并保留，无需重复下载。'+(result.diagnostic||'请检查系统运行库'));
    return result;
  }catch(e){
    if(mediaProgressJobs.get(id)?.cancelRequested)throw Error('用户已取消安装');
    throw e;
  }finally{
    if(timer)clearInterval(timer);controller.abort();if(handle)try{await handle.close();}catch{}
    if(staging)try{fs.rmSync(staging,{recursive:true,force:true});}catch{}
    jfEnhanceInstalling=false;
  }
}
const jfEnhanceJobs=new Set();
let jfEnhanceEngineCache=null;
function jfEnhanceFindEngine(){
  const name=process.platform==='win32'?'video2x.exe':'video2x';
  const app=path.dirname(path.resolve(process.argv[1]||'.'));
  const dirs=[path.join(app,'tools','video2x'),path.join(app,'..','tools','video2x')];
  if(jfEnhanceInstallRoot())dirs.unshift(path.join(jfEnhanceInstallRoot(),'6.4.0'));
  if(process.env.LOCALAPPDATA)dirs.push(path.join(process.env.LOCALAPPDATA,'Programs','video2x'));
  if(process.env.ProgramFiles)dirs.push(path.join(process.env.ProgramFiles,'Video2X'));
  if(process.platform!=='win32')dirs.push(path.join(os.homedir(),'.local','bin'));
  for(const dir of (process.env.PATH||'').split(path.delimiter))if(dir&&path.isAbsolute(dir))dirs.push(dir);
  jfEnhanceLastDiagnostic='';
  const candidates=[...(process.env.JF_VIDEO2X_PATH&&path.isAbsolute(process.env.JF_VIDEO2X_PATH)?[process.env.JF_VIDEO2X_PATH]:[]),...dirs.flatMap(d=>[path.join(d,name),path.join(d,'video2x-windows-amd64',name),path.join(d,'bin',name)])];
  for(const file of [...new Set(candidates)]){
    try{
      const stat=fs.statSync(file);if(!stat.isFile())continue;
      const stamp=file+'|'+stat.size+'|'+stat.mtimeMs;
      if(jfEnhanceEngineCache?.stamp===stamp)return jfEnhanceEngineCache.engine;
      const result=jfEnhanceProbeEngine(file);
      if(!result.ok){if(!jfEnhanceLastDiagnostic)jfEnhanceLastDiagnostic=result.message;continue;}
      const engine={file,version:result.version};
      jfEnhanceEngineCache={stamp,engine};return engine;
    }catch{}
  }
  jfEnhanceEngineCache=null;return null;
}
function jfEnhanceStatus(){
  const engine=jfEnhanceFindEngine();
  const installed=!!jfEnhanceInstallRoot()&&fs.existsSync(path.join(jfEnhanceInstallRoot(),'6.4.0','video2x.exe'));
  return {installed,diagnostic:engine?'':jfEnhanceLastDiagnostic,available:!!engine&&HAS_FFMPEG&&HAS_FFPROBE,version:engine?.version||'',ffmpeg:HAS_FFMPEG&&HAS_FFPROBE,busy:jfEnhanceJobs.size>0||jfEnhanceInstalling,installing:jfEnhanceInstalling,autoInstall:!!jfEnhanceInstallRoot(),download:JF_ENHANCE_DOWNLOAD,docs:JF_ENHANCE_DOCS};
}
function jfEnhanceProgress(id,value,label){
  const job=mediaProgressJobs.get(id);
  if(!job||job.status!=='running')return;
  job.percent=Math.max(job.percent||0,Math.min(98,Math.round(value)));if(label)job.label=label;job.updated=Date.now();
}
// Strict, bounded, chunk-safe progress parser. A line/CR must terminate a
// counter; a partial denominator cannot falsely report 100%.
function jfEnhanceFrameParser(total,accept){
  let tail='';
  return chunk=>{
    const lines=(tail+String(chunk)).split(/[\r\n]/);
    tail=lines.pop().slice(-2048);
    for(const line of lines){
      // Video2X emits CR + ESC[K before its progress counter.
      const clean=line.replace(/\x1b\[[0-?]*[ -/]*[@-~]/g,'');
      for(const m of clean.matchAll(/\bframe=\s*(\d+)\s*\/\s*(\d+)(?!\d)/g)){
        const n=Number(m[1]),d=Number(m[2]);
        // Video2X estimates its own denominator from duration/rate; exact total comes from our preflight.
        if(Number.isSafeInteger(d)&&d>=0&&Number.isSafeInteger(n)&&n>=0&&n<=total)accept(n);
      }
    }
  };
}
function jfEnhanceInferenceStats(frames,total,elapsedMs){
  const elapsed=Math.max(0,elapsedMs/1000),fps=elapsed>=2&&frames>0?frames/elapsed:null;
  return {frames,total,elapsedSeconds:Math.floor(elapsed),fps:fps===null?null:Math.round(fps*100)/100,etaSeconds:fps&&frames>=3?Math.ceil((total-frames)/fps):null};
}
function jfEnhanceWorkStats(plan,clock,frames,elapsedMs,lastFrameMs,history,bytes){
  const total=clock.pts.length,base=jfEnhanceInferenceStats(frames,total,elapsedMs);
  const outputPixels=plan.aiW*plan.aiH*16;
  const first=history[0],last=history.at(-1),recent=first&&last&&last.ms-first.ms>=2000?(last.frames-first.frames)*1000/(last.ms-first.ms):null;
  return {...base,width:plan.aiW,height:plan.aiH,outputWidth:plan.aiW*4,outputHeight:plan.aiH*4,profile:plan.profile,backend:'Vulkan / Real-ESRGAN',
    processedPixels:frames*outputPixels,totalPixels:total*outputPixels,secondsPerFrame:frames?elapsedMs/1000/frames:null,
    lastFrameSeconds:Math.floor(Math.max(0,elapsedMs-lastFrameMs)/1000),recentFps:recent===null?null:Math.round(recent*100)/100,
    sourceSeconds:frames?((clock.pts[frames-1]-clock.pts[0])+(frames===total?clock.lastDuration:0))/1e6:0,
    sourceTotalSeconds:(clock.pts.at(-1)-clock.pts[0]+clock.lastDuration)/1e6,
    intermediateBytes:bytes,
    samples:history.slice(1).map((p,i)=>Math.round((p.frames-history[i].frames)*100000/Math.max(1,p.ms-history[i].ms))/100)};
}
function jfEnhanceWorkBytes(paths){
  let sum=0;
  for(const file of paths){try{sum+=fs.statSync(file).size;}catch(error){if(error.code!=='ENOENT')return null;}}
  return sum;
}
function jfEnhanceAssertIntermediate(meta,w,h,frames){
  const v=meta.streams?.find(x=>x.codec_type==='video');
  if(!v||v.codec_name!=='ffv1'||v.width!==w||v.height!==h||Number(v.nb_read_packets)!==frames)
    throw Error('无损中间文件尺寸、编码或包数不一致，未保存结果');
}
async function jfEnhanceProbeIntermediate(file,id){
  // Our FFV1 intermediates are one independently coded video frame per packet.
  // Demux to count packets instead of decoding the large 4x stream twice.
  const result=await runCommand('ffprobe',['-v','error','-select_streams','v:0','-count_packets','-show_entries','stream=codec_type,codec_name,width,height,nb_read_packets','-of','json',file],{stdio:['ignore','pipe','pipe'],captureStdout:true,progressId:id});
  return JSON.parse(result.stdout);
}
// v7.200: packet evidence is independent of CLI progress. Never assign
// the probe to the job's child slot (cancel must still target Video2X).
function jfEnhanceFailureDiagnostic(error,context){
  const code=error.exitCode,signal=error.exitSignal;
  const hex=Number.isInteger(code)?'0x'+(code>>>0).toString(16).toUpperCase().padStart(8,'0'):'';
  const reasons={'0xC0000005':'Windows 访问冲突（引擎或驱动内部异常）','0xC000001D':'非法 CPU 指令','0xC0000135':'缺少 DLL','0xC000007B':'DLL 或可执行文件格式不兼容','0xC0000409':'Windows 快速失败（需进一步检查）'};
  const clean=s=>String(s||'').replace(/\x1b\[[0-?]*[ -/]*[@-~]/g,'').split(/[\r\n]+/).map(x=>x.trim()).filter(x=>x&&!/^frame=/.test(x));
  const lines=[...clean(error.stdoutTail),...clean(error.stderrTail)];
  const important=[...new Set(lines.filter(x=>/\[(error|critical|warning|warn)\]|\b(error|failed|fatal|exception|out of memory|vk_error|assertion)\b/i.test(x)))].slice(-8);
  const detail=important.length?important:lines.slice(-6);
  const prefix='Video2X 推理未完成 · '+context;
  const exit=Number.isInteger(code)?'退出码 '+code+' ('+hex+')':signal?'退出信号 '+signal:'未取得退出码';
  return [prefix,exit,reasons[hex]||'',important.length?'引擎报错：':detail.length?'最近日志（不一定是错误原因）：':'',...detail,!lines.length?String(error.message||error):''].filter(Boolean).join('\n').slice(0,6000);
}
function jfEnhanceOutputCount(meta,plan,total){
  const v=meta?.streams?.find(x=>x.codec_type==='video'),n=Number(v?.nb_read_packets);
  return v&&v.codec_name==='ffv1'&&v.width===plan.aiW*4&&v.height===plan.aiH*4&&Number.isSafeInteger(n)&&n>=0&&n<=total?n:null;
}
function jfEnhanceOutputProbeDelay(bytes){
  return Math.max(15000,Math.min(120000,Math.ceil(bytes/(128*1024**2))*15000));
}
function jfEnhanceMonitorOutput(file,plan,total,accept){
  let stopped=false,pending=null,lastSize=-1,lastProbe=0;
  const poll=()=>{
    if(stopped||pending)return;
    let size;try{size=fs.statSync(file).size;}catch{return;}
    if(!size||size===lastSize||Date.now()-lastProbe<jfEnhanceOutputProbeDelay(size))return;
    lastSize=size;lastProbe=Date.now();
    pending=runCommand('ffprobe',['-v','error','-select_streams','v:0','-count_packets','-show_entries','stream=codec_type,codec_name,width,height,nb_read_packets','-of','json',file],{stdio:['ignore','pipe','pipe'],captureStdout:true,timeoutMs:12000})
      .then(r=>{if(stopped)return;const n=jfEnhanceOutputCount(JSON.parse(r.stdout),plan,total);if(n!==null)accept(n);else lastSize=-1;})
      .catch(()=>{lastSize=-1;})
      .finally(()=>{pending=null;});
  };
  const timer=setInterval(poll,3000);timer.unref?.();poll();
  return async()=>{stopped=true;clearInterval(timer);if(pending)await pending;};
}
function jfEnhanceChunkRanges(total,size=16){
  if(!Number.isSafeInteger(total)||total<1||total>14400||!Number.isSafeInteger(size)||size<1||size>64)throw Error('分段帧数无效');
  return Array.from({length:Math.ceil(total/size)},(_,i)=>({index:i,start:i*size,end:Math.min(total,(i+1)*size)}));
}
async function jfEnhanceHashFile(file,id){
  const hash=crypto.createHash('sha256');
  for await(const bytes of fs.createReadStream(file)){assertMediaNotCancelled(id);hash.update(bytes);}
  return hash.digest('hex');
}
function jfEnhanceCheckpointRoot(key){
  if(!/^[a-f0-9]{16}$/.test(String(key)))throw Error('视频编号无效');
  return path.join(CACHE_DIR,'.jf-ai-checkpoints',key);
}
function jfEnhanceCheckpointClear(key){
  if(jfEnhanceJobs.size||jfEnhanceInstalling)throw Error('请先结束增强任务');
  const root=jfEnhanceCheckpointRoot(key);
  // Only our own deterministic cache path, never a media path from the client.
  if(fs.existsSync(root))fs.rmSync(root,{recursive:true,force:true});
}
async function jfEnhanceCheckpointIdentity(source,engine,plan,clock,rotate,id){
  const modelDir=path.join(path.dirname(engine.file),'models','realesrgan');
  const modelFiles=['realesrgan-plus-x4.param','realesrgan-plus-x4.bin'].map(x=>path.join(modelDir,x));
  // The resumable implementation is limited to an identifiable on-disk
  // official engine/model layout; do not reuse unverifiable AppImage contents.
  if(!modelFiles.every(x=>fs.existsSync(x)))throw Error('断点续作需可读取的 Video2X 模型目录；可关闭断点续作使用普通模式。');
  const hashes=[];
  for(const f of [source,engine.file,...modelFiles])hashes.push(await jfEnhanceHashFile(f,id));
  const ff=await runCommand('ffmpeg',['-version'],{stdio:['ignore','pipe','pipe'],captureStdout:true,progressId:id});
  const payload={revision:1,hashes,ffmpeg:ff.stdout.split(/\r?\n/)[0],plan,clock,rotate,engine:engine.version,chunkSize:16};
  return crypto.createHash('sha256').update(JSON.stringify(payload)).digest('hex');
}
function jfEnhanceCheckpointPaths(root,range){
  const stem='chunk-'+String(range.index).padStart(4,'0');
  return {input:path.join(root,stem+'.input.mkv'),partial:path.join(root,stem+'.part.mkv'),video:path.join(root,stem+'.mkv'),meta:path.join(root,stem+'.json'),tempMeta:path.join(root,stem+'.json.tmp')};
}
async function jfEnhanceVerifyChunk(files,range,plan,id){
  try{
    const record=JSON.parse(fs.readFileSync(files.meta,'utf8'));
    if(record.start!==range.start||record.end!==range.end||record.sha256!==await jfEnhanceHashFile(files.video,id))return false;
    jfEnhanceAssertIntermediate(await jfEnhanceProbeIntermediate(files.video,id),plan.aiW*4,plan.aiH*4,range.end-range.start);
    return true;
  }catch(error){assertMediaNotCancelled(id);return false;}
}
function jfEnhanceCheckpointBytes(root){
  let sum=0;
  try{for(const e of fs.readdirSync(root,{withFileTypes:true}))if(e.isFile()&&e.name.endsWith('.mkv'))sum+=fs.statSync(path.join(root,e.name)).size;}catch{return null;}
  return sum;
}
async function jfEnhanceProcessCheckpointed({source,pre,enh,engine,plan,clock,rotate,key,id,runInference,onResume,onCheckpoint,assertDisk}){
  const root=jfEnhanceCheckpointRoot(key),identity=await jfEnhanceCheckpointIdentity(source,engine,plan,clock,rotate,id);
  fs.mkdirSync(root,{recursive:true});
  const dir=path.join(root,identity);
  const other=fs.readdirSync(root).filter(x=>/^[a-f0-9]{64}$/.test(x)&&x!==identity);
  if(other.length)throw Error('已有不同参数或模型的断点。请使用原参数继续，或在增强面板清理该视频断点后重试。');
  fs.mkdirSync(dir,{recursive:true});
  const ranges=jfEnhanceChunkRanges(clock.pts.length),ready=new Set(),{num,den}=clock.rate;
  for(const range of ranges){
    assertMediaNotCancelled(id);assertDisk();
    const f=jfEnhanceCheckpointPaths(dir,range);
    if(await jfEnhanceVerifyChunk(f,range,plan,id))ready.add(range.index);
    else for(const x of Object.values(f))fs.rmSync(x,{force:true});
  }
  const reused=ranges.filter(r=>ready.has(r.index)).reduce((n,r)=>n+r.end-r.start,0);
  onResume(reused,dir);
  let done=reused;
  for(const range of ranges){
    if(ready.has(range.index))continue;
    assertMediaNotCancelled(id);assertDisk();
    const f=jfEnhanceCheckpointPaths(dir,range),count=range.end-range.start;
    try{
      await runCommand('ffmpeg',['-hide_banner','-loglevel','error','-nostdin','-y','-xerror','-i',pre,'-map','0:v:0','-an','-vf','trim=start_frame='+range.start+':end_frame='+range.end+',settb=1/'+num+',setpts=N*'+den,'-r',num+'/'+den,'-fps_mode','cfr','-c:v','ffv1','-pix_fmt','yuv444p',f.input],{stdio:['ignore','ignore','pipe'],progressId:id});
      jfEnhanceAssertIntermediate(await jfEnhanceProbeIntermediate(f.input,id),plan.aiW,plan.aiH,count);
      await runInference(f.input,f.partial,count,done);
      assertMediaNotCancelled(id);assertDisk();
      jfEnhanceAssertIntermediate(await jfEnhanceProbeIntermediate(f.partial,id),plan.aiW*4,plan.aiH*4,count);
      const sha256=await jfEnhanceHashFile(f.partial,id);
      fs.renameSync(f.partial,f.video);
      fs.writeFileSync(f.tempMeta,JSON.stringify({start:range.start,end:range.end,sha256}),{flag:'wx'});
      fs.renameSync(f.tempMeta,f.meta);
      done+=count;onCheckpoint(done);
    }finally{for(const x of [f.input,f.partial,f.tempMeta])try{fs.rmSync(x,{force:true});}catch{}}
  }
  // Fixed internally generated basenames; no user-controlled concat syntax.
  const list=path.join(dir,'concat.ffconcat');
  fs.writeFileSync(list,'ffconcat version 1.0\n'+ranges.map(r=>"file 'chunk-"+String(r.index).padStart(4,'0')+".mkv'").join('\n')+'\n','utf8');
  await runCommand('ffmpeg',['-hide_banner','-loglevel','error','-nostdin','-y','-xerror','-f','concat','-safe','1','-i',list,'-map','0:v:0','-an','-c:v','copy',enh],{stdio:['ignore','ignore','pipe'],progressId:id});
  jfEnhanceAssertIntermediate(await jfEnhanceProbeIntermediate(enh,id),plan.aiW*4,plan.aiH*4,clock.pts.length);
  return dir;
}
async function jfEnhanceProbe(file,id=null,withFrames=false){
  const args=['-v','error'];
  if(withFrames)args.push('-select_streams','v:0','-show_frames','-show_entries','frame=best_effort_timestamp_time,duration_time,pkt_duration_time:stream=index,codec_type,codec_name,width,height,pix_fmt,sample_aspect_ratio,avg_frame_rate,r_frame_rate,start_time,duration,color_transfer,color_primaries,color_space:stream_side_data=rotation:format=start_time,duration');
  else args.push('-show_streams','-show_format');
  const result=await runCommand('ffprobe',[...args,'-of','json',file],{stdio:['ignore','pipe','pipe'],captureStdout:true,progressId:id});
  return JSON.parse(result.stdout);
}
function jfEnhanceCheckFrames(expected,actual){
  if(expected.length!==actual.length)throw Error('AI 输出帧数不一致，已取消保存');
  const base=expected[0],out=actual[0];
  for(let i=0;i<expected.length;i++)if(Math.abs((expected[i]-base)-(actual[i]-out))>2000)throw Error('AI 输出时间戳不一致，已取消保存');
}
async function jfEnhancePublish(temp,item,plan,settings,engineVersion){
  const stat=fs.statSync(temp);
  let name;
  do{name=HASH_ENABLED?makeManagedName((item.originalName||item.title||item.key)+'-AI',stat):uniqueVisibleName(targetDir,safeGeneratedFilename((item.title||'视频')+' - AI增强.mp4'));}
  while(fs.existsSync(path.join(targetDir,name))||catalog.items.some(x=>x.managedName===name));
  const final=path.join(targetDir,name),title=(item.title||'视频')+' · AI增强';
  const out={key:hashKey(HASH_ENABLED?name:'root/'+name),managedName:name,originalName:HASH_ENABLED?title+'.mp4':name,originalExt:'.mp4',kind:'video',mime:'video/mp4',relativeDir:'root',title,creator:item.creator||'',rating:Number(item.rating||0),tags:Array.isArray(item.tags)?item.tags.slice():[],rotation:0,seamlessClipLoop:item.seamlessClipLoop===true,enhancementSourceKey:item.key,enhancementModel:'Real-ESRGAN',enhancementEngineVersion:engineVersion,enhancementSettings:{...settings,width:plan.w,height:plan.h,modelInputWidth:plan.aiW,modelInputHeight:plan.aiH,profile:plan.profile,exportCrf:plan.exportCrf},cover:'',coverTime:0,duration:0,durationText:'',width:0,height:0,resolution:'',codec:'',size:stat.size,sizeText:formatBytes(stat.size),importedAt:new Date().toISOString(),modifiedTimeMs:stat.mtimeMs,modifiedAt:new Date(stat.mtimeMs).toISOString(),fingerprint:stat.size+'-'+Math.floor(stat.mtimeMs),state:'ready'};
  try{
    fs.renameSync(temp,final);Object.assign(out,await probeVideo(final));
    if(!NO_SCREENSHOT&&out.duration)await writeCover(out,out.duration*.35);
    catalog.items.push(out);
    try{saveCatalog();}catch(e){catalog.items=catalog.items.filter(x=>x!==out);throw e;}
    return out;
  }catch(e){try{removeCover(out);}catch{}try{fs.rmSync(final,{force:true});}catch{}throw e;}
}
async function jfEnhanceVideo(key,settings,id){
  const item=requiredVideo(key),engine=jfEnhanceFindEngine();
  if(!engine||!HAS_FFPROBE)throw Error('请先安装 Video2X 6.4 CLI、FFmpeg 和 FFprobe');
  if(jfHlsIsPlaylist(item))throw Error('暂不支持直接增强 HLS，请先转换为本地视频');
  if(jfEnhanceJobs.size||jfEnhanceInstalling)throw Error('已有 AI 增强或安装任务正在运行');
  if(Number(item.duration)>180.5)throw Error('当前版本支持最长 3 分钟视频');
  jfEnhanceJobs.add(key);
  let dir=null,diskTimer=null,diskError=null,checkpointDir=null,completed=false;
  try{
    assertMediaNotCancelled(id);
    const source=managedPath(item),sourceStat=fs.statSync(source);
    jfEnhanceProgress(id,1,'AI 视频增强 · 检查视频');
    const sourceMeta=await jfEnhanceProbe(source,id),meta=await jfEnhanceProbe(source,id,true);
    const v=meta.streams.find(x=>x.codec_type==='video'),audio=sourceMeta.streams.find(x=>x.codec_type==='audio');
    const clock=jfEnhanceClock(meta),{num,den,fps}=clock.rate;
    const duration=Math.max(1,(clock.pts.at(-1)-clock.pts[0]+clock.lastDuration)/1e6);
    if(!v||!['yuv420p','yuvj420p','yuv422p','yuvj422p','yuv444p','yuvj444p','nv12','rgb24','bgr24','gbrp'].includes(v.pix_fmt)||['smpte2084','arib-std-b67'].includes(v.color_transfer)||v.color_primaries==='bt2020')throw Error('暂不支持 HDR、广色域或高位深视频，避免错误转换颜色');
    if(v.sample_aspect_ratio&&!['1:1','0:1','N/A'].includes(v.sample_aspect_ratio))throw Error('暂不支持非方形像素视频');
    const matrix=Number(v.side_data_list?.find(x=>Number.isFinite(x.rotation))?.rotation||0);
    const extra=Number(item.rotation||0),rotation=((matrix+extra)%360+360)%360;
    if(![0,90,180,270].includes(rotation)||![0,90,180,270].includes(extra))throw Error('暂不支持非直角旋转');
    const swap=rotation===90||rotation===270,plan=jfEnhancePlan(swap?v.height:v.width,swap?v.width:v.height,settings.mode,settings.strength,settings.profile);
    const rotate=({90:'transpose=clock',180:'hflip,vflip',270:'transpose=cclock'})[extra]||'';
    // Bounded lossless work area: estimate raw worst-case intermediates;
    // fail early rather than exhausting the media drive.
    dir=fs.mkdtempSync(path.join(CACHE_DIR,'.jf-enhance-'));
    const pre=path.join(dir,'input.mkv'),enh=path.join(dir,'enhanced.mkv'),out=path.join(dir,'result.mp4'),script=path.join(dir,'blend.ffscript');
    const free=jfEnhanceFreeBytes(dir),need=jfEnhanceDiskEstimate(plan,clock.pts.length)*(settings.resume?2:1);
    if(free!==null&&free<need)throw Error('临时磁盘可用空间不足：预计需要 '+Math.ceil(need/1073741824)+' GB（非精确上限），不会降低画质。');
    if((plan.profile==='extreme'||settings.resume)&&free!==null){
      const checkDisk=()=>{
        if(diskError)return;
        try{
          if(jfEnhanceFreeBytes(dir)>=2*1024**3)return;
          diskError=Error('AI 增强临时磁盘剩余不足 2 GiB，已停止处理；原片及已验证断点保留。');
        }catch(error){diskError=Error('无法继续核实临时磁盘空间：'+error.message);}
        const child=mediaProgressJobs.get(id)?.child;
        if(child)try{child.kill('SIGKILL');}catch{}
      };
      diskTimer=setInterval(checkDisk,1000);diskTimer.unref?.();
    }
    const assertDisk=()=>{if(diskError)throw diskError;};
    // Video2X internally uses a frame index clock. Supply every source frame
    // at a rational constant cadence, then restore its original PTS at export.
    const preFilter=(rotate?rotate+',':'')+`scale=${plan.aiW}:${plan.aiH}:flags=lanczos,setsar=1,settb=1/${num},setpts=N*${den}`;
    jfEnhanceProgress(id,3,'AI 视频增强 · 准备无损帧');
    await runCommand('ffmpeg',['-hide_banner','-loglevel','error','-nostdin','-y','-i',source,'-map','0:v:0','-an','-sn','-dn','-vf',preFilter,'-r',num+'/'+den,'-fps_mode','cfr','-c:v','ffv1','-pix_fmt','yuv444p','-metadata:s:v:0','rotate=0',pre],{stdio:['ignore','ignore','pipe'],progressId:id,progressDuration:duration,progressTotal:duration*6.5});
    assertDisk();
    const prepared=await jfEnhanceProbeIntermediate(pre,id);
    jfEnhanceAssertIntermediate(prepared,plan.aiW,plan.aiH,clock.pts.length);
    assertMediaNotCancelled(id);jfEnhanceProgress(id,16,'AI 视频增强 · 神经网络推理');
    const started=Date.now(),total=clock.pts.length,job=mediaProgressJobs.get(id);
    let frames=0,lastFrameMs=0,outputFrames=0,cliFrames=0,reusedFrames=0,savedFrames=0,checkpointRoot=null,rateStart=started;
    const history=[{ms:0,frames:0}];
    const publishStats=()=>{
      if(!job||job.status!=='running')return;
      const elapsed=Date.now()-started;
      if(elapsed-history.at(-1).ms>=950){
        history.push({ms:elapsed,frames});
        if(history.length>31)history.shift();
      }
      let bytes=jfEnhanceWorkBytes([pre,enh]);
      if(checkpointRoot){const extra=jfEnhanceCheckpointBytes(checkpointRoot);bytes=bytes===null||extra===null?null:bytes+extra;}
      const stats=jfEnhanceWorkStats(plan,clock,frames,elapsed,lastFrameMs,history,bytes);
      const work=jfEnhanceInferenceStats(Math.max(0,frames-reusedFrames),total-reusedFrames,Date.now()-rateStart);
      if(reusedFrames){stats.fps=work.fps;stats.etaSeconds=work.etaSeconds;stats.secondsPerFrame=frames>reusedFrames?(Date.now()-rateStart)/1000/(frames-reusedFrames):null;}
      job.inference={...stats,outputFrames,cliFrames,reusedFrames,savedFrames,resumable:!!settings.resume,counterSource:outputFrames>cliFrames?'output':'cli'};
      jfEnhanceProgress(id,16+68*frames/total);
    };
    const accept=(n,kind)=>{
      if(kind==='output')outputFrames=Math.max(outputFrames,n);
      else cliFrames=Math.max(cliFrames,n);
      if(n>frames){frames=n;lastFrameMs=Date.now()-started;}
    };
    const runInference=async(input,output,count,offset)=>{
      const cli=n=>accept(offset+n,'cli'),disk=n=>accept(offset+n,'output');
      const stop=jfEnhanceMonitorOutput(output,plan,count,disk);
      try{
        await runCommand(engine.file,['-i',input,'-o',output,'-p','realesrgan','--realesrgan-model',plan.model,'-s','4','-c','ffv1','--pix-fmt','yuv444p','--no-copy-streams'],{
          cwd:path.dirname(engine.file),stdio:['ignore','pipe','pipe'],progressId:id,diagnosticExit:true,
          onStdout:jfEnhanceFrameParser(count,cli),onStderr:jfEnhanceFrameParser(count,cli)
        });
      }catch(error){assertMediaNotCancelled(id);throw Error(jfEnhanceFailureDiagnostic(error,'帧 '+(offset+1)+'–'+(offset+count)+' / '+total+' · '+(settings.resume?'断点模式':'连续模式')+' · 已验证 '+savedFrames+' 帧'));}
      finally{await stop();}
    };
    publishStats();
    const tick=setInterval(publishStats,1000);tick.unref?.();
    try{
      if(settings.resume){
        checkpointDir=await jfEnhanceProcessCheckpointed({source,pre,enh,engine,plan,clock,rotate,key,id,runInference,assertDisk,
          onResume:(n,root)=>{checkpointRoot=root;reusedFrames=savedFrames=frames=outputFrames=cliFrames=n;rateStart=Date.now();lastFrameMs=rateStart-started;history.splice(0,history.length,{ms:lastFrameMs,frames:n});},
          onCheckpoint:n=>{savedFrames=n;accept(n,'output');}});
      }else await runInference(pre,enh,total,0);
    }finally{clearInterval(tick);if(job)delete job.inference;}
    assertMediaNotCancelled(id);
    assertDisk();
    const actual=await jfEnhanceProbeIntermediate(enh,id);
    jfEnhanceAssertIntermediate(actual,plan.aiW*4,plan.aiH*4,clock.pts.length);
    jfEnhanceProgress(id,85,'AI 视频增强 · 高画质合成');
    fs.writeFileSync(script,jfEnhanceBlendFilter(plan,clock,rotate),'utf8');
    const colorArgs=[];
    for(const [flag,value] of [['-colorspace',v.color_space],['-color_primaries',v.color_primaries],['-color_trc',v.color_transfer]])if(value&&!['unknown','reserved','unspecified','gbr'].includes(value))colorArgs.push(flag,value);
    await runCommand('ffmpeg',['-hide_banner','-loglevel','error','-nostdin','-y','-xerror','-i',source,'-i',enh,'-filter_complex_script',script,'-map','[out]','-map','0:a:0?','-sn','-dn',...jfEnhanceExportArgs(plan),'-bf','0','-enc_time_base','1:1000000','-bsf:v','setts=duration='+clock.lastDuration,'-pix_fmt','yuv420p',...colorArgs,'-c:a',audio?.codec_name==='aac'?'copy':'aac',...(audio?.codec_name==='aac'?[]:['-b:a','256k']),'-metadata:s:v:0','rotate=0','-movflags','+faststart',out],{stdio:['ignore','ignore','pipe'],progressId:id,progressDuration:duration,progressBase:duration*5.5,progressTotal:duration*6.5});
    assertMediaNotCancelled(id);
    assertDisk();
    const check=await jfEnhanceProbe(out,id,true),resultClock=jfEnhanceClock(check),resultMeta=await jfEnhanceProbe(out,id);
    jfEnhanceCheckFrames(clock.pts,resultClock.pts);
    if(Math.abs(clock.lastDuration-resultClock.lastDuration)>2000)throw Error('增强结果末帧时长异常，未保存');
    const resultV=resultMeta.streams.find(x=>x.codec_type==='video'),resultA=resultMeta.streams.find(x=>x.codec_type==='audio');
    if(resultV.width!==plan.w||resultV.height!==plan.h||!!audio!==!!resultA)throw Error('增强结果流信息不匹配');
    const beforeDuration=Number(sourceMeta.format.duration),afterDuration=Number(resultMeta.format.duration);
    if(Number.isFinite(beforeDuration)&&Number.isFinite(afterDuration)&&Math.abs(beforeDuration-afterDuration)>Math.max(.12,2/fps))throw Error('增强结果时长异常，未保存');
    if(audio&&resultA){
      const prior=Number(audio.start_time||0)-Number(v.start_time||0),next=Number(resultA.start_time||0)-Number(resultV.start_time||0);
      if(Math.abs(prior-next)>Math.max(.08,2/fps))throw Error('音画时间偏移异常，未保存');
    }
    const stat=fs.statSync(source);if(stat.size!==sourceStat.size||stat.mtimeMs!==sourceStat.mtimeMs)throw Error('原视频在处理期间发生变化，未保存');
    assertDisk();
    if(diskTimer){clearInterval(diskTimer);diskTimer=null;}
    assertMediaNotCancelled(id);jfEnhanceProgress(id,98,'AI 视频增强 · 保存结果');
    const result=await jfEnhancePublish(out,item,plan,settings,engine.version);completed=true;return result;
  }catch(error){throw diskError||error;}finally{if(diskTimer)clearInterval(diskTimer);jfEnhanceJobs.delete(key);if(dir)try{fs.rmSync(dir,{recursive:true,force:true});}catch{}if(completed&&checkpointDir)try{fs.rmSync(checkpointDir,{recursive:true,force:true});}catch{}}
}
