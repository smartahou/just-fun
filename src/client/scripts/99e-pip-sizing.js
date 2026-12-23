// Work in CSS pixels of the video area. The browser owns the title bar.
function jfPipRatio(video,item){
  if(video?.videoWidth&&video.videoHeight)return video.videoWidth/video.videoHeight;
  const match=/^(\d+)\s*[×xX]\s*(\d+)$/.exec(item?.resolution||'');
  return match&&+match[1]&&+match[2]?+match[1]/+match[2]:16/9;
}
function jfPipSize(ratio,span,screen,win){
  let limit=Infinity;
  if(screen){
    // requestWindow takes inner dimensions. For subsequent resizes Chrome
    // bounds the outer area to a quarter screen, and each edge to 80%.
    const frameX=win?Math.max(0,win.outerWidth-win.innerWidth):0;
    const frameY=win?Math.max(0,win.outerHeight-win.innerHeight):0;
    const areaWidth=Math.sqrt(screen.width*screen.height*.25*ratio)-Math.max(frameX,frameY*ratio);
    limit=Math.min(screen.width*.8-frameX,(screen.height*.8-frameY)*ratio,areaWidth);
  }
  const width=Math.min(limit,Math.max(240,140*ratio,span*Math.min(1,ratio)));
  return {width:Math.max(1,Math.round(width)),height:Math.max(1,Math.round(width/ratio))};
}
function jfPipInstallSizing(s,initialRatio){
  const {panel,video,win}=s,doc=panel.ownerDocument;
  const measure=()=>({width:win.innerWidth,height:win.innerHeight});
  let ratio=initialRatio,span=420,previous=win&&measure(),timer=0,drag=null;
  const size=length=>jfPipSize(ratio,length,win?.screen,win);
  const grip=doc.createElement('button'),preview=doc.createElement('span');
  grip.className='jfPipGrip';grip.type='button';
  grip.title='拖动等比缩放 · 点击贴合画面';
  grip.setAttribute('aria-label','等比缩放');
  preview.className='jfPipSizePreview';
  panel.append(grip,preview);

  const apply=target=>{
    if(!win){
      panel.style.setProperty('--pip-width',target.width+'px');
      panel.style.setProperty('--pip-ratio',ratio);
      return true;
    }
    const dx=target.width-win.innerWidth,dy=target.height-win.innerHeight;
    if(Math.abs(dx)<=1&&Math.abs(dy)<=1){grip.classList.remove('needsFit');return true;}
    grip.classList.add('needsFit');
    // A Document PiP resize consumes one user gesture. A system-frame drag
    // or auto-advance may have none. Keep the fit gesture available instead.
    if(win.navigator.userActivation?.isActive===false)return;
    try{
      win.resizeBy(dx,dy);
      previous=target;
      return true;
    }catch{} // The browser can still refuse, for example after a long drag.
  };
  function commit(target){
    if(!apply(target))return;
    span=win?Math.max(target.width,target.height):Math.max(panel.clientWidth,panel.clientHeight);
  }
  function track(){
    if(jfPipSession!==s||!video.videoWidth||!video.videoHeight)return;
    const next=video.videoWidth/video.videoHeight;
    if(next===ratio)return;
    clearTimeout(timer);
    cancel();
    ratio=next;
    apply(size(span));
  }
  function resized(){
    clearTimeout(timer);
    // Let the desktop finish a border drag before fitting the other axis.
    // A resize triggered by apply() already has the requested dimensions.
    const current=measure();
    const dw=Math.abs(current.width-previous.width),dh=Math.abs(current.height-previous.height);
    if(Math.abs(current.width-current.height*ratio)<=2*Math.max(1,ratio)){
      previous=current;
      span=Math.max(current.width,current.height);
      grip.classList.remove('needsFit');
      return;
    }
    grip.classList.add('needsFit');
    span=dw>=dh?current.width/Math.min(1,ratio):current.height*Math.max(1,ratio);
    timer=setTimeout(()=>{
      if(jfPipSession!==s||drag)return;
      previous=current;
      apply(size(span));
    },180);
  }
  function move(event){
    if(!drag||event.pointerId!==drag.id)return;
    const dx=(event.screenX-drag.x)*drag.horizontal,dy=(event.screenY-drag.y)*drag.vertical;
    if(!drag.target&&Math.max(Math.abs(dx),Math.abs(dy))<3)return;
    // Compare both displacements in long-edge pixels. Crossing a diagonal
    // must not jump between the horizontal and vertical scale factors.
    const x=dx/Math.min(1,ratio),y=dy*Math.max(1,ratio);
    const delta=Math.max(0,x,y)+Math.min(0,x,y);
    drag.target=size(drag.start+delta);
    if(win)preview.textContent=drag.target.width+' × '+drag.target.height;
    else apply(drag.target);
  }
  function cancel(){
    if(!drag)return;
    drag=null;
    preview.textContent='';
    if(!win)apply(size(span));
  }
  function finish(event){
    if(!drag||event.pointerId!==drag.id)return;
    move(event);
    const target=drag.target||size(span);
    drag=null;
    preview.textContent='';
    commit(target);
  }
  function bind(handle,edge){
    handle.dataset.edge=edge;
    handle.addEventListener('pointerdown',event=>{
      if(event.button!==0||drag)return;
      event.preventDefault();
      clearTimeout(timer);
      const box=panel.getBoundingClientRect();
      drag={id:event.pointerId,x:event.screenX,y:event.screenY,start:Math.max(box.width,box.height),
        horizontal:edge.includes('e')?1:edge.includes('w')?-1:0,
        vertical:edge.includes('s')?1:edge.includes('n')?-1:0};
      handle.setPointerCapture(event.pointerId);
    });
    handle.addEventListener('pointermove',move);
    handle.addEventListener('pointerup',finish);
    handle.addEventListener('lostpointercapture',cancel);
  }
  bind(grip,win?'se':'nw');
  for(const edge of win?['n','s','e','w','ne','nw','sw']:['n','w']){
    const handle=doc.createElement('span');
    handle.className='jfPipEdge';
    bind(handle,edge);panel.append(handle);
  }
  grip.addEventListener('click',event=>{if(event.detail===0)commit(size(span));});
  grip.addEventListener('keydown',event=>{
    const step={ArrowUp:32,ArrowRight:32,ArrowDown:-32,ArrowLeft:-32}[event.key];
    if(step){event.preventDefault();event.stopPropagation();commit(size(Math.max(panel.clientWidth,panel.clientHeight)+step));}
  });
  if(!win)apply(size(span));
  else if(Math.abs(previous.width-previous.height*ratio)>2*Math.max(1,ratio))grip.classList.add('needsFit');
  video.addEventListener('loadedmetadata',track);
  video.addEventListener('resize',track);
  win?.addEventListener('resize',resized);
  s.disposeSizing=()=>{
    clearTimeout(timer);
    win?.removeEventListener('resize',resized);
    video.removeEventListener('loadedmetadata',track);
    video.removeEventListener('resize',track);
  };
}
