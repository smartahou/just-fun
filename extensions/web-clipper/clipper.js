importScripts('douyin.js','x.js','youtube.js','youtube-parts.js','bilibili.js');

// Runs only on the article tab on an explicit user action. Serialize
// visible prose, not arbitrary DOM, form state, scripts or page storage.
function readArticle(expectedUrl,selectionOnly=false){
  if(location.href!==expectedUrl)return {error:'changed'};
  function publicLink(value){
    if(!value||value.length>4096||value.startsWith('#'))return '';
    try{
      const url=new URL(value,document.baseURI);
      if(!/^https?:$/.test(url.protocol)||url.port||url.username||url.password||
         !url.hostname.includes('.')||/(?:^|\.)(?:localhost|local|internal|lan|arpa|home|onion)\.?$/i.test(url.hostname)||
         /^(?:0|10|127|169\.254|172\.(?:1[6-9]|2\d|3[01])|192\.168)\./.test(url.hostname))return '';
      for(const key of url.searchParams.keys()){
        if(/(?:token|password|secret|credential|session|signature|authorization|private[_-]?key|api[_-]?key|^sig$|^auth$)/i.test(key))return '';
      }
      return url.href.length<=4096?url.href:'';
    }catch{return '';}
  }
  const url=publicLink(location.href).split('#')[0];
  if(!url)return {error:'unsupported'};
  const ignore='nav,aside,footer,form,fieldset,input,button,textarea,select,dialog,script,style,'+
    'link,meta,noscript,template,svg,math,iframe,object,embed,video,audio,canvas,[hidden],[inert],'+
    '[aria-hidden="true"],[contenteditable],[role="navigation"],[role="dialog"],[role="textbox"],'+
    '[role="search"],[role="complementary"],.sr-only,.visually-hidden,[data-private],.comments,#comments,article .related';
  function visible(el){
    if(el.matches(ignore)||el.namespaceURI!=='http://www.w3.org/1999/xhtml')return false;
    if(/(?:^|[\s_-])(?:comments?|advertisement|ads?|sponsored|sidebar|toolbar|cookie-banner|share|social|related|pagination|recommended)(?:$|[\s_-])/i.test(el.id+' '+el.className))return false;
    if(el.parentElement?.matches('details:not([open])')&&el.localName!=='summary')return false;
    const style=getComputedStyle(el);
    return style.display!=='none'&&style.visibility==='visible'&&style.opacity!=='0'&&style.contentVisibility!=='hidden';
  }
  function exposed(el){
    for(let p=el;p;p=p.parentElement)if(!visible(p))return false;
    return true;
  }
  const selection=getSelection();
  if(document.activeElement?.matches('input,textarea,[contenteditable]'))return {error:'private'};
  const range=selection?.rangeCount&&!selection.isCollapsed?selection.getRangeAt(0):null;
  if(selectionOnly&&!range)return {error:'none'};
  let root;
  if(range){
    root=range.commonAncestorContainer;
    if(root.nodeType!==Node.ELEMENT_NODE)root=root.parentElement;
    if(!root||!exposed(root))return {error:'private'};
  }else{
    const containers=['[itemprop="articleBody"],.entry-content,.post-content,.article-content,.article-body,'+
      '.markdown-body,#js_content,#article_content,.RichContent-inner','article','main,[role="main"]'];
    for(const selector of containers){
      const options=Array.from(document.querySelectorAll(selector)).slice(0,60).filter(exposed);
      let length=23;
      for(const n of options){
        const size=n.innerText.trim().length;
        if(size>length){root=n;length=size;}
      }
      if(root)break;
    }
    // Without a semantic article boundary, ask for a deliberate selection
    // rather than exporting an entire dashboard, mailbox or account page.
    if(!root)return {error:'select'};
  }

  const escape=s=>s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
  function label(selector){
    const node=Array.from(document.querySelectorAll(selector)).find(exposed);
    return node?.innerText?.trim().slice(0,160)||'';
  }
  const meta=selector=>document.querySelector(selector)?.content?.trim().slice(0,160)||'';
  const title=label('h1')||meta('meta[property="og:title"]')||document.title.trim().slice(0,160)||location.hostname;
  const author=meta('meta[name="author"]')||label('[rel="author"],[itemprop="author"],.byline,.author');
  const date=meta('meta[property="article:published_time"],meta[name="date"]')||
    Array.from(document.querySelectorAll('time[datetime]')).find(exposed)?.dateTime?.slice(0,32)||'';
  const tags=new Set('p div h1 h2 h3 h4 h5 h6 ul li ol em i s b strong code pre blockquote sup sub del figure figcaption table tbody thead tr th td section'.split(' '));
  const parts=['<html><head><title>',escape(title),'</title><meta name="author" content="',escape(author),
    '"><meta property="article:published_time" content="',escape(date),'"></head><body><article>'];
  let length=0,count=0,characters=0;
  function add(value){
    length+=value.length;
    if(length>550000)throw Error('size');
    parts.push(value);
  }
  function visit(node,depth){
    if(++count>50000||depth>100)throw Error('size');
    if(range&&!range.intersectsNode(node))return;
    if(node.nodeType===Node.TEXT_NODE){
      const start=range?.startContainer===node?range.startOffset:0;
      const end=range?.endContainer===node?range.endOffset:node.length;
      if(end-start>550000)throw Error('size');
      const data=node.data.slice(start,end);
      characters+=data.replace(/\s/g,'').length;
      add(escape(data));return;
    }
    if(node.nodeType!==Node.ELEMENT_NODE||!visible(node))return;
    const tag=node.localName;
    if(tag==='details'&&!node.open){
      const summary=node.querySelector(':scope > summary');
      if(summary)visit(summary,depth+1);
      return;
    }
    if(tag==='br'){add('<br>');return;}
    if(tag==='img'){
      const src=['data-src','data-original','data-lazy-src','data-actualsrc'].map(k=>publicLink(node.getAttribute(k))).find(Boolean)
        ||publicLink(node.currentSrc)||publicLink(node.getAttribute('src'));
      const alt=escape(node.alt.slice(0,160));
      if(src&&(!node.width||node.width>2)&&(!node.height||node.height>2))add('<img src="'+escape(src)+'" alt="'+alt+'">');
      else if(alt)add(alt);
      return;
    }
    const href=tag==='a'&&publicLink(node.getAttribute('href'));
    if(href)add('<a href="'+escape(href)+'">');
    else if(tags.has(tag))add('<'+tag+'>');
    for(const child of node.childNodes)visit(child,depth+1);
    if(href||tags.has(tag))add('</'+tag+'>');
  }
  try{visit(root,0);}catch{return {error:'size'};}
  if(characters<24)return {error:'select'};
  parts.push('</article></body></html>');
  const clip={url,title,html:parts.join(''),selection:!!range};
  if(JSON.stringify(clip).length>550000)return {error:'size'};
  return {clip};
}

// Runs in the isolated world on the *receiver*. Pin both the document
// and the library. A restarted local process can reuse the same port.
async function localReader(origin,action,library,value){
  if(location.origin!==origin||location.pathname!=='/'||location.protocol!=='http:'||
    !['127.0.0.1','localhost'].includes(location.hostname)||
    document.documentElement.dataset.jfWebClip!=='1'||!document.getElementById('jfWebImport')||
    !document.getElementById('jfBooksWorkspace')||!document.getElementById('jfReader'))return;
  const emit=(name,detail)=>!document.dispatchEvent(new CustomEvent(name,{cancelable:true,detail}));
  if(action==='probe')return {quick:document.documentElement.dataset.jfQuickClip==='1'};
  if(action==='preview')return {ok:emit('jf-web-clip',value)};
  if(document.documentElement.dataset.jfQuickClip!=='1')return;
  if(action==='open')return {ok:emit('jf-web-open',value)};
  if(action==='saved'){emit('jf-web-saved');return {ok:true};}
  const headers={};
  if(library)headers['X-JF-Clip-Library']=library;
  const post=action==='import-web'||action==='clip-lookup'||action==='clip-video'||action==='clip-video-chunk';
  if(post)headers['Content-Type']='application/json';
  const res=await fetch('/api/reading/'+action,{method:post?'POST':'GET',headers,cache:'no-store',
    redirect:'error',body:post?JSON.stringify(value):undefined,signal:AbortSignal.timeout(post?56000:6000)});
  const data=await res.json();
  if(!res.ok||!data.ok)return {status:res.status,error:data.error};
  if(action==='import-web')return {ok:true,id:data.book.id,existing:data.existing};
  return data;
}

function help(reason){
  return chrome.tabs.create({url:chrome.runtime.getURL('help.html#'+reason)});
}
const session=chrome.storage.session;
const running=new Map(),waiting=new Map(),adding=new Map();
// The recommendation feed can switch works without changing its URL.
const latest=new Map();
// The OS file picker can dismiss the action panel. Remember only an
// in-flight status handle in memory so reopening can poll, never resubmit.
const youtubeProgress=new Map();
// Only display the final checkmark after every attachment has settled.
// The queue and receiver still own one independent job per video.
const batches=new Map();
const xPending='已加入待导入 · 请重启 Just Fun，10 分钟内打开原媒体库即可自动导入';
const xRestart='请重启 Just Fun · 当前运行版本不支持 X 视频，重启后再点重试';
function batchStatus(batch,id,state,title){
  const {items,total}=batch;
  items.set(id,{state,title});
  const results=[...items.values()];
  const saved=results.filter(r=>r.state==='saved').length;
  const queued=results.filter(r=>r.state==='queued').length;
  const error=results.find(r=>r.state==='error');
  if(items.size<batch.count||results.some(r=>r.state==='busy'))
    return ['busy','正在导入 '+saved+'/'+total+' 个视频','…','#155783'];
  if(!saved&&results.every(r=>r.title===xRestart))return ['error',xRestart,'!','#a73734'];
  if(queued&&results.some(r=>r.title===xPending)&&!error&&batch.count===total)
    return ['queued',xPending,'…','#885711'];
  if(error||batch.count<total)
    return ['error','已收录 '+saved+'/'+total+' 个视频 · '+(error?.title||'部分视频缺少公开 MP4'),'!','#a73734'];
  if(queued)return ['queued','已加入待导入 · '+queued+' 个视频','…','#885711'];
  return ['saved','已收录 '+saved+' 个视频 · '+results.map(r=>r.title.match(/\d+×\d+/)?.[0]).filter(Boolean).join(' / '),'✓','#196958'];
}
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function digest(value){
  const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value));
  return Array.from(new Uint8Array(bytes),byte=>byte.toString(16).padStart(2,'0')).join('');
}
// One library operation may have been requested from several tabs.
function subscribe(item,{tabId,fingerprint,request}){
  const recipient={tabId,fingerprint,request};
  if(tabId===item.tabId)Object.assign(item,recipient);
  else{
    item.followers=(item.followers||[]).filter(row=>row.tabId!==tabId).slice(-11);
    item.followers.push(recipient);
  }
}
// The action panel may close at any time. Only send display text and the
// work number or a scoped retry handle, never a source URL or credentials.
function notifyPanel(request,state,title,text='',work=''){
  chrome.runtime.sendMessage?.({request,state,title,text,work}).catch(()=>{});
}
function partsPanel(run){
  if(run.text==='✓')return '';
  if(run.text==='!')return run.cancelled&&!run.paused?'':{parts:'offer',id:run.id,resume:!!run.kept};
  return {parts:run.finalizing?'verify':run.cancelled?'stopping':'running',pausable:!!run.pausable};
}
function partsVideo(url){
  const clip=jfYouTubePage(url);
  return clip?.id&&new URL(url).pathname==='/watch'?clip.id:null;
}
// A result is a short-lived receipt, never a resumable transfer. Do not
// retain player messages, the video URL, the import ticket or private work.
function forgetPartsResult(tabId){
  return session.remove('parts:'+tabId).catch(()=>{});
}
async function rememberPartsResult(run,text,title){
  if(run.incognito||run.cancelled&&!run.paused||title==='分段保存已取消')return;
  const {tabId,id}=run;
  const fingerprint=await digest(id);
  if(segmentRuns.get(tabId)!==run||latest.get(tabId)!==run.request)return;
  const saved=text==='✓',resume=!saved&&!!run.kept;
  const cause=['等待广告结束超时','广告期间正片轨道发生变化','广告后播放源已变化',
    '等待画面分片超时','等待音频分片超时','等待音画分片超时','媒体库响应超时',
    '播放画质过低','本机接收速度不足','分片不完整','播放器响应超时','播放源已切换',
    '画质或时长已变化','断点不匹配','播放源已变化','视频已切换或不可用','音画中间缺少分片','原视频页已关闭','音画格式发生变化',
    '请只保留一个接收媒体库','请在此浏览器打开新版 Just Fun'].find(word=>title.includes(word));
  const description=saved?'视频已存入媒体库'+(title.match(/ · \d{1,5}×\d{1,5}$/)?.[0]||''):
    resume&&run.paused?'分段保存已暂停':'分段保存中断'+(cause?' · '+cause:'')+(resume?' · 断点已保留':'');
  await session.set({['parts:'+tabId]:{fingerprint,saved,resume,title:description,expires:Date.now()+600000}}).catch(()=>{});
}
function startParts(tab,request,background=false){
  if(!segmentRuns.has(tab.id)){
    if(!tab.incognito)void forgetPartsResult(tab.id);
    youtubeProgress.delete(tab.id);
  }
  return saveYouTubeParts(tab,request,background);
}
async function reopenParts(tab,id,request){
  const tabId=tab.id,key='parts:'+tabId;
  const receipt=(await session.get(key).catch(()=>({})))[key];
  const matches=receipt&&receipt.expires>Date.now()&&receipt.fingerprint===await digest(id);
  // A new subscriber or transfer may have taken over during the storage read.
  if(latest.get(tabId)!==request||segmentRuns.has(tabId))return;
  if(!matches){
    if(receipt)void forgetPartsResult(tabId);
    return sendArticle(tab,'save',false,request);
  }
  notifyPanel(request,receipt.saved?'saved':'error',receipt.title,receipt.saved?'✓':'!',
    receipt.saved?'':{parts:'offer',id,resume:!!receipt.resume});
}
function badge(source,text,title,color='#196958',work=''){
  return Promise.all([source,...(source.followers||[])].map(tab=>paint(tab,source,text,title,color,work)));
}
async function paint({tabId,fingerprint,request},source,text,title,color,work){
  try{
    const tab=await chrome.tabs.get(tabId);
    // No badges from an old page after navigation, including SPA swipes.
    if(latest.has(tabId)&&latest.get(tabId)!==request)return;
    if(!tab.url||await digest(tab.url)!==fingerprint)
      return notifyPanel(request,'error','页面已切换 · 请在当前页重试');
    if(source.video&&source.clip&&title!==xPending&&title!==xRestart){
      const {width,height,qualityShortEdge}=source.clip;
      if(width&&height)title+=' · '+width+'×'+height;
      else if(qualityShortEdge)title+=' · '+qualityShortEdge+'p';
      if(source.clip.bitrate)title+=' · '+Math.round(source.clip.bitrate/1000)+' kbps';
      if(source.clip.title)title+=' · '+source.clip.title.slice(0,48);
    }
    let state=text==='✓'?'saved':text==='!'?(source.disabled?'disabled':'error'):color==='#885711'?'queued':'busy';
    const batch=batches.get(tabId);
    if(batch?.request===request&&source.clip?.id&&text)
      [state,title,text,color]=batchStatus(batch,source.clip.id,state,title);
    if(segmentRuns.get(tabId)===source)work=partsPanel(source);
    if(text)notifyPanel(request,state,title,text,work);
    await Promise.all([chrome.action.setBadgeBackgroundColor({tabId,color}),
      chrome.action.setTitle({tabId,title}),chrome.action.setBadgeText({tabId,text})]);
  }catch{} // The source tab may have closed while the import continued.
}
function problem(source,title,work){
  return badge(source,'!',title,'#a73734',work);
}
async function call(target,action,value){
  const {id:tabId,documentId,origin,library}=target;
  const [answer]=await chrome.scripting.executeScript({
    target:{tabId,documentIds:[documentId]},func:localReader,args:[origin,action,library||'',value??null]
  });
  if(!answer?.result)throw Error('changed');
  return answer.result;
}
async function receivers(preview=false,privateSource=false){
  const tabs=await chrome.tabs.query({url:['http://127.0.0.1/*','http://localhost/*']});
  // A reopened app can leave the old tab connected to the same server.
  // Keep one live document per receiver, preferring the most recent.
  const matches=new Map();
  tabs.sort((a,b)=>Number(!!b.incognito)-Number(!!a.incognito)||(b.lastAccessed||0)-(a.lastAccessed||0));
  for(const {id,windowId,url,incognito,discarded,status} of tabs){
    // An explicit private save can reach the app launched in a normal
    // window. Normal saves and the background outbox never use private tabs.
    if((incognito&&!privateSource)||discarded||status!=='complete'||new URL(url).pathname!=='/')continue;
    try{
      const origin=new URL(url).origin;
      const [probe]=await chrome.scripting.executeScript({target:{tabId:id},func:localReader,args:[origin,'probe']});
      if(!probe?.result||!probe.documentId)continue;
      const target={id,windowId,origin,documentId:probe.documentId};
      if(!preview){
        if(!probe.result.quick)continue;
        const {library,xVideo,youtube,youtubeBrowser,youtubeAlternates,youtubeFragments,youtubeFragmentHold,youtubeResume,bilibili}=await call(target,'clip-status');
        if(!/^[0-9a-f]{24}$/.test(library))continue;
        target.library=library;
        target.xVideo=xVideo;
        target.youtube=youtube;
        target.youtubeBrowser=youtubeBrowser;
        target.youtubeAlternates=youtubeAlternates;
        target.youtubeFragments=youtubeFragments;
        target.youtubeFragmentHold=youtubeFragmentHold;
        target.youtubeResume=youtubeResume;
        target.bilibili=bilibili;
      }
      const key=preview?origin:new URL(origin).port+':'+target.library;
      if(!matches.has(key))matches.set(key,target);
    }catch{} // Closed, locked, or a stale tab whose server has stopped.
  }
  return [...matches.values()];
}
async function reveal(target,action,value){
  const result=await call(target,action,value);
  if(!result.ok)return help('busy');
  await chrome.tabs.update(target.id,{active:true});
  await chrome.windows.update(target.windowId,{focused:true});
}

// A short-lived outbox in trusted extension session memory only. In
// particular, never persist temporary video URLs in local/sync storage.
const alarm='retry-clips';
async function wakeLater(){
  if(!await chrome.alarms.get(alarm))chrome.alarms.create(alarm,{delayInMinutes:1});
}
async function queued(){
  const data=await session.get(null);
  return Object.entries(data).filter(([key])=>key.startsWith('clip:')).sort((a,b)=>a[1].created-b[1].created);
}
async function later(item){
  await wakeLater();
  await badge(item,'…','已加入待导入 · 在同一浏览器打开对应的本机 Just Fun，将自动重试。','#885711');
}
function localVideoSite(id){
  if(id?.startsWith('yt-'))return 'YouTube';
  if(id?.startsWith('bili-'))return 'B 站';
  return '';
}
// The page fallback is ephemeral. Send only the selected tracks to the
// same receiver, and keep only the new job handle for progress polling.
async function youtubePlayerJob(target,item){
  const {tabId,request,clip,fingerprint}=item;
  const tab=await chrome.tabs.get(tabId);
  if(latest.get(tabId)!==request||!tab.url||await digest(tab.url)!==fingerprint||
      jfYouTubePage(tab.url)?.id!==clip.id)return;
  const id=clip.id.slice(3);
  const [row]=await chrome.scripting.executeScript({
    target:{tabId},world:'MAIN',func:jfReadYouTubePlayer,args:[tab.url,id,true]
  });
  if(latest.get(tabId)!==request||(await chrome.tabs.get(tabId)).url!==tab.url)return;
  if(row?.result?.ad===true)return {parts:target.youtubeFragments===true&&new URL(tab.url).pathname==='/watch',quality:'正在播放广告'};
  const player=jfYouTubeStreams(row?.result,id,target.youtubeAlternates===true);
  const quality=jfYouTubeQuality(row?.result,player);
  const parts=target.youtubeFragments===true&&!!row?.result?.width&&new URL(tab.url).pathname==='/watch';
  if(!player)return {quality,parts};
  const reader=target.youtubeBrowser&&row.documentId?{tabId,documentId:row.documentId,page:tab.url,player}:null;
  if(reader)player.browser=true;
  const next=await call(target,'clip-video',{id:clip.id,url:clip.url,youtubeRetry:item.job,youtubePlayer:player});
  // Keep addresses only on this live call stack, never on the outbox item.
  return {job:next.job,reader,quality,parts,edge:Math.min(player.width,player.height)};
}

// User-initiated check in the source tab. Never involves the library,
// clipboard or a third-party site. Stop each body after its first read.
async function checkYouTubeSource(tab){
  const target={tabId:tab.id},page=jfYouTubePage(tab.url);
  if(!page?.id)return;
  const id=page.id.slice(3);
  const [row]=await chrome.scripting.executeScript({
    target,world:'MAIN',func:jfReadYouTubePlayer,args:[tab.url,id]
  });
  if(!row?.documentId)return;
  const plan=jfYouTubeStreams(row.result,id,true);
  const tracks=[];
  for(const key of ['video','audio']){
    if(!plan?.[key])continue;
    tracks.push({name:key==='audio'?'音频':plan.audio?'视频':'音画',
      urls:[plan[key],...(plan[key+'Alternates']||[])]});
  }
  await chrome.scripting.executeScript({
    target:{...target,documentIds:[row.documentId]},world:'ISOLATED',func:jfYouTubeCheckFiles,
    args:[tab.url,plan?plan.width+'×'+plan.height:'',tracks,jfYouTubeQuality(row.result,plan)]
  });
}

async function youtubeTransfer(target,item,reader,track,variant,url){
  const key=crypto.randomUUID(),job=item.job;
  const read=async url=>{
    const [part]=await chrome.scripting.executeScript({
      target:{tabId:reader.tabId,documentIds:[reader.documentId]},
      world:'ISOLATED',func:jfYouTubeReadPart,args:[reader.page,key,url]
    });
    return part?.result;
  };
  let offset=0,last=0;
  try{
    while(true){
      if(Date.now()-last>900){
        const label=track==='audio'?'正在接收音轨':'正在接收画面';
        await badge(item,'↓',label+' · '+(offset/1048576).toFixed(1)+' MiB','#155783');
        last=Date.now();
      }
      const part=await read(offset?null:url);
      if(!part||(!part.end&&!part.data&&!part.abort))throw Error();
      const result=await call(target,'clip-video-chunk',{job,track,variant,offset,...part});
      if(!result.ok)throw Error();
      if(part.end||part.abort)return;
      offset=result.written;
    }
  }catch{
    await read(false).catch(()=>{});
    await call(target,'clip-video-chunk',{job,track,variant,offset,abort:true}).catch(()=>{});
  }
}

async function videoResult(target,key,item,restarted=false,reader=null){
  const site=localVideoSite(item.clip.id);
  if(site==='B 站'&&target.bilibili!==true)
    return {error:'请更新并重启 Just Fun · B 站保存需要本机服务 7.261 或以上版本'};
  if(site==='YouTube'&&target.youtube!==true)
    return {error:'请更新并重启 Just Fun · YouTube 保存需要本机服务 7.260 或以上版本'};
  if(item.job){
    const check=()=>call(target,'clip-video?job='+encodeURIComponent(item.job));
    let result=await check();
    while(result.stage==='downloading'){
      const track=result.browserTrack,variant=result.browserVariant??0;
      if(reader&&['video','audio'].includes(track)&&Number.isInteger(variant)&&variant>=0&&
          (reader[track]??-1)<variant){
        const url=variant?reader.player[track+'Alternates']?.[variant-1]:reader.player[track];
        if(!url)throw Error('missing track');
        reader[track]=variant;
        await youtubeTransfer(target,item,reader,track,variant,url);
        result=await check();
        continue;
      }
      const phase={authorize:'等待本机授权',inspect:'正在选择清晰度',merge:'正在合并音画',verify:'正在校验视频'}[result.phase];
      const percent=phase?'…':result.total?Math.min(99,Math.floor(100*result.bytes/result.total))+'%':'↓';
      const size=result.bytes?(result.bytes/1048576).toFixed(1)+' MiB':'正在连接';
      const label=result.width&&result.height?result.width+'×'+result.height+' · ':'';
      await badge(item,percent,(phase||'正在下载视频')+' · '+label+(['inspect','authorize'].includes(result.phase)?site:size),'#155783');
      await wait(1100);
      result=await check();
    }
    if(site==='YouTube'&&result.stage==='failed'&&result.youtubePlayer===true&&!item.pollOnly&&
        !item.clip.youtubeRetry&&!item.playerTried){
      item.playerTried=true;
      await badge(item,'…','正在检查当前视频','#155783');
      const next=await youtubePlayerJob(target,item).catch(()=>null);
      if(next?.job){
        item.job=next.job;
        if(key)await session.set({[key]:item});
        const done=await videoResult(target,key,item,true,next.reader);
        const refused=done.stage==='failed'&&done.error?.includes('HTTP 403');
        if(refused&&next.parts&&!/HTTP (401|429)/.test(done.error))done.youtubeParts=true;
        if(refused&&next.quality){
          const [title,...reasons]=done.error.split(' · ');
          const auth=reasons.at(-1)==='匿名需验证'?' · '+reasons.pop():'';
          done.error=title+' · '+next.quality+auth+'\n'+next.edge+'p '+reasons.join(' · ');
        }
        return done;
      }
      if(next?.quality){
        result.error='未找到完整音画地址 · '+next.quality;
        result.youtubePlayer=false;
        result.youtubeParts=next.parts;
      }
    }
    if(result.status!==404||restarted||item.pollOnly)return result;
  }
  if(item.clip.id?.startsWith('x-')&&target.xVideo!==true){
    // 7.248 and 7.249 understand X IDs but do not advertise support.
    // Probe by ID alone, once per receiver discovery (including retries).
    const check=await (target.xLookup??=call(target,'clip-lookup',{kind:'video',id:item.clip.id}));
    if(!check.ok)return check;
  }
  const start=await call(target,'clip-video',item.clip);
  if(!start.job)return start;
  item.job=start.job;
  if(item.clip.youtubeRetry&&latest.get(item.tabId)===item.request)
    youtubeProgress.set(item.tabId,{job:item.job,id:item.clip.id,library:target.library,
      fingerprint:item.fingerprint,expires:Date.now()+130*60000});
  // Unstarted clips still expire in ten minutes. A running downloader job can
  // outlive that window and the MV3 worker must be able to resume polling it.
  if(site)item.expires=Date.now()+130*60000;
  if(key)await session.set({[key]:item});
  return videoResult(target,key,item,true);
}
// Match the two video slots and one book writer on the receiver. Keep
// waiting jobs removable and start the next one as soon as a slot opens.
function pump(){
  let videos=2,articles=1;
  for(const item of running.values())if(item.video)videos--;else articles--;
  for(const [key,row] of waiting){
    if(row.item.video?videos<=0:articles<=0)continue;
    if(row.item.video)videos--;else articles--;
    waiting.delete(key);
    running.set(key,row.item);
    deliver(key,row.item,row.target,row.mode).then(row.resolve,row.reject).finally(()=>{
      running.delete(key);
      pump();
    });
  }
}
function schedule(key,item,target,mode='auto'){
  if(!target||item.library&&item.library!==target.library)return later(item);
  return new Promise((resolve,reject)=>{
    waiting.set(key,{item,target,mode,resolve,reject});
    pump();
  });
}
async function deliver(key,item,target,mode){
  // Private actions have no storage key. They live only for this delivery
  // and can never be replayed into another window by the ordinary outbox.
  let saved=false;
  try{
    if(key&&item.expires<=Date.now()){
      await session.remove(key);
      return await problem(item,'待导入内容已过期，请在原页重新收藏');
    }
    item.library=target.library;
    if(key)await session.set({lastLibrary:target.library,[key]:item});
    const {video,clip}=item;
    await badge(item,'…',video?'正在导入视频':'正在保存到书架','#155783');
    let result=video?await videoResult(target,key,item):await call(target,'import-web',{...clip,quick:true});
    // A new click can discover a higher rendition during an older transfer.
    // Let the receiver compare it with the completed file, under the same job slot.
    while(video&&item.nextClip){
      item.clip=item.nextClip;
      delete item.nextClip;
      delete item.job;
      await session.set({[key]:item});
      result=await videoResult(target,key,item);
    }
    // An old process may still be serving this library after an update.
    // Keep the outbox item bound to that library. Private saves never queue.
    if(video&&clip.id?.startsWith('x-')&&result.status===400&&result.error==='抖音作品编号无效'){
      if(!key)return problem(item,xRestart);
      await wakeLater();
      return await badge(item,'…',xPending,'#885711');
    }
    if(result.status===429||result.status===409&&/正在导入|已切换/.test(result.error)){
      if(!key)return problem(item,'暂时无法保存 · '+(result.error||'请稍后重试'));
      return await later(item);
    }
    if(key)await session.remove(key);
    const authorization=youtubeProgress.get(item.tabId);
    if(authorization&&authorization.job===item.job){
      if(item.pollOnly)youtubeProgress.delete(item.tabId);
      else authorization.expires=Date.now()+9*60000;
    }
    if(!result.ok||result.stage==='failed'){
      if(clip.id?.startsWith('yt-')){
        const external=result.youtubePlayer===true&&!result.youtubeParts;
        if((result.youtubeAuth||external||result.youtubeParts)&&item.job)return await problem(item,result.error,{
          mode:result.youtubeAuth,external,parts:result.youtubeParts?'offer':undefined,
          job:item.job,id:clip.id,library:target.library});
        if(result.error?.includes('仅支持无需登录的公开视频'))
          return await problem(item,'请更新并重启 Just Fun · YouTube 本机授权需要 7.262 或以上版本');
      }
      return await problem(item,result.error||'未能保存，请重新采集');
    }
    saved=true;
    if(video&&result.width&&result.height){
      // Completion describes the file that was measured on disk.
      item.clip={...item.clip,width:result.width,height:result.height,title:result.title||item.clip.title,
        bitrate:result.existing?0:item.clip.bitrate};
    }
    const title=video?(result.existing?'媒体库已收录此视频':result.upgraded?'已另存高清副本':'视频已存入媒体库'):
      (clip.selection?'选段已收藏':'文章已收藏')+' · 再点一次续读';
    await badge(item,'✓',title);
    if(!video){
      if(mode==='read'||mode==='save'&&result.existing)await reveal(target,'open',result.id);
      else await call(target,'saved');
    }
  }catch{
    if(!key&&!saved)await problem(item,'本机连接中断 · 请打开 Just Fun 后重试');
    else if(key&&(await session.get(key))[key])await later(item);
    else if(mode==='read')await help('changed');
  }
}

let draining;
async function flush(){
  if(draining)return draining;
  draining=(async()=>{
    const rows=await queued();
    if(!rows.length)return;
    const matches=await receivers(),tasks=[];
    for(const [key,record] of rows){
      if(assigned(key))continue;
      const item=(await session.get(key))[key];
      if(!item||item.created!==record.created||assigned(key))continue;
      if(item.expires<=Date.now()){
        await session.remove(key);
        await problem(item,'待导入内容已过期，请在原页重新收藏');
        continue;
      }
      const targets=matches.filter(target=>!item.library||item.library===target.library);
      if(targets.length===1)tasks.push(schedule(key,item,targets[0]));
    }
    await Promise.all(tasks);
    if((await queued()).length)await wakeLater();
  })().finally(()=>{draining=null;});
  return draining;
}
function assigned(key){
  return running.get(key)||waiting.get(key)?.item||adding.get(key);
}
function higherResolution(a,b){
  const edge=c=>c.qualityShortEdge||Math.min(c.width,c.height)||0;
  return edge(a)>edge(b)||edge(a)===edge(b)&&(a.width*a.height||0)>(b.width*b.height||0);
}
async function enqueue(item,target,mode){
  const {clip}=item;
  const identity=/^(x|yt|bili)-/.test(clip.id)?clip.id:clip.url;
  const key='clip:'+await digest(JSON.stringify([item.library,identity,clip.selection?clip.html:'']));
  const active=assigned(key);
  if(active){
    subscribe(active,item);
    if(item.video&&higherResolution(clip,active.nextClip||active.clip)){
      if(running.has(key)||active.job)active.nextClip=clip;
      else active.clip=clip;
      if(active.expires)await session.set({[key]:active});
    }
    return badge(item,'…','正在导入此内容','#155783');
  }
  adding.set(key,item);
  try{
    const previous=(await session.get(key))[key];
    if(!previous&&((await queued()).length>=12||await session.getBytesInUse(null)>5*1024*1024))
      return problem(item,'待导入已满 · 右键扩展可管理');
    item.created=Date.now();
    if(previous?.expires>item.created){
      if(item.video){
        const pending=previous.nextClip||previous.clip;
        if(higherResolution(pending,item.clip)){
          item.clip=pending;
          item.created=previous.created;
        }
        if(previous.job&&!higherResolution(item.clip,previous.clip))item.job=previous.job;
      }
      // Multiple tabs may queue the same item before a receiver exists.
      // Keep their badge targets but retain only the latest captured content.
      for(const tab of [previous,...(previous.followers||[])])
        if(tab.tabId!==item.tabId&&!item.followers?.some(other=>other.tabId===tab.tabId))subscribe(item,tab);
    }
    item.expires=item.job&&localVideoSite(clip.id)?previous.expires:item.created+(item.video?10:720)*60000;
    try{await session.set({[key]:item});}
    catch{return problem(item,'扩展会话空间不足 · 请清理待导入或缩小选段');}
    await wakeLater();
  }finally{adding.delete(key);}
  return schedule(key,item,target,mode);
}

async function deliverX(tab,source,target,payload){
  const {clips,total}=payload;
  const library=target?.library||(tab.incognito?'':(await session.get('lastLibrary')).lastLibrary||'');
  if(total>1){
    if(!tab.incognito){
      const rows=await queued();
      const pending=new Set(rows.filter(([,row])=>row.library===library).map(([,row])=>row.clip.id));
      if(rows.length+clips.filter(clip=>!pending.has(clip.id)).length>12)
        return problem(source,'待导入空间不足 · 请先清理待导入，再收藏整条推文');
    }
    if(latest.get(tab.id)!==source.request)return;
    batches.set(tab.id,{request:source.request,count:clips.length,total,items:new Map()});
  }
  const items=clips.map((clip,i)=>({...source,library,video:true,clip,
    position:clips.length>1?(i+1)+'/'+clips.length:''}));
  // Private transfers must never enter session storage, including when
  // the post has more attachments than the receiver has free slots.
  if(tab.incognito){
    for(const item of items)await deliver(null,item,target,'save');
    return;
  }
  await Promise.all(items.map(item=>enqueue(item,target,'save')));
}
async function sendArticle(tab,mode='save',selected=false,request=crypto.randomUUID(),hint=''){
  if(!tab?.id||!/^https?:\/\//i.test(tab.url||''))return help('unsupported');
  const page=new URL(tab.url);
  const captureVideo=mode==='save'&&!selected;
  const youtube=captureVideo&&jfYouTubePage(tab.url);
  const bili=captureVideo&&/(^|\.)bilibili\.com$/.test(page.hostname)&&
    (hint?jfBiliPage(hint)||{}:jfBiliPage(tab.url));
  const x=captureVideo&&jfXPage(tab.url);
  const douyin=['www.douyin.com','douyin.com'].includes(page.hostname);
  const video=!!x||douyin||!!youtube||!!bili;
  const preview=mode==='preview';
  const id=douyin&&jfDouyinPage(tab.url);
  const capture=async()=>{
    const target={tabId:tab.id};
    if(youtube||bili){
      // The context command names a particular link. Never silently switch
      // to the video playing behind it. A toolbar click still honors text.
      const clip=bili||(hint?jfYouTubePage(hint):youtube);
      if(!hint){
        const [row]=await chrome.scripting.executeScript({
          target,func:readArticle,args:[tab.url,true]
        }).catch(()=>[]);
        if(row?.result&&row.result.error!=='none')return row.result;
      }
      return clip?.id?{clip}:{error:bili?'bilibili':'youtube'};
    }
    if(x){
      const inspect=()=>chrome.scripting.executeScript({
        target,world:'MAIN',func:readXPost,args:[tab.url,hint]
      }).then(rows=>rows[0],()=>null);
      let row=await inspect();
      // The detail shell can render before its player data. Never re-sample
      // a timeline, another document, or a post which denied access.
      if(x.id&&row?.documentId&&['video','quality'].includes(row.result?.error)){
        target.documentIds=[row.documentId];
        await wait(650);
        row=await inspect();
        if(!row?.result||row.result.error==='selection')return {error:'changed'};
      }
      if(!row?.result)return {error:'unsupported'};
      if(row.result.error!=='selection')return jfXClips(tab.url,row.result);
      if(!row.documentId)return {error:'changed'};
      // Only pass an explicit text selection to the article reader.
      const [selection]=await chrome.scripting.executeScript({
        target:{...target,documentIds:[row.documentId]},func:readArticle,args:[tab.url]
      }).catch(()=>[]);
      return selection?.result?.clip?.selection?selection.result:{error:'select'};
    }
    let player;
    if(video){
      const [row]=await chrome.scripting.executeScript({
        target,world:'MAIN',func:readDouyinPlayer,args:[id]
      }).catch(()=>[]);
      // Never carry a player's data across a navigation, even a reload.
      if(row?.documentId){
        target.documentIds=[row.documentId];
        player=row.result;
      }
    }
    return chrome.scripting.executeScript({
      target,func:video?readDouyin:readArticle,args:video?[tab.url,true,player??null]:[tab.url]
    }).then(rows=>rows[0]?.result,()=>({error:'unsupported'}));
  };
  // Freeze a selection or identify the feed item at click time. Probing a
  // sleeping reader first can capture the next work at the very same URL.
  const early=!id&&!preview&&(!video||mode==='save')?capture():null;
  if(!preview){latest.set(tab.id,request);batches.delete(tab.id);}
  const source={tabId:tab.id,fingerprint:await digest(tab.url),request};
  const fail=(reason,work)=>mode!=='save'?help(reason):problem(source,{
    bilibili:'请打开 B 站单条投稿或分 P · 也可以右键收藏视频链接',
    youtube:'请打开单个 YouTube 视频或 Shorts · 也可以右键收藏视频链接',
    quality:x?'未找到公开 MP4 · 请打开原帖，等视频加载后重试':'未找到最高清晰度视频 · 请等作品加载完成，或打开作品详情页重试',
    rates:'当前页面未提供清晰度列表 · 请刷新页面，等视频开始播放后重试',
    address:'最高清晰度地址不可用 · 请刷新页面后重试，不会改存低清版本',
    video:x?'未定位到视频 · 请打开含视频的原帖后重试':'未识别到当前视频 · 请打开单条作品，开始播放后重试',
    restricted:'此作品受限制或不允许下载',
    verification:'抖音需要验证 · 请在原页完成验证，播放作品后再试',
    private:'请先退出输入框或编辑区',
    size:'正文过长，请选中所需段落',
    select:'没找到可收藏的正文 · 请选中至少 24 个非空白正文字符，再点扩展图标',
    multiple:'打开了多个书房，请只保留要接收的本机页面',
    unsupported:x?'无法读取推文 · 请打开公开原帖并允许扩展访问当前页':video?'暂时无法读取作品 · 请打开抖音作品详情页并允许扩展访问当前页':'此页面暂不支持收藏'
  }[reason]||'页面已变化，请重试',work);
  if(video&&mode!=='save')return fail('unsupported');
  if(!preview)await badge(source,'…',video?'正在查找最高清晰度视频':'正在采集正文','#155783');
  const matches=await receivers(preview,tab.incognito);
  if(matches.length>1)return fail('multiple');
  const target=matches[0];
  if(!target&&preview)return fail('missing');
  if(!target&&tab.incognito)
    return problem(source,'请在同一浏览器打开本机 Just Fun · 普通窗口也可以。无痕内容不会暂存，请打开后重试。');
  // A known ID may belong to an older, smaller copy. Re-evaluate the
  // current renditions when we have a measured baseline for comparison.
  let known;
  if(id&&target){
    const result=await call(target,'clip-lookup',{kind:'video',id}).catch(()=>null);
    if(result?.existing){
      if(!tab.incognito)await session.set({lastLibrary:target.library});
      if(!result.width||!result.height)return badge(source,'✓','媒体库已收录此视频');
      known=result;
    }
  }
  const payload=await (early||capture());
  if(x&&payload?.clips)return deliverX(tab,source,target,payload);
  if(!payload?.clip){
    if(known&&['quality','video'].includes(payload?.error))
      return badge({...source,video,clip:known},'✓','媒体库已收录此视频 · 未能确认更高清版本');
    if(payload?.error==='disabled')return problem({...source,disabled:true},'此作品不允许下载');
    if(x){
      if(x.id&&['video','quality'].includes(payload?.error)){
        const title=payload.error==='quality'?'未找到公开 MP4':'未识别到原帖视频';
        return x.embed?problem(source,title+' · 请等预览加载完成后重试'):
          problem(source,title+' · 打开公开预览后，再点一次扩展图标','x-'+x.id);
      }
      return fail(payload?.error);
    }
    const detail=video&&/^\/video\/\d+\/?$/.test(page.pathname);
    const reason=detail&&payload?.error==='quality'?payload.reason:payload?.error;
    // A modal can show its shell before the active player mounts. Offer
    // the exact work, without guessing from the feed behind the dialog.
    const work=reason==='video'?id:['quality','verification'].includes(reason)?payload.id:'';
    return fail(reason||(video?'video':'select'),video&&!detail?work:'');
  }
  const {clip}=payload;
  const saveVideo=douyin||!!localVideoSite(clip.id);
  if(selected&&!clip.selection)return fail('select');
  if(preview)return reveal(target,'preview',clip);
  if(target&&!video&&!clip.selection){
    // Opening a saved article needs only its canonical URL. No second
    // transfer of a possibly changed article body or its images.
    const known=await call(target,'clip-lookup',{url:clip.url}).catch(()=>null);
    if(known?.existing){
      if(!tab.incognito)await session.set({lastLibrary:target.library});
      await badge(source,'✓','文章已收藏 · 再点一次续读');
      return reveal(target,'open',known.id);
    }
  }
  if(tab.incognito)return deliver(null,{...source,video:saveVideo,clip},target,mode);
  const library=target?.library||(await session.get('lastLibrary')).lastLibrary||'';
  await enqueue({...source,library,video:saveVideo,clip},target,mode);
}
// Only a button press in the native action panel may spend an account retry. Bind it
// to the current work and receiver. Never add it to the automatic outbox.
async function youtubeAction(tab,request,retry,poll){
  const ticket=retry||poll,clip=jfYouTubePage(tab.url);
  const source={tabId:tab.id,fingerprint:await digest(tab.url),request};
  latest.set(tab.id,request);
  if(!clip?.id||clip.id!==ticket.id||!/^[a-f0-9]{24}$/.test(ticket.job)||
      poll&&source.fingerprint!==poll.fingerprint)
    return problem(source,'视频已切换 · 请在当前页重新收藏');
  const targets=await receivers(false,tab.incognito);
  if(targets.length!==1||targets[0].library!==ticket.library)
    return problem(source,'请打开原来的本机媒体库后重试');
  const current=await chrome.tabs.get(tab.id);
  if(current.url!==tab.url||!current.active||latest.get(tab.id)!==request)
    return problem(source,'页面已切换 · 请在当前页重试');
  const item={...source,video:true,clip};
  if(retry)clip.youtubeRetry=retry.job;
  else Object.assign(item,{job:poll.job,pollOnly:true});
  return deliver(null,item,targets[0],'save');
}
function collect(tab,mode,selected=false){
  return sendArticle(tab,mode,selected).catch(()=>help('changed'));
}
chrome.runtime.onInstalled.addListener(()=>{
  chrome.contextMenus.removeAll(()=>{
    chrome.contextMenus.create({id:'douyin',title:'保存最高清晰度视频到 Just Fun',contexts:['page','video','link','image'],
      documentUrlPatterns:['https://www.douyin.com/*','https://douyin.com/*']});
    chrome.contextMenus.create({id:'bilibili',title:'保存 B 站视频到 Just Fun',contexts:['page','video','link'],
      documentUrlPatterns:['https://*.bilibili.com/*']});
    chrome.contextMenus.create({id:'youtube',title:'保存 YouTube 视频到 Just Fun',contexts:['page','video','link'],
      documentUrlPatterns:jfYouTubeHosts.map(host=>'https://'+host+'/*')});
    chrome.contextMenus.create({id:'youtube-parts',title:'分段保存 / 停止（本页静音）',contexts:['action','page'],
      documentUrlPatterns:['https://www.youtube.com/watch*','https://youtube.com/watch*']});
    chrome.contextMenus.create({id:'youtube-background',title:'后台分段保存（另开一页继续观看）',contexts:['action','page'],
      documentUrlPatterns:['https://www.youtube.com/watch*','https://youtube.com/watch*']});
    chrome.contextMenus.create({id:'youtube-check',title:'检查 YouTube 原文件',contexts:['page','action'],
      documentUrlPatterns:jfYouTubeHosts.map(host=>'https://'+host+'/*')});
    chrome.contextMenus.create({id:'x-video',title:'保存推文视频到 Just Fun',contexts:['page','video','link'],
      documentUrlPatterns:['x.com','twitter.com'].flatMap(host=>['','www.','mobile.'].map(p=>'https://'+p+host+'/*'))});
    for(const [id,title] of [['read','在 Just Fun 沉浸阅读'],['preview','预览后收藏']])
      chrome.contextMenus.create({id,title,contexts:['page','selection'],documentUrlPatterns:['http://*/*','https://*/*']});
    chrome.contextMenus.create({id:'pending',title:'管理待导入',contexts:['action']});
  });
});
chrome.contextMenus.onClicked.addListener((info,tab)=>{
  if(info.menuItemId==='youtube-parts'&&!segmentRuns.get(tab.id)?.finalizing)return startParts(tab);
  if(info.menuItemId==='youtube-background'&&!segmentRuns.has(tab.id))return startParts(tab,undefined,true);
  if(info.menuItemId==='youtube-check')return checkYouTubeSource(tab).catch(()=>{});
  if(info.menuItemId==='douyin')return collect(tab,'save');
  if(info.menuItemId==='youtube'&&!tab.incognito)void forgetPartsResult(tab.id);
  if(info.menuItemId==='youtube'||info.menuItemId==='bilibili')
    return sendArticle(tab,'save',false,crypto.randomUUID(),info.linkUrl||tab.url).catch(()=>help('changed'));
  if(info.menuItemId==='x-video')
    return sendArticle(tab,'save',false,crypto.randomUUID(),info.linkUrl||info.srcUrl||'').catch(()=>help('changed'));
  if(info.menuItemId==='pending')return help(tab?.incognito?'direct':'pending');
  if(['read','preview'].includes(info.menuItemId))return collect(tab,info.menuItemId,!!info.selectionText);
});
chrome.alarms.onAlarm.addListener(event=>{if(event.name===alarm)void flush();});
chrome.tabs.onRemoved.addListener(id=>{
  latest.delete(id);batches.delete(id);youtubeProgress.delete(id);
  void forgetPartsResult(id);
});
chrome.tabs.onUpdated.addListener((tabId,change,tab)=>{
  if((change.url||change.status==='loading')&&(tab.url||latest.has(tabId))){
    const run=segmentRuns.get(tabId);
    if(run&&run.id===partsVideo(tab.url))return;
    if(!tab.incognito)void forgetPartsResult(tabId);
    latest.delete(tabId);
    youtubeProgress.delete(tabId);
    batches.delete(tabId);
    void chrome.action.setBadgeText({tabId,text:''}).catch(()=>{});
    void chrome.action.setTitle({tabId,title:chrome.runtime.getManifest().action.default_title}).catch(()=>{});
  }
  if(!tab.incognito&&change.status==='complete'&&/^http:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?\/(?:[?#]|$)/.test(tab.url||''))void flush();
});
chrome.runtime.onMessage.addListener((message,sender,reply)=>{
  if(sender.url===chrome.runtime.getURL('popup.html')&&message.capture){
    const {tabId,request}=message;
    // An action popup has no sender tab. Do not accept requests from a
    // copy of popup.html opened as a normal tab or a navigated source.
    if(sender.tab||!Number.isInteger(tabId)||typeof request!=='string')return;
    chrome.tabs.get(tabId).then(tab=>{
      if(!tab.active||!/^https?:\/\//i.test(tab.url||'')){
        reply(false);return;
      }
      const run=segmentRuns.get(tabId);
      const videoId=partsVideo(tab.url);
      if(run&&run.id!==videoId){
        reply(false);return;
      }
      // A stale Stop must never start a new transfer. Reopening a running
      // action panel only subscribes to progress for its current document.
      if(message.parts){
        if(latest.get(tabId)!==request||!videoId||videoId!==message.id||
            !['start','background','stop','pause'].includes(message.parts)||
            ['stop','pause'].includes(message.parts)&&(run?.request!==request||run.finalizing||run.cancelled)||
            message.parts==='pause'&&!run?.pausable){
          reply(false);return;
        }
        if(!run){
          reply(true);
          return startParts(tab,request,message.parts==='background');
        }
        if(message.parts==='stop'||message.parts==='pause'){
          run.paused=message.parts==='pause';
          run.cancelled=true;
        }
      }
      reply(true);
      latest.set(tabId,request);
      if(run){
        run.request=request;
        if(run.text==='✓'||run.text==='!')return notifyPanel(request,run.text==='✓'?'saved':'error',run.title,run.text,
          partsPanel(run));
        return notifyPanel(request,'busy',run.title||'正在保存原始分片',run.text,partsPanel(run));
      }
      if(videoId&&!tab.incognito&&(message.fresh||message.youtubeRetry))void forgetPartsResult(tabId);
      if(message.youtubeRetry)return youtubeAction(tab,request,message.youtubeRetry);
      const poll=youtubeProgress.get(tab.id);
      if(poll&&!message.fresh&&poll.expires>Date.now())return youtubeAction(tab,request,null,poll);
      youtubeProgress.delete(tab.id);
      if(videoId&&!tab.incognito&&!message.fresh)return reopenParts(tab,videoId,request);
      return sendArticle(tab,'save',false,request);
    }).catch(()=>notifyPanel(request,'error','无法完成收藏 · 请刷新原页后重试'));
    return true;
  }
  if(sender.url?.split('#')[0]!==chrome.runtime.getURL('help.html'))return;
  (async()=>{
    if(message.retry)void flush().then(()=>chrome.runtime.sendMessage({refreshed:true}).catch(()=>{}));
    if(/^clip:[a-f0-9]{64}$/.test(message.remove)&&!running.has(message.remove)){
      const item=(await session.get(message.remove))[message.remove];
      if(item&&!running.has(message.remove)){
        const task=waiting.get(message.remove);
        if(task){
          waiting.delete(message.remove);
          task.resolve();
        }
        await session.remove(message.remove);
        await badge(item,'','收藏到 Just Fun');
      }
    }
    // Never expose the HTML or media URLs to the queue view.
    return (await queued()).map(([key,item])=>({key,busy:running.has(key),
      title:(item.position?item.position+' · ':'')+(item.clip.title||(localVideoSite(item.clip.id)?
        localVideoSite(item.clip.id)+' · '+item.clip.id.split('-').slice(1).join('-'):item.video?'视频':new URL(item.clip.url).hostname)),expires:item.expires}));
  })().then(reply,()=>reply([]));
  return true;
});
