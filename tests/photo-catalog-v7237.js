'use strict';
// Exercise the actual /api/data endpoint and desktop decoder over loopback.
// Catalog records are synthetic, no filesystem scan or personal files.
const assert=require('node:assert/strict');
const fs=require('node:fs'),http=require('node:http'),path=require('node:path');
const read=file=>fs.readFileSync(path.join(__dirname,'../src',file+'.js'),'utf8');
function section(code,start,stop){
  const a=code.indexOf(start),b=code.indexOf(stop,a);
  assert(a!==-1&&b>a,start);
  return code.slice(a,b);
}
const catalog={libraryId:'fixture',updatedAt:'photo-stamp',scanStatus:'ready',
  folders:[{relativeDir:'source',parentDir:'all',state:'ready'},{relativeDir:'other',state:'pending'}],
  creatorLinks:{'作者':'https://example.test/'},items:[],
  libraryPreference:{image:{entries:{'0000000000000003':{score:901.25}}}}};
const bootstrap=read('server/00-bootstrap'),hls=read('server/35-hls-playlists');
const api=section(read('server/60-http-router'),"'/api/data'","if (url.pathname === '/api/frame-preview/start'");
const publicApi=Function('catalog','path','jfHlsChildKeys',[
  section(bootstrap,'const VIDEO_EXTENSIONS','const args ='),
  section(hls,'function jfHlsIsPlaylist','function jfHlsSniff'),
  section(hls,'function jfHlsDetectedMime','function jfHlsRoot'),
  section(read('server/59-library-preference'),'function jfPrefKind','function jfPrefBookTags'),
  section(read('server/40-http-media'),'function itemPublic','function parseBody'),
  'return {itemPublic,jfPublicCatalogItems,handle(req,res){if(req.url=== '+api+'}};'
].join('\n'))(catalog,path,new Set(['child']));
const decoder=section(read('client/scripts/40-library-cards'),'async function jfFetchMediaCatalog','async function load()');
const client=fetch=>Function('window','fetch',decoder+';return jfFetchMediaCatalog;')({},fetch);
const accept='application/vnd.justfun.compact+json';
function picture(i){
  const key=i.toString(16).padStart(16,'0');
  return {key,state:'ready',kind:'image',relativeDir:'source/相册',originalExt:'.jpg',
    title:'旅行 '+i,originalName:'IMG_'+i+'.jpg',size:5000000+i,sizeText:'4.8 MB',
    modifiedTimeMs:1700000000000+i,modifiedAt:'2026-01-01T08:00:00.000Z',
    privatePath:'not-public',...(i%11!==3?{}:{
      creator:'作者',favorite:true,displayName:'收藏 🌉',rating:4.5,rotation:270,tags:['风景','上海'],
      readOnly:true,seamlessClipLoop:true,resolution:'4000×3000',durationText:'0:02',duration:2,coverTime:1,codec:'jpeg'
    })};
}
async function contract(){
  catalog.items=Array.from({length:1000},(_,i)=>picture(i));
  const server=http.createServer(publicApi.handle);
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const root='http://127.0.0.1:'+server.address().port;
  const load=client((url,options)=>fetch(root+url,options));
  const query=async(headers={})=>fetch(root+'/api/data',{headers});
  try{
    const small=await (await query({Accept:accept})).json();
    assert.deepEqual(small,await (await query()).json());
    assert(!small.photoRows);
    catalog.items.push(
      {...picture(1000),livePhoto:true,originalExt:'.mov'},
      {...picture(1001),kind:'video',originalExt:'.mp4',cover:'covers/frame.jpg'},
      {...picture(1002),kind:'audio',originalExt:'.flac'},
      {...picture(1003),state:'pending'},
      {...picture(1004),key:'child'},
      {...picture(1005),kind:'',originalExt:'.PNG'}
    );
    const legacy=await query(),compact=await query({Accept:accept});
    assert.equal(compact.headers.get('etag'),legacy.headers.get('etag'));
    assert.equal(compact.headers.get('x-jf-library'),'fixture');
    const data=await legacy.json(),packed=await compact.json();
    assert.deepEqual(data.items,JSON.parse(JSON.stringify(catalog.items.filter(x=>x.state==='ready'&&x.key!=='child').map(publicApi.itemPublic))));
    assert(!data.photoRows&&data.items.length===1004&&data.folders.length===1);
    assert(packed.photoRows&&Array.isArray(packed.items[0])&&Array.isArray(packed.items.at(-1)));
    assert(!JSON.stringify(packed).includes('not-public'));
    assert.deepEqual(packed.items.slice(1000,1003),data.items.slice(1000,1003));
    assert.deepEqual(await load(),data);
    assert.equal(await load(catalog.updatedAt),null);
    console.log('PASS default API, mixed media, tags, preferences, privacy, filtering, 304');
  }finally{server.close();}
}
async function scale(){
  const count=100000;
  catalog.items=Array.from({length:count},(_,i)=>picture(i));
  let fullBytes=0;
  const packed=publicApi.jfPublicCatalogItems({headers:{accept}});
  const compactBytes=Buffer.byteLength(JSON.stringify(packed));
  const rows=packed.items;
  const data=await client(async()=>({ok:true,headers:new Headers(),json:async()=>packed}))();
  assert.equal(data.items,rows);
  assert.equal(rows.length,count);
  for(let i=0;i<count;i++){
    const json=JSON.stringify(publicApi.itemPublic(catalog.items[i]));
    fullBytes+=Buffer.byteLength(json);
    assert.deepEqual(rows[i],JSON.parse(json));
  }
  fullBytes+=Buffer.byteLength('{"items":[]}')+count-1;
  assert(compactBytes<fullBytes*.4,{compactBytes,fullBytes});
  console.log('PASS 100k photos round-trip in place, JSON bytes',fullBytes,'->',compactBytes);
}
contract().then(scale).catch(e=>{console.error(e);process.exitCode=1;});
