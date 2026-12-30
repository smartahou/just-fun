
/* Independent tag filter and preference ranking for each library. */
const jfPrefFilters={video:[],image:[],books:[]};
const jfPrefAny={video:false,image:false,books:false};
const jfPrefRecent={video:[],image:[],books:[]};
function jfPrefTagIcon(){return '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linejoin="round" aria-hidden="true"><path d="M3 10.8V5.5A2.5 2.5 0 0 1 5.5 3h5.3a4 4 0 0 1 2.8 1.17l6.8 6.8a2.55 2.55 0 0 1 0 3.6l-5.83 5.83a2.55 2.55 0 0 1-3.6 0l-6.8-6.8A4 4 0 0 1 3 10.8Z"/><circle cx="8" cy="8" r="1.65" fill="currentColor" stroke="none"/></svg>';}
function jfPrefRankMarkup(kind,item){
  if(!jfPrefSort[kind])return '';
  const photo=kind==='image',tag=photo?'span':'button',attrs=photo?' role="button" tabindex="0"':' type="button"';
  const key=esc(jfPrefId(item)),active=!!item.preferenceDivider;
  function button(action,label,base,detail,title=label){
    const pressed=action==='divider'?' aria-pressed="'+active+'"':'';
    return '<'+tag+attrs+' draggable="false" data-jf-rank-action="'+action+'" data-jf-pref-'+action+'="'+key+'" title="'+title+'" aria-label="'+label+'"'+pressed+'>'+
      '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="'+base+'"/><path d="'+detail+'"/></svg></'+tag+'>';
  }
  return '<span class="jfPrefActions">'+
    button('top','置顶','M4 3.5h16','M12 21V8m-5.5 5.5L12 8l5.5 5.5')+
    button('bottom','置底','M4 20.5h16','M12 3v13m-5.5-5.5L12 16l5.5-5.5')+
    (kind==='video'?button('divider',active?'取消分水岭':'设为分水岭','M4.5 21V4.6','M4.5 4.6c6-4.7 9.5 3.6 16-1v10.8c-6.5 4.6-10-3.7-16 1Z',active?'取消分水岭':'设为分水岭 · 新视频排在此后'):'')+
    '</span>';
}
function jfPrefId(item){return item.key||item.id;}
function jfPrefItems(kind){return kind==='books'?jfBooks:allItems.filter(x=>x.kind===kind);}
function jfPrefMatches(item,kind){return jfTagMatches(item.tags,jfPrefFilters[kind]||[],jfPrefAny[kind]);}
function jfPrefCompare(a,b){
  return jfPreferenceOrder(a,b);
}
function jfPrefRefresh(kind){if(kind==='books'){if(document.body.classList.contains('jfBooksMode')){if(jfShelfPage)void jfBooksLoad(false,true);else jfBooksRender();}}else if(!document.body.classList.contains('jfBooksMode'))jfRenderKeepScroll();}
function jfPrefButton(label,fn){const b=document.createElement('button');b.type='button';b.textContent=label;b.onclick=fn;return b;}
function jfPrefToggleTag(kind,tag){
  const list=jfPrefFilters[kind];if(!list)return;
  const index=list.findIndex(t=>t.toLowerCase()===tag.toLowerCase());if(index<0)list.push(tag);else list.splice(index,1);
  jfPrefRefresh(kind);
}
function jfPrefTags(kind){
  if(kind==='books'&&jfShelfTagCounts)return jfShelfTagCounts;
  const counts=new Map();
  for(const item of jfPrefItems(kind))for(const tag of item.tags||[]){
    const key=tag.toLowerCase(),value=counts.get(key)||{tag,count:0};value.count++;counts.set(key,value);
  }
  return [...counts.values()].sort((a,b)=>b.count-a.count||a.tag.localeCompare(b.tag,'zh-CN'));
}
function jfPrefRenderBar(kind){
  const bar=document.getElementById(kind==='books'?'jfBooksPreference':'jfMediaPreference');
  updateSortButtons();
  const list=jfPrefFilters[kind];
  const tags=list?jfPrefTags(kind):[];
  bar.replaceChildren();
  bar.hidden=!tags.length&&!list?.length;
  if(bar.hidden)return;
  const chips=document.createElement('div');chips.className='jfPrefChips';
  for(const {tag,count} of tags){
    const b=jfPrefButton(tag+' '+count,()=>jfPrefToggleTag(kind,tag));
    b.setAttribute('aria-pressed',String(list.some(t=>t.toLowerCase()===tag.toLowerCase())));
    chips.append(b);
  }
  bar.append(chips);
  if(list.length){
    const controls=document.createElement('div');controls.className='jfPrefControls';
    if(list.length>1)controls.append(jfPrefButton(jfPrefAny[kind]?'任意满足':'同时满足',()=>{jfPrefAny[kind]=!jfPrefAny[kind];jfPrefRefresh(kind);}));
    const clear=jfPrefButton('',()=>{list.length=0;jfPrefRefresh(kind);});
    clear.title='清除筛选';clear.setAttribute('aria-label',clear.title);
    clear.innerHTML='<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>';
    controls.append(clear);bar.append(controls);
  }
}
async function jfPrefPost(body){return mediaPost('/api/library-preference',body);}
async function jfPrefBookTagCounts(){
  const r=await fetch('/api/books?view=tags',{cache:'no-store'}).then(r=>r.json());
  if(Array.isArray(r.tagCounts))jfShelfTagCounts=r.tagCounts;
}
async function jfPrefReload(kind,global=false){
  if(kind==='books')await jfBooksLoad(false,true);
  else await jfPrefBookTagCounts();
  if(kind!=='books'||global){
    const media=await jfFetchMediaCatalog();
    if(Array.isArray(media.items))jfApplyMediaCatalog(media);
    if(kind!=='books')jfPrefRefresh(kind);
  }
}
function jfPrefDialog(title){
  const d=document.createElement('dialog');d.className='jfPrefDialog';
  const head=document.createElement('header');const h=document.createElement('strong');h.textContent=title;
  d.setAttribute('aria-label',title);
  head.setAttribute('role','presentation');
  head.append(h,jfPrefButton('关闭',()=>d.close()));
  const body=document.createElement('div');body.className='jfPrefDialogBody';
  d.append(head,body);document.body.append(d);d.addEventListener('close',()=>{for(const v of d.querySelectorAll('video'))jfDisposeVideoSource(v);d.remove();});
  d.showModal();return {d,body};
}
function jfPrefOpenTags(kind,ids){
  const {d,body}=jfPrefDialog('编辑标签 · '+ids.length+' 项');
  let busy=false;
  const current=()=>jfPrefItems(kind).filter(x=>ids.includes(jfPrefId(x)));
  const paint=()=>{
    body.replaceChildren();const chips=document.createElement('div');chips.className='jfPrefChips';
    const tags=new Map();for(const {tag} of jfPrefTags(kind))tags.set(tag.toLowerCase(),tag);
    for(const item of current())for(const tag of item.tags||[])tags.set(tag.toLowerCase(),tag);
    const apply=async(tag,add)=>{
      if(busy)return;busy=true;try{await jfPrefPost({action:'tags',kind,ids,tag,add});await jfPrefReload(kind);if(d.open)paint();}
      catch(e){alert(e.message);}finally{busy=false;}
    };
    for(const tag of tags.values()){
      const found=current().filter(x=>(x.tags||[]).some(t=>t.toLowerCase()===tag.toLowerCase())).length;
      const all=found===ids.length;
      const b=jfPrefButton(tag+(found&&!all?' · 部分':''),()=>apply(tag,!all));b.setAttribute('aria-pressed',String(all));chips.append(b);
    }
    const form=document.createElement('form');form.className='jfPrefControls';
    const input=document.createElement('input');input.placeholder='新标签（支持空格）';input.setAttribute('aria-label','新标签');input.maxLength=32;input.required=true;
    const add=document.createElement('button');add.type='submit';add.textContent='添加';
    form.append(input,add);form.onsubmit=e=>{e.preventDefault();if(input.value.trim())apply(input.value.trim(),true);};body.append(chips,form);
  };paint();
}
function jfPrefManage(kind){
  const {d,body}=jfPrefDialog('管理标签 · 全部资源');
  let busy=false;
  const paint=()=>{
    body.replaceChildren();const tags=new Map();for(const k of ['video','image','books'])for(const {tag,count} of jfPrefTags(k)){const norm=tag.toLowerCase(),v=tags.get(norm)||{tag,count:0};v.count+=count;tags.set(norm,v);}
    const run=async(action,from,to)=>{if(busy)return;busy=true;try{await jfPrefPost({action,from,to});for(const list of Object.values(jfPrefFilters)){const next=[...new Map(list.flatMap(t=>t.toLowerCase()===from.toLowerCase()?(to?[to]:[]):[t]).map(t=>[t.toLowerCase(),t])).values()];list.splice(0,list.length,...next);}await jfPrefReload(kind,true);if(d.open)paint();}catch(e){alert(e.message);}finally{busy=false;}};
    if(!tags.size)body.textContent='暂无标签';
    for(const {tag,count} of tags.values()){
      const row=document.createElement('div');row.className='jfPrefControls';
      const input=document.createElement('input');input.value=tag;input.maxLength=32;input.setAttribute('aria-label','重命名 '+tag);
      const n=document.createElement('span');n.textContent=count+' 项';
      row.append(input,n,jfPrefButton('改名 / 合并',()=>{if(input.value.trim()&&input.value.trim()!==tag)run('tag-rename',tag,input.value.trim());}),jfPrefButton('删除',()=>{if(confirm('从所有资源移除「'+tag+'」？不会删除文件。'))run('tag-delete',tag,'');}));body.append(row);
    }
  };
  paint();
  jfPrefBookTagCounts().then(()=>{if(d.open&&!busy)paint();}).catch(()=>{});
}
async function jfPrefDuel(kind){
  const paged=kind==='books'&&!!jfShelfPage;
  const filters=paged?jfShelfQuery():null;
  const ids=paged?null:new Set((kind==='books'?jfBooksFiltered():unifiedVisibleItems()).map(jfPrefId));
  const candidates=()=>jfPrefItems(kind).filter(x=>ids.has(jfPrefId(x)));
  async function requestPair(){
    const params=new URLSearchParams(filters);
    params.set('view','pair');
    for(const key of jfPrefRecent.books)params.append('recent',key);
    const result=await fetch('/api/books?'+params,{cache:'no-store'}).then(r=>r.json());
    if(!result.ok)throw Error(result.error||'读取对决列表失败');
    return result;
  }
  let round=null;
  if(paged){
    try{round=await requestPair();}
    catch(e){unifiedToast(e.message);return;}
    if(!document.body.classList.contains('jfBooksMode')||document.body.classList.contains('jfNotesMode'))return;
  }
  if((paged?round.total:ids.size)<2){unifiedToast('当前列表至少需要两个资源');return;}
  const {d,body}=jfPrefDialog('偏好对决');d.classList.add('jfDuelDialog');
  let pair=null,busy=false,last=null,completed=0,changed=false;
  if(kind==='books')d.addEventListener('close',()=>{
    jfPdfJsResetCovers(body);
    if(changed)jfPrefRefresh(kind);
  });
  const progress=document.createElement('div');progress.className='jfDuelProgress';
  const rounds=document.createElement('span');rounds.className='jfDuelRounds';rounds.setAttribute('aria-live','polite');
  const coverage=document.createElement('div');coverage.className='jfDuelCoverage';
  const coverageText=document.createElement('span');coverageText.className='jfDuelCoverageText';
  const meter=document.createElement('progress');meter.setAttribute('aria-label','当前资源范围累计对决覆盖率');
  coverage.append(coverageText,meter);progress.append(rounds,coverage);
  d.querySelector('header').insertBefore(progress,d.querySelector('header').lastElementChild);
  const updateProgress=()=>{
    const available=paged?null:candidates();
    const covered=paged?round.covered:available.filter(x=>Number(x.preference?.count)>0).length;
    const total=paged?round.total:available.length;
    rounds.textContent='本次 '+completed+' 场';
    coverageText.textContent='已参与 '+covered+' / '+total;
    meter.max=Math.max(1,total);meter.value=covered;
    meter.title='累计已有对决记录的资源数；100% 仅表示全部参与过，不代表排名完成';
  };
  const token=()=>Array.from(crypto.getRandomValues(new Uint8Array(16)),x=>x.toString(16).padStart(2,'0')).join('');
  const next=async()=>{
    if(paged){
      busy=true;
      try{round=await requestPair();}
      catch(e){if(d.open){d.close();unifiedToast(e.message);}return;}
      finally{busy=false;}
      if(!d.open)return;
      pair=round.books.length===2?round.books:null;
    }else pair=jfChoosePair(candidates(),jfPrefRecent[kind]);
    paint();
  };
  const remember=()=>{
    if(!pair)return;
    const recent=jfPrefRecent[kind];
    recent.push(pair.map(jfPrefId).sort().join(':'));
    if(recent.length>20)recent.shift();
  };
  function updateRank(response){
    if(paged){
      changed=true;
      if(!d.open)jfPrefRefresh(kind);
      return;
    }
    for(const x of jfPrefItems(kind))x.preference=response.entries[jfPrefId(x)]||null;
    jfPrefRefresh(kind);
  }
  const apply=async(result)=>{
    if(busy||!pair)return;
    busy=true;
    const selected=pair.slice(),id=token();
    for(const b of body.querySelectorAll('button'))b.disabled=true;
    try{
      const response=await jfPrefPost({action:'vote',kind,a:jfPrefId(selected[0]),b:jfPrefId(selected[1]),result,token:id,compact:paged});
      updateRank(response);
      last={id,pair:selected,round};completed++;remember();
      if(d.open)await next();
    }catch(e){alert(e.message);if(d.open)paint();}finally{busy=false;}
  };
  const undo=async()=>{
    if(busy||!last)return;
    busy=true;
    try{
      const response=await jfPrefPost({action:'undo',kind,token:last.id,compact:paged});
      updateRank(response);
      pair=last.pair;round=last.round;last=null;completed=Math.max(0,completed-1);
      if(d.open)paint();
    }catch(e){alert(e.message);}finally{busy=false;}
  };
  function paint(){
    updateProgress();
    if(kind==='books')jfPdfJsResetCovers(body);
    for(const v of body.querySelectorAll('video'))jfDisposeVideoSource(v);
    body.replaceChildren();if(!pair){body.textContent='当前没有可比较的资源';return;}
    const stage=document.createElement('div');stage.className='jfDuelStage';
    pair.forEach((item,i)=>{
      const panel=document.createElement('section');panel.className='jfDuelItem';
      const title=document.createElement('span');title.textContent=item.title||item.displayName||item.name||'未命名';
      if(kind==='video'){const v=document.createElement('video');v.controls=true;v.autoplay=true;v.defaultMuted=false;v.muted=false;v.volume=1;v.playsInline=true;v.preload='auto';v.dataset.independentVolume='1';if(item.cover)v.poster=item.cover;panel.append(v);jfSetVideoSource(v,item.mediaUrl,item);}
      else if(kind==='books'&&item.ext==='PDF'&&!item.coverName){
        panel.classList.add('jfDuelPdf');
        jfPdfJsObserveCover(item,panel);
      }
      else{const img=document.createElement('img');img.alt=title.textContent;img.src=kind==='books'?'/api/books/cover?id='+encodeURIComponent(item.id):item.mediaUrl||'/api/image-thumb/'+item.key;img.onerror=()=>img.remove();panel.append(img);}
      panel.append(title,jfPrefButton(i===0?'选 A':'选 B',()=>apply(i===0?1:0)));stage.append(panel);
    });
    const controls=document.createElement('div');controls.className='jfPrefControls';
    if(kind==='video'){
      const videos=[...stage.querySelectorAll('video')];
      const startBoth=jfPrefButton('同时播放',()=>playBoth());
      startBoth.hidden=true;
      let attempt=0;
      function playBoth(){
        if(!d.open||!stage.isConnected)return;
        const current=++attempt;
        // Invoke both play() calls in the same user activation; never await A before B.
        const promises=videos.map(v=>{v.muted=false;if(v.volume===0)v.volume=1;return v.play();});
        Promise.allSettled(promises).then(results=>{
          if(current!==attempt||!d.open||!stage.isConnected)return;
          // A browser may reject audible autoplay after the async vote response.
          // Offer a single user gesture, rather than silently muting either video.
          startBoth.hidden=!results.some(r=>r.status==='rejected');
        });
      }
      for(const v of videos)v.addEventListener('playing',()=>{if(videos.every(x=>!x.paused))startBoth.hidden=true;});
      controls.append(startBoth);
      body.append(stage,controls);
      playBoth();
    }
    const undoBtn=jfPrefButton('撤销',undo);undoBtn.disabled=!last;
    controls.append(jfPrefButton('差不多',()=>apply(.5)),jfPrefButton('跳过',()=>{if(!busy){remember();next();}}),undoBtn);if(!stage.isConnected)body.append(stage,controls);
  }
  d.addEventListener('keydown',e=>{if(e.repeat||e.target.closest('video,input,textarea,select'))return;const key=e.key.toLowerCase();if(key==='a'||key==='b'){e.preventDefault();e.stopPropagation();apply(key==='a'?1:0);}});
  if(paged){pair=round.books;paint();}else void next();
}
// Capture phase takes precedence over the existing folder-move drag only
// while preference sorting is on. Other modes keep their existing behavior.
let jfPrefDrag=null,jfPrefReordering=false;
async function jfPrefCommitOrder(request){
  if(jfPrefReordering||jfPrefDrag)return;
  jfPrefReordering=true;
  try{
    const {kind,action,moved}=request;
    const paged=kind==='books'&&!!jfShelfPage;
    const response=await jfPrefPost(paged?{...request,compact:true}:request);
    if(!paged)for(const item of jfPrefItems(kind)){
      if(action==='divider')item.preferenceDivider=item.key===response.dividerKey;
      else item.preference=response.entries[jfPrefId(item)]||null;
    }
    jfPrefRefresh(kind);
    if(action==='reorder')unifiedToast(Array.isArray(moved)?'已移动 '+moved.length+' 个视频的排名':'偏好排名已调整');
    else if(action==='divider')unifiedToast(response.dividerKey?'新视频将排在此后':'已取消分水岭');
    else unifiedToast(action==='top'?'已置顶':'已置底');
  }catch(e){unifiedToast('排序失败：'+e.message);}
  finally{jfPrefReordering=false;}
}
let jfPrefDragFrame=0,jfPrefDragPoint=null,jfPrefDragTime=0,jfPrefDragRemainder=0;
let jfPrefDeferredRender=false;
function jfPrefDeferWhileDragging(kind){
  if(jfPrefDrag?.kind!==kind)return false;
  jfPrefDeferredRender=true;return true;
}
function jfPrefStopAutoScroll(){
  if(jfPrefDragFrame)cancelAnimationFrame(jfPrefDragFrame);
  jfPrefDragFrame=0;jfPrefDragPoint=null;jfPrefDragTime=0;jfPrefDragRemainder=0;
}
function jfPrefFinishDrag(){
  const drag=jfPrefDrag;jfPrefDrag=null;drag?.badge?.remove();jfPrefStopAutoScroll();jfPrefClearDrop();
  if(drag?.kind==='video'&&jfCoverVirtualState){
    jfCoverVirtualState.dragPin=null;
    jfPaintVideoWindow(true);
  }
  if(jfPrefDeferredRender){jfPrefDeferredRender=false;if(drag)jfPrefRefresh(drag.kind);}
}
function jfPrefDestination(drag,target,x,y){
  if(!drag||!target||!drag.root.contains(target)||!jfPrefSort[drag.kind])return null;
  const tile=jfPrefDragTile(drag.root,target);
  if(!tile||(drag.keys||[drag.key]).includes(jfPrefDragKey(tile)))return null;
  const rect=tile.getBoundingClientRect();
  const vertical=rect.width>=rect.height*2||window.innerWidth<500;
  return {tile,target:jfPrefDragKey(tile),side:(vertical?y<rect.top+rect.height/2:x<rect.left+rect.width/2)?'before':'after'};
}
function jfPrefShowDestination(dest){
  document.querySelectorAll('.jfPrefDropBefore,.jfPrefDropAfter').forEach(el=>{
    if(el!==dest?.tile)el.classList.remove('jfPrefDropBefore','jfPrefDropAfter');
  });
  if(dest){
    dest.tile.classList.toggle('jfPrefDropBefore',dest.side==='before');
    dest.tile.classList.toggle('jfPrefDropAfter',dest.side==='after');
  }
}
function jfPrefDragTick(time){
  jfPrefDragFrame=0;
  const drag=jfPrefDrag,point=jfPrefDragPoint;
  if(!drag||!point||!jfPrefSort[drag.kind]){jfPrefStopAutoScroll();return;}
  const dt=jfPrefDragTime?Math.min(50,time-jfPrefDragTime):16;jfPrefDragTime=time;
  const speed=jfPreferenceEdgeSpeed(point.y,window.innerHeight);
  const delta=speed*dt/1000+jfPrefDragRemainder;
  const pixels=Math.trunc(delta);jfPrefDragRemainder=delta-pixels;
  if(pixels){
    const before=window.scrollY;
    window.scrollBy({top:pixels,behavior:'instant'});
    if(window.scrollY!==before){
      if(drag.kind==='video'&&jfCoverVirtualState)jfPaintVideoWindow();
      jfPrefShowDestination(jfPrefDestination(drag,document.elementFromPoint(point.x,point.y),point.x,point.y));
    }else jfPrefDragRemainder=0;
  }
  jfPrefDragFrame=requestAnimationFrame(jfPrefDragTick);
}
document.addEventListener('dragover',event=>{
  if(!jfPrefDrag)return;
  const x=event.clientX,y=event.clientY;
  if(x<0||x>=innerWidth||y<0||y>=innerHeight){jfPrefStopAutoScroll();return;}
  jfPrefDragPoint={x,y};
  if(!jfPreferenceEdgeSpeed(y,innerHeight)){
    jfPrefStopAutoScroll();return;
  }
  // Continue receiving dragover at window edges, even above the header or a spacer.
  event.preventDefault();
  if(!jfPrefDragFrame)jfPrefDragFrame=requestAnimationFrame(jfPrefDragTick);
},true);
document.addEventListener('dragleave',event=>{
  if(jfPrefDrag&&!event.relatedTarget&&(event.clientX<=0||event.clientX>=innerWidth||event.clientY<=0||event.clientY>=innerHeight))jfPrefStopAutoScroll();
},true);
document.addEventListener('drop',event=>{
  if(jfPrefDrag&&!jfPrefDrag.root.contains(event.target)){
    const folder=event.target.closest?.('#folderTiles [data-open-folder],#assetFolders [data-open-folder]');
    const canMove=folder&&unifiedDragKeys.length&&unifiedFolderOptions().some(x=>x.relativeDir===folder.dataset.openFolder);
    event.preventDefault();jfPrefFinishDrag();
    if(!canMove)jfClearUnifiedDrag();
  }
},true);
function jfPrefPaintDragging(root){
  const drag=jfPrefDrag;if(!drag||drag.root!==root)return;
  const keys=new Set(drag.keys||[drag.key]);
  root.querySelectorAll(root.id==='jfBooksGrid'?'[data-jf-book-rank]':'[data-media-key]').forEach(el=>el.classList.toggle('jfPrefDragging',keys.has(jfPrefDragKey(el))));
}
function jfPrefClearDrop(){
  document.querySelectorAll('.jfPrefDropBefore,.jfPrefDropAfter,.jfPrefDragging').forEach(el=>el.classList.remove('jfPrefDropBefore','jfPrefDropAfter','jfPrefDragging'));
}
function jfPrefDragKind(root){return root.id==='jfBooksGrid'?'books':libraryMode;}
function jfPrefDragTile(root,target){return target.closest(root.id==='jfBooksGrid'?'[data-jf-book-rank]':'[data-media-key]');}
function jfPrefDragKey(tile){return tile.dataset.jfBookRank||tile.dataset.mediaKey;}
for(const root of [document.getElementById('grid'),document.getElementById('jfBooksGrid')]){
  const rankAction=event=>{
    const button=event.target.closest?.('[data-jf-rank-action]');if(!button||!root.contains(button))return;
    if(event.type==='keydown'&&!['Enter',' '].includes(event.key))return;
    event.preventDefault();event.stopImmediatePropagation();
    if(event.type==='dblclick'||event.repeat)return;
    const kind=jfPrefDragKind(root);
    if(!jfPrefSort[kind]||mediaSelectMode&&kind!=='books')return;
    const action=button.dataset.jfRankAction,moved=jfPrefDragKey(jfPrefDragTile(root,button));
    const request={kind,action,moved};
    if(action==='divider')request.enabled=button.getAttribute('aria-pressed')!=='true';
    void jfPrefCommitOrder(request);
  };
  for(const name of ['click','dblclick','keydown'])root.addEventListener(name,rankAction,true);
  root.addEventListener('dragstart',event=>{
    const kind=jfPrefDragKind(root),tile=jfPrefDragTile(root,event.target);
    if(!jfPrefSort[kind]||!tile||mediaSelectMode&&kind!=='books'&&kind!=='video')return;
    const key=jfPrefDragKey(tile);
    // Unselected cards retain the existing file-drag behavior during multiselect.
    if(kind==='video'&&mediaSelectMode&&!mediaSelectedKeys.has(key))return;
    if(jfPrefReordering){event.preventDefault();return;}
    if(event.target.closest('input,textarea,select,[data-jf-edit-tags],[data-jf-rank-action],[data-media-more],.jfBookTagButton,.jfBookTileRemove,.iconBtn,.ratingStar')){event.preventDefault();event.stopImmediatePropagation();return;}
    event.stopImmediatePropagation();
    const keys=kind==='video'&&mediaSelectMode?[...mediaSelectedKeys].filter(k=>allItems.some(x=>x.kind==='video'&&x.key===k)):[key];
    if(keys.length>499){event.preventDefault();unifiedToast('一次最多移动 499 个视频，请分批选择');return;}
    jfPrefDrag={kind,key,keys,root};
    event.dataTransfer.effectAllowed='move';
    event.dataTransfer.setData('text/plain','justfun-preference:'+keys.join(','));
    if(kind!=='books'){
      // Dropping on a folder must still move files when ranking is the default.
      unifiedDragKeys=keys.slice();document.body.classList.add('unifiedDragging');
    }
    jfPrefPaintDragging(root);
    if(keys.length>1){
      const badge=document.createElement('div');badge.className='jfPrefDragCount';badge.textContent=keys.length+' 个视频';document.body.append(badge);
      try{event.dataTransfer.setDragImage(badge,18,18);}catch{}
      jfPrefDrag.badge=badge;
    }
    if(kind==='video'&&jfCoverVirtualState){
      const row=tile.closest('[data-jf-virtual-row]');
      if(row)jfCoverVirtualState.dragPin=Number(row.dataset.jfVirtualRow);
    }
  },true);
  function destination(event){
    return jfPrefDrag?.root===root?jfPrefDestination(jfPrefDrag,event.target,event.clientX,event.clientY):null;
  }
  root.addEventListener('dragover',event=>{
    if(!jfPrefDrag||jfPrefDrag.root!==root)return;
    event.stopImmediatePropagation();
    const dest=destination(event);jfPrefShowDestination(dest);
    if(!dest)return;
    event.preventDefault();event.dataTransfer.dropEffect='move';
  },true);
  root.addEventListener('dragleave',event=>{
    const tile=jfPrefDragTile(root,event.target);
    if(tile&&!tile.contains(event.relatedTarget))tile.classList.remove('jfPrefDropBefore','jfPrefDropAfter');
  },true);
  root.addEventListener('drop',async event=>{
    if(!jfPrefDrag||jfPrefDrag.root!==root)return;
    event.preventDefault();event.stopImmediatePropagation();
    const drag=jfPrefDrag,dest=destination(event);jfPrefFinishDrag();jfClearUnifiedDrag();
    if(!dest||jfPrefReordering)return;
    await jfPrefCommitOrder({action:'reorder',kind:drag.kind,moved:drag.keys.length>1?drag.keys:drag.key,target:dest.target,side:dest.side});
  },true);
}
document.addEventListener('dragend',()=>{if(jfPrefDrag)jfPrefFinishDrag();else jfPrefStopAutoScroll();jfClearUnifiedDrag();},true);
jfPrefRenderBar(libraryMode);
document.getElementById('jfBatchTags').onclick=()=>jfPrefOpenTags(libraryMode,[...mediaSelectedKeys]);
