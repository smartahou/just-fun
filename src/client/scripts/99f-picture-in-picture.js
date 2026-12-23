
/* One independent player for the entire picture-in-picture session. */
let jfPipSession=null,jfPipOpening=false;
const jfPipModeLabels={order:'顺序',random:'随机',loop:'单片循环'};
const jfPipCSS=`
html,body{margin:0;background:#0c1119;color:#edf3fb;font:13px system-ui,sans-serif;height:100%}
.jfPipPanel{box-sizing:border-box;display:flex;flex-direction:column;gap:6px;background:#0c1119;color:#edf3fb;padding:8px;min-height:0;height:100%;width:100%}
.jfPipPanel video{display:block;min-height:0;flex:1;width:100%;object-fit:contain;background:#000;border-radius:5px}
.jfPipTitle{overflow:hidden;white-space:nowrap;text-overflow:ellipsis;min-height:17px;color:#c4d1e1}
.jfPipControls{display:flex;align-items:center;flex-wrap:wrap;gap:5px}
.jfPipControls button,.jfPipControls select{border:1px solid #64799366;border-radius:6px;padding:5px 8px;background:#1b2635;color:#edf3fb;font:inherit;cursor:pointer}
.jfPipControls button[aria-pressed=true]{color:#f4ce77;border-color:#f4ce7799}.jfPipControls button:disabled{opacity:.5;cursor:default}
.jfPipControls button[hidden]{display:none!important}.jfPipStatus{font-size:11px;color:#9bacc0;min-height:0}.jfPipStatus:empty{display:none}
.jfPipCounter{margin-left:auto;color:#99adc6;font-variant-numeric:tabular-nums}
.jfPipRate{display:flex;align-items:center;gap:8px;font-size:11px;color:#9bacc0;padding:2px 2px 0}
.jfPipRateCaption{flex:none;letter-spacing:.04em}
.jfPipRateSlider{flex:1;min-width:70px;height:16px;margin:0;accent-color:#f4ce77;cursor:pointer}
.jfPipRateValue{flex:none;min-width:46px;text-align:right;color:#edf3fb;font-variant-numeric:tabular-nums}
.jfPipPanel.jfPipImmersive{padding:0!important;gap:0!important;background:#000!important}
.jfPipPanel.jfPipImmersive video{width:100%;height:100%;min-height:0;flex:1 1 0%;border-radius:0!important;object-fit:contain}
.jfPipPanel.jfPipImmersive .jfPipTitle,.jfPipPanel.jfPipImmersive .jfPipControls,.jfPipPanel.jfPipImmersive .jfPipRate,.jfPipPanel.jfPipImmersive .jfPipStatus{display:none!important}
.jfPipPanel.jfPipImmersive{cursor:none}
`;
// Only the video remains when the pointer leaves the content area. The
// browser's own PiP titlebar is outside our document and cannot be styled.
function jfPipInstallImmersion(s){
  const {panel,video,rating}=s;
  let inside=false,selecting=false,timer=0,keyboard=false;
  const clear=()=>{if(timer){clearTimeout(timer);timer=0;}};
  const show=()=>{clear();panel.classList.remove('jfPipImmersive');video.controls=true;};
  const hide=()=>{clear();panel.classList.add('jfPipImmersive');video.controls=false;};
  const schedule=()=>{
    clear();
    if(inside||selecting||keyboard)return;
    timer=setTimeout(()=>{timer=0;if(!inside&&!selecting&&!keyboard)hide();},180);
  };
  const enter=()=>{inside=true;keyboard=false;show();};
  const leave=()=>{inside=false;keyboard=false;schedule();};
  panel.addEventListener('mouseenter',enter);
  panel.addEventListener('mouseleave',leave);
  panel.addEventListener('mousemove',()=>{if(!inside||panel.classList.contains('jfPipImmersive'))enter();});
  panel.addEventListener('keydown',event=>{
    if(event.key==='Tab'){keyboard=true;show();}
  },true);
  // Native select popups may temporarily leave the document. Don't remove
  // the control while its menu is being operated.
  rating.addEventListener('pointerdown',()=>{selecting=true;show();});
  const selectDone=()=>{selecting=false;schedule();};
  rating.addEventListener('change',selectDone);
  rating.addEventListener('blur',selectDone);
  rating.addEventListener('keydown',event=>{if(event.key==='Escape'||event.key==='Enter')selectDone();});
  const blur=()=>{inside=false;keyboard=false;if(!selecting)schedule();};
  if(s.win)s.win.addEventListener('blur',blur);
  const keyboardWake=event=>{if(event.key==='Tab'){keyboard=true;show();}};
  if(s.win)s.win.addEventListener('keydown',keyboardWake,true);
  s.disposeImmersion=()=>{
    clear();
    if(s.win){s.win.removeEventListener('blur',blur);s.win.removeEventListener('keydown',keyboardWake,true);}
  };
  // The opening click belongs to the opener, not to the newly created PiP.
  // Start clean; the first real mouse entry reveals all controls.
  if(panel.matches(':hover'))enter();else hide();
}
function jfPipCurrent(s){return s?.queue[s.index]||null;}
function jfPipFresh(item){return allItems.find(x=>x.key===item.key)||item;}
function jfPipMediaSession(s){
  if(!navigator.mediaSession)return;
  for(const [name,action] of Object.entries({previoustrack:()=>jfPipStep(s,-1),nexttrack:()=>jfPipStep(s,1),play:()=>jfPipPlay(s),pause:()=>s.video.pause()})){
    try{navigator.mediaSession.setActionHandler(name,action);}catch{}
  }
  jfPipUpdateMetadata(s);
}
function jfPipUpdateMetadata(s){
  if(!navigator.mediaSession||jfPipSession!==s)return;
  const item=jfPipFresh(jfPipCurrent(s));
  try{navigator.mediaSession.metadata=new MediaMetadata({title:item.displayName||item.title||'Just Fun',artist:item.creator||'Just Fun'});}catch{}
}
function jfPipPlay(s){
  if(jfPipSession!==s||s.unavailable)return;
  s.video.play().catch(error=>{
    if(jfPipSession!==s||error.name==='AbortError')return;
    s.status.textContent='未能自动播放，请点击视频上的播放按钮。';
  });
}
function jfPipPaint(s){
  const item=jfPipFresh(jfPipCurrent(s));
  s.title.textContent=item.displayName||item.title||item.originalName||'未命名';
  s.title.title=s.title.textContent;
  s.counter.textContent=(s.index+1)+' / '+s.queue.length;
  s.favorite.setAttribute('aria-pressed',String(!!item.favorite));
  s.favorite.textContent=item.favorite?'★ 收藏':'☆ 收藏';
  s.rating.value=String(Number(item.rating||0));
  jfPipUpdateMetadata(s);
}
function jfPipLoad(s,position=0){
  if(jfPipSession!==s)return;
  const item=jfPipFresh(jfPipCurrent(s)),video=s.video;
  const token=++s.generation;
  s.status.textContent='';
  video.pause();
  video.loop=s.mode==='loop';video.autoplay=true;
  video.dataset.itemKey=item.key;
  if(item.cover)video.poster=new URL(item.cover,location.href).href;else video.removeAttribute('poster');
  const restore=()=>{
    if(jfPipSession!==s||s.generation!==token)return;
    if(position>0){try{video.currentTime=Math.min(position,Number.isFinite(video.duration)?video.duration:position);}catch{}}
    jfPipPlay(s);
  };
  if(s.metadataListener)video.removeEventListener('loadedmetadata',s.metadataListener);
  s.metadataListener=restore;
  video.addEventListener('loadedmetadata',restore,{once:true});
  // Use the same element for every video, including native PiP and HLS.
  s.unavailable=jfSetVideoSource(video,new URL(item.mediaUrl,location.href).href,item)===false;
  s.favorite.disabled=s.rating.disabled=s.unavailable;
  jfPipPaint(s);
  if(s.unavailable){
    video.removeEventListener('loadedmetadata',restore);
    s.status.textContent=(item.hlsError||'视频暂不可用')+'，请刷新或切换视频。';
    return;
  }
  jfPipPlay(s);
}
function jfPipStep(s,direction){
  if(jfPipSession!==s)return;
  if(s.mode==='random'&&direction<0&&s.history.length){
    s.index=s.history.pop();
  }else{
    const next=jfPipNextIndex(s.queue.length,s.index,direction,s.mode);
    if(next<0)return;
    if(s.mode==='random'&&direction>=0&&next!==s.index)s.history.push(s.index);
    if(next===s.index){s.video.currentTime=0;jfPipPlay(s);return;}
    s.index=next;
  }
  jfPipLoad(s);
}
function jfPipClose(s=jfPipSession){
  if(!s||jfPipSession!==s)return;
  jfPipSession=null;++s.generation;
  s.disposeImmersion?.();
  if(s.metadataListener)s.video.removeEventListener('loadedmetadata',s.metadataListener);
  if(document.pictureInPictureElement===s.video)document.exitPictureInPicture().catch(()=>{});
  const audioPanel=jfAudioPanels.get(s.video.ownerDocument);if(audioPanel?.media===s.video)audioPanel.dialog.close();
  jfDisposeVideoSource(s.video);
  s.panel.remove();
  if(s.win&&!s.win.closed)try{s.win.close();}catch{}
  if(navigator.mediaSession){
    for(const name of ['previoustrack','nexttrack','play','pause'])try{navigator.mediaSession.setActionHandler(name,null);}catch{}
    try{navigator.mediaSession.metadata=null;}catch{}
  }
}
async function jfPipNative(s){
  if(jfPipSession!==s)return;
  if(!document.pictureInPictureEnabled||typeof s.video.requestPictureInPicture!=='function'){
    s.status.textContent='当前浏览器不支持原生画中画，已保留页内小窗。';return;
  }
  if(s.video.readyState<1){s.status.textContent='视频正在加载，加载后再点画中画。';return;}
  try{await s.video.requestPictureInPicture();if(jfPipSession===s)s.status.textContent='';}
  catch(e){if(jfPipSession===s)s.status.textContent='浏览器未开启画中画，可再次点击尝试。';}
}
function jfPipBuild(queue,index,win){
  const doc=win?.document||document;
  if(win){
    doc.title='Just Fun';
    const style=doc.createElement('style');style.textContent=jfPipCSS;doc.head.append(style);
  }
  const el=(tag,className)=>{const node=doc.createElement(tag);if(className)node.className=className;return node;};
  const panel=el('section','jfPipPanel'+(win?'':' jfPipDock'));
  panel.id='jfPipPlayer';
  const video=el('video');video.controls=true;video.playsInline=true;video.preload='auto';video.autoplay=true;video.dataset.independentVolume='1';video.dataset.jfAudioKind='video';
  const title=el('div','jfPipTitle'),controls=el('div','jfPipControls'),status=el('div','jfPipStatus'),counter=el('span','jfPipCounter');
  const s={queue,index,win,panel,video,title,controls,status,counter,mode:'order',history:[],generation:0};
  const btn=(label,fn,aria=label)=>{const b=el('button');b.type='button';b.textContent=label;b.setAttribute('aria-label',aria);b.addEventListener('click',fn);return b;};
  const prev=btn('⏮',()=>jfPipStep(s,-1),'上一个视频'),next=btn('⏭',()=>jfPipStep(s,1),'下一个视频');
  const mode=btn('顺序',()=>{const modes=Object.keys(jfPipModeLabels);s.mode=modes[(modes.indexOf(s.mode)+1)%modes.length];s.history=[];video.loop=s.mode==='loop';mode.textContent=jfPipModeLabels[s.mode];},'播放方式');
  const favorite=btn('☆ 收藏',async()=>{
    if(favorite.disabled||jfPipSession!==s)return;
    const item=jfPipFresh(jfPipCurrent(s)),value=!item.favorite;
    favorite.disabled=true;
    try{await mediaPost('/api/media-favorite',{keys:[item.key],favorite:value});item.favorite=value;if(jfPipSession===s){jfPipPaint(s);render();}}
    catch(e){if(jfPipSession===s)status.textContent='收藏失败：'+e.message;}
    finally{favorite.disabled=s.unavailable;}
  },'收藏');
  s.favorite=favorite;
  const rating=el('select');rating.setAttribute('aria-label','评分');
  for(let i=0;i<=10;i++){const option=el('option');option.value=String(i/2);option.textContent=i?i/2+' 分':'未评分';rating.append(option);}
  rating.addEventListener('change',async()=>{
    if(jfPipSession!==s)return;
    const item=jfPipFresh(jfPipCurrent(s)),value=Number(rating.value);
    rating.disabled=true;
    try{const response=await fetch('/api/update-rating',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({key:item.key,rating:value})});if(!response.ok)throw Error('保存失败');item.rating=value;if(jfPipSession===s){jfPipPaint(s);render();}}
    catch(e){if(jfPipSession===s){status.textContent='评分失败：'+e.message;jfPipPaint(s);}}
    finally{rating.disabled=s.unavailable;}
  });
  s.rating=rating;
  controls.append(prev,next,mode,favorite,rating,btn('音频',()=>jfAudioOpenPanel(video,'video'),'音频增强'));
  if(!win)controls.append(btn('画中画',()=>jfPipNative(s),'开启原生画中画'));
  controls.append(btn('×',()=>jfPipClose(s),'关闭小窗'),counter);
  // Playback rate: a slider from "frame" (slowest the browser can play, .0625x)
  // to 2x. The mapping is exponential so the slow range keeps useful resolution;
  // 1x sits around 80% of the track. The same video element is reused for every
  // item in the queue, so the chosen rate survives a track change.
  const RATE_FLOOR=0.0625,RATE_CEIL=2;
  const rateRow=el('div','jfPipRate');
  const rateCaption=el('span','jfPipRateCaption');rateCaption.textContent='倍速';
  const rateSlider=el('input','jfPipRateSlider');
  rateSlider.type='range';rateSlider.min='0';rateSlider.max='1000';rateSlider.step='1';
  rateSlider.setAttribute('aria-label','播放倍速');
  const rateValue=el('span','jfPipRateValue');
  const rateOf=v=>RATE_FLOOR*Math.pow(RATE_CEIL/RATE_FLOOR,Number(v)/1000);
  const posOf=r=>Math.round(1000*Math.log(r/RATE_FLOOR)/Math.log(RATE_CEIL/RATE_FLOOR));
  const paintRate=()=>{const v=Number(rateSlider.value);rateValue.textContent=v<=0?'帧':rateOf(v).toFixed(2)+'×';};
  const applyRate=()=>{
    const v=Number(rateSlider.value);
    const r=v<=0?RATE_FLOOR:rateOf(v);
    try{video.playbackRate=r;video.defaultPlaybackRate=r;}catch{}
    paintRate();
  };
  rateSlider.value=String(posOf(1));
  try{const saved=Number(localStorage.getItem('jfPipRate'));if(Number.isFinite(saved)&&saved>=RATE_FLOOR&&saved<=RATE_CEIL)rateSlider.value=String(posOf(saved));}catch{}
  rateSlider.addEventListener('input',()=>{applyRate();try{localStorage.setItem('jfPipRate',String(video.playbackRate));}catch{}});
  applyRate();
  rateRow.append(rateCaption,rateSlider,rateValue);
  panel.append(video,title,controls,rateRow,status);doc.body.append(panel);
  jfPipInstallImmersion(s);
  video.addEventListener('ended',()=>jfPipStep(s,0));
  video.addEventListener('playing',()=>{if(jfPipSession===s){status.textContent='';jfAudioApply(video,'video');}});
  panel.addEventListener('pointerdown',()=>{if(jfPipSession===s)jfAudioApply(video,'video',true);},true);
  video.addEventListener('error',()=>{if(jfPipSession===s&&video.error)status.textContent='视频无法播放，可切换下一条。';});
  video.addEventListener('enterpictureinpicture',()=>{if(jfPipSession===s)status.textContent='';});
  video.addEventListener('leavepictureinpicture',()=>{if(jfPipSession===s&&!s.win)status.textContent='已退出置顶画中画，可继续使用页内小窗。';});
  if(win){
    win.addEventListener('pagehide',()=>jfPipClose(s),{once:true});
    win.addEventListener('keydown',e=>{
      if(e.repeat||e.target?.closest?.('button,input,select,textarea,video'))return;
      if(['ArrowLeft','ArrowRight',' '].includes(e.key)){
        e.preventDefault();
        if(e.key===' ')video.paused?jfPipPlay(s):video.pause();
        else jfPipStep(s,e.key==='ArrowLeft'?-1:1);
      }
    });
  }
  return s;
}
async function jfOpenPip(){
  if(jfPipOpening)return;
  const current=allItems.find(x=>x.key===currentFeedKey&&x.kind==='video');
  if(!current)return;
  const active=feedAudibleVideo(),position=Number(active?.currentTime)||0;
  const volume=active?.volume??1,muted=!!active?.muted;
  const queue=(currentRenderedItems.length?currentRenderedItems:allItems).filter(x=>x.kind==='video'&&x.mediaUrl);
  const index=queue.findIndex(x=>x.key===current.key);if(index<0)return;
  jfPipOpening=true;
  try{
    if(jfPipSession)jfPipClose();
    let win=null;
    if(window.documentPictureInPicture?.requestWindow){
      try{win=await window.documentPictureInPicture.requestWindow({width:420,height:340});}
      catch{} // Native PiP remains available in insecure/unsupported contexts.
    }
    let s;
    try{s=jfPipBuild(queue,index,win);}
    catch(e){if(win&&!win.closed)win.close();throw e;}
    jfPipSession=s;
    s.video.volume=volume;s.video.muted=muted;
    // Pause and release the immersive player; the small window owns playback.
    closeFeed();
    jfPipMediaSession(s);jfPipLoad(s,position);
    if(!win)s.status.textContent='点击「画中画」进入浏览器置顶小窗。';
  }catch(e){if(jfPipSession)jfPipClose();unifiedToast('打开画中画失败：'+e.message);}
  finally{jfPipOpening=false;}
}
document.getElementById('feedPip').addEventListener('click',jfOpenPip);
window.addEventListener('pagehide',()=>jfPipClose());
