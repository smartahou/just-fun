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
  let worker=null,job=null,timer=0;
  function describe(){
    const state=jfPdfJsState,current=state.pages.get(jfDeskChapter);
    const busy=!!job&&job.record===current;
    const label=!state.sharp?'开启锐化与扫描页本地 AI 增强':
      busy?'正在本地增强扫描页':current?.scanCanvas?'本地 AI 已增强 · 点击还原':'已锐化 · 点击还原';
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
  function stop(){
    worker?.terminate();worker=null;job=null;
  }
  function reset(){
    clearTimeout(timer);
    stop();
    for(const record of jfPdfJsState.pages.values())restore(record);
    describe();
  }
  function schedule(){
    if(!jfPdfJsState.sharp)return;
    clearTimeout(timer);
    timer=setTimeout(pump,90);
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
  function valid(task){
    const {record,canvas}=task,state=jfPdfJsState;
    if(job!==task)return false;
    if(state.sharp&&record.canvas===canvas&&state.pages.get(record.index)===record)return true;
    stop();describe();schedule();
    return false;
  }
  function finish(task,result){
    if(!valid(task)){result?.close();return;}
    const {record,canvas}=task;
    if(!result){
      record.scanPixels=0;
      record.el.classList.remove('jfPdfScanPage');
    }
    else if(visible().includes(record)){
      const view=canvas.cloneNode(false);
      view.width=result.width;view.height=result.height;
      view.className='jfPdfScanResult';
      view.getContext('bitmaprenderer').transferFromImageBitmap(result);
      canvas.replaceWith(view);
      record.scanCanvas=view;
    }else result.close();
    // A reusable idle worker must not keep the last page's two canvases alive.
    worker.onmessage=worker.onmessageerror=worker.onerror=null;
    job=null;
    describe();schedule();
  }
  function fallback(task,error){
    if(job!==task)return;
    console.warn('[PDF 扫描增强] 保留普通锐化',error);
    task.record.scanPixels=0;
    task.record.el.classList.remove('jfPdfScanPage');
    stop();describe();schedule();
  }
  async function pump(){
    const state=jfPdfJsState;
    if(!state.sharp||!state.doc)return;
    const targets=visible();
    for(const record of state.pages.values())if(!targets.includes(record))restore(record);
    if(job&&!targets.includes(job.record))stop();
    describe();
    if(job)return;
    const record=targets.find(r=>!r.scanCanvas);
    if(!record)return;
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
      const bitmap=await createImageBitmap(task.canvas);
      if(!valid(task)){bitmap.close();return;}
      worker.postMessage({bitmap,pixels:record.scanPixels},[bitmap]);
    }catch(error){fallback(task,error);}
  }
  return {reset,schedule};
})();
