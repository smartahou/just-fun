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
function jfPipDragSpan(ratio,box,dx,dy,horizontal=dx!==0,vertical=dy!==0){
  const x=Math.min(1,ratio),y=Math.min(1,1/ratio);
  // Edges follow the pointer on their own axis. Project corner movement
  // onto the video diagonal so perpendicular movement adds no scale.
  if(!vertical)return (box.width+dx)/x;
  if(!horizontal)return (box.height+dy)/y;
  return Math.max(box.width,box.height)+(dx*x+dy*y)/(x*x+y*y);
}
function jfPipInstallSizing(s,initialRatio){
  const {panel,video,win}=s,doc=panel.ownerDocument;
  const measure=()=>({width:win.innerWidth,height:win.innerHeight});
  let ratio=initialRatio,previous=win&&measure(),timer=0,drag=null,frameTarget=null;
  const span=()=>Math.max(panel.clientWidth,panel.clientHeight);
  const size=length=>jfPipSize(ratio,length,win?.screen,win);
  const grip=doc.createElement('button'),preview=doc.createElement('span');
  grip.className='jfPipGrip';grip.type='button';
  grip.title='拖动等比缩放 · 点击贴合画面';
  grip.setAttribute('aria-label','等比缩放');
  preview.className='jfPipSizePreview';
  preview.setAttribute('aria-hidden','true');
  preview.hidden=true;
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
    // A Document PiP resize consumes one gesture. Keep the handle available
    // if the OS frame did not grant the document an activation.
    if(win.navigator.userActivation?.isActive===false)return;
    try{
      win.resizeBy(dx,dy);
      previous=target;
      return true;
    }catch{} // The browser can still refuse, for example after a long drag.
  };
  // Metadata supplies the constraint for the next gesture only. The window
  // and the dock keep their actual dimensions across all source changes.
  s.resetSizing=item=>{
    clearTimeout(timer);
    endDrag();
    frameTarget=null;
    grip.classList.remove('needsFit');
    if(win)previous=measure();
    if(s.generation>1)ratio=jfPipRatio(null,item);
  };
  function track(){
    if(jfPipSession!==s||!video.videoWidth||!video.videoHeight)return;
    const next=video.videoWidth/video.videoHeight;
    if(next===ratio)return;
    clearTimeout(timer);
    endDrag();
    ratio=next;
    frameTarget=null;
  }
  function resized(){
    clearTimeout(timer);
    // Let the desktop finish a border drag before fitting the other axis.
    // A resize triggered by apply() already has the requested dimensions.
    const current=measure();
    const dw=current.width-previous.width,dh=current.height-previous.height;
    if(Math.abs(current.width-current.height*ratio)<=2*Math.max(1,ratio)){
      previous=current;
      frameTarget=null;
      grip.classList.remove('needsFit');
      return;
    }
    if(!dw&&!dh)return;
    grip.classList.add('needsFit');
    frameTarget=size(jfPipDragSpan(ratio,previous,dw,dh));
    timer=setTimeout(()=>{
      if(jfPipSession!==s||drag||!frameTarget)return;
      previous=current;
      if(apply(frameTarget))frameTarget=null;
    },180);
  }
  function move(event){
    if(!drag||event.pointerId!==drag.id)return;
    const dx=(event.screenX-drag.x)*drag.horizontal,dy=(event.screenY-drag.y)*drag.vertical;
    if(!drag.target&&Math.max(Math.abs(dx),Math.abs(dy))<3)return;
    drag.target=size(jfPipDragSpan(ratio,drag.box,dx,dy,drag.horizontal,drag.vertical));
    if(!win){apply(drag.target);return;}
    // The browser only allows one resize on release. Show both silhouettes
    // at the same scale while dragging, including when growing out of frame.
    const scale=84/Math.max(drag.box.width,drag.box.height,drag.target.width,drag.target.height);
    for(const axis of ['width','height']){
      preview.style.setProperty('--from-'+axis,drag.box[axis]*scale+'px');
      preview.style.setProperty('--to-'+axis,drag.target[axis]*scale+'px');
    }
    preview.hidden=false;
  }
  function endDrag(rollback=false){
    if(rollback&&!win&&drag?.target){
      panel.style.setProperty('--pip-width',drag.width);
      panel.style.setProperty('--pip-ratio',drag.ratio);
    }
    drag=null;
    preview.hidden=true;
  }
  function finish(event){
    if(!drag||event.pointerId!==drag.id)return;
    move(event);
    const target=drag.target||(event.currentTarget===grip&&(frameTarget||size(span())));
    endDrag();
    if(target&&apply(target))frameTarget=null;
  }
  function bind(handle,edge){
    handle.dataset.edge=edge;
    handle.addEventListener('pointerdown',event=>{
      if(event.button!==0||drag)return;
      event.preventDefault();
      clearTimeout(timer);
      const box=panel.getBoundingClientRect();
      drag={id:event.pointerId,x:event.screenX,y:event.screenY,box,
        width:panel.style.getPropertyValue('--pip-width'),ratio:panel.style.getPropertyValue('--pip-ratio'),
        horizontal:edge.includes('e')?1:edge.includes('w')?-1:0,
        vertical:edge.includes('s')?1:edge.includes('n')?-1:0};
      handle.setPointerCapture(event.pointerId);
    });
    handle.addEventListener('pointermove',move);
    handle.addEventListener('pointerup',finish);
    handle.addEventListener('lostpointercapture',event=>{if(event.pointerId===drag?.id)endDrag(true);});
  }
  bind(grip,win?'se':'nw');
  for(const edge of win?['n','s','e','w','ne','nw','sw']:['n','w']){
    const handle=doc.createElement('span');
    handle.className='jfPipEdge';
    bind(handle,edge);panel.append(handle);
  }
  grip.addEventListener('click',event=>{if(event.detail===0)apply(frameTarget||size(span()));});
  grip.addEventListener('keydown',event=>{
    const step={ArrowUp:32,ArrowRight:32,ArrowDown:-32,ArrowLeft:-32}[event.key];
    if(step){event.preventDefault();event.stopPropagation();apply(size(span()+step));}
  });
  if(!win)apply(size(420));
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
