// Only the clicked page is read. No background requests to X, page hooks,
// account storage, feed exports or sign-in data are needed.
function jfXPage(value){
  const url=new URL(value);
  if(!/^https:\/\/(?:(?:www|mobile)\.)?(?:x|twitter)\.com$/.test(url.origin)||
     url.username||url.password)return null;
  const post=/^\/(?:\w{1,15}|i\/web)\/status\/(\d{1,24})(?:\/(?:video|photo)\/\d+)?\/?$/.exec(url.pathname);
  return {id:post?.[1]};
}

// Serialized by chrome.scripting into MAIN on a user gesture. Project
// just the selected post's caption, public author and rendition fields.
function readXPost(expectedUrl,hint=''){
  if(location.href!==expectedUrl)return {error:'changed'};
  if(!/^https:\/\/(?:(?:www|mobile)\.)?(?:x|twitter)\.com$/.test(location.origin)||
     /^\/(?:messages|i\/chat|settings|login|compose|i\/flow)(?:\/|$)/.test(location.pathname))
    return {error:'unsupported'};
  if(!getSelection()?.isCollapsed)return {error:'selection'};
  function post(value){
    if(!value)return;
    try{
      const u=new URL(value,location.href);
      if(!/^https:\/\/(?:(?:www|mobile)\.)?(?:x|twitter)\.com$/.test(u.origin))return;
      const m=/^\/(\w{1,15}|i\/web)\/status\/(\d{1,24})(?:\/(?:photo|video)\/\d+)?\/?$/.exec(u.pathname);
      if(m)return {id:m[2],handle:m[1]==='i/web'?'i':m[1]};
    }catch{}
  }
  function visible(el){
    const r=el.getBoundingClientRect();
    return r.width>0&&r.height>0&&r.bottom>0&&r.right>0&&r.top<innerHeight&&r.left<innerWidth&&
      !el.closest('[hidden],[inert],[aria-hidden="true"]')&&getComputedStyle(el).visibility==='visible';
  }
  const detail=post(location.href),linked=post(hint),expected=detail||linked;
  if(detail&&linked&&detail.id!==linked.id)return {error:'changed'};
  if(document.querySelector('[data-testid="LoginForm_Login_Button"],[data-testid="sheetDialog"] input[autocomplete="username"]'))
    return {error:'restricted'};
  const candidates=[];
  for(const article of document.querySelectorAll('article[data-testid="tweet"]')){
    if(!visible(article))continue;
    // The post's own timestamp precedes quotes. Analytics is also a
    // permalink on detail views where the timestamp isn't an anchor.
    const inside=el=>el.closest('article')===article&&!el.closest('[data-testid="quoteTweet"]');
    const links=[...article.querySelectorAll('a[href*="/status/"]')].filter(inside);
    const time=links.find(a=>a.querySelector('time')&&!a.closest('div[role="link"]'));
    const analytics=links.find(a=>a.pathname.endsWith('/analytics'));
    const bound=post(time?.href)||post(analytics?.href.replace(/\/analytics\b/,''))||
      post(links.find(a=>!a.closest('div[role="link"]'))?.href);
    if(!bound||expected&&bound.id!==expected.id)continue;
    function own(el){
      if(!inside(el))return false;
      for(let p=el.parentElement;p&&p!==article;p=p.parentElement){
        if(!p.matches('[role="link"]'))continue;
        const other=post(p.querySelector('time')?.closest('a')?.href);
        if(other&&other.id!==bound.id)return false;
      }
      return true;
    }
    const videos=[...article.querySelectorAll('video')].filter(own);
    const players=[...article.querySelectorAll('[data-testid="videoPlayer"],[data-testid="videoComponent"]')].filter(own);
    if(!expected&&![...videos,...players].some(visible))continue;
    candidates.push({article,videos,players,bound});
  }
  let choices=candidates;
  if(hint&&!linked)choices=choices.filter(c=>c.videos.some(v=>v.currentSrc===hint||v.src===hint));
  if(choices.length>1){
    const playing=choices.filter(c=>c.videos.some(v=>visible(v)&&!v.paused&&!v.ended));
    if(playing.length===1)choices=playing;
  }
  if(choices.length!==1)return {error:'video'};
  const {article,videos,players,bound}=choices[0];
  if(article.matches('[data-private="true"],[data-allow-download="false"]')||
     article.querySelector('[data-testid="icon-lock"],[data-testid="protectedAccount"],[data-drm="true"],[data-allow-download="false"]'))
    return {error:'restricted'};

  const text=s=>typeof s==='string'?s.slice(0,1024):'';
  const restricted=o=>o&&(o.protected===true||o.is_private||o.isPrivate||o.withheld_copyright||
    o.exclusive_tweet_results||o.exclusiveTweetResults||o.trusted_friends_info_result||
    o.allow_download_status?.allow_download===false||o.allow_download===false||
    o.is_drm||o.drm||o.encrypted||o.requires_auth||
    o.ext_media_availability?.status&&o.ext_media_availability.status!=='Available');
  let title='',author='',blocked=false,mismatch=false,matched=false;
  const media=new Map();
  function add(item){
    if(item?.type!=='video')return;
    if(restricted(item)||restricted(item.video_info)){blocked=true;return;}
    const id=text(item.id_str)||text(item.media_key).split('_').pop()||text(item.id);
    if(!/^\d{1,24}$/.test(id)||media.size>=4&&!media.has(id))return;
    if(!media.has(id))media.set(id,[]);
    const variants=item.video_info?.variants??item.variants;
    if(!Array.isArray(variants))return;
    const rows=media.get(id);
    for(const v of variants.slice(0,32)){
      if(!v)continue;
      if(rows.length>=32)break;
      if(restricted(v)){blocked=true;return;}
      if((v.content_type??v.contentType??'video/mp4')!=='video/mp4')continue;
      const url=typeof v.url==='string'&&v.url.length<=4096?v.url:'';
      if(!rows.some(row=>row.url===url))rows.push({url,width:Number(v.width)||0,height:Number(v.height)||0,
        bitrate:Number(v.bitrate??v.bit_rate)||0});
    }
  }
  function inspect(value){
    if(!value)return;
    const tweet=value.tweet||value;
    const t=tweet.legacy||tweet;
    const id=tweet.rest_id||t.id_str||tweet.id;
    if(!id)return;
    if(id!==bound.id){mismatch=true;return;}
    matched=true;
    const user=tweet.core?.user_results?.result||tweet.user||t.user;
    if([value,tweet,t,user,user?.legacy,user?.privacy].some(restricted)){blocked=true;return;}
    const profile=user?.core||user?.legacy||user;
    author||=text(profile?.name);
    title||=text(tweet.note_tweet?.note_tweet_results?.result?.text||t.full_text||t.text);
    const items=t.extended_entities?.media||t.entities?.media||t.mediaDetails||t.media;
    if(Array.isArray(items))for(const item of items.slice(0,4))add(item);
  }
  // Inspect only known tweet props along the selected player's React
  // ancestry. Never walk the Redux store, sibling posts or quoted results.
  const seen=new Set();
  function props(p,depth=0){
    if(!p||typeof p!=='object'||seen.has(p)||seen.size>=180||depth>4)return;
    seen.add(p);
    inspect(p.tweet);
    inspect(p.tweetResult?.result||p.tweet_results?.result);
    if(p.rest_id&&p.legacy||p.id_str&&p.extended_entities)inspect(p);
    if(p.tweetId&&p.media)inspect({id_str:p.tweetId,user:p.user,media:Array.isArray(p.media)?p.media:[p.media]});
    const children=Array.isArray(p.children)?p.children.slice(0,6):[p.children];
    for(const child of children)if(child?.props)props(child.props,depth+1);
  }
  for(const node of [article,...players,...videos].slice(0,12)){
    for(const key of Object.keys(node)){
      if(key.startsWith('__reactProps$'))props(node[key]);
      if(!key.startsWith('__reactFiber$'))continue;
      let fiber=node[key];
      for(let i=0;fiber&&i<32;i++,fiber=fiber.return)props(fiber.memoizedProps);
    }
  }
  if(blocked)return {error:'restricted'};
  if(mismatch&&!matched)return {error:'changed'};
  const declared=new Set(media.keys());
  for(const video of videos){
    // A blob URL is not a file. Only use the decoder's dimensions for
    // the active, direct MP4. Never assign CSS dimensions to a source.
    const poster=/^https:\/\/pbs\.twimg\.com\/(?:ext_tw_video|amplify_video)_thumb\/(\d+)\//.exec(video.poster)?.[1];
    const current=video.currentSrc||video.src;
    for(const url of [current,...[...video.querySelectorAll('source[src]')].map(s=>s.src)].slice(0,10)){
      const id=/^https:\/\/video\.twimg\.com\/(?:ext_tw_video|amplify_video)\/(\d+)\//.exec(url)?.[1];
      if(!id||!url.includes('.mp4')||poster&&id!==poster)continue;
      if(declared.size?!declared.has(id):!poster)continue;
      add({id_str:id,type:'video',variants:[{url,width:url===current?video.videoWidth:0,height:url===current?video.videoHeight:0}]});
    }
  }
  if(!media.size)return {error:videos.length||players.length?'quality':'video'};
  return {...bound,title:title||text(article.querySelector('[data-testid="tweetText"]')?.innerText),
    author:author||text(article.querySelector('[data-testid="User-Name"]')?.innerText).split('\n')[0],
    media:[...media].map(([id,variants])=>({id,variants}))};
}

// Validate again outside the page world before sending anything to the
// local app or the in-memory outbox. Each attachment has a distinct key.
function jfXClips(expectedUrl,data){
  const page=jfXPage(expectedUrl);
  if(data?.error)return {error:data.error};
  const valid=id=>typeof id==='string'&&/^\d{1,24}$/.test(id);
  if(!page||!valid(data?.id)||page.id&&page.id!==data.id||!/^\w{1,15}$/.test(data.handle)||
    !Array.isArray(data.media)||!data.media.length||data.media.length>4)return {error:'changed'};
  const clean=s=>typeof s==='string'?s.slice(0,1024).replace(/(?:https?:\/\/|www\.)\S+/gi,'')
    .replace(/\s+/g,' ').trim():'';
  const author=clean(data.author).slice(0,40)||'@'+data.handle;
  const title=clean(data.title).slice(0,268)||'X 视频';
  const url='https://x.com/'+data.handle+'/status/'+data.id;
  const clips=[];
  const seen=new Set();
  for(const m of data.media){
    if(!valid(m?.id)||seen.has(m.id)||!Array.isArray(m.variants)||m.variants.length>32)return {error:'changed'};
    seen.add(m.id);
    let best;
    const urls=new Set();
    for(const v of m.variants){
      if(!v||typeof v.url!=='string'||v.url.length>4096)continue;
      let u;
      try{u=new URL(v.url);}catch{}
      const path=u?.pathname.match(/^\/(?:ext_tw_video|amplify_video)\/(\d{1,24})\/(?:pu\/)?vid\/(?:[a-zA-Z][\w.-]{0,31}\/)?(?:(\d{1,5})x(\d{1,5})\/)?[\w.-]+\.mp4$/i);
      const size=n=>Number.isInteger(n)&&n>0&&n<=16384?n:0;
      const width=size(Number(path?.[2]))||size(v.width),height=size(Number(path?.[3]))||size(v.height);
      const bitrate=Number.isFinite(v.bitrate)&&v.bitrate>0?v.bitrate:0;
      const edge=Math.min(width,height),pixels=width*height;
      const order=best?(edge-best.edge||pixels-best.pixels||bitrate-best.bitrate):1;
      if(order<0)continue;
      if(order>0){best={edge,pixels,width,height,bitrate};urls.clear();}
      if(!path||path[1]!==m.id||u.origin!=='https://video.twimg.com'||u.username||u.password||u.hash||
        [...u.searchParams.keys()].some(k=>/token|cookie|password|secret|credential|session|signature|authorization|^sig$|^auth$/i.test(k)))continue;
      urls.add(u.href);
    }
    if(!urls.size)continue;
    const {width,height,bitrate}=best;
    clips.push({id:'x-'+data.id+'-'+m.id,url,author,title,urls:[...urls].slice(0,6),width,height,bitrate});
  }
  return clips.length?{clips,total:data.media.length}:{error:'quality'};
}
