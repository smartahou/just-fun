// Only the clicked page is read. No background requests to X, page hooks,
// account storage, feed exports or sign-in data are needed.
function jfXPage(value){
  const url=new URL(value);
  if(url.origin==='https://platform.twitter.com'&&url.pathname==='/embed/Tweet.html'&&!url.username&&!url.password){
    const ids=url.searchParams.getAll('id');
    return ids.length===1&&/^\d{1,24}$/.test(ids[0])?{id:ids[0],embed:true}:null;
  }
  if(!/^https:\/\/(?:(?:www|mobile)\.)?(?:x|twitter)\.com$/.test(url.origin)||
     url.username||url.password)return null;
  const post=/^\/(?:\w{1,15}|i\/web)\/status\/(\d{1,24})(?:\/(?:video|photo)\/\d+)?\/?$/.exec(url.pathname);
  return {id:post?.[1]};
}

// Serialized by chrome.scripting into MAIN on a user gesture. Project
// just the selected post's caption, public author and rendition fields.
function readXPost(expectedUrl,hint=''){
  if(location.href!==expectedUrl)return {error:'changed'};
  const embed=location.origin==='https://platform.twitter.com'&&location.pathname==='/embed/Tweet.html';
  const ids=new URL(expectedUrl).searchParams.getAll('id');
  if(embed?(ids.length!==1||!/^\d{1,24}$/.test(ids[0])):
     !/^https:\/\/(?:(?:www|mobile)\.)?(?:x|twitter)\.com$/.test(location.origin)||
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
  const detail=embed?{id:ids[0],handle:'i'}:post(location.href),linked=post(hint),expected=detail||linked;
  if(detail&&linked&&detail.id!==linked.id)return {error:'changed'};
  if(document.querySelector('[data-testid="LoginForm_Login_Button"],[data-testid="sheetDialog"] input[autocomplete="username"]'))
    return {error:'restricted'};
  // A detail card may have no permalink of its own. Inspect only known
  // post props on the card and its players, never the whole document state.
  function visitProps(nodes,visit,environments){
    const seen=new Set(),fibers=new Set();
    const localDepth=160,limit=environments?800:localDepth;
    function provider(p){
      if(!environments||!p||environments.size>=4)return;
      for(const env of [p,p.value,p.environment,p.value?.environment]){
        if(typeof env?.getStore==='function')environments.add(env);
        if(environments.size>=4)break;
      }
    }
    function walk(p,depth=0){
      if(!p||typeof p!=='object'||seen.has(p)||depth>4||(depth>0&&seen.size>=500))return;
      seen.add(p);
      provider(p);
      const result=p.tweetResult?.result||p.tweet_results?.result;
      const postFields=(p.rest_id||p.id_str)&&(p.legacy||p.extended_entities||p.media_entities2||p.mediaDetails);
      visit(p,p.tweet||result||(postFields?p:null));
      const children=Array.isArray(p.children)?p.children.slice(0,6):[p.children];
      for(const child of children)if(child?.props)walk(child.props,depth+1);
    }
    for(const node of nodes.slice(0,12)){
      for(const key of Object.keys(node)){
        if(key.startsWith('__reactProps$'))walk(node[key]);
        if(!key.startsWith('__reactFiber$'))continue;
        let f=node[key];
        // The app-level Relay provider can sit far above the post. Keep
        // looking for it independently of the local child/props budget.
        for(let i=0;f&&i<limit&&!fibers.has(f);i++,f=f.return){
          fibers.add(f);
          if(i<localDepth)walk(f.memoizedProps);
          else provider(f.memoizedProps);
        }
      }
    }
  }
  const postRoot='article,[role="article"],[data-testid="tweet"]';
  const quote='[data-testid="quoteTweet"],[data-slot="embedded-tweet-frame"]';
  const candidates=[];
  for(const article of document.querySelectorAll(postRoot)){
    if(!visible(article)||article.closest(quote)||article.parentElement?.closest(postRoot))continue;
    const inside=el=>el.closest(postRoot)===article&&!el.closest(quote);
    const wrapper=post(article.closest('[data-href*="/status/"]')?.getAttribute('data-href'));
    const links=[...article.querySelectorAll('a[href*="/status/"]')].filter(a=>
      inside(a)&&!a.closest('[data-testid="tweetText"],.whitespace-pre-wrap')&&!article.contains(a.closest('div[role="link"]')));
    const time=links.find(a=>a.querySelector('time'));
    const analytics=links.find(a=>a.pathname.endsWith('/analytics'));
    const permalink=links.find(a=>a.getAttribute('aria-hidden')==='true');
    let bound=wrapper||post(time?.href)||post(analytics?.href.replace(/\/analytics\b/,''))||post(permalink?.href);
    if(!bound&&detail){
      // A body link, quote or reply is not evidence about this card.
      // Accept an unlinked card only if its local data names this exact ID.
      const players=[...article.querySelectorAll('video,[data-testid="videoPlayer"],[data-testid="videoComponent"]')].filter(inside);
      visitProps([article,...players],(p,result)=>{
        const tweet=result?.tweet||result;
        const id=tweet?.rest_id||tweet?.legacy?.id_str||tweet?.id_str||tweet?.id||p.tweetId;
        if(id===detail.id)bound=detail;
      });
    }
    if(!bound||expected&&bound.id!==expected.id)continue;
    function own(el){
      if(!inside(el))return false;
      for(let p=el.parentElement;p&&p!==article;p=p.parentElement){
        if(!p.matches('[role="link"]'))continue;
        const other=post(p.getAttribute('data-href'))||post(p.querySelector('time')?.closest('a')?.href);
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
  const numeric=s=>typeof s==='string'&&/^\d{1,24}$/.test(s);
  const posterId=s=>/^https:\/\/pbs\.twimg\.com\/(?:ext_tw_video|amplify_video)_thumb\/(\d{1,24})\//.exec(text(s))?.[1];
  const videoId=s=>/^https:\/\/video\.twimg\.com\/(?:ext_tw_video|amplify_video)\/(\d{1,24})\//.exec(text(s))?.[1];
  let title='',author='',blocked=false,mismatch=false,matched=false;
  const media=new Map();
  // Relay stores references rather than nested objects. Only dereference
  // named fields of the requested post; never enumerate the record source.
  const relayKey=btoa('Tweet:'+bound.id);
  function fields(source){
    const one=o=>source&&typeof o?.__ref==='string'?source.get(o.__ref):o;
    function list(link,max){
      link=one(link);
      if(source&&Array.isArray(link?.__refs))return link.__refs.slice(0,max).map(k=>source.get(k));
      return Array.isArray(link)?link.slice(0,max).map(one):[];
    }
    function restricted(o){
      const status=one(o?.ext_media_availability)?.status;
      return o&&(o.protected===true||o.is_private||o.isPrivate||o.withheld_copyright||
        o.exclusive_tweet_results||o.exclusiveTweetResults||o.trusted_friends_info_result||
        one(o.allow_download_status)?.allow_download===false||o.allow_download===false||
        o.is_drm||o.drm||o.encrypted||o.requires_auth||status&&status!=='Available');
    }
    function add(item){
      const info=one(item?.video_info)||one(item?.videoInfo);
      if(!item||item.type==='animated_gif'||item.type==='photo'||(!info&&item.type!=='video'&&!item.variants))return;
      if(restricted(item)||restricted(info)){blocked=true;return;}
      const variants=list(info?.variants??item.variants,32);
      if(variants.some(restricted)){blocked=true;return;}
      // Public embeds can omit id_str entirely. The thumbnail and the
      // independent renditions must all identify the same media object.
      const ids=new Set([item.id_str,text(item.media_key).split('_').pop(),item.id,
        posterId(item.media_url_https||item.poster),...variants.map(v=>videoId(v?.url??v?.src))].filter(numeric));
      if(ids.size!==1)return;
      const [id]=ids;
      if(media.size>=4&&!media.has(id))return;
      if(!media.has(id))media.set(id,[]);
      const rows=media.get(id);
      for(const v of variants){
        if(!v||rows.length>=32||(v.content_type??v.contentType??'video/mp4')!=='video/mp4')continue;
        const raw=v.url??v.src;
        const url=typeof raw==='string'&&raw.length<=4096?raw:'';
        if(!rows.some(row=>row.url===url))rows.push({url,width:Number(v.width)||0,height:Number(v.height)||0,
          bitrate:Number(v.bitrate??v.bit_rate??v.bitRate)||0});
      }
    }
    function inspect(value){
      if(!value)return;
      const tweet=one(value.tweet)||value;
      const t=one(tweet.legacy)||tweet;
      // A Relay record can omit the decimal ID. Only the exact opaque
      // key requested for this post may substitute for a missing ID.
      const key=tweet.id||(source&&tweet.__id);
      const id=tweet.rest_id||t.id_str||(source&&key===relayKey?bound.id:key);
      if(!id)return;
      if(id!==bound.id){mismatch=true;return;}
      matched=true;
      const results=one(one(tweet.core)?.user_results);
      const user=one(results?.result??tweet.user??t.user);
      const legacy=one(user?.legacy),profile=one(user?.core)||legacy||user;
      if([value,tweet,t,user,legacy,one(user?.privacy)].some(restricted)){blocked=true;return;}
      if(bound.handle==='i'&&/^\w{1,15}$/.test(profile?.screen_name||''))bound.handle=profile.screen_name;
      author||=text(profile?.name);
      title||=text(tweet.note_tweet?.note_tweet_results?.result?.text||one(tweet.details)?.full_text||t.full_text||t.text);
      for(const link of [tweet.media_entities2,one(t.extended_entities)?.media,t.mediaDetails,t.media,one(t.entities)?.media]){
        for(const item of list(link,4))add(item);
      }
    }
    return {inspect,add};
  }
  const direct=fields(),environments=new Set();
  visitProps([article,...players,...videos],(p,result)=>{
    direct.inspect(result);
    if(p.tweetId===bound.id){
      const items=p.mediaItems??p.media??p.video??p.source;
      if(items)direct.inspect({id_str:p.tweetId,user:p.user,media:Array.isArray(items)?items:[items]});
    }else if(numeric(p.tweetId)&&(p.media||p.video||p.mediaItems))mismatch=true;
  },environments);
  for(const env of environments){
    try{
      const source=env.getStore().getSource();
      const record=source.get(relayKey);
      if(record)fields(source).inspect(record);
    }catch{} // Other React providers need not implement Relay.
  }
  if(blocked)return {error:'restricted'};
  if(mismatch&&!matched)return {error:'changed'};
  const declared=new Set(media.keys());
  for(const video of videos){
    // A blob URL is not a file. Only use the decoder's dimensions for
    // the active, direct MP4. Never assign CSS dimensions to a source.
    const poster=posterId(video.poster);
    const current=video.currentSrc||video.src;
    for(const url of [current,...[...video.querySelectorAll('source[src]')].map(s=>s.src)].slice(0,10)){
      const id=videoId(url);
      if(!id||!url.includes('.mp4')||poster&&id!==poster)continue;
      if(declared.size?!declared.has(id):!poster)continue;
      direct.add({id_str:id,type:'video',variants:[{url,width:url===current?video.videoWidth:0,height:url===current?video.videoHeight:0}]});
    }
  }
  if(!media.size)return {error:videos.length||players.length?'quality':'video'};
  return {...bound,title:title||text(article.querySelector('[data-testid="tweetText"],div[dir="auto"].whitespace-pre-wrap')?.innerText),
    author:author||text(article.querySelector('[data-testid="User-Name"],.x-middot-group a')?.innerText).split('\n')[0],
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
