// Bundled with jfPdfScanModel and jfPdfScanWorker by scripts/build.js.
// Only the verified file handle crosses the thread boundary. PDF streams
// are read as data. Nothing from the document is interpreted as JavaScript.
const {parentPort,workerData}=require('node:worker_threads');
const {inflateSync,deflateSync}=require('node:zlib');
const {PDFDocument,PDFArray,PDFDict,PDFHexString,PDFName,PDFRef,PDFRawStream,decodePDFRawStream}=require('pdf-lib');
const jpeg=require('jpeg-js');
const {handle,mode,maxBytes,size,mtime}=workerData;
const name=PDFName.of;
const value=(dict,key)=>dict.lookup(name(key));
const number=(dict,key)=>value(dict,key)?.asNumber?.();
const profiles={
  // Try the lower resolution only if the first encoding cannot save space.
  balanced:[[2400,84],[1920,76]],
  compact:[[1728,73],[1440,63]],
  clear:[[Infinity,93]]
};
const progress={total:0,page:0,images:0,enhanced:0};
const fail=error=>parentPort.postMessage({error});

function unpack(stream,limit){
  const dict=stream.dict,filter=value(dict,'Filter');
  const codecs=filter instanceof PDFArray?filter.asArray().map(f=>String(dict.context.lookup(f))):
    filter?[String(filter)]:[];
  let bytes=stream.contents;
  if(codecs[0]==='/ASCII85Decode'){
    if(bytes.length>48*1024*1024)return null;
    const ascii=dict.context.obj({Filter:'ASCII85Decode'});
    bytes=decodePDFRawStream(PDFRawStream.of(ascii,bytes)).decode();
    codecs.shift();
  }
  if(codecs.length>1)return null;
  if(codecs[0]==='/FlateDecode')return inflateSync(bytes,{maxOutputLength:limit});
  if(codecs.length===0&&bytes.length<=limit)return bytes;
  if(codecs[0]==='/DCTDecode')return {jpeg:bytes};
  return null;
}

// Follow the graphics-state stack in a page's content, independent of the
// underlying pixel dimensions. A 3000px logo drawn at 2cm stays untouched.
// Ignore strings (including escaped parentheses), comments and hex strings.
function* tokens(text){
  const re=/%[^\r\n]*|<<|>>|<[^>]*>|\(|\/?[^\s()[\]<>/%]+/g;
  let m;
  while((m=re.exec(text))){
    const t=m[0];
    if(t==='('){
      let depth=1,i=re.lastIndex;
      while(i<text.length&&depth){
        const c=text[i++];
        if(c==='\\')i++;
        else if(c==='(')depth++;
        else if(c===')')depth--;
      }
      re.lastIndex=i;
    }else if(t[0]!=='%'&&t[0]!=='<')yield t;
  }
}

function pageImages(page){
  const {width,height}=page.getCropBox();
  const xobjects=page.node.Resources()?.lookup(name('XObject'));
  if(!(xobjects instanceof PDFDict)||!(width>0&&height>0))return [];
  const contents=page.node.Contents(),ctx=page.doc.context;
  const refs=contents instanceof PDFArray?contents.asArray():[contents];
  const hits=new Set(),stack=[],operands=[];
  let area=1,budget=4*1024*1024;
  for(const ref of refs){
    const stream=ctx.lookup(ref);
    if(!(stream instanceof PDFRawStream)||budget<=0)return [];
    const data=unpack(stream,budget);
    if(!data||data.jpeg)return [];
    budget-=data.length;
    for(const t of tokens(Buffer.from(data).toString('latin1'))){
      if(t==='BI')return []; // Inline binary image, leave the page alone.
      if(t[0]==='/'||Number.isFinite(Number(t))){
        if(operands.length===6)operands.shift();
        operands.push(t);
        continue;
      }
      if(t==='q')stack.push(area);
      else if(t==='Q')area=stack.pop()??1;
      else if(t==='cm'&&operands.length===6){
        const [a,b,c,d]=operands;
        area*=Math.abs(a*d-b*c);
      }else if(t==='Do'&&area>=width*height*.60&&operands[0]?.startsWith('/')){
        const image=xobjects.get(name(operands[0].slice(1)));
        if(image instanceof PDFRef)hits.add(image);
      }
      operands.length=0;
    }
  }
  return hits;
}

// Undo TIFF horizontal differencing or PNG row filters in place. Decode
// values in the original image's colour space before expanding to RGBA.
function unfilter(bytes,w,h,channels,predictor){
  const stride=w*channels,png=predictor>=10&&predictor<=15;
  if(bytes.length!==(stride+Number(png))*h)return null;
  if(predictor===1)return bytes;
  if(!png&&predictor!==2)return null;
  let src=0,dst=0;
  for(let y=0;y<h;y++){
    const type=png?bytes[src++]:1;
    if(type>4)return null;
    for(let x=0;x<stride;x++){
      const a=x>=channels?bytes[dst-channels]:0;
      const b=y?bytes[dst-stride]:0;
      let offset=0;
      if(type===1)offset=a;
      else if(type===2)offset=b;
      else if(type===3)offset=(a+b)>>1;
      else if(type===4){
        const c=y&&x>=channels?bytes[dst-stride-channels]:0;
        const pa=Math.abs(b-c),pb=Math.abs(a-c),pc=Math.abs(a+b-2*c);
        offset=pa<=pb&&pa<=pc?a:pb<=pc?b:c;
      }
      bytes[dst++]=bytes[src++]+offset;
    }
  }
  return bytes;
}

function raster(stream){
  if(!(stream instanceof PDFRawStream))return null;
  const d=stream.dict;
  if(value(d,'Subtype')!==name('Image')||number(d,'BitsPerComponent')!==8||
      ['Mask','SMask','Decode','ImageMask','Alternates','F'].some(k=>d.has(name(k))))return null;
  const w=number(d,'Width'),h=number(d,'Height');
  if(!Number.isInteger(w)||!Number.isInteger(h)||w<160||h<160||w*h>24000000)return null;
  const space=value(d,'ColorSpace');
  let channels=space===name('DeviceRGB')?3:space===name('DeviceGray')?1:0;
  if(space instanceof PDFArray&&space.lookup(0)===name('ICCBased')){
    const profile=space.lookup(1);
    if(profile instanceof PDFRawStream)channels=number(profile.dict,'N');
  }
  if(channels!==1&&channels!==3)return null;
  const bytes=unpack(stream,(w*channels+1)*h);
  if(!bytes)return null;
  let params=value(d,'DecodeParms');
  if(params instanceof PDFArray)params=params.lookup(params.size()-1);
  if(bytes.jpeg){
    if(params instanceof PDFDict&&number(params,'ColorTransform')===0)return null;
    const decoded=jpeg.decode(bytes.jpeg,{useTArray:true,maxResolutionInMP:24,maxMemoryUsageInMB:384});
    if(decoded.width!==w||decoded.height!==h)return null;
    return {width:w,height:h,data:new Uint8ClampedArray(decoded.data.buffer,decoded.data.byteOffset,w*h*4)};
  }
  const predictor=params instanceof PDFDict?number(params,'Predictor')??1:1;
  if(predictor!==1&&(number(params,'Columns')!==w||(number(params,'Colors')??1)!==channels))return null;
  const raw=unfilter(predictor===1?bytes:Uint8Array.from(bytes),w,h,channels,predictor);
  if(!raw)return null;
  const rgba=new Uint8ClampedArray(w*h*4);
  for(let p=0,i=0;p<rgba.length;p+=4,i+=channels){
    rgba[p]=raw[i];rgba[p+1]=raw[i+(channels===3?1:0)];rgba[p+2]=raw[i+channels-1];rgba[p+3]=255;
  }
  return {width:w,height:h,data:rgba};
}

// Area averaging avoids skipping one-pixel strokes when reducing a large
// scan. Never upscale a low-resolution source or change its page transform.
function fit(image,edge){
  const {data,width:w,height:h}=image;
  const scale=edge/Math.max(w,h);
  if(scale>=1)return image;
  const width=Math.round(w*scale),height=Math.round(h*scale);
  const out=new Uint8ClampedArray(width*height*4);
  for(let y=0;y<height;y++){
    const top=y*h/height,bottom=(y+1)*h/height;
    for(let x=0;x<width;x++){
      const left=x*w/width,right=(x+1)*w/width;
      let red=0,green=0,blue=0;
      for(let j=Math.floor(top);j<bottom;j++){
        const fy=Math.min(j+1,bottom)-Math.max(j,top);
        for(let i=Math.floor(left);i<right;i++){
          const weight=fy*(Math.min(i+1,right)-Math.max(i,left));
          const p=(j*w+i)*4;
          red+=weight*data[p];green+=weight*data[p+1];blue+=weight*data[p+2];
        }
      }
      const area=(bottom-top)*(right-left),k=(y*width+x)*4;
      out[k]=red/area;out[k+1]=green/area;out[k+2]=blue/area;out[k+3]=255;
    }
  }
  return {width,height,data:out};
}

// A sharpened JPEG can be much larger than the faded original. On scans
// with genuinely neutral ink and a flat paper background, pack grey samples
// into PDF-native rows instead. Never discard a coloured annotation.
function packGray(image,levels){
  const {data,width,height}=image,hist=new Uint32Array(256);
  for(let p=0;p<data.length;p+=4){
    const v=data[p+1];
    if(Math.abs(data[p]-v)>3||Math.abs(data[p+2]-v)>3)return null;
    hist[v]++;
  }
  let paper=150,count=0;
  for(let i=150;i<=255;i++)if(hist[i]>hist[paper])paper=i;
  for(let i=paper-6;i<=Math.min(paper+6,255);i++)count+=hist[i];
  if(count<width*height*.45)return null;
  const bits=levels===3?2:4,stride=Math.ceil(width*bits/8);
  const step=((1<<bits)-1)/levels;
  const packed=Buffer.alloc(stride*height);
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
    const level=step*Math.min(levels,Math.round(data[(y*width+x)*4+1]*levels/paper));
    packed[y*stride+((x*bits)>>3)]|=level<<(8-bits-((x*bits)&7));
  }
  return {bytes:deflateSync(packed,{level:9}),bits,paper};
}

async function optimize(){
  const bytes=await handle.readFile();
  const stat=await handle.stat();
  await handle.close();
  if(bytes.length!==size||stat.size!==size||stat.mtimeMs!==mtime)return fail('原书已变化，请刷新书架');
  let doc;
  try{
    doc=await PDFDocument.load(bytes,{updateMetadata:false,throwOnInvalidObject:true});
  }catch(error){
    return fail(error.name==='EncryptedPDFError'||/encrypted/i.test(error.message)?
      '受密码保护的 PDF 无法导出':'无法读取 PDF，请检查原书');
  }
  const ctx=doc.context;
  for(const [,obj] of ctx.enumerateIndirectObjects()){
    if(obj instanceof PDFDict&&(obj.has(name('ByteRange'))||value(obj,'Type')===name('Sig')))
      return fail('这本 PDF 含数字签名，已保留原书');
  }
  const pages=doc.getPages();
  progress.total=pages.length;
  parentPort.postMessage(progress);
  const restore=jfPdfScanWorker(jfPdfScanModel,true);
  const seen=new Set();
  let estimate=size,eligible=0;
  for(const page of pages){
    let refs;
    try{refs=pageImages(page);}catch{refs=[];}
    for(const ref of refs){
      if(seen.has(ref))continue;
      seen.add(ref);
      const original=ctx.lookup(ref);
      let source;
      try{source=raster(original);}catch{continue;}
      if(!source)continue;
      const profile=profiles[mode];
      const image=fit(source,profile[0][0]);
      source=null;
      const enhanced=restore(image.data,image.width,image.height);
      if(!enhanced&&mode==='clear')continue;
      eligible++;
      for(const [edge,quality] of profile){
        const target=fit(image,edge);
        // Keep full-size strokes when a smaller grey palette is enough.
        let gray=enhanced&&mode!=='clear'?packGray(target,mode==='compact'?3:15):null;
        if(gray&&mode==='balanced'&&gray.bytes.length>=original.contents.length)
          gray=packGray(target,5);
        if(gray&&gray.bytes.length>=original.contents.length)gray=null;
        const result=gray?gray.bytes:jpeg.encode(target,quality).data;
        const delta=result.length-original.contents.length;
        if(mode!=='clear'&&delta>=0)continue;
        estimate+=delta;
        if(estimate>maxBytes)return fail('副本超过 256 MiB，请尝试轻量模式');
        // Replace the original object rather than adding a second page image.
        // All references still resolve, including those on other pages.
        const dict=original.dict.clone();
        dict.set(name('Width'),ctx.obj(target.width));
        dict.set(name('Height'),ctx.obj(target.height));
        dict.set(name('Filter'),name(gray?'FlateDecode':'DCTDecode'));
        if((target.width!==number(original.dict,'Width')||gray)&&!dict.has(name('Interpolate')))
          dict.set(name('Interpolate'),ctx.obj(true));
        if(gray){
          // PDF.js quantizes Decode to the original bit depth. For a 2-bit
          // scan that can turn paper 232 into 170. Store exact 8-bit shades.
          const top=(1<<gray.bits)-1;
          const palette=Buffer.alloc(top+1);
          for(let i=0;i<=top;i++)palette[i]=Math.round(i*gray.paper/top);
          dict.set(name('BitsPerComponent'),ctx.obj(gray.bits));
          dict.set(name('ColorSpace'),ctx.obj(['Indexed','DeviceGray',top,PDFHexString.of(palette.toString('hex'))]));
        }else dict.set(name('ColorSpace'),name('DeviceRGB'));
        dict.delete(name('DecodeParms'));
        dict.delete(name('DL'));
        ctx.assign(ref,PDFRawStream.of(dict,result));
        progress.images++;
        if(enhanced)progress.enhanced++;
        break;
      }
    }
    progress.page++;
    parentPort.postMessage(progress);
  }
  if(!eligible)return fail('未找到可处理的整页扫描图');
  const noSavings='未能缩小文件，未生成副本。可改用清晰模式';
  if(!progress.images)return fail(noSavings);
  const output=await doc.save({addDefaultPage:false,updateFieldAppearances:false});
  if(output.length>maxBytes)return fail('副本超过 256 MiB，请尝试轻量模式');
  if(mode!=='clear'&&output.length>=size)return fail(noSavings);
  parentPort.postMessage({...progress,output},[output.buffer]);
}
optimize().catch(()=>fail('处理 PDF 失败，请检查原书或尝试轻量模式'));
