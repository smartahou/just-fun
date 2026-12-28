'use strict';
// Synthetic pages only. Re-serialize the injected function as MV3 does, so
// accidental dependencies on the worker or page globals fail in this test.
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const script=fs.readFileSync(path.join(__dirname,'../extensions/web-clipper/douyin.js'),'utf8');
const worker=vm.createContext({URL});
vm.runInContext(script,worker);
const parse=worker.jfDouyinPage;
const id='7391234567890123456',other='7391234567890123457';
const host='https://www.douyin.com',work=host+'/video/'+id;
const direct='https://v3-web.douyinvod.com/video/current.mp4?expire=123&x-signature=public-cdn';
const rate=(n,urls)=>({bit_rate:n,play_addr:{url_list:urls}});
const video=(...streams)=>({aweme_id:id,video:{bit_rate:streams,play_addr:{url_list:[direct]}}});
const sample=[JSON.stringify(video(rate(800,[direct])))];
function node(attrs={},extra={}){
  return {
    getAttribute:k=>attrs[k]??null,
    getBoundingClientRect:()=>({top:20,left:80,right:580,bottom:620,width:500,height:600}),
    querySelector:()=>null,querySelectorAll:()=>[],...extra
  };
}
function player({key,vid,active,hidden,source=direct,alternates=[],link,locked,drm,author,title}={}){
  const root=node({'data-e2e':active?'feed-active-video':'video-detail','data-aweme-id':key,'data-e2e-vid':vid},{
    hidden,
    querySelectorAll:selector=>selector.startsWith('a[')&&link?[{href:link}]:[],
    querySelector:selector=>selector.includes('user-info')&&author?{textContent:author}:
      selector.includes('video-desc')&&title?{textContent:title}:null
  });
  return node({},{
    parentElement:root,currentSrc:source,mediaKeys:drm?{}:null,
    controlsList:{contains:name=>!!locked&&name==='nodownload'},
    closest:selector=>selector.includes('feed-active-video')||selector.includes('data-aweme-id')&&key||
      selector.includes('data-e2e-vid')&&vid?root:null,
    querySelectorAll:selector=>selector==='source[src]'?alternates.map(src=>typeof src==='string'?node({},{src}):src):[]
  });
}
async function capture(url,{expected=url,videos=[player()],json=[],login=false,disabled=false,title='示例作品 - 抖音',resources=[],request,includeIdentity=false,rendered=null}={}){
  const document={
    title,body:node(),querySelector:selector=>disabled&&selector.includes('video-download')?node():null,
    querySelectorAll:selector=>{
      if(selector==='video')return videos;
      if(selector.startsWith('script'))return json.map(value=>typeof value==='string'?{type:'application/json',textContent:value}:value);
      if(selector.includes('login-mask'))return login?[node()]:[];
      return [];
    }
  };
  Object.defineProperty(document,'cookie',{get(){throw Error('Unexpected cookie access');}});
  const inject=vm.runInNewContext('('+worker.readDouyin.toString()+')',{
    URL,location:{href:url},document,innerWidth:1280,innerHeight:800,fetch:request,
    setTimeout,clearTimeout,AbortController,TextDecoder,
    performance:{getEntriesByType:kind=>kind==='resource'?resources.map(name=>({name})):[]},
    getComputedStyle:()=>({display:'block',visibility:'visible',opacity:'1'})
  });
  return JSON.parse(JSON.stringify(await inject(expected,includeIdentity,rendered)));
}
function project(workData,expected=id,feedId=''){
  const container=node(feedId?{'data-e2e':'feed-active-video','data-e2e-vid':feedId}:{},{
    closest:()=>null,querySelector:()=>node(),
    __reactFiber$test:{return:{memoizedProps:feedId?{item:workData}:{awemeInfo:workData}}}
  });
  const run=vm.runInNewContext('('+worker.readDouyinPlayer.toString()+')',{
    location:{origin:host},document:{querySelectorAll:()=>[container]},innerWidth:1280,innerHeight:800
  });
  return JSON.parse(JSON.stringify(run(expected)));
}
async function test(){
  assert.equal(parse(work+'/'),id);
  assert.equal(parse('https://douyin.com/video/'+id+'?from=search#view'),id);
  const modal=host+'/user/example?modal_id='+id+'&msToken=do-not-forward';
  assert.equal(parse(modal),id);
  assert.equal(parse(host+'/recommend'),'');
  for(const u of ['bad url','http://www.douyin.com/video/'+id,'https://user@www.douyin.com/video/'+id,
    'https://www.douyin.com.evil.test/video/'+id,'https://example.test/?modal_id='+id,
    host+':444/video/'+id,work+'/more',work+'?modal_id='+other,modal+'&modal_id='+id,host+'/?modal_id=foobar']){
    assert.equal(parse(u),'',u);
    if(u!=='bad url')assert.deepEqual(await capture(u),{error:'unsupported'});
  }
  assert.deepEqual(await capture(work,{expected:work+'/'}),{error:'changed'});
  assert.deepEqual(await capture(work,{videos:[]}),{error:'video'});
  const picked=await capture(modal,{json:sample,videos:[
    player({key:other,author:'其他作者',source:'https://douyinvod.com/not-this'}),
    player({key:id,author:' 某作者 ',title:'第一行\n 第二行'})]});
  const overlay=host+'/jingxuan?modal_id='+id;
  const behind=player({key:other,active:true});
  const front=await capture(overlay,{json:sample,videos:[behind,player({key:id})]});
  assert.equal(front.clip?.id,id,'matching modal must take priority over the still-active feed behind it');
  assert.deepEqual(await capture(overlay,{json:sample,videos:[behind,player({key:id,locked:true})]}),{error:'restricted'});
  assert.deepEqual(await capture(overlay,{json:sample,videos:[behind,player({key:id,hidden:true})]}),{error:'changed'});
  assert.deepEqual(picked,{clip:{id,url:work,urls:[direct],author:'某作者',title:'第一行 第二行',bitrate:800}});
  assert.deepEqual(await capture(work,{videos:[player({key:id,hidden:true}),player({key:other})]}),{error:'changed'});
  assert.deepEqual(await capture(work,{videos:[player(),player()]}),{error:'video'});
  assert.deepEqual(await capture(host+'/recommend',{videos:[player()]}),{error:'video'});
  const feed=await capture(host+'/',{json:sample,videos:[player({key:other}),player({active:true,link:work})]});
  assert.equal(feed.clip.url,work);
  for(const path of ['/jingxuan','/follow/','/discover','/recommend']){
    const opts={videos:[player({active:true,vid:id})],includeIdentity:true};
    assert.deepEqual(await capture(host+path,opts),{error:'quality',id},path);
    assert.equal((await capture(host+path,{...opts,json:sample})).clip.id,id);
    assert.deepEqual(await capture(host+path,{...opts,videos:[player(),player()]}),{error:'video'});
  }
  assert.deepEqual(await capture(host+'/captcha',{title:'验证码中间页',includeIdentity:true}),{error:'verification'});
  assert.deepEqual(await capture(work,{videos:[player({vid:other})],includeIdentity:true}),{error:'changed'});
  assert.deepEqual(await capture(work,{videos:[player({key:id,locked:true})],includeIdentity:true}),{error:'restricted'});
  assert.equal((await capture(work,{json:sample})).clip.title,'示例作品');
  console.log('PASS work URLs, precise modal selection, stale pages, unambiguous feed only');

  const cdn=n=>'https://v'+n+'.douyinvod.com/path/'+n;
  const details={
    aweme_id:id,author:{nickname:'作者甲'},desc:'实际作品',
    video:{bit_rate:[
      {bit_rate:'200',play_addr:{url_list:[cdn(2)]}},
      {bit_rate:800,play_addr:{url_list:[cdn(7),cdn(8),cdn(8)]}},
      {bit_rate:400,play_addr:{url_list:[cdn(4)]}}
    ],play_addr:{url_list:[cdn(1)]}}
  };
  const hydration=JSON.stringify({loaderData:[
    {aweme_detail:{...details,aweme_id:other,video:{play_addr:{url_list:[cdn(99)]}}}},
    {aweme_detail:details}
  ]}).replace('"'+id+'"',id);
  const blob=player({source:'blob:'+host+'/opaque'});
  const result=await capture(work,{videos:[blob],json:['invalid',encodeURIComponent(hydration)]});
  assert.deepEqual(result,{clip:{id,url:work,author:'作者甲',title:'实际作品',urls:[cdn(8),cdn(7)],bitrate:800}});
  assert.deepEqual(await capture(work,{videos:[blob],json:[JSON.stringify({...details,aweme_id:other})]}),{error:'quality'});
  const camel={awemeId:id,video:{bitRateList:[{bitRate:1,playAddr:{urlList:[cdn(1)]}}]}};
  assert.deepEqual((await capture(work,{videos:[blob],json:[JSON.stringify(camel)]})).clip.urls,[cdn(1)]);
  const inline=(name,payload,tail=';')=>({type:'',textContent:'window.'+name+' = '+payload+tail});
  const route=JSON.stringify({loaderData:{details:{item_list:[details]}}});
  for(const name of ['_ROUTER_DATA','_SSR_HYDRATED_DATA']){
    const json=[inline(name,route)];
    assert.equal((await capture(work,{json})).clip.bitrate,800);
    assert.equal((await capture(work,{json,videos:[]})).clip.id,id);
    assert.deepEqual(await capture(work,{json,videos:[],disabled:true}),{error:'restricted'});
    assert.deepEqual(await capture(work,{json,videos:[player({hidden:true,locked:true})]}),{error:'video'});
    assert.deepEqual(await capture(modal,{json,videos:[]}),{error:'video'});
  }
  for(const script of [inline('other',route),inline('_ROUTER_DATA',route,';alert(1);'),inline('_ROUTER_DATA','makeData()')]){
    assert.deepEqual(await capture(work,{json:[script]}),{error:'quality'});
  }
  // A player projection alone must not authorize a different work or
  // private video, and cannot override a restricted or higher public tier.
  const rendered={awemeId:id,download:{allowDownload:true},video:{bitRateList:[
    {bitRate:750,playAddr:[{src:cdn(2)},{src:cdn(5)}]}]}};
  assert.deepEqual((await capture(work,{rendered})).clip?.urls,[cdn(5),cdn(2)]);
  assert.equal((await capture(work,{rendered,json:sample})).clip.bitrate,800);
  assert.deepEqual(await capture(work,{rendered:{...rendered,awemeId:other}}),{error:'changed'});
  assert.deepEqual(await capture(work,{rendered:{...rendered,download:{}}}),{error:'quality'});
  assert.deepEqual(await capture(work,{rendered:{...rendered,download:{allowDownload:false}},json:sample}),{error:'restricted'});
  assert.deepEqual(await capture(work,{rendered,json:[JSON.stringify({...details,download:{allowDownload:false}})]}),{error:'restricted'});
  assert.deepEqual(await capture(work,{rendered,json:[JSON.stringify({...details,isFriendLimit:true})]}),{error:'restricted'});
  assert.deepEqual(await capture(work,{rendered,json:[JSON.stringify(video(rate(2000,[])))]}),{error:'quality'});
  const mounted={...rendered,authenticationToken:'secret',video:{bitRateList:[
    {bitRate:500,playAddr:[{src:cdn(1)}]},
    {bitRate:750,playerAccessKey:'secret',playAddr:[{src:cdn(2),urlExpire:Date.now()-3000}]}
  ]}};
  assert.deepEqual(await capture(work,{rendered:project(mounted)}),{error:'quality'});
  assert(!JSON.stringify(project(mounted)).includes('secret'));
  for(const fields of [{private:true},{status:{is_private:true}},{video_control:{allow_download:false}},
    {download:{allowDownload:true,canDownload:false}},{aweme_control:{is_drm:true}},{isPrivate:true},{status:{privateStatus:1}},{isFriendLimit:true},
    {videoControl:{allowDownload:false}},{video:{bitRateList:[{bitRate:750,playAddr:[{src:cdn(2),isDrm:true}]}]}}]){
    const projection=project({...mounted,...fields});
    assert(!projection.video);
    assert.deepEqual(await capture(work,{rendered:projection,json:sample}),{error:'restricted'});
  }
  const otherAddress=project({...mounted,video:{bitRateList:[{bitRate:780,
    playAddr:{urlList:[{url:cdn(2)}, {url:cdn(3)}]}}]}});
  assert.deepEqual((await capture(work,{rendered:otherAddress})).clip?.urls,[cdn(3),cdn(2)]);
  // A disabled download button can coexist with a public MP4 player.
  // Only that visible work's playback addresses are candidates.
  const publicWork={awemeId:id,isPrivate:false,isFriendLimit:false,
    status:{privateStatus:0,isProhibited:false},download:{allowDownload:false,url:cdn(98)},
    video:{bitRateList:[
      {bitRate:500,playAddr:[{src:cdn(1)}]},
      {bitRate:960517,playAddr:[{src:cdn(11)},{src:cdn(26)}]},
      {bitRate:801,playAddr:[{src:cdn(4)}]}]}};
  const active=project(publicWork);
  // H.265 at 720p can have a lower bitrate than H.264 at 576p.
  // An original-size cover/outer video field is not a rendition.
  const low={bitRate:1345040,width:576,height:1024,gearName:'normal_540_0',playAddr:[{src:cdn(5)}]};
  const high={bitRate:699728,width:720,height:1280,gearName:'low_720_0',playAddr:[{src:cdn(7)},{src:cdn(8)}]};
  const fromPlayer=(list,extra={})=>project({...publicWork,video:{width:1080,height:1920,bitRateList:list,...extra}});
  const auto=async(list,opts={})=>capture(work,{rendered:fromPlayer(list),...opts});
  const checkSize=(result,width,height,bitrate,urls)=>{
    assert.deepEqual(result.clip?.urls,urls);
    assert.deepEqual([result.clip.width,result.clip.height,result.clip.bitrate],[width,height,bitrate]);
  };
  for(const list of [[low,high],[high,low]]){
    checkSize(await auto(list),720,1280,699728,[cdn(8),cdn(7)]);
  }
  const sharper={...high,width:1920,height:1080,bitRate:514000,playAddr:[{src:cdn(9)}]};
  checkSize(await auto([low,high,sharper]),1920,1080,514000,[cdn(9)]);
  checkSize(await auto([low,high,{...high,bitRate:801000,playAddr:[{src:cdn(4)}]}]),720,1280,801000,[cdn(4)]);
  checkSize(await auto([low,high,{...sharper,videoFormat:'dash'}]),720,1280,699728,[cdn(8),cdn(7)]);
  const address=(bit_rate,width,height,n)=>({bit_rate,play_addr:{width,height,url_list:[cdn(n)]}});
  const rawList=[address(1345040,576,1024,5),address(699728,'720','1280',7)];
  checkSize(await capture(work,{json:[JSON.stringify(video(...rawList))]}),720,1280,699728,[cdn(7)]);
  checkSize(await auto([low],{json:[JSON.stringify(video(...rawList))]}),720,1280,699728,[cdn(7)]);
  checkSize(await auto([low,high],{json:[JSON.stringify(video(rate(9000000,[cdn(1)])))]}),720,1280,699728,[cdn(8),cdn(7)]);
  const standalone={width:1080,height:1920,url_list:[cdn(16),cdn(17)]};
  checkSize(await capture(work,{rendered:fromPlayer([low,high],{playAddrH265:standalone})}),
    1080,1920,0,[cdn(17),cdn(16)]);
  checkSize(await capture(work,{json:[JSON.stringify({aweme_id:id,video:{bit_rate:rawList,play_addr_265:standalone}})]}),
    1080,1920,0,[cdn(17),cdn(16)]);
  assert.deepEqual(await capture(work,{rendered:fromPlayer([high],{playAddrH265:{...standalone,isDrm:true}})}),{error:'restricted'});
  const tierOnly=await auto([low,{...high,width:0,height:0,gearName:'adapt_lower_720_1'}]);
  assert.equal(tierOnly.clip.qualityShortEdge,720);
  assert.deepEqual(tierOnly.clip.urls,[cdn(8),cdn(7)]);
  const missingHD=await auto([low,{...high,playAddr:[]}],{includeIdentity:true});
  assert.deepEqual(missingHD,{error:'quality',id,reason:'address'});
  assert.deepEqual(await auto([low,{...high,playAddr:[{src:cdn(2),urlExpire:Date.now()-1}]}]),{error:'quality'});
  checkSize(await auto([low,{...high,bitRate:undefined}]),720,1280,0,[cdn(8),cdn(7)]);
  checkSize(await auto([low,{bitRate:100,playAddr:{width:720,height:1280,urlList:[cdn(8)]}}]),720,1280,100,[cdn(8)]);
  const decoded=Object.assign(player({key:id,source:cdn(9)}),{videoWidth:720,videoHeight:1280});
  checkSize(await auto([low],{videos:[decoded]}),720,1280,0,[cdn(9)]);
  checkSize(await auto([low,sharper],{videos:[decoded]}),1920,1080,514000,[cdn(9)]);
  assert.deepEqual(await auto([low],{videos:[{...decoded,currentSrc:'blob:'+host+'/opaque'}]}),{error:'quality'});
  assert.deepEqual(await auto([low],{videos:[{...decoded,currentSrc:'https://other.test/stale.mp4'}]}),{error:'quality'});
  const alternate=node({'data-width':'720','data-height':'1280'},{src:cdn(10)});
  checkSize(await auto([low],{videos:[player({key:id,alternates:[alternate]})]}),720,1280,0,[cdn(10)]);
  assert.deepEqual(await auto([low],{videos:[{...decoded,mediaKeys:{}}]}),{error:'restricted'});
  assert.deepEqual(await auto([low],{videos:[Object.assign(player({key:other}),{videoWidth:1080,videoHeight:1920})]}),{error:'changed'});
  console.log('PASS real rendition dimensions, quality labels, decoded playback, no silent resolution drop');
  const modalItem=project(publicWork,id,id);
  assert.deepEqual(modalItem,active);
  assert.equal(project(publicWork,id,other).error,'changed');
  assert.deepEqual((await capture(overlay,{rendered:modalItem,videos:[behind,player({active:true,vid:id})]})).clip?.urls,[cdn(26),cdn(11)]);
  const current=await capture(work,{rendered:active,includeIdentity:true});
  assert.deepEqual(current.clip?.urls,[cdn(26),cdn(11)],'collect highest public playback tier even when the download button is absent');
  assert.equal(current.clip.bitrate,960517);
  assert(!JSON.stringify(active).includes(cdn(98)));
  assert.deepEqual((await capture(modal,{rendered:active,json:[JSON.stringify({...details,
    video_control:{allow_download:false}})]})).clip?.urls,[cdn(26),cdn(11)]);
  assert.deepEqual((await capture(work,{rendered:project({...publicWork,download:{}})})).clip?.urls,[cdn(26),cdn(11)]);
  for(const change of [{isPrivate:true},{isFriendLimit:true},{status:{privateStatus:1}},
    {status:{privateStatus:0,isProhibited:true}},{status:{}},{isPrivate:undefined},{isFriendLimit:undefined},
    {download:{allowDownload:false,prevent:true}},{isPaid:true},{downloadDisabled:true},
    {status:{...publicWork.status,isDelete:true}},{video:{isDrm:true}},{video:{isEncrypted:true}}]){
    const invalid=project({...publicWork,...change});
    assert(!invalid.video);
    assert(!(await capture(work,{rendered:invalid})).clip);
  }
  for(const flags of [{status:{is_private:true}},{video_control:{prevent_download:true}},
    {status:{is_friend_limit:true}},{is_paid:true},{is_secret:true},{status:{allow_download:false}}]){
    const response=await capture(work,{rendered:active,json:[JSON.stringify({...details,...flags})]});
    assert.deepEqual(response,{error:'restricted'});
  }
  assert.deepEqual(await capture(work,{rendered:active,videos:[]}),{error:'video'});
  assert.deepEqual(await capture(work,{rendered:active,login:true}),{error:'restricted'});
  assert.deepEqual(await capture(work,{rendered:active,videos:[player({drm:true})]}),{error:'restricted'});
  const deniedPlayer=project({...mounted,download:{allowDownload:false}});
  assert(!deniedPlayer.video);
  assert.deepEqual(await capture(work,{rendered:deniedPlayer,includeIdentity:true}),{error:'disabled'});
  assert.deepEqual(await capture(work,{rendered:project(mounted,other)}),{error:'changed'});
  console.log('PASS rendered player and public metadata agree on identity, restrictions and highest tier');
  const arrayStream={item_id:id,video:{bit_rate_list:[{bitRate:1400,playAddr:[{src:cdn(3)},{url:cdn(4)}]}]}};
  const arrayData=JSON.stringify(arrayStream).replace('"'+id+'"',id);
  assert.deepEqual((await capture(work,{json:[arrayData,...sample]})).clip.urls,[cdn(4),cdn(3)]);
  const directList=(list)=>capture(work,{json:[...sample,JSON.stringify({awemeId:id,
    video:{bitRateList:[{bitRate:1200,playAddr:list}]}})],includeIdentity:true});
  assert.deepEqual((await directList([cdn(1),cdn(2)])).clip.urls,[cdn(2),cdn(1)]);
  assert.deepEqual(await directList([{src:cdn(8),isDrm:true}]),{error:'restricted'});
  assert.deepEqual(await directList([{src:cdn(8),downloadDisabled:true}]),{error:'restricted'});
  assert.deepEqual(await directList(['https://example.test/invalid']),{error:'quality',id,reason:'address'});
  const expiredSrc={src:cdn(6),urlExpire:Date.now()-5000};
  assert.deepEqual((await directList([expiredSrc,cdn(7)])).clip.urls,[cdn(7)]);
  assert.deepEqual(await directList([expiredSrc]),{error:'quality',id,reason:'address'});
  const playApi={itemId:id,video:{bitRateList:[{bitRate:1000,playApi:{srcList:[cdn(1),cdn(3)]}}]}};
  assert.deepEqual((await capture(work,{json:[JSON.stringify(playApi)]})).clip.urls,[cdn(3),cdn(1)]);
  const denied=JSON.stringify({...details,videoControl:{allowDownload:false}});
  assert.deepEqual(await capture(work,{videos:[],json:[inline('_ROUTER_DATA',denied)],includeIdentity:true}),{error:'restricted'});
  assert.deepEqual(await capture(work,{videos:[],json:[route.replaceAll(id,other)],includeIdentity:true}),{error:'video'});
  console.log('PASS active feeds, route JSON, no-player detail, nested addresses, identity hints and verification');
  const mixed={...details,video:{...details.video,bitRateList:[{bitRate:1200,playAddr:{urlList:[cdn(12)]}}]}};
  assert.deepEqual((await capture(work,{json:[JSON.stringify(mixed)]})).clip.urls,[cdn(12)]);
  const past=Date.now()-60000;
  const timed=[cdn(1)+'?Expires='+past,cdn(2)+'?x-expires='+Math.floor(past/1000)];
  const fresh=cdn(3)+'?x-expires='+Math.floor(Date.now()/1000+3600);
  const timedClip=urls=>capture(work,{json:[JSON.stringify(video(rate(1200,urls),rate(800,[direct])))]});
  assert.deepEqual(await timedClip(timed),{error:'quality'});
  assert.deepEqual((await timedClip([...timed,fresh])).clip.urls,[fresh]);
  const old=rate(1200,[direct]);old.play_addr.url_expire=past;
  assert.deepEqual(await capture(work,{json:[JSON.stringify(video(old,rate(800,[direct])))]}),{error:'quality'});
  const unsafe=['javascript:void(0)','https://bad-douyinvod.com/x','https://douyinvod.com.example.test/a',
    'https://user:pass@douyinvod.com/x','https://douyinvod.com:8443/x','https://douyinvod.com/a.m3u8',
    cdn(1)+'?msToken=secret',cdn(1)+'?a_bogus=secret',cdn(1)+'?sessionid=s',cdn(1)+'a'.repeat(4096)];
  assert.deepEqual(await capture(work,{json:[JSON.stringify(video(rate(800,unsafe),rate(500,[direct])))]}),{error:'quality'});
  assert.deepEqual(await capture(work,{json:[JSON.stringify(video())]}),{error:'quality'});
  assert.deepEqual(await capture(work),{error:'quality'});
  const alternates=[direct,...Array.from({length:10},(_,i)=>cdn(i))];
  const limited=await capture(work,{json:[JSON.stringify(video(rate('800',alternates)))]});
  assert.deepEqual(limited.clip.urls,[cdn(0),direct,cdn(1),cdn(2),cdn(3),cdn(4)]);
  assert.deepEqual(await capture(work,{json:[JSON.stringify(video(rate('bad',[direct]),rate(0,[direct])))]}),{error:'quality'});
  console.log('PASS precise 64-bit ID, embedded metadata, bitrate fallback without dimensions, no downgrade, CDN and query limits');

  const endpoint=host+'/aweme/v1/web/aweme/detail/?aweme_id=';
  const latest=endpoint+id+'&a_bogus=not-forwarded&msToken=private';
  const resources=[endpoint+id,latest,endpoint+other,endpoint+id+'&aweme_id='+other,
    endpoint.replace('www.douyin.com','www.douyin.com.evil.test')+id,
    endpoint.replace('www.douyin.com','douyin.com')+id,endpoint.replace('/web/','/other/')+id];
  const seen=[];
  const response=body=>new Response(JSON.stringify({aweme_detail:body}).replace('"'+id+'"',id));
  const request=async(url,options)=>{
    seen.push({url,options});
    return response({...details,video:video(rate('999',[cdn(5),cdn(9)]),rate(500,[direct])).video});
  };
  const selected=await capture(work,{resources,request,json:sample});
  checkSize(await auto([low],{resources,request:async()=>response(video(...rawList))}),720,1280,699728,[cdn(7)]);
  assert.deepEqual(selected,{clip:{id,url:work,urls:[cdn(9),cdn(5)],title:'实际作品',author:'作者甲',bitrate:999}});
  assert.equal(seen.length,1);
  assert.equal(seen[0].url,latest);
  const options=seen[0].options;
  assert.equal(options.method,'GET');
  assert.equal(options.credentials,'omit');
  assert.equal(options.cache,'no-store');
  assert.equal(options.redirect,'error');
  assert.equal(options.mode,'same-origin');
  assert.equal(options.referrerPolicy,'no-referrer');
  assert(!options.headers&&options.signal);
  assert.deepEqual(await capture(work,{resources:resources.slice(2),request}),{error:'quality'});
  assert.equal(seen.length,1);
  assert.deepEqual(await capture(work,{resources,request:async()=>response({...details,aweme_id:other})}),{error:'changed'});
  assert.deepEqual(await capture(work,{resources,request:async()=>new Response('{}',{status:403}),json:sample}),{error:'restricted'});
  assert.deepEqual(await capture(work,{resources,request:async()=>Response.json({status_msg:'请先登录'}),json:sample}),{error:'restricted'});
  assert.deepEqual(await capture(work,{resources,request:async()=>response({...details,status:{allow_download:false}})}),{error:'restricted'});
  const oversized=' '.repeat(2*1024*1024)+JSON.stringify({aweme_detail:details});
  assert.deepEqual(await capture(work,{resources,request:async()=>new Response(oversized)}),{error:'quality'});
  const changing=player({key:id});
  assert.deepEqual(await capture(work,{videos:[changing],resources,request:async()=>{
    changing.parentElement.hidden=true;return response(details);
  }}),{error:'changed'});
  const reused=player({active:true,key:id,source:'blob:'+host+'/before'});
  assert.deepEqual(await capture(host+'/recommend',{videos:[reused],resources,request:async()=>{
    reused.currentSrc='blob:'+host+'/after';return response(details);
  }}),{error:'changed'});
  const pending=[JSON.stringify(details)];
  assert.deepEqual(await capture(work,{resources,json:pending,request:async()=>{
    pending[0]=JSON.stringify({...details,status:{allow_download:false}});return response(details);
  }}),{error:'restricted'});
  const arriving=[];
  const during=await capture(work,{resources,json:arriving,request:async()=>{
    arriving.push(JSON.stringify(mixed));return response(details);
  }});
  assert.equal(during.clip.bitrate,1200);
  assert.deepEqual(during.clip.urls,[cdn(12)]);
  console.log('PASS same-origin detail lookup, matching work only, bounded response, privacy and navigation');

  for(const flag of [{status:{allow_download:false}},{status:{private_status:1}},{is_private:true},
    {video:{bit_rate:[{play_addr:{encrypted:1}}]}},{status:{private:true}},
    {video_control:{allow_download:0}},{videoControl:{allowDownload:false}},{video:{is_drm:true}}]){
    assert.deepEqual(await capture(work,{json:[JSON.stringify({...details,...flag})]}),{error:'restricted'});
  }
  for(const opts of [{login:true},{videos:[player({locked:true})]},{videos:[player({drm:true})]}]){
    assert.deepEqual(await capture(work,opts),{error:'restricted'});
  }
  console.log('PASS login overlays, disabled downloads, private and protected videos');
}
test().catch(error=>{console.error(error);process.exitCode=1;});
