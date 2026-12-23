// Home stays a normal, immediate click. Only consume a completed hold or drag.
function jfInstallNightShortcut(logo,goHome){
  let timer,down,consumed=false;
  function cancel(){
    clearTimeout(timer);
    down=null;
    logo.classList.remove('jfNightHold');
  }
  logo.setAttribute('aria-keyshortcuts','Shift+Enter');
  logo.addEventListener('pointerdown',e=>{
    if(!e.isPrimary||e.button!==0)return;
    cancel();
    consumed=false;
    down=e;
    logo.classList.add('jfNightHold');
    timer=setTimeout(()=>{
      cancel();
      consumed=true;
      jfOpenStarryNight(logo);
    },1000);
  });
  logo.addEventListener('pointermove',e=>{
    if(down&&down.pointerId===e.pointerId&&Math.hypot(e.clientX-down.clientX,e.clientY-down.clientY)>12){
      consumed=true;
      cancel();
    }
  });
  for(const type of ['pointerup','pointerleave','pointercancel']){
    logo.addEventListener(type,e=>{
      if(down?.pointerId!==e.pointerId)return;
      if(type!=='pointerup')consumed=true;
      cancel();
    });
  }
  logo.addEventListener('contextmenu',e=>{
    if(e.pointerType==='touch'||down?.pointerType==='touch')e.preventDefault();
  });
  window.addEventListener('blur',cancel);
  logo.addEventListener('click',e=>{
    if(!consumed||e.detail===0)goHome();
    consumed=false;
  });
  logo.addEventListener('keydown',e=>{
    if(e.key!=='Enter'&&e.key!==' ')return;
    e.preventDefault();
    if(e.repeat)return;
    if(e.key==='Enter'&&e.shiftKey)jfOpenStarryNight(logo);
    else goHome();
  });
}

// Everything below, including the background bitmap, lives for one visit.
function jfOpenStarryNight(logo){
  if(document.querySelector('dialog[open]')||document.hidden)return;
  const dialog=document.createElement('dialog');
  dialog.id='jfStarryNight';
  dialog.setAttribute('aria-label','星海夜航');
  dialog.innerHTML='<canvas aria-label="点击夜空，连起星星"></canvas>'+
    '<button type="button" class="jfNightMoon" aria-label="轻触月亮" autofocus></button>'+
    '<button type="button" class="jfNightClose" aria-label="关闭"><svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="m4 4 12 12M16 4 4 16"/></svg></button>';
  const canvas=dialog.querySelector('canvas'),moon=dialog.querySelector('.jfNightMoon');
  const scenery=document.createElement('canvas');
  const pen=canvas.getContext('2d',{alpha:false}),bg=scenery.getContext('2d',{alpha:false});
  if(!pen||!bg)return;
  const motion=matchMedia('(prefers-reduced-motion: reduce)');
  const {sin,cos,PI}=Math;
  const points=[],stars=[],shimmer=[];
  let w,h,unit,mx,my,r,water,scale,seed;
  let frame=0,last=null,time=0,voyage=null;

  // Keep the same sky through a resize without storing a media or user identifier.
  const night=Math.floor((Date.now()-new Date().getTimezoneOffset()*60000)/86400000);
  function random(){
    seed=(Math.imul(seed,1664525)+1013904223)>>>0;
    return seed/4294967296;
  }
  function gradient(c,top,bottom,...colors){
    const g=c.createLinearGradient(0,top,0,bottom);
    colors.forEach((color,i)=>g.addColorStop(i/(colors.length-1),color));
    return g;
  }
  function disc(c,x,y,radius,color){
    c.fillStyle=color;c.beginPath();c.arc(x,y,radius,0,2*PI);c.fill();
  }
  function glow(c,x,y,radius,color){
    const g=c.createRadialGradient(x,y,0,x,y,radius);
    g.addColorStop(0,color);g.addColorStop(1,'transparent');
    c.fillStyle=g;c.fillRect(x-radius,y-radius,2*radius,2*radius);
  }
  function sparkle(c,x,y,size,color){
    glow(c,x,y,size*3,color+'48');
    c.fillStyle=color;
    c.beginPath();
    for(let i=0;i<8;i++){
      const len=i%2?size*.21:size;
      c.lineTo(x+len*cos(i*PI/4),y+len*1.25*sin(i*PI/4));
    }
    c.fill();
  }

  // A strip of stardust, distant spurs and their broken reflections are
  // painted only on entry and resize. Animate just the lights above this.
  function paintLandscape(){
    seed=night;
    stars.length=shimmer.length=0;
    bg.fillStyle=gradient(bg,0,water,'#03081e','#10204a','#16487a','#408cb1','#f6c298');
    bg.fillRect(0,0,w,h);
    bg.globalCompositeOperation='lighter';
    for(let i=0;i<340;i++){
      const x=random()*w;
      const y=h*(.58-x/w*.82+(random()+random()+random()-1.5)*.19);
      glow(bg,x,y,unit*(.02+.11*random()),random()<.6?'#6547be19':'#44becb16');
    }
    glow(bg,mx,my,r*6,'#ecc99238');
    for(let i=0;i<Math.min(5500,w*h/310+600);i++){
      const x=random()*w,y=random()*water;
      const size=(.25+random()**6)*Math.min(1.4,unit/580+.52);
      bg.globalAlpha=(random()*.85+.15)*(1-y/h);
      disc(bg,x,y,size,random()<.8?'#d8ebff':'#ffdec2');
      if(i<65&&y<h*.43&&Math.hypot(x-mx,y-my)>r*1.4)stars.push({x,y,size:1+random()*2.4});
    }
    for(let i=0;i<4200;i++){
      const x=random()*w,y=h*(.58-x/w*.82+(random()+random()+random()-1.5)*.17);
      bg.globalAlpha=random()*.58;
      bg.fillRect(x,y,random()*1.35,1);
    }
    bg.globalAlpha=1;
    glow(bg,mx,my,2.5*r,'#ffe6ae72');
    glow(bg,mx,my,1.38*r,'#ffecbd9e');
    bg.globalCompositeOperation='source-over';
    disc(bg,mx,my,r,gradient(bg,my-r,my+r,'#fffef2','#fff6d8','#ffd797'));
    bg.save();
    bg.clip();
    for(let i=0;i<80;i++){
      disc(bg,mx+(random()*2-1)*r,my+(random()*2-1)*r,r*random()*.22,'#efac620e');
    }
    bg.restore();

    // Fractal ridge silhouettes. A central valley leaves a clear path for moonlight.
    const ridges=['#646892','#444f78','#20395d','#0d2343','#08182f'];
    ridges.forEach((color,layer)=>{
      const heights=[.5+layer*.04,.65+layer*.012,.50+layer*.042];
      for(let step=.115;step>.001;step*=.58){
        for(let i=heights.length-1;i>0;i--)
          heights.splice(i,0,(heights[i-1]+heights[i])/2+step*(random()-.46));
      }
      bg.fillStyle=color;
      bg.beginPath();bg.moveTo(0,water);
      heights.forEach((v,i)=>{
        const x=i/(heights.length-1);
        const y=Math.min(.709,v+.078*Math.exp(-((x-.71)**2)/.025));
        heights[i]=h*y;
        bg.lineTo(x*w,heights[i]);
      });
      bg.lineTo(w,water);bg.closePath();bg.fill();
      if(layer>=3){
        for(let i=0;i<heights.length;i++){
          if(heights[i]<water-1)pine(i*w/(heights.length-1),heights[i]+2,(.004+random()**3*.026)*unit,color);
        }
      }
    });
    bg.fillStyle='#f6c58d55';bg.fillRect(0,water,w,1);
    for(let i=0;i<48;i++){
      const x=(.83+(random()+random()-1)*.16)*w,y=water-1-random()*unit*.009;
      glow(bg,x,y,5,'#ffaa4377');disc(bg,x,y,random()*1.1,'#ffdea1');
    }
    // Copy once, then mirror wide, staggered strips with bleed on both edges.
    pen.drawImage(scenery,0,0,w,h);
    for(let y=1;y<h-water;y++){
      const depth=y/(h-water),bleed=(.003+.055*depth)*w;
      bg.drawImage(canvas,0,(water-y*1.7-1)*scale,w*scale,scale,-random()*bleed,water+y,w+bleed,1.2);
    }
    bg.fillStyle=gradient(bg,water,h,'#08233c65','#06183780','#02091bed');
    bg.fillRect(0,water,w,h-water);
    for(let i=0;i<1800;i++){
      const y=random()*(h-water),depth=y/(h-water);
      bg.fillStyle=random()<.5?'#02092035':'#92c6e21c';
      bg.fillRect(random()*w,water+y,random()*(.01+.08*depth)*w,random()*1.4);
    }
    for(let i=0;i<235;i++){
      const depth=random()**1.35;
      const x=mx+(random()+random()-1)*r*(1.1+depth*2.5);
      shimmer.push({x,y:water+depth*(h-water),length:(.1+depth)*random()*r*.6,depth});
    }
    paintShore();
  }

  function pine(x,y,size,color){
    bg.fillStyle=color;
    bg.beginPath();bg.moveTo(x,y-size);
    for(const side of [-1,1]){
      for(let j=1;j<=7;j++){
        const half=size*j*(.016+random()*.014);
        bg.lineTo(x+side*half,y-size+j*size/7);
        bg.lineTo(x+side*half*.32,y-size+(j-.55)*size/7);
      }
      bg.lineTo(x,y);bg.closePath();bg.moveTo(x,y-size);
    }
    bg.fill();
  }
  function paintShore(){
    const ink='#03091a',x=.235*w,y=.842*h;
    bg.fillStyle=ink;
    bg.beginPath();bg.moveTo(0,.79*h);
    const edge=px=>y+Math.max(0,px-x*1.29)*.76*h/w;
    for(let px=0;px<x*2.25;px+=3){
      bg.lineTo(px,edge(px)+(random()-.5)*unit*(px>x*1.3 ? .018 : .004));
    }
    bg.lineTo(0,h);bg.fill();
    for(let i=0;i<44;i++){
      const f=random();
      pine(x*f*.74,y+3,(1-f)*(.05+random()**2*.18)*unit,ink);
    }
    for(let i=0;i<320;i++){
      const px=x*2.08*random(),py=edge(px);
      const blade=unit*random()**3*.026;
      bg.beginPath();bg.moveTo(px,py+6);bg.lineTo(px+blade*(random()-.5),py-blade);
      bg.lineTo(px+1.4,py+6);bg.fill();
    }
    // A little stargazer in a windblown saffron scarf.
    bg.save();bg.translate(x,y+2);bg.scale(unit/715,unit/715);
    bg.fillStyle=ink;
    bg.fill(new Path2D('M-21 4 Q-26 -7 -14 -26 L-11 -37 Q-22 -46 -15 -68 L-6 -59 Q1 -61 8 -58 L19 -65 L17 -51 Q25 -40 13 -36 Q11 -25 18 -10 L19 3Z'));
    bg.strokeStyle=ink;bg.lineWidth=7;bg.lineCap='round';
    bg.stroke(new Path2D('M-16 -3 Q-46 3 -47 -13 T-60 -20'));
    bg.fillStyle='#f3ac55';
    bg.fill(new Path2D('M-14 -39 Q0 -34 15 -39 L14 -34 Q0 -30 -9 -33 C-26 -25 -39 -42 -59 -29 C-39 -50 -27 -31 -14 -39'));
    bg.restore();
  }

  // The flukes, pectoral fin and spine move out of phase. The calf swims
  // a little faster and follows a separate arc through the same star field.
  function whale(x,y,length,beat,pitch){
    pen.save();pen.translate(x,y);pen.rotate(pitch);pen.scale(length/490,length/490);
    const tail=25*sin(beat),tip=37*sin(beat-.9),fin=18*sin(beat+.8);
    const skin=gradient(pen,-70,65,'#8deef9','#2d72ad','#15326d','#409dd3','#b1f4ff');
    pen.strokeStyle='#aff9ff';pen.lineWidth=1.6;pen.lineJoin='round';
    function shape(outline,fill){
      const path=new Path2D(outline);
      pen.fillStyle=fill;pen.fill(path);pen.stroke(path);
      return path;
    }
    shape('M-80 30 Q-35 105 52 78 Q-18 65 -4 32Z','#16417a');
    const body=shape('M-225 -22 C-205 -55 -100 -70 -32 -53 Q15 -44 48 -31 Q58 -29 72 -41 Q76 -38 72 -24 '+
      'C117 -5 159 '+(tail+2)+' 185 '+(tail-23)+
      ' Q178 '+(tip-70)+' 240 '+(tip-98)+' Q222 '+(tip-58)+' 211 '+(tail-23)+
      ' Q245 '+(tip-24)+' 264 '+(tip+14)+' Q214 '+(tail+9)+' 193 '+(tail-10)+
      ' C147 '+(tail+26)+' 87 28 19 50 C-58 76 -180 55 -221 -1 Q-231 -14 -225 -22Z',skin);
    pen.save();pen.clip(body);
    glow(pen,-90,-62,85,'#8bf6ffbb');
    pen.strokeStyle='#bdecffa8';pen.lineWidth=1;
    for(let i=0;i<9;i++){
      const d=i*4;
      pen.stroke(new Path2D('M-224 '+(-18+d*.25)+' Q-167 '+(-5+d*2.4)+' 10 '+(50+d*.6)));
    }
    seed=83;
    for(let i=0;i<330;i++){
      const sx=random()*460-218,sy=random()*93-60;
      if(i%28===0)sparkle(pen,sx,sy,4,'#fff6ce');
      else disc(pen,sx,sy,random()**3*1.65+.3,'#cefbffb0');
    }
    pen.restore();
    shape('M-58 15 Q-26 '+(84+fin)+' 98 '+(110+fin)+' C65 '+(83+fin)+' 39 27 -27 12',skin);
    disc(pen,-132,1,5,'#041635');disc(pen,-133,0,2.3,'#ffefb5');
    glow(pen,-132,0,14,'#ffdf8555');
    pen.restore();
  }

  function flight(){
    const t=motion.matches?6:time-voyage;
    if(t>=22){voyage=null;return;}
    const progress=t/22,appear=Math.min(1,t/2.6);
    const recede=Math.min(1,Math.max(0,(t-7)/10))**2;
    const length=Math.min(w*.51,h*.72)*(.28+.72*appear)*(1-.48*recede);
    const x=mx-progress*w*1.12;
    const y=my+h*(.023*sin(PI*t/4.8)*appear+.009*sin(1.2*t)-.14*recede);
    pen.save();
    seed=334;
    for(let i=0;i<225;i++){
      const u=(random()+t*.14)%1;
      const sx=x+length*(.1+u),sy=y+length*(.06*sin(u*6-t)+(random()-.5)*(.16+.33*u));
      pen.globalAlpha=Math.min(1,t)*(.92-u*.85);
      if(i%12===0)sparkle(pen,sx,sy,random()*3+1,'#fff5cf');
      else disc(pen,sx,sy,random()*1.5+.25,'#b5fdff');
    }
    pen.globalAlpha=Math.min(1,t*1.2);
    whale(x,y,length,1.6*t,.08+.11*cos(t*.7));
    whale(x+length*.34,y+length*(.31+.025*sin(t)),length*.41,2.3*t,-.03+.16*cos(t));
    pen.restore();
  }
  function renderSky(){
    pen.drawImage(scenery,0,0,w,h);
    for(const s of stars){
      pen.globalAlpha=.56+.4*sin(s.x+time*(.6+s.size*.32));
      sparkle(pen,s.x,s.y,s.size,'#eefaff');
    }
    for(const s of shimmer){
      pen.globalAlpha=(.45+.4*sin(s.x+time*2))*(1-s.depth*.87);
      pen.fillStyle='#ffedba';
      pen.fillRect(s.x+sin(s.y+time)*3,s.y,s.length,.8+s.depth*1.1);
    }
    pen.globalAlpha=1;
    if(!motion.matches){
      const t=(time+6)%8;
      if(t<1.35){
        const x=w*(.62+.22*sin(Math.floor((time+6)/8)*7))-t*unit*.31,y=unit*(.04+t*.19);
        const tail=pen.createLinearGradient(x,y,x+unit*.18,y-unit*.11);
        tail.addColorStop(0,'#fffad6');tail.addColorStop(1,'transparent');
        pen.globalAlpha=sin(PI*t/1.35);
        pen.strokeStyle=tail;pen.lineWidth=1.25;pen.beginPath();
        pen.moveTo(x,y);pen.lineTo(x+unit*.18,y-unit*.11);pen.stroke();
        sparkle(pen,x,y,3,'#ffffed');pen.globalAlpha=1;
      }
    }
    if(voyage!==null)flight();
    for(let i=0;i<19;i++){
      const x=w*(.18+.17*sin(i*52))+8*sin(i+time*.56),y=h*(.823+.075*cos(i*39))+6*cos(i+time*.76);
      pen.globalAlpha=.5+.48*sin(i*41+time*1.4);
      glow(pen,x,y,7,'#ffb74290');disc(pen,x,y,1.25,'#ffdf86');
    }
    pen.globalAlpha=1;
    pen.strokeStyle='#ffdc8f99';pen.lineWidth=1;pen.beginPath();
    for(const p of points)pen.lineTo(p.x*w,p.y*h);
    pen.stroke();
    for(const p of points){
      const pulse=motion.matches?0:Math.max(0,1-(time-p.at)*1.6);
      sparkle(pen,p.x*w,p.y*h,5+pulse*8,'#ffe19a');
    }
  }
  function tick(now){
    if(last===null||now-last>=1000/30-1){
      if(last!==null)time+=Math.min((now-last)/1000,.1);
      last=now;
      renderSky();
    }
    frame=requestAnimationFrame(tick);
  }
  function refresh(){
    cancelAnimationFrame(frame);
    last=null;
    if(document.hidden)return;
    renderSky();
    if(!motion.matches)frame=requestAnimationFrame(tick);
  }
  function resize(){
    w=canvas.clientWidth;h=canvas.clientHeight;
    if(!w||!h)return;
    unit=Math.min(w,h);
    scale=Math.min(devicePixelRatio,2,Math.sqrt(3200000/(w*h)));
    for(const c of [scenery,canvas]){
      c.width=Math.round(w*scale);
      c.height=Math.round(h*scale);
      c.getContext('2d').scale(scale,scale);
    }
    mx=.71*w;my=.245*h;r=Math.max(22,unit*.074);water=Math.round(.71*h);
    Object.assign(moon.style,{left:(mx-r)+'px',top:(my-r)+'px',width:2*r+'px',height:2*r+'px'});
    paintLandscape();
    refresh();
  }

  const events=new AbortController(),{signal}=events;
  function exit(){
    events.abort();
    cancelAnimationFrame(frame);
    dialog.close();
    dialog.remove();
    logo.focus({preventScroll:true});
  }
  canvas.addEventListener('click',e=>{
    const x=e.offsetX/w,y=e.offsetY/h;
    if(points.some(p=>Math.hypot((p.x-x)*w,(p.y-y)*h)<14))points.length=0;
    else{
      points.push({x,y,at:time});
      if(points.length>32)points.shift();
    }
    renderSky();
  });
  moon.addEventListener('click',()=>{
    voyage=motion.matches&&voyage!==null?null:time;
    renderSky();
  });
  dialog.querySelector('.jfNightClose').addEventListener('click',exit);
  dialog.addEventListener('cancel',e=>{e.preventDefault();exit();});
  dialog.addEventListener('close',exit,{signal});
  window.addEventListener('pagehide',exit,{signal});
  window.addEventListener('keydown',e=>{
    // Existing page shortcuts listen in the document capture phase.
    e.stopImmediatePropagation();
    if(['PageDown','PageUp','Home','End','ArrowUp','ArrowDown'].includes(e.key)||
       (e.repeat&&(e.key==='Enter'||e.key===' ')))e.preventDefault();
  },{capture:true,signal});
  dialog.addEventListener('wheel',e=>e.preventDefault(),{passive:false});
  window.addEventListener('resize',resize,{signal});
  document.addEventListener('visibilitychange',refresh,{signal});
  motion.addEventListener('change',refresh,{signal});
  document.body.append(dialog);
  dialog.showModal();
  resize();
}
