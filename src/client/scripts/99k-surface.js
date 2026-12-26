// A local, per-library desk. Persist references and coordinates only. Never
// copy a quote, a file name or a thumbnail into the browser's storage.
(()=>{
  if(window.jfRelayClient)return;
  const byId=id=>document.getElementById(id);
  const svg=body=>'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+body+'</svg>';
  const glyph={
    desk:svg('<path d="m3 7.4 8-4.1a2.2 2.2 0 0 1 2 0l8 4.1c.8.4.8 1.1 0 1.5l-8 4.2a2.2 2.2 0 0 1-2 0L3 8.9c-.8-.4-.8-1.1 0-1.5Z" fill="currentColor" fill-opacity=".16"/><path d="m3 12.5 8 4a2.2 2.2 0 0 0 2 0l8-4M3 16.6l8 4a2.2 2.2 0 0 0 2 0l8-4"/>'),
    book:svg('<path d="M12 6c-3-2-6-2-10-1v14c4-1 7-1 10 1 3-2 6-2 10-1V5c-4-1-7-1-10 1Zm0 0v14"/>'),
    video:svg('<rect x="2" y="4.5" width="20" height="15" rx="4"/><path d="m10 9 5 3-5 3Z" fill="currentColor"/>'),
    image:svg('<rect x="3" y="3" width="18" height="18" rx="4"/><circle cx="15.8" cy="8.4" r="1.5"/><path d="m3 16 5-5 5.5 5.5m-1.5-1.4 4-3.6 5 4.7"/>'),
    note:svg('<path d="M20 12v5q0 4-4 4H7q-4 0-4-4V8q0-4 4-4h5M9 15l1-4 8.5-8.5q1-1 2 0l1 1q1 1 0 2L13 14Z"/>'),
    clip:svg('<path d="M10 5H6a3 3 0 0 0-3 3v5h5q0 3-4 5l2 2q4-2 4-7zM21 5h-4a3 3 0 0 0-3 3v5h5q0 3-4 5l2 2q4-2 4-7z"/>'),
    add:svg('<path d="M5 12h14M12 5v14"/>'), close:svg('<path d="m6 6 12 12M18 6 6 18"/>'),
    remove:svg('<path d="M5 12h14"/>'), check:svg('<path d="m5 12 5 5 9-10"/>'),
    stack:svg('<rect x="8" y="7" width="13" height="14" rx="3"/><path d="M4 16 2.5 7q-.4-3 2.7-3.6L14 2q2.7-.5 3.2 2"/>'),
    grid:svg([3,13.5].flatMap(x=>[3,13.5].map(y=>'<rect x="'+x+'" y="'+y+'" width="7.5" height="7.5" rx="2.2"/>')).join(''))
  };
  const node=(tag,cls,text)=>{
    const e=document.createElement(tag);
    if(cls)e.className=cls;
    if(text)e.textContent=text;
    return e;
  };
  function button(label,icon,id,fn,cls){
    const b=node('button',cls);
    if(id)b.id=id;
    b.type='button';b.title=label;b.setAttribute('aria-label',label);
    b.innerHTML=glyph[icon];b.onclick=fn;
    return b;
  }
  const key=i=>i.kind+':'+i.id;
  const clamp=n=>Math.min(1,Math.max(0,n));
  const limit=12;
  const kinds=['book','video','image','note','clip'];
  const temporary=new Map();
  let nextImage=0;
  function reference(i){
    if(!kinds.includes(i?.kind)||!/^[\da-f]{16,32}$/i.test(i.id))return null;
    const p={};
    for(const k of ['time','rate','chapter','ratio','x','y','zoom','offset','anchorY','spreadStart','mode','night','sharp','capturedAt']){
      const v=i.position?.[k];
      if(Number.isFinite(v)||typeof v==='boolean'||(k==='mode'&&/^[a-z-]{1,16}$/i.test(v)))p[k]=v;
    }
    return {kind:i.kind,id:i.id,position:Object.keys(p).length?p:null};
  }
  let storage='',recent=[],layout=[],removed=[],initialized=false;
  function useLibrary(id){
    if(!/^[a-f0-9]{24}$/i.test(id)||storage==='jf.surface.1.'+id)return;
    storage='jf.surface.1.'+id;
    for(const image of temporary.values())URL.revokeObjectURL(image.preview);
    temporary.clear();
    recent=[];layout=[];removed=[];initialized=false;
    try{
      const saved=JSON.parse(localStorage.getItem(storage));
      if(!saved)return;
      recent=saved.recent.map(reference).filter(Boolean).slice(0,32);
      const valid=k=>recent.some(i=>key(i)===k);
      layout=saved.layout.filter(o=>valid(o?.key)).slice(0,limit).map(o=>({
        key:o.key,z:Number.isInteger(o.z)?o.z:0,
        ...(Number.isFinite(o.x)&&Number.isFinite(o.y)?{x:clamp(o.x),y:clamp(o.y)}:{})
      }));
      removed=saved.removed.filter(valid);initialized=!!saved.initialized;
    }catch{/* Storage disabled or from a partial previous session. */}
  }
  function save(){
    if(!storage)return;
    const stored=layout.filter(o=>!temporary.has(o.key));
    try{localStorage.setItem(storage,JSON.stringify({recent,layout:stored,removed,initialized}));}catch{}
  }
  function remember(item){
    const ref=reference(item);
    if(!ref)return;
    const k=key(ref);
    const previous=recent.find(i=>key(i)===k);
    if(ref.kind==='video')ref.position??=previous?.position||null;
    recent=[ref,...recent.filter(i=>key(i)!==k)];
    if(recent.length>32){
      const idx=recent.findLastIndex(r=>!layout.some(o=>o.key===key(r)));
      const [old]=recent.splice(idx,1);
      removed=removed.filter(s=>s!==key(old));
    }
    if(initialized&&layout.length<limit&&!layout.some(o=>o.key===k)&&!removed.includes(k))
      layout.push({key:k,z:layout.length+1});
    save();
  }

  const desk=node('dialog');desk.id='jfSurface';desk.setAttribute('aria-label','液态书桌');
  const top=node('div','jfSurfaceBar'),brand=node('div','jfSurfaceBrand','液态书桌');
  brand.insertAdjacentHTML('afterbegin',glyph.desk);
  const tools=node('div','jfSurfaceTools');
  const add=button('添加到书桌','add','jfSurfaceAdd',()=>pick(picker.hidden));
  const stack=button('按类型叠放','stack','jfSurfaceStack',()=>arrange(true));
  const spread=button('全部摊开','grid','jfSurfaceSpread',()=>arrange(false));
  tools.append(add,stack,spread);
  top.append(brand,tools,button('返回','close','jfSurfaceClose',()=>hide()));
  const stage=node('div','jfSurfaceStage'),dock=node('div','jfSurfaceDock'),picker=node('div','jfSurfacePicker');
  const status=node('div','jfSurfaceStatus');
  const files=node('input');files.type='file';files.accept='image/png,image/jpeg,image/webp,image/avif';files.hidden=true;
  const lightbox=node('button','jfSurfaceLightbox');
  lightbox.type='button';lightbox.hidden=true;lightbox.setAttribute('aria-label','返回书桌');
  function closePreview(){
    lightbox.hidden=true;lightbox.replaceChildren();top.inert=stage.inert=dock.inert=false;
    tiles.get(lightbox.dataset.key)?.querySelector('button').focus({preventScroll:true});
  }
  lightbox.onclick=closePreview;
  status.setAttribute('role','status');picker.hidden=dock.hidden=true;
  add.setAttribute('aria-expanded','false');
  desk.append(top,stage,dock,picker,status,files,lightbox);
  document.body.append(desk);
  let items=new Map(),tiles=new Map(),currentKey='',pause=null,busy=false,epoch=0,drag=null;
  let messageTimer;
  function message(text){
    clearTimeout(messageTimer);
    status.textContent=text;
    messageTimer=setTimeout(()=>status.textContent='',2800);
  }
  const motion=matchMedia('(prefers-reduced-motion: no-preference)');
  function fly(card,reverse=false){
    if(!motion.matches||!card||!card.animate)return;
    const rect=card.getBoundingClientRect();
    const dest='translate('+(innerWidth/2-rect.left-rect.width/2)+'px,'+(innerHeight/2-rect.top-rect.height/2)+'px) scale('+
      Math.min(innerWidth/rect.width,innerHeight/rect.height)*.84+')';
    const frames=[{transform:dest,opacity:.04},{transform:'none',opacity:1}];
    return card.animate(reverse?frames.reverse():frames,{duration:reverse?210:420,easing:'cubic-bezier(.2,.8,.2,1)'}).finished.catch(()=>{});
  }
  function pick(open){
    const wasOpen=!picker.hidden;
    picker.hidden=!open;
    add.setAttribute('aria-expanded',String(open));
    stage.inert=dock.inert=open;
    if(!open){
      if(wasOpen&&desk.open)add.focus({preventScroll:true});
      return;
    }
    const attach=button('临时图片','image','jfSurfaceAttach',()=>files.click());
    attach.append(node('span','','临时图片'));
    attach.insertAdjacentHTML('beforeend',glyph.add);
    const rows=[attach];
    for(const [k,item] of items){
      const selected=layout.some(o=>o.key===k);
      const row=button((selected?'移出书桌 · ':'添加 · ')+item.title,item.kind,'',()=>toggle(k));
      row.dataset.key=k;row.setAttribute('aria-pressed',String(selected));
      row.append(node('span','',item.title));
      row.insertAdjacentHTML('beforeend',selected?glyph.check:glyph.add);
      rows.push(row);
    }
    picker.replaceChildren(...rows);
    if(!wasOpen){
      picker.scrollTop=0;
      attach.focus({preventScroll:true});
    }
  }
  function space(){
    if(layout.length<limit)return true;
    // Reuse an unavailable file's slot only when the user needs the space.
    const missing=layout.findIndex(o=>!items.has(o.key));
    if(missing<0){message('书桌已满，请先移出一项');return false;}
    layout.splice(missing,1);return true;
  }
  function attachImage(file){
    if(!file||!/^image\/(png|jpeg|webp|avif)$/.test(file.type))return message('请选择 PNG、JPEG、WebP 或 AVIF 图片');
    if(!space())return;
    const item={kind:'image',id:'temp-'+(++nextImage),title:file.name||'临时图片',subtitle:'临时',preview:URL.createObjectURL(file)};
    const k=key(item);
    temporary.set(k,item);items.set(k,item);
    layout.push({key:k,z:layout.length+1});
    pick(false);render();front(k);
  }
  files.onchange=()=>{if(files.files.length)attachImage(files.files[0]);files.value='';};
  desk.addEventListener('paste',e=>{
    const file=e.clipboardData?.files[0];
    if(file&&lightbox.hidden&&!busy){e.preventDefault();attachImage(file);}
  });
  desk.addEventListener('dragover',e=>{e.preventDefault();e.stopPropagation();});
  desk.addEventListener('drop',e=>{
    e.preventDefault();e.stopPropagation();
    if(lightbox.hidden&&!busy)attachImage(e.dataTransfer.files[0]);
  });
  function toggle(k){
    const old=layout.find(o=>o.key===k);
    const index=[...tiles.keys()].indexOf(k);
    if(old){
      layout=layout.filter(o=>o!==old);
      if(temporary.has(k)){
        URL.revokeObjectURL(temporary.get(k).preview);
        temporary.delete(k);items.delete(k);
      }else removed.unshift(k);
    }else{
      if(!space())return;
      removed=removed.filter(id=>id!==k);
      layout.push({key:k,z:layout.length+1});remember(items.get(k));
    }
    save();render();
    if(!picker.hidden){
      const y=picker.scrollTop;
      pick(true);picker.scrollTop=y;
      ([...picker.children].find(b=>b.dataset.key===k)||picker.firstElementChild).focus({preventScroll:true});
    }else if(old){
      const next=[...tiles.values()][Math.min(index,tiles.size-1)];
      (next?.querySelector('.jfSurfaceCard')||add).focus({preventScroll:true});
    }
  }
  function front(k){
    const pos=layout.find(o=>o.key===k);
    if(!pos)return;
    const layers=layout.filter(o=>o!==pos).sort((a,b)=>a.z-b.z);
    layers.push(pos);
    layers.forEach((o,i)=>{
      o.z=i+1;
      const t=tiles.get(o.key);if(t)t.style.zIndex=o.z;
    });
    save();
  }
  // Coordinates are relative to the available travel of a card, not the screen.
  // Keeping auto slots separate from layer order prevents a lift shuffling peers.
  function move(t,x,y){
    const w=Math.max(0,stage.clientWidth-t.offsetWidth),h=Math.max(0,stage.clientHeight-t.offsetHeight);
    t.style.left=Math.round(w*x)+'px';t.style.top=Math.round(h*y)+'px';
  }
  function grid(n){
    const w=stage.clientWidth,h=stage.clientHeight;
    let cols=1,best=0;
    for(let c=1;c<=n;c++){
      const r=Math.ceil(n/c),size=Math.min(w/(c*1.27),h/r);
      if(size>best){cols=c;best=size;}
    }
    const rows=Math.ceil(n/cols);
    const size=Math.min(342,best*.9);
    const cw=Math.min(w/cols,size*1.65),ch=Math.min(h/rows,size*1.16);
    return {size,slot(i){
      const count=Math.min(cols,n-Math.floor(i/cols)*cols);
      return [w/2+(i%cols-(count-1)/2)*cw,h/2+(Math.floor(i/cols)-(rows-1)/2)*ch];
    }};
  }
  function position(){
    if(!desk.open||!tiles.size)return;
    const {size,slot}=grid(tiles.size);
    const w=stage.clientWidth,h=stage.clientHeight;
    const shapes={book:[.76,1],video:[1.25,.86],image:[1.08,.94],note:[1.12,.87],clip:[1.08,.9]};
    let i=0;
    for(const [k,t] of tiles){
      const [a,b]=shapes[items.get(k).kind],o=layout.find(x=>x.key===k);
      t.style.width=Math.round(size*a)+'px';t.style.height=Math.round(size*b)+'px';
      const [x,y]=slot(i++);
      move(t,o.x??clamp((x-size*a/2)/Math.max(1,w-size*a)),o.y??clamp((y-size*b/2)/Math.max(1,h-size*b)));
    }
  }
  function arrange(pile){
    const groups=[...new Set([...tiles.keys()].map(k=>items.get(k).kind))],count={};
    const {slot}=grid(groups.length);
    for(const [k,t] of tiles){
      const o=layout.find(o=>o.key===k);
      if(pile){
        const kind=items.get(k).kind,[x,y]=slot(groups.indexOf(kind));
        const delta=(count[kind]||0)*9;count[kind]=(count[kind]||0)+1;
        o.x=clamp((x-t.offsetWidth/2+delta)/Math.max(1,stage.clientWidth-t.offsetWidth));
        o.y=clamp((y-t.offsetHeight/2+delta)/Math.max(1,stage.clientHeight-t.offsetHeight));
      }else{delete o.x;delete o.y;}
    }
    stage.classList.add('arranging');
    position();save();
    setTimeout(()=>stage.classList.remove('arranging'),420);
  }
  function focusCard(k){
    front(k);
    const card=tiles.get(k);card.querySelector('button').focus({preventScroll:true});
    if(motion.matches)card.animate([{scale:1},{scale:1.07},{scale:1}],{duration:310});
  }
  function createCard(k,item,i){
    const tile=node('div','jfSurfaceTile');
    tile.dataset.kind=item.kind;tile.dataset.key=k;
    tile.style.setProperty('--tilt',[-3,2.4,-1.6,3.1,-2.2,1.2][i%6]+'deg');
    tile.style.setProperty('--hue',String([194,221,267,164,344,28][parseInt(item.id.slice(-2),16)%6]));
    tile.classList.toggle('isHere',currentKey===k);
    const card=button(item.title,item.kind,'',()=>activate(k),'jfSurfaceCard');
    const art=artwork(item);
    const info=node('span','jfSurfaceInfo');
    const line=node('span','jfSurfaceLine',item.subtitle);
    line.insertAdjacentHTML('afterbegin',glyph[item.kind]);
    info.append(node('strong','',item.title),line);
    if(item.progress>0){
      const meter=node('span','jfSurfaceMeter');meter.style.width=clamp(item.progress)*100+'%';info.append(meter);
    }
    card.replaceChildren(art,info);
    tile.append(card,button('移出书桌 · '+item.title,'remove','',()=>toggle(k),'jfSurfaceRemove'));
    const tab=button(item.title,item.kind,'',()=>focusCard(k),'jfSurfaceTab');
    tab.dataset.key=k;tab.classList.toggle('isHere',currentKey===k);
    mini(tab,item);
    dock.append(tab);
    return tile;
  }
  function mini(tab,item){
    if(!tab)return;
    if(item.preview){
      const img=node('img');img.alt='';img.draggable=false;img.src=item.preview;
      img.onerror=()=>img.remove();tab.append(img);
    }else if(item.text||item.kind==='book'){
      tab.replaceChildren(node('span','',Array.from(item.title.trim())[0]));
    }
  }
  function artwork(item){
    const art=node('span','jfSurfaceArt');
    art.innerHTML=glyph[item.kind];
    if(item.preview){
      const img=node('img');img.alt='';img.draggable=false;
      img.onerror=()=>{
        if(temporary.has(key(item))){
          toggle(key(item));message('无法显示这张图片');return;
        }
        item.preview='';
        art.replaceWith(artwork(item));
        mini([...dock.children].find(b=>b.dataset.key===key(item)),item);
      };
      img.src=item.preview;
      art.append(img);
    }else if(item.text){
      art.append(node('span','jfSurfaceQuote',item.text.slice(0,240)));
    }else if(item.kind==='book'){
      art.append(node('span','jfSurfaceCover',item.title));
    }
    return art;
  }
  function render(){
    if(drag)drop({pointerId:drag.id});
    tiles=new Map();stage.replaceChildren();dock.replaceChildren();
    layout.forEach((o,i)=>{
      const item=items.get(o.key);
      if(!item)return;
      const t=createCard(o.key,item,i);
      t.style.zIndex=o.z;tiles.set(o.key,t);stage.append(t);
    });
    if(!tiles.size){
      const empty=node('div','jfSurfaceEmpty',items.size?'轻点 ＋ 添加到书桌':'打开书或视频后，在这里继续');
      empty.insertAdjacentHTML('afterbegin',glyph.desk);stage.append(empty);
    }
    add.disabled=false;spread.disabled=stack.disabled=tiles.size<2;
    dock.hidden=tiles.size<2;
    position();
  }
  function fill(list,current){
    items=new Map([...temporary,...list.map(i=>[key(i),i])]);
    if(current&&!items.has(currentKey))items.set(currentKey,current);
    // Keep missing references for an unavailable disk or temporary read failure.
    const addOne=k=>{
      if(!items.has(k)||layout.some(o=>o.key===k)||removed.includes(k)||layout.length>=limit)return;
      layout.push({key:k,z:layout.length+1});
    };
    if(!initialized&&items.size){
      for(const kind of kinds){
        const item=list.find(i=>i.kind===kind);
        if(item)addOne(key(item));
      }
      for(const item of list){if(layout.length>=6)break;addOne(key(item));}
      initialized=true;
    }
    addOne(currentKey);
    if(currentKey)front(currentKey);
    if(currentKey&&!removed.includes(currentKey)&&!layout.some(o=>o.key===currentKey)){
      message('书桌已满，移出一项后可添加当前内容');
    }
    for(const o of layout){
      const item=items.get(o.key);
      if(item&&!temporary.has(o.key)&&!recent.some(i=>key(i)===o.key))remember(item);
    }
    save();render();
  }
  async function show(){
    if(desk.open||document.querySelector('dialog[open]'))return;
    const id=++epoch;
    window.jfStopRemote?.();
    const current=jfDeskItems.current();
    currentKey=current?key(current):'';
    if(current)remember(current);
    if(current?.kind==='video'){
      const v=feedAudibleVideo();
      if(v&&!v.paused){pause=v;v.pause();}
      setStudioFeedPanel('tools',false);
    }
    busy=false;stage.replaceChildren();tiles.clear();dock.hidden=true;pick(false);
    add.disabled=stack.disabled=spread.disabled=true;status.textContent='';
    desk.showModal();desk.setAttribute('aria-busy','true');
    try{
      const list=await jfDeskItems.collect(recent,item=>{
        if(id!==epoch)return;
        tiles.get(key(item))?.querySelector('.jfSurfaceArt')?.replaceWith(artwork(item));
        mini([...dock.children].find(b=>b.dataset.key===key(item)),item);
      });
      if(id!==epoch)return;
      fill(list,current);
      fly(tiles.get(currentKey));
    }catch(error){
      if(id===epoch)message(error.message||'暂时无法打开书桌');
    }finally{if(id===epoch)desk.removeAttribute('aria-busy');}
  }
  function hide(resume=true){
    if(!lightbox.hidden)closePreview();
    ++epoch;pick(false);drag=null;
    desk.close();
    if(resume&&pause&&pause===feedAudibleVideo())pause.play().catch(()=>{});
    pause=null;tiles.clear();items.clear();stage.replaceChildren();dock.replaceChildren();
  }
  async function activate(k){
    if(busy||!picker.hidden)return;
    busy=true;
    try{
      front(k);
      if(temporary.has(k)){
        const image=node('img');image.alt=items.get(k).title;image.src=items.get(k).preview;
        lightbox.replaceChildren(image);lightbox.dataset.key=k;lightbox.hidden=false;
        top.inert=stage.inert=dock.inert=true;lightbox.focus();
        return;
      }
      await fly(tiles.get(k),true);
      if(k!==currentKey&&(await jfDeskItems.open(items.get(k)))===false)throw Error('未能切换，请检查当前内容是否已保存');
      hide(k===currentKey);
    }catch(error){
      message(error.message||'无法打开，请检查文件是否仍在库中');
    }finally{busy=false;}
  }
  function back(){
    if(!lightbox.hidden)closePreview();else if(!picker.hidden)pick(false);else hide();
  }
  desk.addEventListener('cancel',e=>{e.preventDefault();if(!busy)back();});
  desk.addEventListener('click',e=>{
    if(busy){e.preventDefault();e.stopImmediatePropagation();return;}
    // Dismissing the picker must never activate what happened to be under
    // the finger. The toolbar stays usable while the cards and dock are inert.
    if(!picker.hidden&&!picker.contains(e.target)&&!add.contains(e.target)){
      pick(false);
      if(!top.contains(e.target)){e.preventDefault();e.stopImmediatePropagation();}
    }
  },true);
  stage.addEventListener('focusin',e=>{
    const tile=e.target.closest('.jfSurfaceTile');
    if(tile&&e.target.matches(':focus-visible'))front(tile.dataset.key);
  });
  stage.addEventListener('pointerdown',e=>{
    const card=e.target.closest('.jfSurfaceCard');
    if(!card||busy||e.button!==0||!e.isPrimary||drag)return;
    ignoreTap=null;
    const t=card.parentNode;
    drag={t,id:e.pointerId,x:e.clientX,y:e.clientY,left:t.offsetLeft,top:t.offsetTop};
    card.setPointerCapture(e.pointerId);
  });
  function place(t,x,y){
    const o=layout.find(o=>o.key===t.dataset.key);
    o.x=clamp(x/Math.max(1,stage.clientWidth-t.offsetWidth));
    o.y=clamp(y/Math.max(1,stage.clientHeight-t.offsetHeight));
    move(t,o.x,o.y);
  }
  stage.addEventListener('pointermove',e=>{
    if(drag?.id!==e.pointerId)return;
    const {t,x,y,left,top}=drag;
    if(!drag.moved){
      if(Math.hypot(e.clientX-x,e.clientY-y)<6)return;
      drag.moved=true;front(t.dataset.key);t.classList.add('moving');
    }
    place(t,left+e.clientX-x,top+e.clientY-y);
  });
  let ignoreTap=null;
  function drop(e){
    if(drag?.id!==e.pointerId)return;
    if(drag.moved){
      drag.t.classList.remove('moving');save();
      ignoreTap=e.type==='pointerup'?drag.t:null;
    }
    drag=null;
  }
  for(const type of ['pointerup','pointercancel','lostpointercapture'])stage.addEventListener(type,drop);
  stage.addEventListener('click',e=>{
    if(ignoreTap?.contains(e.target)&&e.detail){ignoreTap=null;e.preventDefault();e.stopImmediatePropagation();}
  },true);
  window.addEventListener('keydown',e=>{
    if(e.altKey&&e.code==='Backquote'){
      e.preventDefault();e.stopImmediatePropagation();
      if(!desk.open)show();else if(!busy)hide();
      return;
    }
    if(!desk.open)return;
    e.stopImmediatePropagation();
    if(busy){e.preventDefault();return;}
    if(e.key==='Escape'){
      e.preventDefault();
      back();
      return;
    }
    const t=e.target.closest?.('.jfSurfaceTile');
    const delta={ArrowUp:[0,-1],ArrowDown:[0,1],ArrowRight:[1,0],ArrowLeft:[-1,0]}[e.key];
    if(t&&delta){
      e.preventDefault();front(t.dataset.key);
      place(t,t.offsetLeft+delta[0]*16,t.offsetTop+delta[1]*16);save();
    }
  },true);
  new ResizeObserver(position).observe(stage);
  const entry=id=>button('液态书桌','desk',id,show);
  const trigger=entry('jfSurfaceToggle');
  byId('jfGlassToggle').before(trigger);
  const reader=entry('jfBookSurface');reader.className='jfReadIcon';
  byId('jfBookRelay').before(reader);
  const player=entry('jfVideoSurface');player.className='feedTool';
  const span=node('span','feedToolGlyph');span.append(player.firstChild);player.append(span);
  byId('jfVideoRelay').before(player);
  byId('assetClose').after(entry('jfPhotoSurface'));
  // Leave normal PDF zoom to the reader. Only a deep inward pinch starting
  // at or below fit crosses into the desk. Roll back its transient preview.
  let pinch=null;
  const distance=([a,b])=>Math.hypot(a.clientX-b.clientX,a.clientY-b.clientY);
  document.addEventListener('touchstart',e=>{
    pinch=null;
    if(e.touches.length!==2||window.visualViewport?.scale>1.01||desk.open||jfReader.hidden||!jfReadCenter.contains(e.target)||
       jfPdfJsState.capture||document.querySelector('dialog[open]')||jfDeskRestoring)return;
    const pdf=!!jfPdfJsState.doc;
    if(pdf&&jfDeskPdfZoom>1.01)return;
    const d=distance(e.touches);
    if(d>=96)pinch={d,pdf,zoom:jfDeskPdfZoom};
  },{passive:true,capture:true});
  document.addEventListener('touchmove',e=>{
    if(!pinch||e.touches.length!==2)return;
    const ratio=distance(e.touches)/pinch.d;
    // Even the first small outward movement must be left to browser zoom.
    if(ratio>(pinch.pdf?1.1:1)){pinch=null;return;}
    if(!pinch.pdf||ratio<.52)e.preventDefault();
    if(ratio>=.52)return;
    e.stopImmediatePropagation();
    if(pinch.pdf){jfDeskPdfZoom=pinch.zoom;jfPdfGestureReset();}
    pinch=null;show();
  },{passive:false,capture:true});
  for(const name of ['touchend','touchcancel'])document.addEventListener(name,()=>pinch=null,true);
  window.addEventListener('pagehide',()=>remember(jfDeskItems.current()));
  window.jfSurface={useLibrary,remember,show,isOpen:()=>desk.open};
})();
