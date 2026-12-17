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

function jfVisionLocalMotion(samples,i,radius=.36){
  const p=samples[i],rows=[];
  for(let j=i;j>=0&&p.t-samples[j].t<=radius;j--)rows.unshift(samples[j]);
  for(let j=i+1;j<samples.length&&samples[j].t-p.t<=radius;j++)rows.push(samples[j]);
  const fit=(weights)=>{
    const m=Array.from({length:3},()=>[0,0,0,0]);
    for(let j=0;j<rows.length;j++){
      const q=rows[j],u=(q.t-p.t)/radius,z=[1,u,u*u],w=weights[j];
      for(let a=0;a<3;a++){for(let b=0;b<3;b++)m[a][b]+=w*z[a]*z[b];m[a][3]+=w*z[a]*q.x;}
    }
    for(let a=0;a<3;a++){
      let k=a;for(let b=a+1;b<3;b++)if(Math.abs(m[b][a])>Math.abs(m[k][a]))k=b;
      if(Math.abs(m[k][a])<1e-8)return null;
      [m[a],m[k]]=[m[k],m[a]];
      const v=m[a][a];for(let b=a;b<4;b++)m[a][b]/=v;
      for(let k=0;k<3;k++){if(k===a)continue;const f=m[k][a];for(let b=a;b<4;b++)m[k][b]-=f*m[a][b];}
    }
    return m.map(row=>row[3]);
  };
  const before=samples[i-1],after=samples[i+1],fallback=()=>{
    const a=before||p,b=after||p;
    return {x:p.x,v:b.t>a.t?(b.x-a.x)/(b.t-a.t):0,a:0,span:Math.abs(b.x-a.x),noise:0};
  };
  if(rows.length<3)return fallback();
  const weights=rows.map(q=>Math.max(.12,1-Math.abs(q.t-p.t)/radius*.8)*(q.box?.kind==='pose'?.8:1));
  let c=fit(weights);if(!c)return fallback();
  const residual=rows.map(q=>{const u=(q.t-p.t)/radius;return Math.abs(q.x-(c[0]+c[1]*u+c[2]*u*u));});
  const sorted=residual.slice().sort((a,b)=>a-b),noise=sorted[Math.floor(sorted.length/2)];
  const limit=Math.max(.006,2.5*noise);
  c=fit(weights.map((w,j)=>w*Math.min(1,limit/Math.max(1e-8,residual[j]))))||c;
  const range=rows.map(q=>q.x).sort((a,b)=>a-b);
  return {x:Math.max(0,Math.min(1,c[0])),v:c[1]/radius,a:2*c[2]/(radius*radius),span:range.at(-1)-range[0],noise};
}

function jfVisionAdaptiveStep(samples,baseStep,remaining,slots){
  const floor=Math.max(.065,remaining/Math.max(1,slots));
  if(samples.length<3)return Math.max(floor,Math.min(.12,baseStep));
  const b=samples.at(-1),a=samples.at(-2),p=samples.at(-3);
  const dt=Math.max(.025,b.t-a.t),oldDt=Math.max(.025,a.t-p.t);
  const v=(b.x-a.x)/dt,old=(a.x-p.x)/oldDt;
  const acc=Math.abs(v-old)/Math.max(.04,(dt+oldDt)/2);
  const step=Math.abs(v)>.20||acc>.85?.07:Math.abs(v)>.08||acc>.35?.10:Math.abs(v)>.025||acc>.12?.145:.22;
  return Math.max(floor,Math.min(.24,step));
}

function jfVisionPlanCinematic(samples,ratio){
  if(!samples.length)return [];
  const clamp=(x,a=0,b=1)=>Math.max(a,Math.min(b,x));
  const travel=1-ratio;
  if(travel<.001)return samples.map(p=>({t:p.t,x:.5,anchor:true}));
  // Reject an isolated jump if the two neighbours agree; never discard a
  // sustained change in direction. All thresholds are source-width units.
  const cleaned=samples.map((p,i)=>{
    const a=samples[i-1],b=samples[i+1];
    if(a&&b&&b.t-a.t<.7&&Math.abs(a.x-b.x)<.025){
      const x=a.x+(b.x-a.x)*(p.t-a.t)/(b.t-a.t);
      if(Math.abs(p.x-x)>.055)return {...p,x,box:null};
    }
    return p;
  });
  const states=cleaned.map((p,i)=>{
    // A long/irregular sample gap gets the local linear fallback instead of
    // attempting to invent fine acceleration from sparse data.
    const a=cleaned[i-1],b=cleaned[i+1];
    const gap=Math.max(a?p.t-a.t:0,b?b.t-p.t:0);
    const wide=jfVisionLocalMotion(cleaned,i,.38);
    const moving=Math.abs(wide.v)>.10||Math.abs(wide.a)>.5;
    const local=moving?jfVisionLocalMotion(cleaned,i,Math.max(.22,Math.min(.38,gap*2.2))):wide;
    return {...local,t:p.t,box:p.box,gap};
  });
  let previous=null,j=0;
  return states.map((p,i)=>{
    // Use real future observations; when braking or turning, shorten the
    // lookahead instead of dragging the viewport past the stopping point.
    const speed=Math.abs(p.v),braking=p.v*p.a<-.012;
    const lead=braking?.025:clamp(.035+speed*.35+Math.min(.08,Math.abs(p.a)*.025),.035,.18);
    const t=Math.min(states.at(-1).t,p.t+lead);
    while(j+1<states.length&&states[j+1].t<t)j++;
    // The adaptive lead can decrease abruptly; never use an interval later
    // than the requested timestamp.
    while(j>0&&states[j].t>t)j--;
    const a=states[j],b=states[j+1];
    const future=b&&b.t-a.t<.65?a.x+(b.x-a.x)*clamp((t-a.t)/(b.t-a.t)):a.x;
    let center=p.x+clamp(future-p.x,-ratio*.10,ratio*.10);
    // A tripod-like hold only for small local excursions; real sustained
    // motion is not subject to a velocity cap.
    const stable=p.span<.012&&speed<.022&&Math.abs(p.a)<.12;
    if(stable&&previous!==null&&Math.abs(previous-center)<.018)center=previous;
    // Keep the selected head inside the crop when its box fits, rather than
    // blindly centering every noisy detection. The rejected outlier has no box.
    if(p.box&&p.box.w<ratio*.9){
      const left=p.box.x,right=left+p.box.w,margin=ratio*.035;
      const lo=right+margin-ratio/2,hi=left-margin+ratio/2;
      if(lo<=hi)center=clamp(center,lo,hi);
    }
    center=clamp(center,ratio/2,1-ratio/2);previous=center;
    return {t:Math.round(p.t*1000)/1000,x:Math.round(clamp((center-ratio/2)/travel)*10000)/10000,anchor:true};
  });
}

function jfVisionCinematicBuffer(time,scanned,duration,step,complete,playing){
  // The longest local-fit radius plus maximum lead and the next interpolation
  // segment must all be known before displaying a timestamp.
  const future=Math.max(.78,step*2.5+.20);
  const safe=complete?duration:Math.max(0,scanned-future);
  const threshold=Math.max(1.05,step*2.8);
  return {safe,canPlay:complete||safe-time>=(playing?.10:threshold)};
}

function jfVisionJerkSolve(target,weights,h){
 const n=target.length,A=Array.from({length:n},()=>new Float64Array(4)),rhs=new Float64Array(n);
 for(let i=0;i<n;i++){A[i][0]=weights[i];rhs[i]=weights[i]*target[i];}
 for(const [p,w] of [[[1,-2,1],(.16/h)**4],[[-1,3,-3,1],(.28/h)**6]])for(let i=0;i+p.length<=n;i++)for(let j=0;j<p.length;j++)for(let k=0;k<=j;k++)A[i+j][j-k]+=w*p[j]*p[k];
 const L=Array.from({length:n},()=>new Float64Array(4));
 for(let i=0;i<n;i++)for(let j=Math.max(0,i-3);j<=i;j++){let s=A[i][i-j];for(let k=Math.max(0,i-3,j-3);k<j;k++)s-=L[i][i-k]*L[j][j-k];L[i][i-j]=i===j?Math.sqrt(Math.max(1e-12,s)):s/L[j][0];}
 const y=new Float64Array(n),x=new Float64Array(n);
 for(let i=0;i<n;i++){let s=rhs[i];for(let j=Math.max(0,i-3);j<i;j++)s-=L[i][i-j]*y[j];y[i]=s/L[i][0];}
 for(let i=n-1;i>=0;i--){let s=y[i];for(let j=i+1;j<Math.min(n,i+4);j++)s-=L[j][j-i]*x[j];x[i]=s/L[i][0];}return Array.from(x);
}

function jfVisionPlanJerk(samples,ratio,maxPoints=1700){
 if(!samples.length)return [];
 const clamp=(x,a=0,b=1)=>Math.max(a,Math.min(b,x)),travel=1-ratio;
 const start=Math.round(samples[0].t*1000),end=Math.round(samples.at(-1).t*1000);
 const step=Math.max(100,Math.ceil((end-start)/Math.max(1,maxPoints-2))),n=Math.floor((end-start)/step)+1,h=step/1000;
 const round=x=>Math.round(x*1e8)/1e8,pos=x=>travel>.001?clamp((x-ratio/2)/travel):.5;
 if(n<4||travel<.001)return [{t:start/1000,x:round(pos(samples[0].x)),v:0,anchor:true}];
 const clean=samples.map((p,i)=>{const a=samples[i-1],b=samples[i+1];if(a&&b&&b.t-a.t<.7&&Math.abs(a.x-b.x)<.025){const x=a.x+(b.x-a.x)*(p.t-a.t)/(b.t-a.t);if(Math.abs(x-p.x)>.055)return {...p,x,box:null};}return p;});
 let j=0;const grid=Array.from({length:n},(_,i)=>{const t=(start+i*step)/1000;while(j+1<clean.length&&clean[j+1].t<t)j++;const a=clean[j],b=clean[j+1],u=b?clamp((t-a.t)/(b.t-a.t)):0,x=b?a.x+(b.x-a.x)*u:a.x,box=u<.5?a.box:b?.box;const head=box&&box.w<ratio?box.w:Math.min(ratio*.5,.13),tol=clamp((ratio-head)*.32,ratio*.045,ratio*.18);return {t,center:pos(x),lo:pos(x-tol),hi:pos(x+tol)};});
 const desired=new Array(n);let from=0,lo=grid[0].lo,hi=grid[0].hi;
 for(let i=1;i<=n;i++){const l=i<n?Math.max(lo,grid[i].lo):Infinity,r=i<n?Math.min(hi,grid[i].hi):-Infinity;if(l<=r){lo=l;hi=r;continue;}const aim=clamp(grid[from].center,lo,hi);for(let k=from;k<i;k++)desired[k]=aim;if(i<n){from=i;lo=grid[i].lo;hi=grid[i].hi;}}
 const k=Math.max(1,Math.round(.35/h));
 for(let i=0;i<n;i++){const a=grid[Math.max(0,i-k)],b=grid[Math.min(n-1,i+k)],speed=Math.abs(b.center-a.center)/Math.max(h,b.t-a.t),mix=clamp((speed-.04)/.20)*.6;desired[i]=desired[i]*(1-mix)+grid[i].center*mix;}
 // Only re-center endpoints for a significant net pan; avoid endpoint
 // oscillation on a stationary subject. Average a short endpoint window.
 const edge=Math.max(1,Math.round(.25/h)),avg=(a,b)=>grid.slice(a,b).reduce((s,g)=>s+g.center,0)/(b-a);
 const first=avg(0,Math.min(n,edge)),last=avg(Math.max(0,n-edge),n),pan=Math.abs(last-first)>.13;
 let target=desired.slice(),weights=target.map(()=>1);
 function pinEnds(){if(pan)for(let i=0;i<edge&&i<n;i++){target[i]=first;weights[i]=12;target[n-1-i]=last;weights[n-1-i]=12;}}
 pinEnds();let control=jfVisionJerkSolve(target,weights,h);
 for(let pass=0;pass<3;pass++){for(let i=0;i<n;i++){const value=(control[Math.max(0,i-1)]+4*control[i]+control[Math.min(n-1,i+1)])/6,g=grid[i],error=clamp(value,g.lo,g.hi)-value;if(Math.abs(error)>.003){weights[i]=7;target[i]=clamp(control[i]+error);}else{weights[i]=1;target[i]=desired[i];}}pinEnds();control=jfVisionJerkSolve(target,weights,h);}
 control=control.map(x=>clamp(x));control[1]=control[0];control[n-2]=control[n-1];
 const out=control.map((x,i)=>{const a=control[Math.max(0,i-1)],b=control[Math.min(n-1,i+1)];return {t:grid[i].t,x:round((a+4*x+b)/6),v:round((b-a)/(2*h)),anchor:true};});
 if(end/1000>out.at(-1).t)out.push({t:end/1000,x:out.at(-1).x,v:0,anchor:true});return out;
}

function jfVisionJerkMetrics(points){let jump=0,jerkEnergy=0,previous=0;for(let i=0;i+1<points.length;i++){const a=points[i],b=points[i+1],h=b.t-a.t,d=b.x-a.x,m0=a.v*h,m1=b.v*h,c2=3*d-2*m0-m1,c3=-2*d+m0+m1,start=2*c2/h**2,end=(2*c2+6*c3)/h**2;if(i)jump=Math.max(jump,Math.abs(start-previous));previous=end;jerkEnergy+=(6*c3/h**3)**2*h;}return {jump,jerkEnergy};}

function jfVisionObserve(scan,candidates,t){
  const last=scan.box,predicted=jfVisionPredictBox(last,scan.prior,t);
  let choice=jfVisionChoose(candidates,predicted,scan.seed);
  if(!last)return {choice,lost:!choice,missingSince:null};
  const center=b=>({x:b.x+b.w/2,y:b.y+b.h/2});
  const p=center(last),q=predicted?center(predicted):p;
  const outward=(p.x<.12&&q.x<p.x-.008)||(p.x>.88&&q.x>p.x+.008)||(p.y<.10&&q.y<p.y-.008)||(p.y>.90&&q.y>p.y+.008);
  const outside=outward&&(q.x<0||q.x>1||q.y<0||q.y>1);
  if(choice&&(scan.missingSince!=null||outward)){
    const c=center(choice);
    const dist=Math.hypot(c.x-q.x,c.y-q.y),size=Math.abs(Math.log(choice.w/last.w));
    // After a gap or near an outward-moving edge, require a much tighter
    // spatial match. This is not biometric re-identification.
    if(outside||dist>Math.max(.045,Math.min(.10,last.w*.55))||size>Math.log(2.2))choice=null;
  }
  if(choice)return {choice,lost:false,missingSince:null};
  const missingSince=scan.missingSince??t;
  const grace=Math.max(.65,Math.min(1.2,scan.step*1.5));
  return {choice:null,missingSince,lost:outside||outward||t-scan.lastSeen>=grace};
}

function jfVisionHoldTrack(points,time){
  if(!points.length)return [];
  const out=points.map(p=>({...p})),last=out.at(-1),t=Math.round(time*1000)/1000;
  last.v=0;
  if(t>last.t)out.push({t,x:last.x,v:0,anchor:true});
  return out;
}

function jfVisionResumePrefix(points,start,holdFrom){
  const t=Math.round(start*1000)/1000;
  const prefix=points.filter(p=>p.t<t-.0005).map(p=>({...p}));
  // Keep the confirmed stationary interval intact, rather than interpolating
  // from the previous subject across the entire gap to the new subject.
  if(holdFrom!=null&&t>holdFrom&&prefix.length){
    const last=prefix.at(-1),end=t-.001;
    if(end>last.t)prefix.push({t:end,x:last.x,v:0,anchor:true});
  }
  return prefix;
}
