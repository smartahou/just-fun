// A web snapshot is an ordinary local EPUB. Use the normal shelf, reader,
// hash-name map and workspace. Reopening never depends on the network.
const JF_WEB_FOLDER='网页收藏';
const jfWebKey=source=>crypto.createHash('sha256').update(source).digest('hex').slice(0,16);
const jfWebMetadata=new Map();
function jfWebBookInfo(file,stat,stem){
  const match=/ \[jf-([0-9a-f]{16})\]$/.exec(stem);
  if(!match)return null;
  const key=file+'|'+stat.size+'|'+stat.mtimeMs;
  if(jfWebMetadata.has(key))return jfWebMetadata.get(key);
  try{
    // Only inspect our own small package descriptor, never a chapter or illustration.
    const zip=jfReaderZipIndex({file,size:stat.size});
    if(!(zip.entries.get('book.opf')?.unpacked<=65536))return null;
    const opf=zip.read('book.opf').toString('utf8');
    const source=jfReadingXmlDecode(/<dc:source>([^<]+)<\/dc:source>/.exec(opf)?.[1]||'');
    const title=jfReadingXmlDecode(/<dc:title>([^<]+)<\/dc:title>/.exec(opf)?.[1]||'');
    if(!title||jfWebUrl(source).href!==source||jfWebKey(source)!==match[1])return null;
    const info={webUrl:source,title:title.slice(0,160),
      webAuthor:jfReadingXmlDecode(/<dc:creator>([^<]+)<\/dc:creator>/.exec(opf)?.[1]||'').slice(0,100),
      webDate:/<dc:date>(\d{4}-\d{2}-\d{2})<\/dc:date>/.exec(opf)?.[1]||'',
      webMissing:Number(/<meta name="jf:missing" content="(\d{1,6})"/.exec(opf)?.[1]||0),
      webSavedAt:Number(/<dc:identifier id="id">urn:justfun:web:[a-f0-9]{16}:(\d{13})<\/dc:identifier>/.exec(opf)?.[1]||Math.floor(stat.mtimeMs)),
      webArchive:opf.includes('<meta name="jf:archive" content="weekly"/>'),
      webRepairable:zip.entries.has('META-INF/jf-missing.json')};
    if(jfWebMetadata.size>=10000)jfWebMetadata.clear();
    jfWebMetadata.set(key,info);
    return info;
  }catch{return null;} // A renamed or third-party EPUB remains a normal book.
}

// A preview holds only the fetched document, never a running worker. Saving
// uses exactly that response, even if the publisher changes the page meanwhile.
const jfWebPreviews=new Map();
function jfWebHoldPreview(source,page,preview){
  const token=crypto.randomUUID();
  while(jfWebPreviews.size>=4)jfWebPreviews.delete(jfWebPreviews.keys().next().value);
  // Keep decoded text only. The raw byte buffer may be another two MiB.
  const {url,type,title,author,text,archive}=page;
  jfWebPreviews.set(token,{source,page:{url,type,title,author,text,archive}});
  setTimeout(()=>jfWebPreviews.delete(token),180000).unref();
  return {ok:true,token,preview:{...preview,archive:!!archive}};
}
function jfWebLocal(req,port){
  if(!['127.0.0.1','::ffff:127.0.0.1','::1'].includes(req.socket.remoteAddress)||
      !['127.0.0.1:'+port,'localhost:'+port,'[::1]:'+port].includes(req.headers.host))
    throw jfReaderError(403,'请在运行 Just Fun 的电脑上导入网页');
}
function jfWebClipperZip(res){
  const data=Buffer.from('__JUSTFUN_WEB_CLIPPER__','base64');
  res.writeHead(200,{'Content-Type':'application/zip','Content-Length':data.length,
    'Content-Disposition':'attachment; filename="JustFun-Web-Clipper.zip"',
    'X-Content-Type-Options':'nosniff','Cache-Control':'no-store'});
  res.end(data);
}
let jfWebBusy=null;
function jfWebStatus(job){
  if(!job||job!==jfWebBusy?.job)throw jfReaderError(404,'没有正在处理的导入');
  return {ok:true,...jfWebBusy.status};
}
async function jfWebIllustrations(urls,ctx,initial=0){
  const assets=Array(urls.length).fill(null);
  let cursor=0,bytes=initial,done=0;
  const max=24*1024*1024;
  const end=AbortSignal.any([ctx.signal,AbortSignal.timeout(22000)]);
  const progress=()=>ctx.report({stage:'images',total:urls.length,done,saved:assets.filter(Boolean).length});
  async function next(){
    while(cursor<urls.length&&!end.aborted&&bytes<max){
      const i=cursor++;
      try{
        const {data,type}=await jfWebFetch(urls[i],{image:true,signal:end});
        if(bytes+data.length<=max){bytes+=data.length;assets[i]={type,data};}
      }catch{} // Preserve prose and alt text if an illustration is unavailable.
      done++;progress();
    }
  }
  progress();
  await Promise.all(Array.from({length:4},next));
  return assets;
}
function jfWebBuild(page,ctx){
  const {Worker}=require('node:worker_threads');
  const {source,signal,revision}=ctx;
  const script=Buffer.from('__JUSTFUN_WEB_ARTICLE_WORKER__','base64').toString();
  ctx.report({stage:'extract'});
  return new Promise((resolve,reject)=>{
    const worker=new Worker(script,{eval:true,resourceLimits:{maxOldGenerationSizeMb:128},
      workerData:{source,key:jfWebKey(source),revision,url:page.url,type:page.type,content:page.text,
        title:page.title,author:page.author,archive:page.archive,repair:page.repair}});
    let finished=false;
    function stop(){finish(jfReaderError(504,'导入已取消或超时'));}
    function finish(error,value){
      if(finished)return;
      finished=true;
      signal.removeEventListener('abort',stop);
      worker.terminate().catch(()=>{});
      if(error)reject(error);else resolve(value);
    }
    worker.on('error',()=>finish(jfReaderError(422,page.repair?'无法读取配图记录，请尝试获取新版':'未能提取正文，请尝试浏览器采集或粘贴正文')));
    worker.on('exit',()=>finish(jfReaderError(422,'文章过于复杂，未能完成排版')));
    worker.on('message',async result=>{
      if(result.noImages)return finish(jfReaderError(502,'这次没有取到缺失的图片，原版已保留'));
      if(result.book)return finish(null,result);
      if(ctx.preview){
        const {images,...preview}=result;
        return finish(null,jfWebHoldPreview(source,page,preview));
      }
      try{
        const assets=await jfWebIllustrations(result.images,ctx,page.repair?.bytes);
        ctx.report({stage:'package'});
        if(!finished)worker.postMessage(assets);
      }catch{finish(jfReaderError(422,'文章插图处理失败'));}
    });
    signal.addEventListener('abort',stop,{once:true});
    if(signal.aborted)stop();
  });
}
async function jfWebDownload(url,ctx){
  const {signal}=ctx;
  const weekly=/^(?:www\.)?ruanyifeng\.com$/.test(url.hostname)&&
    /^\/blog\/\d{4}\/\d{2}\/weekly-issue-(\d{1,5})\.html$/.exec(url.pathname);
  try{
    ctx.report({stage:'fetch'});
    const page=await jfWebFetch(url.href,{signal,timeoutMs:weekly?8000:12000});
    if(weekly&&!page.text.includes('科技爱好者周刊'))throw jfReaderError(422,'周刊页面没有正文');
    return await jfWebBuild(page,ctx);
  }catch(error){
    if(!weekly||signal.aborted||![422,502,504].includes(error.status))throw error;
    ctx.report({stage:'archive'});
    const archive='https://raw.githubusercontent.com/ruanyf/weekly/master/docs/issue-'+weekly[1]+'.md';
    const page=await jfWebFetch(archive,{signal});
    if(!page.text.startsWith('# 科技爱好者周刊'))throw error;
    return jfWebBuild({...page,type:'text/markdown',author:'阮一峰',archive:true},ctx);
  }
}

// Only our small, uncompressed web EPUB layout is eligible for image repair.
// Revalidate every URL at download time and never trust archive paths.
function jfWebRepairSource({info,file,stat}){
  const invalid=()=>jfReaderError(422,'这一版没有可用的补图记录，请尝试获取新版');
  if(!info.webRepairable||stat.size>32*1024*1024)throw invalid();
  const zip=jfReaderZipIndex({file,size:stat.size}),files={};
  let bytes=0,total=0;
  for(const [name,entry] of zip.entries){
    if(!/^(?:mimetype|META-INF\/(?:container\.xml|jf-missing\.json)|book\.opf|(?:nav|ch\d{1,3})\.xhtml|images\/\d{1,2}\.(?:png|jpg|webp|gif))$/.test(name)||
        entry.method!==0||(total+=entry.unpacked)>32*1024*1024)throw invalid();
    if(name.startsWith('images/'))bytes+=entry.unpacked;
    files[name]=zip.read(name);
  }
  let missing;
  try{missing=JSON.parse(files['META-INF/jf-missing.json'].toString());}catch{throw invalid();}
  if(!Array.isArray(missing)||!missing.length||missing.length>48||bytes>24*1024*1024||
     !missing.every(m=>Number.isInteger(m?.index)&&m.index>=0&&m.index<48&&typeof m.url==='string'&&m.url.length<=4096)||
     new Set(missing.map(m=>m.index)).size!==missing.length)throw invalid();
  return {title:info.title,repair:{files,bytes,missing,count:info.webMissing}};
}
function jfWebCapturedPage(body,source){
  const html=body.html;
  if(typeof html!=='string'||!html.trim()||html.length>600000||Buffer.byteLength(html)>2*1024*1024)
    throw jfReaderError(413,'采集内容为空或过长，请缩小选择范围');
  return {url:source,text:html,title:typeof body.title==='string'?body.title.slice(0,160):'',type:'text/html'};
}

function jfWebStore(book,title,source,signal,revision=''){
  const folder=path.join(targetDir,JF_WEB_FOLDER);
  const check=()=>{
    const st=fs.lstatSync(folder);
    if(!st.isDirectory()||st.isSymbolicLink()||fs.realpathSync(folder)!==path.join(fs.realpathSync(targetDir),JF_WEB_FOLDER))
      throw jfReaderError(403,'网页收藏目录必须是媒体库中的普通文件夹');
  };
  if(!fs.existsSync(folder))fs.mkdirSync(folder);
  check();
  const name=Array.from('网页 · '+title.replace(/[<>:"/\\|?*\x00-\x1f\u202a-\u202e\u2066-\u2069]/g,' ').replace(/\s+/g,' ').trim()).slice(0,48).join('');
  const file=path.join(folder,name+(revision?' · '+revision:'')+' [jf-'+jfWebKey(source)+'].epub');
  const temp=path.join(folder,'.'+crypto.randomUUID()+'.tmp');
  // The scanner ignores unfinished files. Link publishes a complete file
  // without replacing anything, even if another file appeared mid-import.
  const fd=fs.openSync(temp,'wx',0o600);
  try{
    try{fs.writeFileSync(fd,book);}finally{fs.closeSync(fd);}
    signal.throwIfAborted();
    check();
    try{fs.linkSync(temp,file);}
    catch(error){
      if(!['ENOTSUP','EOPNOTSUPP','EPERM','ENOSYS'].includes(error.code))throw error;
      fs.copyFileSync(temp,file,fs.constants.COPYFILE_EXCL);
    }
  }finally{fs.unlinkSync(temp);}
  return jfWebKey(JF_WEB_FOLDER+'/'+path.basename(file));
}

async function jfWebImport(req,res,port,preview=false){
  jfWebLocal(req,port);
  const body=await parseBody(req);
  if(res.destroyed)throw jfReaderError(400,'导入已取消');
  const url=jfWebUrl(body?.url),source=url.href;
  if(jfWebBusy)throw jfReaderError(409,'正在导入另一篇网页，请稍后再试');
  const job=typeof body.job==='string'&&/^[a-f0-9-]{32,36}$/i.test(body.job)?body.job:crypto.randomUUID();
  const active=jfWebBusy={job,status:{stage:'scan'}};
  const close=new AbortController();
  const signal=AbortSignal.any([close.signal,AbortSignal.timeout(48000)]);
  const cancel=()=>close.abort();
  res.once('close',cancel);
  try{
    const shelf=await jfListBooks(true);
    signal.throwIfAborted();
    const existing=shelf.books.filter(b=>b.webUrl===source).sort((a,b)=>b.webSavedAt-a.webSavedAt)[0];
    const priorId=body.refreshId||body.repairId;
    const prior=priorId?await jfBookFindById(priorId):null;
    if(prior&&prior.info.webUrl!==source)throw jfReaderError(409,'原文地址已变化，请重新选择');
    const cached=body.token?jfWebPreviews.get(body.token):null;
    if(body.token&&(preview||body.repairId||cached?.source!==source))throw jfReaderError(409,'预览已过期，请重新预览');
    if(!preview&&!prior&&existing&&(body.html!==undefined||cached))
      throw jfReaderError(409,'已有同源文章，请先预览再另存新版');
    if(!preview&&!prior&&existing)
      return {ok:true,book:existing,existing:true,missingImages:existing.webMissing};
    if(shelf.truncated||shelf.total>=10000)throw jfReaderError(409,'书架已达到扫描上限，请先整理媒体库');
    // A shelf ID is derived from the path. Even a first save after deletion
    // must not recycle the ID of a different article with the same title.
    const revision=String(Date.now());
    const ctx={source,signal,preview,revision,report:status=>{active.status=status;}};
    let result;
    if(body.repairId){
      if(preview||body.refreshId)throw jfReaderError(400,'请单独补全配图');
      result=await jfWebBuild(jfWebRepairSource(prior),ctx);
    }else if(body.token){
      result=await jfWebBuild(cached.page,ctx);
    }else if(body.html!==undefined){
      result=await jfWebBuild(jfWebCapturedPage(body,source),ctx);
    }else result=await jfWebDownload(url,ctx);
    if(preview)return {...result,existing:existing||null};
    ctx.report({stage:'save'});
    if(jfBookScanCache.pending)await jfBookScanCache.pending;
    signal.throwIfAborted();
    const id=jfWebStore(result.book,result.title,source,signal,revision);
    if(body.token)jfWebPreviews.delete(body.token);
    jfBookScanCache.value=null;
    const book=(await jfListBooks(true)).books.find(b=>b.id===id&&b.webUrl===source);
    if(!book)throw jfReaderError(409,'已保存到网页收藏，请刷新书架');
    return {ok:true,book,existing:false,missingImages:result.missingImages,restored:result.restored};
  }catch(error){
    if(signal.aborted)throw jfReaderError(504,'导入已取消或超时');
    if(error.status)throw error;
    if(error.code==='EEXIST')throw jfReaderError(409,'收藏目录已有同名文件，未覆盖原文件');
    throw jfReaderError(500,'导入失败，请检查媒体目录的写入权限和剩余空间');
  }finally{res.off('close',cancel);jfWebBusy=null;}
}
