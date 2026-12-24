// Local scan restoration. A small trained network predicts a luminance
// correction, not characters. Keep PDF.js pixels for selections and exports.
function jfPdfScanWorker(model){
  const units=model.units.map(row=>new Float32Array(row));
  // Estimate illumination from the lighter part of each tile. Combine the
  // long row/column profiles to avoid treating an inset picture as a shadow.
  function balancePaper(ctx,luma,w,h,tint){
    const size=Math.max(12,Math.min(w,h)/36);
    const nx=Math.max(1,Math.round(w/size)),ny=Math.max(1,Math.round(h/size));
    const levels=new Float32Array(nx*ny),hist=new Uint32Array(256);
    const step=Math.max(1,Math.floor(size/14));
    for(let j=0;j<ny;j++)for(let i=0;i<nx;i++){
      hist.fill(0);
      let count=0;
      const right=Math.round((i+1)*w/nx),bottom=Math.round((j+1)*h/ny);
      for(let y=Math.round(j*h/ny);y<bottom;y+=step){
        for(let x=Math.round(i*w/nx);x<right;x+=step){
          hist[luma[y*w+x]]++;count++;
        }
      }
      let level=255,tail=count*.24;
      while(level>0&&(tail-=hist[level])>0)level--;
      levels[j*nx+i]=level;
    }
    const quantile=(data,f)=>data.sort()[Math.floor((data.length-1)*f)];
    const rows=new Float32Array(ny),cols=new Float32Array(nx);
    for(let j=0;j<ny;j++)rows[j]=quantile(levels.slice(j*nx,(j+1)*nx),.7);
    for(let i=0;i<nx;i++)cols[i]=quantile(Float32Array.from(rows,(_,j)=>levels[j*nx+i]),.7);
    const middle=quantile(rows.slice(),.7),bright=quantile(levels.slice(),.9);
    const target=Math.min(242,Math.max(bright,tint?232:0));
    if(!tint&&Math.min(...rows,...cols)>=target-12)return;
    // Interpolate between cell centres, including margins and strip seams.
    function profile(cells,length){
      const values=new Float32Array(length);
      // Black scanner borders are not evidence of the paper illumination.
      let first=0,last=cells.length-1;
      while(first<last&&cells[first]<90)first++;
      while(last>first&&cells[last]<90)last--;
      cells.fill(cells[first],0,first);
      cells.fill(cells[last],last+1);
      // A sudden step usually belongs to a panel or photograph. Do not
      // project that change in brightness across the entire row or column.
      if(cells.some((v,i)=>i&&Math.abs(v-cells[i-1])>36))return values.fill(middle);
      for(let p=0;p<length;p++){
        const x=(p+.5)*cells.length/length-.5;
        const i=Math.max(0,Math.min(cells.length-2,Math.floor(x)));
        values[p]=cells[i]+(x-i)*(cells[i+1]-cells[i]);
      }
      return values;
    }
    const across=profile(cols,w),down=profile(rows,h);
    // Retain two original rows to distinguish sharp faint marks from
    // diffuse show-through, even at the boundary between two strips.
    const history=new Uint8Array(w*2);
    for(let y=0;y<h;y+=256){
      const strip=ctx.getImageData(0,y,w,Math.min(256,h-y)),rgba=strip.data;
      for(let row=0;row<strip.height;row++)for(let x=0;x<w;x++){
        const p=(y+row)*w+x,i=(row*w+x)*4,v=luma[p];
        const slot=p%(2*w),above=history[slot];
        history[slot]=v;
        const base=across[x]+down[y+row]-middle;
        if(base<90||v<60)continue;
        const r=rgba[i],g=rgba[i+1],b=rgba[i+2];
        // Protect coloured annotations, especially pale ink on yellow paper.
        const spread=Math.max(r,g,b)-Math.min(r,g,b);
        const mismatch=tint?Math.abs(r-g-v*tint.rg)+Math.abs(g-b-v*tint.gb):spread;
        const strength=Math.min(1,(tint?53-mismatch:32-spread)/24,(base-90)/36,(v-60)/40);
        if(strength<=0)continue;
        const depth=Math.max(0,base-v);
        const gain=Math.min(85,Math.max(0,target-base))*.89;
        const light=Math.max(0,1-Math.max(0,depth-14)/110);
        // Feather the lift near dark ink and illustrations. Gently reduce
        // low-contrast background haze without thresholding pencil marks.
        let haze=0;
        if(depth<30&&x>1&&x<w-2&&p>=2*w&&p<luma.length-2*w){
          const below=luma[p+2*w],left=history[slot-2],right=luma[p+2];
          const edge=Math.max(Math.abs(above-v),Math.abs(below-v),Math.abs(left-v),Math.abs(right-v));
          const nearby=base-Math.min(v,above,below,left,right);
          haze=depth*.64*Math.max(0,Math.min(1,(26-nearby)/10,(15-edge)/9));
        }
        const lift=strength*(gain*light*light+haze);
        const fade=tint ? .52*light*strength : 0;
        rgba[i]=r+lift+(v-r)*fade;
        rgba[i+1]=g+lift+(v-g)*fade;
        rgba[i+2]=b+lift+(v-b)*fade;
        luma[p]=(77*rgba[i]+150*rgba[i+1]+29*rgba[i+2])>>8;
      }
      ctx.putImageData(strip,0,y);
    }
  }
  function enhance({bitmap,pixels}){
    // PDF.js can replicate individual pixels at high zoom. Sample the centre
    // of each source pixel before interpolation, so the model doesn't treat
    // block boundaries as strokes. Keep the existing page bitmap budget.
    const ratio=Math.sqrt(pixels/(bitmap.width*bitmap.height));
    const scale=Math.min(1,ratio*1.4);
    const w=Math.round(bitmap.width*scale),h=Math.round(bitmap.height*scale);
    if(w<32||h<32){bitmap.close();return null;}
    const out=new OffscreenCanvas(w,h);
    const ctx=out.getContext('2d',{alpha:false,willReadFrequently:true});
    if(scale<1){
      const source=new OffscreenCanvas(Math.round(bitmap.width*ratio),Math.round(bitmap.height*ratio));
      const sample=source.getContext('2d',{alpha:false});
      sample.imageSmoothingEnabled=false;
      sample.drawImage(bitmap,0,0,source.width,source.height);
      ctx.imageSmoothingQuality='high';
      ctx.drawImage(source,0,0,w,h);
      source.width=0;
    }else ctx.drawImage(bitmap,0,0);
    bitmap.close();
    const luma=new Uint8Array(w*h);
    let paper=0,color=0,samples=0,warm=0,rg=0,gb=0,warmColor=0;
    // Sample the page tint separately from marks and illustrations.
    for(let y=0;y<h;y+=256){
      const rgba=ctx.getImageData(0,y,w,Math.min(256,h-y)).data;
      for(let i=0,p=y*w;i<rgba.length;i+=4,p++){
        const r=rgba[i],g=rgba[i+1],b=rgba[i+2];
        luma[p]=(77*r+150*g+29*b)>>8;
        if(p%101===0){
          samples++;
          const v=luma[p],chroma=Math.max(r,g,b)-Math.min(r,g,b);
          const cream=v>=145&&r-b>=12&&r-b<90&&r>=g-2&&g>=b+3&&r-g<1.8*(g-b)+4;
          if(v>174||cream)paper++;
          if(chroma>54)color++;
          if(cream){
            warm++;rg+=(r-g)/v;gb+=(g-b)/v;
            if(chroma>54)warmColor++;
          }
        }
      }
    }
    // Skip full-page photos, dark artwork and predominantly coloured pages.
    const tint=warm>samples*.52?{rg:rg/warm,gb:gb/warm}:null;
    if(paper<samples*.52||color-(tint?warmColor:0)>samples*.22)return null;
    balancePaper(ctx,luma,w,h,tint);
    const a=luma;
    const ring=(p,x,y)=>(a[p-x]+a[p+x]+a[p-y]+a[p+y])*.25;
    const direction=(p,x,y)=>Math.abs(a[p-x]+a[p+x]-a[p-y]-a[p+y])*.5;
    const slope=(p,x,y)=>(Math.abs(a[p-x]-a[p+x])+Math.abs(a[p-y]-a[p+y]))*.5;
    const column=p=>(a[p]+a[p-w]+a[p+w])/3;
    const line=p=>(a[p]+a[p-1]+a[p+1])/3;
    for(let y=7;y<h-7;y+=256){
      const strip=ctx.getImageData(0,y,w,Math.min(256,h-7-y)),rgba=strip.data;
      for(let row=0;row<strip.height;row++)for(let x=7;x<w-7;x++){
        const p=(y+row)*w+x,v=a[p];
        const low=Math.min(a[p-2],a[p+2],a[p-w*2],a[p+w*2],a[p-4],a[p+4],a[p-w*4],a[p+w*4]);
        const high=Math.max(a[p-2],a[p+2],a[p-w*2],a[p+w*2],a[p-4],a[p+4],a[p-w*4],a[p+w*4]);
        const span=Math.max(v,high)-Math.min(v,low);
        if(span<=1)continue;
        const i=(row*w+x)*4,r=rgba[i],g=rgba[i+1],b=rgba[i+2];
        const colored=Math.max(r,g,b)-Math.min(r,g,b)>54;
        let highlightInk=1;
        if(colored){
          // Permit dark print inside a yellow highlighter stroke. Demand
          // lighter pixels on BOTH sides so its border doesn't turn black.
          if(Math.min(r,g)-b<44||Math.abs(r-g)>32||v>=184)continue;
          const surround=Math.max(Math.min(a[p-4],a[p+4]),Math.min(a[p-w*4],a[p+w*4]));
          highlightInk=Math.min(.85,(184-v)/24,(surround-v-10)/24);
          if(highlightInk<=0)continue;
        }
        const d1=v-ring(p,1,w),d2=v-ring(p,w-1,w+1);
        const d3=v-ring(p,2,w*2),d4=v-ring(p,w*2-2,w*2+2);
        const d5=v-ring(p,4,w*4),d6=v-ring(p,w*4-4,w*4+4);
        // Neighbouring pixels in a stroke agree. In a grainy paper patch,
        // use a bounded local average instead of running the neural network.
        let weight=Math.min(1,Math.max(0,(span-12)/34)),paperDelta=0;
        if(v>165&&span<58){
          const signal=Math.abs((d1+d2-d5-d6)*.5);
          const support=Math.min(1,Math.max(0,(signal-3)/12,(span-25)/21));
          weight*=support;
          paperDelta=(1-support)*Math.max(-5,Math.min(5,-.3*d1-.45*d3));
        }
        if(weight===0){
          rgba[i]+=paperDelta;rgba[i+1]+=paperDelta;rgba[i+2]+=paperDelta;
          continue;
        }
        const d7=v-ring(p,7,w*7),d8=v-low,d9=high-v;
        const d10=direction(p,2,w*2),d11=direction(p,4,w*4);
        const d12=direction(p,w-1,w+1),d13=direction(p,w*2-2,w*2+2);
        const d14=slope(p,1,w),d15=slope(p,2,w*2);
        // Compare neighbouring three-pixel runs on both sides. This lets
        // the model distinguish the gap in 目 from an isolated white speck.
        const c=column(p),s=line(p);
        const l1=column(p-1),r1=column(p+1),t1=line(p-w),b1=line(p+w);
        const l2=column(p-2),r2=column(p+2),t2=line(p-w*2),b2=line(p+w*2);
        const gap1=Math.max(c-Math.max(l1,r1),s-Math.max(t1,b1));
        const ink1=Math.max(Math.min(l1,r1)-c,Math.min(t1,b1)-s);
        const gap2=Math.max(c-Math.max(l2,r2),s-Math.max(t2,b2));
        const ink2=Math.max(Math.min(l2,r2)-c,Math.min(t2,b2)-s);
        let delta=model.bias;
        for(let k=0;k<units.length;k++){
          const u=units[k];
          const activation=v*u[0]+d1*u[1]+d2*u[2]+d3*u[3]+d4*u[4]+d5*u[5]+
            d6*u[6]+d7*u[7]+d8*u[8]+d9*u[9]+d10*u[10]+d11*u[11]+
            d12*u[12]+d13*u[13]+d14*u[14]+d15*u[15]+gap1*u[16]+ink1*u[17]+
            gap2*u[18]+ink2*u[19]+u[20];
          delta+=Math.max(0,activation)*u[21];
        }
        // Reopen the gaps between strokes without whitening the paper.
        const lift=Math.min(32,Math.max(0,d9),Math.max(0,d3*2+d4));
        delta=Math.min(lift,Math.max(-118,delta*1.18+d3*.45-Math.min(64,Math.max(0,d9))*.15));
        if(gap1>2&&d9>20&&delta<0){
          const keep=Math.min(.8,(gap1-2)/10)*Math.min(1,(d9-20)/36);
          delta+=(Math.min(26,d9,(gap1-2)*1.4)-delta)*keep;
        }
        // Crisp black-on-white edges already have enough contrast.
        delta=paperDelta+delta*weight*Math.min(1,(255-span)/110);
        if(colored)delta=Math.min(0,delta)*highlightInk;
        rgba[i]+=delta;rgba[i+1]+=delta;rgba[i+2]+=delta;
      }
      ctx.putImageData(strip,0,y);
    }
    return out.transferToImageBitmap();
  }
  self.onmessage=({data})=>{
    const result=enhance(data);
    self.postMessage(result,result?[result]:[]);
  };
}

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
