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
