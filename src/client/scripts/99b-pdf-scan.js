// Local scan restoration. A small trained network predicts a luminance
// correction. Keep the PDF.js pixels for selections and exports.
function jfPdfScanWorker(model){
  // Weights in PyTorch OIHW order. The worker is created lazily and reused.
  function createNetwork(){
    const decode=b64=>Uint8Array.from(atob(b64),c=>c.charCodeAt(0));
    const net=new WebAssembly.Instance(new WebAssembly.Module(decode(model.kernel))).exports;
    const params=decode(model.params);
    new Uint8Array(net.memory.buffer,net.weights(),params.length).set(params);
    net.prepare();
    return net;
  }
  const net=createNetwork(),block=256;
  function predictStrip(a,w,h,sy,paper,faint){
    // Five 3x3 layers after pixel unshuffle need ten source pixels on each
    // side. Keep even phase, replicate only the outermost page boundary and
    // discard the overlap. No full-page activation maps.
    const pad=10,bh=Math.min(block,h-sy),height=((bh+1)&~1)+2*pad;
    const out=new Int8Array(w*bh);
    for(let sx=0;sx<w;sx+=block){
      const bw=Math.min(block,w-sx),pitch=((bw+1)&~1)+2*pad;
      const offset=net.buffer(pitch,height);
      if(!offset)throw Error('Invalid scan tile');
      const data=new Float32Array(net.memory.buffer,offset,pitch*height);
      let low=255,high=0;
      for(let y=0;y<height;y++){
        const line=Math.max(0,Math.min(h-1,y+sy-pad))*w;
        for(let x=0;x<pitch;x++){
          const v=a[line+Math.max(0,Math.min(w-1,sx+x-pad))];
          low=Math.min(low,v);high=Math.max(high,v);
          // Increase model input contrast without changing the reference
          // used to verify the ink, gaps and coloured annotations below.
          const boost=faint*1.65*Math.max(0,paper-v-3);
          data[y*pitch+x]=(235-v+boost)/192;
        }
      }
      if(high===low)continue;
      if(!net.run(pitch,height))throw Error('Scan inference failed');
      for(let y=0;y<bh;y++)for(let x=0;x<bw;x++){
        const correction=data[(y+pad)*pitch+x+pad]*192;
        out[y*w+sx+x]=Math.round(Math.max(-85,Math.min(127,correction)));
      }
    }
    return out;
  }
  // Measure fine ridges in overlapping windows. Blurred reverse print has
  // little local relief. To distinguish mottling from pale ink, also measure
  // noise on the light side of the estimated paper level.
  function evidence(a,w,h,paper,pixels){
    // Interpolating a scan spreads a stroke over more pixels. The contrast
    // across a fixed three-pixel radius falls as the linear scale increases.
    const zoom=Math.max(0,Math.min(1,(Math.sqrt(w*h/pixels)-1)/.4));
    const threshold=14-6*zoom,transition=4+2*zoom;
    const stride=Math.ceil(w/8)+1,rows=Math.ceil(h/8)+1;
    const values=new Float32Array(stride*rows);
    for(let y=0;y<rows;y++)for(let x=0;x<stride;x++){
      const cx=Math.min(w-1,x*8),cy=Math.min(h-1,y*8);
      let total=0,n=0,ridge=0;
      for(let j=Math.max(3,cy-8);j<Math.min(h-3,cy+8);j+=2){
        for(let i=Math.max(3,cx-8);i<Math.min(w-3,cx+8);i++){
          const p=j*w+i,v=a[p];
          const west=a[p-3]+a[p-3-w]+a[p-3+w],east=a[p+3]+a[p+3-w]+a[p+3+w];
          const north=a[p-3*w]+a[p-3*w-1]+a[p-3*w+1],south=a[p+3*w]+a[p+3*w-1]+a[p+3*w+1];
          const dx=.7*Math.min(west,east)+.3*Math.max(west,east)-v-a[p-w]-a[p+w];
          const dy=.7*Math.min(north,south)+.3*Math.max(north,south)-v-a[p-1]-a[p+1];
          ridge=Math.max(ridge,dx,dy);
          total+=Math.max(0,Math.min(10,v-paper-3));n++;
        }
      }
      const grain=Math.max(0,Math.min(1,(total/n-.22)/.38));
      values[y*stride+x]=Math.min(1,Math.max(0,(ridge/3-threshold)/transition))*(1-grain);
    }
    return (x,y)=>{
      const p=(y>>3)*stride+(x>>3),dx=(x&7)/8,dy=(y&7)/8;
      return (values[p]*(1-dx)+values[p+1]*dx)*(1-dy)+
        (values[p+stride]*(1-dx)+values[p+stride+1]*dx)*dy;
    };
  }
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
    if(!tint&&Math.min(...rows,...cols)>=target-12)return middle;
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
    for(let y=0;y<h;y+=256){
      const strip=ctx.getImageData(0,y,w,Math.min(256,h-y)),rgba=strip.data;
      for(let row=0;row<strip.height;row++)for(let x=0;x<w;x++){
        const p=(y+row)*w+x,i=(row*w+x)*4,v=luma[p];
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
        const lift=strength*gain*light*light;
        const fade=tint ? .52*light*strength : 0;
        rgba[i]=r+lift+(v-r)*fade;
        rgba[i+1]=g+lift+(v-g)*fade;
        rgba[i+2]=b+lift+(v-b)*fade;
        luma[p]=(77*rgba[i]+150*rgba[i+1]+29*rgba[i+2])>>8;
      }
      ctx.putImageData(strip,0,y);
    }
    return Math.max(middle,target);
  }
  // If even the darkest type is faint, suppressing show-through can wipe
  // out a whole page. Ignore isolated dust, flat paper and symmetric noise.
  function faintPage(a,w,h){
    const hist=new Uint32Array(256);
    // Leave out the scanner frame and the outer gutter.
    const mx=Math.floor(w/24),my=Math.floor(h/24);
    for(let y=my;y<h-my;y++)for(let x=mx;x<w-mx;x++)hist[a[y*w+x]]++;
    function quantile(f){
      let v=0,count=(w-2*mx)*(h-2*my)*f;
      while(v<255&&(count-=hist[v])>0)v++;
      return v;
    }
    const paper=quantile(.5),ink=paper-quantile(.0005),grain=quantile(.995)-paper;
    return Math.max(0,Math.min(1,(33-ink)/10,(ink-grain-8)/8));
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
    const background=balancePaper(ctx,luma,w,h,tint);
    const faint=faintPage(luma,w,h);
    const a=luma,confidence=evidence(a,w,h,background,pixels);
    const col=q=>a[q]+a[q-w]+a[q+w];
    const line=q=>a[q]+a[q-1]+a[q+1];
    const across=(q,d)=>Math.min(a[q-d],a[q+d])-a[q];
    const along=(p,d,n)=>Math.min(across(p-d,n),across(p,n),across(p+d,n));
    for(let y=0;y<h;y+=block){
      const corrections=predictStrip(a,w,h,y,background,faint);
      const strip=ctx.getImageData(0,y,w,Math.min(block,h-y)),rgba=strip.data;
      for(let row=Math.max(0,4-y);row<strip.height&&y+row<h-4;row++)for(let x=4;x<w-4;x++){
        const k=row*w+x,p=y*w+k,v=a[p];
        const left=a[p-2],right=a[p+2],up=a[p-w*2],down=a[p+w*2];
        const west=a[p-4],east=a[p+4],north=a[p-w*4],south=a[p+w*4];
        const low=Math.min(v,left,right,up,down,west,east,north,south);
        const high=Math.max(v,left,right,up,down,west,east,north,south);
        const span=high-low;
        if(span===255)continue;
        const i=k*4,r=rgba[i],g=rgba[i+1],b=rgba[i+2];
        const colored=Math.max(r,g,b)-Math.min(r,g,b)>54;
        let highlightInk=1;
        if(colored){
          // Permit print under yellow highlighter, excluding the border.
          if(Math.min(r,g)-b<44||Math.abs(r-g)>32||v>=184)continue;
          const surround=Math.max(Math.min(west,east),Math.min(north,south));
          highlightInk=Math.min(.85,(184-v)/24,(surround-v-10)/24);
          if(highlightInk<=0)continue;
        }
        // Keep the model anchored to actual ink. A dark centre flanked by
        // lighter paper is evidence even when the whole line is very faint.
        const ink=high-v;
        const ridge=Math.max(Math.min(left,right),Math.min(up,down),Math.min(west,east),Math.min(north,south))-v;
        let support=Math.min(1,Math.max(faint,confidence(x,y+row),(span-26)/24));
        // A long, faint rule can have no strong feature anywhere in the
        // patch. Preserve its centre if the same ridge continues both ways.
        if(support<1&&ridge>4&&ink<32){
          const rule=Math.max(along(p,4,3*w),along(p,4*w,3));
          // An isolated dot has lighter paper on all four sides.
          const dot=Math.min(across(p,3),across(p,3*w));
          support=Math.min(1,Math.max(support,(rule-5)/6,(dot-6)/14));
        }
        const signal=Math.max(0,Math.min(1,(Math.max(ridge,ink*.86)-7)/10+support*.42));
        const floor=Math.max(0,Math.min(40,(ink-5)*1.55,(ridge-1)*3,(58-ink)*2));
        let delta=Math.max(-Math.min(ink*.5,48),Math.min(ink*8,corrections[k]));
        if(ridge>3)delta=Math.max(floor,delta);
        // Test whole runs on both sides. A single light pixel at a crossing
        // should never punch a hole in an otherwise continuous stroke.
        if(ink>8){
          const gap=Math.max(col(p)-Math.max(col(p-1),col(p+1)),line(p)-Math.max(line(p-w),line(p+w)))/3;
          if(gap>4)delta+=(Math.min(delta,-Math.min(ink,gap*1.5,30))-delta)*Math.min(1,(gap-4)/10);
        }
        // Suppress show-through at the end. The network and the stroke
        // checks above always see the same uninterrupted, balanced scan.
        if(delta>0)delta*=signal*(1+.4*Math.max(0,Math.min(1,(54-span)/20)));
        if(support<1||signal<1){
          const smooth=(a[p-1]+a[p+1]+a[p-w]+a[p+w]+left+right+up+down)*.125-v;
          const haze=Math.max(0,Math.min(12,background-v,(v-background+28)*1.5));
          delta=delta*support-smooth*.7*(1-support)-haze*.68*(1-support*signal);
        }
        delta*=Math.min(1,(255-span)/110);
        if(faint&&ink>5){
          const keep=Math.min(50,(ink-5)*3,(background-v-4)*4);
          delta+=faint*Math.max(0,keep-delta);
        }
        if(colored)delta=Math.max(0,delta)*highlightInk;
        rgba[i]-=delta;rgba[i+1]-=delta;rgba[i+2]-=delta;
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
