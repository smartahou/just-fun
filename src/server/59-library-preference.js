
/* Catalog-owned metadata: shares its vault, backups and library identity. */
function jfPrefKind(kind){if(!['video','image','books'].includes(kind))throw Error('资源类型无效');return kind;}
function jfPrefData(){const data=catalog.libraryPreference;return data&&typeof data==='object'?data:{};}
function jfPrefGroup(kind){return jfPrefData()[jfPrefKind(kind)]||{entries:{},last:null};}
function jfPrefEntry(kind,id){return jfPrefGroup(kind).entries?.[id]||null;}
function jfPrefBookTags(id){return jfPrefData().bookTags?.[id]||[];}
async function jfPrefTargets(kind,ids){
  jfPrefKind(kind);
  if(!Array.isArray(ids)||!ids.length||ids.length>500||ids.some(id=>typeof id!=='string'||!/^[a-f0-9]{16}$/.test(id))||new Set(ids).size!==ids.length)throw Error('资源编号无效');
  const source=kind==='books'?(await jfListBooks()).books:catalog.items.filter(x=>x.state==='ready'&&itemMediaKind(x)===kind&&!jfHlsChildKeys.has(x.key));
  const map=new Map(source.map(x=>[kind==='books'?x.id:x.key,x]));
  const found=ids.map(id=>map.get(id));if(found.some(x=>!x))throw Error('部分资源已经不存在，请刷新');
  return found;
}
function jfPrefSave(next,changes=[]){
  const old=catalog.libraryPreference,stamp=catalog.updatedAt;
  const before=changes.map(([item])=>item.tags);
  catalog.libraryPreference=next;
  changes.forEach(([item,tags])=>item.tags=tags);
  try{saveCatalog();}catch(e){catalog.libraryPreference=old;catalog.updatedAt=stamp;changes.forEach(([item],i)=>item.tags=before[i]);throw e;}
}
async function jfPrefMutate(body){
  const action=body?.action;
  if(action==='tag-rename'||action==='tag-delete'){
    const from=jfTagNormalize([body.from])[0];
    const to=action==='tag-delete'?'':jfTagNormalize([body.to])[0];
    if(!from||(action==='tag-rename'&&!to))throw Error('标签不能为空');
    const current=jfPrefData(),bookTags={...(current.bookTags||{})},changes=[];
    for(const item of catalog.items){
      if((item.tags||[]).some(t=>t.toLowerCase()===from.toLowerCase()))changes.push([item,jfTagTransform(item.tags,from,to)]);
    }
    for(const id of Object.keys(bookTags))bookTags[id]=jfTagTransform(bookTags[id],from,to);
    jfPrefSave({...current,bookTags},changes);return {ok:true};
  }
  const kind=jfPrefKind(body.kind);
  if(action==='tags'){
    const targets=await jfPrefTargets(kind,body.ids);
    const tag=jfTagNormalize([body.tag])[0];if(!tag||typeof body.add!=='boolean')throw Error('标签参数无效');
    const current=jfPrefData(),bookTags={...(current.bookTags||{})},changes=[];
    for(const item of targets){
      const prior=kind==='books'?jfPrefBookTags(item.id):item.tags||[];
      const tags=body.add?jfTagNormalize([...prior,tag]):jfTagTransform(prior,tag,'');
      if(kind==='books')bookTags[item.id]=tags;else changes.push([item,tags]);
    }
    jfPrefSave({...current,bookTags},changes);return {ok:true};
  }
  if(action==='top'){
    await jfPrefTargets(kind,[body.moved]);
    const source=kind==='books'?(await jfListBooks()).books:catalog.items.filter(x=>x.state==='ready'&&itemMediaKind(x)===kind&&!jfHlsChildKeys.has(x.key));
    const group=jfPrefGroup(kind),entries=jfPreferenceTop(source,group.entries||{},body.moved);
    if(entries!==group.entries)jfPrefSave({...jfPrefData(),[kind]:{...group,entries,last:null}});
    return {ok:true,entries};
  }
  if(action==='reorder'){
    const moved=Array.isArray(body.moved)?body.moved:[body.moved];
    if(Array.isArray(body.moved)&&kind!=='video')throw Error('批量排序仅支持视频');
    await jfPrefTargets(kind,[...moved,body.target]);
    if(!['before','after'].includes(body.side))throw Error('无效排序位置');
    const source=kind==='books'?(await jfListBooks()).books:catalog.items.filter(x=>x.state==='ready'&&itemMediaKind(x)===kind&&!jfHlsChildKeys.has(x.key));
    const group=jfPrefGroup(kind),entries=jfPreferenceMoveGroup(source,group.entries||{},moved,body.target,body.side);
    if(entries!==group.entries)jfPrefSave({...jfPrefData(),[kind]:{...group,entries,last:null}});
    return {ok:true,entries};
  }
  if(action==='vote'){
    await jfPrefTargets(kind,[body.a,body.b]);
    if(typeof body.token!=='string'||!/^[a-f0-9]{32}$/.test(body.token))throw Error('对决编号无效');
    const group=jfPrefGroup(kind),entries={...group.entries};
    if(group.last?.token===body.token)return {ok:true,entries};
    const before=[entries[body.a]||null,entries[body.b]||null];
    const [a,b]=jfPreferenceVote(before[0],before[1],body.result);
    entries[body.a]=a;entries[body.b]=b;
    jfPrefSave({...jfPrefData(),[kind]:{entries,last:{token:body.token,ids:[body.a,body.b],before}}});
    return {ok:true,entries};
  }
  if(action==='undo'){
    const group=jfPrefGroup(kind),last=group.last;
    if(!last||last.token!==body.token)throw Error('此对决已不能撤销');
    const entries={...group.entries};
    last.ids.forEach((id,i)=>{if(last.before[i])entries[id]=last.before[i];else delete entries[id];});
    jfPrefSave({...jfPrefData(),[kind]:{entries,last:null}});return {ok:true,entries};
  }
  throw Error('未知资源操作');
}
