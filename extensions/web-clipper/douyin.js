// Classic MV3 worker script. An explicit work URL can be checked before
// injection. A feed without a work ID needs a visible, identified player.
function jfDouyinPage(value){
  try{
    const u=new URL(value);
    if(u.protocol!=='https:'||u.port||u.username||u.password||!['www.douyin.com','douyin.com'].includes(u.hostname))return '';
    const path=u.pathname.match(/^\/video\/(\d{1,24})\/?$/)?.[1];
    const modal=u.searchParams.getAll('modal_id');
    if(!modal.length)return path||'';
    if(modal.length!==1||!/^\d{1,24}$/.test(modal[0])||path&&path!==modal[0])return '';
    return modal[0];
  }catch{return '';}
}

// chrome.scripting serializes this function alone into the isolated world.
// A previously loaded public detail request can only be reused on this
// origin for this exact work. Its URL never leaves the injected function.
async function readDouyin(expectedUrl,includeIdentity=false){
  if(location.href!==expectedUrl)return {error:'changed'};
  const page=new URL(location.href);
  if(page.protocol!=='https:'||page.port||page.username||page.password||
     !['www.douyin.com','douyin.com'].includes(page.hostname))return {error:'unsupported'};
  const verifying=(title=document.title)=>/^(?:验证码中间页|安全验证|人机验证|访问验证)(?:\s*[-·|]\s*抖音)?$/.test(title.trim());
  if(verifying())return {error:'verification'};
  const valid=id=>typeof id==='string'&&/^\d{1,24}$/.test(id);
  const path=page.pathname.match(/^\/video\/(\d{1,24})\/?$/)?.[1];
  const modal=page.searchParams.getAll('modal_id');
  if(modal.length&&(modal.length!==1||!valid(modal[0])||path&&path!==modal[0]))return {error:'unsupported'};
  const expected=modal[0]||path;
  if(!expected&&!/^\/(?:(?:recommend|jingxuan|follow|discover)\/?)?$/.test(page.pathname))return {error:'unsupported'};

  function visible(el){
    const r=el.getBoundingClientRect();
    if(r.right<=0||r.bottom<=0||r.left>=innerWidth||r.top>=innerHeight||!r.width||!r.height)return false;
    for(let p=el;p;p=p.parentElement){
      const style=getComputedStyle(p);
      if(p.hidden||p.inert||p.getAttribute('aria-hidden')==='true'||style.display==='none'||
         style.visibility==='hidden'||style.opacity==='0')return false;
    }
    return true;
  }
  const login='.login-mask-enter-done,[data-e2e="login-modal"],[data-e2e="login-dialog"]';
  if([...document.querySelectorAll(login)].some(visible))return {error:'restricted'};
  function player(video){
    const scope=video.closest('[data-e2e="feed-active-video"],[data-e2e="feed-item"],[data-e2e="video-detail"],[data-e2e="aweme-detail"]');
    const owner=video.closest('[data-aweme-id],[data-item-id],[data-e2e-vid]')||video.closest('[data-video-id]');
    let id=owner?.getAttribute('data-aweme-id')||owner?.getAttribute('data-item-id')||
      owner?.getAttribute('data-e2e-vid')||owner?.getAttribute('data-video-id');
    if(!valid(id))id='';
    const root=scope||owner||video.parentElement;
    if(!id&&root&&root!==document.body){
      const ids=new Set();
      for(const link of root.querySelectorAll('a[href*="/video/"]')){
        try{
          const url=new URL(link.href);
          const match=url.pathname.match(/^\/video\/(\d{1,24})\/?$/);
          if(match&&url.origin===page.origin)ids.add(match[1]);
        }catch{}
      }
      if(ids.size===1)id=ids.values().next().value;
    }
    const kind=scope?.getAttribute('data-e2e');
    return {video,id,root,active:kind==='feed-active-video',detail:kind==='video-detail'||kind==='aweme-detail'};
  }
  const blockedOwner='[data-private="true"],[data-private="1"],[data-allow-download="false"],[data-allow-download="0"],'+
    '[data-download-disabled="true"],[data-download-disabled="1"],[data-drm="true"]';
  const blockedControl='[data-e2e="video-download"][disabled],[title*="禁止下载"],[aria-label*="禁止下载"]';
  function identify(){
    const all=[...document.querySelectorAll('video')];
    // A direct work page can publish its metadata before mounting a player.
    // Never use this path to ignore a hidden, mismatched or locked player.
    if(path&&!all.length){
      if(document.querySelector(blockedOwner+','+blockedControl))return {error:'restricted'};
      return {id:path,bound:path,single:true};
    }
    const players=all.filter(visible).map(player);
    const active=players.filter(p=>p.active);
    // The feed behind a work dialog can retain its active marker.
    // Only prefer a visible detail player bound to the explicit modal ID.
    const dialog=modal.length?players.filter(p=>p.detail&&p.id===expected):[];
    const pool=dialog.length?dialog:active.length?active:players;
    const matches=expected?pool.filter(p=>p.id===expected):pool;
    if(expected&&pool.length&&!matches.length&&pool.every(p=>p.id))return {error:'changed'};
    const chosen=matches.length===1?matches[0]:pool.length===1?pool[0]:null;
    if(!chosen||!expected&&!chosen.id)return {error:'video'};
    const {video,root}=chosen,id=expected||chosen.id;
    if(video.mediaKeys||video.controlsList?.contains('nodownload')||
       video.closest(blockedOwner)||root?.querySelector(blockedControl))return {error:'restricted'};
    // SPA feeds can recycle a video element before updating its work ID.
    // Keep these values here solely for identity checks, never for download.
    return {video,root,id,single:players.length===1,bound:chosen.id,
      source:video.currentSrc||video.src,declared:video.getAttribute('src'),
      stream:video.srcObject,poster:video.poster};
  }
  const start=identify();
  if(start.error)return start;
  const {video,root,id}=start;

  // Work IDs are frequently larger than Number.MAX_SAFE_INTEGER.
  function parse(raw){
    return JSON.parse(raw.replace(/("(?:aweme_id|awemeId|item_id|itemId|id)"\s*:\s*)(\d{16,24})(?=\s*[,}])/g,'$1"$2"'));
  }
  function detailUrl(){
    const resources=globalThis.performance?.getEntriesByType?.('resource')||[];
    for(let i=resources.length-1;i>=0;i--){
      const raw=resources[i].name;
      if(!raw||raw.length>16384)continue;
      try{
        const url=new URL(raw);
        if(url.origin===page.origin&&!url.username&&!url.password&&url.pathname==='/aweme/v1/web/aweme/detail/'&&
           url.searchParams.getAll('aweme_id').length===1&&url.searchParams.get('aweme_id')===id)return url.href;
      }catch{}
    }
  }
  async function publicDetail(url,html){
    const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),5000);
    try{
      const response=await fetch(url,{method:'GET',mode:'same-origin',credentials:'omit',cache:'no-store',
        redirect:'error',referrerPolicy:'no-referrer',signal:controller.signal});
      if([401,403,451].includes(response.status))return {error:'restricted'};
      const limit=2*1024*1024;
      if(!response.ok||response.redirected||!response.body||Number(response.headers.get('Content-Length'))>limit)return;
      const reader=response.body.getReader(),decoder=new TextDecoder();
      let bytes=0,raw='';
      for(;;){
        const {done,value}=await reader.read();
        if(done)break;
        bytes+=value.byteLength;
        if(bytes>limit)return;
        raw+=decoder.decode(value,{stream:true});
      }
      raw+=decoder.decode();
      if(html){
        if(!/^text\/html\b/i.test(response.headers.get('Content-Type')||''))return;
        // Keep the public page inert. Never attach this template, run its
        // scripts or load its images. Only read matching, literal metadata.
        const template=document.createElement('template');
        template.innerHTML=raw;
        const fragment=template.content;
        if(verifying(fragment.querySelector('title')?.textContent||''))return {error:'verification'};
        if(fragment.querySelector([login,blockedOwner,blockedControl,'video[controlslist~="nodownload"]'].join(',')))
          return {error:'restricted'};
        return {details:records(fragment)};
      }
      const result=parse(raw);
      if(/登录|无权|私密|禁止下载|不可下载|仅自己|仅好友|login required|forbidden/i.test(result?.status_msg||result?.message||''))return {error:'restricted'};
      const record=result?.aweme_detail??result?.awemeDetail;
      if(!record)return;
      if(String(record.aweme_id??record.awemeId)!==id)return {error:'changed'};
      return {details:[record]};
    }catch{}finally{clearTimeout(timer);controller.abort();}
  }

  // Public hydration data may hold a real URL even when the media element
  // plays a local blob. Parse inert JSON only, with bounded work and no eval.
  const inspected=new WeakMap();
  function records(container=document){
    const found=[];
    let budget=4*1024*1024,nodes=40000;
    const scripts='script#RENDER_DATA,script#__NEXT_DATA__,script[type="application/json"],'+
      'script:not([src]):not([type]),script:not([src])[type="text/javascript"]';
    for(const script of container.querySelectorAll(scripts)){
      if(!nodes||budget<=0)break;
      let raw=script.textContent.trim();
      if(!raw||raw.length>budget)continue;
      if(script.type!=='application/json'&&script.id!=='RENDER_DATA'&&script.id!=='__NEXT_DATA__'){
        // Only a single named assignment with a strict JSON right-hand side.
        // No script execution, page globals, or access to application state.
        const match=/^window\.(?:_ROUTER_DATA|_SSR_HYDRATED_DATA)\s*=\s*/.exec(raw);
        if(!match)continue;
        raw=raw.slice(match[0].length).replace(/;$/,'').trim();
      }
      budget-=raw.length;
      if(inspected.get(script)===raw)continue;
      inspected.set(script,raw);
      try{
        if(/^%(?:7b|5b)/i.test(raw))raw=decodeURIComponent(raw);
        const stack=[parse(raw)];
        while(stack.length&&nodes>0){
          const row=stack.pop();nodes--;
          if(!row||typeof row!=='object')continue;
          const key=row.aweme_id??row.awemeId??row.item_id??row.itemId??row.id;
          if(String(key)===id&&(row.video||row.aweme_id||row.awemeId||row.item_id||row.itemId||row.status))found.push(row);
          for(const value of Object.values(row)){
            if(stack.length>=nodes)break;
            if(value&&typeof value==='object')stack.push(value);
          }
        }
      }catch{} // Ignore unrelated or malformed hydration data.
    }
    return found;
  }
  let details=records();
  const yes=x=>x===true||x===1||x==='1'||x==='true';
  const no=x=>x===false||x===0||x==='0'||x==='false';
  function restricted(data){
    return data&&([data.allow_download,data.allowDownload,data.can_download,data.canDownload].some(no)||
      [data.private,data.is_private,data.isPrivate,data.is_secret,data.isSecret,data.prevent_download,data.preventDownload,
        data.download_disabled,data.downloadDisabled,data.is_drm,data.isDrm,data.encrypted,data.is_encrypted,data.isEncrypted].some(yes)||
      Number(data.private_status??data.privateStatus)>0||data.drm_info||data.drmInfo);
  }
  function variants(v){
    return [v?.bit_rate,v?.bitRate,v?.bitRateList,v?.bit_rate_list].filter(Array.isArray).flat();
  }
  // Address lists may contain strings or {src}/{url} records. Walk exactly
  // the same fields for restrictions and for highest-rendition URL selection.
  function visitAddress(addr,onUrl,depth=0){
    if(!addr||depth>4)return false;
    if(typeof addr==='string'){onUrl?.(addr);return false;}
    if(typeof addr!=='object')return false;
    if(restricted(addr))return true;
    if(onUrl&&expired(addr.url_expire??addr.urlExpire))return false;
    const next=value=>visitAddress(value,onUrl,depth+1);
    if(Array.isArray(addr)){
      // The existing quality rule prefers the second URL in each list.
      if(addr.length>1&&next(addr[1]))return true;
      return addr.some((value,index)=>index!==1&&next(value));
    }
    return [addr.url_list,addr.urlList,addr.srcList,addr.src,addr.url].some(next);
  }
  const addresses=stream=>[stream?.play_addr,stream?.playAddr,stream?.playApi];
  const streamBlocked=stream=>restricted(stream)||addresses(stream).some(addr=>visitAddress(addr));
  function blocked(entry){
    const v=entry.video;
    return [entry,entry.status,entry.video_control,entry.videoControl,entry.aweme_control,entry.awemeControl].some(restricted)||
      streamBlocked(v)||variants(v).some(streamBlocked);
  }
  if(details.some(blocked))return {error:'restricted'};
  const url=detailUrl();
  // A feed can have just a work ID and a blob player. Read the matching
  // public page once, only when there is no detail request or bitrate list.
  const needPage=!url&&!path&&!details.some(entry=>variants(entry.video).length);
  if(url||needPage){
    const result=await publicDetail(url||page.origin+'/video/'+id,needPage);
    if(location.href!==expectedUrl)return {error:'changed'};
    if(verifying())return {error:'verification'};
    if([...document.querySelectorAll(login)].some(visible))return {error:'restricted'};
    const now=identify();
    if(now.error==='restricted')return now;
    if(now.id!==id||now.video!==video||now.root!==root||now.stream!==start.stream||
       start.bound&&now.bound!==start.bound||start.source&&now.source!==start.source||
       start.declared&&now.declared!==start.declared||
       start.poster&&now.poster&&now.poster!==start.poster)return {error:'changed'};
    if(needPage&&includeIdentity===true&&result?.error==='verification')return {error:'verification',id};
    if(result?.error)return result;
    // A restriction or another rendition may have arrived during the GET.
    const updates=[...(result?.details||[]),...records()];
    if(updates.some(blocked))return {error:'restricted'};
    if(updates.length)details=updates.concat(details);
  }
  // Select the maximum before validating its URLs. A broken high-quality
  // variant must never silently fall back to a lower rendition or DOM src.
  let bitrate=0;
  const streams=[];
  for(const {video:v} of details){
    for(const stream of variants(v)){
      const raw=stream?.bit_rate??stream?.bitRate??stream?.bitrate;
      if(typeof raw!=='number'&&typeof raw!=='string')continue;
      const value=Number(raw);
      if(!Number.isFinite(value)||value<=0||value<bitrate)continue;
      if(value>bitrate){streams.length=0;bitrate=value;}
      streams.push(stream);
    }
  }
  if(!video&&!details.some(entry=>entry.video))return {error:'video'};
  const quality=()=>includeIdentity===true?{error:'quality',id}:{error:'quality'};
  if(!bitrate)return quality();
  const urls=new Set();
  // Only explicit Unix times are unambiguous. A short TTL is not a date.
  const now=Date.now();
  function expired(value){
    const stamp=String(value);
    return /^\d{10}(?:\d{3})?$/.test(stamp)&&Number(stamp)*(stamp.length===10?1000:1)<=now;
  }
  function add(raw){
    if(urls.size>=6||typeof raw!=='string'||raw.length>4096||/[\x00-\x1f\\]/.test(raw)||!/^https:\/\//i.test(raw))return;
    try{
      const url=new URL(raw);
      if(url.port||url.username||url.password||!/(^|\.)douyinvod\.com$/.test(url.hostname)||
         /\.(?:m3u8|mpd)$/i.test(url.pathname))return;
      for(const [name,value] of url.searchParams){
        if(/^(?:expires?|x-expires|expire_time)$/i.test(name)&&expired(value))return;
        if(/^(?:msToken|a_bogus|x-bogus|verifyFp|webid|device_id|uifid|cookie|session_?id|authorization|access_token|csrf_token|passport_csrf_token)$/i.test(name))return;
      }
      url.hash='';
      if(url.href.length<=4096)urls.add(url.href);
    }catch{}
  }
  for(const stream of streams)for(const addr of addresses(stream))visitAddress(addr,add);
  if(location.href!==expectedUrl)return {error:'changed'};
  if(!urls.size)return quality();
  function clean(value,n){
    if(typeof value!=='string'||/(?:msToken|a_bogus|x-bogus|authorization|session_?id|cookie|access_token)\s*[:=]/i.test(value))return '';
    return Array.from(value.replace(/https?:\/\/\S+/gi,'').replace(/[\s\u0000-\u001f]+/g,' ').trim()).slice(0,n).join('');
  }
  function caption(selector){
    const local=root&&root!==document.body&&root.querySelector(selector);
    if(local)return local.textContent;
    if(path&&start.single)return document.querySelector(selector)?.textContent;
  }
  const author=clean(details.find(d=>d.author?.nickname)?.author.nickname||
    caption('div[data-e2e="user-info"] > div:nth-child(2) a')||
    caption('[data-e2e="user-info"] a,[data-e2e="video-author"],[data-e2e="feed-author"]'),80);
  const title=clean(details.find(d=>d.desc)?.desc||
    caption('[data-e2e="video-desc"],[data-e2e="feed-video-desc"]')||
    (path?document.title.replace(/\s*-\s*抖音\s*$/,''):''),256);
  return {clip:{id,url:'https://www.douyin.com/video/'+id,urls:[...urls],author,title,bitrate}};
}
