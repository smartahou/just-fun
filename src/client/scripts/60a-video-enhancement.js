
let jfEnhancePending=false;
function jfEnhanceCompare(original,result){
  const {d,body}=jfPrefDialog('AI 增强 · 原片对比');
  d.classList.add('jfEnhanceCompare');const note=document.createElement('p');note.textContent='同时间播放对比 · 左原片 / 右增强版 · 默认静音';body.append(note);
  const stage=document.createElement('div');stage.className='jfEnhanceStage';const videos=[];
  for(const [label,item] of [['原片',original],['增强版',result]]){
    const col=document.createElement('section'),title=document.createElement('span'),v=document.createElement('video');
    title.textContent=label+' · '+(item.resolution||'');v.src=item.videoUrl||item.mediaUrl;v.muted=true;v.playsInline=true;v.preload='metadata';v.controls=videos.length===0;v.dataset.independentVolume='1';
    col.append(title,v);stage.append(col);videos.push(v);
  }
  body.append(stage);
  const [a,b]=videos;
  const sync=()=>{if(b.readyState>=1&&Math.abs(a.currentTime-b.currentTime)>.12)try{b.currentTime=a.currentTime;}catch{}};
  a.addEventListener('play',()=>{sync();b.play().catch(()=>{});});
  a.addEventListener('pause',()=>b.pause());a.addEventListener('seeking',sync);a.addEventListener('timeupdate',sync);a.addEventListener('ratechange',()=>{b.playbackRate=a.playbackRate;});
  d.addEventListener('close',()=>{a.pause();b.pause();},{once:true});
}
async function jfOpenVideoEnhancement(item,button){
  if(!item||item.kind!=='video'||jfEnhancePending)return;
  const {d,body}=jfPrefDialog('AI 视频增强');d.classList.add('jfEnhanceDialog');
  body.innerHTML='<p class="jfEnhanceIntro">Real-ESRGAN 本地神经网络复原 · 原文件保留</p>'+
    '<div class="jfEnhanceStatus" role="status">正在检查本机 AI 引擎…</div>'+
    '<div class="jfEnhanceSetup" hidden><p>首次使用需安装官方 Video2X 6.4 引擎（约 197 MB）。在服务器电脑上可以一键安装，下载后自动校验 SHA-256；也可以手动解压。</p><div class="jfEnhanceButtons"><button type="button" data-install hidden>一键安装 AI 引擎</button><a href="https://github.com/k4yt3x/video2x/releases/download/6.4.0/video2x-windows-amd64.zip" target="_blank" rel="noopener noreferrer">官方 Windows 下载</a><a href="https://aka.ms/vc14/vc_redist.x64.exe" target="_blank" rel="noopener noreferrer">微软 VC++ x64 运行库</a><a href="https://docs.video2x.org/installing/windows.html" target="_blank" rel="noopener noreferrer">安装说明</a><button type="button" data-refresh>重新检测</button></div></div>'+
    '<label class="jfEnhanceField"><span>输出尺寸</span><select data-mode><option value="auto">智能 · 低清放大 / 高清原尺寸</option><option value="native">保持原尺寸 · 修复细节</option><option value="2x">2 倍放大（最长边不超过 4096）</option><option value="4x">4 倍放大（最长边不超过 4096）</option></select></label>'+
    '<label class="jfEnhanceField"><span>推理档位</span><select data-profile><option value="fast">快速 · 内部长边 ≤720</option><option value="balanced">均衡 · 内部长边 ≤960</option><option value="quality" selected>高画质 · 内部长边 ≤1440（原方案）</option><option value="extreme">极致画质 · 原始尺寸推理 / CRF 10</option></select></label>'+
    '<p class="jfEnhanceNote" data-profile-note>极致档不缩小 AI 输入，原片长边须≤2048，最终输出仍受4096限制；编码 CRF 10 / slow，可能非常慢且占用大量临时空间。快速档可能损失细节。</p>'+
    '<label class="jfEnhanceField"><span>复原强度</span><select data-strength><option value="natural">自然 · 保留原片纹理</option><option value="strong">强力 · 更多 AI 细节</option></select></label>'+
    '<label class="jfEnhanceField"><span>长任务保护</span><select data-resume><option value="yes" selected>断点续作 · 每16帧保存</option><option value="no">连续推理 · 不保存断点</option></select></label><p class="jfEnhanceNote">续作保留已完整验证的无损片段；重启后对同一视频使用相同设置即可继续。片段初始化会增加开销；更多临时磁盘空间。</p><div class="jfEnhanceButtons"><button type="button" data-clear-checkpoint>清理此视频的断点</button></div>'+
    '<p class="jfEnhanceNote">使用真实 AI 模型增强低清、压缩损伤与轻微模糊。模型可能重建并非真实的细节；不插帧，不改变播放速度，不等于专用多帧去模糊。默认高画质保留原有复原方案，极致档保留原始输入像素并降低有损编码损失。适合最长 3 分钟的 SDR 视频。</p>'+
    '<div class="jfEnhanceButtons"><button type="button" data-start disabled>开始增强</button></div>';
  const status=body.querySelector('.jfEnhanceStatus'),setup=body.querySelector('.jfEnhanceSetup'),start=body.querySelector('[data-start]'),install=body.querySelector('[data-install]');
  const refresh=async()=>{start.disabled=true;status.textContent='正在检查本机 AI 引擎…';try{const s=await fetch('/api/video-enhance/status',{cache:'no-store'}).then(r=>r.json());if(!d.open)return;setup.hidden=!!s.available;install.hidden=!s.autoInstall||!!s.version||s.installed;install.disabled=!!s.busy;start.disabled=!s.available||s.busy;status.textContent=s.available?(s.busy?'已有任务正在处理':'Video2X '+s.version+' · Real-ESRGAN 已就绪'):s.diagnostic?(s.installed?'引擎已安装，无需重复下载。':'引擎检测失败。')+s.diagnostic:s.ffmpeg?'尚未检测到 Video2X 6.4 CLI':'需要 FFmpeg 和 FFprobe';}catch(e){if(d.open)status.textContent='检测失败：'+e.message;}};
  body.querySelector('[data-refresh]').onclick=refresh;
  install.onclick=async()=>{
    if(install.disabled||jfEnhancePending)return;
    if(!confirm('下载并安装官方 Video2X 6.4.0 引擎（约 197 MB）？视频不会上传。'))return;
    jfEnhancePending=true;install.disabled=true;d.close();
    const task=jfStartMediaProgress('安装 AI 引擎');let ok=false;
    try{await mediaPost('/api/video-enhance/install',{jobId:task.id});ok=true;alert('AI 引擎已安装，请重新打开 AI 画质增强。');}
    catch(e){alert('AI 引擎安装未完成：'+e.message+'\n请重新打开增强面板查看具体诊断；如有运行库问题，先安装或修复 VC++ x64。');}
    finally{task.done(ok);jfEnhancePending=false;}
  };
  body.querySelector('[data-clear-checkpoint]').onclick=async()=>{
    if(jfEnhancePending||!confirm('删除这个视频已完成的 AI 推理断点？不会删除原片或已导出的增强视频。'))return;
    try{await mediaPost('/api/video-enhance/checkpoint/clear',{key:item.key});alert('已清理该视频的断点。');}
    catch(e){alert('清理失败：'+e.message);}
  };
  start.onclick=async()=>{
    if(start.disabled||jfEnhancePending)return;
    const mode=body.querySelector('[data-mode]').value,strength=body.querySelector('[data-strength]').value,profile=body.querySelector('[data-profile]').value,resume=body.querySelector('[data-resume]').value==='yes';
    if(profile==='extreme'&&!confirm('极致画质将使用原尺寸逐帧推理及 CRF 10 编码，可能占用大量磁盘和时间；不会自动降低画质。继续？'))return;
    jfEnhancePending=true;if(button)button.disabled=true;d.close();
    const task=jfStartMediaProgress('AI 视频增强');let ok=false;
    try{const data=await mediaPost('/api/video-enhance',{key:item.key,mode,strength,profile,resume,jobId:task.id});ok=true;await load();jfEnhanceCompare(item,data.item);}
    catch(e){alert('AI 增强未完成：'+e.message+(resume?'\n完整验证的断点会保留；相同设置可继续。可选择连续推理对照排查。':''));}
    finally{task.done(ok);jfEnhancePending=false;if(button?.isConnected)button.disabled=false;}
  };
  refresh();
}
document.getElementById('feedVideoEnhance')?.addEventListener('click',()=>{
  const item=allItems.find(x=>x.key===currentFeedKey);
  if(item)jfOpenVideoEnhancement(item,document.getElementById('feedVideoEnhance'));
});
