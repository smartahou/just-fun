// The desktop owns the layout. This adapter resolves references against the
// current library and uses the existing reader, editor, filmstrip and player.
function jfRememberDeskItem(){
  if(!window.jfSurface?.remember||window.jfRelayClient)return;
  try{
    const item=jfDeskItems.current();
    if(item)window.jfSurface.remember(item);
  }catch(error){
    // An unavailable thumbnail or browser storage must never fail a note save.
    console.warn('[书桌] 无法记录位置',error);
  }
}

const jfDeskItems=(()=>{
  // Only a full library has a desk. A one-item QR receiver must never query it.
  const hasLibrary=()=>!window.jfRelayClient;
  const clamp=n=>Math.max(0,Math.min(1,Number(n)||0));
  const key=item=>item.kind+':'+item.id;
  const excerpt=text=>String(text||'').slice(0,1000).replace(/\s+/g,' ').trim().slice(0,320);
  const frames=new Map(),pdfThumbs=new Map();
  function cache(map,id,url){
    map.delete(id);map.set(id,url);
    if(map.size>12)map.delete(map.keys().next().value);
    return url;
  }
  function row(kind,id,title,subtitle='',preview='',text='',progress=null,position=null){
    return {kind,id,title,subtitle,preview,text,progress,position};
  }
  function mediaItem(media,point){
    const title=unifiedMediaName(media);
    if(media.kind==='image')return row('image',media.key,title,media.livePhoto?'LIVE':media.resolution,photoThumb(media));
    const duration=Number(media.duration)||0;
    const position=Number.isFinite(point?.time)?{
      time:Math.max(0,Math.min(point.time,duration||point.time)),
      rate:Number.isFinite(point.rate)?Math.max(JF_VIDEO_RATE_MIN,Math.min(JF_VIDEO_RATE_MAX,point.rate)):1
    }:null;
    const progress=duration&&position?clamp(position.time/duration):null;
    const subtitle=position&&duration?clipTime(position.time).split('.')[0]+' / '+clipTime(duration).split('.')[0]:media.durationText;
    return row('video',media.key,title,subtitle,frames.get(media.key)?.url||media.cover||'','',progress,position);
  }
  function noteItem(note){
    const quotes=jfDeskQuotesFor(note),image=quotes.find(q=>q.type==='image')?.image;
    return row('note',note.id,note.title||'无标题','笔记',image||'',excerpt(note.content||quotes[0]?.text));
  }
  function bookPoint(point,saved){
    if(!Number.isSafeInteger(point?.chapter)||point.chapter<0)return null;
    // A later read in another tab/device takes precedence over an old tile.
    const capturedAt=Number.isFinite(point.capturedAt)?point.capturedAt:0;
    if(saved?.updatedAt>capturedAt)return null;
    const {chapter,ratio,offset,anchorY,mode,x,y,zoom,night,sharp}=jfRelayReadPoint(point);
    if(Number.isFinite(point.y))return {chapter,ratio,x,y,zoom,night,sharp,capturedAt};
    const here={chapter,ratio,mode,offset,anchorY,capturedAt};
    const start=point.spreadStart;
    if(mode==='paged'&&Number.isSafeInteger(start)&&start>=0&&start<chapter&&chapter-start<JF_FLOW_MAX)
      here.spreadStart=start;
    return here;
  }
  function bookItem(book,position,saved){
    position=bookPoint(position,saved);
    const at=position||saved,chapter=at?.chapter,number=Number.isSafeInteger(chapter)?chapter+1:0;
    const pdf=book.ext==='PDF';
    const label=number?'第 '+number+(pdf?' 页':' 章'):book.ext;
    const preview=pdf?(chapter?null:jfPdfJsCovers.get(jfPdfJsCoverKey(book))):
      book.ext==='EPUB'||book.coverName?'/api/books/cover?id='+book.id:'';
    const progress=saved?.total&&number?clamp((chapter+clamp(at.ratio))/saved.total):null;
    return row('book',book.id,book.title||book.name,label,preview||'','',progress,position||null);
  }
  function activeVideo(media,video){
    if(!media||!video||video.dataset.ghostMode==='1')return null;
    const duration=Number.isFinite(video.duration)?video.duration:media.duration;
    const at=video.ended?0:video.currentTime;
    // Never retain a player, a bitmap, or a full-resolution frame in history.
    const last=frames.get(media.key);
    if(video.readyState>=2&&video.videoWidth&&video.videoHeight&&!video.seeking&&
       (!last||Math.abs(last.time-at)>.25)){
      const scale=Math.min(1,400/video.videoWidth,320/video.videoHeight);
      const canvas=document.createElement('canvas');
      canvas.width=Math.max(1,Math.round(video.videoWidth*scale));
      canvas.height=Math.max(1,Math.round(video.videoHeight*scale));
      try{
        canvas.getContext('2d').drawImage(video,0,0,canvas.width,canvas.height);
        cache(frames,media.key,{time:at,url:canvas.toDataURL('image/jpeg',.78)});
      }catch{}finally{canvas.width=0;}
    }
    return mediaItem({...media,duration},{time:at,rate:video.playbackRate});
  }
  function current(){
    if(!hasLibrary())return null;
    if(!jfNotesPanel.hidden&&jfDeskActiveNote){
      const note=jfDeskWorkspace.notes.find(n=>n.id===jfDeskActiveNote);
      return note?noteItem(note):null;
    }
    if(!jfReader.hidden&&jfDeskBook){
      const point=jfRelayBookPosition();
      if(!point)return null;
      // Adjacent EPUB chapters can share a physical leaf. The same offset
      // repaginates differently when resumed from a later source chapter.
      if(jfDeskPaged&&jfDeskOutline.format==='EPUB')point.spreadStart=jfDeskPublishedSections[0];
      const total=jfPdfJsState.doc?.numPages||jfDeskOutline.chapters.length;
      return bookItem(jfDeskBook,{...point,capturedAt:Date.now()},{total});
    }
    if(document.body.classList.contains('photoDetailOpen')){
      const photo=photoCurrentItem();
      return photo?mediaItem(photo):null;
    }
    if(document.getElementById('feedOverlay').classList.contains('open'))
      return activeVideo(getCurrentFeedItem(),feedAudibleVideo());
    return null;
  }

  // Quotes can move within an edited note. A reference must not silently
  // select another quote after deletion or reordering. No quote text or file
  // path is used as a storage key. The prefix narrows lookups to one source.
  async function clipId(prefix,owner,source){
    const data=JSON.stringify([owner,source.id,source.type,source.bookId,source.chapter,
      source.anchorStart,source.area,source.imageIndex,source.epubImageIndex,source.image||source.text]);
    // HTTP tablet origins in explicit LAN mode lack Web Crypto. This is a
    // local lookup key only, never a grant or an authentication credential.
    if(!crypto.subtle){
      let a=2166136261,b=5381;
      for(let i=0;i<data.length;i++){
        const c=data.charCodeAt(i);
        a=Math.imul(a^c,16777619);b=Math.imul(b,33)^c;
      }
      return prefix+[a,b].map(n=>(n>>>0).toString(16).padStart(8,'0')).join('');
    }
    const bytes=new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(data)));
    return prefix+Array.from(bytes.subarray(0,8),b=>b.toString(16).padStart(2,'0')).join('');
  }
  async function clips(notes,marks,ids,includeNew=true){
    const prefixes=new Set(ids.map(id=>id.slice(0,16)));
    const buckets={quote:[],mark:[],video:[]};
    function add(owner,source,type){
      const prefix=type==='video'?source.id.slice(0,16):
        owner.slice(0,12)+Number(source.chapter).toString(16).padStart(4,'0');
      if(!prefixes.has(prefix)&&(!includeNew||buckets[type].length>=12))return;
      buckets[type].push({prefix,owner,source,type});
    }
    for(const note of notes)for(const quote of jfDeskQuotesFor(note))add(note.id,quote,'quote');
    for(let i=marks.length-1;i>=0;i--)add(marks[i].bookId,marks[i],'mark');
    for(const clip of clipShelfRecords)if(clip.kind!=='audio')add(clip.sourceKey,clip,'video');
    const found=new Map();
    for(let i=0;Object.values(buckets).some(b=>i<b.length);i++){
      for(const bucket of Object.values(buckets)){
        const record=bucket[i];
        if(!record)continue;
        const id=await clipId(record.prefix,record.owner,record.source);
        found.set(id,record);
        if(!includeNew&&ids.every(k=>found.has(k)))return found;
      }
    }
    return found;
  }
  function clipItem(id,record,books,media){
    const q=record.source;
    if(record.type==='video'){
      const video=media.get(q.sourceKey);
      if(video?.kind!=='video')return null;
      return row('clip',id,q.name||unifiedMediaName(video),clipTime(q.a).split('.')[0],
        video.cover||'',unifiedMediaName(video));
    }
    const book=books.get(q.bookId);
    if(!book)return null;
    const label=q.type==='image'||q.type==='area'?'图片摘录':record.type==='quote'?'摘录':'标记';
    const where='第 '+(q.chapter+1)+(book.ext==='PDF'?' 页':' 章');
    return row('clip',id,book.title,label+' · '+where,q.image||'',excerpt(q.text||q.label));
  }

  // Render only the requested page or marked rectangle. Separate loading
  // tasks keep the reader's virtual pages, zoom and selection intact.
  async function pdfPreview(book,index,mark){
    const id=[jfPdfJsCoverKey(book),index,mark?.area,mark?.segments].join(':');
    if(pdfThumbs.has(id))return pdfThumbs.get(id);
    if(!index&&!mark){
      const cover=await jfPdfJsStoredCover(jfPdfJsCoverKey(book));
      if(cover)return cache(pdfThumbs,id,cover);
    }
    const mod=await jfPdfJsGetModule();
    const task=jfPdfJsLoadTask(mod,book.id);
    try{
      const doc=await task.promise;
      const page=await doc.getPage(Math.min(doc.numPages,index+1));
      const [x,y,w,h]=mark?.area||[0,0,1,1],natural=page.getViewport({scale:1});
      const scale=Math.min(400/(natural.width*w),460/(natural.height*h),4);
      const viewport=page.getViewport({scale}),canvas=document.createElement('canvas');
      canvas.width=Math.ceil(viewport.width*w);canvas.height=Math.ceil(viewport.height*h);
      const ctx=canvas.getContext('2d',{alpha:false});
      if(mark?.segments?.length){
        ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);
        for(const rect of jfPdfProjection.cropRects(mark.area,mark.segments,viewport.width,viewport.height))
          ctx.rect(rect.x,rect.y,rect.w,rect.h);
        ctx.clip();
      }
      await page.render({canvasContext:ctx,viewport,transform:[1,0,0,1,-x*viewport.width,-y*viewport.height]}).promise;
      const uri=canvas.toDataURL('image/jpeg',.82);
      canvas.width=0;
      return cache(pdfThumbs,id,uri);
    }finally{await task.destroy();}
  }

  let previewGeneration=0;
  async function collect(references=[],onPreview){
    if(!hasLibrary())return [];
    const generation=++previewGeneration;
    const refs=references.filter(r=>typeof r?.id==='string').slice(0,32);
    // Do not install this snapshot into the live editor. A debounced save
    // might be in flight with a different revision and unsaved input.
    const workspace=await jfDeskApi('workspace');
    const media=new Map(allItems.map(m=>[m.key,m]));
    const notes=new Map(workspace.notes.filter(n=>n.content||n.title||n.quotes?.length)
      .sort((a,b)=>b.updatedAt-a.updatedAt).map(n=>[n.id,n]));
    const saved=workspace.progress||{};
    const selected=await clips(notes.values(),workspace.marks||[],refs.filter(r=>r.kind==='clip').map(r=>r.id));
    const params=new URLSearchParams({view:'desk'});
    const recent=Object.keys(saved).sort((a,b)=>(saved[b]?.updatedAt||0)-(saved[a]?.updatedAt||0)).slice(0,32);
    const ids=new Set([...refs.filter(r=>r.kind==='book').map(r=>r.id),...recent,...[...selected.values()].map(c=>c.source.bookId)]);
    for(const id of ids)if(id)params.append('id',id);
    const catalog=await fetch('/api/books?'+params,{cache:'no-store'}).then(r=>r.json());
    if(!catalog.ok)throw Error('书架暂时不可用');
    jfPdfJsCoverScope(catalog.pdfCoverCacheId);
    const books=new Map(catalog.books.map(book=>[book.id,book]));
    const rows=new Map();
    function add({kind,id,position}){
      if(rows.size>=32||rows.has(kind+':'+id))return;
      let item;
      if(kind==='book'&&books.has(id))item=bookItem(books.get(id),position,saved[id]);
      if(kind==='note'&&notes.has(id))item=noteItem(notes.get(id));
      if(kind==='clip'&&selected.has(id))item=clipItem(id,selected.get(id),books,media);
      if((kind==='video'||kind==='image')&&media.get(id)?.kind===kind)item=mediaItem(media.get(id),position);
      if(item)rows.set(key(item),item);
    }
    refs.forEach(add);
    const shelves=[
      ['book',catalog.books.sort((a,b)=>(saved[b.id]?.updatedAt||0)-(saved[a.id]?.updatedAt||0)).map(b=>b.id)],
      ['video',allItems.filter(x=>x.kind==='video').map(x=>x.key)],
      ['image',allItems.filter(x=>x.kind==='image').map(x=>x.key)],
      ['note',[...notes.keys()]],['clip',[...selected.keys()]]
    ];
    for(let i=0;rows.size<32&&shelves.some(([,ids])=>i<ids.length);i++)
      for(const [kind,ids] of shelves)if(ids[i])add({kind,id:ids[i]});
    const result=[...rows.values()];
    const previews=()=>loadPreviews(result,books,selected,saved,onPreview,generation);
    if(typeof onPreview==='function')setTimeout(previews,0);
    else await previews();
    return result;
  }
  async function loadPreviews(rows,books,selected,saved,onPreview,generation){
    let pages=0,passages=0;
    for(const item of rows){
      if(onPreview&&generation!==previewGeneration)return;
      const clip=item.kind==='clip'?selected.get(item.id)?.source:null;
      const book=books.get(item.kind==='book'?item.id:clip?.bookId);
      if(!book||item.preview||item.text)continue;
      const index=clip?.chapter??item.position?.chapter??saved[book.id]?.chapter??0;
      if(!Number.isSafeInteger(index)||index<0)continue;
      try{
        if(book.ext==='PDF'&&pages++<4)item.preview=await pdfPreview(book,index,clip);
        else if(book.ext==='TXT'&&passages++<3){
          const chapter=await jfDeskApi('chapter?id='+book.id+'&chapter='+index);
          const offset=item.position?.offset??Math.round(chapter.text.length*clamp(saved[book.id]?.ratio));
          item.text=excerpt(chapter.text.slice(offset))||excerpt(chapter.text);
        }
        if(onPreview&&generation===previewGeneration&&(item.preview||item.text))onPreview(item);
      }catch{} // A damaged preview must not hide the other resources.
    }
  }

  async function showMedia(media,position){
    if(!await jfCloseBooks())return false;
    document.querySelector('[data-media-kind="'+media.kind+'"]').click();
    if(media.kind==='image'){
      if(!imageViewerList.some(x=>x.key===media.key))imageViewerList=allItems.filter(x=>x.kind==='image');
      const index=imageViewerList.findIndex(x=>x.key===media.key);
      if(index<0)return false;
      showImageViewer(index);
      return true;
    }
    if(!currentRenderedItems.some(x=>x.key===media.key)){
      currentRenderedItems=allItems.filter(x=>x.kind==='video');
      pendingGridRender=true;
    }
    openFeed(media.key);
    const video=getCurrentFeedVideo();
    if(!video||currentFeedKey!==media.key)return false;
    if(position){
      const seek=()=>{
        if(!video.isConnected||video.dataset.itemKey!==media.key)return;
        if(Number.isFinite(position.rate))video.playbackRate=Math.max(JF_VIDEO_RATE_MIN,Math.min(JF_VIDEO_RATE_MAX,position.rate));
        if(Number.isFinite(position.time))video.currentTime=Math.max(0,Math.min(position.time,video.duration||position.time));
      };
      if(video.readyState>=1)seek();
      else video.addEventListener('loadedmetadata',seek,{once:true});
    }
    return true;
  }

  async function open(item){
    if(!hasLibrary()||!item||typeof item.id!=='string')return false;
    const {kind,id,position}=item;
    // Save before switching *any* screen. The editor's own conflict handling,
    // save-in-flight and dirty-draft checks remain authoritative.
    if(!await jfDeskSaveEditor())return false;
    if(document.getElementById('feedOverlay').classList.contains('open'))closeFeed();
    if(document.body.classList.contains('photoDetailOpen'))hideImageViewer();
    const cue=kind==='clip'?(await clips([],[],[id],false)).get(id)?.source:null;
    if(cue||kind==='video'||kind==='image'){
      const media=allItems.find(x=>cue?x.key===cue.sourceKey&&x.kind==='video':x.key===id&&x.kind===kind);
      return media?showMedia(media,cue?{time:cue.a}:position):false;
    }
    if(!['book','note','clip'].includes(kind))return false;
    if(!await jfDeskCloseReader())return false;
    const inBooks=document.body.classList.contains('jfBooksMode');
    if(!inBooks)jfSaveMediaTabSession();
    ++jfMediaTabRestoreToken;
    await jfOpenBooks(kind==='note'?'notes':'books');
    if(inBooks)await jfDeskLoadWorkspace();
    if(jfDeskSaveFailed)return false;
    if(kind==='note'){
      if(!jfDeskWorkspace.notes.some(n=>n.id===id))return false;
      await jfDeskSelectNote(id);
      return jfDeskActiveNote===id;
    }
    let bookId=id;
    if(kind==='clip'){
      const match=(await clips(jfDeskWorkspace.notes,jfDeskWorkspace.marks||[],[id],false)).get(id);
      if(!match)return false;
      const q=match.source;
      bookId=q.bookId;
      if(q.type==='area'){
        await jfDeskOpenReader(bookId,q.chapter);
        if(jfPdfJsState.doc)await jfRelaySeekPdf({chapter:q.chapter,x:q.area[0]+q.area[2]/2,y:q.area[1]+q.area[3]/2});
      }else await jfDeskJumpToQuote(q.type==='epub-image'?{...q,type:'image',epubImageIndex:q.imageIndex}:q);
    }else{
      if(!/^[a-f0-9]{16}$/.test(id))return false;
      const point=bookPoint(position,jfDeskWorkspace.progress[id]);
      await jfDeskOpenReader(id,undefined,point);
    }
    return jfDeskBook?.id===bookId&&document.getElementById('jfReadError').hidden;
  }
  if(hasLibrary()){
    const played=new WeakMap();
    let seekTimer;
    const track=event=>{
      const video=event.target;
      if(!video.matches?.('video.feedVideo')||currentFeedKey!==video.dataset.itemKey)return;
      clearTimeout(seekTimer);
      // Loops, buffered segments and seeks can all fire "playing" again.
      if(event.type==='playing'){
        if(played.get(video)===currentFeedKey)return;
        played.set(video,currentFeedKey);
      }
      if(event.type==='seeked'){
        if(video.paused)seekTimer=setTimeout(()=>{
          if(video.isConnected&&currentFeedKey===video.dataset.itemKey)jfRememberDeskItem();
        },300);
      }else jfRememberDeskItem();
    };
    for(const type of ['playing','pause','seeked'])document.addEventListener(type,track,true);
  }
  return {current,collect,open};
})();
