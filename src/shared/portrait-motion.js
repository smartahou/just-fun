function jfPortraitNormalizeTrack(points,mode='smooth'){
  if(!Array.isArray(points)||points.length<1||points.length>1800)throw Error('动态取景轨迹无效');
  let prev=-1;
  return points.map(p=>{
    if(!p||typeof p.t!=='number'||typeof p.x!=='number'||!Number.isFinite(p.t)||!Number.isFinite(p.x)||p.t<0||p.t>172800||p.x<0||p.x>1)throw Error('动态取景坐标无效');
    const precision=mode==='cinematic'?1e8:10000;
    const t=Math.round(p.t*1000)/1000,x=Math.round(p.x*precision)/precision;
    if(t<=prev)throw Error('取景时间必须严格递增');prev=t;
    if(mode==='cinematic'){const v=p.v===undefined?0:p.v;if(typeof v!=='number'||!Number.isFinite(v)||Math.abs(v)>20)throw Error('取景速度无效');return {t,x,v:Math.round(v*1e8)/1e8};}
    return {t,x};
  });
}

function jfPortraitCoefficients(points,i,mode='smooth'){
  const a=points[i],b=points[i+1],d=b.x-a.x,h=b.t-a.t;
  if(mode==='cinematic'){const m0=(a.v||0)*h,m1=(b.v||0)*h;return [a.x,m0,3*d-2*m0-m1,-2*d+m0+m1];}
  if(mode!=='monotone')return [a.x,0,3*d,-2*d];
  const slope=j=>(points[j+1].x-points[j].x)/(points[j+1].t-points[j].t);
  const tangent=j=>{
    if(j===0)return slope(0);
    if(j===points.length-1)return slope(j-1);
    const l=slope(j-1),r=slope(j);
    if(l*r<=0)return 0;
    const hl=points[j].t-points[j-1].t,hr=points[j+1].t-points[j].t;
    const w1=2*hr+hl,w2=hr+2*hl;
    return (w1+w2)/(w1/l+w2/r);
  };
  const m0=tangent(i)*h,m1=tangent(i+1)*h;
  return [a.x,m0,3*d-2*m0-m1,-2*d+m0+m1];
}

function jfPortraitXAt(points,t,mode='smooth'){
  if(!points.length)return .5;
  if(t<=points[0].t)return points[0].x;
  let lo=0,hi=points.length-1;
  if(t>=points[hi].t)return points[hi].x;
  while(hi-lo>1){const mid=(lo+hi)>>1;if(t<points[mid].t)hi=mid;else lo=mid;}
  const a=points[lo],b=points[hi],u=(t-a.t)/(b.t-a.t);
  const c=jfPortraitCoefficients(points,lo,mode);
  return Math.max(0,Math.min(1,((c[3]*u+c[2])*u+c[1])*u+c[0]));
}

function jfPortraitExpression(points,mode='smooth'){
  const num=n=>Number(n).toFixed(8);
  if(points.length===1)return num(points[0].x);
  function branch(lo,hi){
    if(hi-lo===1){
      const a=points[lo],b=points[hi],u='((t-'+num(a.t)+')/'+num(b.t-a.t)+')';
      const c=jfPortraitCoefficients(points,lo,mode).map(num);
      return '((('+c[3]+'*'+u+'+('+c[2]+'))*'+u+'+('+c[1]+'))*'+u+'+('+c[0]+'))';
    }
    const mid=(lo+hi)>>1;
    return 'if(lt(t,'+num(points[mid].t)+'),'+branch(lo,mid)+','+branch(mid,hi)+')';
  }
  return 'if(lte(t,'+num(points[0].t)+'),'+num(points[0].x)+',if(gte(t,'+num(points.at(-1).t)+'),'+num(points.at(-1).x)+',clip('+branch(0,points.length-1)+',0,1)))';
}

function jfPortraitApproach(current,target,seconds,dead=.035,maxSpeed=.50){
  const delta=target-current;if(Math.abs(delta)<=dead)return current;
  const change=Math.sign(delta)*Math.min(Math.abs(delta),Math.max(0,seconds)*maxSpeed,Math.abs(delta)*(1-Math.exp(-Math.max(0,seconds)*5)));
  return Math.min(1,Math.max(0,current+change));
}

function jfPortraitPatch(gray,w,h,x,y,pw,ph){
  const data=[];let sum=0,sq=0;
  for(let j=0;j<ph;j+=2)for(let i=0;i<pw;i+=2){const v=gray[(y+j)*w+x+i];data.push(v);sum+=v;sq+=v*v;}
  const mean=sum/data.length,variance=sq/data.length-mean*mean;
  return {data,mean,variance,x,y,pw,ph};
}

function jfPortraitTrackPatch(gray,w,h,patch,radius=20){
  if(patch.variance<45)return null;
  let best=null;
  const {pw,ph}=patch;
  const x0=Math.max(0,patch.x-radius),x1=Math.min(w-pw,patch.x+radius),y0=Math.max(0,patch.y-radius),y1=Math.min(h-ph,patch.y+radius);
  for(let y=y0;y<=y1;y+=2)for(let x=x0;x<=x1;x+=2){
    const candidate=jfPortraitPatch(gray,w,h,x,y,pw,ph);
    if(candidate.variance<30)continue;
    let error=0;
    for(let i=0;i<patch.data.length;i++)error+=Math.abs((patch.data[i]-patch.mean)-(candidate.data[i]-candidate.mean));
    error=error/patch.data.length+Math.abs(candidate.mean-patch.mean)*.12;
    // A tiny motion prior discourages switching to a distant similar patch.
    error+=Math.hypot(x-patch.x,y-patch.y)*.035;
    if(!best||error<best.error)best={...candidate,error};
  }
  if(!best||best.error>19)return null;
  // Keep the original appearance as an anchor; update location only.
  return {...patch,x:best.x,y:best.y,error:best.error};
}

function jfPortraitSmoothManual(points){
  // Small centered filter, no input lag and no smoothing across unrecorded gaps.
  return points.map((p,i)=>{
    const a=points[i-1],b=points[i+1];
    if(!a||!b||p.anchor||p.t-a.t>.35||b.t-p.t>.35)return {t:p.t,x:p.x};
    const u=(p.t-a.t)/(b.t-a.t),linear=a.x+(b.x-a.x)*u;
    return {t:p.t,x:Math.round((p.x*.65+linear*.35)*10000)/10000};
  });
}
