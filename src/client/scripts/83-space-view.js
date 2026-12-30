// Keep this viewport independent of grid mounting and feed playback. Once
// mounted a step only touches the five neighbours, regardless of library size.
const jfSpaceViewport=(()=>{
  const host=document.getElementById('jfSpaceView');
  const get=s=>host.querySelector(s);
  const stage=get('.jfSpaceStage'), title=get('.jfSpaceTitle'), counter=get('.jfSpaceIndex');
  const range=get('#jfSpaceRange'), prev=get('.jfSpacePrev'), next=get('.jfSpaceNext');
  const name=item=>item.displayName||item.title||'未命名';
  const cards=new Map();
  let items=[],index=0,active=false,resize,drag,settle=0,scrub=0,snap=0;
  let boxWidth=0,boxHeight=0,lastTurn=-Infinity,lastPaint=-Infinity,queued=0,rest=0;
  const key=()=>items[index]?.key||'';
  const wrap=i=>(i%items.length+items.length)%items.length;
  const number=n=>String(n).padStart(2,'0');
  const palette=['--space-a','--space-b','--space-c'];

  // A white screen, black bars and grey credits have no light colour of
  // their own. Only chromatic pixels can tint the theme's base lighting.
  // Sample three bands once per settled poster, never during a drag.
  function tint(pixels,band){
    const sum=[0,0,0];
    let total=0;
    for(let y=0;y<9;y++)for(let x=band*4;x<band*4+4;x++){
      const i=(y*12+x)*4;
      const r=pixels[i],g=pixels[i+1],b=pixels[i+2];
      const chroma=Math.max(r,g,b)-Math.min(r,g,b);
      const weight=Math.max(0,chroma-22)*pixels[i+3]/255;
      if(!weight)continue;
      total+=weight;
      sum[0]+=r*weight;sum[1]+=g*weight;sum[2]+=b*weight;
    }
    if(!total)return 'transparent';
    const opacity=Math.min(.23,total/(36*325)).toFixed(3);
    return 'rgba('+sum.map(value=>Math.round(value/total)).join(',')+','+opacity+')';
  }
  function wash(){
    settle=0;
    const card=cards.get(key()), img=card?.querySelector('img');
    if(!img?.naturalWidth){
      for(const prop of palette)host.style.removeProperty(prop);
      return;
    }
    if(!card.tones){
      try{
        const canvas=document.createElement('canvas');
        canvas.width=12;canvas.height=9;
        const ctx=canvas.getContext('2d');
        ctx.drawImage(img,0,0,12,9);
        const pixels=ctx.getImageData(0,0,12,9).data;
        card.tones=palette.map((_,i)=>tint(pixels,i));
      }catch{card.tones=palette.map(()=>'transparent');}
    }
    palette.forEach((prop,i)=>host.style.setProperty(prop,card.tones[i]));
  }
  function scheduleWash(){
    clearTimeout(settle);
    settle=setTimeout(wash,150);
  }
  function discard(card){
    const img=card.querySelector('img');
    if(img){
      img.onload=img.onerror=null;
      img.removeAttribute('src');
    }
    card.remove();
  }
  function make(item,hop){
    const card=document.createElement('button');
    card.type='button';
    card.className='jfSpaceCard';
    card.dataset.key=item.key;
    card.innerHTML='<span class="jfSpaceFallback"></span><span class="jfSpaceCue" aria-hidden="true"></span>';
    const fallback=card.firstChild;
    card.cover=item.cover;
    if(item.cover){
      const img=new Image();
      img.alt='';img.draggable=false;img.decoding='async';
      img.fetchPriority=!hop?'high':Math.abs(hop)===1?'auto':'low';
      img.onload=()=>{fallback.hidden=true;if(key()===item.key)scheduleWash()};
      img.onerror=()=>{img.remove();if(key()===item.key)scheduleWash()};
      card.insertBefore(img,card.lastChild);
      img.src=item.cover;
    }
    stage.append(card);
    return card;
  }
  function position(){
    const w=boxWidth,h=boxHeight;
    if(!w||!h||!items.length)return;
    const size=ratio=>{
      const width=Math.min(h*.94*ratio,w*(w<650 ? .71 : ratio>1.48 ? .55 : .47));
      return [width,width/ratio];
    };
    const [center,height]=size(jfVideoCoverRatio(items[index]));
    for(const card of cards.values()){
      const hop=+card.dataset.hop;
      // Keep all three planes aligned, including a portrait flanked by
      // two widescreen stills. Only the centre shows the complete poster.
      const bw=hop ? Math.max(center,w*.46) : center;
      const bh=height;
      const offset=Math.sign(hop)*(center*.40+bw*.36+(Math.abs(hop)-1)*w*.42);
      const set=(k,v)=>card.style.setProperty(k,v);
      set('--sw',bw+'px');set('--sh',bh+'px');
      set('--sx',offset+'px');set('--sy',-Math.sign(hop)*28+'deg');
      set('--ss',hop?'.89':'1');
    }
  }
  function measure(){
    if(!active)return;
    const y=Math.round(host.getBoundingClientRect().top+scrollY);
    host.style.setProperty('--space-top',(Math.max(0,y)+(mediaSelectMode?82:0))+'px');
    boxWidth=stage.clientWidth;
    boxHeight=stage.clientHeight;
    position();
  }
  function selection(){
    if(!active)return;
    const changed=host.classList.contains('jfSpaceSelecting')!==mediaSelectMode;
    host.classList.toggle('jfSpaceSelecting',mediaSelectMode);
    for(const card of cards.values()){
      const id=card.dataset.key,main=card.dataset.hop==='0';
      card.setAttribute('aria-label',(main?(mediaSelectMode?'选择':'播放'):'切换至')+card.firstChild.textContent);
      if(mediaSelectMode)card.setAttribute('aria-pressed',String(mediaSelectedKeys.has(id)));
      else card.removeAttribute('aria-pressed');
    }
    if(changed)measure();
  }
  function caption(i){
    const n=items.length,current=items[i];
    title.textContent=current?name(current):'没有匹配的影片';
    title.title=title.textContent;
    counter.textContent=n?number(i+1)+' / '+number(n):'';
    prev.hidden=next.hidden=range.hidden=n<2;
    range.max=String(Math.max(1,n));range.value=String(i+1);
    range.setAttribute('aria-valuetext',title.textContent+' '+counter.textContent);
  }
  function paint(){
    clearTimeout(queued);queued=0;
    lastPaint=performance.now();
    const n=items.length;
    const focused=stage.contains(document.activeElement);
    const plan=new Map();
    const spread=navigator.connection?.saveData?[0,-1,1]:[0,-1,1,-2,2];
    if(n)for(const hop of spread){
      const item=items[wrap(index+hop)];
      if(!plan.has(item.key))plan.set(item.key,{item,hop});
    }
    for(const [id,card] of cards){
      if(!plan.has(id)||card.cover!==plan.get(id).item.cover){
        discard(card);cards.delete(id);
      }
    }
    for(const [id,{item,hop}] of plan){
      const card=cards.get(id)||make(item,hop);
      cards.set(id,card);
      if(card.firstChild.textContent!==name(item))card.firstChild.textContent=name(item);
      card.dataset.hop=hop;
      card.inert=Math.abs(hop)>1;
      card.tabIndex=hop?-1:0;
    }
    position();selection();scheduleWash();
    if(focused)(cards.get(key())||host).focus({preventScroll:true});
  }
  function calm(){
    clearTimeout(rest);
    rest=0;lastTurn=-Infinity;
    document.body.classList.remove('jfSpaceRush');
  }
  function turn(value,immediate=false){
    if(!active||items.length<2)return;
    clearTimeout(scrub);
    const now=performance.now(),fast=now-lastTurn<185;
    lastTurn=now;
    index=wrap(value);
    caption(index);
    // Never queue an animation for each key repeat. Keep the cursor exact
    // and sample the most recent destination during a continuous burst.
    if(fast||rest){
      if(!rest)document.body.classList.add('jfSpaceRush');
      clearTimeout(rest);
      rest=setTimeout(calm,260);
      clearTimeout(settle);
      const delay=115-(now-lastPaint);
      if(!immediate&&delay>0){
        if(!queued)queued=setTimeout(paint,delay);
        return;
      }
    }
    paint();
  }
  function render(list,focusKey){
    clearTimeout(scrub);calm();
    items=list;
    index=Math.max(0,focusKey?items.findIndex(item=>item.key===focusKey):0);
    if(!active){
      active=true;
      resize=new ResizeObserver(measure);
      for(const el of [stage,document.querySelector('.studioHeader'),document.getElementById('jfMediaPreference'),
        document.getElementById('folderContext'),document.getElementById('folderTiles')])if(el)resize.observe(el);
      window.addEventListener('resize',measure);
    }
    measure();caption(index);paint();
  }
  // Coalesce fast scrubbing. Preview the title immediately, issue image
  // requests only when the thumb settles or the user releases it.
  function seek(){
    clearTimeout(scrub);scrub=0;
    turn(Number(range.value)-1,true);
  }
  range.addEventListener('input',()=>{
    const i=Number(range.value)-1;
    if(!items[i])return;
    caption(i);
    clearTimeout(scrub);scrub=setTimeout(seek,90);
  });
  range.addEventListener('change',seek);
  range.addEventListener('keydown',event=>{
    if(event.key==='Escape'&&!mediaSelectMode){
      event.preventDefault();event.stopPropagation();jfSpaceExit();
    }
  });
  prev.onclick=()=>turn(index-1);
  next.onclick=()=>turn(index+1);
  get('#jfSpaceClose').onclick=()=>jfSpaceExit();
  get('#jfSpaceFilters').onclick=event=>{
    const expanded=document.body.classList.toggle('jfSpaceFiltersOpen');
    event.currentTarget.setAttribute('aria-expanded',String(expanded));
    window.scrollTo({top:0,behavior:'instant'});
    measure();
  };
  stage.addEventListener('click',event=>{
    const card=event.target.closest('.jfSpaceCard');
    if(!card||card.inert||!active)return;
    const hop=Number(card.dataset.hop);
    if(hop)turn(queued?items.findIndex(item=>item.key===card.dataset.key):index+hop,true);
    else if(event.ctrlKey||event.metaKey)jfSpaceSelect(key(),event.shiftKey);
    else jfSpacePlay(key(),event.shiftKey);
  });
  function release(){
    if(!drag)return;
    if(stage.hasPointerCapture(drag.id))stage.releasePointerCapture(drag.id);
    stage.style.translate='';
    drag=null;
  }
  stage.addEventListener('pointerdown',event=>{
    if(!event.isPrimary||event.button!==0||items.length<2){release();return}
    drag={x:event.clientX,y:event.clientY,id:event.pointerId};
  });
  stage.addEventListener('pointermove',event=>{
    if(!drag||event.pointerId!==drag.id||!event.buttons)return;
    const x=event.clientX-drag.x;
    if(!drag.moving){
      if(Math.abs(x)<9||Math.abs(x)<Math.abs(event.clientY-drag.y))return;
      stage.setPointerCapture(drag.id);
      drag.moving=true;
    }
    if(!matchMedia('(prefers-reduced-motion:reduce)').matches)
      stage.style.translate=Math.max(-70,Math.min(70,x*.38))+'px';
  });
  stage.addEventListener('pointerup',event=>{
    if(!drag||event.pointerId!==drag.id)return;
    const delta=event.clientX-drag.x,moving=drag.moving;
    release();
    if(moving&&Math.abs(delta)>Math.min(50,boxWidth*.07))turn(index+(delta<0?1:-1));
  });
  stage.addEventListener('pointercancel',release);
  stage.addEventListener('lostpointercapture',event=>{if(event.target===stage)release()});
  let travel=0,lastWheel=0;
  stage.addEventListener('wheel',event=>{
    if(!active||items.length<2||event.ctrlKey||event.metaKey)return;
    const horizontal=Math.abs(event.deltaX)>Math.abs(event.deltaY);
    if(!horizontal&&document.documentElement.scrollHeight>innerHeight+2&&!event.shiftKey)return;
    event.preventDefault();
    const now=performance.now();
    if(now-lastWheel>170)travel=0;
    lastWheel=now;
    travel+=(horizontal?event.deltaX:event.deltaY)*(event.deltaMode?36:1);
    if(Math.abs(travel)>=52&&now-snap>110){
      turn(index+Math.sign(travel));snap=now;travel=0;
    }
  },{passive:false});
  window.addEventListener('keydown',event=>{
    if(!active||!jfSpaceCanNavigate(event))return;
    const action=event.key;
    if(action==='Escape')jfSpaceExit();
    else if(action==='ArrowLeft')turn(index-1);
    else if(action==='ArrowRight')turn(index+1);
    else if(action==='Home')turn(0);
    else if(action==='End')turn(items.length-1);
    else if(action==='Enter'&&!event.target.closest('button')&&key())jfSpacePlay(key(),event.shiftKey);
    else return;
    event.preventDefault();event.stopImmediatePropagation();
  },true);
  function dispose(){
    active=false;
    release();resize?.disconnect();resize=null;
    window.removeEventListener('resize',measure);
    clearTimeout(settle);clearTimeout(scrub);clearTimeout(queued);queued=0;
    calm();travel=lastWheel=snap=0;
    for(const card of cards.values())discard(card);
    cards.clear();items=[];index=0;
    title.textContent=title.title=counter.textContent='';
    range.removeAttribute('aria-valuetext');
    for(const prop of palette)host.style.removeProperty(prop);
  }
  return {render,dispose,key,selection};
})();
function jfSpaceRender(items,focusKey){jfSpaceViewport.render(items,focusKey)}
function jfSpaceDispose(){jfSpaceViewport.dispose()}
function jfSpaceCurrentKey(){return jfSpaceViewport.key()}
function jfSpaceSyncSelection(){jfSpaceViewport.selection()}
