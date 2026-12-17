'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),cp=require('node:child_process');
const src=fs.readFileSync('src/media/25-video-enhancement.js','utf8');
const c=vm.createContext({});vm.runInContext(src,c);
const format=vm.runInContext('jfEnhanceFailureDiagnostic',c);
const e=format({exitCode:1,stdoutTail:'\r\x1b[Kframe=1/16\r[2026] [critical] Video processing failed with error code -12',stderrTail:'[0 Intel(R) Arc(TM) Graphics] fp16-p/s/u/a=1/1/1/1'},'帧 1–16');
assert(e.includes('0x00000001')&&e.includes('critical')&&!e.includes('fp16-p')&&!e.includes('frame='));
const native=format({exitCode:3221225477,stderrTail:'[0 Intel] fp16-8x8x16=0'},'帧 17–32');
assert(native.includes('0xC0000005')&&native.includes('访问冲突')&&native.includes('不一定是错误原因'));
assert(format({exitCode:null,exitSignal:'SIGTERM'},'test').includes('SIGTERM'));
const core=fs.readFileSync('src/server/50-processing-core.js','utf8');
const fn=core.slice(core.indexOf('function runCommand('),core.indexOf('// Shared high-quality'));
const ctx=vm.createContext({spawn:cp.spawn,assertMediaNotCancelled(){},activeMediaChildren:new Set(),mediaProgressJobs:new Map(),setTimeout,clearTimeout});
vm.runInContext(fn,ctx);
const run=vm.runInContext('runCommand',ctx);
(async()=>{
  await assert.rejects(run(process.execPath,['-e','console.log("[error] real cause");console.error("GPU capability");process.exit(7)'],{diagnosticExit:true,stdio:['ignore','pipe','pipe']}),error=>error.exitCode===7&&error.stdoutTail.includes('real cause')&&error.stderrTail.includes('GPU capability'));
  console.log('PASS actual child exit, separate stdout/stderr and native exit diagnostics');
})().catch(e=>{console.error(e);process.exitCode=1});
