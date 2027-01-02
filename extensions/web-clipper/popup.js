'use strict';
const heading=document.getElementById('title'),detail=document.getElementById('detail');
const retry=document.getElementById('retry'),openWork=document.getElementById('open');
const paths={
  busy:'M21 12a9 9 0 1 1-9-9',
  saved:'m4 12 5 5L20 6',
  queued:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 7v5l3 2',
  error:'M12 5v9m0 4v.5',
  layers:'M3 7l9-4 9 4-9 4zM3 12l9 4 9-4M3 17l9 4 9-4',
  disabled:'M5 10h14a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1v-9a1 1 0 0 1 1-1zm2 0V7a5 5 0 0 1 10 0v3m-5 4v3',
  guide:'M6 20V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v15l-6-4z'
};
const direct=document.getElementById('direct');
const authorize=document.getElementById('authorize'),guide=document.getElementById('guide');
const sessionHelp=document.getElementById('sessionHelp');
const iiilab=document.getElementById('iiilab');
const parts=document.getElementById('parts'),stopParts=document.getElementById('stopParts');
const backgroundParts=document.getElementById('backgroundParts'),pauseParts=document.getElementById('pauseParts');
const partsHint=document.getElementById('partsHint'),partsMeter=document.getElementById('partsMeter');
let request,timer,sourceWindow,ticket,alternative,sourceTab,sourceId,offerParts;
async function controlParts(action){
  if(!sourceId)return;
  const button={start:parts,background:backgroundParts,pause:pauseParts,stop:stopParts}[action];
  if(button.hidden||button.disabled)return;
  button.disabled=true;
  show('busy',action==='pause'?'正在保留断点':action==='stop'?'正在停止分段保存':'正在检查原始分片','');
  try{
    const accepted=await chrome.runtime.sendMessage({capture:true,tabId:sourceTab,request,parts:action,id:sourceId});
    if(!accepted)show('error','当前视频或任务已切换','请重新打开扩展。');
  }catch{show('error','扩展连接中断','请重新打开扩展。');}
  finally{button.disabled=false;}
}
parts.onclick=()=>controlParts('start');
backgroundParts.onclick=()=>controlParts('background');
pauseParts.onclick=()=>controlParts('pause');
stopParts.onclick=()=>controlParts('stop');
iiilab.onclick=async()=>{
  const id=alternative;
  if(!id||iiilab.disabled)return;
  iiilab.disabled=true;
  try{
    const [tab]=await chrome.tabs.query({active:true,currentWindow:true});
    const page=jfYouTubePage(tab?.url);
    if(!page||page.id!==id||id!==alternative)return show('error','页面已切换','请在当前页重试。');
    // Never forward the video, tracking parameters or local job to the site.
    // The user chooses whether to paste the canonical watch URL.
    await navigator.clipboard.writeText(page.url);
    await chrome.tabs.create({windowId:tab.windowId,url:'https://youtube.iiilab.com/'});
  }catch{
    detail.textContent='请手动复制链接，前往 youtube.iiilab.com 粘贴解析。';
    detail.hidden=false;
  }finally{iiilab.disabled=false;}
};
function toggleHelp(open){
  sessionHelp.hidden=authorize.hidden=!open;
  iiilab.hidden=open||!alternative;
  partsHint.hidden=backgroundParts.hidden=parts.hidden=open||!offerParts;
  guide.setAttribute('aria-expanded',String(open));
}
guide.onclick=()=>toggleHelp(sessionHelp.hidden);
function setupAuthorization(state,work){
  ticket=state==='error'&&['file','pick','setup'].includes(work?.mode)?work:null;
  offerParts=state==='error'&&work?.parts==='offer'&&work.id===sourceId;
  if(offerParts){
    parts.querySelector('span').textContent=work.resume?'继续保存':'分段保存';
    partsHint.textContent=work.resume?'断点最多保留 24 小时，本页静音续传。':'本页静音从头加载，有断点时续传。';
  }
  alternative=state==='error'&&work?.external&&/^yt-[\w-]{11}$/.test(work.id)?work.id:null;
  guide.hidden=!ticket;
  toggleHelp(false);
  if(!ticket)return;
  const pick=ticket.mode==='pick',setup=ticket.mode==='setup';
  authorize.querySelector('span').textContent=pick?'选择授权文件':'用本机授权';
  authorize.title=pick?'选择文件，仅为此视频授权保存':'仅为此视频使用本机 YouTube 授权文件';
  const location=document.getElementById('location');
  location.hidden=pick;
  const path=document.createElement('code');
  path.textContent=(navigator.platform.startsWith('Win')?'%USERPROFILE%\\':'~/')+'JustFun-YouTube.cookies.txt';
  location.replaceChildren(setup?'将 Netscape 格式文件放在':'Netscape 授权文件',path);
}
function show(state,title,description,work,percent){
  clearTimeout(timer);
  retry.textContent='重试';
  setupAuthorization(state,work);
  const running=state==='busy'&&work?.parts==='running';
  stopParts.hidden=!running;
  pauseParts.hidden=!running||!work.pausable;
  partsMeter.hidden=!running||percent===undefined;
  if(!partsMeter.hidden)partsMeter.value=percent;
  if(state==='busy'&&work?.parts==='stopping'){
    title='正在停止分段保存';
    description='';
  }
  if(alternative&&title==='YouTube 要求验证')description='播放后重试，或到 iiiLab 粘贴链接解析。';
  if(ticket&&!description&&title==='YouTube 需要登录验证')description='请在当前页登录并播放后重试。';
  if(offerParts&&work.resume)state='queued';
  document.body.dataset.state=state;
  document.querySelector('#symbol path').setAttribute('d',offerParts?paths.layers:ticket?paths.disabled:paths[state]);
  heading.textContent=title;
  // Keep speed and ETA on a single line as the numbers change.
  detail.textContent=running?description.replace(/ · (?=\d+(?:\.\d+)? [KM]iB\/s)/,'\n'):description;
  detail.hidden=!description;
  retry.hidden=state!=='error';
  const preview=/^x-(\d{1,24})$/.exec(work||'');
  openWork.hidden=!preview&&!/^\d{1,24}$/.test(work||'');
  openWork.textContent=preview?'打开公开预览':'打开作品详情';
  openWork.onclick=()=>chrome.tabs.create({windowId:sourceWindow,url:preview?
    'https://platform.twitter.com/embed/Tweet.html?id='+preview[1]+'&dnt=true':'https://www.douyin.com/video/'+work});
  if(state==='busy'&&work?.parts!=='verify'){
    timer=setTimeout(()=>show('error','还没收到结果',direct.hidden?'请查看待导入，或确认本机 Just Fun 已打开。':'请确认本机 Just Fun 已打开后重试。'),65000);
  }
}
chrome.runtime.onMessage.addListener(message=>{
  if(!request||message.request!==request||!Object.hasOwn(paths,message.state))return;
  const [title,...parts]=message.title.split(' · ');
  const progress=/^\d+%$/.test(message.text)?' '+message.text:'';
  show(message.state,title+progress,parts.join(' · '),message.work,progress?parseInt(message.text,10):undefined);
});
async function capture(youtubeRetry,fresh){
  request=crypto.randomUUID();
  show('busy','正在识别当前页','');
  const [tab]=await chrome.tabs.query({active:true,currentWindow:true});
  sourceWindow=tab?.windowId;
  direct.hidden=!tab?.incognito;
  document.querySelector('header a').hidden=!!tab?.incognito;
  const page=tab?.url&&new URL(tab.url);
  if(!page){
    show('error','无法读取当前页','请确认扩展有权访问当前网页，再点重试。');
    return;
  }
  if(!['http:','https:'].includes(page.protocol)||['127.0.0.1','localhost'].includes(page.hostname)){
    show('guide','一键收藏到本机','打开文章、抖音、X、YouTube 或 B 站视频，再点图标。选中文字可只收藏选段。请在同一浏览器打开 Just Fun。');
    return;
  }
  const bili=jfBiliPage(tab.url),youtube=jfYouTubePage(tab.url),x=jfXPage(tab.url),video=bili||youtube||x||['www.douyin.com','douyin.com'].includes(page.hostname);
  sourceTab=tab.id;
  sourceId=youtube?.id;
  document.getElementById('kind').textContent=bili?'B 站视频':youtube?'YouTube 视频':x?'X 视频':video?'抖音视频':'网页收藏';
  show('busy',bili?'正在识别 B 站视频':youtube?'正在识别 YouTube 视频':x?'正在识别推文':video?'正在识别抖音作品':'正在提取文章或选段',video?'优先选择高分辨率':'保存到本机书架');
  if(youtubeRetry)show('busy','正在请求本机授权','YouTube');
  const started=await chrome.runtime.sendMessage({capture:true,tabId:tab.id,request,youtubeRetry,fresh});
  if(!started)show('error','无法读取当前页','请刷新网页并允许扩展访问当前页。');
}
function start(youtubeRetry,fresh=false){
  capture(youtubeRetry,fresh).catch(()=>show('error','扩展连接中断','请在扩展管理页重新加载 Just Fun。'));
}
retry.onclick=()=>start(null,true);
authorize.onclick=()=>{if(ticket)start(ticket);};
start();
