/*! qrcode-generator 2.0.4
 * MIT License
 *
 * Copyright (c) 2009 Kazuhiko Arase
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 */
// Same reader and feed on both screens. The receiving origin only serves
// the selected item. A one-use ticket travels in the fragment, never the URL
// sent to the server, a renderer log or an external QR service.
(()=>{
  const el=id=>document.getElementById(id);
  const dialog=el('jfRelayDialog'),pair=el('jfRelayPair'),join=el('jfRelayJoin');
  const action=el('jfRelayAction'),cancel=el('jfRelayCancel'),hint=el('jfRelayHint');
  const link=el('jfRelayLink'),network=el('jfRelayNetwork');
  const icon='<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M9 16H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11a2 2 0 0 1 2 2v1M6 20h3M8 16v4"/><rect x="12" y="9" width="10" height="12" rx="2.1"/><path d="M16 18.4h2M5 9h4m-2-2 2 2-2 2"/></svg>';
  el('jfBookRelay').innerHTML=icon;
  el('jfVideoRelay').querySelector('span').innerHTML=icon;
  el('jfRelaySymbol').innerHTML=icon;

  async function request(name,data,keepalive=false){
    const options={cache:'no-store',keepalive};
    if(data!==undefined)Object.assign(options,{method:'POST',body:JSON.stringify(data),
      headers:{'Content-Type':'application/json','X-JF-Relay':'1'}});
    let response;
    try{response=await fetch('/api/relay/'+name,options);}
    catch{throw Error('无法连接电脑，请检查 Wi-Fi 和电脑上的接力窗口');}
    const result=await response.json();
    if(!response.ok||!result.ok)throw Object.assign(Error(result.error||'接力未完成'),{status:response.status});
    return result;
  }
  function present(title,detail,mode='busy',label='',fn=null){
    el('jfRelayTitle').textContent=title;
    hint.textContent=detail;
    dialog.dataset.step=mode;
    cancel.hidden=!!window.jfRelayClient||mode==='active';
    pair.hidden=mode!=='pair';
    join.hidden=mode!=='join';
    action.hidden=!label;
    action.textContent=label;
    action.onclick=fn;
    if(!dialog.open)dialog.showModal();
  }
  function videoPosition(video){
    const ab=getFeedABState(video.dataset.itemKey);
    return {time:video.currentTime,rate:video.playbackRate,paused:video.paused,muted:video.muted,
      a:ab.a,b:ab.b,enabled:ab.enabled};
  }
  function applyVideo(video,p){
    if(!video||!p||!Number.isFinite(p.time))return;
    const limit=Number.isFinite(video.duration)?video.duration:Infinity;
    const ab=getFeedABState(video.dataset.itemKey);
    ab.a=Number.isFinite(p.a)&&p.a>=0&&p.a<limit?p.a:NaN;
    ab.b=Number.isFinite(p.b)&&p.b>=0&&p.b<=limit?p.b:NaN;
    ab.enabled=p.enabled===true&&ab.a<ab.b;
    updateFeedABUi();
    video.currentTime=Math.max(0,Math.min(limit,p.time));
    if(Number.isFinite(p.rate))video.playbackRate=Math.max(JF_VIDEO_RATE_MIN,Math.min(2,p.rate));
    video.muted=!!p.muted;
    if(p.paused===false)video.play().catch(()=>{});else video.pause();
    jfTimelineUpdate(video);
  }
  function draw(address){
    const qr=window.JF.qrcode(0,'M');
    qr.addData(address);qr.make();
    // Whole modules and a full four-module white quiet zone on each side.
    const modules=qr.getModuleCount(),canvas=el('jfRelayQR'),unit=12;
    canvas.width=canvas.height=(modules+8)*unit;
    const ctx=canvas.getContext('2d');
    ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);
    ctx.fillStyle='#071427';
    for(let y=0;y<modules;y++)for(let x=0;x<modules;x++)
      if(qr.isDark(y,x))ctx.fillRect((x+4)*unit,(y+4)*unit,unit,unit);
    link.href=address;
    el('jfRelayAddress').textContent=new URL(address).host;
  }
  let host=null;
  const sameBook=s=>!jfReader.hidden&&jfDeskBook?.id===s.id;
  async function finish(s,result){
    if(host!==s)return;
    host=null;
    clearTimeout(s.timer);
    network.onchange=null;
    link.removeAttribute('href');
    dialog.close();
    if(s.kind==='book'){
      jfRelayHoldBook(false,!result);
      if(result&&sameBook(s)){
        try{await jfRelayApplyBookPosition(result.position);}
        catch{jfDeskMessage('接力位置恢复失败，请重新打开书籍',true);}
      }
    }else{
      s.video.removeEventListener('play',s.hold);
      if(s.video===getCurrentFeedVideo()){
        if(result)applyVideo(s.video,result.position);
        else if(!s.position.paused)s.video.play().catch(()=>{});
      }
    }
  }
  async function takeBack(){
    const s=host;
    if(!s||s.stopping)return;
    s.stopping=true;
    clearTimeout(s.timer);
    if(!s.session)return finish(s);
    try{
      const result=await request('stop',{session:s.session});
      await finish(s,result.claimed?result:null);
    }catch(error){
      if(error.status===410)return finish(s);
      s.stopping=false;
      present('暂时无法收回',error.message,'error','重试',takeBack);
    }
  }
  async function watch(s){
    if(host!==s||s.stopping)return;
    try{
      const result=await request('status',{session:s.session});
      if(host!==s||s.stopping)return;
      if(result.state==='ended')return finish(s,result.claimed?result:null);
      if(result.state==='active'){
        s.active=true;
        const pos=result.position;
        const where=s.kind==='book'?'第 '+(Number(pos.chapter||0)+1)+(jfDeskOutline?.nativePdf?' 页':' 章'):
          clipTime(pos.time).split('.')[0];
        present(s.kind==='book'?'平板正在阅读':'已接力到平板',where,'active','在电脑上继续',takeBack);
        link.removeAttribute('href');
      }else{
        const remaining=Math.max(0,Math.ceil((result.expiresAt-Date.now())/1000));
        el('jfRelayTime').textContent=Math.floor(remaining/60)+':'+String(remaining%60).padStart(2,'0');
      }
    }catch(error){
      if(error.status===410)return finish(s);
      hint.textContent=error.message;
    }
    if(host===s&&!s.stopping)s.timer=setTimeout(()=>watch(s),s.active?1500:850);
  }
  async function start(kind){
    if(host)return;
    const isBook=kind==='book',video=isBook?null:getCurrentFeedVideo();
    if(!isBook&&(!video||video.readyState<1||video.dataset.ghostMode==='1')){
      unifiedToast('请在原视频加载后接力');return;
    }
    const id=isBook?jfDeskBook?.id:video.dataset.itemKey;
    const position=isBook?jfRelayBookPosition():videoPosition(video);
    if(!id||!position){jfDeskMessage('正在读取，请稍后再试');return;}
    position.glass=document.documentElement.hasAttribute('data-jf-glass');
    const s=host={kind,id,video,position};
    if(video){
      setStudioFeedPanel('tools',false);
      s.hold=()=>video.pause();
      video.addEventListener('play',s.hold);
      video.pause();
    }else jfRelayHoldBook(true);
    present('接力到平板','正在连接局域网…');
    try{
      const result=await request('start',{kind,id,position});
      s.session=result.session;
      if(host!==s){await request('stop',{session:s.session});return;}
      const links=result.links;
      network.replaceChildren(...links.map((item,i)=>new Option(item.name+' · '+new URL(item.url).host,String(i))));
      network.hidden=links.length<2;
      el('jfRelayAddress').hidden=!network.hidden;
      network.onchange=()=>draw(links[Number(network.value)].url);
      network.onchange();
      el('jfRelayTime').textContent='3:00';
      el('jfRelayCode').textContent=result.code.slice(0,4)+' '+result.code.slice(4);
      present('接力到平板','同一 Wi-Fi 下扫码，或在接力页输入配对码','pair');
      watch(s);
    }catch(error){
      if(host===s)present('无法开始接力',error.message,'error','返回',takeBack);
    }
  }
  function desktop(){
    if(!['127.0.0.1','localhost'].includes(location.hostname)){
      document.querySelectorAll('.jfRelayTrigger').forEach(b=>b.hidden=true);return;
    }
    el('jfBookRelay').addEventListener('click',()=>start('book'));
    el('jfVideoRelay').addEventListener('click',()=>start('video'));
    cancel.onclick=takeBack;
    dialog.addEventListener('cancel',event=>{event.preventDefault();if(!host?.active)takeBack();});
    link.onclick=async event=>{
      event.preventDefault();
      try{await navigator.clipboard.writeText(link.href);hint.textContent='接力链接已复制，领取后失效';}
      catch{hint.textContent='请使用平板相机扫描二维码';}
    };
    window.addEventListener('pagehide',()=>{
      if(host?.session&&!host.active)request('stop',{session:host.session},true).catch(()=>{});
    });
  }

  async function receiveVideo(item,position){
    allItems=currentRenderedItems=[item];
    openFeed(item.key);
    const video=getCurrentFeedVideo();
    if(!video)throw Error('当前视频无法打开');
    // The normal feed autoplays when a section intersects. Establish the
    // incoming seek and play state before letting that section play.
    const hold=()=>video.pause();
    video.addEventListener('play',hold);
    try{
      if(!video.readyState)await new Promise((resolve,reject)=>{
        const timer=setTimeout(fail,25000);
        function done(){clearTimeout(timer);video.removeEventListener('error',fail);video.removeEventListener('loadedmetadata',ok);}
        function ok(){done();resolve();}
        function fail(){done();reject(Error('无法读取视频，请检查网络与设备的格式支持'));}
        video.addEventListener('loadedmetadata',ok);
        video.addEventListener('error',fail);
      });
      await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
    }finally{video.removeEventListener('play',hold);}
    applyVideo(video,position);
    return video;
  }
  function syncFullscreen(){
    const root=document.documentElement;
    if(jfDeskImmersive&&(document.fullscreenElement||document.webkitFullscreenElement)){
      (document.exitFullscreen||document.webkitExitFullscreen)?.call(document)?.catch(()=>{});
    }else if(!jfDeskImmersive){
      (root.requestFullscreen||root.webkitRequestFullscreen)?.call(root)?.catch(()=>{});
    }
  }
  async function tablet(){
    document.documentElement.classList.add('jfRelayReceiver');
    const ticket=new URLSearchParams(location.hash.slice(1)).get('relay');
    if(location.hash)history.replaceState(null,'',location.pathname);
    document.title='Just Fun · 接力';
    const pin=el('jfRelayPin');
    let video,active=false,ending=false,timer,latest,lastSent='',writing,kind,grant,events;
    const back=document.createElement('button');
    back.id='jfRelayReturn';back.type='button';
    back.title='交回电脑';back.setAttribute('aria-label',back.title);
    back.innerHTML='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2.5" y="3.5" width="19" height="13.5" rx="2.5"/><path d="M8 20.5h8M12 17v3.5M15.5 10h-7m3-3-3 3 3 3"/></svg>';
    function position(){
      if(!active)return latest;
      const point=video?videoPosition(video):jfRelayBookPosition();
      if(point)latest={...point,glass:latest.glass};
      return latest;
    }
    function closed(){
      if(!active)return;
      events?.close();
      active=false;clearInterval(timer);
      if(kind==='book'){
        jfRelayHoldBook(true);
        jfReader.hidden=true;
        jfPdfJsDispose();
      }else{
        video?.pause();
        if(video)jfDisposeVideoSource(video);
        el('feedOverlay').classList.remove('open');
      }
      present('接力已结束','请在电脑上继续，或重新发起接力','done','输入新配对码',()=>promptCode());
    }
    function save(force=false){
      if(!active||ending||writing&&!force)return;
      const point=position(),serialized=JSON.stringify(point);
      if(serialized===lastSent&&!force)return;
      writing=request('progress',{position:point,grant},force).then(()=>{
        lastSent=serialized;
        back.classList.remove('jfRelayOffline');
        back.title='交回电脑';
      }).catch(error=>{
        if(error.status===403||error.status===410){closed();return;}
        back.classList.add('jfRelayOffline');
        back.title='连接中断，正在重试';
      }).finally(()=>{writing=null;});
    }
    async function giveBack(){
      if(ending||!active)return;
      ending=true;
      const point=position();
      video?.pause();
      try{
        await writing;
        await request('end',{position:point,grant});
        closed();
      }catch(error){
        if(active)present('未能交回电脑',error.message,'error','再试一次',()=>{dialog.close();giveBack();});
      }finally{ending=false;}
    }
    back.onclick=giveBack;
    function promptCode(message='在电脑上发起接力，输入二维码下方的数字'){
      present('连接电脑',message,'join');
      pin.value='';
    }
    async function connect(data){
      present('正在接力','正在连接电脑…');
      let result;
      try{
        result=data?await request('claim',data):await request('current');
      }catch(error){
        promptCode(data?error.message:undefined);return;
      }
      if(grant){location.reload();return;}
      kind=result.kind;
      grant=window.jfRelayGrant=result.grant;
      latest=result.position;
      if(latest.glass)document.documentElement.dataset.jfGlass='on';
      try{
        if(kind==='book'){
          document.querySelector('.jfReaderBook').prepend(back);
          back.className='jfReadIcon';
          await jfRelayOpenBook(result.book,latest);
        }else{
          document.querySelector('.feedHeader').prepend(back);
          back.className='feedClose';
          video=await receiveVideo(result.video,latest);
        }
        active=true;
        events=new EventSource('/api/relay/events');
        events.onmessage=event=>{
          if(event.data==='return')giveBack();
          if(event.data==='ended'&&active)closed();
        };
        dialog.close();
        timer=setInterval(()=>save(),1250);
      }catch(error){
        present('无法打开',error.message,'error','重试',()=>location.reload());
      }
    }
    join.onsubmit=event=>{
      event.preventDefault();
      if(/^\d{8}$/.test(pin.value))connect({code:pin.value});
    };
    el('jfReadImmersive').addEventListener('click',syncFullscreen,true);
    const exited=()=>{
      if(kind==='book'&&jfDeskImmersive&&!document.fullscreenElement&&!document.webkitFullscreenElement)
        jfDeskSyncImmersive(false);
    };
    document.addEventListener('fullscreenchange',exited);
    document.addEventListener('webkitfullscreenchange',exited);
    // A paged book may not scroll at all. Reserve its centre for chrome
    // while immersive, leaving the outer thirds available for page turns.
    jfReadCenter.addEventListener('click',event=>{
      if(!jfDeskImmersive||event.target.closest('a,button,input,select,textarea')||window.getSelection()?.toString())return;
      const rect=jfReadCenter.getBoundingClientRect();
      if(Math.abs(event.clientX-rect.left-rect.width/2)>rect.width/6)return;
      event.stopImmediatePropagation();
      jfReader.classList.toggle('immersive-hidden');
    },true);
    document.addEventListener('visibilitychange',()=>{if(document.hidden)save(true);});
    window.addEventListener('pagehide',()=>save(true));
    jfReleaseBootSplash();
    await connect(ticket?{ticket}:null);
  }

  // Keep player and reader shortcuts from handling input in the pairing dialog.
  window.addEventListener('keydown',event=>{
    if(dialog.open){
      event.stopImmediatePropagation();
      if(event.key==='Escape'){
        event.preventDefault();
        if(host&&!host.active)takeBack();
      }
    }else if(window.jfRelayClient&&event.key==='Escape'&&jfReader.hidden){
      event.stopImmediatePropagation();
    }
  },true);
  if(window.jfRelayClient){
    dialog.addEventListener('cancel',event=>event.preventDefault());
    tablet();
  }else desktop();
})();
