function jfAudioSettings(value={}){
  const gain=Number(value.gain);
  return {gain:Number.isFinite(gain)?Math.round(Math.max(1,Math.min(4,gain))*100)/100:1,auto:value.auto===true,voice:value.voice===true,noise:['off','light','medium','strong'].includes(value.noise)?value.noise:'off'};
}

function jfAudioEnabled(s){return s.gain>1||s.auto||s.voice||s.noise!=='off';}

function jfAudioDspCreate(sr){
  const n=Math.max(1,Math.round(sr*.005));
  return {sr,n,pos:0,delay:[new Float32Array(n),new Float32Array(n)],level:0,agc:1,gate:1,compression:1,gain:1,peak:0,limiter:1};
}

function jfAudioDspBlock(state,input,output,settings){
  if(!output.length)return;
  const n=output[0].length,channels=Math.min(2,output.length),sr=state.sr,dt=n/sr;
  const clamp=(x,a,b)=>Math.max(a,Math.min(b,x)),coef=t=>1-Math.exp(-dt/t);
  let sum=0,count=0;
  for(let c=0;c<channels;c++){const src=input[c]||input[0];if(!src)continue;for(let i=0;i<n;i++){const x=Number.isFinite(src[i])?src[i]:0;sum+=x*x;count++;}}
  const rms=Math.sqrt(sum/Math.max(1,count));
  state.level+=(rms-state.level)*coef(rms>state.level?.055:.55);
  // Below the silence floor, don't increase gain to chase empty/noisy frames.
  // User volume remains an independent listening preference. AGC must not
  // undo a deliberate reduction of the native playback slider.
  const volume=clamp(Number.isFinite(settings.volume)?settings.volume:1,0,1);
  const autoTarget=settings.auto?(rms>.0025*volume?clamp(.125*volume/Math.max(.008*volume,1e-6,state.level),.45,8):Math.min(1,state.agc)):1;
  state.agc+=(autoTarget-state.agc)*coef(autoTarget<state.agc?.065:.36);
  const threshold=(settings.gate==='strong'?.009:settings.gate==='light'?.0035:0)*volume;
  const gateTarget=threshold?clamp((rms/threshold-.5)*.72,.22,1):1;
  state.gate+=(gateTarget-state.gate)*coef(gateTarget>state.gate?.012:.18);
  const total=clamp(settings.gain*state.agc,0,16);
  const level=state.level*total;
  const compressThreshold=Math.max(1e-6,.22*volume);
  const compression=settings.auto&&level>compressThreshold?Math.pow(compressThreshold/level,2/3):1;
  state.compression+=(compression-state.compression)*coef(compression<state.compression?.025:.18);
  const target=total*state.gate*state.compression;
  const slew=1-Math.exp(-1/(sr*.012)),peakDecay=Math.exp(-1/(sr*.10)),release=1-Math.exp(-1/(sr*.10));
  const ceiling=.891250938; // -1 dBFS sample peak (not a true-peak meter).
  for(let i=0;i<n;i++){
    state.gain+=(target-state.gain)*slew;
    let peak=0;
    for(let c=0;c<channels;c++){const src=input[c]||input[0];const x=src&&Number.isFinite(src[i])?src[i]:0;peak=Math.max(peak,Math.abs(x*state.gain));}
    state.peak=Math.max(peak,state.peak*peakDecay);
    const limit=state.peak>ceiling?ceiling/state.peak:1;
    state.limiter=limit<state.limiter?limit:state.limiter+(limit-state.limiter)*release;
    for(let c=0;c<channels;c++){
      const src=input[c]||input[0],x=src&&Number.isFinite(src[i])?src[i]:0;
      const previous=state.delay[c][state.pos];state.delay[c][state.pos]=x*state.gain;
      output[c][i]=clamp(previous*state.limiter,-ceiling,ceiling);
    }
    for(let c=channels;c<output.length;c++)output[c][i]=output[0][i];
    state.pos=(state.pos+1)%state.n;
  }
}
