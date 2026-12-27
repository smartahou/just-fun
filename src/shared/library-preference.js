function jfPreferenceScore(entry){
  return Number.isFinite(entry?.score)?entry.score:0;
}

function jfPreferenceVote(a,b,result,now=Date.now()){
  if(![0,.5,1].includes(result))throw Error('无效选择');
  const sa=jfPreferenceScore(a),sb=jfPreferenceScore(b);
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

// Equivalent to shuffling ties and retaining the first five after the
// stable participation / distance sort, without sorting a whole library.
function jfLargePair(items,recent,random){
  const key=x=>x.key||x.id,preferFresh=random()<.7;
  let first,best=Infinity,ties=0;
  for(const x of items){
    const count=preferFresh?(x.preference?.count||0):0;
    if(count<best){best=count;ties=0;}
    if(count===best){
      ties++;
      if(random()<1/ties)first=x;
    }
  }
  const excluded=new Set(),id=key(first);
  for(const pair of recent){
    const [a,b]=pair.split(':');
    if(a===id)excluded.add(b);
    if(b===id)excluded.add(a);
  }
  const nearest=random()<.7,score=jfPreferenceScore(first.preference);
  const pool=[];
  function collect(retry){
    for(const x of items){
      if(key(x)===id||(!retry&&excluded.has(key(x))))continue;
      const distance=nearest?Math.abs(jfPreferenceScore(x.preference)-score):0;
      const count=x.preference?.count||0,j=random();
      let pos=pool.length;
      while(pos){
        const prev=pool[pos-1];
        if((distance-prev.distance||count-prev.count||j-prev.j)>=0)break;
        pos--;
      }
      if(pos<5){
        pool.splice(pos,0,{x,distance,count,j});
        if(pool.length>5)pool.pop();
      }
    }
  }
  collect(false);
  if(!pool.length)collect(true);
  if(!pool.length)return null;
  const second=pool[Math.floor(random()*pool.length)].x;
  return random()<.5?[first,second]:[second,first];
}

function jfChoosePair(items, recent=[], now=Date.now(),random=Math.random){
  if(items.length<2)return null;
  if(items.length>512)return jfLargePair(items,recent,random);
  const shuffled=items.map(item=>({item,j:random()})).sort((a,b)=>a.j-b.j).map(x=>x.item);
  const fresh=shuffled.sort((a,b)=>(a.preference?.count||0)-(b.preference?.count||0));
  const first=random()<.7?fresh[0]:fresh[Math.floor(random()*fresh.length)];
  const key=x=>x.key||x.id;
  const pairKey=(a,b)=>[key(a),key(b)].sort().join(':');
  let pool=fresh.filter(x=>key(x)!==key(first)&&!recent.includes(pairKey(first,x)));
  if(!pool.length)pool=fresh.filter(x=>key(x)!==key(first));
  const score=jfPreferenceScore(first.preference);
  if(random()<.7)pool.sort((a,b)=>Math.abs(jfPreferenceScore(a.preference)-score)-Math.abs(jfPreferenceScore(b.preference)-score));
  const second=pool[Math.floor(random()*Math.min(5,pool.length))];
  return random()<.5?[first,second]:[second,first];
}

function jfPreferenceOrder(a,b){
  const id=x=>x.key||x.id;
  return Number(!!b.preference)-Number(!!a.preference)||jfPreferenceScore(b.preference)-jfPreferenceScore(a.preference)||String(a.title||a.displayName||a.name||id(a)).localeCompare(String(b.title||b.displayName||b.name||id(b)),'zh-CN')||id(a).localeCompare(id(b));
}

function jfPreferenceRanked(items,entries){
  return items.map(({key,id,title,displayName,name})=>({
    key,id,title,displayName,name,preference:entries[key||id]
  })).sort(jfPreferenceOrder);
}

function jfPreferenceMove(items,entries,moved,target,side,now=Date.now()){
  return jfPreferenceMoveGroup(items,entries,[moved],target,side,now);
}

function jfPreferenceEdgeSpeed(y,height,edge=100,maxSpeed=960){
  if(!Number.isFinite(y)||!Number.isFinite(height)||height<=0||y<0||y>height)return 0;
  edge=Math.min(edge,height/3);
  const factor=y<edge?-(1-y/edge):y>height-edge?(1-(height-y)/edge):0;
  return Math.sign(factor)*factor*factor*maxSpeed;
}

function jfPreferenceTop(items,entries,moved,now=Date.now()){
 const id=x=>x.key||x.id;let first=null,found=false;
 for(const item of items){const key=id(item);if(key===moved)found=true;const ranked={...item,preference:entries[key]||null};if(!first||jfPreferenceOrder(ranked,first)<0)first=ranked;}
 if(!found)throw Error('资源已不存在');
 if(id(first)===moved)return entries;
 const old=entries[moved];return {...entries,[moved]:{...old,score:jfPreferenceScore(first.preference)+24,at:now,count:old?.count||0,manualAt:now}};
}

function jfPreferenceBottom(items,entries,moved,now=Date.now()){
  const ordered=jfPreferenceRanked(items,entries);
  const index=ordered.findIndex(x=>(x.key||x.id)===moved);
  if(index<0)throw Error('资源已不存在');
  if(index===ordered.length-1)return entries;
  // A negative score alone would still precede every unranked item.
  const group=ordered.splice(index,1);
  return jfPreferenceInsert(ordered,group,ordered.length,entries,now,true);
}

function jfPreferenceMoveGroup(items,entries,moved,target,side,now=Date.now()){
  if(!Array.isArray(moved)||!moved.length||moved.length>499||new Set(moved).size!==moved.length||moved.includes(target)||!['before','after'].includes(side))throw Error('无效排序位置');
  const id=x=>x.key||x.id,selected=new Set(moved);
  const ordered=jfPreferenceRanked(items,entries);
  const group=ordered.filter(x=>selected.has(id(x))),remaining=ordered.filter(x=>!selected.has(id(x)));
  const anchor=remaining.findIndex(x=>id(x)===target);
  if(group.length!==moved.length||anchor<0)throw Error('资源已不存在');
  const to=anchor+(side==='after'?1:0);
  if(group.every((x,i)=>x===ordered[to+i]))return entries;
  return jfPreferenceInsert(remaining,group,to,entries,now,true);
}

// Both drag and import use the same gap and tie rules. Incoming items
// already have a chosen order and need a slot even if their titles happen
// to put them in that position. Only client drag requests have a 499 limit.
function jfPreferenceInsert(remaining,group,to,entries,now,manual){
  const id=x=>x.key||x.id,selected=new Set(group.map(id));
  const next=[...remaining.slice(0,to),...group,...remaining.slice(to)];
  const scores=new Map();let prev=Infinity;
  for(const x of remaining){
    const score=x.preference?jfPreferenceScore(x.preference):(Number.isFinite(prev)?prev-1:0);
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
  // An import at the tail occupies one interval, regardless of batch size.
  const step=lo===null?(manual?24:1/(n+1)):(upper-lo)/(n+1);
  group.forEach((x,i)=>{
    const score=upper===null?(lo??0)+24*(n-i):upper-step*(i+1);
    scores.set(id(x),score);
  });
  const result={...entries};let lastRanked=to+n-1;
  for(let i=0;i<next.length;i++)if(next[i].preference)lastRanked=Math.max(lastRanked,i);
  for(let i=0;i<=lastRanked;i++){
    const key=id(next[i]),old=entries[key],value=scores.get(key);
    if(selected.has(key)||!old||jfPreferenceScore(old)!==value)
      result[key]={...old,score:value,at:now,count:old?.count||0,...(manual&&selected.has(key)?{manualAt:now}:{})};
  }
  return result;
}
