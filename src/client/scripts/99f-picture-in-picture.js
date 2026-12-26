
/* One independent player for the entire picture-in-picture session. */
let jfPipSession=null,jfPipOpening=false;
const jfPipModeLabels={order:'顺序',random:'随机',loop:'单片循环'};
// These styles travel with the panel, including in a separate PiP document.
// The video is always full-bleed. Nothing in the tray participates in its layout.
const jfPipCSS=`
.jfPipPanel{isolation:isolate;overflow:hidden;background:#000;color:#fff;font:13px/1.2 system-ui,sans-serif;color-scheme:dark}
.jfPipPanel:not(.jfPipDock){position:fixed;inset:0}
.jfPipPanel>video{position:absolute;inset:0;display:block;width:100%;height:100%;object-fit:contain;background:#000}
.jfPipTray{position:absolute;inset:0 0 auto;z-index:1;padding:6px 8px 18px;background:linear-gradient(#05090ede,#080d147a 67%,transparent);pointer-events:none}
.jfPipControls,.jfPipRate{display:flex;gap:2px;align-items:center;pointer-events:auto;max-width:560px;margin:auto;box-sizing:border-box}
.jfPipControls{justify-content:space-between}
.jfPipPanel :is(button,.jfPipRating){
  display:grid;position:relative;place-items:center;box-sizing:border-box;
  width:32px;max-width:12%;height:32px;min-width:0;padding:0;border:0;border-radius:9px;
  color:#f1f5fa;background:none;cursor:pointer;font:inherit;transition:background .12s,color .12s;
}
.jfPipPanel button:hover:not(:disabled),.jfPipRating:hover{background:#ffffff21;color:white}
.jfPipPanel :is(button,input):focus-visible,.jfPipRating:focus-within{outline:2px solid #f4ce77;outline-offset:-2px}
.jfPipPanel:focus-visible{outline:2px solid #f4ce77;outline-offset:-3px}
.jfPipPanel svg{width:18px;height:18px;display:block;pointer-events:none}
.jfPipPanel button[aria-pressed=true],.jfPipPanel .jfPipRating.rated{color:#f4c577}
.jfPipPanel button[aria-pressed=true] svg,.jfPipRating.rated svg{fill:currentColor}
.jfPipPanel button:disabled,.jfPipRating:has(:disabled){opacity:.45;cursor:default}
.jfPipRating select{position:absolute;inset:0;opacity:0;width:100%;height:100%;cursor:pointer}
.jfPipCounter{margin:0 auto 0 3px;font-size:11px;font-variant-numeric:tabular-nums;color:#e5eaf0;white-space:nowrap}
.jfPipCounter:empty{margin-left:auto}
.jfPipRate{padding-left:7px;gap:10px}
.jfPipRate .jfPipRateSlider{min-width:0;flex:1;height:24px;margin:0;accent-color:#efbf70;cursor:pointer}
.jfPipRate .jfPipRateValue{width:48px;max-width:none;height:26px;font-size:12px;font-weight:550;font-variant-numeric:tabular-nums}
.jfPipStatus{position:absolute;z-index:1;top:50%;left:50%;transform:translate(-50%,-50%);max-width:80%;padding:5px 10px;color:#f1f4fa;background:#0b101ac9;text-align:center;border-radius:8px;font-size:12px;pointer-events:none}
.jfPipStatus:empty,.jfPipPanel.jfPipImmersive .jfPipTray,.jfPipPanel.jfPipImmersive .jfPipStatus{display:none}
.jfPipPanel.jfPipImmersive{cursor:none}
.jfPipEdge,.jfPipPanel .jfPipGrip{position:absolute;z-index:2;touch-action:none;user-select:none}
.jfPipPanel .jfPipGrip{bottom:0;right:0;width:32px;max-width:none;height:32px;border-radius:7px;cursor:nwse-resize;color:#ffffffb8;clip-path:polygon(0 80%,80% 0,100% 0,100% 100%,0 100%)}
.jfPipPanel .jfPipGrip:after{content:"";width:16px;height:16px;transform:translate(3px,3px);background:linear-gradient(135deg,transparent 44%,currentColor 45% 52%,transparent 53% 66%,currentColor 67% 74%,transparent 75%);filter:drop-shadow(0 1px 2px #000)}
.jfPipPanel .jfPipGrip.needsFit,.jfPipPanel .jfPipGrip:hover{color:#f4c577}
.jfPipDock .jfPipGrip{inset:0 auto auto 0;transform:rotate(180deg)}
.jfPipDock .jfPipControls{padding-left:6px}
.jfPipEdge[data-edge=n],.jfPipEdge[data-edge=s]{inset:0 18px auto;height:6px;cursor:ns-resize}
.jfPipEdge[data-edge=s]{top:auto;bottom:0}
.jfPipEdge[data-edge=w],.jfPipEdge[data-edge=e]{inset:18px auto 18px 0;width:7px;cursor:ew-resize}
.jfPipEdge[data-edge=e]{left:auto;right:0}
.jfPipEdge[data-edge=nw],.jfPipEdge[data-edge=ne],.jfPipEdge[data-edge=sw]{width:15px;height:15px;top:0;left:0;cursor:nwse-resize}
.jfPipEdge[data-edge=ne]{left:auto;right:0;cursor:nesw-resize}
.jfPipEdge[data-edge=sw]{top:auto;bottom:0;cursor:nesw-resize}
.jfPipImmersive :is(.jfPipGrip,.jfPipEdge){opacity:0;cursor:none}
.jfPipSizePreview:not([hidden]){position:absolute;inset:0;margin:auto;z-index:3;display:grid;place-items:center;width:108px;height:108px;border-radius:18px;background:#070c16cf;box-shadow:inset 0 0 0 1px #ffffff24;pointer-events:none}
.jfPipSizePreview:before,.jfPipSizePreview:after{content:"";grid-area:1/1;box-sizing:border-box;border-radius:4px}
.jfPipSizePreview:before{width:var(--from-width);height:var(--from-height);border:1px dashed #ffffff88}
.jfPipSizePreview:after{width:var(--to-width);height:var(--to-height);border:2px solid #f4c577;background:#f4c57722}
`;
const jfPipIcons={
  prev:'<path d="M5 5v14m13-14L8 12l10 7z"/>',
  next:'<path d="M19 5v14M6 5l10 7-10 7z"/>',
  order:'<path d="M3 6h12M3 12h9M3 18h7m6-5 6 4-6 4z"/>',
  random:'<path d="M3 6h2c5 0 7 12 13 12h3m-3-3 3 3-3 3M3 18h2c2 0 3-1 4-3m5-6c1-2 2-3 4-3h3m-3-3 3 3-3 3"/>',
  loop:'<path d="M3 11V9a4 4 0 0 1 4-4h13m-3-3 3 3-3 3m4 5v2a4 4 0 0 1-4 4H4m3-3-3 3 3 3m4-12 2-1v6"/>',
  heart:'<path d="M12 20 4.1 12A5.2 5.2 0 0 1 12 5.2 5.2 5.2 0 0 1 19.9 12Z"/>',
  star:'<path d="m12 2 3 6.4 7 .9-5.1 5 1.3 7-6.2-3.4-6.2 3.4 1.3-7-5.1-5 7-.9z"/>',
  audio:'<path d="M3 10v4m4.5-9v14M12 2v20m4.5-15v10M21 9v6"/>',
  pip:'<rect x="2" y="4" width="20" height="16" rx="3"/><rect x="12" y="11" width="7" height="6" rx="1"/>',
  close:'<path d="m6 6 12 12M18 6 6 18"/>'
};
function jfPipIcon(name){
  return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+jfPipIcons[name]+'</svg>';
}
// Only the video remains when the pointer leaves the content area. The
// browser's own PiP titlebar is outside our document and cannot be styled.
function jfPipInstallImmersion(s){
  const {panel,video,rating}=s;
  let inside=false,selecting=false,sliding=false,timer=0,keyboard=false;
  const clear=()=>{if(timer){clearTimeout(timer);timer=0;}};
  const show=()=>{clear();panel.classList.remove('jfPipImmersive');video.controls=true;};
  const hide=()=>{clear();panel.classList.add('jfPipImmersive');video.controls=false;};
  const schedule=()=>{
    clear();
    if(inside||selecting||sliding||keyboard)return;
    timer=setTimeout(hide,180);
  };
  const enter=()=>{inside=true;show();};
  const leave=()=>{inside=false;schedule();};
  // Crossing the panel must not hide a keyboard-focused control. A click
  // hands control back to the pointer even if it hits the same button.
  panel.addEventListener('pointerdown',()=>{keyboard=false;},true);
  panel.addEventListener('mouseenter',enter);
  panel.addEventListener('mouseleave',leave);
  panel.addEventListener('mousemove',()=>{if(!inside||panel.classList.contains('jfPipImmersive'))enter();});
  panel.addEventListener('focusin',event=>{if(event.target.matches(':focus-visible')){keyboard=true;show();}});
  panel.addEventListener('focusout',event=>{if(!panel.contains(event.relatedTarget)){keyboard=false;schedule();}});
  s.rateSlider.addEventListener('pointerdown',event=>{
    sliding=true;show();s.rateSlider.setPointerCapture(event.pointerId);
  });
  s.rateSlider.addEventListener('lostpointercapture',()=>{sliding=false;schedule();});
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
    s.status.textContent=error.name==='NotAllowedError'?'点击播放':'无法播放';
  });
}
function jfPipPaint(s){
  const item=jfPipFresh(jfPipCurrent(s));
  const title=item.displayName||item.title||item.originalName||'未命名';
  s.panel.setAttribute('aria-label','画中画 · '+title);
  s.video.setAttribute('aria-label',title);
  s.counter.title=title;
  s.counter.textContent=s.queue.length>1?(s.index+1)+' / '+s.queue.length:'';
  s.favorite.setAttribute('aria-pressed',String(!!item.favorite));
  s.favorite.title=item.favorite?'取消收藏':'收藏';
  s.rating.value=String(Number(item.rating||0));
  s.rating.title=item.rating?item.rating+' 分':'评分';
  s.rating.parentElement.classList.toggle('rated',Number(item.rating)>0);
  jfPipUpdateMetadata(s);
}
function jfPipLoad(s,position=0){
  if(jfPipSession!==s)return;
  const item=jfPipFresh(jfPipCurrent(s)),video=s.video;
  const token=++s.generation;
  s.resetSizing(item);
  s.status.textContent='';
  video.pause();
  video.loop=s.mode==='loop';video.autoplay=true;
  if(video.dataset.itemKey&&video.dataset.itemKey!==item.key)jfAudioResetVideoNoise(video);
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
    s.status.textContent=item.hlsError||'视频暂不可用';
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
  s.disposeSizing?.();
  if(s.metadataListener)s.video.removeEventListener('loadedmetadata',s.metadataListener);
  if(document.pictureInPictureElement===s.video)document.exitPictureInPicture().catch(()=>{});
  const audioPanel=jfAudioPanels.get(s.video.ownerDocument);if(audioPanel?.media===s.video)audioPanel.dialog.close();
  jfDisposeVideoSource(s.video);
  const restore=!s.win&&s.panel.contains(document.activeElement);
  s.panel.remove();
  if(restore&&s.returnFocus?.isConnected)s.returnFocus.focus({preventScroll:true});
  if(s.win&&!s.win.closed)try{s.win.close();}catch{}
  if(navigator.mediaSession){
    for(const name of ['previoustrack','nexttrack','play','pause'])try{navigator.mediaSession.setActionHandler(name,null);}catch{}
    try{navigator.mediaSession.metadata=null;}catch{}
  }
}
async function jfPipNative(s){
  if(jfPipSession!==s)return;
  if(!document.pictureInPictureEnabled||typeof s.video.requestPictureInPicture!=='function'){
    s.status.textContent='不支持原生画中画';return;
  }
  if(s.video.readyState<1){s.status.textContent='视频加载中';return;}
  try{await s.video.requestPictureInPicture();if(jfPipSession===s)s.status.textContent='';}
  catch(e){if(jfPipSession===s)s.status.textContent='画中画未开启';}
}
function jfPipBuild(queue,index,win,initialRate,ratio=jfPipRatio(null,queue[index])){
  const doc=win?.document||document;
  if(win)doc.title='Just Fun';
  const el=(tag,className)=>{const node=doc.createElement(tag);if(className)node.className=className;return node;};
  const panel=el('section','jfPipPanel'+(win?'':' jfPipDock'));
  panel.id='jfPipPlayer';panel.tabIndex=0;
  const style=el('style');style.textContent=jfPipCSS;
  const video=el('video');video.controls=true;video.playsInline=true;video.preload='auto';video.autoplay=true;video.dataset.independentVolume='1';video.dataset.jfAudioKind='video';
  const tray=el('div','jfPipTray'),controls=el('div','jfPipControls'),status=el('div','jfPipStatus'),counter=el('span','jfPipCounter');
  status.setAttribute('role','status');
  const s={queue,index,win,panel,video,controls,status,counter,mode:'order',history:[],generation:0};
  const btn=(icon,fn,label)=>{
    const b=el('button');b.type='button';b.title=label;b.setAttribute('aria-label',label);
    b.innerHTML=jfPipIcon(icon);b.addEventListener('click',fn);return b;
  };
  const prev=btn('prev',()=>jfPipStep(s,-1),'上一个视频'),next=btn('next',()=>jfPipStep(s,1),'下一个视频');
  const mode=btn('order',()=>{
    const modes=Object.keys(jfPipModeLabels);
    s.mode=modes[(modes.indexOf(s.mode)+1)%modes.length];s.history=[];video.loop=s.mode==='loop';
    mode.innerHTML=jfPipIcon(s.mode);
    mode.title=jfPipModeLabels[s.mode];
    mode.setAttribute('aria-label','播放方式 · '+mode.title);
  },'播放方式');
  mode.title=jfPipModeLabels[s.mode];
  mode.setAttribute('aria-label','播放方式 · '+mode.title);
  const favorite=btn('heart',async()=>{
    if(favorite.disabled||jfPipSession!==s)return;
    const item=jfPipFresh(jfPipCurrent(s)),value=!item.favorite;
    favorite.disabled=true;
    try{
      await mediaPost('/api/media-favorite',{keys:[item.key],favorite:value});
      // A library poll may replace allItems during either write. Reuse the
      // captured key even when another video has since started playing.
      jfPipFresh(item).favorite=value;
      if(jfPipSession===s){jfPipPaint(s);render();}
    }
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
    try{
      const response=await fetch('/api/update-rating',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({key:item.key,rating:value})});
      if(!response.ok)throw Error('保存失败');
      jfPipFresh(item).rating=value;
      if(jfPipSession===s){jfPipPaint(s);render();}
    }
    catch(e){if(jfPipSession===s){status.textContent='评分失败：'+e.message;jfPipPaint(s);}}
    finally{rating.disabled=s.unavailable;}
  });
  s.rating=rating;
  const ratingIcon=el('label','jfPipRating');
  ratingIcon.innerHTML=jfPipIcon('star');ratingIcon.append(rating);
  controls.append(prev,next,mode,counter,favorite,ratingIcon,btn('audio',()=>jfAudioOpenPanel(video,'video'),'音频增强'));
  // The browser already supplies a Close button on the system window.
  if(!win)controls.append(btn('pip',()=>jfPipNative(s),'开启原生画中画'),btn('close',()=>jfPipClose(s),'关闭小窗'));
  const rateRow=el('div','jfPipRate'),rateValue=el('button','jfPipRateValue');
  rateValue.type='button';rateValue.title='恢复原速';rateValue.setAttribute('aria-label','恢复原速');
  const paintRate=()=>{
    jfVideoRateSync(rateSlider,video.playbackRate);
    rateValue.textContent=video.playbackRate===JF_VIDEO_RATE_MIN?'帧':video.playbackRate.toFixed(2)+'×';
  };
  const setRate=(rate,remember=true)=>{
    video.defaultPlaybackRate=rate;
    video.playbackRate=rate;
    paintRate();
    if(remember)try{localStorage.setItem('jfPipRate',String(rate));}catch{}
  };
  const rateSlider=jfVideoRateRange(video,setRate);
  s.rateSlider=rateSlider;
  rateSlider.classList.add('jfPipRateSlider');
  rateValue.onclick=()=>setRate(1);
  video.addEventListener('ratechange',paintRate);
  let saved;
  try{saved=Number(localStorage.getItem('jfPipRate'));}catch{}
  const rate=initialRate??saved;
  setRate(rate>=JF_VIDEO_RATE_MIN&&rate<=JF_VIDEO_RATE_MAX?rate:1,false);
  rateRow.append(rateSlider,rateValue);
  tray.append(controls,rateRow);
  panel.append(style,video,tray,status);doc.body.append(panel);
  jfPipInstallSizing(s,ratio);
  jfPipInstallImmersion(s);
  video.addEventListener('ended',()=>jfPipStep(s,0));
  video.addEventListener('playing',()=>{if(jfPipSession===s){status.textContent='';jfAudioApply(video,'video');}});
  panel.addEventListener('pointerdown',()=>{if(jfPipSession===s)jfAudioApply(video,'video',true);},true);
  video.addEventListener('error',()=>{if(jfPipSession===s&&video.error)status.textContent='无法播放';});
  video.addEventListener('enterpictureinpicture',()=>{
    if(jfPipSession===s){status.textContent='';panel.hidden=true;}
  });
  video.addEventListener('leavepictureinpicture',()=>{panel.hidden=false;});
  (win||panel).addEventListener('keydown',event=>{
    if(event.defaultPrevented||event.isComposing||event.ctrlKey||event.metaKey||event.altKey)return;
    if(event.target!==doc.body&&!panel.contains(event.target))return;
    if(event.key==='Escape'&&!doc.fullscreenElement&&!event.target.matches('select,video')){
      event.preventDefault();event.stopPropagation();jfPipClose(s);
    }else if((event.target===panel||event.target===doc.body)&&['ArrowLeft','ArrowRight',' '].includes(event.key)){
      event.preventDefault();event.stopPropagation();
      if(event.repeat)return;
      if(event.key===' ')video.paused?jfPipPlay(s):video.pause();
      else jfPipStep(s,event.key==='ArrowLeft'?-1:1);
    }
  });
  if(win)win.addEventListener('pagehide',()=>jfPipClose(s),{once:true});
  return s;
}
async function jfOpenPip(native=false,keyboard=false){
  if(jfPipOpening)return;
  const current=allItems.find(x=>x.key===currentFeedKey&&x.kind==='video');
  if(!current)return;
  const active=feedAudibleVideo(),position=Number(active?.currentTime)||0;
  const ratio=jfPipRatio(active,current);
  const volume=active?.volume??1,muted=!!active?.muted;
  const queue=(currentRenderedItems.length?currentRenderedItems:allItems).filter(x=>x.kind==='video'&&x.mediaUrl);
  const index=queue.findIndex(x=>x.key===current.key);if(index<0)return;
  jfPipOpening=true;
  try{
    if(jfPipSession)jfPipClose();
    let win=null;
    if(!native&&window.documentPictureInPicture?.requestWindow){
      const size=jfPipSize(ratio,420,window.screen);
      try{win=await window.documentPictureInPicture.requestWindow({...size,preferInitialWindowPlacement:true});}
      catch{} // Native PiP remains available in insecure/unsupported contexts.
    }
    let s;
    try{s=jfPipBuild(queue,index,win,active?.playbackRate!==1?active?.playbackRate:undefined,ratio);}
    catch(e){if(win&&!win.closed)win.close();throw e;}
    jfPipSession=s;
    s.video.volume=volume;s.video.muted=muted;
    if(jfVideoNoise.has(active))jfVideoNoise.set(s.video,jfVideoNoise.get(active));
    // Pause and release the immersive player; the small window owns playback.
    closeFeed();
    jfPipMediaSession(s);jfPipLoad(s,position);
    if(keyboard)requestAnimationFrame(()=>{
      if(jfPipSession!==s||s.panel.hidden)return;
      s.returnFocus=document.activeElement;
      s.panel.focus({preventScroll:true});
    });
    if(native&&!s.unavailable){
      const token=s.generation;
      const enter=()=>{if(s.generation===token)jfPipNative(s);};
      if(s.video.readyState>=1)enter();else s.video.addEventListener('loadedmetadata',enter,{once:true});
    }
  }catch(e){if(jfPipSession)jfPipClose();unifiedToast('打开画中画失败：'+e.message);}
  finally{jfPipOpening=false;}
}
const jfPipTrigger=document.getElementById('feedPip');
jfPipTrigger.addEventListener('click',event=>jfOpenPip(false,event.detail===0));
if(document.pictureInPictureEnabled){
  jfPipTrigger.title='画中画 · 右键使用原生等比窗口';
  jfPipTrigger.addEventListener('contextmenu',event=>{event.preventDefault();jfOpenPip(true);});
}
window.addEventListener('pagehide',()=>jfPipClose());
