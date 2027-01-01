'use strict';
// Exercise the real MV3 worker with a controllable browser, receiver and network.
// The platform-specific DOM reader and full ZIP are covered in the browser tests.
const assert = require('node:assert/strict');
const {webcrypto} = require('node:crypto');
const {readFileSync} = require('node:fs');
const vm = require('node:vm');
const workerSource = ['douyin.js','x.js','youtube.js','youtube-parts.js','bilibili.js','clipper.js'].map(name=>
  readFileSync(require.resolve('../extensions/web-clipper/'+name),'utf8')).join('\n');
const local={id:100,windowId:1,url:'http://localhost:3456/',status:'complete'};
async function until(test){
  for(let i=0;i<150&&!test();i++)await new Promise(resolve=>setTimeout(resolve,4));
  assert(test(),'expected worker progress');
}
function setup(){
  const events={addListener(){}},state={},labels={},titles={},pages={},store={},submitted=[],complete=new Set();
  const menus=new Map(),installed={addListener(fn){this.install=fn;}},menu={addListener(fn){this.click=fn;}};
  let statusGate=Promise.resolve();
  const chrome={
    storage:{session:{
      get:async key=>structuredClone(key?{[key]:store[key]}:store),
      set:async values=>{state.writes=(state.writes||0)+1;Object.assign(store,structuredClone(values));},
      remove:async key=>{delete store[key];},getBytesInUse:async()=>0
    }},
    runtime:{onInstalled:installed,onMessage:events,getURL:path=>'chrome-extension://test/'+path},contextMenus:{
      onClicked:menu,removeAll(done){menus.clear();done();},create(row){menus.set(row.id,row);}
    },
    action:{onClicked:events,setBadgeText:async({tabId,text})=>{labels[tabId]=text;},
      setBadgeBackgroundColor:async()=>{},setTitle:async({tabId,title})=>{titles[tabId]=title;}},
    alarms:{onAlarm:events,get:async()=>true},
    tabs:{onRemoved:events,onUpdated:events,query:async()=>state.online?[{...local,incognito:!!state.privateReader}]:[],
      get:async id=>pages[id],create:async({url})=>{state.openedHelp=url;}},
    scripting:{executeScript:async({target:{tabId,documentIds},world,func,args})=>{
      const answer=result=>[{result,documentId:'doc'+tabId}];
      if(func.name==='readXPost'){
        assert.equal(world,'MAIN');
        state.hint=args[1];
        return answer({handle:'river',id:'124',media:['55','56','57'].map(id=>({id,variants:[
          {url:'https://video.twimg.com/ext_tw_video/'+id+'/pu/vid/960x540/test.mp4'}
        ]}))});
      }
      if(func.name==='readDouyinPlayer'){
        assert.equal(world,'MAIN');
        return answer(null);
      }
      if(func.name==='readDouyin'){
        assert.equal(documentIds?.[0],'doc'+tabId);
        const id=pages[tabId].work;
        return answer({clip:{id,url:'https://www.douyin.com/video/'+id,title:'合成视频 '+id,bitrate:9180000,...state.size}});
      }
      if(func.name==='readArticle')return answer({clip:{url:pages[tabId].url,html:'<article>test</article>'}});
      assert.equal(tabId,local.id);
      const [,action,,body]=args;
      if(action==='probe')return answer({quick:true});
      if(action==='clip-status'){
        state.started=true;await statusGate;
        return answer({ok:true,library:(state.library||'a').repeat(24),xVideo:state.xVideo,
          youtube:state.youtube,bilibili:state.bilibili});
      }
      if(action==='clip-lookup'){
        if(body.id?.startsWith('x-')){
          assert.deepEqual(Object.keys(body).sort(),['id','kind']);
          state.xChecks=(state.xChecks||0)+1;
          if(state.oldApp)return answer({status:400,error:'抖音作品编号无效'});
        }
        return answer({ok:true,existing:!!state.existing});
      }
      if(action==='import-web'){submitted.push('article');return answer({ok:true,id:'b'.repeat(16)});}
      if(action==='saved')return answer({ok:true});
      if(action==='clip-video'){
        if(state.oldApp&&body.id.startsWith('x-')){
          state.rejected=(state.rejected||0)+1;
          return answer({status:400,error:'抖音作品编号无效'});
        }
        if(state.busy)return answer({status:429});
        (state.widths??=[]).push(body.width);
        submitted.push(body.id);
        return answer({ok:true,job:body.id});
      }
      if(action.startsWith('clip-video?job=')){
        const id=action.split('=')[1];
        return answer({ok:true,stage:complete.has(id)?'done':'downloading',bytes:1,total:2});
      }
      throw Error('unexpected '+action);
    }}
  };
  const worker=vm.createContext({chrome,URL,crypto:webcrypto,TextEncoder,importScripts(){},setTimeout:fn=>setTimeout(fn,5)});
  vm.runInContext(workerSource,worker);
  function collect(tabId,work){
    const url=work?'https://www.douyin.com/recommend':'https://article.test/story';
    const tab=pages[tabId]={id:tabId,url,work};
    return worker.sendArticle({...tab},'save');
  }
  installed.install();
  return {worker,state,submitted,pages,labels,titles,complete,collect,menus,menu,pause:()=>{statusGate=new Promise(r=>{state.resume=r;});}};
}
async function bilibiliMenu(){
  const {worker,menu,menus,pages,state,complete,submitted,labels,titles}=setup();
  const work='BV1dK4y1w7aK',url='https://www.bilibili.com/video/'+work+'/';
  const parse=worker.jfBiliPage,id='bili-'+work+'-p2';
  for(const link of [url+'?p=2&share_source=private&t=12',url.replace('www.','m.').slice(0,-1)+'?p=2',
    'https://player.bilibili.com/player.html?bvid='+work+'&page=2']){
    assert.deepEqual({...parse(link)},{id,url:url+'?p=2'});
  }
  assert.equal(parse(url+'?p=1').url,url);
  assert.equal(parse(url.replace(work,'AV1234')).id,'bili-av1234-p1');
  for(const link of [url+'?p=0',url+'?p=',url+'?p=-1',url+'?p=2&p=3',url+'?p=2&page=1',
    url+'?p=99999',url+'other',url.replace('com','com.fake'),url.replace('www','test@www'),
    url.replace('https','http'),url.replace(work,work+'a'),'https://live.bilibili.com/123',
    'https://player.bilibili.com/player.html?bvid='+work+'&cid=678'])assert(!parse(link)?.id,link);
  assert.equal(parse('https://www.bilibili.com/read/cv123'),null);
  assert(menus.get('bilibili').contexts.includes('link'));
  const tab=pages[1]={id:1,incognito:true,url};
  const click=linkUrl=>menu.click({menuItemId:'bilibili',linkUrl},tab);
  state.online=true;
  await click(url);
  assert.match(titles[1],/重启 Just Fun.*B 站/);
  state.bilibili=true;
  await click('https://example.org/');
  assert.equal(labels[1],'!');
  complete.add(id);
  await click(url+'?p=2');
  assert.deepEqual(submitted,[id]);
  assert.equal(state.writes,undefined);
  state.online=false;tab.incognito=false;
  await click(url);await click(url+'?p=1');await click(url+'?p=2');
  assert.deepEqual([...(await worker.queued())].map(([,row])=>row.clip.id).sort(),['bili-'+work+'-p1',id]);
}
function youtubePlayer(){
  const {worker}=setup(),id='Jf_a-Z12345';
  const base='https://r1-example.googlevideo.com/videoplayback?id=demo&itag=';
  const clip={url:base+'18',width:320,height:180,combined:true,mime:'video/mp4'};
  const picture={...clip,url:base+'137',width:1920,height:1080,combined:false};
  const sound={url:base+'140',mime:'audio/mp4',primary:true,bitrate:128000};
  const choose=(...sources)=>worker.jfYouTubeStreams({id,duration:60,sources},id);
  assert(!choose(picture));
  assert(!choose(picture,{...sound,url:sound.url.replace('demo','other')}));
  assert.equal(choose(clip,picture,sound).video,picture.url);
  assert.equal(choose(picture,sound,{...sound,url:base+'141',primary:false,bitrate:256000}).audio,sound.url);
  for(const url of [picture.url+'&range=0-9',picture.url+'&dur=2',picture.url+'&sq=1',
      picture.url+'&sabr=1',picture.url+'&expire=5',picture.url.replace('googlevideo.com','googlevideo.com.invalid'),
      picture.url.replace('https:','http:'),picture.url+'&itag=18',picture.url+'&mime=audio/mp4','blob:https://example.com/id'])
    assert.equal(choose({...picture,url},clip,sound).video,clip.url);

  const page=worker.location={href:'https://www.youtube.com/watch?v='+id};
  const video={currentSrc:clip.url,videoWidth:320,videoHeight:180};
  const response={videoDetails:{videoId:id,lengthSeconds:'60'},playabilityStatus:{status:'OK'},streamingData:{}};
  const root={querySelector:()=>video,classList:{contains:()=>false},getVideoData:()=>({video_id:id}),
    getPlayerResponse:()=>response};
  worker.document={querySelector:()=>null,getElementById:()=>root};
  const read=()=>worker.jfReadYouTubePlayer(page.href,id);
  assert.equal(choose(...read().sources).video,clip.url);
  assert(!worker.jfReadYouTubePlayer(page.href+'&other',id));
  for(const key of ['isPrivate','isLive','isMembersOnly','isPaid','isRental','isUpcoming']){
    response.videoDetails[key]=true;
    assert(!read());
    delete response.videoDetails[key];
  }
  video.currentSrc='blob:https://www.youtube.com/opaque';
  response.streamingData={serverAbrStreamingUrl:'PRIVATE',formats:[{...clip,itag:18,mimeType:'video/mp4'}],
    adaptiveFormats:[{width:1920,height:1080,itag:137,mimeType:'video/mp4'}]};
  const initial=worker.ytInitialPlayerResponse={...response,videoDetails:{...response.videoDetails},
    streamingData:{adaptiveFormats:[{...picture,mimeType:picture.mime,itag:137},
      {...sound,mimeType:sound.mime,itag:140}]}};
  assert.equal(choose(...read().sources).video,picture.url);
  assert.equal(worker.jfYouTubeQuality(read(),choose(...read().sources)),'');
  for(const change of [{videoId:'other'},{lengthSeconds:61},{isPrivate:true}]){
    initial.videoDetails={...response.videoDetails,...change};
    const data=read(),plan=choose(...data.sources);
    assert.equal(plan.video,clip.url);
    assert.equal(worker.jfYouTubeQuality(data,plan),'1080p 仅播放流');
    assert(!JSON.stringify(data).includes('PRIVATE'));
  }
  initial.videoDetails={...response.videoDetails};
  initial.streamingData.drmFamilies=['test'];
  assert.equal(choose(...read().sources).video,clip.url);
  delete initial.streamingData.drmFamilies;
  response.playabilityStatus={status:'LOGIN_REQUIRED'};
  assert(!read());
  response.playabilityStatus={status:'OK'};
  const sources=[picture,{...picture,url:base+'138&clen=bad'},{...picture,url:base+'139&clen=5&clen=5'},
    {...picture,url:base+'144&clen=9000000000'},{...picture,url:base+'145&mime=video/mp4&mime=video/mp4'},
    {...picture,url:base+'136'},sound,{...sound,url:base+'141',language:'other'},
    {...sound,url:base+'142',primary:false},{...sound,url:base+'143',bitrate:96000}];
  const plan=worker.jfYouTubeStreams({id,duration:60,sources},id,true);
  assert.deepEqual([...plan.videoAlternates],[base+'136']);
  assert.deepEqual([...plan.audioAlternates],[base+'143']);
  assert(!choose(...sources).videoAlternates);
  video.mediaKeys={};
  assert(!read());
  delete video.mediaKeys;
  root.classList.contains=name=>name==='ad-showing';
  assert(!read());
}
async function youtubeMenu(){
  const {worker,menu,menus,pages,state,complete,submitted,labels,titles}=setup();
  const id='Jf_a-Z12345',url='https://www.youtube.com/watch?v='+id;
  for(const link of [url+'&list=xyz&t=1','https://youtu.be/'+id+'?si=private',
    'https://m.youtube.com/shorts/'+id,'https://www.youtube-nocookie.com/embed/'+id,
    'https://youtube.com/live/'+id]){
    assert.deepEqual({...worker.jfYouTubePage(link)},{id:'yt-'+id,url});
  }
  for(const link of [url+'&v='+id,url+'Z',url.slice(0,-1),url.replace('com','com.example'),
    url.replace('https','http'),url.replace('www','u@www'),url.replace('com','com:8888'),
    'https://youtube.com/playlist?list='+id])assert(!worker.jfYouTubePage(link)?.id);
  assert(menus.get('youtube').contexts.includes('link'));
  assert(menus.get('youtube-check').contexts.includes('action'));
  assert(menus.get('youtube-parts')?.contexts.includes('action'),'missing explicit segmented download');
  const tab=pages[1]={id:1,incognito:true,url:'https://www.youtube.com/watch?v=other123456'};
  const click=linkUrl=>menu.click({menuItemId:'youtube',linkUrl},tab);
  state.online=true;
  await click(url);
  assert.match(titles[1],/更新并重启/);
  state.youtube=true;
  await click('https://www.youtube.com/@demo');
  assert.equal(labels[1],'!');
  complete.add('yt-'+id);
  await click('https://youtu.be/'+id);
  assert.equal(labels[1],'✓');
  assert.deepEqual(submitted,['yt-'+id]);
  assert.equal(state.writes,undefined);
  tab.incognito=false;
  complete.clear();
  const pending=click(url);
  try{
    await until(()=>submitted.length===2);
    const [[,row]]=await worker.queued();
    assert.equal(row.job,'yt-'+id);
    assert(row.expires-Date.now()>120*60000);
  }finally{
    complete.add('yt-'+id);
    await pending;
  }
  assert.equal((await worker.queued()).length,0);
}
async function incognitoMenu(){
  const {worker,menu,pages,state,complete,submitted,labels,titles,collect}=setup();
  const work='7390102030405060710';
  const tab=pages[1]={id:1,incognito:true,url:'https://www.douyin.com/jingxuan?modal_id='+work,work};
  const save=()=>menu.click({menuItemId:'douyin'},tab);
  state.online=true;complete.add(work);
  await save();
  assert.deepEqual(submitted,[work]);
  assert.equal(labels[1],'✓');
  state.existing=true;
  tab.url='https://www.douyin.com/video/'+work+'?modeFrom=';
  await save();
  assert.match(titles[1],/已收录/);
  state.existing=false;
  state.busy=true;
  await save();
  assert.equal(labels[1],'!');
  state.busy=false;
  state.online=false;
  await save();
  assert.equal(labels[1],'!');
  assert.match(titles[1],/打开.*Just Fun/);
  state.online=state.privateReader=true;
  const article=pages[2]={id:2,incognito:true,url:'https://article.test/incognito'};
  await worker.sendArticle(article);
  assert.equal(labels[2],'✓');
  assert.deepEqual(submitted,[work,'article']);
  assert.equal(state.openedHelp,undefined);
  await menu.click({menuItemId:'pending'},tab);
  assert.match(state.openedHelp,/help\.html#direct$/);
  assert.equal(state.writes,undefined,'do not put incognito data in session storage, even transiently');
  assert.equal((await worker.queued()).length,0);
  await collect(3);
  await worker.flush();
  assert.equal((await worker.queued()).length,1,'a private receiver must not drain the ordinary outbox');
  assert.deepEqual(submitted,[work,'article']);
}
async function videoMenu(){
  const {menus,menu,pages,state,complete,submitted,labels}=setup();
  const item=menus.get('douyin');
  assert(item.contexts.includes('video')&&item.contexts.includes('page'));
  assert.deepEqual([...item.documentUrlPatterns],['https://www.douyin.com/*','https://douyin.com/*']);
  const tab=pages[1]={id:1,url:'https://www.douyin.com/recommend',work:'42'};
  state.online=true;complete.add('42');
  await menu.click({menuItemId:item.id},tab);
  assert.deepEqual(submitted,['42']);
  assert.equal(labels[1],'✓');
}
async function xVideos(){
  const {worker,pages,state,labels,submitted,titles,menus,menu,complete,collect}=setup();
  const url='https://x.com/river/status/124';
  const tab=pages[1]={id:1,incognito:true,url};
  assert(menus.get('x-video').contexts.includes('video'));
  const click=()=>menu.click({menuItemId:'x-video',linkUrl:url},tab);
  await click();
  assert.equal(labels[1],'!');
  state.online=true;
  const ids=['x-124-55','x-124-56','x-124-57'];
  ids.forEach(id=>complete.add(id));
  await click();
  assert.equal(state.hint,url);
  assert.deepEqual(submitted,ids);
  assert.equal(state.writes,undefined,'private X videos must bypass the outbox');
  assert.match(titles[1],/3 个视频/);
  tab.incognito=false;
  state.online=false;
  for(let i=10;i<21;i++)await collect(i,String(i));
  await click();
  assert.equal(labels[1],'!','the last outbox slot cannot hold three videos');
  assert.equal((await worker.queued()).length,11,'reject the whole batch before queueing');
}
async function xOlderReceiver(){
  const {worker,pages,state,titles,labels,submitted,complete,collect}=setup();
  const tab=pages[1]={id:1,incognito:true,url:'https://x.com/river/status/124'};
  const click=()=>worker.sendArticle(tab);
  const ids=['x-124-55','x-124-56','x-124-57'];
  ids.forEach(id=>complete.add(id));
  state.online=state.oldApp=true;
  await click();
  assert.match(titles[1],/重启 Just Fun/);
  assert.doesNotMatch(titles[1],/抖音|待导入/);
  assert.equal(labels[1],'!');
  assert.equal(state.writes,undefined);
  assert.equal(state.rejected,undefined,'never send video URLs to a known legacy receiver');
  tab.incognito=false;
  await click();
  assert.match(titles[1],/已加入待导入.*重启 Just Fun/);
  assert.equal(labels[1],'…');
  assert.equal((await worker.queued()).length,3);
  assert.equal(state.xChecks,2,'one compatibility check per batch');
  await worker.flush();
  assert.equal((await worker.queued()).length,3,'an alarm must not drop old-server clips');
  // Legacy receivers still accept articles and Douyin videos.
  complete.add('888');
  await collect(2,'888');await collect(3);
  assert.deepEqual(submitted,['888','article']);
  state.oldApp=false;
  state.xVideo=true;
  state.library='b';
  await worker.flush();
  assert.equal((await worker.queued()).length,3,'keep the original library binding');
  state.library='a';
  await worker.flush();
  assert.equal((await worker.queued()).length,0);
  assert.deepEqual(submitted.slice(2).sort(),ids);
  assert.equal(state.xChecks,3,'new servers declare X support');
  assert.equal(labels[1],'✓');
  // A receiver can restart with an older version between status and POST.
  state.oldApp=true;
  await click();
  assert.equal(state.rejected,3);
  assert.match(titles[1],/已加入待导入.*重启 Just Fun/);
  assert.equal((await worker.queued()).length,3);
  state.oldApp=false;
  state.xVideo=undefined; // 7.248 and 7.249 accept X IDs without announcing support
  await worker.flush();
  assert.equal((await worker.queued()).length,0);
  assert.equal(state.xChecks,4);
  assert.equal(labels[1],'✓');
}
async function swipe(){
  const {state,submitted,pages,complete,collect,pause}=setup();
  state.online=true;pause();
  complete.add('1');complete.add('2');
  const saving=collect(1,'1');
  await until(()=>state.started);
  pages[1].work='2';state.resume();
  await saving;
  assert.deepEqual(submitted,['1'],'do not capture the next video while waiting for the local app');
}
async function duplicates(){
  const {state,submitted,labels,complete,collect}=setup();
  state.online=true;
  const one=collect(1,'1');
  let two;
  try{
    await until(()=>submitted.length===1);
    two=collect(2,'1');
    // The transient ellipsis may already be replaced by shared progress
    // before the next polling tick. The test owns the completion signal.
    await until(()=>labels[2]==='50%');
  }finally{
    complete.add('1');
    await Promise.all([one,two]);
  }
  assert.deepEqual(submitted,['1']);
  assert.equal(labels[1],'✓');
  assert.equal(labels[2],'✓','the second tab must not stay busy');
}
async function offlineDuplicates(){
  const {worker,state,submitted,labels,complete,collect}=setup();
  await collect(1,'1');
  await collect(2,'1');
  assert.equal((await worker.queued()).length,1);
  state.online=true;complete.add('1');
  await worker.flush();
  assert.deepEqual(submitted,['1']);
  assert.equal(labels[1],'✓');
  assert.equal(labels[2],'✓');
}
async function qualityUpgrade(){
  const {worker,state,complete,collect,titles}=setup();
  const hd={width:720,height:1280},sd={width:576,height:1024};
  state.size=hd;
  await collect(1,'11');
  state.size=sd;
  await collect(2,'11');
  state.online=true;
  complete.add('11');
  await worker.flush();
  assert.deepEqual(state.widths,[720],'a later lower tier cannot downgrade the outbox');
  const running=collect(1,'22');
  try{
    await until(()=>state.widths.length===2);
    state.size=hd;
    await collect(2,'22');
  }finally{
    complete.add('22');
    await running;
  }
  assert.deepEqual(state.widths,[720,576,720],'a lower in-flight job does not satisfy an HD request');
  assert.match(titles[2],/720×1280/);
  assert.equal((await worker.queued()).length,0);
}
async function backlog(){
  const {worker,state,submitted,complete,collect}=setup();
  for(const id of [1,2,3])await collect(id,String(id));
  await collect(4);
  state.online=true;
  const flush=worker.flush();
  let first,second;
  try{
    await until(()=>submitted.length>=3);
    first=[...submitted];
    complete.add('1');
    await until(()=>submitted.includes('3'));
    second=[...submitted];
  }finally{
    for(const id of ['1','2','3'])complete.add(id);
    await flush;
  }
  assert.equal(submitted.length,4);
  assert.deepEqual(first.sort(),['1','2','article'],'a slow video should not block the other slots');
  assert(second.includes('3'),'fill a freed slot immediately');
  assert.equal((await worker.queued()).length,0);
}
(async()=>{
  for(const test of [bilibiliMenu,youtubePlayer,youtubeMenu,incognitoMenu,videoMenu,xVideos,xOlderReceiver,swipe,duplicates,offlineDuplicates,qualityUpgrade,backlog]){
    try{await test();console.log('PASS',test.name);}
    catch(error){console.error('FAIL',test.name,error);process.exitCode=1;}
  }
})().catch(error=>{console.error(error);process.exitCode=1;});
