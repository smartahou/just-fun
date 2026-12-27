// Test painted area, not text length. A scan with a hidden OCR layer is
// still a scan, while a vector page with a small logo should stay sharp.
async function jfPdfScanPixels(page,ops){
  const list=await page.getOperatorList();
  const [x,y,right,bottom]=page.view;
  const pageArea=Math.abs((right-x)*(bottom-y));
  const area=m=>Math.abs(m[0]*m[3]-m[1]*m[2]);
  const stack=[];
  let scale=1,painted=0,pixels=0;
  for(let i=0;i<list.fnArray.length;i++){
    const fn=list.fnArray[i],args=list.argsArray[i];
    if(fn===ops.save)stack.push(scale);
    else if(fn===ops.paintFormXObjectBegin){
      stack.push(scale);
      if(args[0])scale*=area(args[0]);
    }else if(fn===ops.restore||fn===ops.paintFormXObjectEnd)scale=stack.pop()??1;
    else if(fn===ops.transform)scale*=area(args);
    else if(fn===ops.paintImageXObject||fn===ops.paintInlineImageXObject||fn===ops.paintImageMaskXObject){
      painted+=scale;
      pixels+=fn===ops.paintImageXObject?args[1]*args[2]:args[0].width*args[0].height;
    }
  }
  // Only resample when images cover the whole sheet. Preserve the rendered
  // resolution on mixed pages with headings or vector notes in the margins.
  if(painted<pageArea*.45)return 0;
  return painted>=pageArea*.98&&pixels>0?pixels:Infinity;
}

const jfPdfScan=(()=>{
  const button=document.getElementById('jfPdfSharpen');
  // Keep the original PDF.js canvas for captures. Reuse enhanced views by
  // moving them, never by copying their pixels or reloading a PDF page.
  const views=new Map(),standbyPixels=jfPdfJsPagePixels;
  let worker=null,job=null,timer=0,queued=null,lastIndex=null,direction=1;
  function describe(){
    const state=jfPdfJsState,current=state.pages.get(jfDeskChapter);
    const busy=!!job&&job.record===current;
    const label=!state.sharp?'开启锐化与扫描页本地 AI 增强':
      busy?'正在本地增强扫描页':current?.scanCanvas?'本地 AI 已增强 · 点击还原':'已锐化 · 点击还原';
    if(button.title===label&&button.hasAttribute('aria-busy'))return;
    button.title=label;
    button.setAttribute('aria-label','PDF '+label);
    button.setAttribute('aria-busy',String(busy));
  }
  function restore(record){
    if(record.scanCanvas){
      record.scanCanvas.replaceWith(record.canvas);
      record.scanCanvas=null;
    }
  }
  function release(record){
    restore(record);
    views.get(record).view.width=0;
    views.delete(record);
  }
  function evict(record){
    if(job?.record===record)stop();
    if(views.has(record))release(record);
  }
  function syncViews(targets){
    const indices=targets.length?targets.map(r=>r.index):[jfDeskChapter];
    const before=Math.min(...indices)-1,after=Math.max(...indices)+1;
    let available=standbyPixels;
    for(const [record,{canvas,view}] of views){
      if(jfPdfJsState.pages.get(record.index)!==record||record.canvas!==canvas){
        release(record);
      }else if(targets.includes(record)){
        if(!record.scanCanvas){
          canvas.replaceWith(view);
          record.scanCanvas=view;
        }
      }else if((record.index===before||record.index===after)&&view.width*view.height<=available){
        restore(record);
        available-=view.width*view.height;
      }else release(record);
    }
    // Never evict a nearby page or enqueue PDF.js work just to speculate.
    if(!targets.length||document.hidden)return;
    const next=jfPdfJsState.pages.get(direction>0?after:before);
    if(next?.status!=='ready'||!next.scanPixels||views.has(next))return;
    // Match enhance() in pdf-scan-worker.js. At high zoom the source
    // canvas can be many times larger than the retained worker output.
    const {width,height}=next.canvas;
    const scale=Math.min(1,Math.sqrt(next.scanPixels/(width*height))*1.4);
    if(Math.round(width*scale)*Math.round(height*scale)<=available)return next;
  }
  function stop(){
    worker?.terminate();worker=null;job=null;
  }
  function reset(){
    clearTimeout(timer);
    queued=null;lastIndex=null;direction=1;
    stop();
    for(const record of views.keys())release(record);
    describe();
  }
  function visible(){
    const bounds=jfReadCenter.getBoundingClientRect(),pages=[];
    for(const r of jfPdfJsState.pages.values()){
      if(!r.scanPixels||r.status!=='ready')continue;
      const b=r.el.getBoundingClientRect();
      const height=Math.min(b.bottom,bounds.bottom)-Math.max(b.top,bounds.top);
      if(height>0)pages.push({record:r,height});
    }
    return pages.sort((a,b)=>b.height-a.height).slice(0,2).map(item=>item.record);
  }
  function schedule(){
    if(!jfPdfJsState.sharp||!jfPdfJsState.doc)return;
    const targets=visible();
    if(targets.length){
      const index=targets[0].index;
      if(index!==lastIndex)direction=index>0&&index<lastIndex?-1:1;
      lastIndex=index;
    }
    const next=syncViews(targets);
    const missing=targets.find(r=>!r.scanCanvas);
    const record=missing||next;
    // A warm hit is already attached in the scroll frame. Keep working on
    // the same visible page during slow scrolling, but only speculate at rest.
    if(job&&!targets.includes(job.record)&&job.record!==record)stop();
    if(missing&&queued===missing)return;
    clearTimeout(timer);
    queued=null;
    if(!job&&record){
      queued=missing;
      timer=setTimeout(()=>{queued=null;pump(record);},missing?90:500);
    }
    describe();
  }
  function valid(task){
    const {record,canvas}=task,state=jfPdfJsState;
    if(job!==task)return false;
    if(state.sharp&&record.canvas===canvas&&state.pages.get(record.index)===record)return true;
    stop();describe();schedule();
    return false;
  }
  function finish(task,result){
    if(!valid(task)){result?.close?.();return;}
    const {record,canvas}=task;
    if(!result){
      record.scanPixels=0;
      record.el.classList.remove('jfPdfScanPage');
    }
    else{
      const view=canvas.cloneNode(false);
      view.width=result.width;view.height=result.height;
      view.className='jfPdfScanResult';
      if(result.rgba){
        const image=new ImageData(result.rgba,result.width,result.height);
        view.getContext('2d',{alpha:false}).putImageData(image,0,0);
      }else view.getContext('bitmaprenderer').transferFromImageBitmap(result);
      views.set(record,{canvas,view});
    }
    // A reusable idle worker must not keep the last page's two canvases alive.
    worker.onmessage=worker.onmessageerror=worker.onerror=null;
    job=null;
    schedule();
  }
  function fallback(task,error){
    if(job!==task)return;
    console.warn('[PDF 扫描增强] 保留普通锐化',error);
    task.record.scanPixels=0;
    task.record.el.classList.remove('jfPdfScanPage');
    stop();describe();schedule();
  }
  // Some WebKit builds support PDF.js and Workers but lack OffscreenCanvas.
  // Read back at most 16 MiB on the main thread. Keep inference and the
  // paper/illustration checks in the same Worker as the bitmap path.
  function sendPixels(canvas,pixels){
    const {width,height}=canvas,area=width*height;
    const ratio=Math.sqrt(pixels/area);
    const scale=Math.min(1,ratio*1.4,Math.sqrt(4000000/area));
    const w=Math.round(width*scale),h=Math.round(height*scale);
    if(w<32||h<32)throw Error('扫描页过小');
    const out=document.createElement('canvas');
    out.width=w;out.height=h;
    const ctx=out.getContext('2d',{alpha:false,willReadFrequently:true});
    try{
      if(ratio<scale&&ratio*1.4<1){
        // Sample source pixel centres before enlarging a low-resolution scan.
        const sample=document.createElement('canvas');
        sample.width=Math.round(width*ratio);sample.height=Math.round(height*ratio);
        const input=sample.getContext('2d',{alpha:false});
        input.imageSmoothingEnabled=false;
        input.drawImage(canvas,0,0,sample.width,sample.height);
        ctx.imageSmoothingQuality='high';
        ctx.drawImage(sample,0,0,w,h);
        sample.width=0;
      }else ctx.drawImage(canvas,0,0,w,h);
      const rgba=ctx.getImageData(0,0,w,h).data;
      worker.postMessage({rgba,width:w,height:h,pixels},[rgba.buffer]);
    }finally{out.width=0;}
  }
  async function pump(record){
    const state=jfPdfJsState;
    if(!state.sharp||!state.doc||job||state.pages.get(record.index)!==record||!record.canvas||!record.scanPixels)return;
    if(document.hidden&&!visible().includes(record))return;
    const task=job={record,canvas:record.canvas};
    describe();
    try{
      if(!worker){
        const code='('+jfPdfScanWorker.toString()+')('+JSON.stringify(jfPdfScanModel)+')';
        const url=URL.createObjectURL(new Blob([code],{type:'text/javascript'}));
        try{worker=new Worker(url);}finally{URL.revokeObjectURL(url);}
      }
      worker.onmessage=e=>{try{finish(task,e.data);}catch(error){fallback(task,error);}};
      worker.onmessageerror=()=>fallback(task,'无法读取增强结果');
      worker.onerror=e=>{e.preventDefault();fallback(task,e.message);};
      if(typeof OffscreenCanvas==='undefined'||typeof ImageBitmapRenderingContext==='undefined'||
          typeof createImageBitmap!=='function')return sendPixels(task.canvas,record.scanPixels);
      const bitmap=await createImageBitmap(task.canvas);
      if(!valid(task)){bitmap.close();return;}
      worker.postMessage({bitmap,pixels:record.scanPixels},[bitmap]);
    }catch(error){fallback(task,error);}
  }
  return {reset,schedule,evict};
})();
