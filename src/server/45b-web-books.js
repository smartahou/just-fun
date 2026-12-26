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
    const info={webUrl:source,title:title.slice(0,160)};
    if(jfWebMetadata.size>=10000)jfWebMetadata.clear();
    jfWebMetadata.set(key,info);
    return info;
  }catch{return null;} // A renamed or third-party EPUB remains a normal book.
}

async function jfWebIllustrations(urls,signal){
  const assets=Array(urls.length).fill(null);
  let cursor=0,bytes=0;
  const max=24*1024*1024;
  const end=AbortSignal.any([signal,AbortSignal.timeout(22000)]);
  async function next(){
    while(cursor<urls.length&&!end.aborted&&bytes<max){
      const i=cursor++;
      try{
        const {data,type}=await jfWebFetch(urls[i],{image:true,signal:end});
        bytes+=data.length;
        if(bytes<=max)assets[i]={type,data};
      }catch{} // Preserve prose and alt text if an illustration is unavailable.
    }
  }
  await Promise.all(Array.from({length:4},next));
  return assets;
}
function jfWebBuild(page,source,signal){
  const {Worker}=require('node:worker_threads');
  const script=Buffer.from('__JUSTFUN_WEB_ARTICLE_WORKER__','base64').toString();
  return new Promise((resolve,reject)=>{
    const worker=new Worker(script,{eval:true,resourceLimits:{maxOldGenerationSizeMb:128},
      workerData:{source,key:jfWebKey(source),url:page.url,type:page.type,content:page.text}});
    let finished=false;
    function stop(){finish(jfReaderError(504,'导入已取消或超时'));}
    function finish(error,value){
      if(finished)return;
      finished=true;
      signal.removeEventListener('abort',stop);
      worker.terminate().catch(()=>{});
      if(error)reject(error);else resolve(value);
    }
    worker.on('error',()=>finish(jfReaderError(422,'未能提取正文，请尝试公开的静态文章页')));
    worker.on('exit',()=>finish(jfReaderError(422,'文章过于复杂，未能完成排版')));
    worker.on('message',async result=>{
      if(result.book)return finish(null,result);
      try{
        const assets=await jfWebIllustrations(result.images,signal);
        if(!finished)worker.postMessage(assets);
      }catch{finish(jfReaderError(422,'文章插图处理失败'));}
    });
    signal.addEventListener('abort',stop,{once:true});
    if(signal.aborted)stop();
  });
}
async function jfWebDownload(url,signal){
  const weekly=/^(?:www\.)?ruanyifeng\.com$/.test(url.hostname)&&
    /^\/blog\/\d{4}\/\d{2}\/weekly-issue-(\d{1,5})\.html$/.exec(url.pathname);
  try{
    const page=await jfWebFetch(url.href,{signal,timeoutMs:weekly?8000:12000});
    if(weekly&&!page.text.includes('科技爱好者周刊'))throw jfReaderError(422,'周刊页面没有正文');
    return await jfWebBuild(page,url.href,signal);
  }catch(error){
    if(!weekly||signal.aborted||![422,502,504].includes(error.status))throw error;
    // Ruanyifeng publishes the same weekly in his own public repository.
    // Only the decimal issue number is used. Do not forward the query string.
    const archive='https://raw.githubusercontent.com/ruanyf/weekly/master/docs/issue-'+weekly[1]+'.md';
    const page=await jfWebFetch(archive,{signal});
    if(!page.text.startsWith('# 科技爱好者周刊'))throw error;
    return jfWebBuild({...page,type:'text/markdown'},url.href,signal);
  }
}
function jfWebStore(book,title,source,signal){
  const folder=path.join(targetDir,JF_WEB_FOLDER);
  const check=()=>{
    const st=fs.lstatSync(folder);
    if(!st.isDirectory()||st.isSymbolicLink()||fs.realpathSync(folder)!==path.join(fs.realpathSync(targetDir),JF_WEB_FOLDER))
      throw jfReaderError(403,'网页收藏目录必须是媒体库中的普通文件夹');
  };
  if(!fs.existsSync(folder))fs.mkdirSync(folder);
  check();
  const name=('网页 · '+title.replace(/[<>:"/\\|?*\x00-\x1f\u202a-\u202e\u2066-\u2069]/g,' ').replace(/\s+/g,' ').trim()).slice(0,72);
  const file=path.join(folder,name+' [jf-'+jfWebKey(source)+'].epub');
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
}

let jfWebBusy=false;
async function jfWebImport(req,res,port){
  if(!['127.0.0.1','::ffff:127.0.0.1','::1'].includes(req.socket.remoteAddress)||
      !['127.0.0.1:'+port,'localhost:'+port,'[::1]:'+port].includes(req.headers.host))
    throw jfReaderError(403,'请在运行 Just Fun 的电脑上导入网页');
  const body=await parseBody(req);
  if(res.destroyed)throw jfReaderError(400,'导入已取消');
  const url=jfWebUrl(body?.url);
  if(jfWebBusy)throw jfReaderError(409,'正在导入另一篇网页，请稍后再试');
  jfWebBusy=true;
  const close=new AbortController();
  const signal=AbortSignal.any([close.signal,AbortSignal.timeout(48000)]);
  const cancel=()=>close.abort();
  res.once('close',cancel);
  try{
    const find=list=>list.books.find(b=>b.webUrl===url.href);
    const shelf=await jfListBooks(true);
    signal.throwIfAborted();
    const existing=find(shelf);
    if(existing)return {ok:true,book:existing,existing:true,missingImages:0};
    if(shelf.truncated||shelf.total>=10000)throw jfReaderError(409,'书架已达到扫描上限，请先整理媒体库');
    const result=await jfWebDownload(url,signal);
    if(jfBookScanCache.pending)await jfBookScanCache.pending;
    signal.throwIfAborted();
    jfWebStore(result.book,result.title,url.href,signal);
    jfBookScanCache.value=null;
    const book=find(await jfListBooks(true));
    if(!book)throw jfReaderError(409,'已保存到网页收藏，请刷新书架');
    return {ok:true,book,existing:false,missingImages:result.missingImages};
  }catch(error){
    if(signal.aborted)throw jfReaderError(504,'导入已取消或超时');
    if(error.status)throw error;
    if(error.code==='EEXIST')throw jfReaderError(409,'收藏目录已有同名文件，未覆盖原文件');
    throw jfReaderError(500,'导入失败，请检查媒体目录的写入权限和剩余空间');
  }finally{res.off('close',cancel);jfWebBusy=false;}
}
