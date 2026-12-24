// Export lives entirely in this library process. No staging files, arbitrary
// input/output paths or dependency downloads during a request.
const jfPdfExportRequest=(()=>{
  const workerSource='__JUSTFUN_PDF_EXPORT_WORKER__';
  const jobs=new Map();
  const maxBytes=256*1024*1024,lifetime=15*60*1000;
  const labels={balanced:'均衡',compact:'轻量',clear:'清晰'};
  let active=null;

  function finish(entry,status,error='',bytes=null){
    if(active!==entry)return;
    active=null;
    clearTimeout(entry.timer);
    entry.worker.terminate().catch(()=>{});
    entry.worker=null;
    entry.bytes=bytes;
    const ttl=status==='ready'?lifetime:60000;
    Object.assign(entry.job,{status,error,expiresAt:Date.now()+ttl,outputBytes:bytes?.byteLength||0});
    entry.timer=setTimeout(()=>jobs.delete(entry.job.id),ttl);
    entry.timer.unref();
  }

  function launch(handle,info,stat,mode){
    // Re-check after asynchronous book and file resolution.
    if(active)throw jfReaderError(409,'有一本书正在优化，请稍后再试');
    const retained=[...jobs.values()].reduce((sum,item)=>sum+item.job.outputBytes,0);
    if(retained>maxBytes||jobs.size>=32)throw jfReaderError(429,'导出缓存已满，请先释放已完成的副本或稍后再试');
    const job={id:crypto.randomUUID(),bookId:info.id,mode,status:'running',page:0,total:0,
      sourceBytes:stat.size,outputBytes:0,images:0,enhanced:0,error:''};
    const worker=new (require('node:worker_threads').Worker)(Buffer.from(workerSource,'base64').toString(),{
      eval:true,workerData:{handle,mode,maxBytes,size:stat.size,mtime:stat.mtimeMs},
      transferList:[handle],resourceLimits:{maxOldGenerationSizeMb:512}
    });
    const entry={job,worker,bytes:null,stamp:stat.mtimeMs};
    jobs.set(job.id,entry);
    active=entry;
    entry.timer=setTimeout(()=>finish(entry,'failed','处理超时，请尝试轻量模式'),60*60*1000);
    worker.on('message',message=>{
      if(active!==entry)return;
      if(message.error){finish(entry,'failed',message.error);return;}
      const {page,total,images,enhanced,output}=message;
      Object.assign(job,{page,total,images,enhanced});
      // The worker transferred ownership. Keep its view without blocking
      // the server on another full PDF copy.
      if(output)finish(entry,'ready','',Buffer.from(output.buffer,output.byteOffset,output.byteLength));
    });
    worker.on('error',()=>finish(entry,'failed','无法完成 PDF 导出，请检查文件或尝试轻量模式'));
    worker.on('exit',()=>finish(entry,'failed','导出进程已结束'));
    return job;
  }

  async function start(req){
    const body=await parseBody(req).catch(()=>{throw jfReaderError(400,'请求格式错误');});
    const {id,mode='balanced'}=body||{};
    if(typeof id!=='string'||typeof mode!=='string'||!Object.hasOwn(labels,mode))
      throw jfReaderError(400,'书籍编号或优化方式无效');
    const {info,file,stat}=await jfBookFindById(id);
    if(info.ext!=='PDF')throw jfReaderError(415,'只支持 PDF 书籍');
    if(!stat.size||stat.size>maxBytes)throw jfReaderError(413,'请选择非空且不超过 256 MiB 的 PDF');
    // Pass a verified read-only handle, never a user-supplied path.
    const handle=await fs.promises.open(file,'r').catch(()=>{throw jfReaderError(404,'原书无法打开');});
    try{
      const actual=await handle.stat();
      if(actual.ino!==stat.ino||actual.dev!==stat.dev||actual.size!==stat.size||actual.mtimeMs!==stat.mtimeMs)
        throw jfReaderError(409,'书籍已变化，请刷新书架');
      return launch(handle,info,stat,mode);
    }catch(error){
      await handle.close();
      throw error;
    }
  }

  return async (req,res,url)=>{
    if(!jfEnhanceLocalRequest(req))throw jfReaderError(403,'请在本机优化书籍');
    const file=url.pathname.endsWith('/file');
    if(!file&&req.method==='POST'){
      sendJson(res,{ok:true,job:await start(req)},202);
      return;
    }
    if(!file&&req.method==='GET'&&!url.searchParams.has('job')){
      sendJson(res,{ok:true,jobs:Array.from(jobs.values(),entry=>entry.job)});
      return;
    }
    if(req.method!=='GET'&&(file||req.method!=='DELETE'))throw jfReaderError(405,'请求方式错误');
    const entry=jobs.get(url.searchParams.get('job'));
    if(!entry)throw jfReaderError(404,'导出任务不存在或已过期');
    const {job}=entry;
    if(req.method==='DELETE'){
      if(active===entry)finish(entry,'cancelled');
      clearTimeout(entry.timer);
      jobs.delete(job.id);
      entry.bytes=null;
      sendJson(res,{ok:true,job:{...job,status:'cancelled',outputBytes:0}});
      return;
    }
    if(!file){sendJson(res,{ok:true,job});return;}
    if(!entry.bytes)throw jfReaderError(409,job.error||'副本尚未生成');
    const {info,stat}=await jfBookFindById(job.bookId);
    if(stat.size!==job.sourceBytes||stat.mtimeMs!==entry.stamp||!jobs.has(job.id))
      throw jfReaderError(409,'原书已变化或副本已失效');
    const filename=encodeURIComponent(info.title+' · '+labels[job.mode]+'.pdf').replace(/'/g,'%27');
    res.writeHead(200,{'Content-Type':'application/pdf','Content-Length':entry.bytes.length,
      'Content-Disposition':"attachment; filename=\"optimized.pdf\"; filename*=UTF-8''"+filename,
      'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'});
    res.end(entry.bytes);
  };
})();
