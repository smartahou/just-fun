
/* Shared realtime audio enhancement. Video/PiP and music have separate profiles.
 * Never create MediaElementAudioSource until a running context is available. */
const JF_AUDIO_KEY='justfun-audio-enhancement-v1';
// RNNoise is an opt-in for one playback, never a video profile default.
const jfVideoNoise=new WeakMap();
function jfAudioUsesAI(noise){return noise==='medium'||noise==='strong';}
function jfAudioProfile(kind,value){
  const s=jfAudioSettings(value);
  if(kind==='video'&&jfAudioUsesAI(s.noise))s.noise='off';
  return s;
}
let jfAudioProfiles={video:jfAudioSettings(),audio:jfAudioSettings()};
try{const stored=JSON.parse(localStorage.getItem(JF_AUDIO_KEY)||'{}');for(const k of ['video','audio'])jfAudioProfiles[k]=jfAudioProfile(k,stored?.[k]||{});}catch{}
function jfAudioCurrent(media,kind){
  const profile=jfAudioProfiles[kind],noise=kind==='video'&&jfVideoNoise.get(media);
  return noise?{...profile,noise}:profile;
}
function jfAudioResetVideoNoise(media){
  if(!jfVideoNoise.delete(media))return;
  const panel=jfAudioPanels.get(media.ownerDocument);
  if(panel?.media===media)panel.dialog.close();
  // Fullscreen and PiP reuse the same element. Stop even a pending worklet
  // before loading the next source, without disconnecting native playback.
  jfAudioRelease(media,true);
}
let jfAudioContext=null,jfAudioDynamicsLoad=null,jfAudioRnnoiseLoad=null,jfAudioResume=null;
const jfAudioRecords=new WeakMap(),jfAudioLive=new Set(),jfAudioPanels=new WeakMap();
const JF_AUDIO_PANEL_CSS=`
.jfAudioEnhanceDialog{box-sizing:border-box;width:min(390px,calc(100vw - 20px));max-height:calc(100vh - 20px);overflow:auto;border:1px solid #8395ad55;border-radius:15px;padding:17px;background:#141b27;color:#e7eef8;box-shadow:0 18px 60px #0009;font:14px/1.45 system-ui,sans-serif}
.jfAudioEnhanceDialog::backdrop{background:#0006}.jfAudioEnhanceDialog *{box-sizing:border-box}.jfAudioEnhanceDialog button,.jfAudioEnhanceDialog select{font:inherit;color:inherit;background:#222e3e;border:1px solid #7e94ae55;border-radius:8px;padding:7px 10px;cursor:pointer}.jfAudioEnhanceDialog button:hover{background:#30445d}.jfAudioEnhanceDialog button[aria-pressed=true]{border-color:#83b7ef;background:#32547c}.jfAudioEnhanceHead,.jfAudioEnhanceRow{display:flex;align-items:center;justify-content:space-between;gap:10px}.jfAudioEnhanceHead{margin-bottom:12px}.jfAudioEnhanceHead strong{font-size:18px}.jfAudioEnhanceHead button{padding:2px 10px;font-size:20px}.jfAudioEnhancePresets{display:flex;gap:6px;flex-wrap:wrap;margin-bottom:13px}.jfAudioEnhanceRow{padding:9px 0}.jfAudioEnhanceRow label{display:flex;flex-direction:column;gap:2px}.jfAudioEnhanceRow small,.jfAudioEnhanceNote{font-size:12px;color:#a7b7ca}.jfAudioEnhanceDialog input[type=range]{width:100%;accent-color:#83b7ef}.jfAudioEnhanceDialog input[type=checkbox]{accent-color:#83b7ef;width:19px;height:19px}.jfAudioEnhanceGainValue{font-size:22px;font-weight:650;font-variant-numeric:tabular-nums}.jfAudioEnhanceStatus{margin-top:10px;padding:8px 10px;background:#0b111b;border-radius:7px;font-size:12px;color:#a9c9ec;min-height:32px}.jfAudioEnhanceNote{margin:8px 0 0}
`;
function jfAudioKind(media){
  if(!media?.isConnected)return null;
  if(media.dataset?.jfAudioKind==='video')return 'video';
  if(media.matches?.('#audioDock audio'))return 'audio';
  if(media.matches?.('#feedScroller video.feedVideo')&&feedAudibleVideo()===media)return 'video';
  return null;
}
function jfAudioStatus(media,message){
  const rec=jfAudioRecords.get(media);if(rec)rec.status=message;
  const panel=jfAudioPanels.get(media.ownerDocument);
  if(panel?.media===media)panel.status.textContent=message;
}
function jfAudioSetParam(param,value,ctx,time=.025){
  const now=ctx.currentTime;param.cancelScheduledValues(now);param.setTargetAtTime(value,now,time);
}
function jfAudioStopNode(node){
  if(!node)return;try{node.port?.postMessage({type:'destroy'});}catch{}try{node.port?.close();}catch{}try{node.disconnect();}catch{}
}
function jfAudioRelease(media,keepDirect=false){
  if(!keepDirect){const p=jfAudioPanels.get(media.ownerDocument);if(p?.media===media)p.dialog.close();}
  const rec=jfAudioRecords.get(media);if(!rec)return;
  const g=rec.graph;
  if(!g&&rec.direct===keepDirect)return;
  if(g){
    g.closed=true;g.seq++;clearTimeout(g.noiseTimer);
    for(const node of [g.rnnoise,g.noiseIn,g.dsp,g.input,g.bypass,g.dry,g.wet,g.high,g.eq,g.nativeGain,g.nativeComp,g.nativeOut,g.dspOut,g.output])jfAudioStopNode(node);
    rec.graph=null;jfAudioLive.delete(media);
  }
  try{rec.source.disconnect();if(keepDirect)rec.source.connect(rec.ctx.destination);}catch{}
  rec.direct=keepDirect;
  if(keepDirect)jfAudioStatus(media,'原声 · 未启用增强');
}
function jfAudioContextFor(){
  if(jfAudioContext)return jfAudioContext;
  const C=window.AudioContext||window.webkitAudioContext;
  if(!C)throw Error('浏览器不支持 Web Audio');
  try{jfAudioContext=new C({sampleRate:48000,latencyHint:'interactive'});}catch{jfAudioContext=new C();}
  return jfAudioContext;
}
function jfAudioGraph(media,kind,ctx){
  let rec=jfAudioRecords.get(media);
  if(!rec){
    const source=ctx.createMediaElementSource(media);
    rec={ctx,source,graph:null,direct:true,status:''};jfAudioRecords.set(media,rec);
    source.connect(ctx.destination); // exception-safe audible bypass
    media.addEventListener('volumechange',()=>{const g=rec.graph;if(g)jfAudioConfigure(g,jfAudioCurrent(media,g.kind));});
    media.addEventListener('seeking',()=>{const g=rec.graph;if(g?.rnnoise)jfAudioNoiseRoute(g,false);});
    for(const name of ['seeked','emptied'])media.addEventListener(name,()=>{const g=rec.graph;if(g){g.dsp?.port.postMessage({type:'reset'});if(g.rnnoise){jfAudioNoiseRoute(g,false);g.rnnoise.port.postMessage({type:'reset'});}}});
  }
  if(rec.graph)return rec.graph;
  const g={media,kind,ctx,source:rec.source,closed:false,seq:0,rnnoise:null,dsp:null,noisePending:false,aiReady:false,noiseError:'',noiseTimer:0,settings:jfAudioCurrent(media,kind)};
  try{
    for(const key of ['input','bypass','dry','wet','noiseIn','nativeGain','nativeOut','dspOut','output'])g[key]=ctx.createGain();
    g.high=ctx.createBiquadFilter();g.high.type='highpass';g.high.Q.value=.707;
    g.eq=ctx.createBiquadFilter();g.eq.type='peaking';g.eq.frequency.value=2600;g.eq.Q.value=.85;
    g.nativeComp=ctx.createDynamicsCompressor();g.nativeComp.attack.value=.003;g.nativeComp.release.value=.14;g.nativeComp.knee.value=3;
    g.input.gain.value=0;g.bypass.gain.value=1;g.dry.gain.value=1;g.wet.gain.value=0;
    g.nativeOut.gain.value=1;g.dspOut.gain.value=0;
    g.input.connect(g.dry);g.input.connect(g.noiseIn);g.dry.connect(g.high);g.wet.connect(g.high);g.high.connect(g.eq);
    g.eq.connect(g.nativeGain);g.nativeGain.connect(g.nativeComp);g.nativeComp.connect(g.nativeOut);
    g.nativeOut.connect(g.output);g.dspOut.connect(g.output);g.bypass.connect(g.output);g.output.connect(ctx.destination);
    rec.source.disconnect();rec.source.connect(g.bypass);rec.source.connect(g.input);
    rec.graph=g;rec.direct=false;jfAudioLive.add(media);
    jfAudioLoadDynamics(g);return g;
  }catch(e){
    for(const node of [g.input,g.bypass,g.dry,g.wet,g.noiseIn,g.high,g.eq,g.nativeGain,g.nativeComp,g.nativeOut,g.dspOut,g.output])jfAudioStopNode(node);
    try{rec.source.disconnect();rec.source.connect(ctx.destination);}catch{}rec.direct=true;throw e;
  }
}
function jfAudioDspConfig(g){
  const s=g.settings;
  return {gain:s.gain,auto:s.auto,volume:g.media.volume,gate:s.noise==='off'?'off':s.noise==='strong'&&g.aiReady?'strong':s.noise==='medium'&&g.aiReady?'off':'light'};
}
function jfAudioReport(g){
  if(g.closed)return;
  let label=g.dsp?'实时增强 · 峰值保护':'增益 + 压缩兼容模式';
  if(g.settings.noise==='light')label+=g.dsp?' · 轻度噪声门':' · 仅滤波';
  if(jfAudioUsesAI(g.settings.noise)){
    label+=g.aiReady?' · RNNoise AI 降噪'+(g.settings.noise==='strong'?' + 噪声门':''):g.noiseError?' · AI 不可用，'+(g.dsp?'轻度降噪':'滤波')+'保留：'+g.noiseError:' · 正在初始化 RNNoise（原声通路保留）';
  }
  jfAudioStatus(g.media,label);
}
async function jfAudioLoadDynamics(g){
  try{
    if(!g.ctx.audioWorklet||typeof AudioWorkletNode!=='function')throw Error('AudioWorklet unavailable');
    if(!jfAudioDynamicsLoad)jfAudioDynamicsLoad=g.ctx.audioWorklet.addModule('/api/jf-audio/dynamics.js').catch(e=>{jfAudioDynamicsLoad=null;throw e;});
    await jfAudioDynamicsLoad;if(g.closed)return;
    const node=new AudioWorkletNode(g.ctx,'jf-audio-dynamics-v1',{numberOfInputs:1,numberOfOutputs:1,outputChannelCount:[2],channelCount:2,channelCountMode:'explicit',processorOptions:jfAudioDspConfig(g)});
    g.dsp=node;g.eq.connect(node);node.connect(g.dspOut);
    node.onprocessorerror=()=>{if(g.closed||g.dsp!==node)return;try{g.eq.disconnect(node);}catch{}jfAudioStopNode(node);g.dsp=null;jfAudioSetParam(g.nativeOut.gain,1,g.ctx);jfAudioSetParam(g.dspOut.gain,0,g.ctx);jfAudioReport(g);};
    jfAudioSetParam(g.nativeOut.gain,0,g.ctx);jfAudioSetParam(g.dspOut.gain,1,g.ctx);jfAudioConfigure(g,g.settings);
  }catch{if(!g.closed)jfAudioReport(g);}
}
// MediaElementAudioSource supplies the post-native-volume signal. Normalize
// just the AI branch, then restore its listening level before the shared DSP.
function jfAudioNoiseLevel(g){
  const volume=g.media.muted?0:g.media.volume,scale=Math.max(.01,volume);
  jfAudioSetParam(g.noiseIn.gain,volume>0?1/scale:0,g.ctx,.012);
  jfAudioSetParam(g.wet.gain,g.aiReady?scale:0,g.ctx,.012);
}
function jfAudioNoiseRoute(g,ready){
  g.aiReady=ready;
  jfAudioSetParam(g.dry.gain,ready?0:1,g.ctx,.012);jfAudioNoiseLevel(g);
  if(g.dsp)g.dsp.port.postMessage({type:'settings',settings:jfAudioDspConfig(g)});
  jfAudioReport(g);
}
function jfAudioRemoveNoise(g){
  g.seq++;clearTimeout(g.noiseTimer);g.noiseTimer=0;g.noisePending=false;
  if(g.rnnoise){try{g.noiseIn.disconnect(g.rnnoise);}catch{}jfAudioStopNode(g.rnnoise);g.rnnoise=null;}
  jfAudioNoiseRoute(g,false);
}
async function jfAudioLoadNoise(g){
  const seq=++g.seq;g.noisePending=true;g.noiseError='';jfAudioReport(g);
  const fail=e=>{if(g.closed||seq!==g.seq)return;jfAudioRemoveNoise(g);g.noiseError=String(e?.message||e).slice(0,120);jfAudioReport(g);};
  try{
    if(!g.ctx.audioWorklet||typeof AudioWorkletNode!=='function')throw Error('当前页面不支持 AudioWorklet');
    if(g.ctx.sampleRate!==48000)throw Error('设备未提供 48 kHz 音频上下文');
    if(!jfAudioRnnoiseLoad)jfAudioRnnoiseLoad=g.ctx.audioWorklet.addModule('/api/jf-audio/rnnoise-worklet.js').catch(e=>{jfAudioRnnoiseLoad=null;throw e;});
    await jfAudioRnnoiseLoad;
    if(g.closed||seq!==g.seq)return;
    const node=new AudioWorkletNode(g.ctx,'jf-rnnoise-v1',{numberOfInputs:1,numberOfOutputs:1,outputChannelCount:[2],channelCount:2,channelCountMode:'explicit'});
    g.rnnoise=node;
    node.port.onmessage=({data:m})=>{
      if(g.closed||seq!==g.seq)return;
      if(m.type==='initialized'){clearTimeout(g.noiseTimer);g.noiseTimer=0;}
      if(m.type==='ready'){g.noisePending=false;g.noiseError='';jfAudioNoiseRoute(g,true);}
      else if(m.type==='error')fail(m.error);
    };
    node.onprocessorerror=()=>fail('RNNoise 工作线程异常');
    jfAudioNoiseLevel(g);g.noiseIn.connect(node);node.connect(g.wet);
    g.noiseTimer=setTimeout(()=>fail('RNNoise 初始化超时'),15000);
  }catch(e){fail(e);}
}
function jfAudioConfigure(g,settings){
  if(g.closed)return;
  g.settings=settings;const c=g.ctx,muted=g.media.muted||g.media.volume===0;
  jfAudioSetParam(g.output.gain,muted?0:1,c,.008);
  jfAudioNoiseLevel(g);
  jfAudioSetParam(g.bypass.gain,0,c);jfAudioSetParam(g.input.gain,1,c);
  jfAudioSetParam(g.high.frequency,settings.voice||settings.noise!=='off'?75:10,c);
  jfAudioSetParam(g.eq.gain,settings.voice?4:0,c);
  jfAudioSetParam(g.nativeGain.gain,Math.min(4,settings.gain*(settings.auto?1.6:1)),c);
  jfAudioSetParam(g.nativeComp.threshold,settings.auto?-18:-3,c);
  jfAudioSetParam(g.nativeComp.ratio,settings.auto?4:16,c);
  if(g.dsp)g.dsp.port.postMessage({type:'settings',settings:jfAudioDspConfig(g)});
  const ai=jfAudioUsesAI(settings.noise);
  if(!ai){if(g.rnnoise||g.noisePending)jfAudioRemoveNoise(g);g.noiseError='';}
  else if(!g.rnnoise&&!g.noisePending&&!g.noiseError)jfAudioLoadNoise(g);
  jfAudioReport(g);
}
function jfAudioApply(media,kind=jfAudioKind(media),gesture=false){
  if(!media||!kind||!media.isConnected)return;
  const settings=jfAudioCurrent(media,kind);
  if(!jfAudioEnabled(settings)){jfAudioRelease(media,true);jfAudioStatus(media,'原声 · 未启用增强');return;}
  try{
    if(!jfAudioContext&&!gesture&&!navigator.userActivation?.hasBeenActive){jfAudioStatus(media,'点击播放器后启用音频增强');return;}
    const ctx=jfAudioContextFor();
    if(ctx.state!=='running'){
      jfAudioStatus(media,'等待浏览器启用音频处理');
      if(!jfAudioResume)jfAudioResume=ctx.resume().finally(()=>{jfAudioResume=null;});
      jfAudioResume.then(()=>{if(ctx.state==='running'&&media.isConnected&&jfAudioKind(media)===kind)jfAudioApply(media,kind);}).catch(e=>jfAudioStatus(media,'音频增强不可用：'+e.message));
      return;
    }
    const g=jfAudioGraph(media,kind,ctx);jfAudioConfigure(g,settings);
  }catch(e){jfAudioStatus(media,'音频增强不可用，保留原声：'+e.message);}
}
function jfAudioSave(kind,next,media){
  if(kind==='video'&&media){
    if(jfAudioUsesAI(next.noise))jfVideoNoise.set(media,next.noise);
    else jfVideoNoise.delete(media);
  }
  jfAudioProfiles[kind]=jfAudioProfile(kind,next);
  try{localStorage.setItem(JF_AUDIO_KEY,JSON.stringify(jfAudioProfiles));}catch{}
}
function jfAudioOpenPanel(media,kind){
  if(!media)return;
  const doc=media.ownerDocument;
  const previous=jfAudioPanels.get(doc);if(previous){previous.dialog.close();previous.dialog.remove();}
  if(!doc.getElementById('jfAudioEnhanceStyle')){const style=doc.createElement('style');style.id='jfAudioEnhanceStyle';style.textContent=JF_AUDIO_PANEL_CSS;doc.head.append(style);}
  const dialog=doc.createElement('dialog');dialog.className='jfAudioEnhanceDialog';
  dialog.innerHTML='<div class="jfAudioEnhanceHead"><strong>音频增强</strong><button type="button" data-close aria-label="关闭">×</button></div>'+
    '<div class="jfAudioEnhancePresets"><button type="button" data-preset="original">原声</button><button type="button" data-preset="quiet">轻声增强</button><button type="button" data-preset="speech">人声清晰</button></div>'+
    '<div class="jfAudioEnhanceRow"><label>播放音量<small>与播放器音量同步</small></label><span class="jfAudioEnhanceVolumeValue"></span></div><input type="range" min="0" max="100" step="1" data-volume aria-label="播放音量">'+
    '<div class="jfAudioEnhanceRow"><label>音量放大<small>在播放音量基础上进一步增强</small></label><span class="jfAudioEnhanceGainValue"></span></div><input type="range" min="100" max="400" step="5" data-gain aria-label="音量放大">'+
    '<div class="jfAudioEnhanceRow"><label for="jfAudioAuto">智能音量<small>提高轻声，抑制过响声音</small></label><input id="jfAudioAuto" type="checkbox" data-auto></div>'+
    '<div class="jfAudioEnhanceRow"><label for="jfAudioNoise">降噪<small>AI 模型适合人声，不建议用于音乐</small></label><select id="jfAudioNoise" data-noise><option value="off">关闭</option><option value="light">轻度 · 噪声门</option><option value="medium">适中 · AI</option><option value="strong">强力 · AI+</option></select></div>'+
    '<div class="jfAudioEnhanceRow"><label for="jfAudioVoice">人声增强<small>削弱低频杂音，突出对白频段</small></label><input id="jfAudioVoice" type="checkbox" data-voice></div>'+
    '<div class="jfAudioEnhanceStatus" role="status"></div><p class="jfAudioEnhanceNote">实时生效，不改原文件。'+(kind==='audio'?'独立音频设置':'视频与画中画共用设置')+'。</p>';
  doc.body.append(dialog);
  const volume=dialog.querySelector('[data-volume]'),gain=dialog.querySelector('[data-gain]'),auto=dialog.querySelector('[data-auto]'),noise=dialog.querySelector('[data-noise]'),voice=dialog.querySelector('[data-voice]'),status=dialog.querySelector('.jfAudioEnhanceStatus');
  const syncVolume=()=>{volume.value=String(Math.round(media.volume*100));dialog.querySelector('.jfAudioEnhanceVolumeValue').textContent=media.muted?'已静音':volume.value+'%';};
  const sync=()=>{const s=jfAudioCurrent(media,kind);gain.value=String(Math.round(s.gain*100));dialog.querySelector('.jfAudioEnhanceGainValue').textContent=gain.value+'%';auto.checked=s.auto;noise.value=s.noise;voice.checked=s.voice;syncVolume();
    for(const b of dialog.querySelectorAll('[data-preset]')){const p=b.dataset.preset;const on=p==='original'?!jfAudioEnabled(s):p==='quiet'?s.gain===1.6&&s.auto&&!s.voice&&s.noise==='off':s.gain===1.25&&s.auto&&s.voice&&s.noise==='medium';b.setAttribute('aria-pressed',String(on));}
  };
  volume.addEventListener('input',()=>{media.volume=Number(volume.value)/100;media.muted=false;if(kind==='audio')try{localStorage.setItem(BGM_VOLUME_KEY,String(media.volume));}catch{}syncVolume();jfAudioApply(media,kind,true);});
  media.addEventListener('volumechange',syncVolume);
  const apply=()=>{jfAudioSave(kind,{gain:Number(gain.value)/100,auto:auto.checked,voice:voice.checked,noise:noise.value},media);sync();jfAudioApply(media,kind,true);};
  gain.addEventListener('input',apply);for(const input of [auto,voice,noise])input.addEventListener('change',apply);
  for(const button of dialog.querySelectorAll('[data-preset]'))button.onclick=()=>{
    const presets={original:{},quiet:{gain:1.6,auto:true},speech:{gain:1.25,auto:true,voice:true,noise:'medium'}};
    jfAudioSave(kind,presets[button.dataset.preset],media);sync();
    const g=jfAudioRecords.get(media)?.graph;if(g?.noiseError)g.noiseError='';
    jfAudioApply(media,kind,true);
  };
  noise.addEventListener('change',()=>{const g=jfAudioRecords.get(media)?.graph;if(g?.noiseError&&jfAudioUsesAI(noise.value)){g.noiseError='';jfAudioApply(media,kind,true);}});
  dialog.querySelector('[data-close]').onclick=()=>dialog.close();
  dialog.addEventListener('close',()=>{media.removeEventListener('volumechange',syncVolume);if(jfAudioPanels.get(doc)?.dialog===dialog)jfAudioPanels.delete(doc);dialog.remove();},{once:true});
  jfAudioPanels.set(doc,{dialog,media,status});sync();
  status.textContent=jfAudioRecords.get(media)?.status||'原声 · 可选择增强方式';
  try{dialog.showModal();}catch(e){media.removeEventListener('volumechange',syncVolume);jfAudioPanels.delete(doc);dialog.remove();throw e;}jfAudioApply(media,kind,true);
}
document.getElementById('feedSoundEnhance')?.addEventListener('click',()=>{const media=feedAudibleVideo();if(media)jfAudioOpenPanel(media,'video');});
for(const name of ['play','playing'])document.addEventListener(name,event=>{
  const media=event.target,kind=jfAudioKind(media);if(!kind)return;
  if(media.matches?.('#feedScroller video.feedVideo'))for(const other of [...jfAudioLive]){
    if(other!==media&&other.matches?.('#feedScroller video.feedVideo')&&other.paused)jfAudioRelease(other,true);
  }
  jfAudioApply(media,kind);
},true);
document.addEventListener('pause',event=>{
  const media=event.target;
  if(media?.matches?.('#feedScroller video.feedVideo')&&feedAudibleVideo()!==media)jfAudioRelease(media,true);
},true);
document.addEventListener('pointerdown',()=>{
  const candidates=[typeof feedAudibleVideo==='function'?feedAudibleVideo():null,document.querySelector('#audioDock audio')];
  for(const media of candidates)if(media&&!media.paused)jfAudioApply(media,jfAudioKind(media),true);
},true);
window.addEventListener('pagehide',event=>{if(!event.persisted){for(const media of [...jfAudioLive])jfAudioRelease(media);}});
