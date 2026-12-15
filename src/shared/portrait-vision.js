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
