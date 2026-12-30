// Bookshelf P1: physically within the original library root. No independent config/storage.
const jfBooksRoot=document.getElementById('jfBooksWorkspace');
let jfBooks=[],jfBookDetailSelected=null,jfBooksFolder='all',jfBooksPoll=null,jfBooksEpoch=0,jfBooksSignature='';
// Keep at most one books scan request alive; a slow removable drive must not
// cause 20-second polls to overlap and invalidate every response.
let jfBooksLoading=false,jfBooksRefreshQueued=false,jfBooksWorkspaceReady=null;
let jfShelfPage=null,jfShelfStart=0,jfShelfDirs=1,jfShelfKey='',jfShelfActive='',jfShelfQueued=false,jfShelfTimer;
let jfShelfTagCounts=null;
const jfShelfReferences=new Map();
function jfShelfLookup(id){return jfBooks.find(b=>b.id===id)||jfShelfReferences.get(id);}
async function jfShelfLoadReferences(){
  if(!jfShelfPage||!jfDeskWorkspace)return;
  const ids=new Set();
  const current=new Map(jfBooks.map(b=>[b.id,b]));
  for(const note of jfDeskWorkspace.notes||[])for(const {bookId} of jfDeskQuotesFor(note)){
    if(!bookId)continue;
    if(current.has(bookId))jfShelfReferences.set(bookId,current.get(bookId));
    else if(!jfShelfReferences.has(bookId))ids.add(bookId);
  }
  const list=[...ids];
  for(let i=0;i<list.length;i+=128){
    const params=new URLSearchParams({view:'lookup'});
    for(const id of list.slice(i,i+128))params.append('id',id);
    const r=await fetch('/api/books?'+params,{cache:'no-store'}).then(r=>r.json());
    if(!r.ok)return;
    for(const b of r.books)jfShelfReferences.set(b.id,b);
  }
  if(list.length&&document.body.classList.contains('jfBooksMode'))jfDeskRenderNotes();
}
function jfShelfQuery(){
  const q=document.body.classList.contains('jfNotesMode')?'':document.getElementById('jfBooksSearch').value.trim();
  const params=new URLSearchParams({view:'shelf',folder:jfBooksFolder,q,dirs:jfShelfDirs});
  if(jfBooksFolder==='网页收藏'){params.set('host',jfWebHost.value);params.set('state',jfWebState.value);}
  if(jfPrefSort.books)params.set('sort','pref');
  for(const tag of jfPrefFilters.books)params.append('tag',tag);
  if(jfPrefAny.books)params.set('any','1');
  return params;
}
function jfBooksFormat(bytes){
  if(bytes<1024)return bytes+' B';
  if(bytes<1048576)return (bytes/1024).toFixed(1)+' KB';
  return (bytes/1048576).toFixed(1)+' MB';
}
function jfBooksFolderLabel(dir){return dir==='root'?'根目录':dir.split('/').slice(-1)[0];}
const jfWebFilters=document.getElementById('jfWebFilters');
const jfWebHost=document.getElementById('jfWebHost'),jfWebState=document.getElementById('jfWebState');
jfWebFilters.onchange=()=>{jfBooksRender();};
function jfWebShelfMatch(book){
  if(jfBooksFolder!=='网页收藏')return true;
  if(jfWebHost.value&&(!book.webUrl||new URL(book.webUrl).hostname!==jfWebHost.value))return false;
  switch(jfWebState.value){
    case 'later':return book.tags?.includes('稍后阅读');
    case 'unread':return !jfBooksReadingState(book);
    case 'missing':return book.webMissing>0;
    default:return true;
  }
}
function jfWebShelfSources(){
  jfWebFilters.hidden=jfBooksFolder!=='网页收藏';
  if(jfWebFilters.hidden)return;
  const selected=jfWebHost.value;
  const hosts=new Set(jfShelfPage?.hosts||jfBooks.filter(b=>b.webUrl).map(b=>new URL(b.webUrl).hostname));
  const names=[...hosts].sort();
  if(jfWebHost.length!==names.length+1||names.some((host,i)=>host!==jfWebHost.options[i+1].value)){
    jfWebHost.replaceChildren(new Option('全部来源',''),...names.map(name=>new Option(name,name)));
    jfWebHost.value=hosts.has(selected)?selected:'';
  }
}
function jfBooksFiltered(){
  if(jfShelfPage)return jfBooks;
  const q=document.getElementById('jfBooksSearch').value.trim().toLocaleLowerCase();
  const items=jfBooks.filter(b=>jfWebShelfMatch(b)&&jfPrefMatches(b,'books')&&(jfBooksFolder==='all'||b.relativeDir===jfBooksFolder||
    (jfBooksFolder!=='root'&&b.relativeDir.startsWith(jfBooksFolder+'/'))) &&
    (!q||(b.title+' '+b.name+' '+b.ext+' '+b.relativeDir+' '+[b.webUrl,b.webAuthor,b.webDate].join(' ')).toLocaleLowerCase().includes(q)));
  return jfPrefSort.books?items.sort(jfPrefCompare):items;
}
function jfBooksReadingState(book){
  const p=jfDeskWorkspace?.progress?.[book.id];
  if(!p||!Number.isSafeInteger(p.chapter)||p.chapter<0)return null;
  const fraction=Number.isSafeInteger(p.total)&&p.total>0?
    Math.max(0,Math.min(100,Math.round((p.chapter+Math.max(0,Math.min(1,Number(p.ratio)||0)))/p.total*100))):null;
  return {fraction,label:fraction===null?'继续 · 第 '+(p.chapter+1)+' 节':fraction+'% · 继续阅读'};
}
function jfBooksRender(){
  if(jfPrefDeferWhileDragging('books'))return;
  if(jfShelfPage&&jfShelfQuery().toString()!==jfShelfKey)return jfBooksLoad();
  return jfWithLibraryScroll(jfBooksRenderView);
}
function jfBooksRenderView(){
  jfPrefRenderBar('books');
  const folders=document.getElementById('jfBooksFolders');
  const refocusFolder=folders.contains(document.activeElement);
  folders.replaceChildren();
  const folderNames=['all',...(jfShelfPage?.folders||new Set(jfBooks.map(b=>b.relativeDir)))];
  folderNames.sort((a,b)=>a==='all'?-1:b==='all'?1:a==='root'?-1:b==='root'?1:a.localeCompare(b,'zh-CN',{numeric:true}));
  if(!folderNames.includes(jfBooksFolder)){jfBooksFolder='all';if(jfShelfPage)return jfBooksLoad();}
  folders.hidden=(jfShelfPage?.folderCount??(folderNames.length-1))<=1&&!folderNames.includes('网页收藏');
  jfWebShelfSources();
  const visible=jfBooksFiltered();
  const editions=new Map();
  for(const b of jfBooks){
    if(!b.webUrl)continue;
    if(!editions.has(b.webUrl))editions.set(b.webUrl,[]);
    editions.get(b.webUrl).push(b);
  }
  const numbers=new Map();
  for(const versions of editions.values()){
    if(versions.length>1)versions.sort((a,b)=>a.webSavedAt-b.webSavedAt)
      .forEach((book,i)=>numbers.set(book.id,i+1));
  }
  for(const dir of folderNames){
    const b=document.createElement('button');b.type='button';b.className='jfBooksFolder'+(jfBooksFolder===dir?' selected':'');
    b.textContent=dir==='all'?'全部书籍':jfBooksFolderLabel(dir);
    b.title=dir==='all'?'全部目录':dir;
    b.setAttribute('aria-pressed',String(jfBooksFolder===dir));
    b.addEventListener('click',()=>{jfBooksFolder=dir;jfBooksRender();});
    folders.append(b);
  }
  if(jfShelfPage?.folderCount>80){
    const count=Math.ceil(jfShelfPage.folderCount/80);
    const step=(offset,label)=>{
      const b=jfPrefButton('',()=>{jfShelfDirs+=offset;jfBooksRender();});
      b.innerHTML='<svg viewBox="0 0 20 20" aria-hidden="true"><path d="'+(offset<0?'m12 4-6 6 6 6':'m8 4 6 6-6 6')+'"/></svg>';
      b.className='jfBooksFolder jfFolderStep';b.title=label;b.setAttribute('aria-label',label);
      b.disabled=jfShelfDirs+offset<1||jfShelfDirs+offset>count;
      return b;
    };
    folders.prepend(step(-1,'上一组目录'),step(1,'下一组目录'));
    folders.scrollLeft=0;
  }
  if(refocusFolder)folders.querySelector('.selected')?.focus({preventScroll:true});
  const grid=document.getElementById('jfBooksGrid');
  const focusedBook=document.activeElement?.closest('.jfBookTileWrap')?.dataset.jfBookRank;
  const windowed=jfShelfPage&&jfShelfPage.matches>jfShelfPage.pageSize;
  jfShelfWindow.clear(windowed);
  if(windowed)jfShelfWindow.mount();
  else grid.append(...visible.map(book=>jfBookTile(book,numbers)));
  if(focusedBook)grid.querySelector('[data-jf-book-rank="'+CSS.escape(focusedBook)+'"] .jfBookTile')?.focus({preventScroll:true});
  const empty=document.getElementById('jfBooksEmpty');empty.hidden=visible.length>0;
  empty.querySelector('strong').textContent=(jfShelfPage?.total??jfBooks.length)?'没有匹配的书籍':'这里还没有书';
  empty.querySelector('span').textContent=(jfShelfPage?.total??jfBooks.length)?'尝试更换搜索词或目录':(document.getElementById('jfWebImport').hidden?
    '把 PDF、EPUB、TXT 或 Markdown 放进当前媒体目录即可。':'点击顶栏的链接图标导入网页，或把 PDF、EPUB、TXT、Markdown 放进当前媒体目录。');
}
function jfBookCoverUrl(book){
  // Include the edition and library so a reused port cannot show an older
  // EPUB thumbnail or a similarly named book from a different collection.
  return '/api/books/cover?id='+encodeURIComponent(book.id)+'&v='+encodeURIComponent(jfPdfJsCoverKey(book));
}
function jfShelfProgress(book,btn,cover){
  for(const old of cover.querySelectorAll('.jfBookReadingLabel,.jfBookReadingTrack'))old.remove();
  const reading=jfBooksReadingState(book);
  if(reading){const state=document.createElement('span');state.className='jfBookReadingLabel';state.textContent=reading.label;cover.append(state);
    if(reading.fraction!==null){const rail=document.createElement('span');rail.className='jfBookReadingTrack';const fill=document.createElement('span');fill.style.width=reading.fraction+'%';rail.append(fill);cover.append(rail);}}
  btn.setAttribute('aria-label',[book.title,book.webUrl?'网页':book.ext,reading?.label,
    btn.querySelector('.jfWebSource')?.textContent].filter(Boolean).join('，'));
}
// A late notes response must not tear down the shelf and cancel pending
// cover jobs. Only progress and the unread filter depend on that response.
function jfShelfRefreshProgress(){
  if(jfBooksFolder==='网页收藏'&&jfWebState.value==='unread')return jfBooksRender();
  const books=new Map(jfBooks.map(b=>[b.id,b]));
  for(const tile of document.querySelectorAll('#jfBooksGrid [data-jf-book-rank]')){
    const book=books.get(tile.dataset.jfBookRank),btn=tile.querySelector('.jfBookTile');
    if(book&&btn)jfShelfProgress(book,btn,btn.querySelector('.jfBookCover'));
  }
}
function jfBookTile(book,numbers){
  const btn=document.createElement('button');btn.type='button';btn.className='jfBookTile';btn.title=book.webUrl?book.title+' · '+new URL(book.webUrl).hostname:book.name;
  const cover=document.createElement('span');cover.className='jfBookCover';
  cover.setAttribute('aria-hidden','true');
  const hue=Number.parseInt(book.id.slice(0,4),16)%360;
  cover.style.setProperty('--jf-book-hue',String(hue));
  const line=document.createElement('span');line.className='jfBookCoverLine';
  const monogram=document.createElement('span');monogram.className='jfBookCoverText';monogram.textContent=book.title;
  const tag=document.createElement('span');tag.className='jfBookCoverFormat';tag.textContent=book.webUrl?'网页':book.ext;
  if(book.webUrl)tag.classList.add('jfWebBadge');
  cover.append(line,monogram,tag);
  if(book.ext==='PDF'){
    // PDF.js paints the first *real page* on the client, on every OS.
    // Only visible cards are rendered; OS-specific PDF tools are not required.
    jfPdfJsObserveCover(book,cover);
  }else if(book.coverName||book.ext==='EPUB'){
    // EPUB has no sidecar image, but the archive carries its own cover and the
    // server can extract it, so it uses the same endpoint as a sidecar photo.
    const preview=document.createElement('img');preview.className='jfBookCoverImage';preview.loading='lazy';
    preview.alt='';preview.decoding='async';preview.referrerPolicy='same-origin';
    preview.src=jfBookCoverUrl(book);
    preview.onerror=()=>preview.remove();cover.prepend(preview);
  }
  const title=document.createElement('span');title.className='jfBookTileTitle';title.textContent=book.title;
  btn.append(cover,title);
  if(book.webUrl){
    const source=document.createElement('span');source.className='jfWebSource';
    const version=book.edition||numbers?.get(book.id),edition=version?'第 '+version+' 版':'';
    source.textContent=[edition,book.webAuthor,new URL(book.webUrl).hostname.replace(/^www\./,'')].filter(Boolean).join(' · ');
    source.title=[source.textContent,book.webDate].filter(Boolean).join(' · ');
    btn.append(source);
  }
  jfShelfProgress(book,btn,cover);
  btn.addEventListener('click',()=>jfDeskOpenReader(book.id));
  const tileWrap=document.createElement('div');tileWrap.className='jfBookTileWrap';tileWrap.dataset.jfBookRank=book.id;tileWrap.draggable=!!jfPrefSort.books;tileWrap.append(btn);
  const remove=document.createElement('button');remove.type='button';remove.className='jfBookTileRemove';
  remove.title='删除书籍';remove.setAttribute('aria-label','删除书籍：'+book.title);remove.textContent='×';
  remove.addEventListener('click',async event=>{event.preventDefault();event.stopPropagation();await jfBooksConfirmDelete(book,remove);});
  const tags=jfPrefButton('标签',()=>jfPrefOpenTags('books',[book.id]));tags.className='jfBookTagButton';
  tags.title='编辑标签';tags.setAttribute('aria-label','编辑标签：'+book.title);tags.innerHTML=jfPrefTagIcon();
  tileWrap.append(remove,tags);
  if(book.webUrl&&window.jfWebLibrary){
    const manage=jfPrefButton(book.webMissing?'缺 '+book.webMissing+' 图':'管理',()=>window.jfWebLibrary.show({book}));
    manage.className='jfBookExportButton jfWebEdit';
    manage.title='管理网页收藏';manage.setAttribute('aria-label','管理网页收藏：'+book.title);
    tileWrap.append(manage);
  }
  if(book.ext==='PDF'&&jfBookExports.local)tileWrap.append(jfBookExports.button(book));
  if(jfPrefSort.books){const rank=document.createElement('template');rank.innerHTML=jfPrefRankMarkup('books',book);tileWrap.append(rank.content);}
  return tileWrap;
}
function jfBooksShowDetail(book){
  jfBookDetailSelected=book;
  const panel=document.getElementById('jfBookDetail');
  document.getElementById('jfBookDetailName').textContent=book.title;
  document.getElementById('jfBookDetailInfo').textContent=book.ext+' · '+jfBooksFormat(book.size)+' · '+new Date(book.modified).toLocaleDateString('zh-CN');
  document.getElementById('jfBookDetailDir').textContent='目录：'+(book.relativeDir==='root'?'根目录':book.relativeDir);
  const progress=jfBooksReadingState(book);document.getElementById('jfBookDetailRead').firstChild.textContent=progress?'继续阅读 ':'开始阅读 ';
  const art=document.getElementById('jfBookDetailArt');
  art.style.setProperty('--jf-book-hue',String(Number.parseInt(book.id.slice(0,4),16)%360));art.textContent=book.title;
  panel.hidden=false;document.getElementById('jfBookDetailClose').focus();
}
function jfBooksHideDetail(){document.getElementById('jfBookDetail').hidden=true;}
async function jfBooksLoad(force=false,afterWrite=false){
  const params=jfShelfQuery(),key=params.toString();
  if(key!==jfShelfKey)jfShelfStart=0;
  params.set('start',jfShelfStart);
  if(jfBooksLoading){
    if(force)jfBooksRefreshQueued=true;
    if(afterWrite||params.toString()!==jfShelfActive)jfShelfQueued=true;
    return;
  }
  jfBooksLoading=true;jfShelfActive=params.toString();
  const epoch=++jfBooksEpoch;
  const status=document.getElementById('jfBooksSummary');
  if(force||!jfBooksSignature)status.textContent='扫描当前工作目录…';
  try{
    if(force)params.set('refresh','1');
    const response=await fetch('/api/books?'+params,{cache:'no-store'});
    if(!response.ok)throw Error('扫描接口返回 '+response.status);
    const result=await response.json();if(!result.ok)throw Error(result.error||'未知错误');
    if(epoch!==jfBooksEpoch||!document.body.classList.contains('jfBooksMode'))return;
    if(result.paged&&(key!==jfShelfQuery().toString()||Number(params.get('start'))!==jfShelfStart)){
      jfShelfQueued=true;return;
    }
    const first=!jfBooksSignature;
    const turn=key!==jfShelfKey;
    const moved=!first&&!turn&&!afterWrite&&!force&&result.paged&&jfShelfPage&&
      result.matches===jfShelfPage.matches&&result.matches>result.pageSize&&result.start!==jfShelfPage.start;
    const signature=JSON.stringify(result);
    const changed=signature!==jfBooksSignature||turn;
    jfPdfJsCoverScope(result.pdfCoverCacheId);
    jfBooks=result.books;jfBooksSignature=signature;
    jfShelfPage=result.paged?result:null;
    jfShelfWindow.retry.hidden=true;
    jfShelfKey=key;jfShelfStart=result.start||0;jfShelfDirs=result.folderPage||1;
    jfShelfTagCounts=result.tagCounts||null;
    status.textContent=(result.paged&&result.matches!==result.total?result.matches+' / ':'')+result.total+' 本书'+(result.truncated?' · 扫描达到安全上限':'')+(result.skipped?' · 部分目录不可读取':'');
    if(moved)jfShelfWindow.update();
    else if(changed){
      // Measure a new query from its own first row. Measuring at the old
      // offset first would enqueue a tail read followed by another head read.
      if(turn&&!first&&jfReader.hidden&&!document.body.classList.contains('jfNotesMode'))window.scrollTo({top:0,behavior:'instant'});
      jfBooksRender();
    }
    if(force)jfShelfReferences.clear();
    if(first||force||turn)void jfShelfLoadReferences().catch(()=>{});
    if((first||force)&&jfBookExports.local&&(result.hasPdf||jfBooks.some(book=>book.ext==='PDF')))void jfBookExports.resume();
  }catch(error){
    if(epoch===jfBooksEpoch && document.body.classList.contains('jfBooksMode')){
      jfShelfWindow.retry.hidden=false;
      document.getElementById('jfBooksGrid').setAttribute('aria-busy','false');
      status.textContent='扫描失败：'+error.message;
    }
  }
  finally{
    jfBooksLoading=false;
    const refresh=jfBooksRefreshQueued,again=jfShelfQueued||epoch!==jfBooksEpoch;
    jfBooksRefreshQueued=jfShelfQueued=false;
    if((refresh||again)&&document.body.classList.contains('jfBooksMode'))void jfBooksLoad(refresh);
  }
}
function jfOpenBooks(mode='books'){
  if(document.body.classList.contains('jfBooksMode')){jfBooksSetMode(mode);return jfBooksWorkspaceReady;}
  jfSpaceSyncLibrary(false);
  // End the photo workspace before entering Books/Notes. A stale visible
  // toolbar can activate :has(#photoToolbar:not([hidden])) gallery layout rules
  // and leak album tiles into the bookshelf even when the grid is hidden.
  document.getElementById('photoToolbar').hidden=true;
  if(photoObserver){photoObserver.disconnect();photoObserver=null;}
  jfBooksRoot.hidden=false;document.body.classList.add('jfBooksMode');
  jfBooksSetMode(mode);
  document.querySelector('#studioModeTitle').textContent=mode==='notes'?'笔记':'书房';
  document.querySelectorAll('[data-media-kind]').forEach(el=>{const on=el.dataset.mediaKind===mode;el.classList.toggle('on',on);el.setAttribute('aria-selected',String(on));});
  jfBooksFolder='all';jfWebState.value=jfWebHost.value='';document.getElementById('jfBooksSearch').value='';
  jfShelfStart=0;jfShelfDirs=1;jfBooksSignature='';
  jfBooksLoad();
  jfBooksWorkspaceReady=jfDeskLoadWorkspace();
  jfBooksPoll=setInterval(()=>{if(!document.hidden && document.body.classList.contains('jfBooksMode'))jfBooksLoad();},20000);
  return jfBooksWorkspaceReady;
}
async function jfCloseBooks(){
  if(!document.body.classList.contains('jfBooksMode'))return true;
  // Failed note save must not let tab navigation hide unsaved text.
  if(!await jfDeskCloseReader())return false;
  // Standalone notes stay open while jfNotesMode is set. Their panel is
  // outside the bookshelf and would otherwise cover the next media tab.
  jfNotesPanel.hidden=true;
  clearTimeout(jfShelfTimer);jfShelfWindow.clear();jfShelfWindow.retry.hidden=true;jfPdfJsResetCovers();
  jfBooksHideDetail();clearInterval(jfBooksPoll);jfBooksPoll=null;++jfBooksEpoch;
  jfBooksRefreshQueued=false;
  document.body.classList.remove('jfBooksMode','jfNotesMode');jfBooksRoot.hidden=true;
  return true;
}
function jfBooksSetMode(mode){
  const notes=mode==='notes';document.body.classList.toggle('jfNotesMode',notes);
  updateSortButtons();
  document.querySelector('#studioModeTitle').textContent=notes?'笔记':'书房';
  document.querySelectorAll('[data-media-kind]').forEach(el=>{const on=el.dataset.mediaKind===mode;el.classList.toggle('on',on);el.setAttribute('aria-selected',String(on));});
  const q=document.getElementById('jfBooksSearch');q.placeholder=notes?'搜索笔记':'搜索书名、格式、目录';q.value='';
  document.getElementById('jfDeskSearchNotes').value='';
  if(notes){jfDeskOpenNotes();jfDeskRenderNotes();}
  else if(!jfReader.hidden){jfDeskOpenNotes();}
  else if(!jfNotesPanel.hidden){jfDeskCloseNotes();}
  if(!notes && (jfBooks.length||jfShelfPage))jfBooksRender();
}
document.getElementById('jfBooksSearch').addEventListener('input',()=>{
  if(document.body.classList.contains('jfNotesMode')){
    document.getElementById('jfDeskSearchNotes').value=document.getElementById('jfBooksSearch').value;
    jfDeskRenderNotes();
  }else{
    clearTimeout(jfShelfTimer);
    if(jfShelfPage)jfShelfTimer=setTimeout(jfBooksRender,120);else jfBooksRender();
  }
});
document.getElementById('jfBooksRefresh').addEventListener('click',()=>jfBooksLoad(true));
document.getElementById('jfBookDetailClose').addEventListener('click',jfBooksHideDetail);
document.getElementById('jfBookDetail').addEventListener('click',e=>{if(e.target===e.currentTarget)jfBooksHideDetail();});
document.addEventListener('keydown',e=>{
  if(e.key==='Escape' && !document.getElementById('jfBookDetail').hidden){jfBooksHideDetail();e.preventDefault();e.stopImmediatePropagation();}
},true);

document.getElementById('jfBookDetailRead').addEventListener('click',()=>{if(jfBookDetailSelected){jfBooksHideDetail();jfDeskOpenReader(jfBookDetailSelected.id);}});

async function jfBooksConfirmDelete(book,button){
  if(!book||!window.confirm('永久删除书籍「'+book.title+'」？\n原始文件将被删除，此操作不可撤销。关联笔记和摘录会保留。'))return;
  button.disabled=true;
  try{
    const response=await fetch('/api/books/delete',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:book.id,size:book.size,modified:book.modified})});
    const result=await response.json();if(!response.ok||!result.ok)throw Error(result.error||'删除失败');
    jfBooksHideDetail();jfShelfReferences.delete(book.id);await jfBooksLoad(false,true);
  }catch(error){alert('删除书籍失败：'+error.message);}finally{button.disabled=false;}
}
document.getElementById('jfBookDetailDelete').addEventListener('click',async e=>{
  await jfBooksConfirmDelete(jfBookDetailSelected,e.currentTarget);
});
