// The handset receives display values only. All playback, library writes and
// reader navigation remain on the desktop's existing surfaces.
const jfRemote=(()=>{
  const clamp=(n,min,max)=>Math.min(max,Math.max(min,n));
  const title=s=>String(s||'').split(/[\\/]/).pop().slice(0,200);
  let boost=null,dispose=null,paint=null,cancelInput=null;
  let lastKey=null,clip=0;
  function release(){
    if(!boost)return;
    const {video,rate,timer}=boost;
    boost=null;
    clearTimeout(timer);
    if(video.playbackRate===2)video.playbackRate=rate;
  }
  function hold(video){
    if(boost?.video!==video){
      release();
      boost={video,rate:video.playbackRate};
      video.playbackRate=2;
    }
    clearTimeout(boost.timer);
    // A lost pointer-up or a sleeping phone must never leave playback at 2x.
    boost.timer=setTimeout(release,1200);
  }
  function bookPosition(){
    if(jfReader.hidden||!jfDeskBook||!jfDeskOutline)return null;
    const label=title(jfDeskBook.title||jfDeskBook.name);
    if(jfDeskOutline.nativePdf){
      const pages=jfPdfJsState.doc?.numPages||0,page=jfDeskChapter+1;
      return {mode:'pdf',title:label,page,pages,progress:page/(pages||1)};
    }
    const pages=jfDeskOutline.chapters.length;
    const {chapter,ratio}=jfDeskCurrentPosition();
    return {mode:jfDeskPaged?'paged':'flow',title:label,page:chapter+1,pages,
      progress:clamp((chapter+ratio)/(pages||1),0,1)};
  }
  function snapshot(kind){
    if(kind==='book')return bookPosition();
    const item=getCurrentFeedItem(),v=feedAudibleVideo();
    if(!item||!document.getElementById('feedOverlay').classList.contains('open'))return null;
    // Native fullscreen can change source without changing element. Send
    // a sequence number to the phone, never a library identifier.
    if(lastKey!==item.key){lastKey=item.key;clip++;release();}
    if(boost&&boost.video!==v)release();
    const duration=Number.isFinite(v?.duration)?v.duration:0,time=v?.currentTime||0;
    return {mode:'video',clip,title:title(item.displayName||item.title||item.originalName),
      time,duration,progress:duration?time/duration:0,rate:v?.playbackRate||1,
      paused:v?.paused??true,volume:v?.volume??0,muted:!!v?.muted,favorite:!!item.favorite};
  }
  async function execute(kind,{action,value,clip:target}){
    const state=snapshot(kind);
    if(!state||target!==undefined&&target!==state.clip)return;
    if(action==='boost'&&value===false){release();return;}
    const step=action==='next'?1:action==='prev'?-1:0;
    if(kind==='book'){
      if(jfDeskRestoring)return;
      if(action==='scroll'){
        // Use the reader's own scroll path so page tracking, virtual windows
        // and zoomed horizontal position behave like local wheel scrolling.
        if(state.mode!=='paged'&&Number.isFinite(value)&&Math.abs(value)<=2){
          jfReadCenter.scrollBy({top:value*jfReadCenter.clientHeight,behavior:'instant'});
        }
      }else if(state.mode==='pdf'){
        if(step||action==='page'&&Number.isSafeInteger(value))
          await jfPdfJsPage(clamp(step?state.page+step:value,1,state.pages)-1,true);
      }else if(step){
        if(jfDeskPaged)return jfDeskPageTurn(step);
        // In continuous prose turn one viewport with a line of overlap,
        // advancing to another chapter only at the boundary.
        const max=jfReadCenter.scrollHeight-jfReadCenter.clientHeight;
        const top=jfReadCenter.scrollTop;
        if(step>0?top<max-1:top>1)
          jfReadCenter.scrollTop=top+step*Math.max(1,jfReadCenter.clientHeight-40);
        else if(step<0&&!jfDeskFlow.length&&jfDeskChapter>0)
          await jfDeskShowChapter(jfDeskChapter-1,1);
        else jfDeskStepChapter(step);
      }
      // A handset gesture scrolls the document, not the desktop toolbars.
      // Start the next local direction check at this new position.
      if(jfDeskImmersive)jfDeskImmersiveLast=jfReadCenter.scrollTop;
      return;
    }
    if(step){
      release();
      return fullscreenVideoElement()?stepNativeFullscreen(step):stepFeed(step);
    }
    const v=feedAudibleVideo();
    if(!v)return;
    switch(action){
      case 'boost':if(value===true)hold(v);break;
      case 'toggle':if(v.paused)await v.play();else v.pause();break;
      case 'seek':if(state.duration&&Number.isFinite(value))v.currentTime=clamp(value,0,state.duration);break;
      case 'volume':
        if(Number.isFinite(value)){v.volume=clamp(value,0,1);v.muted=false;}
        break;
      case 'mute':v.muted=!v.muted;break;
      case 'favorite':await updateUnifiedFavorite([currentFeedKey],!state.favorite);break;
    }
  }

  const paths={
    screen:'<rect x="2" y="4" width="20" height="14" rx="3"/><path d="M8 21h8m-4-3v3"/>',
    power:'<path d="M12 2v9M6.5 5.5a9 9 0 1 0 11 0"/>',
    prev:'<path d="M6 5v14M18 5.8 9.5 12l8.5 6.2z" fill="currentColor"/>',
    next:'<path d="M18 5v14M6 5.8l8.5 6.2L6 18.2z" fill="currentColor"/>',
    left:'<path d="m15 5-7 7 7 7"/>',right:'<path d="m9 5 7 7-7 7"/>',
    plus:'<path d="M5 12h14M12 5v14"/>',minus:'<path d="M5 12h14"/>',
    play:'<path d="M7 5.4q0-2 1.8-.95l11 6.5q1.75 1.05 0 2.1l-11 6.5Q7 20.6 7 18.6Z" fill="currentColor"/>',
    pause:'<g fill="currentColor"><rect x="5.5" y="4" width="4" height="16" rx="1.4"/><rect x="14.5" y="4" width="4" height="16" rx="1.4"/></g>',
    book:'<path d="M12 6Q8 2.5 2 5v14q6-2.5 10 1 4-3.5 10-1V5q-6-2.5-10 1v14"/>',
    heart:'<path d="M12 20.5C9 18 2 14 2 8.7a5.6 5.6 0 0 1 10-3.4 5.6 5.6 0 0 1 10 3.4C22 14 15 18 12 20.5Z"/>',
    sound:'<path d="M3 9h4l5-4v14l-5-4H3zM16 8q3 4 0 8m3-11q5 7 0 14"/>',
    muted:'<path d="M3 9h4l5-4v14l-5-4H3zM16 10l5 5m0-5-5 5"/>'
  };
  const icon=name=>'<svg viewBox="0 0 24 24" aria-hidden="true">'+paths[name]+'</svg>';
  const button=(id,name,label)=>'<button type="button" id="jfRemote'+id+'" aria-label="'+label+'" title="'+label+'">'+icon(name)+'</button>';
  const range=(id,label)=>'<input id="jfRemote'+id+'" type="range" min="0" max="1" step="0.001" title="'+label+'" aria-label="'+label+'">';
  function clock(n){
    const s=Math.floor(n||0);
    const two=n=>String(n).padStart(2,'0');
    return (s>=3600?Math.floor(s/3600)+':'+two(Math.floor(s/60)%60):Math.floor(s/60))+':'+two(s%60);
  }
  function mount(kind,initial,send,stop){
    unmount();
    const video=kind==='video',pdf=initial.mode==='pdf';
    const pad=document.createElement('div');
    pad.id='jfRemotePad';
    pad.tabIndex=-1;
    pad.setAttribute('role','main');
    pad.setAttribute('aria-label',video?'视频遥控':'阅读遥控');
    pad.dataset.kind=kind;
    pad.innerHTML='<div class="jfRemoteBody">'+
      '<div class="jfRemoteHead"><span>'+icon('screen')+'</span><strong id="jfRemoteTitle" aria-live="polite"></strong>'+
      button('Stop','power','断开遥控')+'</div>'+
      '<div class="jfRemoteSurface">'+
        '<button id="jfRemoteTouch" type="button"><span class="jfRemoteOrb"></span><span id="jfRemoteValue"></span></button>'+
        button('Prev',video?'prev':'left',video?'上一条':'上一页')+
        button('Next',video?'next':'right',video?'下一条':'下一页')+
        (video?button('Louder','plus','增大音量')+button('Quieter','minus','减小音量'):'')+
        '<div id="jfRemoteFeedback" hidden></div></div>'+
      '<div class="jfRemoteControls"><div class="jfRemoteInfo">'+
      (pdf?'<input id="jfRemotePage" type="number" inputmode="numeric" min="1" enterkeyhint="go" aria-label="跳至页码" title="跳至页码">':'<span id="jfRemoteCurrent"></span>')+
      '<span id="jfRemoteRate"></span><span id="jfRemoteTotal"></span></div>'+
      (video||pdf?range('Seek',pdf?'跳转书页':'播放进度'):'<progress max="1" aria-label="阅读进度"></progress>')+
      (video?'<div class="jfRemoteAudio">'+button('Mute','sound','静音')+range('Volume','音量')+button('Favorite','heart','收藏')+'</div>':'')+
      '</div></div>';
    document.body.append(pad);
    // Show retry in the connection indicator's own slot, not over the title.
    const sync=document.getElementById('jfRelaySync');
    const slot=document.createComment('relay sync');
    if(sync){
      sync.replaceWith(slot);
      pad.querySelector('.jfRemoteHead span').append(sync);
    }
    const get=id=>pad.querySelector('#jfRemote'+id);
    const touch=get('Touch'),orb=touch.firstElementChild,feedback=get('Feedback');
    const seek=get('Seek'),volume=get('Volume'),page=get('Page');
    const surface=pad.querySelector('.jfRemoteSurface'),controls=pad.querySelector('.jfRemoteControls');
    const events=new AbortController();
    const listen=(el,type,fn)=>el.addEventListener(type,fn,{signal:events.signal});
    let state=initial,gesture,tap,holdTimer,pulse,fade,drag=null;
    const invalid=new Set();
    const emit=(name,value)=>{
      const target=video&&['seek','favorite','toggle','boost'].includes(name)?state.clip:undefined;
      return Promise.resolve(send(name,value,target)).catch(()=>flash('…'));
    };
    // Send signed fractions of a desktop viewport. Keep a single request in
    // flight and combine moves, including the final short move on release.
    let pendingScroll=0,scrollTimer=0,scrollBusy=false,lastScroll=-Infinity;
    function flushScroll(){
      if(!pendingScroll||scrollTimer||scrollBusy)return;
      const wait=50-(performance.now()-lastScroll);
      if(wait>0){
        scrollTimer=setTimeout(()=>{scrollTimer=0;flushScroll();},wait);
        return;
      }
      const amount=pendingScroll;
      pendingScroll=0;
      scrollBusy=true;
      lastScroll=performance.now();
      emit('scroll',amount).finally(()=>{scrollBusy=false;flushScroll();});
    }
    function scrollToFinger(g,y){
      pendingScroll=clamp(pendingScroll+(g.lastY-y)/g.travel,-2,2);
      g.lastY=y;
      flushScroll();
    }
    function stopScroll(){
      clearTimeout(scrollTimer);
      scrollTimer=pendingScroll=0;
    }
    function flash(text){
      clearTimeout(fade);
      feedback.textContent=text;feedback.hidden=false;
      fade=setTimeout(()=>feedback.hidden=true,750);
    }
    function setIcon(el,name,label){
      if(el.title===label)return;
      el.innerHTML=icon(name);
      el.title=label;el.setAttribute('aria-label',label);
    }
    function bar(el,value){
      el.value=String(value);
      const text=el===volume?Math.round(value*100)+'%':pdf?'第 '+value+' 页，共 '+state.pages+' 页':
        clock(value*state.duration)+'，共 '+clock(state.duration);
      if(el.getAttribute('aria-valuetext')!==text)el.setAttribute('aria-valuetext',text);
      const ratio=pdf?(value-1)/Math.max(1,state.pages-1):value;
      el.style.setProperty('--fill',100*ratio+'%');
    }
    paint=position=>{
      if(surface.inert)surface.inert=controls.inert=false;
      if(position.mode!==state.mode||video&&(position.clip!==state.clip||position.title!==state.title))cancel();
      state=position;
      render();
    };
    function render(){
      const title=get('Title');
      if(title.textContent!==state.title)title.textContent=state.title;
      const progress=clamp(state.progress||0,0,1);
      if(video){
        const label=state.paused?'播放':'暂停';
        if(touch.title!==label){
          touch.title=label;touch.setAttribute('aria-label',label);
          orb.innerHTML=icon(state.paused?'play':'pause');
        }
        get('Rate').textContent=Number(state.rate.toFixed(2))+'×';
        get('Total').textContent=clock(state.duration);
        if(drag!==seek){bar(seek,progress);get('Current').textContent=clock(state.time);}
        seek.disabled=!state.duration;
        if(drag!==volume&&gesture?.axis!=='y')bar(volume,state.muted?0:state.volume);
        setIcon(get('Mute'),state.muted?'muted':'sound',state.muted?'取消静音':'静音');
        get('Mute').setAttribute('aria-pressed',String(state.muted));
        get('Favorite').setAttribute('aria-pressed',String(state.favorite));
        setIcon(get('Favorite'),'heart',state.favorite?'取消收藏':'收藏');
      }else{
        touch.title='下一页';touch.setAttribute('aria-label',touch.title);
        if(!orb.firstChild)orb.innerHTML=icon('book');
        get('Value').textContent=Math.round(progress*100)+'%';
        if(pdf){
          get('Prev').disabled=state.page<=1;get('Next').disabled=state.page>=state.pages;
          page.max=seek.max=String(state.pages);
          seek.min='1';seek.step='1';seek.disabled=state.pages<=1;
          if(drag!==seek){
            if(document.activeElement!==page)page.value=String(state.page);
            bar(seek,state.page);
          }
          get('Total').textContent=state.pages;
        }else{
          get('Current').textContent='第 '+state.page+' 章';
          get('Total').textContent=state.pages+' 章';
          pad.querySelector('progress').value=progress;
        }
      }
    }
    listen(get('Stop'),'click',()=>{cancel();stop();});
    for(const name of ['Next','Prev']){
      // Cancel the pending single tap and end a second finger's speed hold
      // before navigation. A keyboard click has no pointerdown.
      if(video)listen(get(name),'pointerdown',cancel);
      listen(get(name),'click',e=>{
        if(video||!e.detail){cancel();emit(name.toLowerCase());}
      });
    }
    if(video)for(const id of ['Mute','Favorite'])listen(get(id),'click',()=>emit(id.toLowerCase()));
    if(video)for(const [id,delta] of [['Louder',.1],['Quieter',-.1]]){
      listen(get(id),'click',()=>{
        const level=clamp(volume.valueAsNumber+delta,0,1);
        bar(volume,level);flash(Math.round(level*100)+'%');
        emit('volume',level);
      });
    }
    if(page){
      listen(page,'focus',()=>{stopScroll();page.select();});
      listen(page,'keydown',e=>{if(e.key==='Enter')page.blur();});
      listen(page,'change',()=>{
        const n=page.valueAsNumber;
        if(Number.isSafeInteger(n)&&n>=1&&n<=state.pages)emit('page',n);
        else page.value=String(state.page);
      });
    }
    for(const slider of [seek,volume].filter(Boolean)){
      listen(slider,'pointerdown',()=>{stopScroll();invalid.delete(slider);drag=slider;});
      listen(slider,'keydown',()=>{stopScroll();invalid.delete(slider);});
      listen(slider,'pointercancel',()=>{invalid.add(slider);drag=null;render();});
      listen(slider,'pointerup',()=>{if(drag===slider)drag=null;});
      listen(slider,'input',()=>{
        if(invalid.has(slider)){render();return;}
        const x=slider.valueAsNumber;
        bar(slider,x);
        if(slider===volume)flash(Math.round(x*100)+'%');
        else if(pdf)page.value=String(x);
        else get('Current').textContent=clock(x*state.duration);
      });
      listen(slider,'change',()=>{
        if(invalid.has(slider)){render();return;}
        const x=slider.valueAsNumber;
        if(slider===volume)emit('volume',x);
        else if(pdf)emit('page',x);
        else emit('seek',x*state.duration);
      });
    }
    function cancel(){
      stopScroll();
      clearTimeout(holdTimer);clearTimeout(tap);tap=null;
      if(drag){invalid.add(drag);drag=null;}
      if(pulse){clearInterval(pulse);pulse=null;emit('boost',false);}
      gesture=null;
      pad.removeAttribute('data-gesture');
    }
    const input=video?touch:surface;
    listen(input,'contextmenu',e=>e.preventDefault());
    listen(input,'pointerdown',e=>{
      if(!e.isPrimary||e.button!==0)return;
      const button=e.target.closest('button');
      if(!button)return;
      if(!video){
        // A drag is not a focus or text selection request. Leave keyboard
        // focus rings intact and only dismiss an open page-number keyboard.
        e.preventDefault();
        if(page&&document.activeElement===page)page.blur();
      }
      // Capture on the pad so a page change disabling an arrow mid-drag
      // cannot interrupt a swipe. Only the tap depends on that arrow.
      input.setPointerCapture(e.pointerId);
      // The second press must stop the timer even if released much later.
      gesture={id:e.pointerId,x:e.clientX,y:e.clientY,level:state.muted?0:state.volume,last:0,double:!!tap,
        lastY:e.clientY,travel:Math.max(140,touch.clientHeight*.75),button};
      clearTimeout(tap);tap=null;
      if(video)holdTimer=setTimeout(()=>{
        pad.dataset.gesture='boost';
        emit('boost',true);
        pulse=setInterval(()=>emit('boost',true),350);
      },380);
    });
    function move(e){
      const g=gesture;
      if(!g||e.pointerId!==g.id||pulse)return;
      const dx=e.clientX-g.x,dy=e.clientY-g.y;
      if(!g.axis&&Math.hypot(dx,dy)>10){
        clearTimeout(holdTimer);
        g.axis=Math.abs(dx)>Math.abs(dy)?'x':'y';
      }
      if(g.axis==='x')pad.dataset.gesture=dx<0?'next':'prev';
      if(g.axis==='y'&&!video){
        if(state.mode!=='paged')scrollToFinger(g,e.clientY);
      }else if(g.axis==='y'){
        const level=clamp(g.level-dy/Math.max(140,touch.clientHeight*.65),0,1);
        bar(volume,level);flash(Math.round(level*100)+'%');
        if(e.timeStamp-g.last>=85){g.last=e.timeStamp;emit('volume',level);}
      }
    }
    listen(input,'pointermove',move);
    listen(input,'pointerup',e=>{
      const g=gesture;
      if(!g||g.id!==e.pointerId)return;
      if(!video){
        // A fast flick may arrive with no intermediate pointermove.
        move(e);
        gesture=null;
        pad.removeAttribute('data-gesture');
        if(g.axis==='y'&&state.mode!=='paged')return;
        stopScroll();
        const distance=g.axis==='x'?e.clientX-g.x:e.clientY-g.y;
        if(!g.axis){
          if(!g.button.disabled)emit(g.button===get('Prev')?'prev':'next');
        }else if(Math.abs(distance)>30)emit(distance<0?'next':'prev');
        return;
      }
      const held=!!pulse;
      cancel();
      if(held)return;
      if(g.axis==='x'){
        if(Math.abs(e.clientX-g.x)>30)emit(e.clientX<g.x?'next':'prev');
      }else if(g.axis==='y'){
        emit('volume',volume.valueAsNumber);
      }else if(g.double){emit('favorite');flash(state.favorite?'♡':'♥');}
      else tap=setTimeout(()=>{tap=null;emit('toggle');},260);
    });
    listen(touch,'click',e=>{if(!e.detail){stopScroll();emit(video?'toggle':'next');}});
    listen(input,'lostpointercapture',e=>{if(gesture?.id===e.pointerId)cancel();});
    listen(input,'pointercancel',cancel);
    listen(window,'blur',cancel);
    listen(window,'pagehide',cancel);
    listen(document,'visibilitychange',()=>{if(document.hidden)cancel();});
    cancelInput=()=>{
      cancel();
      // An offline press must not start repeating once the link comes back.
      // Leave disconnect and the retry control operable.
      surface.inert=controls.inert=true;
      feedback.hidden=true;
    };
    dispose=()=>{
      events.abort();cancel();clearTimeout(fade);
      if(sync)slot.replaceWith(sync);
      pad.remove();
    };
    paint(initial);
  }
  function unmount(){dispose?.();dispose=paint=cancelInput=null;}
  return {snapshot,execute,release,mount,update:p=>paint?.(p),cancel:()=>cancelInput?.(),unmount};
})();
