'use strict';
// Real FFmpeg lossless segment/concat contract with synthetic media; a fake
// deterministic x4 scaler is used ONLY for this test, not production AI.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),vm=require('node:vm'),crypto=require('node:crypto'),cp=require('node:child_process');
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'jf-resume-')),CACHE_DIR=path.join(dir,'cache');fs.mkdirSync(CACHE_DIR);
const source=path.join(dir,'source.mkv'),enh=path.join(dir,'enh.mkv'),engine={file:path.join(dir,'video2x'),version:'6.4.0'};
const models=path.join(dir,'models','realesrgan');fs.mkdirSync(models,{recursive:true});for(const f of [engine.file,path.join(models,'realesrgan-plus-x4.param'),path.join(models,'realesrgan-plus-x4.bin')])fs.writeFileSync(f,'test fixture');
function runCommand(command,args){return new Promise((resolve,reject)=>cp.execFile(command,args,{maxBuffer:8*1024*1024},(error,stdout,stderr)=>error?reject(Error(stderr||error.message)):resolve({stdout,stderr})));}
let cancelled=false;
const context=vm.createContext({fs,path,crypto,CACHE_DIR,runCommand,assertMediaNotCancelled:()=>{if(cancelled)throw Error('cancel test');}});
vm.runInContext(fs.readFileSync('src/media/25-video-enhancement.js','utf8'),context);
const api=vm.runInContext('({process:jfEnhanceProcessCheckpointed,probe:jfEnhanceProbeIntermediate,check:jfEnhanceAssertIntermediate})',context);
const plan={aiW:64,aiH:64,profile:'quality'},clock={pts:Array.from({length:19},(_,i)=>i*40000),lastDuration:40000,rate:{num:25,den:1}};
let calls=[],resumed=-1,committed=0;
const args={source,pre:source,enh,engine,plan,clock,rotate:'',key:'a'.repeat(16),id:null,assertDisk:()=>{},onResume:n=>{resumed=n;},onCheckpoint:n=>{committed=n;},runInference:async(input,output,count,offset)=>{
  calls.push(offset);if(offset===16&&calls.length===2)throw Error('injected interruption');
  await runCommand('ffmpeg',['-v','error','-y','-i',input,'-vf','scale=256:256:flags=neighbor','-c:v','ffv1','-pix_fmt','yuv444p',output]);
}};
async function main(){
  try{
    await runCommand('ffmpeg',['-v','error','-y','-f','lavfi','-i','testsrc2=size=64x64:rate=25','-frames:v','19','-c:v','ffv1','-pix_fmt','yuv444p',source]);
    await assert.rejects(api.process(args),/injected interruption/);assert.equal(committed,16);
    const root=await api.process(args);assert.equal(resumed,16);assert.equal(committed,19);assert.equal(calls.join(','),'0,16,16');
    api.check(await api.probe(enh,null),256,256,19);
    const continuous=path.join(dir,'continuous.mkv');
    await runCommand('ffmpeg',['-v','error','-y','-i',source,'-vf','scale=256:256:flags=neighbor','-c:v','ffv1','-pix_fmt','yuv444p',continuous]);
    async function hashes(file){const r=await runCommand('ffmpeg',['-v','error','-xerror','-i',file,'-map','0:v:0','-f','framemd5','-']);return r.stdout.split('\n').filter(x=>/^\d/.test(x)).map(x=>x.split(',').at(-1).trim());}
    assert.deepEqual(await hashes(enh),await hashes(continuous));
    // A damaged completed chunk must not be reused.
    fs.appendFileSync(path.join(root,'chunk-0000.mkv'),'damage');
    await api.process(args);assert.equal(resumed,3);assert.equal(calls.at(-1),3);
    assert.deepEqual(await hashes(enh),await hashes(continuous));
    console.log('PASS real FFV1 checkpoint interruption/reuse, damaged chunk recovery and frame pixel identity (synthetic scaler only)');
  }finally{fs.rmSync(dir,{recursive:true,force:true});}
}
main().catch(e=>{console.error(e);process.exitCode=1});
