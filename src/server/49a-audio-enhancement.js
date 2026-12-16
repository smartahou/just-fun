
const JF_AUDIO_RNNOISE='__JUSTFUN_RNNOISE_BASE64__';
const JF_AUDIO_LICENSE='__JUSTFUN_RNNOISE_LICENSE__';
function jfAudioDynamicsWorklet(){
  class JFAudioDynamics extends AudioWorkletProcessor {
    constructor(options){
      super();this.state=jfAudioDspCreate(sampleRate);this.settings=options.processorOptions||{gain:1,auto:false,gate:'off'};this.destroyed=false;
      this.port.onmessage=({data:m})=>{if(m.type==='settings')this.settings=m.settings;else if(m.type==='reset')this.state=jfAudioDspCreate(sampleRate);else if(m.type==='destroy')this.destroyed=true;};
    }
    process(inputs,outputs){if(this.destroyed)return false;jfAudioDspBlock(this.state,inputs[0]||[],outputs[0]||[],this.settings);return true;}
  }
  registerProcessor('jf-audio-dynamics-v1',JFAudioDynamics);
}
function jfAudioRnnoiseWorklet(){
  class JFRnnoise extends AudioWorkletProcessor {
    constructor(){
      super();this.dead=false;this.module=null;this.channels=[];this.pos=0;this.frames=0;
      this.port.onmessage=({data:m})=>{if(m.type==='destroy'){this.dead=true;this.free();}else if(m.type==='reset'&&this.module&&!this.dead){this.free();this.allocate();}};
      try{
        if(sampleRate!==48000)throw Error('RNNoise requires 48 kHz');
        const mod=createRNNWasmModuleSync();
        Promise.resolve(mod.ready||mod).then(m=>{if(this.dead)return;this.module=m;this.allocate();}).catch(e=>this.fail(e));
      }catch(e){this.fail(e);}
    }
    fail(e){this.dead=true;this.free();this.port.postMessage({type:'error',error:String(e?.message||e)});}
    allocate(){
      try{
        this.pos=0;this.frames=0;
        for(let c=0;c<2;c++){
          const state=this.module._rnnoise_create(),ptr=this.module._malloc(480*4);
          this.channels.push({state,ptr,input:new Float32Array(480),output:new Float32Array(480)});
          if(!state||!ptr)throw Error('RNNoise memory allocation failed');
        }
        this.port.postMessage({type:'initialized'});
      }catch(e){this.fail(e);}
    }
    free(){if(this.module)for(const c of this.channels){if(c.state)this.module._rnnoise_destroy(c.state);if(c.ptr)this.module._free(c.ptr);}this.channels=[];}
    process(inputs,outputs){
      if(this.dead)return false;
      const input=inputs[0]||[],output=outputs[0]||[];
      if(!output.length)return true;
      if(this.channels.length!==2){for(const channel of output)channel.fill(0);return true;}
      try{
        for(let i=0;i<output[0].length;i++){
          for(let c=0;c<2;c++){
            const channel=this.channels[c],src=input[c]||input[0];
            channel.input[this.pos]=src?.[i]||0;
            if(output[c])output[c][i]=channel.output[this.pos];
          }
          if(++this.pos===480){
            this.pos=0;
            for(const c of this.channels){
              const heap=this.module.HEAPF32,index=c.ptr>>2;
              for(let j=0;j<480;j++)heap[index+j]=c.input[j]*32768;
              this.module._rnnoise_process_frame(c.state,c.ptr,c.ptr);
              for(let j=0;j<480;j++){const v=this.module.HEAPF32[index+j]/32768;c.output[j]=Number.isFinite(v)?v:0;}
            }
            if(++this.frames===2)this.port.postMessage({type:'ready'});
          }
        }
      }catch(e){this.fail(e);return false;}
      return true;
    }
  }
  registerProcessor('jf-rnnoise-v1',JFRnnoise);
}
function jfAudioServe(req,res,rel){
  if(req.method!=='GET'&&req.method!=='HEAD'){res.writeHead(405,{'Allow':'GET, HEAD'});res.end();return;}
  let body,type='text/javascript; charset=utf-8',cache='no-store';
  if(rel==='dynamics.js')body=[jfAudioDspCreate,jfAudioDspBlock].map(f=>f.toString()).join('\n')+'\n('+jfAudioDynamicsWorklet.toString()+')();';
  else if(rel==='rnnoise-worklet.js')body="import createRNNWasmModuleSync from './rnnoise.mjs';\n("+jfAudioRnnoiseWorklet.toString()+")();";
  else if(rel==='rnnoise.mjs'){body=Buffer.from(JF_AUDIO_RNNOISE,'base64');cache='private, max-age=86400';}
  else if(rel==='notice.txt'){body=Buffer.from(JF_AUDIO_LICENSE,'base64');type='text/plain; charset=utf-8';}
  else{res.writeHead(404);res.end();return;}
  res.writeHead(200,{'Content-Type':type,'Content-Length':Buffer.byteLength(body),'Cache-Control':cache,'X-Content-Type-Options':'nosniff','Cross-Origin-Resource-Policy':'same-origin'});
  res.end(req.method==='HEAD'?undefined:body);
}
