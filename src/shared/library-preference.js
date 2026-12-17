function jfPreferenceScore(entry, now=Date.now()){
  if(!entry||!Number.isFinite(entry.score)||!Number.isFinite(entry.at))return 0;
  return entry.score*Math.pow(.5,Math.max(0,now-entry.at)/(90*86400000));
}

function jfPreferenceVote(a,b,result,now=Date.now()){
  if(![0,.5,1].includes(result))throw Error('无效选择');
  const sa=jfPreferenceScore(a,now),sb=jfPreferenceScore(b,now);
  const expected=1/(1+Math.pow(10,(sb-sa)/400));
  const delta=48*(result-expected);
  return [{score:sa+delta,at:now,count:(a?.count||0)+1},{score:sb-delta,at:now,count:(b?.count||0)+1}];
}

function jfTagNormalize(tags){
  if(!Array.isArray(tags)||tags.some(t=>typeof t!=='string'))throw Error('标签参数无效');
  const result=[], seen=new Set();
  for(const raw of tags){const t=raw.trim();if(!t)continue;if(t.length>32)throw Error('单个标签不能超过 32 字');const key=t.toLowerCase();if(!seen.has(key)){seen.add(key);result.push(t);}}
  if(result.length>24)throw Error('每项最多 24 个标签');
  return result;
}

function jfTagMatches(tags,selected,any=false){
  const current=new Set((tags||[]).map(t=>t.toLowerCase()));
  return !selected.length||(any?selected.some(t=>current.has(t.toLowerCase())):selected.every(t=>current.has(t.toLowerCase())));
}

function jfTagTransform(tags,from,to){
  return jfTagNormalize((tags||[]).flatMap(t=>t.toLowerCase()===from.toLowerCase()?(to?[to]:[]):[t]));
}

function jfChoosePair(items, recent=[], now=Date.now(),random=Math.random){
  if(items.length<2)return null;
  const shuffled=items.map(item=>({item,j:random()})).sort((a,b)=>a.j-b.j).map(x=>x.item);
  const fresh=shuffled.sort((a,b)=>(a.preference?.count||0)-(b.preference?.count||0));
  const first=random()<.7?fresh[0]:fresh[Math.floor(random()*fresh.length)];
  const key=x=>x.key||x.id;
  const pairKey=(a,b)=>[key(a),key(b)].sort().join(':');
  let pool=fresh.filter(x=>key(x)!==key(first)&&!recent.includes(pairKey(first,x)));
  if(!pool.length)pool=fresh.filter(x=>key(x)!==key(first));
  if(random()<.7)pool.sort((a,b)=>Math.abs(jfPreferenceScore(a.preference,now)-jfPreferenceScore(first.preference,now))-Math.abs(jfPreferenceScore(b.preference,now)-jfPreferenceScore(first.preference,now)));
  const second=pool[Math.floor(random()*Math.min(5,pool.length))];
  return random()<.5?[first,second]:[second,first];
}

function jfPreferenceOrder(a,b,now=Date.now()){
  const id=x=>x.key||x.id;
  return Number(!!b.preference)-Number(!!a.preference)||jfPreferenceScore(b.preference,now)-jfPreferenceScore(a.preference,now)||String(a.title||a.displayName||a.name||id(a)).localeCompare(String(b.title||b.displayName||b.name||id(b)),'zh-CN')||id(a).localeCompare(id(b));
}

function jfPreferenceMove(items,entries,moved,target,side,now=Date.now()){
  if(moved===target||!['before','after'].includes(side))throw Error('无效排序位置');
  const id=x=>x.key||x.id;
  const ordered=items.map(x=>({...x,preference:entries[id(x)]||null})).sort((a,b)=>jfPreferenceOrder(a,b,now));
  const from=ordered.findIndex(x=>id(x)===moved),anchor=ordered.findIndex(x=>id(x)===target);
  if(from<0||anchor<0)throw Error('资源已不存在');
  const next=ordered.slice(),[item]=next.splice(from,1);
  const to=next.findIndex(x=>id(x)===target)+(side==='after'?1:0);
  next.splice(to,0,item);
  if(next.every((x,i)=>id(x)===id(ordered[i])))return entries;
  const remaining=next.filter(x=>id(x)!==moved);
  const scores=new Map();let prev=Infinity;
  // Turn ties into tiny strictly ordered gaps; unranked tail gets synthetic
  // slots below all ranked resources, only materialized when needed.
  for(const x of remaining){
    const score=x.preference?jfPreferenceScore(x.preference,now):(Number.isFinite(prev)?prev-1:0);
    const adjusted=Math.min(score,prev-0.0001);
    scores.set(id(x),adjusted);prev=adjusted;
  }
  const upper=to>0?scores.get(id(next[to-1])):null;
  const lower=to<next.length-1?scores.get(id(next[to+1])):null;
  const score=upper===null?(lower??0)+24:lower===null?upper-24:(upper+lower)/2;
  scores.set(moved,score);
  const result={...entries};
  let lastRanked=to;
  for(let i=0;i<next.length;i++)if(next[i].preference)lastRanked=Math.max(lastRanked,i);
  for(let i=0;i<=lastRanked;i++){
    const x=next[i],key=id(x),old=entries[key],value=scores.get(key);
    if(key===moved||!old||jfPreferenceScore(old,now)!==value)
      result[key]={...old,score:value,at:now,count:old?.count||0,...(key===moved?{manualAt:now}:{})};
  }
  return result;
}

function jfPreferenceEdgeSpeed(y,height,edge=100,maxSpeed=960){
  if(!Number.isFinite(y)||!Number.isFinite(height)||height<=0||y<0||y>height)return 0;
  edge=Math.min(edge,height/3);
  const factor=y<edge?-(1-y/edge):y>height-edge?(1-(height-y)/edge):0;
  return Math.sign(factor)*factor*factor*maxSpeed;
}

function jfPreferenceTop(items,entries,moved,now=Date.now()){
 const id=x=>x.key||x.id;let first=null,found=false;
 for(const item of items){const key=id(item);if(key===moved)found=true;const ranked={...item,preference:entries[key]||null};if(!first||jfPreferenceOrder(ranked,first,now)<0)first=ranked;}
 if(!found)throw Error('资源已不存在');
 if(id(first)===moved)return entries;
 const old=entries[moved];return {...entries,[moved]:{...old,score:jfPreferenceScore(first.preference,now)+24,at:now,count:old?.count||0,manualAt:now}};
}

function jfPreferenceMoveGroup(items,entries,moved,target,side,now=Date.now()){
  if(!Array.isArray(moved)||!moved.length||moved.length>499||new Set(moved).size!==moved.length||moved.includes(target)||!['before','after'].includes(side))throw Error('无效排序位置');
  if(moved.length===1)return jfPreferenceMove(items,entries,moved[0],target,side,now);
  const id=x=>x.key||x.id,selected=new Set(moved);
  const ordered=items.map(x=>({...x,preference:entries[id(x)]||null})).sort((a,b)=>jfPreferenceOrder(a,b,now));
  const group=ordered.filter(x=>selected.has(id(x))),remaining=ordered.filter(x=>!selected.has(id(x)));
  const anchor=remaining.findIndex(x=>id(x)===target);
  if(group.length!==moved.length||anchor<0)throw Error('资源已不存在');
  const to=anchor+(side==='after'?1:0),next=[...remaining.slice(0,to),...group,...remaining.slice(to)];
  if(next.every((x,i)=>id(x)===id(ordered[i])))return entries;
  const scores=new Map();let prev=Infinity;
  for(const x of remaining){
    const score=x.preference?jfPreferenceScore(x.preference,now):(Number.isFinite(prev)?prev-1:0);
    const adjusted=Math.min(score,prev-Math.max(.0001,Math.abs(prev===Infinity?0:prev)*1e-12));
    scores.set(id(x),adjusted);prev=adjusted;
  }
  const upper=to>0?scores.get(id(remaining[to-1])):null,lower=to<remaining.length?scores.get(id(remaining[to])):null;
  const n=group.length;
  // If the insertion gap is tiny, widen it by shifting the following
  // scores, preserving their relative order and existing vote counts.
  if(upper!==null&&lower!==null&&upper-lower<(n+1)*.0001){
    const shift=(n+1)*.0001-(upper-lower);
    for(let i=to;i<remaining.length;i++){const key=id(remaining[i]);scores.set(key,scores.get(key)-shift);}
  }
  const lo=to<remaining.length?scores.get(id(remaining[to])):null;
  group.forEach((x,i)=>{
    const score=upper===null?(lo??0)+24*(n-i):lo===null?upper-24*(i+1):upper-(upper-lo)*(i+1)/(n+1);
    scores.set(id(x),score);
  });
  const result={...entries};let lastRanked=to+n-1;
  for(let i=0;i<next.length;i++)if(next[i].preference)lastRanked=Math.max(lastRanked,i);
  for(let i=0;i<=lastRanked;i++){
    const key=id(next[i]),old=entries[key],value=scores.get(key);
    if(selected.has(key)||!old||jfPreferenceScore(old,now)!==value)
      result[key]={...old,score:value,at:now,count:old?.count||0,...(selected.has(key)?{manualAt:now}:{})};
  }
  return result;
}
