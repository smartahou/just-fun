// The preference changes the chrome in place. Keep the library, player and
// reader mounted, including their current scroll and selection.
const jfApplyRelayMaterial=(()=>{
  const toggle=document.getElementById('jfGlassToggle');
  if(!toggle)return;
  const root=document.documentElement,key='jf-liquid-glass';
  const clay=document.getElementById('jfClayToggle'),clayKey='jf-clay';
  const surfaces=[...document.querySelectorAll(
    '.studioSearchWrap,.studioTools,.studioSort,#jfGlassToggle,#jfClayToggle,#jfSurfaceToggle,#studioRailToggle,#studioMediaRail,'+
    '#feedOverlay .feedHeader>button,#feedToolPanel,#studioRatingDock,#feedFilmstrip,'+
    '#feedABQuickActions,#feedOverlay .jfFilterPanel,'+
    '#jfReader .jfReaderBook,#jfReader .jfReaderTools,#jfReadFooter'
  )];
  const lists=document.querySelectorAll('#grid,#feedScroller');
  const svg=tag=>document.createElementNS('http://www.w3.org/2000/svg',tag);
  const quiet=matchMedia('(prefers-reduced-motion: reduce), (hover: none)');
  const opaque=matchMedia('(prefers-reduced-transparency: reduce), (forced-colors: active)');
  let filters,observer;

  // Displace the backdrop, never the icons. A flat central region preserves
  // detail. In the rounded rim the normal bends the sample inwards. One map
  // per fixed control, in CSS pixels, regenerated only if its dimensions change.
  function lensMap(width,height,r){
    const canvas=document.createElement('canvas');
    canvas.width=width;canvas.height=height;
    const ctx=canvas.getContext('2d');
    if(!ctx)return null;
    const image=ctx.createImageData(width,height),pixels=image.data;
    const bevel=Math.min(15,r*.69);
    for(let y=0,i=0;y<height;y++){
      const dy=y+.5-Math.max(r,Math.min(height-r,y+.5));
      for(let x=0;x<width;x++,i+=4){
        const dx=x+.5-Math.max(r,Math.min(width-r,x+.5));
        const length=Math.sqrt(dx*dx+dy*dy),depth=Math.max(0,(r-length)/bevel);
        // A smooth convex rim with no seam at the join to the clear centre.
        const bend=depth<1&&length>0?123*(1-depth)**2*(1+depth)/length:0;
        pixels[i]=128-dx*bend;
        pixels[i+1]=128-dy*bend;
        pixels[i+3]=255;
      }
    }
    ctx.putImageData(image,0,0);
    return canvas.toDataURL();
  }

  function sampleLens(filter,scale,result){
    const sample=svg('feDisplacementMap');
    sample.setAttribute('in','SourceGraphic');sample.setAttribute('in2','lens');
    sample.setAttribute('xChannelSelector','R');sample.setAttribute('yChannelSelector','G');
    sample.setAttribute('scale',scale);sample.setAttribute('result',result);
    filter.append(sample);
  }
  // Small fixed lenses split the warm/cool rays at the bevel. Both rays
  // coincide on the flat centre. Moving video and large panels only get one
  // tap, and the icons, type and actual media never enter this filter graph.
  function refract(filter,prism){
    if(!prism){sampleLens(filter,32,'focus');return;}
    sampleLens(filter,26,'warm');
    sampleLens(filter,33,'cool');
    for(const [ray,r,g,b] of [['warm',1,.5,0],['cool',0,.5,1]]){
      const rgb=svg('feColorMatrix');
      rgb.setAttribute('in',ray);
      rgb.setAttribute('values',[r,0,0,0,0, 0,g,0,0,0, 0,0,b,0,0, 0,0,0,1,0].join(' '));
      rgb.setAttribute('result',ray+'RGB');
      filter.append(rgb);
    }
    const combine=svg('feComposite');
    combine.setAttribute('in','warmRGB');combine.setAttribute('in2','coolRGB');
    combine.setAttribute('operator','arithmetic');
    combine.setAttribute('k2',1);combine.setAttribute('k3',1);
    filter.append(combine);
  }

  function stopRefraction(){
    observer?.disconnect();
    filters?.remove();
    filters=observer=null;
    for(const el of surfaces)el.style.removeProperty('--jf-lens');
  }
  function installRefraction(){
    stopRefraction();
    if(!root.hasAttribute('data-jf-glass')||opaque.matches||
      !window.ResizeObserver||!CSS.supports('backdrop-filter','url(#glass)'))return;
    filters=svg('svg');
    filters.setAttribute('aria-hidden','true');
    filters.setAttribute('width','0');filters.setAttribute('height','0');
    filters.style.cssText='position:fixed;top:0;left:0;pointer-events:none';
    const defs=svg('defs');
    filters.append(defs);document.body.append(filters);
    const lenses=new Map();
    const watching=new ResizeObserver(entries=>{
      if(observer!==watching)return;
      // Reuse maps across equal-sized keys in the same observation. Never
      // retain an unbounded history of search widths on a window resize.
      const maps=new Map();
      for(const {target} of entries){
        const width=target.offsetWidth,height=target.offsetHeight;
        if(!width||!height)continue;
        const previous=lenses.get(target);
        const radius=getComputedStyle(target).borderTopLeftRadius;
        const r=Math.min(width/2,height/2,radius.endsWith('px')?parseFloat(radius):Infinity);
        if(previous?.width===width&&previous.height===height&&previous.r===r)continue;
        if(previous){
          previous.filter.remove();lenses.delete(target);
          target.style.removeProperty('--jf-lens');
        }
        if(!r||width*height>180000)continue;
        const geometry=width+'x'+height+'x'+r;
        let map;
        try{map=maps.get(geometry)||lensMap(width,height,r);}catch{continue;}
        if(!map)continue;
        maps.set(geometry,map);
        const id='jfLens'+surfaces.indexOf(target);
        const filter=svg('filter'),image=svg('feImage');
        filter.id=id;
        filter.setAttribute('color-interpolation-filters','sRGB');
        // Percentages on feImage resolve against the SVG viewport (0 × 0),
        // not the control. Explicit CSS pixels keep the centre neutral.
        filter.setAttribute('filterUnits','userSpaceOnUse');
        for(const node of [filter,image]){
          node.setAttribute('x','0');node.setAttribute('y','0');
          node.setAttribute('width',width);node.setAttribute('height',height);
        }
        image.setAttribute('href',map);
        image.setAttribute('preserveAspectRatio','none');
        image.setAttribute('result','lens');
        filter.append(image);
        refract(filter,width*height<=54000&&!target.closest('#feedOverlay'));
        defs.append(filter);
        lenses.set(target,{width,height,r,filter});
        target.style.setProperty('--jf-lens','url(#'+id+')');
      }
    });
    observer=watching;
    for(const el of surfaces)observer.observe(el);
  }

  const lightFades=new Map();
  function cancelFade(el){
    lightFades.get(el)?.cancel();
    lightFades.delete(el);
  }
  function shine(event,el=event.currentTarget){
    if(quiet.matches||opaque.matches||event.pointerType==='touch')return;
    if(lightFades.has(el))cancelFade(el);
    const box=el.getBoundingClientRect();
    const x=Math.round(event.clientX-box.left)+'px',y=Math.round(event.clientY-box.top)+'px';
    if(el.style.getPropertyValue('--jf-shine-x')!==x)el.style.setProperty('--jf-shine-x',x);
    if(el.style.getPropertyValue('--jf-shine-y')!==y)el.style.setProperty('--jf-shine-y',y);
  }
  function glide(event){
    if(quiet.matches||opaque.matches||event.pointerType==='touch')return;
    const bar=event.currentTarget;
    const button=event.target.closest('button:enabled:hover:not([aria-pressed=true],.open)');
    if(!button)return;
    const x=button.offsetLeft+'px';
    if(bar.style.getPropertyValue('--jf-glide')===x)return;
    // Only slide a visible highlight. A new hover starts under the pointer.
    bar.classList.toggle('jfGliding',getComputedStyle(bar,'::before').opacity!=='0');
    bar.style.setProperty('--jf-glide',x);
  }
  // Leave the toolbar highlight at its last target throughout the fade.
  function resetLight(el){
    el.style.removeProperty('--jf-shine-x');
    el.style.removeProperty('--jf-shine-y');
  }
  function fadeLight(el){
    const x=el.style.getPropertyValue('--jf-shine-x');
    if(!x)return;
    const y=el.style.getPropertyValue('--jf-shine-y');
    resetLight(el);
    if(quiet.matches||opaque.matches||!el.animate||!CSS.registerProperty)return;
    // Hold the pointer reflection in place while the idle reflection returns.
    const fade=el.animate([0,1].map(value=>({
      '--jf-shine-x':x,'--jf-shine-y':y,'--jf-shine-return':String(value)
    })),{duration:215,easing:'ease-out'});
    lightFades.set(el,fade);
    fade.onfinish=fade.oncancel=()=>{if(lightFades.get(el)===fade)lightFades.delete(el);};
  }
  const rest=event=>fadeLight(event.currentTarget);
  // Recycled cards and timelines share their parent's listeners, never a
  // displacement map or an observer per media item.
  function listLight(event){
    const item=event.target.closest('.jfCoverTile,.pictureTile,.jfTimeline');
    if(!item)return;
    if(event.type==='pointerout'){
      if(!item.contains(event.relatedTarget))fadeLight(item);
    }else shine(event,item);
  }
  function setGlass(on){
    if(on)root.dataset.jfGlass='on';
    else delete root.dataset.jfGlass;
    toggle.setAttribute('aria-pressed',String(on));
    toggle.title=on?'关闭液态玻璃':'开启液态玻璃';
    const method=on?'addEventListener':'removeEventListener';
    if(!on)clearLight();
    for(const el of surfaces){
      if(el.classList.contains('studioTools')){
        el[method]('pointermove',glide);
        el[method]('click',glide); // A pressed button can become hoverable in place.
        if(!on){
          el.style.removeProperty('--jf-glide');
          el.classList.remove('jfGliding');
        }
      }
      el[method]('pointermove',shine);
      el[method]('pointerleave',rest);
    }
    for(const list of lists){
      list[method]('pointermove',listLight);
      list[method]('pointerout',listLight);
    }
    installRefraction();
  }
  function clearLight(){
    for(const el of lightFades.keys())cancelFade(el);
    for(const el of surfaces)resetLight(el);
    for(const list of lists)list.querySelectorAll('[style*="--jf-shine-x"]').forEach(resetLight);
  }
  function selectMaterial(glassOn,clayOn,persist=false){
    if(clay){
      if(clayOn)root.dataset.jfClay='on';
      else delete root.dataset.jfClay;
      clay.setAttribute('aria-pressed',String(clayOn));
      clay.title=clayOn?'关闭黏土立体':'开启黏土立体';
    }
    setGlass(glassOn);
    if(persist)try{
      localStorage.setItem(key,glassOn?'on':'off');
      if(clay)localStorage.setItem(clayKey,clayOn?'on':'off');
    }catch{}
  }
  let saved=false,savedClay=false;
  try{
    saved=localStorage.getItem(key)==='on';
    savedClay=!saved&&localStorage.getItem(clayKey)==='on';
  }catch{}
  if(saved||savedClay)selectMaterial(saved,savedClay);
  opaque.addEventListener?.('change',()=>{clearLight();installRefraction();});
  quiet.addEventListener?.('change',clearLight);
  toggle.addEventListener('click',()=>selectMaterial(!root.hasAttribute('data-jf-glass'),false,true));
  clay?.addEventListener('click',()=>selectMaterial(false,!root.hasAttribute('data-jf-clay'),true));
  // Borrow the sender's material for this handoff only. Leave the receiver's
  // own preference intact if no special material was requested.
  return point=>{
    if(point.glass)selectMaterial(true,false);
    else if(point.clay)selectMaterial(false,true);
  };
})();
