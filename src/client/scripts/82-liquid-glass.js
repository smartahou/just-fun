// The preference changes the chrome in place. Keep the library, player and
// reader mounted, including their current scroll and selection.
(()=>{
  const toggle=document.getElementById('jfGlassToggle');
  if(!toggle)return;
  const root=document.documentElement,key='jf-liquid-glass';
  const surfaces=[...document.querySelectorAll(
    '.studioSearchWrap,.studioTools,.studioSort,#jfGlassToggle,#studioRailToggle,#studioMediaRail'
  )];
  const svg=tag=>document.createElementNS('http://www.w3.org/2000/svg',tag);
  const quiet=matchMedia('(prefers-reduced-motion: reduce), (hover: none)');
  const opaque=matchMedia('(prefers-reduced-transparency: reduce), (forced-colors: active)');
  let filters,observer;

  // Displace the backdrop, never the icons. A flat central region preserves
  // detail. In the rounded rim the normal bends the sample inwards. One map
  // per visible pill, in CSS pixels, regenerated only if its dimensions change.
  function lensMap(width,height){
    const canvas=document.createElement('canvas');
    canvas.width=width;canvas.height=height;
    const ctx=canvas.getContext('2d');
    if(!ctx)return null;
    const image=ctx.createImageData(width,height),pixels=image.data;
    const r=Math.min(width,height)/2,bevel=Math.min(12,r*.55);
    for(let y=0,i=0;y<height;y++){
      const dy=y+.5-Math.max(r,Math.min(height-r,y+.5));
      for(let x=0;x<width;x++,i+=4){
        const dx=x+.5-Math.max(r,Math.min(width-r,x+.5));
        const length=Math.hypot(dx,dy),depth=Math.max(0,(r-length)/bevel);
        const bend=depth<1?123*(1-depth)**2/length:0;
        pixels[i]=128-dx*bend;
        pixels[i+1]=128-dy*bend;
        pixels[i+3]=255;
      }
    }
    ctx.putImageData(image,0,0);
    return canvas.toDataURL();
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
    observer=new ResizeObserver(entries=>{
      for(const {target} of entries){
        const width=target.offsetWidth,height=target.offsetHeight;
        if(!width||!height)continue;
        const previous=lenses.get(target);
        if(previous?.width===width&&previous.height===height)continue;
        let map;
        try{map=lensMap(width,height);}catch{continue;}
        if(!map)continue;
        const id='jfLens'+surfaces.indexOf(target);
        const filter=svg('filter'),image=svg('feImage'),displace=svg('feDisplacementMap');
        filter.id=id;
        filter.setAttribute('color-interpolation-filters','sRGB');
        for(const node of [filter,image]){
          node.setAttribute('x','0');node.setAttribute('y','0');
          node.setAttribute('width','100%');node.setAttribute('height','100%');
        }
        image.setAttribute('href',map);
        image.setAttribute('preserveAspectRatio','none');
        image.setAttribute('result','lens');
        displace.setAttribute('in','SourceGraphic');displace.setAttribute('in2','lens');
        displace.setAttribute('xChannelSelector','R');displace.setAttribute('yChannelSelector','G');
        displace.setAttribute('scale','32');
        filter.append(image,displace);
        previous?.filter.remove();
        defs.append(filter);
        lenses.set(target,{width,height,filter});
        target.style.setProperty('--jf-lens','url(#'+id+')');
      }
    });
    for(const el of surfaces)observer.observe(el);
  }

  function shine(event){
    if(quiet.matches||opaque.matches||event.pointerType==='touch')return;
    const el=event.currentTarget,box=el.getBoundingClientRect();
    const button=el.classList.contains('studioTools')&&event.target.closest('button');
    if(button)el.style.setProperty('--jf-glide',button.offsetLeft+'px');
    el.style.setProperty('--jf-shine-x',Math.round(event.clientX-box.left)+'px');
    el.style.setProperty('--jf-shine-y',Math.round(event.clientY-box.top)+'px');
  }
  function resetLight(el){
    el.style.removeProperty('--jf-shine-x');
    el.style.removeProperty('--jf-shine-y');
    el.style.removeProperty('--jf-glide');
  }
  const rest=event=>resetLight(event.currentTarget);
  function setGlass(on){
    if(on)root.dataset.jfGlass='on';
    else delete root.dataset.jfGlass;
    toggle.setAttribute('aria-pressed',String(on));
    toggle.title=on?'关闭液态玻璃':'开启液态玻璃';
    for(const el of surfaces){
      const method=on?'addEventListener':'removeEventListener';
      el[method]('pointermove',shine);
      el[method]('pointerleave',rest);
      if(!on)resetLight(el);
    }
    installRefraction();
  }
  let saved=false;
  try{saved=localStorage.getItem(key)==='on';}catch{}
  if(saved)setGlass(true);
  opaque.addEventListener?.('change',installRefraction);
  toggle.addEventListener('click',()=>{
    const on=!root.hasAttribute('data-jf-glass');
    setGlass(on);
    try{localStorage.setItem(key,on?'on':'off');}catch{}
  });
})();
