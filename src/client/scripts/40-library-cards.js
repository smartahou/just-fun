
function jumpStudioFeed(key){
  const section=feedSections().find(x=>x.dataset.key===key);if(!section)return;
  section.scrollIntoView({block:'start',behavior:'instant'});
  resetFeedVideoSession(key);
  currentFeedKey=key;hydrateFeedWindow(feedSectionIndex(section));pauseInactiveFeedVideos(section);
  updateFeedABUi();resetFeedDeleteButton();renderFeedFilmstrip();renderStudioRatingDock();
}
const jfFeedPanels={
  tools:['feedToolsToggle','toolsOpen','#feedToolPanel button:not(:disabled,[hidden])'],
  rail:['feedRailToggle','railOpen','#feedFilmstrip .current'],
  info:['feedRatingToggle','infoVisible','#studioRatingDock .feedRating']
};
function jfToggleFeedPanel(kind,keyboard){
  const [id,state,target]=jfFeedPanels[kind];
  setStudioFeedPanel(kind);
  if(!keyboard)return;
  const active=document.getElementById('feedOverlay').classList.contains(state);
  const first=active&&document.querySelector(target);
  (first||document.getElementById(id)).focus({preventScroll:true});
}
for(const [kind,[id]] of Object.entries(jfFeedPanels)){
  document.getElementById(id).addEventListener('click',event=>jfToggleFeedPanel(kind,event.detail===0));
}
document.getElementById('feedFilmstrip').addEventListener('click',event=>{const b=event.target.closest('[data-feed-jump]');if(b)jumpStudioFeed(b.dataset.feedJump);});
document.getElementById('feedFilmstrip').addEventListener('keydown',event=>{
  const tile=event.target.closest('[data-feed-jump]');
  if(!tile||event.ctrlKey||event.metaKey||event.altKey||event.shiftKey)return;
  const key=event.key;
  if(!['ArrowUp','ArrowDown','Home','End'].includes(key))return;
  event.preventDefault();
  const next=key==='ArrowUp'?tile.previousElementSibling:key==='ArrowDown'?tile.nextElementSibling:
    key==='Home'?tile.parentElement.firstElementChild:tile.parentElement.lastElementChild;
  next?.focus();
});
document.getElementById('feedScroller').addEventListener('pointerdown',event=>{
  if(event.target.closest('button,input,.feedRating,video'))return;
  const overlay=document.querySelector('#feedOverlay');
  if(overlay.classList.contains('toolsOpen'))setStudioFeedPanel('tools',false);
},true);
document.addEventListener('keydown',event=>{
  const overlay=document.querySelector('#feedOverlay.open');
  if(!overlay||overlay.inert||event.defaultPrevented||event.isComposing||
     (event.target!==document.body&&!overlay.contains(event.target)))return;
  if(event.key==='Escape'&&!fullscreenVideoElement()){
    const open=Object.keys(jfFeedPanels).find(kind=>overlay.classList.contains(jfFeedPanels[kind][1]));
    if(open)jfToggleFeedPanel(open,true);
    else if(overlay.querySelector('.jfFilterPanel:not([hidden])')){
      jfCloseFilter('video');
      document.getElementById('feedToolsToggle').focus({preventScroll:true});
    }else return;
    event.preventDefault();event.stopImmediatePropagation();return;
  }
  if(event.repeat||event.ctrlKey||event.metaKey||event.altKey||
     event.target.closest('input,textarea,select,[contenteditable]'))return;
  const kind={t:'tools',r:'info',l:'rail'}[event.key.toLowerCase()];
  if(kind){event.preventDefault();jfToggleFeedPanel(kind,true);}
},true);

// Only a visual preference is stored locally. No played-file keys, timestamps or history.
let studioHideVideoNames = true;
try { studioHideVideoNames = localStorage.getItem('yingge-hide-video-names') !== 'false'; } catch {}
const studioNameToggle = document.getElementById('studioNameToggle');
function syncStudioNamePreference() {
  document.body.classList.toggle('studioHideVideoNames',studioHideVideoNames && libraryMode==='video');
  studioNameToggle.hidden=libraryMode!=='video';
  studioNameToggle.setAttribute('aria-pressed',String(studioHideVideoNames));
  studioNameToggle.title=studioHideVideoNames?'显示文件名':'隐藏文件名';
}
studioNameToggle.addEventListener('click',()=>{
  studioHideVideoNames=!studioHideVideoNames;
  try { localStorage.setItem('yingge-hide-video-names',String(studioHideVideoNames)); } catch {}
  syncStudioNamePreference();
});
/* v7.18: bounded viewport window for large video catalogs.
 * The full filtered/sorted list remains in currentRenderedItems for feed playback,
 * shift-select, creator operations and annotations. Only tile DOM is virtualized.
 * Row dimensions are computed before inserting markup so the scroll range is
 * stable while crossing a 700+ video catalog. No third-party runtime dependency. */
// Clear the temporary surface on delivery, including for cached images.
// A letterboxed cover must show the original margins once loaded.
document.getElementById('grid').addEventListener('load',event=>{
  if(event.target.hasAttribute('data-jf-pending'))event.target.removeAttribute('data-jf-pending');
},true);
const JF_VIDEO_WINDOW_THRESHOLD = 140;
// Moving the editing card to a new row dismisses its native dialog. Defer
// layout while the picker is open, including virtual-keyboard resizes.
function jfEditingCreators(){return document.getElementById('jfCreatorPicker')?.open;}
let jfCoverVirtualState = null;
let jfCoverVirtualFrame = 0;
function jfVideoCoverRatio(item){
  // An uploaded poster has its own orientation, independent of player rotation.
  if(item.cover&&Number.isFinite(item.coverRatio)&&item.coverRatio>0)
    return Math.max(.52,Math.min(2.35,item.coverRatio));
  const dims=String(item.resolution||'').match(/(\d+)\s*[×xX]\s*(\d+)/);
  let w=dims?Number(dims[1]):0,h=dims?Number(dims[2]):0;
  const turn=((Number(item.rotation||0)%360)+360)%360;
  if(turn===90||turn===270)[w,h]=[h,w];
  return w>0&&h>0?Math.max(.52,Math.min(2.35,w/h)):.5625;
}
function jfReleaseVideoWindow(){
  clearTimeout(jfCoverVirtualState?.settle);
  jfCoverVirtualState?.grid.classList.remove('jfVideoJump');
  jfDiscardVideoStarts(jfCoverVirtualState);
  jfCoverVirtualState=null;
  if(jfCoverVirtualFrame){cancelAnimationFrame(jfCoverVirtualFrame);jfCoverVirtualFrame=0;}
}
function jfMountVideoWindow(items){
  if(jfPrefDeferWhileDragging('video'))return;
  return jfWithLibraryScroll(()=>jfMountVideoWindowAtViewport(items));
}
function jfMountVideoWindowAtViewport(items){
  const grid=document.querySelector('#grid');
  if(!grid || libraryMode!=='video')return;
  const narrow=window.innerWidth<=700;
  const text=videoViewMode==='text';
  const style=getComputedStyle(grid);
  const paddingTop=parseFloat(style.paddingTop)||0;
  const available=Math.max(180,grid.clientWidth-(parseFloat(style.paddingLeft)||0)-(parseFloat(style.paddingRight)||0));
  const gap=narrow?8:11;
  const rows=[];
  let offset=0;
  function pushRow(entries,full){
    if(!entries.length)return;
    const weight=entries.reduce((sum,e)=>sum+e.ratio,0);
    const space=Math.max(120,available-(entries.length-1)*gap);
    const wanted=full?space/weight:Math.min(narrow?250:285,space/weight);
    const height=Math.min(390,Math.max(90,wanted));
    const total=height+2+gap; // tile border and CSS row margin
    rows.push({entries:entries.map(e=>({item:e.item,width:(e.ratio*height).toFixed(2)})),height:height+2,top:offset,end:offset+total});
    offset+=total;
  }
  if(text){
    const columns=Math.max(1,Math.floor((available+(narrow?8:9))/((narrow?172:255)+(narrow?8:9))));
    const h=narrow?143:149;
    for(let i=0;i<items.length;i+=columns){
      const entries=items.slice(i,i+columns).map(item=>({item}));
      const total=h+(narrow?8:9);
      rows.push({entries,height:h,columns,top:offset,end:offset+total});offset+=total;
    }
  }else{
    let pending=[],sum=0;
    for(const item of items){
      const ratio=jfVideoCoverRatio(item);
      const projected=(available-pending.length*gap)/(sum+ratio);
      const cramped=pending.some(e=>e.ratio*projected<(narrow?136:150))||ratio*projected<(narrow?136:150);
      if(pending.length&&cramped){pushRow(pending,true);pending=[];sum=0;}
      pending.push({item,ratio});sum+=ratio;
      if(sum*(narrow?250:285)+(pending.length-1)*gap>=available){pushRow(pending,true);pending=[];sum=0;}
    }
    pushRow(pending,false);
  }
  jfReleaseVideoWindow();
  grid.classList.add('jfVirtualGrid');
  // Keep the old scroll extent until the new window is committed in one DOM write.
  // Clearing first can clamp scrollY to zero before choosing virtual rows.
  jfCoverVirtualState={grid,rows,total:offset,paddingTop,text,first:-1,last:-1,mounted:new Map(),started:new Map()};
  jfPaintVideoWindow(true);
}
function jfVideoRowAt(rows,y){
  let lo=0,hi=rows.length-1;
  while(lo<hi){
    const mid=(lo+hi)>>>1;
    if(rows[mid].end<=y)lo=mid+1;
    else hi=mid;
  }
  return lo;
}
function jfVideoJumpDistance(){
  return Math.max(400,window.innerHeight)*.8;
}
function jfStartVideoImage(state,entry,priority){
  if(!entry.item.cover)return;
  const existing=state.started.get(entry);
  if(existing){existing.fetchPriority=priority;return;}
  const img=new Image();
  img.fetchPriority=priority;
  img.className='cover';img.alt='';img.decoding='async';
  img.src=entry.item.cover;
  state.started.set(entry,img);
}
// Start requests in the scroll event, before the browser builds the controls.
// A predicted image becomes the actual DOM node, never a second request.
function jfStartVideoCovers(state,delta){
  const top=-state.grid.getBoundingClientRect().top-state.paddingTop;
  const first=jfVideoRowAt(state.rows,top);
  const last=jfVideoRowAt(state.rows,top+window.innerHeight);
  for(let i=first;i<=last;i++){
    if(state.mounted.has(i))continue;
    for(const entry of state.rows[i].entries)jfStartVideoImage(state,entry,'high');
  }
  // Predict just the centre row after two nearly identical strides. Skip
  // speculation if the previous view was still cold or data saving is on.
  const target=top+delta+window.innerHeight*.5;
  if(state.settle&&Math.abs(delta)>window.innerHeight*1.5&&
      Math.abs(delta-state.stride)<window.innerHeight*.22&&target>=0&&target<state.total&&
      !navigator.connection?.saveData&&state.mounted.get(state.visibleFirst)?.querySelector('img.cover')?.naturalWidth){
    return jfVideoRowAt(state.rows,target);
  }
}
function jfDiscardVideoStarts(state){
  if(!state?.started)return;
  for(const img of state.started.values())img.removeAttribute('src');
  state.started.clear();
}
function jfVideoRowElement(state,index,visible){
  const row=state.rows[index],el=document.createElement('div');
  el.dataset.jfVirtualRow=index;
  el.className=state.text?'jfVirtualTextRow':'jfPosterRow';
  el.style.height=row.height.toFixed(2)+'px';
  if(state.text)el.style.setProperty('--jf-cols',row.columns);
  el.innerHTML=row.entries.map(e=>card(e.item,{width:e.width,visible,started:state.started.has(e)})).join('');
  for(let i=0;i<row.entries.length;i++){
    const tile=el.children[i],entry=row.entries[i];
    const img=state.started.get(entry);
    if(img){
      state.started.delete(entry);
      if(!img.naturalWidth)img.setAttribute('data-jf-pending','');
      tile.querySelector('.coverWrap').prepend(img);
    }
    jfSyncUnifiedTile(tile);
  }
  return el;
}
function jfVideoSpacer(height){
  const el=document.createElement('div');
  el.className='jfVirtualSpacer';
  el.setAttribute('aria-hidden','true');
  el.style.height=Math.max(0,height).toFixed(2)+'px';
  return el;
}
function jfPaintVideoWindow(force=false){
  if(jfEditingCreators())return;
  const state=jfCoverVirtualState;
  if(!state||state.grid!==document.querySelector('#grid')||libraryMode!=='video'||document.body.classList.contains('jfBooksMode'))return;
  const {grid,rows,mounted}=state;
  const viewport=Math.max(400,window.innerHeight);
  const top=-grid.getBoundingClientRect().top-state.paddingTop;
  const bottom=top+window.innerHeight;
  // A thumb jump can cross hundreds of rows per frame. Paint the landing
  // immediately and only restore the offscreen buffer once movement slows.
  if(!state.text&&state.first>=0&&Math.abs(top-state.top)>=jfVideoJumpDistance()){
    clearTimeout(state.settle);
    state.settle=setTimeout(()=>{
      state.settle=0;
      if(state===jfCoverVirtualState)jfScheduleVideoWindow();
    },90);
  }
  state.top=top;
  state.scrollY=window.scrollY;
  grid.classList.toggle('jfVideoJump',!!state.settle);
  const visibleFirst=jfVideoRowAt(rows,top),visibleLast=jfVideoRowAt(rows,bottom);
  let first=jfVideoRowAt(rows,top-viewport*1.5);
  let last=jfVideoRowAt(rows,bottom+viewport*1.5);
  if(state.settle){
    // Page-sized steps can still use the previous rows. Keep their images
    // and keyboard focus, but do not build any new offscreen rows yet.
    if(state.last<visibleFirst||state.first>visibleLast){
      first=visibleFirst;last=visibleLast;
    }else{
      first=Math.max(first,Math.min(state.first,visibleFirst));
      last=Math.min(last,Math.max(state.last,visibleLast));
    }
  }
  // Promote a buffered row even when the outer window has not moved.
  if(!state.text&&(state.visibleFirst!==visibleFirst||state.visibleLast!==visibleLast)){
    for(let i=visibleFirst;i<=visibleLast;i++){
      const el=mounted.get(i);
      if(!el)continue;
      for(const img of el.querySelectorAll('img.cover[loading="lazy"]')){
        if(!img.complete){img.fetchPriority='high';img.loading='eager';}
      }
    }
    state.visibleFirst=visibleFirst;state.visibleLast=visibleLast;
  }
  if(!force&&state.first===first&&state.last===last)return;
  const initial=state.first===-1;
  state.first=first;state.last=last;
  const indices=[];
  for(let i=first;i<=last;i++)if(rows[i])indices.push(i);
  const pin=state.dragPin;
  if(Number.isInteger(pin)&&rows[pin]&&!indices.includes(pin)){
    if(pin<first)indices.unshift(pin);else indices.push(pin);
  }
  // Discard pending requests from obsolete rows before enqueuing this view.
  for(const [i,el] of mounted){
    if(i===pin||(i>=first&&i<=last))continue;
    for(const img of el.querySelectorAll('img.cover'))if(!img.complete)img.removeAttribute('src');
    mounted.delete(i);
    el.remove();
  }
  const desired=[];
  let cursor=0;
  for(const i of indices){
    const r=rows[i];
    if(r.top>cursor)desired.push(jfVideoSpacer(r.top-cursor));
    if(!mounted.has(i))mounted.set(i,jfVideoRowElement(state,i,i>=visibleFirst&&i<=visibleLast));
    desired.push(mounted.get(i));
    cursor=r.end;
  }
  desired.push(jfVideoSpacer(state.total-cursor));
  if(initial)grid.replaceChildren(...desired);
  else{
    // Keep overlapping rows attached, including their decoded images, focus
    // and any drag source. Do not read layout until both spacers are in place.
    for(const child of [...grid.children])if(child.classList.contains('jfVirtualSpacer'))child.remove();
    let next=grid.firstElementChild;
    for(const el of desired){
      if(el===next)next=next.nextElementSibling;
      else grid.insertBefore(el,next);
    }
  }
  jfPrefPaintDragging(grid);
  if(initial)syncUnifiedControls();
}
function jfScheduleVideoWindow(){
  const state=jfCoverVirtualState;
  if(!state||jfCoverVirtualFrame)return;
  const delta=window.scrollY-state.scrollY;
  let ahead;
  if(!state.text&&libraryMode==='video'&&!document.body.classList.contains('jfBooksMode')&&
      Math.abs(delta)>=jfVideoJumpDistance()){
    ahead=jfStartVideoCovers(state,delta);
  }
  state.stride=delta;
  jfCoverVirtualFrame=requestAnimationFrame(()=>{
    jfCoverVirtualFrame=0;
    jfPaintVideoWindow();
    jfDiscardVideoStarts(state);
    if(ahead!==undefined&&state===jfCoverVirtualState&&state.settle&&!state.mounted.has(ahead)){
      for(const entry of state.rows[ahead].entries.slice(0,6))jfStartVideoImage(state,entry,'low');
    }
  });
}
window.addEventListener('scroll',jfScheduleVideoWindow,{passive:true});

/* v6.19: sorted, justified poster rows instead of column-flow masonry. */
let jfPosterRelayoutFrame=0;
function layoutJustifiedPosters(){
  if(jfEditingCreators())return;
  const grid=document.getElementById('grid');
  if(jfCoverVirtualState){
    if(libraryMode==='video'&&!document.body.classList.contains('jfBooksMode'))jfMountVideoWindow(currentRenderedItems);
    return;
  }
  if(!grid || !grid.classList.contains('grid') || grid.classList.contains('videoTextGrid') || libraryMode!=='video')return;
  const cards=Array.from(grid.querySelectorAll('.jfCoverTile'));
  if(!cards.length)return;
  const style=getComputedStyle(grid);
  const available=Math.max(240,grid.clientWidth-(parseFloat(style.paddingLeft)||0)-(parseFloat(style.paddingRight)||0));
  const narrow=window.innerWidth<=700;
  const gap=narrow?8:11;
  const target=narrow?250:285;
  const minimumReadableWidth=narrow?136:150;
  const rows=[];
  let pending=[];
  let sum=0;
  for(let i=0;i<cards.length;i++){
    const card=cards[i];
    const raw=Number(card.style.getPropertyValue('--jf-video-ratio'));
    const ratio=Number.isFinite(raw)&&raw>0?Math.max(.52,Math.min(2.35,raw)):.5625;
    // Never add one more wide item if that would force the whole row
    // below the smallest usable poster height and overflow the viewport.
    const projected=(available-pending.length*gap)/(sum+ratio);
    const cramped=(pending.some(function(item){return item.ratio*projected<minimumReadableWidth;}) || ratio*projected<minimumReadableWidth);
    if(pending.length && cramped){rows.push({items:pending,full:true});pending=[];sum=0;}
    pending.push({card:card,ratio:ratio});sum+=ratio;
    if((sum*target+(pending.length-1)*gap)>=available){rows.push({items:pending,full:true});pending=[];sum=0;}
  }
  if(pending.length)rows.push({items:pending,full:false});
  const fragment=document.createDocumentFragment();
  rows.forEach(function(rowData){
    const row=document.createElement('div');row.className='jfPosterRow';
    const items=rowData.items;
    const weight=items.reduce((total,item)=>total+item.ratio,0);
    const space=Math.max(120,available-(items.length-1)*gap);
    // Stretch completed rows; do not blow up a sparse final row.
    const desired=rowData.full?space/weight:Math.min(target,space/weight);
    const height=Math.min(390,Math.max(90,desired));
    items.forEach(function(item){
      item.card.style.setProperty('--jf-slot-w',(item.ratio*height).toFixed(2)+'px');
      row.appendChild(item.card);
    });
    fragment.appendChild(row);
  });
  grid.replaceChildren(fragment);
}
window.addEventListener('resize',function(){
  if(jfPosterRelayoutFrame)cancelAnimationFrame(jfPosterRelayoutFrame);
  jfPosterRelayoutFrame=requestAnimationFrame(function(){jfPosterRelayoutFrame=0;layoutJustifiedPosters();});
},{passive:true});
// Keep the user's absolute viewport, not the old card identity: a dragged
// card must not pull the page along when its rank changes. Nested renders
// share the outer snapshot. Read at commit time, never before an async API.
let jfLibraryScrollDepth=0;
function jfWithLibraryScroll(work){
  if(jfLibraryScrollDepth)return work();
  const x=window.scrollX,y=window.scrollY;
  jfLibraryScrollDepth++;
  try{return work();}
  finally{
    jfLibraryScrollDepth--;
    const restore=()=>window.scrollTo({left:x,top:y,behavior:'instant'});
    restore(); // browser clamps if the remaining list is shorter
    if(libraryMode==='video'&&jfCoverVirtualState&&!document.body.classList.contains('jfBooksMode')){
      jfPaintVideoWindow();
      restore();
    }
  }
}
function render() {
  if(jfEditingCreators())return;
  if(jfPrefDeferWhileDragging(libraryMode))return;
  return jfWithLibraryScroll(jfRenderLibraryView);
}
function jfRenderLibraryView() {
  if(document.body.classList.contains('jfBooksMode'))return; // books are a separate workspace, not a media kind.
  syncStudioNamePreference();
  jfPrefRenderBar(libraryMode);
  document.querySelector('#studioModeTitle').textContent = ({video:'视频工作台',image:'图片图库',audio:'音频工作台'})[libraryMode] || '媒体工作台';
  document.body.dataset.studioMode = libraryMode;
  syncUnifiedControls();
  document.querySelectorAll('[data-media-kind]').forEach(btn => {
    btn.classList.toggle('on', btn.dataset.mediaKind === libraryMode);
    btn.setAttribute('aria-selected', String(btn.dataset.mediaKind === libraryMode));
  });
  const isVideo = libraryMode === 'video';
  if(libraryMode!=='image'&&photoObserver){photoObserver.disconnect();photoObserver=null;}
  document.querySelector('#photoToolbar').hidden = libraryMode !== 'image';
  document.querySelector('#creatorToggle').hidden = !isVideo;
  document.querySelector('#creatorPanel').style.display = isVideo ? '' : 'none';
  const spatial=jfSpaceSyncLibrary(isVideo);
  const videoToggle=document.getElementById('videoViewToggle');
  videoToggle.hidden=!isVideo||spatial;
  videoToggle.setAttribute('aria-pressed',String(videoViewMode==='text'));
  videoToggle.title=videoViewMode==='text'?'切换为封面视图':'切换为纯文字视图';
  document.querySelector('#assetFolders').style.display = 'flex';
  document.querySelector('#folderTiles').style.display = 'flex';
  document.querySelector('#folderContext').style.display = 'block';
  if (!isVideo) {jfReleaseVideoWindow();renderStudioEntrance();renderAssets();return;}
  renderVideoFolders();
  document.querySelector('#grid').className = 'grid' + (videoViewMode==='text' ? ' videoTextGrid' : '');
  const q =
    document
      .querySelector('#search')
      .value
      .trim()
      .toLowerCase();

  let items =
    allItems.filter(
      item => {
        if (item.kind !== 'video') return false;
        if(!jfPrefMatches(item,'video'))return false;
        if(activeFolder!=='all'&&(item.relativeDir||'root')!==activeFolder)return false;
        if (unifiedFavoriteOnly && !item.favorite) return false;
        const text =
          [
            item.creator,
            item.title,
            item.displayName,
            Array.isArray(item.tags)?item.tags.join(' '):''
          ]
            .join(' ')
            .toLowerCase();

        return (
          (!q || text.includes(q)) &&
          (
            !selectedCreator ||
            jfCreatorNames(item.creator).includes(selectedCreator)
          )
        );
      }
    );

  items.sort(
    (a,b) => {
      if(jfPrefSort.video)return jfPrefCompare(a,b);
      const aValue =
        sortMode === 'mtime'
          ? Number(a.modifiedTimeMs || 0)
          : Number(a.rating || 0);

      const bValue =
        sortMode === 'mtime'
          ? Number(b.modifiedTimeMs || 0)
          : Number(b.rating || 0);

      const diff =
        aValue - bValue;

      if (diff !== 0) {
        return sortDirection === 'desc'
          ? -diff
          : diff;
      }

      // 同值时保持稳定、可预测的中文名称顺序。
      return (
        (a.creator || '') +
        (a.title || '')
      ).localeCompare(
        (b.creator || '') +
        (b.title || ''),
        'zh-CN'
      );
    }
  );

  currentRenderedItems =
    items;

  if(spatial){
    renderStudioEntrance();
    jfSpaceShowItems(items);
    return;
  }
  const grid=document.querySelector('#grid');
  if(items.length>JF_VIDEO_WINDOW_THRESHOLD){
    // Entrance/folder controls are laid out before viewport geometry is read.
    renderStudioEntrance();
    jfMountVideoWindow(items);
  }else{
    jfReleaseVideoWindow();
    grid.classList.remove('jfVirtualGrid');
    grid.innerHTML=items.length?items.map(item=>card(item)).join(''):'<div class="empty">没有匹配的媒体</div>';
    if(videoViewMode!=='text')layoutJustifiedPosters();
    syncUnifiedTiles();
    renderStudioEntrance();
  }
}

let catalogRequestInFlight = false;
let jfBootIndexReady=false;
function jfApplyMediaCatalog(data){
  allItems=data.items||[];
  jfCreatorLinks=new Map(Object.entries(data.creatorLinks||{}));
}
async function jfFetchMediaCatalog(stamp){
  const headers={Accept:'application/vnd.justfun.compact+json'};
  if(stamp)headers['If-None-Match']='"'+stamp+'"';
  const response=await fetch('/api/data',{cache:'no-store',headers});
  if(response.status===304)return null;
  if(!response.ok)throw new Error('媒体索引请求失败');
  window.jfSurface?.useLibrary(response.headers.get('X-JF-Library'));
  const data=await response.json();
  if(data.photoRows){
    const {fields,defaults}=data.photoRows;
    // Replace rows in place. Older servers and mixed media already supply
    // complete objects, including Live Photos with their distinct URLs.
    for(let i=0;i<data.items.length;i++){
      const row=data.items[i];
      if(!Array.isArray(row))continue;
      const item={...defaults};
      for(let j=0;j<fields.length;j++)item[fields[j]]=row[j];
      item.cover=item.mediaUrl='/media/'+item.key;
      data.items[i]=item;
    }
    delete data.photoRows;
  }
  return data;
}
async function load() {
  if(window.jfRelayClient)return;
  if (catalogRequestInFlight) return;
  catalogRequestInFlight = true;
  try {
    const data=await jfFetchMediaCatalog(lastStamp);
    if(!data)return;
    if (data.scanStatus === 'ready' || (data.items || []).length > 0) jfBootIndexReady = true;

    jfApplyMediaCatalog(data);
    allFolders = data.folders || [];
    // 外部移动或删除了旧目录时，回退到可用入口，避免刷新后空白。
    ensureMediaFolderExists();

    document.querySelector('#status').textContent =
      data.scanStatus === 'ready'
        ? '共 ' +
          allItems.filter(x=>x.kind===libraryMode).length +
          ' 个'+({video:'视频',image:'图片',audio:'音频'}[libraryMode]||'媒体')+' · 自动监控新增媒体'
        : (
            data.scanMessage ||
            '扫描中…'
          );

    const stamp =
      data.updatedAt || '';

    if (
      stamp !==
      lastStamp
    ) {
      lastStamp =
        stamp;

      const editing =
        Boolean(
          document.querySelector(
            '.inlineInput, .audioRenameInput'
          )
        );

      const draggingCover =
        document.activeElement &&
        document.activeElement.classList &&
        document.activeElement.classList.contains(
          'coverRange'
        );

      if (
        !editing &&
        !draggingCover
      ) {
        const feedOpen =
          document
            .querySelector(
              '#feedOverlay'
            )
            .classList.contains(
              'open'
            );

        if (feedOpen) {
          pendingGridRender = true;
        } else {
          // 索引时间戳更新不等于音频列表变化：避免重建正在加载/播放的 audio DOM。
          const audioUnchanged=libraryMode==='audio' &&
            document.querySelector('#grid').classList.contains('audioFileGrid') &&
            renderedAudioSignature===audioUIStamp(allItems,allFolders);
          if (!audioUnchanged) {
            // 索引导入新素材时别打断正在播放的音频；暂停后再刷新卡片。
            const audioBusy=libraryMode==='audio' &&
              (audioClipJobs.size>0 || [...document.querySelectorAll('#audioDock .audioTrack audio')].some(x=>!x.paused));
            // Audio stays mounted in fixed dock: cards can safely refresh while it is playing.
            void audioBusy;
            jfWithLibraryScroll(()=>{renderCreatorTags();render();});
          }
          pendingGridRender = false;
        }
      }
    }
  } catch (error) {
    // Initial loading remains visible briefly, but never traps the user indefinitely.
    if(!jfBootIndexReady && document.querySelector('#status')) document.querySelector('#status').textContent='媒体索引尚未就绪，正在重试…';
  } finally {
    catalogRequestInFlight = false;
    if(jfBootIndexReady && typeof jfReleaseBootSplash==='function') jfReleaseBootSplash();
  }
}

function jfEditCreators(trigger){
  const key=trigger.dataset.key;
  const item=allItems.find(x=>x.key===key);
  const host=trigger.closest('.jfCoverInfo,.videoTextContent');
  if(!host||!item||jfEditingCreators())return;
  const selected=new Set(jfCreatorNames(item.creator));
  const d=document.createElement('dialog');
  d.id='jfCreatorPicker';
  d.className='jfCreatorPicker';
  d.setAttribute('aria-label','修改作者');
  d.innerHTML=`
    <div class="jfAuthorControls">
      <button type="button" title="取消" aria-label="取消">${studioIcon('close')}</button>
      <div class="jfAuthorEntry">
        ${studioIcon('magnify')}
        <input class="inlineInput" aria-label="查找或新增作者" autofocus autocomplete="off"
          role="combobox" aria-autocomplete="list" aria-controls="jfAuthorMatches" aria-expanded="false">
        <button type="button" title="添加作者" aria-label="添加作者">${studioIcon('addCreator')}</button>
      </div>
      <button type="button" title="保存作者" aria-label="保存作者">${studioIcon('check')}</button>
    </div>
    <div class="jfChosenAuthors" role="group" aria-label="已选作者" aria-live="polite"></div>
    <div id="jfAuthorMatches" role="listbox" aria-label="已有作者"></div>
    <button class="jfMoreAuthors" type="button" title="更多作者" aria-label="更多作者">${studioIcon('more')}</button>`;
  const [cancel,add,save,more]=d.querySelectorAll('button');
  const input=d.querySelector('input'),chips=d.querySelector('.jfChosenAuthors');
  const list=d.querySelector('[role=listbox]');
  input.title=jfCreatorHint;
  input.setAttribute('aria-description',jfCreatorHint+'。方向键选择，回车确认，Esc 取消。');
  let busy=false,active=-1,limit=32;

  function pick(names){
    for(const name of names)selected.add(name);
    input.value='';
    paint();
    chips.scrollTop=chips.scrollHeight;
    input.focus({preventScroll:true});
  }
  function paint(){
    input.placeholder=selected.size?'搜索或新增':'张三、李四';
    chips.replaceChildren();
    for(const name of selected){
      const chip=jfPrefButton('',()=>{
        selected.delete(name);
        paint();
        input.focus({preventScroll:true});
      });
      chip.title='移除 '+name;
      chip.setAttribute('aria-label',chip.title);
      chip.innerHTML='<span>'+esc(name)+'</span>'+studioIcon('close');
      chips.append(chip);
    }
    match();
  }
  function match(expand=false){
    const query=input.value.trim().toLowerCase();
    add.disabled=!jfCreatorNames(input.value).some(name=>!selected.has(name));
    active=-1;
    input.removeAttribute('aria-activedescendant');
    if(!expand){limit=32;list.scrollTop=0;}
    const fragment=document.createDocumentFragment();
    let n=0;
    // The creator panel already sorted and counted the whole library.
    // Mount only one page of candidates until the user asks for more.
    for(const [name,count] of jfCreatorChoices){
      if(selected.has(name)||!name.toLowerCase().includes(query))continue;
      if(n===limit){n++;break;}
      const row=document.createElement('div');
      row.id='jfAuthorOption'+n++;
      row.setAttribute('role','option');
      row.setAttribute('aria-label',name);
      row.title=name;
      row.innerHTML=studioIcon('plus')+'<span>'+esc(name)+'</span><small>'+count+'</small>';
      row.onclick=()=>pick([name]);
      fragment.append(row);
    }
    list.replaceChildren(fragment);
    more.hidden=n<=limit;
    input.setAttribute('aria-expanded',String(n>0));
  }
  function close(){
    d.close();
    d.remove();
    jfWithLibraryScroll(()=>{renderCreatorTags();render();});
    const tile=document.querySelector('#grid [data-media-key="'+CSS.escape(key)+'"]');
    const edit=tile?.querySelector('.creatorEditBtn');
    if(edit&&!edit.offsetWidth)tile.focus({preventScroll:true});
    edit?.focus({preventScroll:true});
  }
  async function commit(){
    if(busy)return;
    const value=[...new Set([...selected,...jfCreatorNames(input.value)])].join('、');
    if(value===String(item.creator||'')){close();return;}
    busy=true;
    d.inert=true;
    try{
      const result=await mediaPost('/api/update-text',{key,field:'creator',value});
      const current=allItems.find(x=>x.key===key);
      if(current)current.creator=result.value;
    }catch(error){
      d.inert=false;
      busy=false;
      alert(error.message||'保存失败');
      input.focus();
      return;
    }
    close();
  }
  d.oncancel=event=>{event.preventDefault();if(!busy)close();};
  d.onclick=event=>{
    event.stopPropagation();
    if(event.target===d&&!busy){
      const rect=d.getBoundingClientRect();
      if(event.clientX<rect.left||event.clientX>rect.right||event.clientY<rect.top||event.clientY>rect.bottom)close();
    }
  };
  d.ondblclick=event=>event.stopPropagation();
  cancel.onclick=close;
  save.onclick=commit;
  add.onclick=()=>pick(jfCreatorNames(input.value));
  more.onclick=()=>{limit+=32;match(true);input.focus({preventScroll:true});};
  input.oninput=()=>match();
  input.onkeydown=event=>{
    if(event.isComposing||event.keyCode===229)return;
    const rows=list.children;
    if(event.key==='Enter'){
      event.preventDefault();
      if(active>=0)rows[active].click();
      else commit();
    }else if(rows.length&&(event.key==='ArrowDown'||event.key==='ArrowUp')){
      event.preventDefault();
      rows[active]?.removeAttribute('aria-selected');
      active=event.key==='ArrowDown'?(active+1)%rows.length:active<=0?rows.length-1:active-1;
      const row=rows[active];
      row.setAttribute('aria-selected','true');
      input.setAttribute('aria-activedescendant',row.id);
      row.scrollIntoView({block:'nearest'});
    }
  };
  host.append(d);
  paint();
  d.showModal();
}

const ratingGesture = {
  active: false,
  container: null,
  key: '',
  preview: 0
};

function ratingFromPointer(
  container,
  clientX
) {
  const stars =
    [...container.querySelectorAll(
      '.ratingStar'
    )];

  if (!stars.length) {
    return 0;
  }

  const firstRect =
    stars[0]
      .getBoundingClientRect();

  // 拖到第一颗星左边即视为“清除评分”。
  // Pointer Capture 开启后，即使鼠标已经拖出评分区域，
  // 仍然能持续收到 pointermove。
  if (
    clientX <=
    firstRect.left
  ) {
    return 0;
  }

  for (
    let i = 0;
    i < stars.length;
    i++
  ) {
    const rect =
      stars[i]
        .getBoundingClientRect();

    if (
      clientX <=
      rect.right
    ) {
      return (
        i +
        (
          clientX <
          rect.left +
          rect.width / 2
            ? 0.5
            : 1
        )
      );
    }
  }

  return 5;
}

function paintRating(
  container,
  rating
) {
  rating =
    Math.max(
      0,
      Math.min(
        5,
        Math.round(
          Number(rating || 0) * 2
        ) / 2
      )
    );

  container.setAttribute('aria-valuenow',String(rating));
  container.setAttribute('aria-valuetext',jfRatingText(rating));
  const stars =
    [...container.querySelectorAll(
      '.ratingStar'
    )];

  stars.forEach(
    (star,index) => {
      const fill =
        Math.max(
          0,
          Math.min(
            100,
            (rating - index) * 100
          )
        );

      star
        .querySelector(
          '.ratingStarFill'
        )
        .style.width =
          fill + '%';

      star.classList.toggle(
        'hot',
        rating > index &&
        rating <= index + 1
      );
    }
  );

  const value =
    container.querySelector(
      '.ratingValue'
    );

  if (value) {
    value.textContent =
      rating.toFixed(1);
  }
}

function startRating(
  event,
  container
) {
  if (
    event.button !== undefined &&
    event.button !== 0
  ) {
    return;
  }

  event.preventDefault();

  ratingGesture.active = true;
  ratingGesture.container = container;
  ratingGesture.key = container.dataset.key;
  ratingGesture.preview =
    ratingFromPointer(
      container,
      event.clientX
    );

  container.classList.add(
    'ratingActive'
  );

  try {
    container.setPointerCapture(
      event.pointerId
    );
  } catch {}

  paintRating(
    container,
    ratingGesture.preview
  );
}

function moveRating(event) {
  if (
    !ratingGesture.active ||
    !ratingGesture.container
  ) {
    return;
  }

  const rating =
    ratingFromPointer(
      ratingGesture.container,
      event.clientX
    );

  if (
    rating ===
    ratingGesture.preview
  ) {
    return;
  }

  ratingGesture.preview =
    rating;

  paintRating(
    ratingGesture.container,
    rating
  );
}

async function endRating() {
  if (
    !ratingGesture.active ||
    !ratingGesture.container
  ) {
    return;
  }

  const container =
    ratingGesture.container;

  const key =
    ratingGesture.key;

  const rating =
    ratingGesture.preview;

  ratingGesture.active =
    false;

  ratingGesture.container =
    null;

  container.classList.remove(
    'ratingActive'
  );

  return jfCommitRating(key,rating);
}

// Keep keyboard repeats responsive without letting a slow save overwrite the
// next half-star. Pointer and keyboard updates share the same per-item writer.
const jfRatingWrites=new Map();
async function jfCommitRating(key,rating){
  const paint=value=>{
    for(const bar of document.querySelectorAll('.stars[data-key]')){
      if(bar.dataset.key!==key)continue;
      bar.dataset.rating=String(value);
      paintRating(bar,value);
    }
  };
  paint(rating);
  if(jfRatingWrites.has(key)){
    jfRatingWrites.set(key,rating);
    return;
  }
  jfRatingWrites.set(key,rating);
  try{
    while(true){
      const value=jfRatingWrites.get(key);
      const response=await fetch('/api/update-rating',{
        method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({key,rating:value})
      });
      if(!response.ok)throw Error();
      const item=allItems.find(v=>v.key===key);
      if(item)item.rating=value;
      if(value===jfRatingWrites.get(key)){paint(value);break;}
    }
  }catch{
    paint(Number(allItems.find(v=>v.key===key)?.rating||0));
    unifiedToast('评分保存失败');
  }finally{jfRatingWrites.delete(key);}
}
document.addEventListener('keydown',event=>{
  const bar=event.target.closest?.('.stars[role="slider"]');
  if(!bar||event.defaultPrevented||event.altKey||event.ctrlKey||event.metaKey||event.isComposing)return;
  const value=Number(bar.getAttribute('aria-valuenow'));
  const key=event.key;
  const target=key==='ArrowLeft'||key==='ArrowDown'?value-.5:
    key==='ArrowRight'||key==='ArrowUp'?value+.5:
    key==='Home'?0:key==='End'?5:/^[0-5]$/.test(key)?Number(key):null;
  if(target===null)return;
  event.preventDefault();
  event.stopImmediatePropagation();
  const rating=Math.min(5,Math.max(0,target));
  if(value!==rating)jfCommitRating(bar.dataset.key,rating);
},true);

const coverStates = new Map();

function jfUpdateVideoCover(key,result){
  // The catalog can refresh while the picker or the frame dialog is open.
  const item=allItems.find(x=>x.key===key);
  if(!item)return;
  item.cover=result.cover+'?v='+Date.now();
  item.coverTime=result.time;
  item.coverRatio=result.coverRatio;
  return item;
}

function queueCover(input) {
  const key =
    input.dataset.key;

  const time =
    Number(
      input.value
    );

  let state =
    coverStates.get(
      key
    );

  if (!state) {
    state = {
      inFlight: false,
      pending: null,
      input: null,
      timer: null
    };

    coverStates.set(
      key,
      state
    );
  }

  state.pending =
    time;

  state.input =
    input;

  clearTimeout(
    state.timer
  );

  state.timer =
    setTimeout(
      () =>
        flushCover(
          key
        ),
      state.inFlight
        ? 80
        : 130
    );
}

async function flushCover(key) {
  const state =
    coverStates.get(
      key
    );

  if (
    !state ||
    state.inFlight ||
    state.pending === null
  ) {
    return;
  }

  const time =
    state.pending;

  const input =
    state.input;

  state.pending =
    null;

  state.inFlight =
    true;

  const seek =
    input &&
    input.closest(
      '.coverSeek'
    );

  if (seek) {
    seek.classList.add(
      'loading'
    );
  }

  try {
    const r =
      await fetch(
        '/api/set-cover',
        {
          method:'POST',
          headers:{
            'Content-Type':
              'application/json'
          },
          body:
            JSON.stringify({
              key,
              time
            })
        }
      );

    const data =
      await r.json();

    if (
      r.ok &&
      data.ok
    ) {
      const item=jfUpdateVideoCover(key,data);
      const tile=input?.closest('.card');
      const image=tile?.querySelector('.cover');
      if(item && tile && Number(tile.style.getPropertyValue('--jf-video-ratio'))!==jfVideoCoverRatio(item))render();
      else if(item && image)image.src=item.cover;
    }
  } finally {
    state.inFlight =
      false;

    if (seek) {
      seek.classList.remove(
        'loading'
      );
    }

    if (
      state.pending !==
      null
    ) {
      setTimeout(
        () =>
          flushCover(
            key
          ),
        70
      );
    }
  }
}

const deleteTimers =
  new Map();

function armDelete(button) {
  const key =
    button.dataset.key;

  if (
    button.classList.contains(
      'armed'
    )
  ) {
    deleteMovie(
      key,
      button
    );
    return;
  }

  button.classList.add(
    'armed'
  );

  button.title =
    '再次点击确认删除当前媒体';
  button.setAttribute('aria-label',button.title);
  const label = button.querySelector('.feedToolLabel');
  if (label) label.textContent = '确认删除';

  clearTimeout(
    deleteTimers.get(
      key
    )
  );

  deleteTimers.set(
    key,
    setTimeout(
      () => {
        button.classList.remove(
          'armed'
        );

        button.title =
          '删除媒体';

        deleteTimers.delete(
          key
        );
      },
      3000
    )
  );
}

async function deleteMovie(
  key,
  button
) {
  button.disabled = true;

  try {
    const r =
      await fetch(
        '/api/delete',
        {
          method:'POST',
          headers:{
            'Content-Type':
              'application/json'
          },
          body:
            JSON.stringify({
              key
            })
        }
      );

    const data =
      await r.json();

    if (
      !r.ok ||
      !data.ok
    ) {
      throw new Error(
        data.error ||
        '删除失败'
      );
    }

    const card =
      button.closest(
        '.card'
      );

    if (card) {
      card.classList.add(
        'deleting'
      );

      setTimeout(
        () => {
          allItems =
            allItems.filter(
              item =>
                item.key !==
                key
            );

          renderCreatorTags();
          render();
        },
        320
      );
    }
  } catch (error) {
    button.disabled = false;
    button.classList.remove(
      'armed'
    );

    alert(
      error.message ||
      '删除失败'
    );
  }
}


let feedDeleteTimer =
  null;

function resetFeedDeleteButton() {
  clearTimeout(
    feedDeleteTimer
  );

  feedDeleteTimer =
    null;

  const button =
    document.querySelector(
      '#feedDelete'
    );

  if (!button) {
    return;
  }

  button.classList.remove(
    'armed'
  );

  button.disabled =
    false;

  button.title =
    '删除当前媒体（需要二次确认）';
  button.setAttribute('aria-label',button.title);
  const label = button.querySelector('.feedToolLabel');
  if (label) label.textContent = '删除';
}

function armFeedDelete() {
  const button =
    document.querySelector(
      '#feedDelete'
    );

  if (
    !button ||
    !currentFeedKey
  ) {
    return;
  }

  if (
    button.classList.contains(
      'armed'
    )
  ) {
    deleteCurrentFeedMovie(
      button
    );

    return;
  }

  button.classList.add(
    'armed'
  );

  button.title =
    '再次点击确认永久删除';

  clearTimeout(
    feedDeleteTimer
  );

  feedDeleteTimer =
    setTimeout(
      resetFeedDeleteButton,
      3000
    );
}

async function deleteCurrentFeedMovie(
  button
) {
  const key =
    currentFeedKey;

  const source =
    currentRenderedItems.length
      ? currentRenderedItems
      : allItems;

  const index =
    source.findIndex(
      item =>
        item.key === key
    );

  const nextItem =
    index >= 0
      ? (
          source[index + 1] ||
          source[index - 1] ||
          null
        )
      : null;

  button.disabled =
    true;

  try {
    const response =
      await fetch(
        '/api/delete',
        {
          method:'POST',
          headers:{
            'Content-Type':
              'application/json'
          },
          body:
            JSON.stringify({
              key
            })
        }
      );

    const data =
      await response.json();

    if (
      !response.ok ||
      !data.ok
    ) {
      throw new Error(
        data.error ||
        '删除失败'
      );
    }

    allItems =
      allItems.filter(
        item =>
          item.key !==
            key
      );

    currentRenderedItems =
      currentRenderedItems
        .filter(
          item =>
            item.key !==
              key
        );

    pendingGridRender =
      true;

    resetFeedDeleteButton();

    if (
      nextItem &&
      nextItem.key !==
        key
    ) {
      openFeed(
        nextItem.key
      );
    } else {
      closeFeed();
    }
  } catch (error) {
    resetFeedDeleteButton();

    alert(
      error.message ||
      '删除失败'
    );
  }
}

let currentRenderedItems = [];
let feedObserver = null;
let currentFeedKey = '';
let pendingGridRender = false;

const TOUCH_MEDIA_DEVICE =
  Boolean(
    window.matchMedia &&
    window.matchMedia(
      '(pointer: coarse)'
    ).matches
  ) ||
  /iPad|iPhone|iPod|Android|Mobile/i
    .test(
      navigator.userAgent || ''
    );

// 为当前和相邻各 1 条视频预加载媒体数据，至多三个，其他条目及时释放。
const FEED_PRELOAD_RADIUS = 1;

const DATA_POLL_INTERVAL =
  TOUCH_MEDIA_DEVICE
    ? 6000
    : 2500;
