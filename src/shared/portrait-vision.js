function jfVisionChoose(candidates,previous,seed=null){
  const center=b=>({x:b.x+b.w/2,y:b.y+b.h/2});
  const intersection=(a,b)=>Math.max(0,Math.min(a.x+a.w,b.x+b.w)-Math.max(a.x,b.x))*Math.max(0,Math.min(a.y+a.h,b.y+b.h)-Math.max(a.y,b.y));
  const anchor=previous||seed;
  if(!anchor)return null;
  const p=center(anchor);
  const ranked=[];
  for(const c of candidates){
    if(!c||!Number.isFinite(c.x)||!Number.isFinite(c.y)||!(c.w>0&&c.h>0))continue;
    const q=center(c),distance=Math.hypot(q.x-p.x,q.y-p.y);
    const overlap=intersection(anchor,c);
    if(!previous&&!overlap)continue;
    if(previous&&distance>Math.max(.12,Math.min(.24,anchor.w*.9+.07))&&!overlap)continue;
    const fit=overlap/Math.max(.00001,Math.min(anchor.w*anchor.h,c.w*c.h));
    const size=Math.abs(Math.log(Math.max(.001,c.w)/Math.max(.001,anchor.w)));
    ranked.push({c,score:distance-.10*fit+.025*Math.min(size,3)+(c.kind==='face'?0:.025)});
  }
  ranked.sort((a,b)=>a.score-b.score);
  if(!ranked.length)return null;
  // Similar nearby detections cannot establish identity. Hold instead of jumping.
  if(previous&&ranked.length>1&&ranked[1].score-ranked[0].score<.025&&intersection(ranked[0].c,ranked[1].c)===0)return null;
  return ranked[0].c;
}

function jfVisionPredictBox(previous,prior,time){
  if(!previous)return null;
  if(!prior||previous.t<=prior.t)return previous;
  const dt=Math.min(.65,Math.max(0,time-previous.t)),interval=previous.t-prior.t;
  const clamp=v=>Math.max(-.075,Math.min(.075,v));
  return {...previous,x:previous.x+clamp((previous.x+previous.w/2-prior.x-prior.w/2)/interval*dt),y:previous.y+clamp((previous.y+previous.h/2-prior.y-prior.h/2)/interval*dt)};
}

function jfVisionPlan(samples,ratio,lead=.22){
  if(!samples.length)return [];
  const clamp=x=>Math.max(0,Math.min(1,x));
  // Centered smoothing sees both sides of a sample. Preserve sustained motion,
  // and reject one-frame detection spikes rather than slowing the whole pan.
  const raw=samples.map((p,i)=>{
    const a=samples[i-1],b=samples[i+1];
    let x=p.x;
    if(a&&b&&b.t-a.t<=1.2){
      const linear=a.x+(b.x-a.x)*(p.t-a.t)/(b.t-a.t);
      x=Math.abs(p.x-linear)>.09&&Math.abs(a.x-b.x)<.065?linear:p.x*.72+linear*.28;
    }
    return {t:p.t,x:ratio<.999?clamp((x-ratio/2)/(1-ratio)):.5};
  });
  let j=0;
  return raw.map(p=>{
    const future=Math.min(raw.at(-1).t,p.t+lead);
    while(j+1<raw.length&&raw[j+1].t<future)j++;
    const a=raw[j],b=raw[j+1];
    const next=b?a.x+(b.x-a.x)*Math.max(0,Math.min(1,(future-a.t)/(b.t-a.t))):a.x;
    // Lead with a bounded composition offset, not unlimited extrapolation.
    const x=clamp(p.x+Math.max(-.065,Math.min(.065,next-p.x)));
    return {t:Math.round(p.t*1000)/1000,x:Math.round(x*10000)/10000,anchor:true};
  });
}

function jfVisionBufferState(time,scanned,duration,step,complete,playing){
  const future=Math.max(.42,step*1.5+.22);
  const safe=complete?duration:Math.max(0,scanned-future);
  const threshold=Math.max(.9,step*2.5);
  return {safe,canPlay:complete||safe-time>=(playing?.12:threshold)};
}
