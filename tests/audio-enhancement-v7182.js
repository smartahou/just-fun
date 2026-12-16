const assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),crypto=require('node:crypto');
const c=vm.createContext({});vm.runInContext(fs.readFileSync('src/shared/audio-dsp.js','utf8'),c);vm.runInContext("function measure(settings,amplitude,seconds=3){\n const state=jfAudioDspCreate(48000),input=[new Float32Array(128),new Float32Array(128)],output=[new Float32Array(128),new Float32Array(128)];let max=0,sum=0,n=0,offset=0;\n for(let j=0;j<seconds*48000/128;j++){for(let i=0;i<128;i++){input[0][i]=amplitude*Math.sin((offset+i)*.07);input[1][i]=input[0][i]*.5;}jfAudioDspBlock(state,input,output,settings);offset+=128;for(let i=0;i<128;i++){max=Math.max(max,Math.abs(output[0][i]));if(offset>48000*2){sum+=output[0][i]**2;n++;if(Math.abs(output[1][i]-output[0][i]*.5)>1e-6&&Math.abs(output[0][i])<.88)throw Error(\"stereo balance\");}}}\n return {rms:Math.sqrt(sum/Math.max(1,n)),max,agc:state.agc};\n}",c);
assert.equal(vm.runInContext("(()=>!jfAudioEnabled(jfAudioSettings()))()",c),true,'DSP 1');
assert.equal(vm.runInContext("(()=>jfAudioSettings({gain:999,auto:\"yes\",noise:\"bad\"}).gain===4&&!jfAudioSettings({auto:\"yes\"}).auto&&jfAudioSettings({noise:\"bad\"}).noise===\"off\")()",c),true,'DSP 2');
assert.equal(vm.runInContext("(()=>{const s=measure({gain:4,auto:false,gate:\"off\"},.025);return s.rms>.065&&s.rms<.075})()",c),true,'DSP 3');
assert.equal(vm.runInContext("(()=>{const s=measure({gain:4,auto:false,gate:\"off\"},.9);return s.max<=.891251&&s.rms>.15})()",c),true,'DSP 4');
assert.equal(vm.runInContext("(()=>{const s=measure({gain:1,auto:true,gate:\"off\"},.015);return s.rms>.05&&s.agc>4})()",c),true,'DSP 5');
assert.equal(vm.runInContext("(()=>{const s=measure({gain:4,auto:true,gate:\"off\"},0);return s.max===0&&s.agc<=1.0001})()",c),true,'DSP 6');
assert.equal(vm.runInContext("(()=>{const s=measure({gain:1,auto:false,gate:\"light\"},.001);return s.rms<.00035})()",c),true,'DSP 7');
assert.equal(vm.runInContext("(()=>{const s=measure({gain:1,auto:false,gate:\"off\"},.1);return Math.abs(s.rms-.1/Math.sqrt(2))<.002})()",c),true,'DSP 8');
assert.equal(vm.runInContext("(()=>{const state=jfAudioDspCreate(44100),out=[new Float32Array(128)];jfAudioDspBlock(state,[new Float32Array(128).fill(NaN)],out,{gain:4,auto:true,gate:\"strong\"});return out[0].every(x=>x===0)&&state.n===221})()",c),true,'DSP 9');
const vendor=fs.readFileSync('assets/audio/rnnoise-sync.mjs');
assert.equal(crypto.createHash('sha1').update('blob '+vendor.length+'\0').update(vendor).digest('hex'),'d054e0640b918141ee80f7b6e2eb5bcac9fe38a4');
(async()=>{
 const {default:create}=await import('../assets/audio/rnnoise-sync.mjs');
 const module=await create().ready;
 const state=module._rnnoise_create(),ptr=module._malloc(480*4);
 assert.ok(state&&ptr);let finite=0;
 for(let frame=0;frame<12;frame++){
   for(let i=0;i<480;i++)module.HEAPF32[(ptr>>2)+i]=Math.sin((frame*480+i)*.04)*1000;
   const vad=module._rnnoise_process_frame(state,ptr,ptr);
   assert.ok(Number.isFinite(vad)&&vad>=0&&vad<=1);
   for(let i=0;i<480;i++)if(Number.isFinite(module.HEAPF32[(ptr>>2)+i]))finite++;
 }
 module._rnnoise_destroy(state);module._free(ptr);assert.equal(finite,12*480);
 console.log('PASS DSP cases and actual embedded RNNoise WASM processing');
})().catch(e=>{console.error(e);process.exitCode=1});

assert.equal(vm.runInContext("(()=>{const full=measure({gain:1,auto:true,gate:'off',volume:1},.04),quiet=measure({gain:1,auto:true,gate:'off',volume:.25},.01);return quiet.rms/full.rms>.20&&quiet.rms/full.rms<.30})()",c),true,'AGC respects user volume');

assert.equal(vm.runInContext("(()=>{const full=measure({gain:1,auto:false,gate:'light',volume:1},.004),quiet=measure({gain:1,auto:false,gate:'light',volume:.1},.0004);return quiet.rms/full.rms>.085&&quiet.rms/full.rms<.115})()",c),true,'noise gate respects listening volume');
