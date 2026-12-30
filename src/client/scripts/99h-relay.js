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
  const modes=el('jfRelayModes'),handoff=el('jfRelayModeTransfer'),control=el('jfRelayModeRemote');
  const remoteIcon='<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><rect x="3.5" y="5.5" width="10" height="16" rx="3"/><circle cx="8.5" cy="11" r="2.1"/><path d="M8 18h1m7-11a4 4 0 0 1 1.7 3M17 2.8a8 8 0 0 1 4.5 7"/></svg>';
  const disconnect=document.createElement('button');

  async function request(name,data,keepalive=false){
    // A tablet changing Wi-Fi may leave fetch pending well past the next
    // page turn. Don't let one stalled sample block the rest of the session.
    const controller=new AbortController();
    const options={cache:'no-store',keepalive,signal:controller.signal};
    if(data!==undefined)Object.assign(options,{method:'POST',body:JSON.stringify(data),
      headers:{'Content-Type':'application/json','X-JF-Relay':'1'}});
    let response,result;
    const timeout=setTimeout(()=>controller.abort(),name==='start'?15000:5000);
    try{
      response=await fetch('/api/relay/'+name,options);
      result=await response.json();
    }
    catch{throw Error('无法连接电脑，请检查 Wi-Fi 和电脑上的接力窗口');}
    finally{clearTimeout(timeout);}
    if(!response.ok||!result.ok)throw Object.assign(Error(result.error||'接力未完成'),{status:response.status});
    return result;
  }
  function present(title,detail,mode='busy',label='',fn=null){
    el('jfRelayTitle').textContent=title;
    hint.textContent=detail;
    dialog.dataset.step=mode;
    cancel.hidden=window.jfRelayClient?mode!=='retry':mode==='active';
    pair.hidden=mode!=='pair';
    modes.hidden=pair.hidden;
    el('jfRelaySymbol').hidden=!pair.hidden;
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
  const remotePosition=s=>s.kind==='book'&&!sameBook(s)?null:jfRemote.snapshot(s.kind);
  // Only return focus from a relay control. Never interrupt a reader who
  // moved on to a note, a page number or another panel during pairing.
  function focusContent(s){
    const book=s.kind==='book';
    if(document.activeElement!==disconnect&&document.activeElement!==el(book?'jfBookRelay':'jfVideoRelay'))return;
    if(book){
      if(sameBook(s))jfDeskFocusBody();
    }else document.querySelector('#feedOverlay.open')?.focus({preventScroll:true});
  }
  async function finish(s,result){
    if(host!==s)return;
    host=null;
    clearTimeout(s.timer);
    network.onchange=null;
    link.removeAttribute('href');
    dialog.close();
    if(s.remote){
      disconnect.hidden=true;
      jfRemote.release();
    }else if(s.kind==='book'){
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
    if(s.remote){
      // Restore shortcuts before waiting for the disconnect response.
      if(s.active)focusContent(s);
      jfRemote.release();
    }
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
  async function poll(s){
    while(host===s&&!s.stopping){
      try{
        const result=await request('remote-poll',{session:s.session});
        if(result.state==='ended')return finish(s);
        for(const command of result.commands){
          if(host!==s||s.stopping)return;
          if(!remotePosition(s))return takeBack();
          await jfRemote.execute(s.kind,command);
        }
      }catch(error){
        if(host!==s||s.stopping)return;
        jfRemote.release();
        if(error.status===410)return finish(s);
        await new Promise(resolve=>setTimeout(resolve,650));
      }
    }
  }
  async function watch(s){
    if(host!==s||s.stopping)return;
    try{
      const position=s.remote?remotePosition(s):undefined;
      if(s.remote&&!position)return takeBack();
      const result=await request('status',{session:s.session,position});
      if(host!==s||s.stopping)return;
      if(result.state==='ended')return finish(s,result.claimed?result:null);
      if(result.state==='active'&&s.remote){
        disconnect.classList.toggle('offline',!result.connected);
        if(!s.active){
          s.active=true;
          dialog.close();
          // The opener now disconnects the handset. Space should still read.
          focusContent(s);
          link.removeAttribute('href');
          disconnect.hidden=false;
          poll(s);
        }
      }else if(result.state==='active'){
        s.active=true;
        const pos=result.position;
        const where=s.kind==='book'?'第 '+(Number(pos.chapter||0)+1)+(jfDeskOutline?.nativePdf?' 页':' 章'):
          clipTime(pos.time).split('.')[0];
        if(result.connected)s.disconnectedAt=null;
        else s.disconnectedAt??=Date.now();
        const disconnected=s.disconnectedAt&&Date.now()-s.disconnectedAt>5000;
        const title=s.kind==='book'?'平板正在阅读':'已接力到平板';
        present(disconnected?'平板连接中断':title,disconnected?'上次同步 · '+where:where,'active','在电脑上继续',takeBack);
        link.removeAttribute('href');
      }else{
        const remaining=Math.max(0,Math.ceil((result.expiresAt-Date.now())/1000));
        el('jfRelayTime').textContent=Math.floor(remaining/60)+':'+String(remaining%60).padStart(2,'0');
      }
    }catch(error){
      if(error.status===410)return finish(s);
      if(s.remote)disconnect.classList.add('offline');
      hint.textContent=error.message;
    }
    if(host===s&&!s.stopping)s.timer=setTimeout(()=>watch(s),s.remote?500:s.active?1500:850);
  }
  async function start(kind,mode='transfer'){
    if(host?.remote&&host.active)return takeBack();
    if(host)return;
    const isBook=kind==='book',video=isBook?null:getCurrentFeedVideo();
    if(!isBook&&(!video||video.readyState<1||video.dataset.ghostMode==='1')){
      unifiedToast('请在原视频加载后接力');return;
    }
    const id=isBook?jfDeskBook?.id:video.dataset.itemKey;
    const remote=mode==='remote';
    const position=remote?jfRemote.snapshot(kind):isBook?jfRelayBookPosition():videoPosition(video);
    if(!id||!position){jfDeskMessage('正在读取，请稍后再试');return;}
    if(!remote){
      position.glass=document.documentElement.hasAttribute('data-jf-glass');
      position.clay=document.documentElement.hasAttribute('data-jf-clay');
    }
    const s=host={kind,id,video,position,remote};
    if(video&&!remote){
      setStudioFeedPanel('tools',false);
      s.hold=()=>video.pause();
      video.addEventListener('play',s.hold);
      video.pause();
    }else if(!remote)jfRelayHoldBook(true);
    const title=remote?'隔空操控':'接力到平板';
    handoff.setAttribute('aria-pressed',String(!remote));
    control.setAttribute('aria-pressed',String(remote));
    present(title,'正在连接局域网…');
    try{
      const result=await request('start',{kind,id,position,mode});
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
      present(title,remote?'同一 Wi-Fi 下扫码，画面留在电脑上':'同一 Wi-Fi 下扫码，或在接力页输入配对码','pair');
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
    disconnect.id='jfRelayDisconnect';
    disconnect.title='断开遥控';
    disconnect.setAttribute('aria-label',disconnect.title);
    disconnect.type='button';disconnect.hidden=true;
    disconnect.innerHTML=remoteIcon;
    disconnect.onclick=takeBack;
    document.body.append(disconnect);
    window.jfStopRemote=()=>host?.remote?takeBack():undefined;
    async function switchMode(remote){
      const s=host;
      if(!s||s.stopping||s.active||s.remote===remote)return;
      link.removeAttribute('href');
      present('切换连接方式','正在更新二维码…');
      await takeBack();
      if(!host)start(s.kind,remote?'remote':'transfer');
    }
    handoff.insertAdjacentHTML('afterbegin',icon);
    control.insertAdjacentHTML('afterbegin',remoteIcon);
    handoff.onclick=()=>switchMode(false);
    control.onclick=()=>switchMode(true);
    cancel.onclick=takeBack;
    dialog.addEventListener('cancel',event=>{event.preventDefault();if(!host?.active)takeBack();});
    link.onclick=async event=>{
      event.preventDefault();
      try{await navigator.clipboard.writeText(link.href);hint.textContent='接力链接已复制，领取后失效';}
      catch{hint.textContent='请使用平板相机扫描二维码';}
    };
    window.addEventListener('pagehide',()=>{
      if(host?.session&&(!host.active||host.remote))request('stop',{session:host.session},true).catch(()=>{});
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
    document.title='Just Fun · 接力';
    const pin=el('jfRelayPin');
    let video,active=false,ending=false,timer,latest,lastSent='',writing=false,kind,grant,events,remote=false;
    let seq=0,connecting=false,retryAt=0,failures=0,reopen,receiver,sample,stale;
    const sync=el('jfRelaySync');
    cancel.title='继续在平板上看';
    cancel.setAttribute('aria-label',cancel.title);
    cancel.onclick=()=>dialog.close();
    const back=document.createElement('button');
    back.id='jfRelayReturn';back.type='button';
    back.title='交回电脑';back.setAttribute('aria-label',back.title);
    back.innerHTML='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2.5" y="3.5" width="19" height="13.5" rx="2.5"/><path d="M8 20.5h8M12 17v3.5M15.5 10h-7m3-3-3 3 3 3"/></svg>';
    function position(){
      if(remote||!active)return latest;
      const point=video?videoPosition(video):jfRelayBookPosition();
      if(point)latest={...point,glass:latest.glass,clay:latest.clay};
      return latest;
    }
    function closed(){
      if(!active)return;
      events?.close();
      clearTimeout(reopen);
      active=false;clearInterval(timer);clearTimeout(stale);
      sync.hidden=true;
      if(remote)jfRemote.unmount();
      else if(kind==='book'){
        if(jfDeskImmersive)syncFullscreen();
        jfDeskSyncImmersive(false);
        jfRelayHoldBook(true);
        jfReader.hidden=true;
        jfPdfJsDispose();
      }else{
        video?.pause();
        if(video)jfDisposeVideoSource(video);
        el('feedOverlay').classList.remove('open');
      }
      present(remote?'遥控已断开':'接力已结束','请在电脑上继续，或重新发起接力','done','输入新配对码',()=>promptCode());
    }
    function offline(){
      if(!active)return;
      sync.hidden=false;
      if(remote){
        failures=1;
        jfRemote.cancel();
        return;
      }
      back.classList.add('jfRelayOffline');
      back.title='连接中断，正在重试';
      failures=Math.min(failures+1,5);
      retryAt=Date.now()+Math.min(10000,1000*2**(failures-1));
    }
    function restoreBookSave(){
      // The relay snapshot and library bookmark are separate writes. If
      // Wi-Fi dropped after a turn, the normal 900 ms save may have failed.
      if(kind!=='book'||jfReader.hidden)return;
      if(jfDeskOutline?.nativePdf){
        jfPdfJsFlushProgress().catch(error=>jfDeskMessage(error.message,true));
      }else{
        jfDeskProgressSignature='';
        jfDeskUpdateProgress();
      }
    }
    function save(force=false){
      if(remote||!active||ending||(!force&&(writing||document.hidden||Date.now()<retryAt)))return;
      const point=position(),serialized=JSON.stringify(point);
      if(serialized===lastSent&&!force&&!failures)return;
      const sample=++seq;
      writing=true;
      request('progress',{position:point,grant,seq:sample},force).then(()=>{
        if(!active||sample!==seq)return;
        if(failures)restoreBookSave();
        if(failures&&!document.hidden&&events?.readyState!==EventSource.OPEN)listen();
        lastSent=serialized;
        failures=retryAt=0;
        sync.hidden=true;
        back.classList.remove('jfRelayOffline');
        back.title='交回电脑';
      }).catch(error=>{
        if(!active||sample!==seq)return;
        if(error.status===403||error.status===410){closed();return;}
        offline();
      }).finally(()=>{if(sample===seq)writing=false;});
    }
    async function giveBack(){
      if(ending||!active)return;
      ending=true;
      const point=position();
      video?.pause();
      try{
        // An in-flight background save must never delay a desktop take-back.
        await request('end',{position:remote?undefined:point,grant,seq:++seq},true);
        closed();
      }catch(error){
        if(!active)return;
        if(error.status===403||error.status===410){closed();return;}
        offline();
        present(remote?'未能断开遥控':'未能交回电脑',error.message,'retry','再试一次',()=>{dialog.close();giveBack();});
      }finally{ending=writing=false;}
    }
    back.onclick=giveBack;
    async function sendCommand(action,value,clip){
      if(!active||ending||failures)return;
      const stream=events;
      try{
        await request('command',{action,value,clip,sample,grant,seq:++seq});
      }catch(error){
        if(stream!==events)return;
        if(error.status===403||error.status===410)closed();
        else if(!error.status||error.status===409)offline();
      }
    }
    sync.onclick=()=>remote?listen():save(true);
    function promptCode(message='在电脑上发起接力，输入二维码下方的数字'){
      present('连接电脑',message,'join');
      pin.value='';
    }
    // Open TCP does not imply a live desktop. If it stops publishing
    // samples, cancel the gesture and probe again instead of queuing taps.
    function expectFrame(){
      clearTimeout(stale);
      stale=setTimeout(()=>{
        if(!active||document.hidden)return;
        offline();
        listen();
      },3500);
    }
    function listen(){
      clearTimeout(reopen);
      events?.close();
      const stream=events=new EventSource('/api/relay/events'+(remote?'?receiver='+receiver:''));
      if(remote)expectFrame();
      events.onmessage=event=>{
        if(stream!==events||!active)return;
        if(event.data==='return')giveBack();
        if(event.data==='ended')closed();
        if(remote&&active&&event.data.startsWith('{')){
          sample=Number(event.lastEventId);
          expectFrame();
          failures=0;sync.hidden=true;
          jfRemote.update(JSON.parse(event.data).position);
        }
      };
      events.onopen=()=>{if(failures)save(true);};
      events.onerror=()=>{
        if(stream!==events||!active||document.hidden)return;
        if(remote){
          offline();
          request('current').catch(error=>{if(stream===events&&(error.status===403||error.status===410))closed();});
        }else if(!failures)save(true);
        // CONNECTING streams already retry. Some mobile browsers instead
        // leave a failed stream permanently CLOSED after suspend.
        if(events.readyState===EventSource.CLOSED){
          reopen=setTimeout(()=>{if(active&&!document.hidden)listen();},5000);
        }
      };
    }
    let pendingTicket=null;
    async function connect(data){
      // A second scan can arrive after we obtained a valid grant but while
      // the reader is still opening. Let the current connection settle, then
      // validate only the most recent scan against the now-active session.
      if(connecting){
        if(data?.ticket)pendingTicket=data.ticket;
        return;
      }
      connecting=true;
      try{
        await openSession(data);
      }finally{
        connecting=false;
        if(pendingTicket){
          const ticket=pendingTicket;
          pendingTicket=null;
          void connect({ticket});
        }
      }
    }
    async function openSession(data){
      const previous=active;
      if(!previous)present('正在接力','正在连接电脑…');
      let result;
      try{
        result=data?await request('claim',data):await request('resume',{});
      }catch(error){
        // Scanning an expired or already claimed code must not take a
        // working reader back to the pairing form.
        if(previous)return;
        promptCode(data?error.message:undefined);return;
      }
      // A second successful pairing gets a fresh reader/player and a fresh
      // write grant. Never reuse a previous book's timers or buffered video.
      if(grant){
        closed();
        present('正在接力','正在打开…');
        pendingTicket=null;
        location.reload();return;
      }
      kind=result.kind;
      remote=result.mode==='remote';
      grant=window.jfRelayGrant=result.grant;
      receiver=result.receiver;
      sample=result.updatedAt;
      latest=result.position;
      jfApplyRelayMaterial?.(latest);
      try{
        if(remote){
          document.title='Just Fun · 隔空操控';
          sync.title='重新连接遥控';sync.setAttribute('aria-label',sync.title);
          jfRemote.mount(kind,latest,sendCommand,giveBack);
        }else if(kind==='book'){
          document.querySelector('.jfReaderBook').prepend(back);
          back.className='jfReadIcon';
          await jfRelayOpenBook(result.book,latest);
        }else{
          document.querySelector('.feedHeader').prepend(back);
          back.className='feedClose';
          video=await receiveVideo(result.video,latest);
        }
        active=true;
        listen();
        dialog.close();
        if(!remote)timer=setInterval(()=>save(),1250);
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
    function wake(){
      if(!active||document.hidden)return;
      if(remote||events?.readyState!==EventSource.OPEN)listen();
      save(true);
    }
    document.addEventListener('visibilitychange',()=>document.hidden?save(true):wake());
    window.addEventListener('online',wake);
    window.addEventListener('offline',offline);
    window.addEventListener('pagehide',()=>{clearTimeout(reopen);clearTimeout(stale);events?.close();save(true);});
    window.addEventListener('pageshow',event=>{if(event.persisted)wake();});
    function takeTicket(){
      const ticket=new URLSearchParams(location.hash.slice(1)).get('relay');
      if(location.hash)history.replaceState(null,'',location.pathname);
      return ticket;
    }
    // The QR intentionally keeps the ticket out of HTTP logs. Two scans
    // on the same LAN address can therefore be a same-document navigation.
    window.addEventListener('hashchange',()=>{
      const ticket=takeTicket();
      if(ticket)connect({ticket});
    });
    jfReleaseBootSplash();
    const ticket=takeTicket();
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
