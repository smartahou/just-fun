'use strict';
// The production fetch guard, media journal and vault operate on synthetic
// MP4 boxes in a disposable library. No live requests, DNS, or user media.
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const vm=require('node:vm'),crypto=require('node:crypto');
const {EventEmitter}=require('node:events'),{Readable}=require('node:stream');
const server=name=>fs.readFileSync(path.join(__dirname,'../src/server',name+'.js'),'utf8');
const sources=['15-metadata-vault','20-catalog-and-backup','30-media-library','45a-web-fetch','45c-video-import'].map(server);
const word=n=>{const b=Buffer.alloc(4);b.writeUInt32BE(n);return b;};
function box(type,...bytes){
  const data=Buffer.concat(bytes);
  return Buffer.concat([word(data.length+8),Buffer.from(type),data]);
}
function movie(handler='vide',codec='avc1',external=false,wrongOffset=false,tracks=[[64,32]]){
  const ftyp=box('ftyp',Buffer.from('isom'),word(0),Buffer.from('mp42'));
  const mdat=box('mdat',Buffer.alloc(256,1));
  const ref=box('url ',word(external?0:1));
  const dinf=box('dinf',box('dref',word(0),word(1),ref));
  return Buffer.concat([ftyp,mdat,box('moov',...tracks.map(([width,height])=>{
    const visual=Buffer.alloc(78);
    visual.writeUInt16BE(width,24);visual.writeUInt16BE(height,26);
    const stbl=box('stbl',box('stsd',word(0),word(1),box(codec,visual)),
      box('stsz',word(0),word(256),word(1)),box('stco',word(0),word(1),word(wrongOffset?1:ftyp.length+8)));
    const mdia=box('mdia',box('hdlr',word(0),word(0),Buffer.from(handler)),box('minf',dinf,stbl));
    return box('trak',mdia);
  }))]);
}
const sized=(...tracks)=>movie('vide','avc1',false,false,tracks);
const id='7390102030405060708',cdn='https://v3-web.douyinvod.com/example.mp4?signature=NEVER_SAVE';
const body=(n=id,urls=[cdn])=>({id:n,url:'https://www.douyin.com/video/'+n,urls,author:'测试作者',title:'视频样例'});
async function trial(hash,run,fileLimit){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'jf-architecture-test-douyin-'));
  const cache=path.join(root,'.test-cache'),main=path.join(cache,'data.json');
  const requests=[],responses=[],lookups=[];
  const lookup=(host,_,done)=>{
    lookups.push(host);
    // Use the real ClientRequest with a synthetic resolver that never
    // supplies an address. No socket can connect and no DNS traffic leaves.
    if(host==='stalled.douyinvod.com')return;
    const answers=[{address:'93.184.216.34',family:4}];
    if(host.startsWith('private.'))answers.push({address:'192.168.0.11',family:4});
    done(null,answers);
  };
  function get(url,opts,resolve){
    if(url.hostname==='stalled.douyinvod.com')return require('node:https').get(url,opts,resolve);
    const req=new EventEmitter();
    let idle,stream;
    req.setTimeout=(ms,callback)=>{assert.equal(ms,20000);idle=callback;};
    req.destroy=error=>{req.emit('error',error);stream?.destroy(error);};
    queueMicrotask(()=>{
      assert.equal(opts.agent,false);
      assert.equal(opts.rejectUnauthorized,true);
      assert(!Object.keys(opts.headers).some(k=>/cookie|authorization|referer/i.test(k)));
      opts.lookup(url.hostname,{all:true},error=>{
        if(error)return req.emit('error',error);
        const reply=responses.shift();
        assert(reply,'unexpected network request');
        requests.push(url.href);
        if(reply.error)return req.emit('error',reply.error);
        stream=reply.idle?new Readable({read(){}}):Readable.from(reply.chunks||[reply.data||movie()]);
        stream.statusCode=reply.status||200;
        stream.headers={'content-type':'video/mp4',...reply.headers};
        resolve(stream);
        if(reply.idle){
          stream.push(movie().subarray(0,20));
          setTimeout(idle,5);
        }
      });
    });
    return req;
  }
  const c=vm.createContext({fs:Object.create(fs),path,crypto,process,Buffer,URL,AbortSignal,setImmediate,setTimeout,clearTimeout,
    require:name=>name==='node:https'?{get}:name==='node:dns'?{lookup}:require(name),
    targetDir:root,CACHE_DIR:cache,DATA_FILE:main,DATA_BACKUP_FILE:main+'.bak',DATA_DIR:path.join(root,'data'),
    HASH_ENABLED:hash,PWD_ENABLED:hash,VAULT_SALT_FILE:path.join(cache,'vault.json'),
    jfReaderError:(status,msg)=>Object.assign(new Error(msg),{status}),logStep(){},
    safeManagedName:name=>/^[a-f0-9]{32}$/.test(name),isArchiveSidecar:()=>false,
    MEDIA_EXTENSIONS:new Set(['.mp4']),mediaKindFromExt:()=>'video',MIME_BY_EXT:{'.mp4':'video/mp4'}});
  const read=js=>vm.runInContext(js,c);
  const wait=async job=>{
    for(let i=0;i<500;i++){
      const result=c.jfVideoImportStatus(job);
      assert(!JSON.stringify(result).includes('NEVER_SAVE'));
      if(result.stage!=='downloading')return result;
      await new Promise(r=>setTimeout(r,5));
    }
    throw new Error('job timeout');
  };
  try{
    fs.mkdirSync(cache);
    // Scale down the file limit in this isolated VM only. Keep the actual
    // transfer accounting, temporary file and publication code intact.
    const source=sources.join('\n');
    read(fileLimit?source.replace('const JF_VIDEO_MAX=512*1024*1024;',`const JF_VIDEO_MAX=${fileLimit};`):source);
    // Proxy selection is covered below without reading the user's registry.
    c.jfVideoSystemProxy=async()=>null;
    if(fileLimit)assert.equal(read('JF_VIDEO_MAX'),fileLimit);
    c.scanAll=async()=>{};
    if(hash)c.vaultUnlock('test-only');
    c.loadCatalogAfterUnlock();
    assert.equal(read('catalogLoadError'),null);
    await run({c,read,root,cache,requests,responses,lookups,wait});
    assert.equal(responses.length,0);
    assert(!fs.readdirSync(cache).some(name=>name.endsWith('.part')));
  }finally{fs.rmSync(root,{recursive:true,force:true});}
}
async function proxySettings({c,wait,responses}){
  const choose=(server,except='',enable='0x1',host)=>{
    const raw='    ProxyEnable    REG_DWORD    '+enable+'\r\n'+
      '    ProxyServer    REG_SZ    '+server+'\r\n    ProxyOverride   REG_SZ    '+except+'\r\n';
    const value=c.jfVideoProxySettings(raw,host);
    return value&&{...value};
  };
  const local='127.0.0.1:17890';
  assert.equal(choose(local,'*.youtube.com','0x1','www.youtube.com'),null);
  assert.deepEqual(choose(local,'*.twimg.com','0x1','www.youtube.com'),{host:'127.0.0.1',port:17890});
  assert.deepEqual(choose(local,'<local>;192.168.*;127.*'),{host:'127.0.0.1',port:17890});
  assert.deepEqual(choose('http=localhost:1;https=http://localhost:3128;socks=localhost:2'),
    {host:'127.0.0.1',port:3128});
  assert.deepEqual(choose('HTTPS=[::1]:8080'),{host:'::1',port:8080});
  for(const rule of ['*','*.twimg.com','VIDEO.twimg.com','https://video.twimg.com:443','foo.com;video.*'])
    assert.equal(choose(local,rule),null,rule);
  assert.equal(choose(local,'','0x0'),null);
  for(const invalid of ['','https://'+local,'socks5://'+local,'socks='+local,'http='+local,
    'user@'+local,'127.0.0.1.example:8888','localhost:0','localhost:65536','192.168.0.99:8080',
    'https=other.test:8888;http='+local,'127.0.0.1:443/foo','127.0.0.1:88?dest=other'])
    assert.equal(choose(invalid),null);
  let reads=0;
  c.jfVideoSystemProxy=async()=>{reads++;return null;};
  responses.push({data:movie()},{data:sized([720,1280])});
  assert.equal((await wait(c.jfVideoImport(body()).job)).stage,'done');
  assert.equal(reads,0,'no Windows proxy lookup for Douyin');
  assert.equal((await wait(c.jfVideoImport(xVideo()).job)).stage,'done');
  assert.equal(reads,1);
}
async function interruptions({c,read,root,cache,requests,responses,lookups,wait}){
  const fallback='https://v5-web.douyinvod.com/backup';
  // Compress the clock rather than waiting ten minutes for a stalled DNS
  // answer. Keep the per-attempt wait shorter than the overall task budget.
  c.setTimeout=(fn,ms)=>setTimeout(fn,ms===20000?30:ms);
  c.AbortSignal={timeout(ms){assert.equal(ms,600000);return AbortSignal.timeout(500);}};
  responses.push({data:movie()});
  const result=await wait(c.jfVideoImport(body('100',['https://stalled.douyinvod.com/video',fallback])).job);
  assert.equal(lookups[0],'stalled.douyinvod.com');
  assert.equal(result.stage,'done','a stalled DNS answer must not starve the same-quality fallback');
  assert.equal(requests[0],fallback);
  const bytes=movie();
  async function* broken(){
    yield Buffer.alloc(bytes.length+300,1);
    throw Object.assign(Error('reset '+cdn),{code:'ECONNRESET'});
  }
  responses.push({chunks:broken()},{idle:true},{data:bytes.subarray(0,80),headers:{'content-length':String(bytes.length)}},
    {data:bytes});
  const recovered=await wait(c.jfVideoImport(body('101',[cdn,cdn+'2',cdn+'3',fallback])).job);
  assert.equal(recovered.stage,'done');
  assert.equal(recovered.bytes,bytes.length);
  assert.equal(recovered.total,bytes.length);
  const item=read('catalog.items.find(x=>x.douyinId==="101")');
  assert.deepEqual(fs.readFileSync(path.join(root,item.managedName)),bytes,'failed downloads must leave no trailing bytes');
  responses.push({idle:true});
  const timeout=await wait(c.jfVideoImport(body('102')).job);
  assert.equal(timeout.stage,'failed');
  assert.match(timeout.error,/超时/);
  assert.equal(read('catalog.items.length'),2);
  assert(!fs.readdirSync(cache).some(name=>name.endsWith('.part')));
  responses.push({data:bytes});
  assert.equal((await wait(c.jfVideoImport(body('102')).job)).stage,'done','an explicit retry should work');
  assert.equal(read('catalog.items.length'),3);
  responses.push({chunks:broken()});
  const reset=await wait(c.jfVideoImport(body('103')).job);
  assert.equal(reset.stage,'failed');
  assert.match(reset.error,/中断/);
  c.AbortSignal={timeout(ms){assert.equal(ms,600000);return AbortSignal.timeout(10);}};
  const sent=requests.length;
  const expired=await wait(c.jfVideoImport(body('104',['https://stalled.douyinvod.com/wait',fallback])).job);
  assert.equal(expired.stage,'failed');
  assert.match(expired.error,/超时/);
  assert.equal(requests.length,sent,'do not start a fallback after the whole job expires');
  assert.equal(read('catalog.items.length'),3);
}
async function diskSpace({c,cache,requests,responses,wait}){
  const data=movie(),size=data.length,headers={'content-length':String(size)};
  let free=size-1;
  Object.defineProperty(c.fs,'promises',{value:{...fs.promises,statfs:async dir=>{
    assert.equal(dir,cache);
    if(free===null)throw Error('volume does not report free space');
    return {bsize:1,bavail:free};
  }}});
  const refused=async id=>{
    const start=requests.length;
    responses.push({headers,data},{headers,data});
    const result=await wait(c.jfVideoImport(body(id,[cdn,cdn+'2'])).job);
    assert.equal(result.stage,'failed');
    assert.match(result.error,/磁盘空间不足/);
    assert.equal(result.bytes,0);
    assert.equal(requests.length,start+1,'a second CDN cannot fix a full disk');
    responses.pop();
  };
  await refused('301');
  // Leave the first file partially written. The second would fit on its
  // own but would exhaust the volume if both transfers proceeded.
  free=size;
  let release;
  const pending=new Promise(resolve=>{release=resolve;});
  async function* delayed(){yield data.subarray(0,10);await pending;yield data.subarray(10);}
  responses.push({headers,chunks:delayed()});
  const first=c.jfVideoImport(body('302')).job;
  try{
    for(let i=0;i<200&&!c.jfVideoImportStatus(first).bytes;i++)await new Promise(r=>setTimeout(r,5));
    assert.equal(c.jfVideoImportStatus(first).bytes,10);
    await refused('303');
  }finally{release();}
  assert.equal((await wait(first)).stage,'done');
  free=null;
  responses.push({headers,data});
  assert.equal((await wait(c.jfVideoImport(body('304')).job)).stage,'done');
}
async function transferLimits({c,read,root,requests,responses,wait}){
  const bytes=movie(),size=bytes.length;
  const urls=[cdn,cdn+'2',cdn+'3',cdn+'4'];
  const complete={data:bytes,headers:{'content-length':String(size)}};
  async function* interrupted(n){
    yield bytes.subarray(0,n);
    throw Object.assign(Error('reset'),{code:'ECONNRESET'});
  }
  const run=async (id,...parts)=>{
    const start=requests.length,alternatives=urls.slice(0,parts.length);
    responses.push(...parts);
    const result=await wait(c.jfVideoImport(body(id,alternatives)).job);
    assert.deepEqual(requests.slice(start),alternatives);
    return result;
  };

  // A near-complete first attempt must allow one full same-tier retry.
  const retry=await run('201',{chunks:interrupted(size-1)},complete);
  assert.equal(retry.stage,'done',retry.error);
  assert.equal(retry.bytes,size);
  const item=read('catalog.items.find(row=>row.douyinId==="201")');
  assert.deepEqual(fs.readFileSync(path.join(root,item.managedName)),bytes);
  const exact=await run('202',{chunks:interrupted(size-1)},{chunks:interrupted(1)},complete);
  assert.equal(exact.stage,'done',exact.error);
  for(const over of [{headers:{'content-length':String(size+1)}},{chunks:[bytes,Buffer.of(0)]}]){
    const single=await run('203',over);
    assert.equal(single.stage,'failed');
    assert.match(single.error,/单个.*512 MiB/);
    assert(single.bytes<=size);
  }
  for(const over of [complete,{chunks:[bytes.subarray(0,2),bytes.subarray(2)]}]){
    const total=await run('204',{chunks:interrupted(size-1)},{chunks:interrupted(size-1)},over);
    assert.equal(total.stage,'failed');
    assert.match(total.error,/累计.*1024 MiB/);
    assert(total.bytes<=2,'do not write past the remaining transfer budget');
  }
  assert.equal(read('catalog.items.length'),2);
}
async function resolution({c,read,root,requests,responses,wait}){
  const low=sized([576,1024]),hd=sized([720,1280]);
  const wanted={width:720,height:1280};
  const input={...body(),...wanted};
  const reject=async (data,quality=wanted)=>{
    responses.push({data},{status:403});
    const result=await wait(c.jfVideoImport({...body(id,[cdn,cdn+'2']),...quality}).job);
    assert.equal(result.stage,'failed','must not publish a smaller stream');
    assert(result.error.includes(quality.width?quality.width+'×'+quality.height:'720p'));
    assert(result.error.includes('576×'));
    assert.equal(read('catalog.items.length'),0);
    assert.equal(fs.readdirSync(root).length,1);
  };
  await reject(low);
  await reject(low,{qualityShortEdge:720});
  await reject(sized([576,1880])); // More pixels but a shorter short edge.
  await reject(sized([576,1024],[1080,1920])); // The library displays the first video track.
  await reject(sized([576,800]),{width:576,height:1280});
  for(const invalid of [{width:16385},{height:-1},{width:720.5},{qualityShortEdge:'720'}])
    assert.throws(()=>c.jfVideoImport({...input,...invalid}),e=>e.status===400);
  const start=requests.length;
  responses.push({data:low},{data:hd});
  const retry=await wait(c.jfVideoImport({...input,urls:[cdn,cdn+'2']}).job);
  assert.deepEqual(requests.slice(start),[cdn,cdn+'2']);
  assert.equal(retry.stage,'done',retry.error);
  assert.equal(retry.width,720);assert.equal(retry.height,1280);
  assert.deepEqual(fs.readFileSync(path.join(root,read('catalog.items[0].managedName'))),hd);
  // Rotated content and minor padding in the advertised size are harmless.
  responses.push({data:sized([1920,1080],[320,180])});
  const aligned=await wait(c.jfVideoImport({...body('402'),width:1088,height:1920}).job);
  assert.equal(aligned.stage,'done',aligned.error);
  assert.equal(aligned.width,1920);assert.equal(aligned.height,1080);
}
async function upgrade({c,read,root,requests,responses,wait}){
  const original=sized([576,1024]),hd=sized([720,1280]);
  const old={...body(),width:576,height:1024};
  const better={...body(),width:720,height:1280};
  assert.equal(c.jfVideoLookup(id).existing,false);
  responses.push({data:original});
  assert.equal((await wait(c.jfVideoImport(old).job)).stage,'done');
  const row=read('catalog.items[0]');
  Object.assign(row,{rating:4,progress:8,tags:['收藏']});
  delete row.douyinId; // Pre-ID catalog, identified by its filename marker.
  row.width=row.height=0;
  assert(c.jfVideoImport(better).existing,'never redownload over an unknown resolution');
  row.width=576;row.height=1024;
  c.saveCatalog();
  const snapshot=JSON.stringify(row);
  assert.equal(c.jfVideoLookup(id).width,576);
  assert.equal(c.jfVideoImport(body()).existing,true);
  assert.equal(c.jfVideoImport({...body(),qualityShortEdge:576}).existing,true);
  assert.equal(c.jfVideoImport({...body(),width:600,height:800}).existing,true);
  assert.equal(requests.length,1);
  responses.push({data:original});
  assert.equal((await wait(c.jfVideoImport(better).job)).stage,'failed');
  assert.equal(read('catalog.items.length'),1);
  assert.equal(JSON.stringify(row),snapshot);
  // A short-edge label alone doesn't guarantee a higher total pixel count.
  responses.push({data:sized([720,720])},{data:hd});
  const next=c.jfVideoImport({...body(id,[cdn,cdn+'2']),qualityShortEdge:720});
  assert.equal(c.jfVideoImport(better).job,next.job);
  assert.throws(()=>c.jfVideoImport({...body(),qualityShortEdge:1080}),e=>e.status===409);
  const result=await wait(next.job);
  assert.equal(result.stage,'done',result.error);
  assert.equal(result.upgraded,true);
  assert.equal(read('catalog.items.length'),2);
  const second=read('catalog.items[1]');
  assert.notEqual(second.key,row.key);
  assert.notEqual(second.managedName,row.managedName);
  assert(second.originalName.endsWith(' [720×1280] [dy-'+id+'].mp4'));
  assert.equal(second.resolution,'720×1280');
  if(c.HASH_ENABLED)assert.match(second.managedName,/^[a-f0-9]{32}$/);
  assert.equal(JSON.stringify(row),snapshot);
  assert.deepEqual(fs.readFileSync(path.join(root,row.managedName)),original);
  assert.deepEqual(fs.readFileSync(path.join(root,second.managedName)),hd);
  c.loadCatalogAfterUnlock();
  assert.deepEqual({...c.jfVideoLookup(id)},{existing:true,width:720,height:1280});
  for(const input of [old,better,body(),{...body(),width:1280,height:724},{...body(),qualityShortEdge:720}]){
    const known=c.jfVideoImport(input);
    assert.equal(known.existing,true);assert.equal(known.width,720);
  }
  assert.equal(requests.length,4,'no repeat after saving the higher resolution');

  // The catalog can change while the higher rendition is in transit.
  // Recheck it at publication and leave the user's files alone.
  const full={...body(),width:1080,height:1920};
  const count=fs.readdirSync(root).length;
  responses.push({data:sized([1080,1920])});
  const competing=c.jfVideoImport(full).job;
  read('catalog.items.push({douyinId:"'+id+'",width:1080,height:1920})');
  const coalesced=await wait(competing);
  assert.equal(coalesced.existing,true);
  assert.equal(coalesced.width,1080);
  assert.equal(fs.readdirSync(root).length,count);
  read('catalog.items.pop()');
  responses.push({data:sized([1080,1920])});
  const removed=c.jfVideoImport(full).job;
  read('catalog.items.length=0');
  const cancelled=await wait(removed);
  assert.equal(cancelled.stage,'failed');
  assert.match(cancelled.error,/已移除/);
  assert.equal(fs.readdirSync(root).length,count);
  assert.equal(read('catalog.items.length'),0);
}
async function success(ctx){
  const {c,read,root,cache,requests,responses,lookups,wait}=ctx;
  const bytes=movie();
  responses.push({status:403},{status:302,headers:{location:'https://v9-web.douyinvod.com/direct'}},
    {chunks:[bytes.subarray(0,3),bytes.subarray(3)],headers:{'content-length':String(bytes.length)}});
  const input=body(id,[cdn,cdn,'https://v5-web.douyinvod.com/second']);
  const answer=c.jfVideoImport(input);
  assert(answer.ok&&answer.job);
  assert.equal(c.jfVideoImport(input).job,answer.job,'coalesce inflight downloads');
  assert.equal(c.jfVideoImportStatus(answer.job).stage,'downloading');
  const result=await wait(answer.job);
  assert.equal(result.stage,'done',result.error);
  assert.equal(result.total,bytes.length);
  assert.equal(result.bytes,bytes.length);
  assert.equal(requests.length,3);
  assert.equal(lookups.length,3);
  assert(c.jfVideoImported(id));
  assert.equal(read('catalog.items.length'),1);
  const row=read('catalog.items[0]');
  assert.equal(row.title,input.title);
  assert.equal(row.creator,input.author);
  assert.equal(row.state,'ready');
  assert.equal(row.originalName,'测试作者 - 视频样例 [dy-'+id+'].mp4');
  if(c.HASH_ENABLED)assert.match(row.managedName,/^[a-f0-9]{32}$/);
  else assert.equal(row.managedName,row.originalName);
  assert.deepEqual(fs.readFileSync(path.join(root,row.managedName)),bytes);
  assert.equal(fs.readdirSync(root).length,2);
  assert(!JSON.stringify(c.vaultReadJson(c.DATA_FILE)).includes('NEVER_SAVE'));
  for(const file of fs.readdirSync(cache))assert(!fs.readFileSync(path.join(cache,file)).includes('NEVER_SAVE'));
  c.loadCatalogAfterUnlock();
  assert(c.jfVideoImport(body()).existing);
  if(!c.HASH_ENABLED){
    const current=read('catalog.items[0]');
    fs.renameSync(path.join(root,current.managedName),path.join(root,'renamed.mp4'));
    current.managedName=current.originalName='renamed.mp4';
    c.saveCatalog();c.loadCatalogAfterUnlock();
    assert(c.jfVideoImport(body()).existing,'renaming must not lose the stable work ID');
  }
  assert.equal(requests.length,3);
}
function xVideo(media='903',family='ext_tw_video',size='720x1280'){
  const root='https://video.twimg.com/'+family+'/'+media;
  const path=family==='ext_tw_video'?'/pu/vid/avc1/':'/vid/';
  return {id:'x-'+id+'-'+media,url:'https://x.com/demo_1/status/'+id,
    urls:[root+path+size+'/a-b_cd.mp4?tag=12&signature=NEVER_SAVE'],
    author:'测试作者',title:'视频样例',width:720,height:1280};
}
async function xImport({c,read,root,requests,responses,wait}){
  const first=xVideo(),second=xVideo('904','amplify_video');
  const high=sized([720,1280]),low=sized([576,1024]);
  responses.push({status:302,headers:{location:'./backup.mp4?tag=12'}},{data:high});
  const a=c.jfVideoImport({...first,url:first.url+'?s=20&ref=NEVER_SAVE#test'});
  assert.equal(c.jfVideoImport(first).job,a.job);
  const result=await wait(a.job);
  assert.equal(result.stage,'done',result.error);
  assert.deepEqual(requests,[first.urls[0],new URL('./backup.mp4?tag=12',first.urls[0]).href]);
  const row=read('catalog.items[0]');
  assert.equal(row.xVideoId,first.id);
  assert.equal(row.douyinId,undefined);
  assert.equal(row.sourceUrl,first.url);
  assert.equal(row.creator,first.author);
  assert.equal(row.title,first.title);
  assert.equal(row.originalName,'测试作者 - 视频样例 ['+first.id+'].mp4');
  if(c.HASH_ENABLED)assert.match(row.managedName,/^[a-f0-9]{32}$/);
  assert.deepEqual(fs.readFileSync(path.join(root,row.managedName)),high);
  assert(!c.jfVideoImported(id),'the same numeric Douyin ID must remain distinct');
  assert(!c.jfVideoImported(second.id),'a second video in the same post is distinct');
  assert(c.jfVideoImport(first).existing);
  assert.equal(requests.length,2);
  const initial={...xVideo('904','amplify_video','576x1024'),width:576,height:1024};
  responses.push({data:low},{data:low},{data:high});
  assert.equal((await wait(c.jfVideoImport(initial).job)).stage,'done');
  assert.equal((await wait(c.jfVideoImport(second).job)).stage,'failed','reject a lower rendition');
  assert.equal((await wait(c.jfVideoImport(second).job)).upgraded,true);
  assert.equal(read('catalog.items.length'),3);
  assert(!JSON.stringify(c.vaultReadJson(c.DATA_FILE)).includes('NEVER_SAVE'));
  c.loadCatalogAfterUnlock();
  assert.deepEqual({...c.jfVideoLookup(second.id)},{existing:true,width:720,height:1280});
  assert(c.jfVideoImport(second).existing);
  const old=read('catalog.items[0]');
  assert.equal(old.sourceUrl,first.url);
  old.originalName='renamed.mp4';
  assert(c.jfVideoImported(first.id),'renaming retains the stable X ID');
  delete read('catalog.items[2]').xVideoId;
  assert.equal(c.jfVideoLookup(second.id).width,720,'recognize the filename after a rescan');
  assert.equal(requests.length,5);
  const paths=['720x1280','hevc/720x1280','avc1','no.codec/720x1280'];
  for(const [index,format] of paths.entries()){
    const clip=xVideo(String(905+index));
    clip.url='https://x.com/i/status/'+id;
    clip.urls=[clip.urls[0].replace('avc1/720x1280',format)];
    clip.title='长标题 [x-123-456] '+'文'.repeat(250);
    responses.push({data:high});
    const saved=await wait(c.jfVideoImport(clip).job);
    assert.equal(saved.stage,'done',saved.error);
    const current=read('catalog.items.at(-1)');
    assert.equal(current.sourceUrl,clip.url);
    assert(current.title.length>88&&!current.title.includes('[x-123-456]'));
    assert(Buffer.byteLength(current.originalName)<=240);
    assert(current.originalName.endsWith(' ['+clip.id+'].mp4'));
  }
}
async function xGuards({c,read,requests,responses,wait}){
  const input=xVideo(),src=input.urls[0];
  for(const key of ['x-3','x-3-','x-1-NaN','x-'+id+'-1234567890123456789012345','x-12-34-56'])
    assert.throws(()=>c.jfVideoLookup(key),e=>e.status===400);
  for(const url of [input.url+'0',input.url.replace('x.com','notx.com'),body().url,
      'http://x.com/demo/status/'+id,'https://bad@x.com/demo/status/'+id])
    assert.throws(()=>c.jfVideoImport({...input,url}));
  const bad=[cdn,xVideo('904').urls[0],src.replace('https:','http:'),src.replace('.mp4','.m3u8'),
    src.replace('video.twimg.com','video.twimg.com.example.org'),src.replace('.com/','.com:8080/'),
    src.replace('video.','foo@video.'),src.replace('/vid/','/pl/'),src.replace('/pu/','/pu/%2f/')];
  for(const url of bad)assert.throws(()=>c.jfVideoImport({...input,urls:[src,url]}));
  assert.throws(()=>c.jfVideoImport(body(id,[src])));
  assert.equal(requests.length,0);
  for(const [clip,location] of [...bad.map(url=>[input,url]),[body(),src]]){
    responses.push({status:302,headers:{location}});
    assert.equal((await wait(c.jfVideoImport(clip).job)).stage,'failed');
  }
  assert.equal(requests.length,bad.length+1,'invalid redirects must never be requested');
  assert.equal(read('catalog.items.length'),0);
}
async function failures({c,read,root,requests,responses,wait}){
  const bad=['http://v3.douyinvod.com/a','https://douyinvod.com.example.org/a',
    'https://bad@v3.douyinvod.com/a','https://v3.douyinvod.com:8443/a','https://127.0.0.1/v'];
  for(const url of bad)assert.throws(()=>c.jfVideoImport(body(id,[url])));
  assert.throws(()=>c.jfVideoImport({...body(),id:123}));
  assert.throws(()=>c.jfVideoImport({...body(),url:'https://www.douyin.com/video/99'}));
  assert.throws(()=>c.jfVideoImport(body(id,Array(7).fill(cdn))));
  assert.throws(()=>c.jfVideoImportStatus('unknown'));
  assert.equal(requests.length,0);
  const fail=async(input=body())=>{
    const result=await wait(c.jfVideoImport(input).job);
    assert.equal(result.stage,'failed');
    assert(result.error&&!result.error.includes(root));
    assert.equal(read('catalog.items.length'),0);
    assert(!c.jfVideoImported(id));
  };
  const link=c.fs.linkSync;
  c.fs.linkSync=()=>{throw Object.assign(Error('unsupported'),{code:'ENOTSUP'});};
  await fail();
  c.fs.linkSync=link;
  assert.equal(requests.length,0,'unsupported volume should fail before downloading');
  await fail(body(id,['https://private.douyinvod.com/a']));
  assert.equal(requests.length,0);
  for(const reply of [
    {status:302,headers:{location:bad[1]}},{status:302,headers:{location:bad[0]}},
    {status:206},{headers:{'content-length':'536870913'}},{headers:{'content-length':'20000'}},
    {headers:{'content-type':'text/html'}},{headers:{'content-encoding':'gzip'}},
    {error:Error('network failure '+cdn)},{data:Buffer.from('<html>error</html>')},
    {data:movie().subarray(0,100)},{data:movie('soun')},{data:movie('vide','encv')},
    {data:movie('vide','avc1',true)},{data:movie('vide','avc1',false,true)}
  ]){
    responses.push(reply);
    await fail();
  }
  responses.push({data:movie()});
  const save=c.saveCatalog;
  c.saveCatalog=()=>{throw Error('fail first publication');};
  await fail();
  c.saveCatalog=save;
  assert.equal(fs.readdirSync(root).length,1,'rollback only the newly linked file');
  const collision=path.join(root,'测试作者 - 视频样例 [dy-'+id+'].mp4');
  fs.writeFileSync(collision,'unrelated');
  responses.push({data:movie()});
  await fail();
  assert.equal(fs.readFileSync(collision,'utf8'),'unrelated');
}
(async()=>{
  await trial(false,proxySettings);
  await trial(false,xGuards);
  await trial(false,xImport);
  await trial(true,xImport);
  await trial(false,success);
  await trial(true,success);
  await trial(false,resolution);
  await trial(false,upgrade);
  await trial(true,upgrade);
  await trial(false,failures);
  await trial(false,diskSpace);
  await trial(false,transferLimits,movie().length);
  await trial(false,interruptions);
  console.log('PASS Douyin and X public MP4: source binding, multi-video posts, HTTPS/DNS, deadlines, interrupted transfer fallback, stream limits, actual resolution, deduplication, original/Hash upgrades and rollback');
})().catch(error=>{console.error(error);process.exitCode=1;});
