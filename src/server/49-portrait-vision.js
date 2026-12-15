// MediaPipe is optional. Only explicitly requested static model assets are
// downloaded, never user video. Keep a separate versioned local asset cache.
const JF_VISION_VERSION='1.2.3';
const JF_VISION_DIR=path.join(CACHE_DIR,'vision-'+JF_VISION_VERSION);
const JF_VISION_CDN='https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@'+JF_VISION_VERSION+'/';
const JF_VISION_MODELS='https://storage.googleapis.com/mediapipe-models/';
const JF_VISION_ASSETS=Object.freeze({
  'vision_bundle.js':{url:JF_VISION_CDN+'vision_bundle.js',max:1024*1024,min:50000,type:'text/javascript; charset=utf-8'},
  'wasm/vision_wasm_internal.js':{url:JF_VISION_CDN+'wasm/vision_wasm_internal.js',max:2*1024*1024,min:100000,type:'text/javascript; charset=utf-8',sha:'2aa5fd3fdd3d8208cd7587df0bb19fb6925c4ea16a76dd025aedc1f64d6a6309'},
  'wasm/vision_wasm_internal.wasm':{url:JF_VISION_CDN+'wasm/vision_wasm_internal.wasm',max:32*1024*1024,min:1000000,type:'application/wasm',sha:'225bc06c0f51a9cf31fea0e9e0b0243e9e01fb5ef332cc1a7fa6656dbdfdaabf'},
  'face.tflite':{url:JF_VISION_MODELS+'face_detector/blaze_face_short_range/float16/1/blaze_face_short_range.tflite',max:2*1024*1024,min:100000,type:'application/octet-stream',sha:'b4578f35940bf5a1a655214a1cce5cab13eba73c1297cd78e1a04c2380b0152f'},
  'pose.task':{url:JF_VISION_MODELS+'pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task',max:16*1024*1024,min:1000000,type:'application/octet-stream'}
});
function jfVisionValidate(rel,buf){
  const spec=JF_VISION_ASSETS[rel];
  if(!spec||buf.length<spec.min||buf.length>spec.max)throw Error('视觉模型文件大小异常：'+rel);
  if(spec.sha&&crypto.createHash('sha256').update(buf).digest('hex')!==spec.sha)throw Error('视觉模型校验失败：'+rel);
  if(rel.endsWith('.wasm')&&buf.readUInt32LE(0)!==0x6d736100)throw Error('WASM 文件无效');
  if(rel.endsWith('.tflite')&&buf.toString('ascii',4,8)!=='TFL3')throw Error('人脸模型无效');
  if(rel.endsWith('.task')&&(buf.indexOf(Buffer.from([0x50,0x4b,3,4]),0)<0||buf.indexOf(Buffer.from([0x50,0x4b,3,4]),0)>32))throw Error('人体模型无效');
  if(rel.endsWith('.js')&&/^(?:\s*<|\s*\{\s*"error")/.test(buf.toString('utf8',0,100)))throw Error('运行库下载返回了错误页面');
  return buf;
}
let jfVisionPreparePromise=null,jfVisionReady=false;
async function jfVisionPrepare(){
  if(jfVisionReady)return {ok:true,version:JF_VISION_VERSION};
  if(jfVisionPreparePromise)return jfVisionPreparePromise;
  jfVisionPreparePromise=(async()=>{
    for(const [rel,spec] of Object.entries(JF_VISION_ASSETS)){
      const dest=path.join(JF_VISION_DIR,rel);
      try{jfVisionValidate(rel,await fs.promises.readFile(dest));continue;}catch{}
      const response=await fetch(spec.url,{redirect:'error',signal:AbortSignal.timeout(90000)});
      if(!response.ok)throw Error('下载 '+rel+' 失败：HTTP '+response.status);
      const chunks=[];let size=0;
      for await(const chunk of response.body){size+=chunk.length;if(size>spec.max)throw Error('模型文件超出限制');chunks.push(Buffer.from(chunk));}
      const bytes=jfVisionValidate(rel,Buffer.concat(chunks));
      await fs.promises.mkdir(path.dirname(dest),{recursive:true});
      const temp=dest+'.'+crypto.randomBytes(6).toString('hex')+'.tmp';
      try{await fs.promises.writeFile(temp,bytes);await fs.promises.rename(temp,dest);}finally{await fs.promises.rm(temp,{force:true}).catch(()=>{});}
    }
    jfVisionReady=true;return {ok:true,version:JF_VISION_VERSION};
  })();
  try{return await jfVisionPreparePromise;}finally{jfVisionPreparePromise=null;}
}
function jfPortraitVisionWorker(){
  let face=null,pose=null,ready=false;
  self.onmessage=async({data:m})=>{
    if(m.type==='init'){
      try{
        importScripts('/api/jf-vision/vision_bundle.js');
        const api=self.Vision|| (typeof Vision!=='undefined'?Vision:null);
        if(!api)throw Error('MediaPipe 运行库未加载');
        // Explicit classic-worker WASM fileset; no module importScripts clash.
        const files={wasmLoaderPath:'/api/jf-vision/wasm/vision_wasm_internal.js',wasmBinaryPath:'/api/jf-vision/wasm/vision_wasm_internal.wasm'};
        face=await api.FaceDetector.createFromOptions(files,{baseOptions:{modelAssetPath:'/api/jf-vision/face.tflite',delegate:'CPU'},runningMode:'IMAGE',minDetectionConfidence:.45,canvas:new OffscreenCanvas(1,1)});
        pose=await api.PoseLandmarker.createFromOptions(files,{baseOptions:{modelAssetPath:'/api/jf-vision/pose.task',delegate:'CPU'},runningMode:'IMAGE',numPoses:3,minPoseDetectionConfidence:.45,minPosePresenceConfidence:.45,outputSegmentationMasks:false,canvas:new OffscreenCanvas(1,1)});
        ready=true;self.postMessage({type:'ready'});
      }catch(e){self.postMessage({type:'error',error:String(e?.message||e)});}
      return;
    }
    if(m.type!=='frame')return;
    const bitmap=m.bitmap;
    try{
      if(!ready)throw Error('模型尚未就绪');
      const result=face.detect(bitmap),candidates=[];
      for(const d of result.detections||[]){
        const b=d.boundingBox;if(!b)continue;
        candidates.push({x:b.originX/bitmap.width,y:b.originY/bitmap.height,w:b.width/bitmap.width,h:b.height/bitmap.height,kind:'face'});
      }
      // Head and shoulder geometry, not expression/texture. Use pose even when
      // a face is present so the next occluded frame has a meaningful fallback.
      const anchor=m.anchor;
      const nearby=anchor&&candidates.some(f=>Math.hypot(f.x+f.w/2-anchor.x-anchor.w/2,f.y+f.h/2-anchor.y-anchor.h/2)<Math.max(.09,anchor.w*.8));
      const body=m.forcePose||!nearby?pose.detect(bitmap):null;
      for(const p of body?.landmarks||[]){
        const valid=i=>p[i]&&Number.isFinite(p[i].x)&&Number.isFinite(p[i].y)&&(p[i].visibility??1)>.35;
        if(!valid(11)||!valid(12))continue;
        const a=p[11],b=p[12],sx=(a.x+b.x)/2,sy=(a.y+b.y)/2;
        const shoulder=Math.max(.045,Math.hypot(a.x-b.x,a.y-b.y)),w=Math.min(.28,shoulder*.65),h=w*bitmap.width/bitmap.height*1.25;
        const x=valid(0)?p[0].x:sx,y=valid(0)?p[0].y:sy-h*.9;
        const box={x:x-w/2,y:y-h/2,w,h,kind:'pose'};
        // Avoid treating the face and its matching body as two people.
        if(!candidates.some(f=>Math.hypot(f.x+f.w/2-x,f.y+f.h/2-y)<Math.max(.06,w*.65)))candidates.push(box);
      }
      self.postMessage({type:'result',id:m.id,t:m.t,candidates});
    }catch(e){self.postMessage({type:'error',error:String(e?.message||e)});}
    finally{bitmap?.close();}
  };
}
async function jfVisionServe(req,res,rel){
  if(req.method!=='GET'&&req.method!=='HEAD'){res.writeHead(405);res.end();return;}
  if(rel==='worker.js'){
    const source='('+jfPortraitVisionWorker.toString()+')();';
    res.writeHead(200,{'Content-Type':'text/javascript; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(req.method==='HEAD'?undefined:source);return;
  }
  if(!Object.hasOwn(JF_VISION_ASSETS,rel)||!jfVisionReady){res.writeHead(404);res.end();return;}
  const spec=JF_VISION_ASSETS[rel],file=path.join(JF_VISION_DIR,rel);
  const stat=await fs.promises.stat(file);
  res.writeHead(200,{'Content-Type':spec.type,'Content-Length':stat.size,'Cache-Control':'private, max-age=86400','X-Content-Type-Options':'nosniff','Cross-Origin-Resource-Policy':'same-origin'});
  if(req.method==='HEAD')res.end();else fs.createReadStream(file).on('error',()=>res.destroy()).pipe(res);
}
