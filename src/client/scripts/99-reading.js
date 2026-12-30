// v6.50 · Reading & Notes — private workspace, no external dependencies or HTML injection.
const jfReader=document.getElementById('jfReader');
const jfReadCenter=document.getElementById('jfReadCenter');
const jfReadText=document.getElementById('jfReadText');
// Keep the live region short. The actual pages remain available for normal
// reading, without announcing entire chapters as the virtual window changes.
const jfReadLocation=document.createElement('span');
jfReadLocation.className='jfReadLocation jfVisuallyHidden';
jfReadLocation.setAttribute('role','status');
jfReadLocation.setAttribute('aria-atomic','true');
jfReader.append(jfReadLocation);
function jfDeskLocation(label){
  if(jfReadLocation.textContent!==label)jfReadLocation.textContent=label;
}
function jfDeskPageButtons(){
  const unit=jfDeskPaged||jfDeskOutline?.nativePdf?'页':'章节';
  if(unit==='章节')jfDeskLocation('');
  document.getElementById('jfReadPrev').setAttribute('aria-label','上一'+unit);
  document.getElementById('jfReadNext').setAttribute('aria-label','下一'+unit);
}
function jfDeskFocusBody(){
  const body=jfDeskOutline?.nativePdf?document.getElementById('jfPdfPages'):
    jfDeskPaged?document.getElementById('jfPageView'):jfReadText;
  (body.hidden?document.getElementById('jfReadBack'):body).focus({preventScroll:true});
}
// Keep the source chapter untouched: only TXT presentation is reflowed.
// This leaves EPUB layout, chapter boundaries, and on-disk source intact.
let jfReadRawText='',jfReadRawToDisplay=null,jfReadHtml='';
function jfTxtSmartReflow(raw){return jfTextPresentation.reflow(raw);}

// The ordinary chapter renderer has one content path: sanitized EPUB HTML,
// or reflowed TXT text. The retired screenshot-scramble mode is not involved.
let jfReadVisualText='';
function jfReadRenderChapterContent(){
  if(jfReadHtml){
    // Restricted fragment from the server: no scripts or remote resources.
    jfReadText.innerHTML=jfReadHtml;
    jfReadText.classList.add('jfReadHtml');
  }else{
    jfReadText.classList.remove('jfReadHtml');
    jfReadText.textContent=jfReadVisualText;
  }
}

const jfNotesPanel=document.getElementById('jfDeskNotes');
let jfDeskBook=null,jfDeskOutline=null,jfDeskChapter=0,jfDeskEpoch=0,jfDeskFont=18;
// Reading session: bumped every time a book is opened. Any async work that
// resolves against an older session is discarded instead of writing back.
let jfDeskSession=0;
let jfDeskWorkspace={revision:0,progress:{},notes:[]},jfDeskChain=Promise.resolve();
// A handoff only pauses progress for the book being read on the other screen.
// A new gate also invalidates queued saves and retries from the previous owner.
let jfDeskProgressGate={bookId:'',held:false};
let jfDeskActiveNote=null,jfDeskDirty=false,jfDeskSaveTimer=null,jfDeskProgressTimer=null,jfDeskProgressSignature='';
let jfDeskSaveFailed=false,jfDeskEditorVersion=0,jfDeskSaveInFlight=null,jfDeskDraft=null,jfDeskSelectedQuote=null;
// This is the note the editor actually displayed. The workspace may have
// advanced independently after a progress save or a refresh in another tab.
let jfDeskEditorBase=null;
let jfDeskPrefs={font:18,theme:'dark',side:22,family:'serif'};
// v7.69 · A print serif is the native reading default. Prefer a true
// Chinese Song/Ming face; no remote font fetch and no font-synthesis trickery.
const jfReadFamilyMap={
  qiji:"'JustFun Qiji','JustFun Book Serif CN','Source Han Serif SC','Noto Serif CJK SC','Noto Serif SC','Songti SC',STSong,'SimSun',serif",
  serif:"'JustFun Book Serif CN','Source Han Serif SC','Noto Serif CJK SC','Noto Serif SC','Songti SC',STSong,'SimSun',serif",
  sans:"'Noto Sans SC','Microsoft YaHei',sans-serif",
  kai:"'Kaiti SC','KaiTi','STKaiti',serif",
  mono:"'Sarasa Mono SC','Microsoft YaHei UI',monospace"
};

// v7.110 · Two exact user-provided faces are embedded in the HTML at build
// time. Explicitly load both BEFORE the first print measure or page census;
// document.fonts.ready alone does not necessarily request a hidden heading face.
const jfDeskBookFontVersion='SourceHanSerifCN-1.000R-GBK-7.110';
let jfDeskBookFontPromise=null,jfDeskBookFontsReady=false;
const jfDeskQijiFontVersion='qiji-0.0.4-core';
let jfDeskQijiFontPromise=null;
function jfDeskEnsureQijiFont(){
  if(!jfDeskQijiFontPromise){
    jfDeskQijiFontPromise=Promise.resolve().then(()=>document.fonts.load('400 18px "JustFun Qiji"','天地玄黃宇宙洪荒')).then(faces=>{
      const ready=faces.length>0&&faces.every(face=>face.status==='loaded');
      if(!ready)console.warn('[JustFun] 齐伋体未加载，保留思源宋体回退');
      return ready;
    }).catch(error=>{console.warn('[JustFun] 齐伋体加载失败，保留思源宋体回退',error);return false;});
  }
  return jfDeskQijiFontPromise;
}
async function jfDeskEnsureBookFonts(){
  const qiji=jfDeskPrefs.family==='qiji';
  if(jfDeskPrefs.family!=='serif'&&!qiji)return true;
  if(!document.fonts?.load)return false;
  if(!jfDeskBookFontPromise){
    jfDeskBookFontPromise=(async()=>{
      const results=await Promise.all([
        document.fonts.load('400 18px "JustFun Book Serif CN"','旧书道光唐诗三百首'),
        document.fonts.load('600 18px "JustFun Book Serif CN"','章节标题')
      ]);
      jfDeskBookFontsReady=results.every(faces=>
        faces.length>0&&faces.every(face=>face.status==='loaded'));
      if(!jfDeskBookFontsReady)
        console.warn('[JustFun] 内置思源宋体未能加载，已保留系统宋体回退');
      return jfDeskBookFontsReady;
    })().catch(error=>{
      console.warn('[JustFun] 内置字体加载失败，保留系统回退',error);
      jfDeskBookFontsReady=false;
      return false;
    });
  }
  if(qiji){
    const ready=await Promise.all([jfDeskBookFontPromise,jfDeskEnsureQijiFont()]);
    return ready.every(Boolean);
  }
  return jfDeskBookFontPromise;
}
window.JFReaderEmbeddedBookFonts=()=>({
  version:jfDeskBookFontVersion,ready:jfDeskBookFontsReady,
  loaded400:!!document.fonts?.check?.('400 18px "JustFun Book Serif CN"','旧书'),
  loaded600:!!document.fonts?.check?.('600 18px "JustFun Book Serif CN"','章节')
});

// v7.108 · A real paper spread uses a fixed, measured page box: the historical
// "side margin" slider only changes the continuous reader and cannot change
// the paginated sheet. Disable it in paper mode instead of accepting a setting
// that makes no visible change. Keep it available when reading continuously.
function jfDeskSyncTypographyControls(){
  const slider=document.getElementById('jfReadSide');
  const label=document.getElementById('jfReadSideControl');
  const heading=document.getElementById('jfReadTypographyTitle');
  const toggle=document.getElementById('jfReadTypographyToggle');
  const paged=!!jfDeskPaged;
  if(slider){
    slider.disabled=paged;
    slider.setAttribute('aria-disabled',String(paged));
    if(paged)slider.value=String(jfDeskPrefs.side);
  }
  if(label){
    label.title=paged?'纸书翻页模式使用固定版心，边距不可调整':'调整连续滚动模式的左右边距';
    label.classList.toggle('jfPrefUnavailable',paged);
  }
  if(heading)heading.textContent=paged?'字体':'字体与边距';
  if(toggle){
    const title=paged?'字体设置':'字体与边距';
    toggle.title=title;
    toggle.setAttribute('aria-label',title);
  }
  // v7.109: the photographed book deliberately forces a paper theme.
  // Do not leave a clickable night-mode icon that silently changes only the
  // stored FLOW preference. Restore the real control in continuous reading.
  const theme=document.getElementById('jfReadTheme');
  if(theme){
    theme.disabled=paged;
    theme.setAttribute('aria-disabled',String(paged));
    theme.title=paged?'真书模式使用固定纸张，夜间模式不可用':'切换阅读主题';
    theme.setAttribute('aria-label',theme.title);
    theme.classList.toggle('jfPrefUnavailable',paged);
  }
}
// v7.71 · Typeface diagnostics are opt-in, not a guessed "installed font"
// badge. getComputedStyle reports a CSS fallback list, not the actual raster
// face; a canvas comparison is only a hint. Chrome DevTools > Fonts remains
// authoritative when a user needs to identify the exact rendered glyph face.
function jfDeskPrintDiagnostics(){
  const page=document.querySelector('#jfPageView .jfSheet[data-side="left"] .jfSheetBody');
  const probe=document.querySelector('#jfPageView .jfPageMeasure.jfSheetBody');
  const describe=node=>{
    if(!node)return null;
    const c=getComputedStyle(node);
    return {fontFamily:c.fontFamily,fontSize:c.fontSize,fontWeight:c.fontWeight,
      lineHeight:c.lineHeight,letterSpacing:c.letterSpacing,
      wordSpacing:c.wordSpacing,textAlign:c.textAlign};
  };
  const painted=describe(page),measured=describe(probe);
  const fields=['fontFamily','fontSize','fontWeight','lineHeight','letterSpacing','wordSpacing','textAlign'];
  const parity=!!(painted&&measured&&fields.every(k=>painted[k]===measured[k]));
  const familyCandidates=['JustFun Book Serif CN','Source Han Serif SC','Noto Serif CJK SC',
    'Noto Serif SC','Songti SC','STSong','SimSun'];
  const hint=[];
  try{
    const canvas=document.createElement('canvas');canvas.width=300;canvas.height=62;
    const ctx=canvas.getContext('2d',{willReadFrequently:true});
    if(ctx){
      const signature=family=>{
        ctx.clearRect(0,0,canvas.width,canvas.height);
        ctx.font='33px "'+family+'",serif';
        ctx.fillStyle='#000';
        ctx.fillText('永明清史宋鉴',6,42);
        const pixels=ctx.getImageData(0,0,canvas.width,canvas.height).data;
        let h=2166136261;
        for(let i=3;i<pixels.length;i+=4){h=Math.imul(h^pixels[i],16777619);}
        return h>>>0;
      };
      const fallback=signature('__jf_not_an_installed_font__');
      for(const family of familyCandidates)hint.push({family,
        rasterDiffersFromGenericFallback:signature(family)!==fallback});
    }
  }catch(e){hint.push({error:String(e.message||e)});}
  return {version:'7.71',bookId:jfDeskBook?.id??null,
    userChoice:jfDeskPrefs.family,
    selectedStack:jfReadFamilyMap[jfDeskPrefs.family]||jfReadFamilyMap.serif,
    painted,measured,layoutMetricsMatch:parity,fontRasterHints:hint,
    embeddedBookFonts:window.JFReaderEmbeddedBookFonts?.(),
    warning:'Canvas comparisons are indicative only. Chrome DevTools > Fonts shows actual rendered fonts. Book fonts are embedded in the offline build, never loaded from a remote font host.'};
}
window.JFReaderPrintDiagnostics=jfDeskPrintDiagnostics;
function jfApplyTextReadingPrefs(){
  jfDeskFont=jfDeskPrefs.font;
  jfReadText.style.fontSize=jfDeskFont+'px';
  jfReadText.style.setProperty('--jf-read-side',jfDeskPrefs.side+'px');
  jfReadText.style.fontFamily=jfReadFamilyMap[jfDeskPrefs.family]||jfReadFamilyMap.serif;
  if(jfDeskPrefs.family==='serif'||jfDeskPrefs.family==='qiji')void jfDeskEnsureBookFonts();
  document.getElementById('jfReadFamily').value=jfDeskPrefs.family;
  document.getElementById('jfReadSide').value=String(jfDeskPrefs.side);
  document.getElementById('jfReadSideValue').textContent=jfDeskPrefs.side+'px';
  jfDeskSyncTypographyControls();
  jfReader.classList.toggle('paper',jfDeskPrefs.theme==='paper'||jfDeskPaged);
  // Font, measure and family all change line breaking, so the paper-book pages
  // must be measured again; the anchor keeps the reader where they were.
  if(jfDeskPaged){
    const view=document.getElementById('jfPageView');
    view.style.setProperty('--jf-read-font',jfDeskFont+'px');
    view.style.setProperty('--jf-read-family',jfReadFamilyMap[jfDeskPrefs.family]||jfReadFamilyMap.serif);
    if(typeof jfDeskPagedRelayoutWithBusy==='function')jfDeskPagedRelayoutWithBusy('prefs');
    else if(typeof jfDeskPagedLayout==='function')jfDeskPagedLayout(true,'prefs');
  }
}

let jfDeskQuotePending=null,jfDeskQuoteTarget='new',jfDeskQuoteLast=null;
let jfNoteLiveQuotes=[];
const jfNoteHistory={noteId:null,states:[],index:-1,replaying:false};
// IME composition is a single semantic edit, not a sequence of phonetic drafts.
let jfNoteIsComposing=false;
let jfNoteImagesNight=false;
try{jfNoteImagesNight=localStorage.getItem('jf-note-image-night')==='1';}catch{}
function jfNoteSetImageNight(enabled){
  jfNoteImagesNight=!!enabled;
  const button=document.getElementById('jfNoteImagesNight');
  button?.setAttribute('aria-pressed',String(jfNoteImagesNight));
  if(button)button.textContent=jfNoteImagesNight?'图片开灯':'图片关灯';
  document.getElementById('jfDeskNotes').classList.toggle('jfNoteImagesNight',jfNoteImagesNight);
  try{localStorage.setItem('jf-note-image-night',jfNoteImagesNight?'1':'0');}catch{}
}

function jfNoteSnapshot(){
  const blocks=jfDeskEditorBlocks();
  return {title:document.getElementById('jfDeskNoteTitle').value,blocks,quotes:jfNoteLiveQuotes.map(q=>({...q})),mode:jfNoteMode};
}
function jfNoteHistoryReset(){
  jfNoteHistory.noteId=jfDeskActiveNote;jfNoteHistory.states=[];jfNoteHistory.index=-1;
  if(jfDeskActiveNote)jfNoteHistoryPush();
}
function jfNoteHistoryPush(){
  if(jfNoteIsComposing)return;
  if(jfNoteHistory.replaying||!jfDeskActiveNote)return;
  if(jfNoteHistory.noteId!==jfDeskActiveNote){jfNoteHistory.noteId=jfDeskActiveNote;jfNoteHistory.states=[];jfNoteHistory.index=-1;}
  const snap=jfNoteSnapshot();
  const last=jfNoteHistory.states[jfNoteHistory.index];
  if(last&&JSON.stringify(last.blocks)===JSON.stringify(snap.blocks)&&last.title===snap.title&&last.mode===snap.mode&&last.quotes.every((q,i)=>q.imageWidth===snap.quotes[i]?.imageWidth&&q.imageAlign===snap.quotes[i]?.imageAlign)&&last.quotes.length===snap.quotes.length)return;
  jfNoteHistory.states=jfNoteHistory.states.slice(0,jfNoteHistory.index+1);
  jfNoteHistory.states.push(snap);
  if(jfNoteHistory.states.length>70)jfNoteHistory.states.shift();
  jfNoteHistory.index=jfNoteHistory.states.length-1;
}
function jfNoteHistoryTravel(delta){
  if(jfNoteHistory.noteId!==jfDeskActiveNote)return;
  const target=jfNoteHistory.index+delta;
  if(target<0||target>=jfNoteHistory.states.length)return;
  const snap=jfNoteHistory.states[target];jfNoteHistory.index=target;
  jfNoteHistory.replaying=true;
  try{
    const note=jfDeskWorkspace.notes.find(n=>n.id===jfDeskActiveNote)||jfDeskDraft||{};
    jfDeskRenderQuotes({...note,blocks:snap.blocks,quotes:snap.quotes,format:snap.mode,content:snap.blocks.filter(b=>b.kind==='text').map(b=>b.text).join('\n')});
    document.getElementById('jfDeskNoteTitle').value=snap.title;
    const root=document.getElementById('jfDeskExcerpt');root.focus();
    const el=root.querySelector('.jfNoteTextChunk:last-child')||root;
    const range=document.createRange();range.selectNodeContents(el);range.collapse(false);
    const selection=window.getSelection();selection.removeAllRanges();selection.addRange(range);
    jfDeskScheduleEditor();
  }finally{jfNoteHistory.replaying=false;}
}
function jfNoteHistoryKeydown(event){
  if(jfNoteIsComposing||event.isComposing||event.keyCode===229)return false;
  if(!(event.ctrlKey||event.metaKey)||event.altKey)return false;
  const key=event.key.toLowerCase();
  const backward=key==='z'&&!event.shiftKey;
  const forward=key==='y'||(key==='z'&&event.shiftKey);
  if(!backward&&!forward)return false;
  if(!jfDeskActiveNote)return false;
  event.preventDefault();event.stopPropagation();
  jfNoteHistoryTravel(backward?-1:1);return true;
}

function jfDeskMessage(message,fail=false){
  const node=document.getElementById('jfDeskSaveState');node.textContent=message;node.style.color=fail?'#dfa99f':'#8fa3aa';
  const header=document.getElementById('jfDeskStatus');header.hidden=!fail;header.textContent=fail?message:'';
}
async function jfDeskApi(path,method='GET',body){
  const headers=body?{'Content-Type':'application/json'}:{};
  if(body&&window.jfRelayClient)headers['X-JF-Relay-Grant']=window.jfRelayGrant;
  const response=await fetch('/api/reading/'+path,{method,headers,body:body?JSON.stringify(body):undefined,cache:'no-store'});
  const result=await response.json().catch(()=>({error:'服务未返回可解析的数据'}));
  if(!response.ok||result.ok===false)throw Object.assign(Error(result.error||'阅读服务暂时不可用'),{status:response.status});
  return result;
}
async function jfDeskLoadWorkspace(){
  try{jfDeskWorkspace=await jfDeskApi('workspace');jfDeskSaveFailed=false;jfDeskQuoteLast=jfDeskWorkspace.lastExcerptNoteId||null;
    const pref=jfDeskWorkspace.preferences||{};
    jfDeskPrefs={font:Math.max(13,Math.min(28,Number(pref.font)||18)),theme:pref.theme==='paper'?'paper':'dark',side:Number.isSafeInteger(pref.side)?Math.min(100,Math.max(6,pref.side)):22,family:jfReadFamilyMap[pref.family]?pref.family:'serif'};
    jfApplyTextReadingPrefs();
    jfDeskMessage('已载入');jfDeskRenderNotes();void jfShelfLoadReferences().catch(()=>{});if(document.body.classList.contains('jfBooksMode'))jfShelfRefreshProgress();}
  catch(e){jfDeskSaveFailed=true;jfDeskMessage(e.message,true);console.warn('笔记读取失败，已禁止覆盖原数据：',e.message);}
}
function jfDeskNoteBodySignature(note){
  // Quotes, block indexes, plain text and formatting form one atomic document.
  return JSON.stringify([note.content,note.format||'md',jfDeskQuotesFor(note),jfDeskNoteBlocks(note),
    note.bookId||'',note.chapter||0,note.excerpt||'',note.anchorStart??null]);
}
function jfDeskMergeNote(base,local,remote){
  if(base===remote||(!base&&!remote))return local;
  if(!base||!remote)return null;
  const title=local.title.trim().slice(0,160);
  if(title!==base.title && remote.title!==base.title && title!==remote.title)return null;
  const before=jfDeskNoteBodySignature(base),mine=jfDeskNoteBodySignature(local),theirs=jfDeskNoteBodySignature(remote);
  if(mine!==before && theirs!==before && mine!==theirs)return null;
  return {...(mine===before?remote:local),title:title===base.title?remote.title:title};
}
function jfDeskMutate(payload,prepareNote){
  // Snapshot the current article before the write is queued. A later editor
  // autosave must preserve the original source, even after a book refresh.
  if(!prepareNote&&jfDeskBook?.webUrl&&window.jfWebReading)
    payload=window.jfWebReading.withSource(payload,jfDeskBook,jfDeskOutline);
  const gate=jfDeskProgressGate;
  // Resolve note edits inside the queue on *every* attempt, including when
  // a queued progress write has already obtained a more recent revision.
  const noteId=payload.action==='note'?payload.note.id:payload.action==='delete-note'?payload.id:null;
  const prior=noteId && (payload.action==='delete-note'&&jfDeskEditorBase?.id===noteId
    ?jfDeskEditorBase:jfDeskWorkspace.notes.find(n=>n.id===noteId));
  const attempt=async(retried)=>{
    if(payload.action==='progress'&&payload.bookId===jfDeskProgressGate.bookId&&
       (jfDeskProgressGate.held||gate!==jfDeskProgressGate))return jfDeskWorkspace;
    if(jfDeskSaveFailed)throw Error('笔记数据尚未安全载入；拒绝继续写入');
    let request=payload;
    if(noteId){
      const current=jfDeskWorkspace.notes.find(n=>n.id===noteId);
      if(prepareNote)request={...payload,note:prepareNote(current)};
      else if(JSON.stringify(prior)!==JSON.stringify(current))
        throw Error('目标笔记已在其他页面修改或删除，请重新选择后操作');
    }
    try{
      const updated=await jfDeskApi('workspace','POST',{...request,revision:jfDeskWorkspace.revision});
      jfDeskWorkspace=updated;
      // Reading progress saves must not force a global underline rebuild.
      if(payload.action==='mark'||payload.action==='mark-group'||
          payload.action==='delete-mark'||payload.action==='recolor-mark'||
          payload.action==='update-mark'||
          (payload.action==='note'&&(payload.alsoMark||payload.alsoMarks))){
        window.JFEpubSelection?.refresh?.();
        // Both PDF and EPUB share the book-wide mark index.
        if(!document.getElementById('jfPdfMarksList').hidden)
          jfPdfJsMarksListRender();
      }
      return updated;
    }catch(error){
      const stale=error.status===409 && /已被其他页面修改|重新载入/.test(error.message);
      if(stale&&!retried){
        jfDeskWorkspace=await jfDeskApi('workspace');
        return attempt(true);
      }
      throw error;
    }
  };
  const pending=jfDeskChain.catch(()=>{}).then(()=>attempt(false));
  jfDeskChain=pending;
  return pending;
}
function jfDeskActiveBook(){return jfDeskBook?jfDeskBook.id:'';}
function jfDeskSetPref(change){
  jfDeskPrefs={...jfDeskPrefs,...change};
  jfApplyTextReadingPrefs();
  if(window.jfRelayClient===true)return;
  jfDeskMutate({action:'preferences',preferences:{...jfDeskPrefs}}).catch(e=>jfDeskMessage('阅读设置未保存：'+e.message,true));
}
// v6.57 PDF reading: keep the current page visible while rendering the next.
// Prefetch is a soft optimization, never a reason to block manual navigation.
let jfDeskPdfInfo=null,jfDeskPdfZoom=1,jfDeskPdfRenderEpoch=0;
let jfDeskPdfAbort=null,jfDeskPdfVisibleBook='',jfDeskPdfVisiblePage=-1;
const jfDeskPdfWarm=new Map();let jfDeskPdfWarmEpoch=0;
function jfDeskPdfWidth(zoom=jfDeskPdfZoom){
  const available=Math.max(1,jfReadCenter.clientWidth-24);
  const viewport=Math.min(available,Math.max(480,jfReadCenter.clientWidth-100));
  return Math.max(zoom<.5?Math.ceil(window.innerWidth*.44):Math.min(320,available),Math.min(1800,Math.round(Math.min(viewport,1000)*zoom)));
}
function jfDeskPdfUrl(bookId,number,width){
  return '/api/reading/pdf-page?id='+encodeURIComponent(bookId)+'&page='+(number+1)+'&width='+width;
}
function jfDeskPdfClear(){
  jfPdfJsDispose();
  ++jfDeskPdfRenderEpoch;++jfDeskPdfWarmEpoch;
  jfDeskPdfAbort?.abort();jfDeskPdfAbort=null;
  for(const item of jfDeskPdfWarm.values())if(item?.url)URL.revokeObjectURL(item.url);
  jfDeskPdfWarm.clear();
  const image=document.getElementById('jfPdfPageImage');
  if(image.dataset.objectUrl)URL.revokeObjectURL(image.dataset.objectUrl);
  delete image.dataset.objectUrl;image.removeAttribute('src');image.hidden=true;
  jfDeskPdfVisibleBook='';jfDeskPdfVisiblePage=-1;
}
async function jfDeskPdfFetch(bookId,number,width,signal){
  const response=await fetch(jfDeskPdfUrl(bookId,number,width),{cache:'no-store',signal});
  if(!response.ok)throw Error('PDF 第 '+(number+1)+' 页渲染失败（HTTP '+response.status+'）');
  const blob=await response.blob();
  if(blob.type!=='image/png'||blob.size<100)throw Error('PDF 页面内容无效');
  return URL.createObjectURL(blob);
}
function jfDeskPdfWarmAdjacent(bookId,number,width){
  // Only one neighbor is prefetched to avoid competing with active media playback.
  const next=number+1;if(!jfDeskPdfInfo||next>=jfDeskPdfInfo.pages)return;
  const key=bookId+':'+next+':'+width;if(jfDeskPdfWarm.has(key))return;
  const generation=jfDeskPdfWarmEpoch;
  const entry={url:null,promise:null};jfDeskPdfWarm.set(key,entry);
  entry.promise=jfDeskPdfFetch(bookId,next,width).then(url=>{
    if(generation!==jfDeskPdfWarmEpoch||jfDeskBook?.id!==bookId){URL.revokeObjectURL(url);return null;}
    entry.url=url;return url;
  }).catch(()=>null).finally(()=>{
    if(!entry.url&&jfDeskPdfWarm.get(key)===entry)jfDeskPdfWarm.delete(key);
  });
  // A bounded single prefetch object URL is enough for the next page.
  for(const [oldKey,item] of jfDeskPdfWarm){
    if(oldKey===key)continue;
    if(item.url)URL.revokeObjectURL(item.url);
    jfDeskPdfWarm.delete(oldKey);
  }
}
function jfDeskPdfNativeFallback(bookId,message){
  jfDeskPdfClear();
  document.getElementById('jfPdfPages').hidden=true;
  const pdf=document.getElementById('jfReadPdf');pdf.hidden=false;
  pdf.src='/api/reading/pdf?id='+encodeURIComponent(bookId);
  const format=document.getElementById('jfReadFormat');
  format.textContent='PDF · 系统兼容预览';
  // Surface only the diagnostic stage; never expose an absolute user file path.
  const stages=String(message||'').match(/JF_PDF_STAGE:(init|open|load|render|read)/g)||[];
  const stage=stages.length?stages[stages.length-1].split(':')[1]:'unknown';
  format.title='PDF 独立渲染未启用（失败阶段：'+stage+'）。仍可使用系统预览。';
  console.warn('[JUSTFUN_PDF_FALLBACK]',{stage,message:String(message||'').replace(/[A-Za-z]:\\[^\s]+/g,'[path]').slice(0,180)});
  document.getElementById('jfReadProgress').textContent='系统预览';
  document.getElementById('jfReadProgressFill').style.width='0%';
  document.getElementById('jfReadFooter').hidden=true;
  console.warn('自定义 PDF 渲染失败，已恢复原生阅读：'+message);
}
async function jfDeskShowPdfPage(number){
  if(jfDeskOutline?.nativePdf)return jfPdfJsState.doc?jfPdfJsPage(number):Promise.resolve();
  if(!jfDeskBook||!jfDeskPdfInfo||!Number.isInteger(number)||number<0||number>=jfDeskPdfInfo.pages)return;
  const token=++jfDeskPdfRenderEpoch;
  jfDeskPdfAbort?.abort();const controller=new AbortController();jfDeskPdfAbort=controller;
  const pages=document.getElementById('jfPdfPages'),image=document.getElementById('jfPdfPageImage');
  const status=document.getElementById('jfPdfPageStatus'),pdfId=jfDeskBook.id;
  const width=jfDeskPdfWidth(),key=pdfId+':'+number+':'+width;
  pages.hidden=false;
  // Preserve the previous readable frame; never blank the book while turning.
  const hasFrame=!image.hidden&&image.dataset.objectUrl&&jfDeskPdfVisibleBook===pdfId;
  status.hidden=false;status.textContent='第 '+(number+1)+' 页正在载入…';
  status.classList.toggle('jfPdfPageStatusOverlay',!!hasFrame);
  if(!hasFrame)image.hidden=true;
  let url=null;
  try{
    const warm=jfDeskPdfWarm.get(key);
    if(warm){url=warm.url||await warm.promise;jfDeskPdfWarm.delete(key);}
    if(!url)url=await jfDeskPdfFetch(pdfId,number,width,controller.signal);
    if(token!==jfDeskPdfRenderEpoch||jfDeskBook?.id!==pdfId){URL.revokeObjectURL(url);return;}
    // Decode first: a PNG object URL existing does not mean pixels are ready.
    const decoded=new Image();decoded.src=url;
    await decoded.decode();
    if(token!==jfDeskPdfRenderEpoch||jfDeskBook?.id!==pdfId){URL.revokeObjectURL(url);return;}
    const prev=image.dataset.objectUrl;
    image.src=url;image.dataset.objectUrl=url;image.style.width=width+'px';image.hidden=false;
    jfDeskPdfVisibleBook=pdfId;jfDeskPdfVisiblePage=number;
    if(prev&&prev!==url)URL.revokeObjectURL(prev);
    status.hidden=true;status.classList.remove('jfPdfPageStatusOverlay');
    jfDeskChapter=number;jfReadCenter.scrollTop=0;
    const chooser=document.getElementById('jfReadChapters');chooser.value=String(number);
    document.getElementById('jfReadPrev').disabled=number===0;
    document.getElementById('jfReadNext').disabled=number===jfDeskPdfInfo.pages-1;
    const percent=Math.round((number+1)/jfDeskPdfInfo.pages*100);
    document.getElementById('jfReadProgress').textContent=(number+1)+' / '+jfDeskPdfInfo.pages;
    document.getElementById('jfReadProgressFill').style.width=percent+'%';
    document.getElementById('jfPdfZoomLabel').textContent=Math.round(jfDeskPdfZoom*100)+'%';
    jfDeskMutate({action:'progress',bookId:pdfId,chapter:number,ratio:0,total:jfDeskPdfInfo.pages}).catch(e=>jfDeskMessage('PDF 阅读进度未保存：'+e.message,true));
    jfDeskPdfWarmAdjacent(pdfId,number,width);
  }catch(error){
    if(url)URL.revokeObjectURL(url);
    if(token!==jfDeskPdfRenderEpoch||error.name==='AbortError')return;
    // Even if a previous page is visible, never strand the reader on an
    // unrenderable page. Native preview is a read-only last resort.
    jfDeskPdfNativeFallback(pdfId,error.message);
  }
}
function jfDeskPdfScale(next){
  const wasSpread=jfDeskPdfZoom<.5,wasWidth=jfDeskPdfWidth();
  jfDeskPdfZoom=Math.max(.25,Math.min(2.8,next));
  if(!(jfDeskBook&&jfDeskOutline?.nativePdf&&jfDeskPdfInfo))return;
  // In the two-page range, 44vw may already be the width floor. Zooming
  // 45% -> 35% then changes neither the bitmaps nor the layout: don't
  // force ten unnecessary expensive PDF page re-renders.
  if(wasSpread===(jfDeskPdfZoom<.5)&&wasWidth===jfDeskPdfWidth()){
    document.getElementById('jfPdfZoomLabel').textContent=Math.round(jfDeskPdfZoom*100)+'%';
    return;
  }
  jfPdfJsResize();
}
document.getElementById('jfPdfZoomOut').addEventListener('click',()=>jfDeskPdfScale(jfDeskPdfZoom-.15));
document.getElementById('jfPdfZoomIn').addEventListener('click',()=>jfDeskPdfScale(jfDeskPdfZoom+.15));
document.getElementById('jfPdfFit').addEventListener('click',()=>jfDeskPdfScale(1));
async function jfDeskOpenReader(bookId,chapter,relay=null){
  jfDeskLocation('');
  window.jfWebReading?.opening(bookId);
  window.JFEpubSelection?.reset?.();
  jfDeskPdfClear();jfDeskPdfInfo=null;jfDeskPdfZoom=1;
  jfReadRawText='';jfReadRawToDisplay=null;jfReadVisualText='';jfReadHtml='';
  document.getElementById('jfReadExcerpt').disabled=false;
  jfPdfJsMarksListClose();document.getElementById('jfPdfMarksListToggle').hidden=true;
  const epoch=++jfDeskEpoch;
  jfDeskSession++;
  jfDeskFlowReset();
  jfDeskInflight.clear();
  jfBooksHideDetail();
  jfDeskSyncImmersive(false);
  // A previous popover must not remain open when another book is loaded.
  document.getElementById('jfReadTypographyPanel').hidden=true;
  document.getElementById('jfReadTypographyToggle').setAttribute('aria-expanded','false');
  jfDeskRestoring=true;
  jfReadCenter.classList.add('jf-reading-opening');
  jfReader.hidden=false;
  // The shelf is still mounted behind the reader. Its close path re-renders
  // the tiles and observes only the covers that are visible again.
  jfPdfJsResetCovers();
  jfReadText.textContent='正在打开这本书…';
  jfReadText.hidden=false;document.getElementById('jfReadPdf').hidden=true;document.getElementById('jfPdfPages').hidden=true;document.getElementById('jfReadError').hidden=true;
  document.getElementById('jfReadTitle').textContent='正在载入';
  jfDeskOutline=null;jfDeskBook=null;
  try{
    const outline=await jfDeskApi('outline?id='+encodeURIComponent(bookId));
    if(epoch!==jfDeskEpoch)return;
    jfDeskOutline=outline;jfDeskBook=outline.book;
    // PDF will expose its toggle once pages are ready. EPUB/TXT can
    // immediately reuse the shared annotation index.
    document.getElementById('jfPdfMarksListToggle').hidden=!!outline.nativePdf;
    if(!outline.nativePdf){
      await jfDeskEnsureBookFonts();
      if(epoch!==jfDeskEpoch)return;
    }
    jfDeskPaperNotes.clear();window.JFEpubPaperToc?.close();
    document.getElementById('jfReadTitle').textContent=outline.book.title;
    const format=document.getElementById('jfReadFormat');
    format.removeAttribute('title');
    format.textContent=outline.format+' / JUST FUN';
    jfReader.classList.toggle('jfWebBook',!!outline.book.webUrl);
    if(outline.book.webUrl)window.jfWebReading?.header(format,outline.book);
    const select=document.getElementById('jfReadChapters');select.replaceChildren();
    for(let i=0;i<outline.chapters.length;i++){const option=document.createElement('option');option.value=String(i);option.textContent=outline.chapters[i].title;select.append(option);}
    // A saved paper-book position belongs to the paper-book layout. Do not
    // interpret its chapter-local page offset as a continuous scrollTop.
    const savedMode=jfDeskWorkspace.progress[bookId]?.mode;
    jfDeskPaged=outline.format==='EPUB'&&savedMode==='paged';
    if(relay)jfDeskPaged=['EPUB','TXT'].includes(outline.format)&&relay.mode==='paged';
    jfReader.classList.toggle('paged',jfDeskPaged);
    jfDeskSyncTypographyControls();
    window.JFEpubPaperToc?.sync();
    jfReader.classList.toggle('paper',jfDeskPaged||jfDeskPrefs.theme==='paper');
    // Restore the selected old-paper skin whenever a book is reopened. The
    // paged/flow switch must not suppress its persistent textured state.
    window.JFPaperTextures?.syncButton();
    const pagedButton=document.getElementById('jfReadPaged');
    if(pagedButton){
      pagedButton.setAttribute('aria-pressed',String(jfDeskPaged));
      pagedButton.classList.toggle('active',jfDeskPaged);
    }
    // Discard page references from the previous book before measuring this one.
    ++jfDeskPageGen;++jfDeskCensusToken;
    jfDeskPages=[];jfDeskPageIndex=0;jfDeskPagesSig='';
    jfDeskVerifiedFolios=[];jfDeskMountedFromStart=false;
    jfDeskChapterPages.clear();jfDeskChapterPageCounts.clear();
    if(jfDeskPaged){
      const view=document.getElementById('jfPageView');
      view.style.setProperty('--jf-read-font',jfDeskFont+'px');
      view.style.setProperty('--jf-read-family',jfReadFamilyMap[jfDeskPrefs.family]||jfReadFamilyMap.serif);
    }
    jfReader.classList.toggle('jfPdfMode',!!outline.nativePdf);
    jfDeskPageButtons();
    // EPUB's in-selection toolbar already provides Add to Notes.
    // Do not expose an inert duplicate quote glyph beside the mark index.
    jfReader.classList.toggle('jfEpubMode',outline.format==='EPUB');
    if(outline.nativePdf){
      jfReadText.hidden=true;
      const saved=jfDeskWorkspace.progress[bookId];
      // Both desk cards and tablet handoffs restore before PDF.js creates
      // page elements or chooses the resolution of the first scan.
      if(relay){
        jfDeskPdfZoom=relay.zoom||1;
        jfPdfJsState.night=relay.night===true;
        jfPdfJsState.sharp=relay.sharp?1:0;
        document.getElementById('jfPdfNight').setAttribute('aria-pressed',String(jfPdfJsState.night));
        document.getElementById('jfPdfSharpen').setAttribute('aria-pressed',String(!!jfPdfJsState.sharp));
      }
      try{
        // Use version-matched PDF.js in the SAME browser on Windows, Linux and macOS.
        // Never treat OS Poppler/PowerShell rasterization as the primary reader.
        const pdfInfo=await jfPdfJsOpen(bookId);
        if(epoch!==jfDeskEpoch)return;
        jfDeskPdfInfo=pdfInfo;
        jfDeskOutline.chapters=Array.from({length:Math.min(pdfInfo.pages,10000)},(_,i)=>({title:'第 '+(i+1)+' 页'}));
        const select=document.getElementById('jfReadChapters');select.replaceChildren(); // PDF uses numeric jump, not a 342-item dropdown.
        document.getElementById('jfReadFormat').textContent='PDF / JUST FUN';
        document.getElementById('jfReadFooter').hidden=false;
        document.getElementById('jfPdfPages').hidden=false;
        if(relay)await jfRelaySeekPdf(relay);
        else await jfDeskShowPdfPage(Number.isInteger(chapter)?chapter:Math.min(pdfInfo.pages-1,saved?.chapter||0));
      }catch(pdfError){
        if(epoch!==jfDeskEpoch)return;
        jfPdfJsError(bookId,pdfError);
      }
      // PDF.js has positioned its page; reveal without a second scroll.
      jfDeskRestoring=false;
      jfReadCenter.classList.remove('jf-reading-opening');
    }else{
      document.getElementById('jfReadFooter').hidden=false;
      const saved=relay||jfDeskWorkspace.progress[bookId];
      // A negative or missing chapter means "resume where I left off". Only a
      // real chapter index from the UI should override the saved position.
      const explicit=Number.isInteger(chapter)&&chapter>=0;
      const start=explicit?chapter:(saved?.chapter??0);
      const ratio=explicit?0:(saved?.ratio||0);
      const savedScroll=explicit?null:(Number.isFinite(saved?.scroll)?saved.scroll:null);
      const savedAnchorY=explicit?null:(Number.isFinite(saved?.anchorY)?saved.anchorY:null);
      await jfDeskShowChapter(Math.max(0,Math.min(outline.chapters.length-1,start)),ratio,
        explicit?null:(saved?.offset??null),savedScroll,savedAnchorY,relay?.spreadStart);
    }
    // Native Space activates a focused button. Start on the book so it scrolls
    // the text instead of immediately activating Back.
    jfDeskFocusBody();
    if(document.getElementById('jfReadError').hidden)jfRememberDeskItem();
  }catch(e){if(epoch!==jfDeskEpoch)return;
    jfDeskRestoring=false;jfReadCenter.classList.remove('jf-reading-opening');
    jfReadText.hidden=true;document.getElementById('jfReadError').hidden=false;
    document.getElementById('jfReadError').textContent='打开失败：'+e.message;}
}
// ---- v7.32 continuous EPUB reading -------------------------------------------
// Chapters are appended/prepended as <section data-chapter> inside #jfReadText so
// the reader scrolls like one long document instead of paging chapter by chapter.
// Excerpt offsets stay per-chapter: the anchor is computed inside the section that
// owns the selection, which keeps the stored format compatible with older notes.
let jfDeskFlow=[],jfDeskFlowBusy=false,jfDeskBackfillBusy=false;
let jfDeskFlowCheckPending=false;
const jfDeskPaperNotes=new Map();
// While a saved position is being restored only the restore routine may prepend
// chapters. Anything else inserts content above the anchor and moves the reader.
let jfDeskRestoring=false,jfDeskRestoreTimer=0;
// Cover/blank EPUB front matter stays in the archive and continuous scroll,
// but should not be a page of the simulated paper book.
function jfDeskPaperOmittedChapter(n){
  return !!(jfDeskPaged&&jfDeskOutline?.format==='EPUB'&&jfDeskOutline.chapters?.[n]?.paperOmit);
}
function jfDeskPaperFirstReadable(n){
  if(!jfDeskPaged||jfDeskOutline?.format!=='EPUB')return n;
  const total=jfDeskOutline.chapters.length;
  while(n<total-1&&jfDeskPaperOmittedChapter(n))n++;
  return n;
}
const JF_FLOW_PREFETCH=1400;   // px from an edge that triggers the neighbouring load
const JF_FLOW_MAX=12;          // keep a bounded live window in paper mode
const JF_FLOW_AHEAD=4;         // prefetch four short EPUB sections before boundary

function jfDeskFlowReset(){
  jfDeskCachedGeometry=null;
  jfDeskDropFaces();
  clearTimeout(jfDeskCensusStartTimer);
  jfDeskFlow=[];jfDeskFlowBusy=false;jfDeskFlowCheckPending=false;
  jfDeskPublishedSections=[];
  jfDeskPrefetchTask=null;
  jfDeskForwardBusy(false);
  jfDeskBackwardGeneration++;jfDeskBackwardPending=0;jfDeskBackwardTask=null;
  jfDeskBackwardBusy(false);
  // Switching chapters/books invalidates deferred boundary turns and fetches.
  jfDeskForwardGeneration++;jfDeskForwardPending=0;jfDeskForwardTask=null;
}
function jfDeskFlowSection(n,html){
  const sec=document.createElement('section');
  sec.className='jfEpubChapter';
  sec.dataset.chapter=String(n);
  sec.innerHTML=html||'<p></p>';
  jfDeskTagSourceImages(sec,n);
  return sec;
}
function jfDeskTagSourceImages(section,chapter){
  // The overwhelming majority of prose chapters contain no images; avoid
  // walking every text node when there are no image offsets to stamp.
  if(!section.querySelector('img'))return;
  // Stable source-order identities survive cloned facing leaves, resizes and
  // the original EPUB image URL being replaced by optional plate processing.
  // Metadata only: no change to the text stream, dimensions or node ordering.
  let i=0,offset=0;
  // One linear document-order pass: the positional offset is in exactly the
  // same chapter textContent coordinate space used by saved text selections.
  const walker=document.createTreeWalker(section,
    NodeFilter.SHOW_TEXT|NodeFilter.SHOW_ELEMENT);
  let node;
  while((node=walker.nextNode())){
    if(node.nodeType===Node.TEXT_NODE){offset+=node.nodeValue.length;continue;}
    if(node.tagName!=='IMG')continue;
    node.dataset.jfEpubImageChapter=String(chapter);
    node.dataset.jfEpubImageIndex=String(i++);
    node.dataset.jfEpubImageOffset=String(offset);
  }
}
async function jfDeskFlowFetch(n){
  const data=await jfDeskApi('chapter?id='+encodeURIComponent(jfDeskBook.id)+'&chapter='+n);
  if(jfDeskPaged&&jfDeskOutline?.format==='EPUB'){
    jfDeskPaperNotes.set(n,Array.isArray(data.notes)?data.notes:[]);
    return data.paperHtml||data.html||'';
  }
  return data.html||'';
}
// One in-flight fetch per (book, chapter). Without this, two concurrent callers
// both pass the "already mounted" check before either resolves and the chapter
// is appended twice — which then paginates twice and shifts the reader.
const jfDeskInflight=new Map();
// Only downloaded XHTML is cached; displayed pages retain their own
// independent DOM. Warm nearby preceding chapters without repaginating.
const jfDeskChapterHtmlCache=new Map();
function jfDeskChapterCacheKey(bookId,session,n){
  return session+'#'+bookId+'#'+(jfDeskPaged?'paper':'flow')+'#'+n;
}
function jfDeskFlowFetchOnce(n){
  if(!jfDeskBook||!jfDeskOutline)return Promise.resolve(false);
  if(!Number.isInteger(n)||n<0||n>=jfDeskOutline.chapters.length)return Promise.resolve(false);
  const bookId=jfDeskBook.id,session=jfDeskSession;
  const key=jfDeskChapterCacheKey(bookId,session,n);
  if(jfDeskChapterHtmlCache.has(key)){
    const value=jfDeskChapterHtmlCache.get(key);
    jfDeskChapterHtmlCache.delete(key);
    jfDeskChapterHtmlCache.set(key,value);
    return Promise.resolve(value);
  }
  if(jfDeskInflight.has(key))return jfDeskInflight.get(key);
  if(jfDeskFlow.some(x=>x.n===n)){
    // A previous generation may have mounted this chapter before its
    // pagination was superseded. Reconcile unpublished source on retry.
    if(jfDeskPaged&&!jfDeskPublishedSections.includes(n))
      return jfDeskPagedLayout(true,'append').then(()=>true);
    return Promise.resolve(false);
  }
  const task=(async()=>{
    try{
      const html=await jfDeskFlowFetch(n);
      // The reading session may have been replaced while the fetch was in flight.
      if(jfDeskSession!==session||jfDeskBook?.id!==bookId)return false;
      if(jfDeskFlow.some(x=>x.n===n))return false;
      jfDeskChapterHtmlCache.set(key,html);
      while(jfDeskChapterHtmlCache.size>32)
        jfDeskChapterHtmlCache.delete(jfDeskChapterHtmlCache.keys().next().value);
      return html;
    }finally{jfDeskInflight.delete(key);}
  })();
  jfDeskInflight.set(key,task);
  return task;
}
// One append *including its page-list commit* per chapter. A fetch can be
// in flight while the reader reaches the last mounted spread: both prefetch
// and a direct next turn must await the SAME append, never race each other.
const jfDeskAppendTasks=new Map();
function jfDeskFlowAppend(n){
  if(jfDeskPaperOmittedChapter(n))return Promise.resolve(false);
  if(!jfDeskBook)return Promise.resolve(false);
  const bookId=jfDeskBook.id,session=jfDeskSession;
  const key=session+'#'+bookId+'#'+n;
  if(jfDeskAppendTasks.has(key))return jfDeskAppendTasks.get(key);
  if(jfDeskFlow.some(x=>x.n===n)){
    if(jfDeskPaged&&!jfDeskPublishedSections.includes(n))
      return jfDeskPagedLayout(true,'append').then(()=>true);
    return Promise.resolve(false);
  }
  const task=(async()=>{
    const html=await jfDeskFlowFetchOnce(n);
    if(html===false||jfDeskSession!==session||jfDeskBook?.id!==bookId)return false;
    if(jfDeskFlow.some(x=>x.n===n))return false;
    const sec=jfDeskFlowSection(n,html);
    // In-flight fetches can complete out of order. Source DOM must remain
    // in canonical chapter order even when prefetch races another request.
    const next=jfDeskFlow.findIndex(item=>item.n>n);
    if(next<0){jfReadText.append(sec);jfDeskFlow.push({n,el:sec});}
    else{jfReadText.insertBefore(sec,jfDeskFlow[next].el);
      jfDeskFlow.splice(next,0,{n,el:sec});}
    // The prior fire-and-forget call returned before pagination became visible,
    // so next() at that boundary was silently discarded.
    if(jfDeskPaged){
      // Foreground backfill has priority over speculative forward prefetch.
      // Never let the two synchronous measurement passes race to publish.
      if(jfDeskBackfillBusy&&jfDeskBackwardTask)
        await jfDeskBackwardTask.catch(()=>{});
      if(jfDeskPaged&&!jfDeskPublishedSections.includes(n))
        await jfDeskPagedLayout(true,'append');
      // A concurrent resize/census can supersede the first generation.
      // Ensure the new readable chapter actually appears in the page list.
      if(jfDeskPaged&&jfDeskSession===session&&jfDeskBook?.id===bookId&&
         !jfDeskPages.some(page=>page.some(block=>block.chapter===n))){
        await jfDeskPagedLayout(true,'append');
      }
    }
    return true;
  })();
  jfDeskAppendTasks.set(key,task);
  task.finally(()=>{if(jfDeskAppendTasks.get(key)===task)jfDeskAppendTasks.delete(key);})
    .catch(()=>{});
  return task;
}
async function jfDeskFlowPrepend(n,{keepScroll=false,fromRestore=false}={}){
  if(jfDeskRestoring&&!fromRestore)return false;
  const bookId=jfDeskBook?.id,session=jfDeskSession,epoch=jfDeskEpoch;
  if(!bookId)return false;
  if(jfDeskPaperOmittedChapter(n))return false;
  const html=await jfDeskFlowFetchOnce(n);
  if(html===false||jfDeskSession!==session||jfDeskBook?.id!==bookId)return false;
  if(fromRestore&&epoch!==jfDeskEpoch)return false;
  if(jfDeskFlow.some(x=>x.n===n))return false;
  const sec=jfDeskFlowSection(n,html);
  const before=jfReadCenter.scrollHeight,top=jfReadCenter.scrollTop;
  jfReadText.prepend(sec);
  jfDeskFlow.unshift({n,el:sec});
  // The restore routine places the reader itself; compensating here would fight it.
  if(!keepScroll)jfReadCenter.scrollTop=top+(jfReadCenter.scrollHeight-before);
  // Wait until the page list has been atomically replaced before a boundary
  // navigation uses it; the old fire-and-forget path raced the next click.
  if(jfDeskPaged&&!fromRestore){
    await jfDeskPagedLayout(true,'prepend');
    if(jfDeskSession===session&&jfDeskBook?.id===bookId&&
       jfDeskPaged&&!jfDeskPublishedSections.includes(n))
      await jfDeskPagedLayout(true,'prepend');
  }
  return jfDeskSession===session&&jfDeskBook?.id===bookId;
}
function jfDeskFlowTrim(){
  while(jfDeskFlow.length>JF_FLOW_MAX){
    const box=jfReadCenter.getBoundingClientRect();
    const first=jfDeskFlow[0],last=jfDeskFlow[jfDeskFlow.length-1];
    const farTop=first.el.getBoundingClientRect().bottom<box.top-JF_FLOW_PREFETCH*2;
    const farBottom=last.el.getBoundingClientRect().top>box.bottom+JF_FLOW_PREFETCH*2;
    if(farTop&&farBottom){const item=jfDeskFlow.shift();item.el.remove();}
    else break;
  }
}
function jfDeskFlowVisible(){
  const box=jfReadCenter.getBoundingClientRect();
  for(const item of jfDeskFlow){
    const r=item.el.getBoundingClientRect();
    // Empty sections (cover leaves, placeholders) report bottom>top too and used
    // to be reported as "the visible chapter", which wrote progress against the
    // wrong chapter and made every restore land somewhere else.
    if(r.height<1)continue;
    if(r.bottom>box.top+1)return {item,r,box};
  }
  return null;
}
async function jfDeskShowChapterFlow(number,ratio=0,offset=null,scroll=null,anchorY=null,spreadStart=null){
  number=jfDeskPaperFirstReadable(number);
  const epoch=++jfDeskEpoch;
  const bookId=jfDeskBook.id;
  jfDeskRestoring=true;
  clearTimeout(jfDeskRestoreTimer);
  jfReadCenter.classList.add('jf-reading-opening');
  jfDeskFlowReset();
  jfReadText.replaceChildren();
  jfReadText.hidden=false;
  jfReadText.classList.remove('jfTxtProse');
  jfDeskChapter=number;
  jfReadRawToDisplay=null;
  jfReadHtml='';
  const first=jfDeskFlowSection(number,'<p class="jfEpubPending">正在载入…</p>');
  jfReadText.append(first);
  jfDeskFlow.push({n:number,el:first});
  const alive=()=>epoch===jfDeskEpoch&&jfDeskBook?.id===bookId&&!jfReader.hidden;
  const finish=()=>{
    if(!alive())return;
    jfDeskRestoring=false;
    jfReadCenter.classList.remove('jf-reading-opening');
    jfDeskProgressSignature='';
    jfDeskUpdateProgress();
    // pageRendered() ran while restoring; paint only after the book is ready.
    window.JFEpubSelection?.restoreReady?.();
  };
  try{
    const html=await jfDeskFlowFetch(number);
    if(!alive())return;
    first.innerHTML=html||'<p></p>';
    jfDeskTagSourceImages(first,number);
  }catch(e){
    if(!alive())return;
    first.innerHTML='<p class="jfEpubPending">章节无法打开：'+String(e.message||e)+'</p>';
    finish();
    return;
  }
  jfReadRawText=first.textContent;
  jfReadVisualText=jfReadRawText;
  jfReadText.classList.add('jfReadHtml');
  if(typeof jfDeskChapterPages!=='undefined')jfDeskChapterPages.delete(number);
  for(const id of ['jfReadPrev','jfReadNext'])document.getElementById(id).disabled=false;
  document.getElementById('jfReadChapters').value=String(number);
  // Keep the first paint hidden; awaiting the frame also means callers cannot
  // inadvertently remove the opening guard before placement is complete.
  await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
  if(!alive())return;
  if(jfDeskPaged){
    // Rebuild a surface spread's bounded chapter prefix before the one layout.
    // A missing neighbour must never prevent opening the target chapter.
    if(Number.isSafeInteger(spreadStart)&&spreadStart>=0&&number-spreadStart<JF_FLOW_MAX){
      for(let n=number-1;n>=spreadStart;n--){
        if(jfDeskPaperOmittedChapter(n))continue;
        const loaded=await jfDeskFlowPrepend(n,{keepScroll:true,fromRestore:true}).catch(()=>false);
        if(!alive())return;
        if(!loaded)break;
      }
    }
    await jfDeskPagedLayout(false,'restore');
    if(!alive())return;
    const valid=Number.isSafeInteger(offset)&&offset>=0;
    jfDeskPageIndex=jfDeskPageForAnchor(jfDeskPages,number,
      valid?offset:Math.round(Math.max(0,ratio)*Math.max(1,first.textContent.length)),
      jfDeskPagedGeometry().two?2:1);
    jfDeskPagedRender();
    jfReadCenter.scrollTo({top:0,behavior:'instant'});
    finish();
  }else{
    // A trailing short chapter needs following content for its last paragraph
    // to be scrollable to the top. Mount one neighbour before measuring.
    if(number+1<jfDeskOutline.chapters.length){
      await jfDeskFlowAppend(number+1);
      if(!alive())return;
    }
    try{
      if(document.fonts?.ready){
        await Promise.race([document.fonts.ready,new Promise(resolve=>setTimeout(resolve,350))]);
      }
    }catch{}
    if(!alive())return;
    const valid=Number.isSafeInteger(offset)&&offset>=0;
    const targetY=Number.isFinite(anchorY)?Math.max(-200,Math.min(500,anchorY)):16;
    const place=()=>{
      if(!alive())return;
      const box=jfReadCenter.getBoundingClientRect();
      const range=valid?jfDeskRangeAtOffset(first,offset):null;
      const rect=range?.getClientRects()?.[0]||null;
      const section=first.getBoundingClientRect();
      // Anchor text first; ratio is a fallback for old progress records,
      // scrollTop a last-resort fallback when neither anchor nor ratio exists.
      const absoluteTop=rect
        ?jfDeskRestoreScrollTarget(jfReadCenter.scrollTop,rect.top,box.top,targetY)
        :Number.isFinite(ratio)
          ?jfDeskRestoreScrollTarget(jfReadCenter.scrollTop,section.top,box.top,
             -Math.max(0,Math.min(1,ratio))*section.height)
          :Math.max(0,scroll||0);
      jfReadCenter.scrollTo({top:absoluteTop,behavior:'instant'});
    };
    place();
    finish();
    // A late image decode can change paragraph geometry. Correct the anchor
    // only if the user has not started their own scrolling in the meantime.
    let interrupted=false;
    const interrupt=()=>{interrupted=true;};
    // Keyboard navigation is handled on document, so listening only on the
    // scrolling element would miss it and snap back over a user's keypress.
    for(const type of ['wheel','touchstart','pointerdown','keydown'])
      window.addEventListener(type,interrupt,{passive:true,capture:true});
    const release=()=>{
      for(const type of ['wheel','touchstart','pointerdown','keydown'])
        window.removeEventListener(type,interrupt,true);
    };
    const reassert=()=>{
      if(!alive()||interrupted)return;
      place();
    };
    setTimeout(reassert,200);
    setTimeout(reassert,650);
    setTimeout(()=>{reassert();release();},1200);
  }
  // Prefetch happens only after the initial anchor has been placed.
  (async()=>{
    for(let i=1;i<=JF_FLOW_AHEAD;i++){
      const n=number+i;
      if(!alive()||n>=jfDeskOutline.chapters.length)break;
      await jfDeskFlowAppend(n);
    }
  })().catch(()=>{});
  if(jfDeskPaged)jfDeskPrefetchPreviousHtml();
}
async function jfDeskFlowOnScroll(){
  if(jfReader.hidden||jfDeskRestoring||jfDeskPaged||!jfDeskFlow.length)return;
  // No more scroll events are guaranteed once the viewport hits an edge.
  // Coalesce input during a fetch and check the actual position on completion.
  if(jfDeskFlowBusy){jfDeskFlowCheckPending=true;return;}
  const total=jfDeskOutline?.chapters.length||0;
  if(!total)return;
  const c=jfReadCenter;
  const nearBottom=c.scrollTop+c.clientHeight>c.scrollHeight-JF_FLOW_PREFETCH;
  const nearTop=c.scrollTop<JF_FLOW_PREFETCH;
  if(!nearTop&&!nearBottom)return;
  // Track the highest/lowest mounted chapter, not array ends: prefetch may still
  // be settling and the two must never disagree about which chapter comes next.
  let maxN=-1,minN=Infinity;
  for(const item of jfDeskFlow){if(item.n>maxN)maxN=item.n;if(item.n<minN)minN=item.n;}
  const forward=nearBottom&&maxN<total-1;
  if(!forward&&!(nearTop&&minN>0))return;
  const epoch=jfDeskEpoch;
  jfDeskFlowBusy=true;
  let loaded=false;
  try{
    loaded=await (forward?jfDeskFlowAppend(maxN+1):jfDeskFlowPrepend(minN-1));
  }catch(error){
    if(epoch===jfDeskEpoch)jfDeskMessage('章节加载失败：'+error.message,true);
  }
  if(epoch!==jfDeskEpoch)return;
  jfDeskFlowBusy=false;
  const checkAgain=jfDeskFlowCheckPending;
  jfDeskFlowCheckPending=false;
  if(checkAgain||(loaded&&forward&&c.scrollHeight-c.clientHeight-c.scrollTop<=1))
    jfDeskFlowOnScroll();
}
async function jfDeskShowChapter(number,ratio=0,offset=null,scroll=null,anchorY=null,spreadStart=null){
  if(jfDeskOutline?.nativePdf)return jfDeskShowPdfPage(number);
  if(!jfDeskBook||!jfDeskOutline||number<0||number>=jfDeskOutline.chapters.length)return;
  number=jfDeskPaperFirstReadable(number);
  // EPUB always uses the normal chapter-window flow; TXT has its own prose
  // branch. The retired screenshot mode no longer redirects EPUB reads.
  if(jfDeskOutline.format==='EPUB')return jfDeskShowChapterFlow(number,ratio,offset,scroll,anchorY,spreadStart);
  const epoch=++jfDeskEpoch;
  try{
    const data=await jfDeskApi('chapter?id='+encodeURIComponent(jfDeskBook.id)+'&chapter='+number);
    if(epoch!==jfDeskEpoch)return;
    jfDeskChapter=number;jfReadText.hidden=false;
    jfReadRawText=data.text;
    // EPUB ships a sanitized fragment; text remains the anchor/progress baseline.
    jfReadHtml=data.html||'';
    if(jfDeskOutline.format==='TXT'){
      const flowing=jfTxtSmartReflow(data.text);
      jfReadVisualText=flowing.text;jfReadRawToDisplay=flowing.rawToDisplay;
    }else{jfReadVisualText=data.text;jfReadRawToDisplay=null;}
    jfReadRenderChapterContent();
    jfReadText.classList.toggle('jfTxtProse',jfDeskOutline.format==='TXT');
    document.getElementById('jfPdfMarksListToggle').hidden=false;
    if(!document.getElementById('jfPdfMarksList').hidden)jfPdfJsMarksListRender();
    const chapterSelect=document.getElementById('jfReadChapters');chapterSelect.value=String(number);
    document.getElementById('jfReadPrev').disabled=number===0;
    document.getElementById('jfReadNext').disabled=number===jfDeskOutline.chapters.length-1;
    jfReadCenter.scrollTo({top:0,behavior:'instant'});
    // v7.90 regression repair: TXT deliberately uses this non-flow branch.
    // When switched to paper mode it MUST perform pagination before the mode
    // switch checks for available pages; otherwise it always rolls back.
    if(jfDeskPaged){
      await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
      if(epoch!==jfDeskEpoch)return;
      await jfDeskPagedLayout(false,'restore');
      if(epoch!==jfDeskEpoch)return;
      jfDeskPageIndex=jfDeskPageForAnchor(jfDeskPages,number,
        Number.isSafeInteger(offset)&&offset>=0?offset:
          Math.round(Math.max(0,Math.min(1,ratio))*String(jfReadRawText||'').length),
        jfDeskPagedGeometry().two?2:1);
      if(jfDeskPages.length)jfDeskPagedRender();
      jfReadCenter.scrollTo({top:0,behavior:'instant'});
      jfDeskRestoring=false;jfReadCenter.classList.remove('jf-reading-opening');
      jfDeskProgressSignature='';jfDeskUpdateProgress();
    }else{
      await new Promise(resolve=>requestAnimationFrame(resolve));
      if(epoch!==jfDeskEpoch)return;
      // TXT handoff carries the visible character in the reflowed text. A
      // different screen width can put that character on a different line.
      const rect=Number.isFinite(anchorY)?jfDeskRangeAtOffset(jfReadText,offset)?.getClientRects()[0]:null;
      const top=rect?jfDeskRestoreScrollTarget(jfReadCenter.scrollTop,rect.top,
        jfReadCenter.getBoundingClientRect().top,anchorY):
        Math.max(0,jfReadCenter.scrollHeight-jfReadCenter.clientHeight)*ratio;
      jfReadCenter.scrollTo({top,behavior:'instant'});
      jfDeskRestoring=false;jfReadCenter.classList.remove('jf-reading-opening');
      jfDeskProgressSignature='';jfDeskUpdateProgress();
    }
  }catch(e){if(epoch!==jfDeskEpoch)return;
    jfDeskRestoring=false;jfReadCenter.classList.remove('jf-reading-opening');
    jfReadText.textContent='章节无法打开：'+e.message;}
}
// One definition of "where the reader is", used by both the progress saver and
// the close handler. They previously computed ratio differently — chapter-local
// vs whole-document — so the stored value meant two things and restore landed
// somewhere else entirely.
// Character offset of the first visible line inside a section. A ratio drifts
// whenever an image finishes loading and the chapter changes height; a text
// offset does not, so it is stored too and preferred on restore.
// Locate a character offset inside a section and return a collapsed range there.
function jfDeskRangeAtOffset(root,offset){
  if(!Number.isInteger(offset)||offset<0)return null;
  const walker=document.createTreeWalker(root,NodeFilter.SHOW_TEXT);
  let seen=0,node;
  while((node=walker.nextNode())){
    const len=node.nodeValue?node.nodeValue.length:0;
    if(seen+len>=offset){
      const range=document.createRange();
      const at=Math.max(0,Math.min(len,offset-seen));
      range.setStart(node,at);range.setEnd(node,at);
      return range;
    }
    seen+=len;
  }
  return null;
}
// Opening the desk reads the visible line before showModal(). When closing
// the old book under that dialog a hit test can only see the backdrop.
// Never reuse a position after scrolling, reloading a chapter or changing books.
const jfDeskVisibleCarets=new WeakMap();
function jfDeskCaretInSection(section,viewportTop){
  if(window.jfSurface?.isOpen?.()){
    const saved=jfDeskVisibleCarets.get(section);
    if(saved?.epoch===jfDeskEpoch&&saved.scroll===jfReadCenter.scrollTop)return saved.caret;
  }
  try{
    const box=section.getBoundingClientRect();
    const x=box.left+Math.min(80,Math.max(16,(box.width||200)*.12));
    for(const dy of [5,20,42,68]){
      const y=Math.min(viewportTop+dy,jfReadCenter.getBoundingClientRect().bottom-3);
      const range=document.caretRangeFromPoint(Math.round(x),Math.round(y));
      if(!range||!section.contains(range.startContainer))continue;
      const prefix=document.createRange();
      prefix.selectNodeContents(section);
      prefix.setEnd(range.startContainer,range.startOffset);
      const rect=range.getClientRects()?.[0];
      const caret={offset:prefix.toString().length,
        anchorY:rect?Math.round(rect.top-viewportTop):Math.round(y-viewportTop)};
      jfDeskVisibleCarets.set(section,{epoch:jfDeskEpoch,scroll:jfReadCenter.scrollTop,caret});
      return caret;
    }
  }catch{}
  return null;
}
function jfDeskRestoreScrollTarget(currentTop,anchorTop,viewportTop,anchorY){
  return Math.max(0,Math.round(currentTop+(anchorTop-viewportTop)-anchorY));
}
function jfDeskCurrentPosition(){
  // Printed-book pages are a separate rendering surface. The scroll container
  // is stationary at zero and is NOT a representation of the visible page.
  if(jfDeskPaged&&jfDeskPages.length){
    const first=jfDeskPages[jfDeskPageIndex]?.[0];
    if(first){
      const chapter=first.chapter;
      const offset=Number.isSafeInteger(first.offset)?first.offset:0;
      const source=jfDeskFlow.find(x=>x.n===chapter)?.el;
      const length=Math.max(1,source?.textContent?.length||1);
      const ratio=first.comic?
        first.comicIndex/Math.max(1,first.comicTotal):
        Math.max(0,Math.min(1,offset/length));
      return {chapter,ratio,offset,anchorY:null,scroll:null,mode:'paged'};
    }
  }
  let chapter=jfDeskChapter,ratio=0,offset=null,anchorY=null;
  if(jfDeskFlow.length){
    const visible=jfDeskFlowVisible();
    if(visible){
      chapter=visible.item.n;
      ratio=Math.max(0,Math.min(1,(visible.box.top-visible.r.top)/Math.max(1,visible.r.height)));
      const caret=jfDeskCaretInSection(visible.item.el,visible.box.top);
      offset=caret?.offset??null;anchorY=caret?.anchorY??null;
    }
  }else{
    const max=Math.max(0,jfReadCenter.scrollHeight-jfReadCenter.clientHeight);
    ratio=max?Math.min(1,jfReadCenter.scrollTop/max):0;
  }
  return {chapter,ratio,offset,anchorY,scroll:Math.round(jfReadCenter.scrollTop),mode:'flow'};
}
function jfDeskUpdateProgress(){
  if(!jfDeskBook||!jfDeskOutline||jfDeskOutline.nativePdf||jfReader.hidden||jfDeskRestoring)return;
  const here=jfDeskCurrentPosition();
  const chapter=here.chapter,ratio=here.ratio;
  if(jfDeskPaged){
    // v7.107: the footer, paper pile and book-wide page position must use one
    // committed progress snapshot. jfDeskPageIndex/jfDeskPages.length is only
    // the mounted window and can reverse when chapters are prefetched/trimmed.
    const shown=jfDeskPages[jfDeskPageIndex];
    const stack=jfDeskStackState;
    const sameSpread=!!(stack&&shown&&stack.bookId===jfDeskBook.id&&
      stack.session===jfDeskSession&&stack.layout===jfDeskPagesSig&&
      stack.page===shown);
    const pct=sameSpread?stack.progress:
      Math.max(0,Math.min(100,Math.round(
        (chapter+ratio)/Math.max(1,jfDeskOutline.chapters.length)*100)));
    document.getElementById('jfReadProgress').textContent=pct+'%';
    document.getElementById('jfReadProgressFill').style.width=pct+'%';
  }else{
    jfDeskChapter=chapter;
    const chooser=document.getElementById('jfReadChapters');
    if(chooser&&chooser.selectedIndex!==chapter){
      chooser.selectedIndex=chapter;
      jfDeskLocation(chooser.selectedOptions[0]?.textContent||'');
    }
    const pct=Math.round((chapter+ratio)/jfDeskOutline.chapters.length*100);
    document.getElementById('jfReadProgress').textContent=pct+'%';
    document.getElementById('jfReadProgressFill').style.width=pct+'%';
  }
  const sig=jfDeskBook.id+':'+here.mode+':'+chapter+':'+
    (here.offset===null?'r'+Math.round(ratio*1000):'o'+Math.floor(here.offset/12))+
    ':s'+Math.floor((here.scroll||0)/24);
  if(sig===jfDeskProgressSignature)return;
  jfDeskProgressSignature=sig;
  clearTimeout(jfDeskProgressTimer);
  const bookId=jfDeskBook.id,total=jfDeskOutline.chapters.length,session=jfDeskSession;
  jfDeskProgressTimer=setTimeout(()=>{
    if(jfDeskRestoring||jfReader.hidden||jfDeskSession!==session||jfDeskBook?.id!==bookId)return;
    jfDeskMutate({action:'progress',bookId,chapter,ratio,
      offset:here.offset,anchorY:here.anchorY,scroll:here.scroll,
      mode:here.mode,total}).catch(e=>jfDeskMessage(e.message,true));
  },900);
}
async function jfDeskCloseReader(){
  if(jfReader.hidden)return await jfDeskCloseNotes();
  // Never leave during a mode transition: its per-book setting must be durable.
  if(jfDeskPagedSwitchPromise){
    try{await jfDeskPagedSwitchPromise;}
    catch{return false;} // keep the book open when a mode write fails
  }
  // Never leave the reader if a note is not durably saved.
  if(!await jfDeskCloseNotes())return false;
  clearTimeout(jfDeskProgressTimer);
  const book=jfDeskBook;
  if(book&&jfDeskOutline?.nativePdf&&jfPdfJsState.doc){
    try{await jfPdfJsFlushProgress();}
    catch(e){jfDeskMessage('PDF 进度未保存：'+e.message,true);return false;}
  }else if(book&&!jfDeskOutline?.nativePdf&&!jfDeskRestoring){
    const here=jfDeskCurrentPosition();
    try{await jfDeskMutate({action:'progress',bookId:book.id,chapter:here.chapter,ratio:here.ratio,
      offset:here.offset,anchorY:here.anchorY,scroll:here.scroll,
      mode:here.mode,total:jfDeskOutline.chapters.length});}
    catch(e){jfDeskMessage('阅读位置未保存：'+e.message,true);return false;}
  }
  jfRememberDeskItem();
  window.jfWebReading?.closed();
  jfDeskRestoring=false;jfReadCenter.classList.remove('jf-reading-opening');
  window.JFEpubSelection?.reset?.();
  window.JFEpubPaperToc?.close();
  jfDeskSyncImmersive(false);
  document.getElementById('jfReadTypographyPanel').hidden=true;
  document.getElementById('jfReadTypographyToggle').setAttribute('aria-expanded','false');
  jfReadVisualText='';document.getElementById('jfReadExcerpt').disabled=false;jfDeskPdfClear();++jfDeskEpoch;jfReader.hidden=true;jfReader.classList.remove('jfPdfMode','jfEpubMode');jfDeskBook=null;jfDeskOutline=null;jfDeskPdfInfo=null;
  document.getElementById('jfPdfPages').hidden=true;
  document.getElementById('jfReadPdf').removeAttribute('src');
  if(document.body.classList.contains('jfNotesMode'))jfDeskOpenNotes();
  if(jfShelfPage&&book)void jfShelfLoadReferences().catch(()=>{});
  jfBooksRender();
  if(jfShelfPage&&jfBooksFolder==='网页收藏'&&jfWebState.value==='unread')void jfBooksLoad(false,true);
  // Rendering the shelf replaces the original trigger. Resolve its new copy
  // after the modal focus guard has released the shelf.
  if(book&&jfNotesPanel.hidden&&!window.jfSurface?.isOpen?.())requestAnimationFrame(()=>{
    if(!jfReader.hidden||!jfNotesPanel.hidden||
       (document.activeElement!==document.body&&!jfReader.contains(document.activeElement)))return;
    document.querySelector('[data-jf-book-rank="'+CSS.escape(book.id)+'"] .jfBookTile')?.focus({preventScroll:true});
  });
  return true;
}
function jfDeskOpenNotes(){
  jfNotesPanel.hidden=false;
  jfDeskRenderNotes();
  requestAnimationFrame(jfNoteSplitInit);
}
async function jfDeskCloseNotes(){
  clearTimeout(jfDeskSaveTimer);
  if(!await jfDeskSaveEditor())return false;
  if(!document.body.classList.contains('jfNotesMode')){
    const returnFocus=!jfReader.hidden&&jfNotesPanel.contains(document.activeElement);
    jfNotesPanel.hidden=true;
    if(returnFocus)document.getElementById('jfReadNotes').focus({preventScroll:true});
  }
  return true;
}
// Keep the standalone notes list and PDF excerpt destination chooser in sync.
// Old empty "新笔记" placeholders stay on disk, but are not selectable notes.
function jfDeskVisibleNotes(){
  return (jfDeskWorkspace.notes||[])
    .filter(n=>!(n.title==='新笔记'&&!n.content?.trim()&&!n.excerpt&&!n.quotes?.length))
    .sort((a,b)=>b.updatedAt-a.updatedAt);
}
function jfDeskRenderNotes(){
  const list=document.getElementById('jfDeskNoteList');
  const focused=list.contains(document.activeElement)?document.activeElement.dataset.noteId:null;
  list.replaceChildren();
  const q=document.getElementById('jfDeskSearchNotes').value.trim().toLocaleLowerCase();
  const notes=jfDeskVisibleNotes()
    .filter(n=>!q||(n.title+' '+n.content+' '+(n.excerpt||'')+' '+(n.quotes||[]).map(ref=>{
      const src=ref.webSource;
      return src?[ref.text,src.title,src.section,src.url,src.author,src.date].join(' '):ref.text;
    }).join(' ')).toLocaleLowerCase().includes(q));
  for(const n of notes){
    const el=document.createElement('button');el.type='button';el.className='jfDeskNoteItem'+(n.id===jfDeskActiveNote?' active':'');
    el.dataset.noteId=n.id;
    if(n.id===jfDeskActiveNote)el.setAttribute('aria-current','true');
    const title=document.createElement('strong');title.textContent=n.title||'无标题';
    const meta=document.createElement('small');
    const quotes=jfDeskQuotesFor(n),images=quotes.filter(q=>q.type==='image');
    const imageCount=images.length,pageCount=images.reduce((sum,q)=>sum+(q.pages?.length||1),0);
    const excerpt=quotes.find(q=>q.type!=='image'&&q.text?.trim())?.text;
    meta.textContent=(n.content.trim()||excerpt||'').slice(0,65)||
      (imageCount?('图片摘录 · '+imageCount+' 组'+(pageCount>imageCount?' / '+pageCount+' 页':'')):'尚无内容');
    el.append(title,meta);el.addEventListener('click',()=>jfDeskSelectNote(n.id));list.append(el);
    if(n.id===focused)el.focus({preventScroll:true});
  }
  document.getElementById('jfDeskNotesEmpty').hidden=notes.length>0||!!jfDeskActiveNote;
  document.getElementById('jfDeskEditor').hidden=!jfDeskActiveNote;
}
async function jfDeskSelectNote(id){
  clearTimeout(jfDeskSaveTimer);
  if(!await jfDeskSaveEditor())return;
  jfDeskDraft=null;jfDeskActiveNote=id;
  const note=jfDeskWorkspace.notes.find(n=>n.id===id);
  if(!note){jfDeskActiveNote=null;jfDeskRenderNotes();return;}
  jfDeskEditorBase=note;
  document.getElementById('jfDeskNoteTitle').value=note.title;
  document.getElementById('jfDeskNoteBody').value=note.content;
  jfDeskRenderQuotes(note);
  jfNoteSelectMode(note.format||'md');jfNoteHistoryReset();
  document.getElementById('jfDeskJump').hidden=true;
  jfDeskDirty=false;jfDeskMessage('已保存');jfDeskRenderNotes();
  jfRememberDeskItem();
}
// Legacy excerpts are displayed as quote blocks; ordinary notes are not tied to any book.
function jfDeskQuotesFor(note){
  if(Array.isArray(note.quotes) && note.quotes.length)return note.quotes;
  return note.excerpt&&note.bookId?[{text:note.excerpt,bookId:note.bookId,chapter:note.chapter||0,anchorStart:note.anchorStart??null}]:[];
}
// A note is one continuous writing stream. Each extract is a stable embedded
// object, followed by an editable prose block. Old notes migrate in memory.
function jfDeskNoteBlocks(note){
  const quotes=jfDeskQuotesFor(note),known=note.blocks;
  if(Array.isArray(known)&&known.length)return known.map(b=>({...b}));
  const result=[{kind:'text',text:String(note.content||'')}];
  quotes.forEach((_,index)=>{result.push({kind:'quote',index},{kind:'text',text:''});});
  return result;
}
function jfDeskNewTextChunk(raw=''){
  const node=document.createElement('div');node.className='jfNoteTextChunk';
  if(jfNoteMode==='rich')node.innerHTML=jfNoteMarkdownHtml(raw||'');
  else node.textContent=raw||'';
  if(!node.hasChildNodes())node.append(document.createElement('br'));
  return node;
}
function jfDeskChunkValue(node){
  if(jfNotePreviewOn && node.dataset.raw!==undefined)return node.dataset.raw;
  if(jfNoteMode==='rich')return jfNoteRichMarkdown(node);
  // A sole BR is the browser's caret placeholder, not user-created prose.
  if(node.childNodes.length===1&&node.firstChild?.tagName==='BR')return '';
  const clone=node.cloneNode(true);
  // A single contenteditable surface can create nested divs for Enter; preserve line breaks.
  for(const br of clone.querySelectorAll('br'))br.replaceWith('\n');
  for(const block of [...clone.querySelectorAll('div,p')].reverse())block.append('\n');
  // Trailing line breaks belong to prose. Stripping them made the blank line
  // immediately before a quote disappear after autosave/reopen.
  return clone.textContent||'';
}
function jfDeskEditorBlocks(){
  const root=document.getElementById('jfDeskExcerpt'),blocks=[],prose=[];
  const emit=()=>{blocks.push({kind:'text',text:prose.join('\n')});prose.length=0;};
  for(const node of root.childNodes){
    if(node.nodeType===Node.ELEMENT_NODE && node.dataset?.quoteIndex!==undefined){
      if(prose.length)emit();
      blocks.push({kind:'quote',index:Number(node.dataset.quoteIndex)});
    }else if(node.nodeType===Node.ELEMENT_NODE && node.classList.contains('jfNoteTextChunk')){
      prose.push(jfDeskChunkValue(node));
    }else if(node.nodeType===Node.TEXT_NODE && node.textContent?.trim())prose.push(node.textContent);
    else if(node.nodeType===Node.ELEMENT_NODE && node.tagName==='BR')prose.push('');
    else if(node.nodeType===Node.ELEMENT_NODE)prose.push(jfDeskChunkValue(node));
  }
  if(prose.length)emit();
  if(!blocks.length)blocks.push({kind:'text',text:''});
  document.getElementById('jfDeskNoteBody').value=blocks.filter(b=>b.kind==='text').map(b=>b.text).join('\n');
  return blocks;
}
function jfDeskClearDeleteFocus(keep=null){
  for(const card of document.querySelectorAll('#jfDeskExcerpt .jfDeskQuoteDeleteArmed')){
    if(card===keep)continue;card.classList.remove('jfDeskQuoteDeleteArmed');delete card.dataset.deleteArmed;
  }
}
function jfDeskCaretAtChunkStart(chunk){
  const sel=window.getSelection();if(!sel?.rangeCount||!sel.isCollapsed)return false;
  const r=sel.getRangeAt(0);if(!chunk.contains(r.startContainer)&&r.startContainer!==chunk)return false;
  const scan=r.cloneRange();scan.selectNodeContents(chunk);scan.setEnd(r.startContainer,r.startOffset);
  return !scan.toString().length;
}
function jfDeskCaretAtChunkEnd(chunk){
  const sel=window.getSelection();if(!sel?.rangeCount||!sel.isCollapsed)return false;
  const r=sel.getRangeAt(0);if(!chunk.contains(r.startContainer)&&r.startContainer!==chunk)return false;
  const scan=r.cloneRange();scan.selectNodeContents(chunk);scan.setStart(r.startContainer,r.startOffset);
  return !scan.toString().length;
}
function jfDeskRootCaretNeighbors(root){
  const sel=window.getSelection();if(!sel?.rangeCount||!sel.isCollapsed)return null;
  const r=sel.getRangeAt(0);if(r.startContainer!==root)return null;
  return {before:root.childNodes[r.startOffset-1]||null,after:root.childNodes[r.startOffset]||null};
}
function jfDeskMoveCaretToChunkEnd(root,chunk){
  if(!chunk)return;
  root.focus();
  const range=document.createRange();range.selectNodeContents(chunk);range.collapse(false);
  const sel=window.getSelection();sel.removeAllRanges();sel.addRange(range);
}
function jfDeskEraseTrailingBlankLine(root,chunk){
  if(jfNoteMode!=='md'||!chunk?.classList?.contains('jfNoteTextChunk'))return false;
  // Plain Markdown prose has direct text nodes. Chromium sometimes skips a
  // terminal newline and backspaces the previous ideograph instead.
  const last=chunk.lastChild;
  if(last?.nodeType!==Node.TEXT_NODE||!last.nodeValue.endsWith('\n'))return false;
  last.nodeValue=last.nodeValue.slice(0,-1);
  if(!last.nodeValue){last.remove();if(!chunk.hasChildNodes())chunk.append(document.createElement('br'));}
  jfDeskMoveCaretToChunkEnd(root,chunk);
  jfDeskScheduleEditor();jfNoteHistoryPush();
  return true;
}
function jfDeskArmQuoteDelete(card){
  jfDeskClearDeleteFocus(card);card.dataset.deleteArmed='1';card.classList.add('jfDeskQuoteDeleteArmed');
  card.focus({preventScroll:true});
}
function jfDeskDeleteQuoteBlock(card){
  if(!card?.parentElement)return;
  const root=card.parentElement,prev=card.previousElementSibling,next=card.nextElementSibling;
  card.remove();jfDeskClearDeleteFocus();
  if(prev?.classList.contains('jfNoteTextChunk')&&next?.classList.contains('jfNoteTextChunk')&&!jfDeskChunkValue(next))next.remove();
  let target=next?.isConnected?next:(prev?.isConnected?prev:null);
  if(!target||target.dataset?.quoteIndex!==undefined){target=jfDeskNewTextChunk('');root.append(target);}
  root.focus();
  const range=document.createRange();range.selectNodeContents(target);range.collapse(false);
  const sel=window.getSelection();sel.removeAllRanges();sel.addRange(range);
  jfDeskScheduleEditor();jfNoteHistoryPush();
}
function jfNoteUpdateImageCard(card){
  const q=jfNoteLiveQuotes[Number(card.dataset.quoteIndex)]||{};
  const width=Number.isInteger(q.imageWidth)?Math.max(20,Math.min(100,q.imageWidth)):100;
  const align=['left','center','right'].includes(q.imageAlign)?q.imageAlign:'left';
  // The image is sized against the *note editor*, never against its own card.
  // The card has a minimum width to fit its controls; that minimum must not
  // silently become a 60% lower limit on the image itself.
  const parent=card.parentElement;
  const available=parent?.clientWidth||card.clientWidth||620;
  const style=getComputedStyle(card);
  const inset=(parseFloat(style.paddingLeft)||0)+(parseFloat(style.paddingRight)||0);
  const imagePx=Math.max(1,Math.round(Math.max(1,available-inset)*width/100));
  card.style.setProperty('--jf-quote-width',width+'%');
  card.style.setProperty('--jf-image-render-width',imagePx+'px');
  card.style.setProperty('--jf-quote-card-width','min(100%, max('+width+'%, 360px))');
  card.dataset.imageAlign=align;
  const slider=card.querySelector('.jfNoteImageRange');if(slider)slider.value=String(width);
  const number=card.querySelector('.jfNoteImagePercent');if(number)number.textContent=width+'%';
  for(const btn of card.querySelectorAll('[data-image-align]'))btn.setAttribute('aria-pressed',String(btn.dataset.imageAlign===align));
}
function jfNoteSetImage(card,change,commit=true){
  const q=jfNoteLiveQuotes[Number(card.dataset.quoteIndex)];if(!q||q.type!=='image')return;
  Object.assign(q,change);jfNoteUpdateImageCard(card);
  jfDeskScheduleEditor();if(commit)jfNoteHistoryPush();
}
function jfNoteImageControls(card){
  const controls=document.createElement('div');controls.className='jfDeskImageControls';controls.contentEditable='false';
  const range=document.createElement('input');range.type='range';range.min='20';range.max='100';range.step='5';range.className='jfNoteImageRange';range.setAttribute('aria-label','调整本张图片宽度');
  const pct=document.createElement('span');pct.className='jfNoteImagePercent';
  controls.append(range,pct);
  // The image toolbar overlays the image; its box is intentionally fixed in
  // pixel dimensions and never participates in the card's flow layout.
  // During pointer dragging, pin the box within the image frame using
  // measured viewport coordinates. Never switch to fixed positioning: a
  // filtered ancestor changes what fixed means in Chromium.
  let dragLock=null;
  const frame=card.querySelector('.jfDeskQuoteImageFrame')||card;
  // Anchor the toolbar in the image's absolute-positioned coordinate system.
  // The notes panel uses backdrop-filter, which is a containing block for
  // position:fixed descendants. Converting to fixed using viewport coords
  // caused an immediate jump by the panel's top offset on pointerdown.
  const pinToolbar=()=>{
    if(!dragLock)return;
    const frameBox=frame.getBoundingClientRect();
    controls.style.left=(dragLock.screenLeft-frameBox.left)+'px';
    controls.style.top=(dragLock.screenTop-frameBox.top)+'px';
  };
  const paintAt=x=>{
    const {left,width}=dragLock.rangeBox;
    const ratio=Math.max(0,Math.min(1,(x-left-9)/Math.max(1,width-18)));
    const value=Math.max(20,Math.min(100,Math.round((20+ratio*80)/5)*5));
    if(Number(range.value)!==value){
      range.value=String(value);
      range.dispatchEvent(new Event('input',{bubbles:true}));
      dragLock.changed=true;
    }
    // Image alignment and scaling may move its frame. Recalculate local
    // offsets after updating the image so the toolbar stays put on screen.
    pinToolbar();
  };
  const onMove=event=>{if(dragLock)paintAt(event.clientX);};
  const finish=()=>{
    if(!dragLock)return;
    const changed=dragLock.changed;
    dragLock=null;
    controls.classList.remove('jfImageControlsDragging');
    for(const key of ['position','left','top','width','height','zIndex','margin','boxSizing'])controls.style[key]='';
    window.removeEventListener('pointermove',onMove);
    window.removeEventListener('pointerup',onRelease);
    window.removeEventListener('pointercancel',onRelease);
    window.removeEventListener('blur',onRelease);
    if(changed)range.dispatchEvent(new Event('change',{bubbles:true}));
  };
  const onRelease=()=>finish();
  range.addEventListener('pointerdown',event=>{
    if(event.button!==0||dragLock)return;
    // Do not activate Chromium's native range capture: repositioning a native
    // range mid-drag can send pointercancel and produce the exact flicker this
    // overlay is meant to prevent. Pointer X alone drives the value instead.
    event.preventDefault();event.stopPropagation();
    const rect=controls.getBoundingClientRect();
    const rangeRect=range.getBoundingClientRect();
    dragLock={
      rangeBox:{left:rangeRect.left,width:rangeRect.width},
      screenLeft:rect.left,screenTop:rect.top,changed:false
    };
    controls.classList.add('jfImageControlsDragging');
    Object.assign(controls.style,{
      position:'absolute',
      width:rect.width+'px',height:rect.height+'px',
      zIndex:'9999',margin:'0',boxSizing:'border-box'
    });
    pinToolbar();
    window.addEventListener('pointermove',onMove);
    window.addEventListener('pointerup',onRelease);
    window.addEventListener('pointercancel',onRelease);
    window.addEventListener('blur',onRelease);
    paintAt(event.clientX);
  });
  range.addEventListener('input',()=>jfNoteSetImage(card,{imageWidth:Number(range.value)},false));
  range.addEventListener('change',()=>jfNoteHistoryPush());
  for(const [align,label] of [['left','左'],['center','中'],['right','右']]){
    const btn=document.createElement('button');btn.type='button';btn.dataset.imageAlign=align;btn.textContent=label;btn.title=label+'对齐';
    btn.setAttribute('aria-label','图片'+label+'对齐');btn.addEventListener('click',()=>jfNoteSetImage(card,{imageAlign:align}));controls.append(btn);
  }
  (card.querySelector('.jfDeskQuoteImageFrame')||card).append(controls);
  jfNoteUpdateImageCard(card);
}
function jfNoteSetAllImagesWidth(width,commit=true){
  let changed=false;
  for(const card of document.querySelectorAll('#jfDeskExcerpt .jfDeskImageQuote')){
    const q=jfNoteLiveQuotes[Number(card.dataset.quoteIndex)];if(!q||q.type!=='image')continue;
    q.imageWidth=width;jfNoteUpdateImageCard(card);changed=true;
  }
  const bulk=document.getElementById('jfNoteAllImageWidth'),pct=document.getElementById('jfNoteAllImagePercent');
  if(bulk)bulk.value=String(width);
  if(pct)pct.textContent=String(width)+'%';
  if(changed){jfDeskScheduleEditor();if(commit)jfNoteHistoryPush();}
}
// v7.02 · Give all pages in one quote the same native-pixel scale.
// Older saved excerpts contain JPEGs but no PDF geometry; intrinsic widths
// are sufficient to avoid inflating a short screenshot to the full card width.
function jfNoteNormalizeGroupPages(frame){
  const sections=[...frame.querySelectorAll('.jfDeskQuotePage')];
  if(sections.length<2)return;
  const images=sections.map(section=>section.querySelector('img.jfDeskQuoteImage'));
  if(!images.every(image=>image?.complete&&image.naturalWidth>0))return;
  const reference=Math.max(...images.map(image=>image.naturalWidth));
  if(!(reference>0))return;
  for(let i=0;i<sections.length;i++){
    const ratio=Math.max(0.01,Math.min(1,images[i].naturalWidth/reference));
    sections[i].style.setProperty('--jf-group-page-width',(ratio*100).toFixed(4)+'%');
  }
}
function jfDeskRenderQuotes(note){
  const holder=document.getElementById('jfDeskExcerpt');holder.replaceChildren();
  const quotes=jfDeskQuotesFor(note),blocks=jfDeskNoteBlocks(note);
  jfNoteLiveQuotes=quotes.map(q=>({...q}));
  jfNoteMode=note.format==='rich'?'rich':'md';jfNotePreviewOn=false;
  holder.hidden=false;holder.contentEditable='true';
  const ordered=blocks[0]?.kind==='text'?blocks:[{kind:'text',text:''},...blocks];
  for(const block of ordered){
    if(block.kind==='text'){holder.append(jfDeskNewTextChunk(block.text||''));continue;}
    const index=block.index,q=quotes[index];if(!q)continue;
    const card=document.createElement('div');card.className='jfDeskQuote jfDeskFlowQuote';
    card.dataset.quoteIndex=String(index);card.contentEditable='false';card.tabIndex=0;
    card.setAttribute('role','group');card.setAttribute('aria-label','摘录块，按两次退格键删除');
    if(q.type==='image'&&/^data:image\/jpeg;base64,/.test(q.image||'')){
      card.classList.add('jfDeskImageQuote');
      const frame=document.createElement('div');frame.className='jfDeskQuoteImageFrame';
      const pages=Array.isArray(q.pages)&&q.pages.length>1?q.pages:[{chapter:q.chapter,image:q.image}];
      if(pages.length>1)frame.classList.add('jfDeskQuoteImageGroup');
      for(const part of pages){
        const section=document.createElement('div');section.className='jfDeskQuotePage';
        if(pages.length>1){const label=document.createElement('span');label.className='jfDeskQuotePageLabel';label.textContent='第 '+(part.chapter+1)+' 页';section.append(label);}
        const img=document.createElement('img');img.className='jfDeskQuoteImage';img.alt='第 '+(part.chapter+1)+' 页截图';img.loading=pages.length>1?'eager':'lazy';
        if(pages.length>1)img.addEventListener('load',()=>jfNoteNormalizeGroupPages(frame));
        img.addEventListener('click',()=>jfDeskJumpToQuote({...q,chapter:part.chapter}));section.append(img);frame.append(section);img.src=part.image;
      }
      card.append(frame);
      // data: images can decode synchronously when cached.
      if(pages.length>1)requestAnimationFrame(()=>{if(frame.isConnected)jfNoteNormalizeGroupPages(frame);});
      jfNoteImageControls(card);
      if(q.text){const caption=document.createElement('span');caption.className='jfDeskQuoteCaption';caption.textContent=q.text;card.append(caption);}
    }else{const content=document.createElement('span');content.className='jfDeskQuoteBody';content.textContent=q.text;card.append(content);}
    const source=document.createElement('div');source.className='jfDeskQuoteSource';
    const book=jfShelfLookup(q.bookId);
    const sourceText=document.createElement('span');sourceText.className='jfDeskQuoteMeta';sourceText.textContent=(book?.name||'已归档书籍')+' · '+(book?.kind==='txt'||book?.kind==='epub'?'章节 ':'第 ')+(q.chapter+1)+(book?.kind==='txt'||book?.kind==='epub'?'':' 页');
    const jump=document.createElement('button');jump.type='button';jump.className='jfDeskQuoteJump';jump.textContent='打开原书';jump.title='回到摘录位置';
    source.append(sourceText,jump);
    const target=(q.webSource||book?.webUrl)&&window.jfWebReading
      ?window.jfWebReading.citation(source,sourceText,jump,q,book):q;
    if(target)jump.addEventListener('click',()=>jfDeskJumpToQuote(target));
    else jump.remove();
    card.append(source);holder.append(card);
  }
  if(!holder.lastElementChild)holder.append(jfDeskNewTextChunk(''));
  document.getElementById('jfDeskNoteBody').value=ordered.filter(b=>b.kind==='text').map(b=>b.text).join('\n');
  jfNoteRefreshViews();
}
// Image references are self-contained note blocks; no top-level note/book binding.
function jfDeskQuoteDismiss(){
  document.getElementById('jfPdfQuoteChooser').hidden=true;
  if(jfPdfJsState.capture)jfPdfJsCaptureClear();
  jfDeskQuotePending=null;
}
function jfDeskQuoteSelect(value){
  jfDeskQuoteTarget=value;
  const input=document.getElementById('jfPdfQuoteNewTitle');input.hidden=value!=='new';
  for(const b of document.querySelectorAll('#jfPdfQuoteOptions button'))b.setAttribute('aria-pressed',String(b.dataset.noteId===value));
  if(value==='new')input.focus();
}
function jfDeskChooseQuote(quote){
  if(jfDeskSaveFailed){jfDeskMessage('阅读数据校验失败，拒绝保存摘录',true);return;}
  jfDeskQuotePending=quote;
  const list=document.getElementById('jfPdfQuoteOptions');list.replaceChildren();
  const notes=jfDeskVisibleNotes();
  const options=[{id:'new',title:'＋ 新建笔记'},...notes.map(n=>({id:n.id,title:n.title||'无标题'}))];
  for(const n of options){const b=document.createElement('button');b.type='button';b.dataset.noteId=n.id;b.textContent=n.title;b.addEventListener('click',()=>jfDeskQuoteSelect(n.id));list.append(b);}
  document.getElementById('jfPdfQuoteChooser').hidden=false;
  document.getElementById('jfPdfQuoteNewTitle').value='';
  const defaultId=notes.some(n=>n.id===jfDeskQuoteLast)?jfDeskQuoteLast:(notes[0]?.id||'new');
  jfDeskQuoteSelect(defaultId);
}
async function jfDeskQuoteCommit(){
  const quote=jfDeskQuotePending;if(!quote)return;
  const btn=document.getElementById('jfPdfQuoteCommit');btn.disabled=true;
  try{
    if(!await jfDeskSaveEditor())throw Error('当前笔记尚未成功保存');
    const note=jfDeskQuoteTarget==='new'?{
      id:jfDeskFreshId(),title:document.getElementById('jfPdfQuoteNewTitle').value.trim()||'阅读摘录',
      content:'',excerpt:'',bookId:'',chapter:0,anchorStart:null,quotes:[]
    }:jfDeskWorkspace.notes.find(n=>n.id===jfDeskQuoteTarget);
    if(!note)throw Error('目标笔记已不存在，请重新选择');
    const quotes=[...jfDeskQuotesFor(note),quote];
    const blocks=[...jfDeskNoteBlocks(note),{kind:'quote',index:quotes.length-1},{kind:'text',text:''}];
    if(quotes.length>40)throw Error('目标笔记摘录已达上限');
    let mark=null;
    const markColor=!jfDeskOutline?.nativePdf&&
      ['amber','blue','mint','rose','violet'].includes(quote.markColor)?
      quote.markColor:'amber';
    const mixedParts=Array.isArray(quote.parts)?quote.parts:null;
    const mixedMarks=mixedParts&&Array.isArray(quote.markParts)?quote.markParts:null;
    if(mixedParts){
      // Keep a single chooser, but write ordered text and picture excerpts as
      // separate blocks. Each retains its original chapter/source identity.
      quotes.pop();
      blocks.splice(blocks.length-2,2);
      for(const part of mixedParts){
        if(quotes.length>=40)throw Error('目标笔记摘录已达上限');
        quotes.push(part);
        blocks.push({kind:'quote',index:quotes.length-1});
      }
      blocks.push({kind:'text',text:''});
    }
    if(quote.type==='image'&&Number.isSafeInteger(quote.epubImageIndex))
      mark={type:'epub-image',bookId:quote.bookId,chapter:quote.chapter,
        imageIndex:quote.epubImageIndex,label:quote.text||'',color:markColor};
    else if(quote.type==='image'&&Array.isArray(quote.area)&&!quote.pages?.length)
      mark={bookId:quote.bookId,chapter:quote.chapter,type:'area',area:quote.area,
        ...(quote.segments?{segments:quote.segments}:{})};
    else if(quote.text&&Number.isSafeInteger(quote.anchorStart)){
      const sourceText=typeof quote.sourceText==='string'&&quote.sourceText?quote.sourceText:quote.text;
      mark={type:'text',text:sourceText.slice(0,5000),bookId:quote.bookId,chapter:quote.chapter,anchorStart:quote.anchorStart,length:Math.min(sourceText.length,5000),...(jfDeskOutline?.nativePdf?{}:{color:markColor})};
    }
    // Persist the new note, destination, and source highlight in one encrypted transaction.
    await jfDeskMutate({action:'note',note:{...note,quotes,blocks},
      ...(mixedMarks?.length>1?{alsoMarks:mixedMarks}:
        mark?{alsoMark:mark}:{})});
    jfDeskQuoteLast=note.id;jfDeskQuoteDismiss();
    jfDeskActiveNote=note.id;jfDeskDraft=null;jfDeskDirty=false;
    jfDeskEditorBase=jfDeskWorkspace.notes.find(n=>n.id===note.id);
    document.getElementById('jfDeskNoteTitle').value=note.title;
    document.getElementById('jfDeskNoteBody').value=note.content;
    jfDeskRenderQuotes(jfDeskEditorBase);
    jfNoteSelectMode(note.format||'md');jfNoteHistoryReset();
    jfDeskRenderNotes();if(jfPdfJsState?.doc)jfPdfJsRenderMarks();
    jfDeskMessage('摘录已保存到「'+(note.title||'无标题')+'」');
    if(quote.type==='image')jfPdfJsCaptureClear();
    getSelection()?.removeAllRanges();
  }catch(e){jfDeskMessage('摘录未保存：'+e.message,true);}
  finally{btn.disabled=false;}
}
document.getElementById('jfPdfQuoteCancel').addEventListener('click',jfDeskQuoteDismiss);
document.getElementById('jfPdfQuoteCommit').addEventListener('click',jfDeskQuoteCommit);
async function jfDeskAttachPdfImage(image,caption,bookId,chapter){
  if(jfDeskSaveFailed)throw Error('笔记尚未安全载入');
  if(!/^[a-f0-9]{16}$/.test(bookId))throw Error('截图来源已失效');
  if(!await jfDeskSaveEditor())throw Error('当前笔记未保存，已保留原内容');
  let note=jfDeskWorkspace.notes.find(n=>n.id===jfDeskActiveNote)||jfDeskDraft;
  if(!note)note={id:jfDeskFreshId(),title:'',content:'',excerpt:'',bookId:'',chapter:0,anchorStart:null,quotes:[]};
  const ref={type:'image',image,text:caption.slice(0,120),bookId,chapter,anchorStart:null};
  const quotes=[...jfDeskQuotesFor(note),ref];
  const blocks=[...jfDeskNoteBlocks(note),{kind:'quote',index:quotes.length-1},{kind:'text',text:''}];
  if(quotes.length>40)throw Error('此笔记摘录已达上限，请新建笔记');
  const item={...note,quotes,blocks,bookId:'',excerpt:'',anchorStart:null};
  try{
    await jfDeskMutate({action:'note',note:item});
  }catch(e){
    // Retain the image in the in-memory draft on save failures instead of
    // disappearing behind a closed capture dialog.
    jfDeskDraft=item;jfDeskActiveNote=item.id;jfDeskDirty=true;
    jfDeskMessage('截图未保存：'+e.message,true);jfDeskOpenNotes();jfDeskRenderQuotes(item);throw e;
  }
  jfDeskDraft=null;jfDeskActiveNote=item.id;jfDeskDirty=false;
  jfDeskEditorBase=jfDeskWorkspace.notes.find(n=>n.id===item.id);
  document.getElementById('jfDeskNoteTitle').value=item.title;
  document.getElementById('jfDeskNoteBody').value=item.content;
  jfDeskOpenNotes();jfDeskRenderQuotes(item);jfNoteSelectMode(item.format||'md');jfNoteHistoryReset();jfDeskRenderNotes();jfDeskMessage('截图已加入笔记');
}
function jfDeskFreshId(){const b=new Uint8Array(12);crypto.getRandomValues(b);return Array.from(b,x=>x.toString(16).padStart(2,'0')).join('');}
async function jfDeskCreateNote(quote='',bookId='',chapter=0,anchorStart=null){
  if(jfDeskSaveFailed){jfDeskMessage('阅读数据校验失败，已拒绝写入',true);return;}
  clearTimeout(jfDeskSaveTimer);
  if(!await jfDeskSaveEditor())return;
  jfDeskDraft={id:jfDeskFreshId(),title:'',content:'',excerpt:'',bookId:'',chapter:0,anchorStart:null,quotes:[]};
  jfDeskActiveNote=jfDeskDraft.id;
  jfDeskEditorBase=null;
  if(quote?.trim() && bookId){jfDeskDraft.quotes=[{text:quote.trim().slice(0,6000),bookId,chapter,anchorStart}];}
  document.getElementById('jfDeskNoteTitle').value='';document.getElementById('jfDeskNoteBody').value='';
  jfDeskRenderQuotes(jfDeskDraft);
  jfNoteSelectMode('md');jfNoteHistoryReset();
  document.getElementById('jfDeskJump').hidden=true;
  jfDeskDirty=!!jfDeskDraft.quotes.length;
  jfDeskOpenNotes();jfDeskRenderNotes();document.getElementById('jfDeskExcerpt').focus();
  // Draft remains only in memory until a meaningful title, body, or explicit excerpt exists.
  if(jfDeskDirty)jfDeskScheduleEditor();
}
async function jfDeskSaveEditor(){
  clearTimeout(jfDeskSaveTimer);
  // A second close/navigation must wait for the active request, even if dirty was
  // temporarily cleared while the request was in flight.
  if(jfDeskSaveInFlight){
    if(!await jfDeskSaveInFlight)return false;
    return jfDeskDirty?jfDeskSaveEditor():true;
  }
  if(!jfDeskActiveNote||!jfDeskDirty)return true;
  const base=jfDeskEditorBase?.id===jfDeskActiveNote?jfDeskEditorBase:null;
  const original=base||jfDeskDraft;
  if(!original)return false;
  const rawBlocks=jfDeskEditorBlocks(),rawQuotes=jfNoteLiveQuotes,quotes=[],blocks=[];
  for(const block of rawBlocks){
    if(block.kind==='text'){blocks.push(block);continue;}
    const quote=rawQuotes[block.index];if(quote){blocks.push({kind:'quote',index:quotes.length});quotes.push(quote);}
  }
  // Keep live quote identifiers synchronized with compacted saved order.
  const cards=[...document.querySelectorAll('#jfDeskExcerpt .jfDeskFlowQuote')];
  cards.forEach((card,i)=>{card.dataset.quoteIndex=String(i);});
  jfNoteLiveQuotes=quotes;
  const content=blocks.filter(b=>b.kind==='text'&&b.text).map(b=>b.text).join('\n');
  const note={...original,title:document.getElementById('jfDeskNoteTitle').value,content,format:jfNoteMode,quotes,blocks,...(!quotes.length?{excerpt:'',bookId:'',anchorStart:null}:{})};
  if(jfDeskDraft && !note.title.trim() && !note.content.trim() && !jfDeskQuotesFor(note).length){jfDeskDraft=null;jfDeskActiveNote=null;jfDeskDirty=false;jfDeskRenderNotes();return true;}
  if(note.content.length>100000){jfDeskMessage('正文不能超过 10 万字',true);return false;}
  const savingVersion=jfDeskEditorVersion;
  jfDeskDirty=false;jfDeskMessage('正在保存…');
  const task=(async()=>{
    try{
      let submitted;
      const updated=await jfDeskMutate({action:'note',note},remote=>{
        submitted=jfDeskMergeNote(base,note,remote);
        // Never overwrite a competing edit or resurrect a deleted note.
        if(!submitted)submitted={...note,id:jfDeskFreshId(),title:'冲突副本 · '+(note.title.trim()||'无标题')};
        return submitted;
      });
      const saved=updated.notes.find(n=>n.id===submitted.id);
      const copied=saved.id!==note.id;
      jfDeskActiveNote=saved.id;
      jfDeskEditorBase=saved;
      if(jfDeskDraft?.id===note.id)jfDeskDraft=null;
      const title=document.getElementById('jfDeskNoteTitle');
      if(title.value===note.title && submitted.title!==note.title)title.value=saved.title;
      if(submitted.blocks!==note.blocks && jfDeskNoteBodySignature(note)!==jfDeskNoteBodySignature(saved)){
        if(savingVersion===jfDeskEditorVersion){
          document.getElementById('jfDeskNoteBody').value=saved.content;
          jfDeskRenderQuotes(saved);jfNoteSelectMode(saved.format||'md');jfNoteHistoryReset();
        }else{
          // Keystrokes during the POST still refer to the old document.
          jfDeskEditorBase={...note,id:saved.id,title:saved.title};
        }
      }
      // A title typed during a merge still started from the displayed title.
      if(!copied && title.value!==saved.title && submitted.title!==note.title)
        jfDeskEditorBase={...jfDeskEditorBase,title:note.title};
      if(copied)jfDeskMessage('已另存为冲突副本');
      else if(savingVersion===jfDeskEditorVersion)jfDeskMessage('已保存');
      jfRememberDeskItem();
      jfDeskRenderNotes();return true;
    }catch(e){jfDeskDirty=true;jfDeskMessage('未保存：'+e.message,true);return false;}
  })();
  jfDeskSaveInFlight=task;
  try{return await task;}
  finally{if(jfDeskSaveInFlight===task)jfDeskSaveInFlight=null;}
}
function jfDeskScheduleEditor(){jfDeskEditorVersion++;jfDeskDirty=true;jfDeskMessage('待保存…');clearTimeout(jfDeskSaveTimer);jfDeskSaveTimer=setTimeout(jfDeskSaveEditor,800);}
async function jfDeskExcerpt(){
  if(!jfDeskBook){jfDeskMessage('请先打开一本书',true);return;}
  if(jfDeskOutline?.nativePdf)return jfPdfJsQuoteSelection();
  if(window.JFEpubSelection?.quote?.())return;
  const sel=getSelection(),text=sel?.toString().trim()||'';
  if(!text||!jfReadText.contains(sel.anchorNode)||!jfReadText.contains(sel.focusNode)){
    jfDeskMessage('请先选中正文，再点击摘录',true);return;
  }
  const range=sel.getRangeAt(0),offset=document.createRange();
  // Continuous mode: the anchor is computed against the section that owns the
  // selection, so the stored offset stays chapter-local and old notes still resolve.
  const anchorEl=(sel.anchorNode&&(sel.anchorNode.nodeType===1?sel.anchorNode:sel.anchorNode.parentElement))?.closest?.('[data-chapter]')||null;
  const scope=anchorEl||jfReadText;
  const chapter=anchorEl?Number(anchorEl.dataset.chapter):jfDeskChapter;
  offset.selectNodeContents(scope);offset.setEnd(range.startContainer,range.startOffset);
  const leading=sel.toString().length-sel.toString().trimStart().length;
  jfDeskChooseQuote({text:text.slice(0,6000),bookId:jfDeskBook.id,chapter,anchorStart:offset.toString().length+leading});
}
async function jfDeskJumpToQuote(quote){
  if(!quote?.bookId)return;
  if(!await jfDeskCloseNotes())return;
  const web=!!(quote.webSource||jfShelfLookup(quote.bookId)?.webUrl);
  if(web&&!jfReader.hidden&&jfDeskBook?.id!==quote.bookId&&!await jfDeskCloseReader())return;
  if(web&&quote.type!=='image'&&Number.isSafeInteger(quote.anchorStart)){
    // Place the correct printed leaf. In flow mode, late image loads also
    // restore this quote rather than scrolling back to the chapter heading.
    const mode=jfDeskWorkspace.progress[quote.bookId]?.mode||'flow';
    // The first text offset can also be the end of a preceding empty
    // node. Measure inside the first character and keep the EPUB highlight,
    // without splitting block elements to insert a transient marker.
    const offset=quote.anchorStart+(mode==='flow'&&quote.text?1:0);
    await jfDeskOpenReader(quote.bookId,undefined,{mode,chapter:quote.chapter,offset,anchorY:96});
    return;
  }else await jfDeskOpenReader(quote.bookId,quote.chapter);
  if(jfDeskBook?.id!==quote.bookId)return;
  if(quote.type==='image'&&Number.isSafeInteger(quote.epubImageIndex)){
    window.JFEpubSelection?.jumpImage?.({bookId:quote.bookId,chapter:quote.chapter,
      imageIndex:quote.epubImageIndex});
    return;
  }
  if(!quote.text)return;
  if(jfDeskOutline?.nativePdf){jfPdfJsJumpToQuote(quote);return;}
  const targetChapter=Number.isSafeInteger(quote.chapter)?quote.chapter:jfDeskChapter;
  const owner=jfDeskFlow.find(x=>x.n===targetChapter)?.el||null;
  const scope=owner||jfReadText;
  const full=scope.textContent;
  let i=Number.isSafeInteger(quote.anchorStart)&&quote.anchorStart>=0&&full.slice(quote.anchorStart,quote.anchorStart+quote.text.length)===quote.text?quote.anchorStart:-1;
  // Legacy quotes used source-text offsets. Map those through the visual TXT
  // reflow rather than losing the link when a soft source newline disappears.
  if(i<0&&jfReadRawToDisplay&&Number.isSafeInteger(quote.anchorStart)&&quote.anchorStart>=0&&
     jfReadRawText.slice(quote.anchorStart,quote.anchorStart+quote.text.length)===quote.text){
    i=jfReadRawToDisplay[quote.anchorStart];
  }
  if(i<0)i=full.indexOf(quote.text);
  if(i<0&&jfDeskOutline?.format==='TXT')i=full.indexOf(jfTxtSmartReflow(quote.text).text);
  if(i<0)i=full.indexOf(quote.text.slice(0,30));
  if(i<0)return;
  // Restore any transient marker first, then map the text offset onto real nodes.
  // Multi-chapter sections mean the hit can span several text nodes.
  scope.querySelectorAll('mark.jfReadCitation').forEach(m=>m.replaceWith(...m.childNodes));
  const point=(root,at)=>{
    const walker=document.createTreeWalker(root,NodeFilter.SHOW_TEXT);
    let acc=0,node;
    while((node=walker.nextNode())){
      const len=node.nodeValue.length;
      if(acc+len>=at)return {node,offset:Math.max(0,at-acc)};
      acc+=len;
    }
    return null;
  };
  const start=point(scope,i),end=point(scope,i+Math.min(quote.text.length,80));
  if(!start||!end)return;
  const range=document.createRange();range.setStart(start.node,start.offset);range.setEnd(end.node,end.offset);
  const marker=document.createElement('mark');marker.className='jfReadCitation';marker.style.cssText='background:#8ad9bd72;color:inherit;border-radius:3px';
  try{const fragment=range.extractContents();marker.appendChild(fragment);range.insertNode(marker);marker.scrollIntoView({block:'center',behavior:'smooth'});}catch{}
}
document.getElementById('jfDeskNotesOpen').addEventListener('click',jfDeskOpenNotes);
document.getElementById('jfDeskNotesClose').addEventListener('click',jfDeskCloseNotes);
document.getElementById('jfDeskNewNote').addEventListener('click',()=>jfDeskCreateNote());
document.getElementById('jfDeskSearchNotes').addEventListener('input',jfDeskRenderNotes);
document.getElementById('jfDeskNoteTitle').addEventListener('input',()=>{if(jfNoteIsComposing)return;jfDeskScheduleEditor();jfNoteHistoryPush();});
document.getElementById('jfDeskNoteTitle').addEventListener('keydown',jfNoteHistoryKeydown);
const jfUnifiedNote=document.getElementById('jfDeskExcerpt');
jfUnifiedNote.addEventListener('input',()=>{if(jfNoteIsComposing)return;jfDeskClearDeleteFocus();jfDeskScheduleEditor();jfNoteHistoryPush();});
for(const input of [jfUnifiedNote,document.getElementById('jfDeskNoteTitle')]){
  input.addEventListener('compositionstart',()=>{jfNoteIsComposing=true;});
  input.addEventListener('compositionend',()=>{
    jfNoteIsComposing=false;
    // Wait until the browser has committed the final characters to the DOM.
    requestAnimationFrame(()=>{if(!jfNoteIsComposing){jfDeskScheduleEditor();jfNoteHistoryPush();}});
  });
}
document.getElementById('jfNoteImagesNight').addEventListener('click',()=>jfNoteSetImageNight(!jfNoteImagesNight));
jfNoteSetImageNight(jfNoteImagesNight);
jfUnifiedNote.addEventListener('paste',e=>{
  if(!jfUnifiedNote.isContentEditable)return;
  e.preventDefault();document.execCommand('insertText',false,e.clipboardData?.getData('text/plain')||'');
});
jfUnifiedNote.addEventListener('focusout',e=>{
  if(!jfUnifiedNote.contains(e.relatedTarget)&&jfDeskDirty)jfDeskSaveEditor();
});
jfUnifiedNote.addEventListener('click',e=>{
  const card=e.target.closest('.jfDeskFlowQuote');
  if(!card)jfDeskClearDeleteFocus();
  else if(!e.target.closest('button,img,a'))card.focus();
});
jfUnifiedNote.addEventListener('keydown',e=>{
  if(jfNoteHistoryKeydown(e))return;
  if(e.target!==jfUnifiedNote && e.target.closest('button,input,select,a'))return;
  if(e.key==='Escape'){jfDeskClearDeleteFocus();return;}
  if(e.key!=='Backspace'&&e.key!=='Delete'||e.ctrlKey||e.metaKey||e.altKey)return;
  const selection=window.getSelection();
  if(selection&&!selection.isCollapsed)return; // Browser selection is checked by beforeinput below.
  const anchor=selection?.anchorNode;
  const chunk=(anchor?.nodeType===Node.ELEMENT_NODE?anchor:anchor?.parentElement)?.closest?.('.jfNoteTextChunk');
  const neighbors=jfDeskRootCaretNeighbors(jfUnifiedNote);
  let card=e.target.closest('.jfDeskFlowQuote');
  if(!card&&e.key==='Backspace'){
    // The caret can sit *before* a noneditable quote as a root child offset.
    // Native Chromium Backspace at that position deletes the quote outright.
    // Route it into the preceding prose (including its blank lines) instead.
    if(neighbors?.after?.classList?.contains('jfDeskFlowQuote')){
      e.preventDefault();e.stopPropagation();
      const prev=neighbors.before;
      if(prev?.classList?.contains('jfNoteTextChunk')){
        if(!jfDeskChunkValue(prev)){
          // A separate empty prose block before a quote is removable as text;
          // never let native Backspace cross the noneditable quote boundary.
          const before=prev.previousElementSibling;
          prev.remove();
          jfDeskMoveCaretToChunkEnd(jfUnifiedNote,before?.classList?.contains('jfNoteTextChunk')?before:jfUnifiedNote);
          jfDeskScheduleEditor();
        }else{
          jfDeskMoveCaretToChunkEnd(jfUnifiedNote,prev);
          if(!jfDeskEraseTrailingBlankLine(jfUnifiedNote,prev))document.execCommand('delete');
        }
      }
      return;
    }
    if(neighbors?.before?.classList?.contains('jfDeskFlowQuote'))card=neighbors.before;
    if(!card&&chunk&&jfDeskCaretAtChunkEnd(chunk)&&jfDeskEraseTrailingBlankLine(jfUnifiedNote,chunk)){
      e.preventDefault();e.stopPropagation();return;
    }
    if(!card&&chunk&&jfDeskCaretAtChunkStart(chunk)){
      const prev=chunk.previousElementSibling;
      if(prev?.classList.contains('jfDeskFlowQuote'))card=prev;
      else if(!jfDeskChunkValue(chunk)&&prev?.classList.contains('jfNoteTextChunk')){
        e.preventDefault();chunk.remove();jfDeskScheduleEditor();jfDeskMoveCaretToChunkEnd(jfUnifiedNote,prev);return;
      }
    }
  }
  if(!card&&e.key==='Delete'){
    if(neighbors?.after?.classList?.contains('jfDeskFlowQuote'))card=neighbors.after;
    else if(chunk&&jfDeskCaretAtChunkEnd(chunk)&&chunk.nextElementSibling?.classList?.contains('jfDeskFlowQuote'))card=chunk.nextElementSibling;
  }
  if(!card)return;
  e.preventDefault();e.stopPropagation();
  if(card.dataset.deleteArmed==='1')jfDeskDeleteQuoteBlock(card);else jfDeskArmQuoteDelete(card);
});
// Guard the browser's native deletion path as well: contenteditable=false
// alone does not stop a selected card from being removed by input events.
jfUnifiedNote.addEventListener('beforeinput',e=>{
  if(!e.inputType?.startsWith('delete'))return;
  const sel=window.getSelection();if(!sel?.rangeCount)return;
  const range=sel.getRangeAt(0);
  if(sel.isCollapsed){
    const around=jfDeskRootCaretNeighbors(jfUnifiedNote);
    const card=e.inputType.includes('Backward')?around?.before:around?.after;
    if(card?.classList?.contains('jfDeskFlowQuote')){
      e.preventDefault();jfDeskArmQuoteDelete(card);
    }
    return;
  }
  const cards=[...jfUnifiedNote.querySelectorAll('.jfDeskFlowQuote')];
  const card=cards.find(el=>{try{return range.intersectsNode(el);}catch{return false;}});
  if(card){e.preventDefault();jfDeskArmQuoteDelete(card);}
});
document.getElementById('jfDeskJump').addEventListener('click',()=>{}); // Reference navigation lives on each excerpt.
document.getElementById('jfDeskDeleteNote').addEventListener('click',async()=>{
  if(!jfDeskActiveNote||!window.confirm('删除这条笔记？源书籍不会受到影响。'))return;
  const id=jfDeskActiveNote;
  // A failed delete must never discard edits that have not been saved first.
  if(!await jfDeskSaveEditor()||id!==jfDeskActiveNote)return;
  try{await jfDeskMutate({action:'delete-note',id});jfDeskActiveNote=null;jfDeskRenderNotes();jfDeskMessage('已删除');}
  catch(e){jfDeskMessage(e.message,true);}
});
document.getElementById('jfReadBack').addEventListener('click',jfDeskCloseReader);
function jfDeskStepChapter(delta){
  // Footer chevrons are physical page turns in paper mode. Routing them
  // through chapter navigation restarted the reader, applied the hidden
  // opening state and produced seconds of blank paper on every click.
  if(jfDeskPaged&&!jfDeskOutline?.nativePdf)return jfDeskPageTurn(delta);
  if(jfDeskFlow.length){
    const vis=jfDeskFlowVisible();
    const current=vis?vis.item.n:jfDeskChapter;
    const target=current+delta;
    if(target<0||target>=jfDeskOutline.chapters.length)return;
    const mounted=jfDeskFlow.find(x=>x.n===target);
    if(mounted){jfDeskChapter=target;mounted.el.scrollIntoView({block:'start',behavior:'smooth'});}
    else jfDeskShowChapter(target,0);
    return;
  }
  jfDeskShowChapter(jfDeskChapter+delta);
}
document.getElementById('jfReadPrev').addEventListener('click',()=>jfDeskStepChapter(-1));
document.getElementById('jfReadNext').addEventListener('click',()=>jfDeskStepChapter(1));
document.getElementById('jfReadChapters').addEventListener('change',e=>{jfDeskFlowReset();jfDeskShowChapter(Number(e.target.value));});
document.getElementById('jfReadSmaller').addEventListener('click',()=>jfDeskSetPref({font:Math.max(13,jfDeskFont-2)}));
document.getElementById('jfReadLarger').addEventListener('click',()=>jfDeskSetPref({font:Math.min(28,jfDeskFont+2)}));
document.getElementById('jfReadTypographyToggle').addEventListener('click',()=>{
  jfDeskSyncTypographyControls();
  const panel=document.getElementById('jfReadTypographyPanel');panel.hidden=!panel.hidden;
  document.getElementById('jfReadTypographyToggle').setAttribute('aria-expanded',String(!panel.hidden));
});
document.addEventListener('pointerdown',event=>{
  const panel=document.getElementById('jfReadTypographyPanel');
  if(!panel.hidden&&!panel.contains(event.target)&&!document.getElementById('jfReadTypographyToggle').contains(event.target)){
    panel.hidden=true;document.getElementById('jfReadTypographyToggle').setAttribute('aria-expanded','false');
  }
});
document.getElementById('jfReadFamily').addEventListener('change',e=>jfDeskSetPref({family:e.target.value}));
document.getElementById('jfReadSide').addEventListener('input',e=>{
  // Guard synthetic/programmatic events too; disabled HTML inputs already
  // reject pointer and keyboard edits in normal interaction.
  if(jfDeskPaged){jfDeskSyncTypographyControls();return;}
  jfReadText.style.setProperty('--jf-read-side',e.target.value+'px');
  document.getElementById('jfReadSideValue').textContent=e.target.value+'px';
});
document.getElementById('jfReadSide').addEventListener('change',e=>{
  if(jfDeskPaged){jfDeskSyncTypographyControls();return;}
  jfDeskSetPref({side:Number(e.target.value)});
});
// ---- v7.32 paged (paper book) mode -----------------------------------------
// Opt-in only. The continuous reader stays the default; this mode lays the text
// out as viewport-height columns and turns pages by scrolling one column at a
// time, so there is never vertical scrolling.
let jfDeskPaged=false,jfDeskPageIndex=0,jfDeskPagedSwitchPromise=null;

// A wide window shows a two-page spread; a narrow one shows a single page.
// The turn step is therefore the whole visible spread, not one column.
function jfDeskPagedCols(){return (jfReadCenter.clientWidth||0)>=1120?2:1;}
function jfDeskPagedMetrics(){
  const gap=parseFloat(jfReadText.style.getPropertyValue('--jf-page-gap'))||52;
  const cols=jfDeskPagedCols();
  let w=parseFloat(jfReadText.style.getPropertyValue('--jf-page-w'))||0;
  // Measure the real column instead of trusting the estimate. Padding, borders
  // or a changed font metric shift the column width, and a wrong step makes the
  // view land between two spreads (a third column leaks in at the edge).
  const probe=jfReadText.querySelector('p,div,section,h1,h2,h3,li,blockquote');
  const rect=probe&&probe.getClientRects()[0];
  if(rect&&rect.width>40)w=Math.round(rect.width);
  return {w,gap,cols,step:(w+gap)*cols};
}
function jfDeskPagedTotal(){
  const {step}=jfDeskPagedMetrics();
  if(!step)return 1;
  return Math.max(1,Math.ceil(jfReadCenter.scrollWidth/step-0.02));
}
// ---- v7.33 measured paper book --------------------------------------------
// Pages are real containers sized by the viewport; the engine places blocks by
// their rendered height. There is no CSS-column stepping, so a page can never
// end mid-line and content can never straddle the fold.
let jfDeskPages=[],jfMeasureHost=null,jfCensusMeasureHost=null;
// Published section IDs describe the pages currently on screen, not just
// network-fetched sections. This guards the append-only fast path.
let jfDeskPublishedSections=[];

let jfDeskCachedGeometry=null;
function jfDeskPagedGeometry(){
  const cw=jfReadCenter.clientWidth||800,ch=jfReadCenter.clientHeight||600;
  const two=cw>=1000;
  const side=34,gap=20;
  const pageW=Math.max(260,Math.floor(two?(cw-side*2-gap)/2:Math.min(780,cw-side*2)));
  const pageH=Math.max(240,ch-28);
  const padX=Math.max(20,Math.round(pageW*(pageW>520?0.085:0.062)));
  const padY=Math.max(18,Math.round(pageH*0.055));
  return {two,pageW,pageH,padX,padY,innerW:pageW-padX*2,innerH:pageH-padY*2};
}
function jfDeskMeasureHost(geo,role='foreground'){
  // Background full-book folio counting cannot overwrite the foreground probe
  // after a concurrent await. Separate hosts also keep scoped CSS identical.
  const census=role==='census';
  let host=census?jfCensusMeasureHost:jfMeasureHost;
  if(!host){
    host=document.createElement('div');
    host.className='jfPageMeasure jfSheetBody';
    document.getElementById('jfPageView').appendChild(host);
    if(census)jfCensusMeasureHost=host;
    else jfMeasureHost=host;
  }
  host.style.width=geo.innerW+'px';
  host.style.height='auto';
  host.style.padding='0';
  return host;
}
// Every layout gets a generation number. Work that finishes after a newer
// layout started is discarded rather than publishing a stale page list.
let jfDeskPageGen=0;

// Images must be decoded before they are measured: a not-yet-decoded <img>
// reports its placeholder height, pagination is computed on a lie, and the page
// is published with a clipped picture.
async function jfDeskPrepareImages(roots=null){
  await jfDeskEnsureBookFonts();
  try{ if(document.fonts&&document.fonts.ready)await document.fonts.ready; }catch{}
  const targets=roots||[jfReadText];
  // v7.126: scanned image chapters require no DOM height measurement.
  // Load only the opening two pictures; the tiny decoded-image cache warms
  // adjacent physical leaves later. Avoid waiting on 30+ illustrations.
  const imgs=targets.flatMap(root=>{
    const all=Array.from(root.querySelectorAll?.('img')||[]);
    if(jfDeskPaged&&window.JFComicPages?.candidate({el:root})){
      for(const img of all.slice(2))img.loading='lazy';
      return all.slice(0,2);
    }
    return all;
  });
  if(!imgs.length)return;
  await Promise.all(imgs.map(img=>{
    if(img.complete&&img.naturalWidth>0)return null;
    if(img.loading==='lazy')img.loading='eager';
    return new Promise(resolve=>{
      let settled=false;
      const done=()=>{if(!settled){settled=true;resolve();}};
      img.addEventListener('load',done,{once:true});
      img.addEventListener('error',done,{once:true});
      setTimeout(done,2500);
    });
  }));
}

// Page metadata indexed by chapter. In paper mode adjacent XHTML chapters
// share a continuous physical leaf: these maps hold page ownership, not
// independently paginated chapter results. Never reuse per-chapter page counts
// as exact physical folios when a previous chapter can share the same leaf.
const jfDeskChapterPages=new Map();
let jfDeskPagesSig='';

// Book-wide pagination statistics.
//
// jfDeskPages only contains the chapters that happen to be mounted, so its
// length is NOT the book's page count. Thickness and folio numbers must come
// from a book-wide model: per-chapter page counts, filled as chapters are
// paginated, plus an explicit "exact" flag that stays false until every chapter
// has been measured under the current layout signature.
const jfDeskChapterPageCounts=new Map();   // pages owned by each physical folio's first chapter
// v7.118: only full-book measured physical starts may certify exact folios.
// The mounted XHTML window can begin inside a physical leaf: never infer its
// page numbers from independently numbered chapters.
let jfDeskCensusStartTimer=0;
let jfDeskVerifiedFolios=[];
let jfDeskMountedFromStart=false;
function jfDeskPhysicalFolioKey(){
  return 'jf-reader-physical-v7118:'+String(jfDeskBook?.id||'');
}
function jfDeskLoadPhysicalFolios(){
  try{
    const data=JSON.parse(localStorage.getItem(jfDeskPhysicalFolioKey())||'null');
    if(data?.version!==jfDeskFolioCacheRevision||data.layout!==jfDeskPagesSig||
       data.chapters!==jfDeskOutline?.chapters?.length||!Array.isArray(data.starts)||
       !data.starts.length||data.starts.length>100000||!jfDeskChapterPageCounts.size)return 0;
    const count=Array.from(jfDeskChapterPageCounts.values()).reduce((a,b)=>a+b,0);
    if(count!==data.starts.length||jfDeskChapterPageCounts.size!==data.chapters)return 0;
    let previousChapter=-1,previousOffset=-1;
    const starts=[];
    for(const row of data.starts){
      if(!Array.isArray(row)||row.length!==2||!Number.isSafeInteger(row[0])||
         !Number.isSafeInteger(row[1])||row[0]<0||row[0]>=data.chapters||row[1]<0||
         row[0]<previousChapter||(row[0]===previousChapter&&row[1]<previousOffset))
        return 0;
      starts.push({chapter:row[0],offset:row[1]});
      previousChapter=row[0];previousOffset=row[1];
    }
    jfDeskVerifiedFolios=starts;
    return starts.length;
  }catch{return 0;}
}
function jfDeskSavePhysicalFolios(){
  if(!jfDeskVerifiedFolios.length||!jfDeskBookPages.exact)return;
  try{
    localStorage.setItem(jfDeskPhysicalFolioKey(),JSON.stringify({
      version:jfDeskFolioCacheRevision,layout:jfDeskPagesSig,
      chapters:jfDeskOutline.chapters.length,
      starts:jfDeskVerifiedFolios.map(x=>[x.chapter,x.offset])
    }));
  }catch{} // Book-length metadata is an optional cache.
}
function jfDeskExactPhysicalFolio(page,mountedIndex){
  const first=page?.[0];
  if(!first)return null;
  if(jfDeskMountedFromStart)return mountedIndex+1;
  const offset=first.offset||0;
  const index=jfDeskVerifiedFolios.findIndex(x=>x.chapter===first.chapter&&x.offset===offset);
  return index<0?null:index+1;
}
let jfDeskBookPages={total:0,exact:false,known:0,chapters:0};

function jfDeskRecountBookPages(){
  const totalChapters=(jfDeskOutline&&jfDeskOutline.chapters)?jfDeskOutline.chapters.length:0;
  let known=0,sum=0;
  for(let n=0;n<totalChapters;n++){
    const count=jfDeskPaperOmittedChapter(n)?0:jfDeskChapterPageCounts.get(n);
    if(typeof count==='number'){known++;sum+=count;}
  }
  const exact=totalChapters>0&&known===totalChapters;
  // When some chapters are unmeasured, extrapolate from the average of the ones
  // we know. It is labelled "estimated" everywhere, never presented as exact.
  const average=known?sum/known:0;
  const total=exact?sum:Math.round(average*totalChapters);
  jfDeskBookPages={total,exact,known,chapters:totalChapters};
  jfDeskSaveFolioCounts();
  return jfDeskBookPages;
}
// Pages that precede a chapter, or null when an earlier chapter is still unknown.
function jfDeskPagesBefore(chapter){
  let sum=0;
  for(let n=0;n<chapter;n++){
    const count=jfDeskPaperOmittedChapter(n)?0:jfDeskChapterPageCounts.get(n);
    if(typeof count!=='number')return null;
    sum+=count;
  }
  return sum;
}
// v7.111: folios are never guessed. A prefix of measured chapters makes a
// physical page number exact even if later chapters are not yet counted.
// Cache only verified page COUNTS, not rendered DOM, position or book content.
// Book identity + layout signature include font, paper dimensions and renderer
// revision; a stale/different font or viewport must never supply folios.
const jfDeskFolioCacheRevision='v7.126.0';
function jfDeskFolioCacheKey(){
  return 'jf-reader-folios-v7111:'+String(jfDeskBook?.id||'');
}
function jfDeskLoadFolioCounts(){
  try{
    const cached=JSON.parse(localStorage.getItem(jfDeskFolioCacheKey())||'null');
    if(cached?.version!==jfDeskFolioCacheRevision||
       cached.layout!==jfDeskPagesSig||
       cached.chapters!==jfDeskOutline?.chapters?.length||
       !Array.isArray(cached.counts))return 0;
    let loaded=0;
    for(const [n,count] of cached.counts){
      if(!Number.isSafeInteger(n)||n<0||n>=cached.chapters||
         !Number.isSafeInteger(count)||count<0||count>100000)continue;
      jfDeskChapterPageCounts.set(n,count);
      loaded++;
    }
    return loaded;
  }catch{return 0;}
}
function jfDeskSaveFolioCounts(){
  if(!jfDeskBook||!jfDeskPagesSig)return;
  try{
    localStorage.setItem(jfDeskFolioCacheKey(),JSON.stringify({
      version:jfDeskFolioCacheRevision,layout:jfDeskPagesSig,
      chapters:jfDeskOutline.chapters.length,
      counts:Array.from(jfDeskChapterPageCounts.entries())
        .filter(([n,count])=>Number.isSafeInteger(n)&&n>=0&&
          Number.isSafeInteger(count)&&count>=0&&count<=100000)
    }));
  }catch{} // Storage may be disabled; counting remains correct in memory.
}
// Stable semantic reading fraction: source-text anchor inside the current
// chapter, not measured page counts, a mounted window or a stale max(%).
// The footer and paper-pile preview use exactly this same value. Physical
// page numbers are exact separately, and can arrive asynchronously.
function jfDeskStableReadingProgress(chapter,offset){
  const first=jfDeskPaperFirstReadable(0);
  const chapters=Math.max(1,(jfDeskOutline?.chapters?.length||1)-first);
  const source=jfDeskFlow.find(sec=>sec.n===chapter)?.el;
  const length=Math.max(1,source?.textContent?.length||1);
  const current=jfDeskPages[jfDeskPageIndex]?.[0];
  const ratio=current?.comic&&current.chapter===chapter?
    current.comicIndex/Math.max(1,current.comicTotal):
    source&&Number.isSafeInteger(offset)?
      Math.max(0,Math.min(1,offset/length)):0;
  return Math.max(0,Math.min(1,(chapter-first+ratio)/chapters));
}

// Background census: paginate the chapters that are not mounted, so the book's
// page count becomes exact. It only records counts (no DOM is kept), runs one
// chapter at a time, and yields through requestIdleCallback so reading and page
// turns are never blocked.
let jfDeskCensusToken=0;
let jfDeskCensusRunning=false;
// Book-wide counting requires synchronous DOM measurement. Never start another
// chapter while the user is actively turning pages.
let jfDeskLastPageTurn=Date.now();
async function jfDeskWaitReadingIdle(token,minQuiet=2200){
  while(Date.now()-jfDeskLastPageTurn<minQuiet){
    if(token!==jfDeskCensusToken)return false;
    await new Promise(resolve=>setTimeout(resolve,160));
  }
  return token===jfDeskCensusToken;
}

async function jfDeskWaitImages(root){
  const imgs=Array.prototype.slice.call(root.querySelectorAll('img'));
  if(!imgs.length)return;
  // Force decode up front: a lazy image reports zero height, and a chapter
  // measured that way paginates into more pages than it really needs.
  await Promise.all(imgs.map(img=>{
    img.loading='eager';
    if(img.decode)img.decode().catch(()=>{});
    if(img.complete&&img.naturalWidth>0)return null;
    return new Promise(resolve=>{
      let done=false;
      const settle=()=>{if(!done){done=true;resolve();}};
      img.addEventListener('load',settle,{once:true});
      img.addEventListener('error',settle,{once:true});
      setTimeout(settle,3000);
    });
  }));
}

function jfDeskIdle(){
  // A timeout on requestIdleCallback forces expensive synchronous pagination
  // during busy frames. Background counting must wait for actual idle slices.
  return new Promise(resolve=>{
    if(window.requestIdleCallback){
      const ready=deadline=>{
        if(deadline.timeRemaining()>=12)resolve();
        else requestIdleCallback(ready);
      };
      requestIdleCallback(ready);
    }else setTimeout(resolve,90);
  });
}

// v7.118 · Full-book physical census with a carried final page. A new EPUB
// chapter extends the unfinished leaf rather than forcing a new leaf. Commit
// only completed leaves; the last leaf is revisited with the next chapter.
// This uses the *same* DOM blocks/measurements as visible pagination.
async function jfDeskMeasureBook(geo){
  if(jfDeskCensusRunning||jfDeskVerifiedFolios.length||!jfDeskBook||
     !jfDeskOutline||jfDeskOutline.format!=='EPUB')return;
  const total=jfDeskOutline.chapters.length;
  if(!total||!window.JFPageEngine)return;
  const token=++jfDeskCensusToken,bookId=jfDeskBook.id,session=jfDeskSession;
  const signature=jfDeskPagesSig;
  jfDeskCensusRunning=true;
  try{
    await jfDeskEnsureBookFonts();
    if(token!==jfDeskCensusToken||jfDeskSession!==session||
       signature!==jfDeskLayoutSignature(geo))return;
    const host=jfDeskMeasureHost(geo,'census'),budget=Math.max(120,geo.innerH);
    const counts=new Map(Array.from({length:total},(_,n)=>[n,0]));
    const starts=[];
    let carry=[];
    const publish=page=>{
      if(!page?.length)return;
      const first=page[0],owner=first.chapter;
      if(!Number.isSafeInteger(owner)||owner<0||owner>=total)throw Error('Invalid folio owner');
      starts.push({chapter:owner,offset:first.offset||0});
      counts.set(owner,counts.get(owner)+1);
    };
    for(let n=0;n<total;n++){
      if(token!==jfDeskCensusToken||jfDeskSession!==session||
         jfDeskBook?.id!==bookId||signature!==jfDeskPagesSig)return;
      if(jfDeskPaperOmittedChapter(n))continue;
      await jfDeskIdle();
      if(!await jfDeskWaitReadingIdle(token,3500))return;
      let html;
      try{html=await jfDeskFlowFetch(n);}catch(error){
        console.warn('[JustFun] 物理页计数遇到章节读取失败',n,error);return;
      }
      const holder=document.createElement('div');
      holder.className='jfSheetBody';
      holder.style.cssText='position:absolute;left:-99999px;top:0;width:'+geo.innerW+'px;padding:0;height:auto';
      document.getElementById('jfPageView').appendChild(holder);
      try{
        const section=jfDeskFlowSection(n,html||'<p></p>');
        holder.appendChild(section);
        // Full-book folio counting only needs one leaf per scanned manga page.
        // Never eagerly fetch/decode hundreds of scans merely to count them.
        const comicBlocks=window.JFComicPages?.fromSection({n,el:section});
        if(!comicBlocks)await jfDeskWaitImages(holder);
        if(token!==jfDeskCensusToken||jfDeskSession!==session||
           jfDeskBook?.id!==bookId||signature!==jfDeskPagesSig)return;
        const blocks=comicBlocks||jfDeskBlocksFor({n,el:section});
        // Yield between small groups of blocks, not merely between chapters.
        // A big XHTML chapter must never monopolize the reader's main thread.
        for(let at=0;at<blocks.length;at+=6){
          if(token!==jfDeskCensusToken||jfDeskSession!==session||
             jfDeskBook?.id!==bookId||signature!==jfDeskPagesSig)return;
          await jfDeskIdle();
          if(!await jfDeskWaitReadingIdle(token,3500))return;
          const measured=window.JFPageEngine.paginate(
            carry.concat(blocks.slice(at,at+6)),budget,host);
          // Only the final leaf can merge with the next slice/chapter.
          for(let i=0;i<measured.length-1;i++)publish(measured[i]);
          carry=measured.length?measured[measured.length-1]:[];
          host.replaceChildren();
        }
      }finally{holder.remove();}
    }
    publish(carry);
    if(token!==jfDeskCensusToken||jfDeskSession!==session||
       jfDeskBook?.id!==bookId||signature!==jfDeskPagesSig)return;
    // Atomic metadata publication. Background measurement NEVER replaces
    // mounted page objects or moves the reader's current anchor.
    jfDeskChapterPageCounts.clear();
    for(const [chapter,count] of counts)jfDeskChapterPageCounts.set(chapter,count);
    jfDeskVerifiedFolios=starts;
    jfDeskRecountBookPages();
    jfDeskSavePhysicalFolios();
    // A book-wide folio census is metadata, not a reason to remount the
    // visible text. The next actual user turn updates the running heads.
    if(jfDeskPaged&&jfDeskPages.length)jfDeskUpdateProgress();
  }catch(error){
    console.warn('[JustFun] 全书连续页码核算未完成，保留待定页码',error);
  }finally{
    jfDeskCensusRunning=false;
    if(token!==jfDeskCensusToken&&jfDeskPaged&&jfDeskBook&&
       !jfDeskVerifiedFolios.length){
      setTimeout(()=>{if(!jfDeskCensusRunning&&jfDeskPaged)
        jfDeskMeasureBook(jfDeskPagedGeometry());},950);
    }
  }
}

function jfDeskLayoutSignature(geo){
  return [jfDeskBook?.id||'',jfDeskFolioCacheRevision,jfDeskBookFontVersion,jfDeskPrefs.font,jfDeskPrefs.family,jfDeskQijiFontVersion,jfDeskPrefs.side,
          geo.pageW,geo.pageH,geo.innerW,geo.innerH].join('|');
}
// Real EPUBs often place a picture in an image-only paragraph and its short
// labelled caption in the following paragraph. Bind both before pagination,
// without changing the source EPUB or saved reading offsets.
// v7.106: （画片） was not recognised by the old matcher.
function jfDeskIsCaption(node){
  if(!node||node.tagName!=='P')return false;
  if(node.querySelector?.('img,picture,svg,object,video,table'))return false;
  const text=String(node.textContent||'').trim();
  if(!text||text.length>90)return false;
  // An arbitrary parenthetical sentence is NOT necessarily a caption.
  const labelled=/[（(][^）)]{0,14}(?:漫画明信片|明信片|画片|插画|插图|照片|相片|图片|图版|图像|图\s*[0-9一二三四五六七八九十]+)[^）)]{0,14}[）)]/;
  return labelled.test(text)||
    /^(?:图\s*[0-9一二三四五六七八九十]+[：:\s]|插图[：:\s])/.test(text);
}
function jfDeskIsStandalonePlate(node){
  if(!node?.querySelectorAll||node.closest?.('table,li,blockquote,pre'))return false;
  const images=node.querySelectorAll('img:not(.jfInlineGlyph)');
  if(images.length!==1)return false;
  if(node.querySelector?.('figcaption,video,object,table,svg'))return false;
  // Do not mistake a text paragraph with a small inline image for a plate.
  if(String(node.textContent||'').replace(/[\s\u00a0\u3000]+/g,'').length)return false;
  return /^(P|DIV|FIGURE)$/i.test(node.tagName||'');
}
// v7.107: align only bibliographic source–commentary tables from annotated
// poetry EPUBs. Two cells per row, book-title references in the left cells,
// and real prose in the right; never affect ordinary data or navigation tables.
// The classifier runs on the *printed clone* for both census and visible pages.
function jfDeskIsSourceCommentaryTable(node){
  if(node?.tagName!=='TABLE')return false;
  const rows=Array.from(node.rows||node.querySelectorAll?.('tr')||[]);
  if(!rows.length||rows.length>30||
     node.querySelector?.('caption,thead,th,figure,picture,svg,img:not(.jfInlineGlyph)'))return false;
  let cited=0,substantial=0;
  for(const row of rows){
    const cells=Array.from(row.cells||row.querySelectorAll?.('td,th')||[]);
    if(cells.length!==2||cells.some(cell=>
      Number(cell.colSpan||1)!==1||Number(cell.rowSpan||1)!==1))return false;
    const left=String(cells[0].textContent||'').replace(/[\s\u00a0\u3000]+/g,'').trim();
    const right=String(cells[1].textContent||'').replace(/[\s\u00a0\u3000]+/g,'').trim();
    // Brief but real glosses occur alongside long commentary in Tang-poetry
    // anthologies; the old >=8 / >=18 thresholds rejected the ENTIRE table.
    if(!left||left.length>72||!right||right.length<2)return false;
    if(/^《[^》]{2,45}》(?:[^《》]{0,24})?$/.test(left))cited++;
    if(right.length>=8)substantial++;
  }
  // A bibliographic citation is a stronger signal than row length. Data tables
  // and mixed-purpose grids must never be rewritten as printed commentary.
  return cited===rows.length&&substantial>=1;
}
// v7.67 · Only physical-book publication metadata receives the imprint layout.
// Detection is deliberately conservative: first chapters AND several bibliographic
// signals. Never classify prose because it happens to mention a publisher/ISBN.
function jfDeskIsImprintChapter(chapter,source){
  if(!Number.isSafeInteger(chapter)||chapter<0||chapter>7)return false;
  const text=String(source||'').replace(/[\s\u00a0\u3000]+/g,'');
  if(text.length<30||text.length>4500)return false;
  const signals=[
    /图书在版编目|(?:^|[^A-Za-z])CIP(?:[^A-Za-z]|$)/i.test(text),
    /ISBN[\dXx][\dXx-]{5,}/i.test(text),
    /出版社|出版发行|出版者|发行部|印刷者|印刷厂|经销者/.test(text),
    /责任编辑|责任校对|责任编审|编辑部|封面设计/.test(text),
    /定价|版权所有|未经许可|翻印必究|开本|印张|印数|邮编|电话号码|电子信箱|电话|网址/.test(text)
  ];
  const count=signals.filter(Boolean).length;
  return (signals[0]&&signals[1]) ||
    (count>=3&&(signals[0]||signals[1]||(signals[2]&&signals[3]&&signals[4])));
}
function jfDeskDecorateImprintBlock(node,chapter,isImprint,originalIndex){
  if(!isImprint||!node||!node.classList||!node.tagName)return node;
  if(!/^(P|DIV|SECTION|H[1-6]|UL|OL|DL|ADDRESS)$/i.test(node.tagName))return node;
  if(node.querySelector&&node.querySelector('img,picture,svg,object,video'))return node;
  node.classList.add('jfPrintImprint');
  if(originalIndex===0&&/^(图书在版编目|CIP|版权信息|版权页|出版信息)/i.test((node.textContent||'').trim()))
    node.classList.add('jfPrintImprintLead');
  return node;
}
// v7.73 · EPUB glyph images may be embedded inside a paragraph OR be placed
// in their own <p> between two sentence fragments. The source image's authored
// width/height and semantic name are now preserved by the safe server rewrite.
// Only near-square, small glyphs within Chinese sentence context are allowed.
function jfDeskGlyphDimensions(img){
  const declaredW=Number(img?.dataset?.jfSourceWidth);
  const declaredH=Number(img?.dataset?.jfSourceHeight);
  if(declaredW>=8&&declaredH>=8&&declaredW<=128&&declaredH<=128)
    return [declaredW,declaredH];
  return [Number(img?.naturalWidth)||0,Number(img?.naturalHeight)||0];
}
function jfDeskIsInlineGlyphShape(width,height,before,after,hinted=false){
  if(!Number.isFinite(width)||!Number.isFinite(height)||
     width<8||height<8||width>(hinted?1024:240)||height>(hinted?1024:240))return false;
  const ratio=width/height;
  if(ratio<(hinted?.46:.70)||ratio>(hinted?2.16:1.42))return false;
  const left=String(before||'').replace(/[\s\u00a0\u3000]/g,'');
  const right=String(after||'').replace(/[\s\u00a0\u3000]/g,'');
  if(left.length<1||right.length<1||left.length+right.length<4)return false;
  return /[\u3400-\u9fff]/.test(left+right);
}
function jfDeskCanBridgeGlyphText(before,after){
  const left=String(before||'').trim(),right=String(after||'').trim();
  if(!left||!right||left.length+right.length>220)return false;
  // Do not remove real paragraph breaks after a complete sentence or before
  // a heading. A character placeholder normally falls in the middle of a word.
  return /[\u3400-\u9fff]$/.test(left)&&/^[\u3400-\u9fff]/.test(right);
}
function jfDeskIsGlyphOnlyParagraph(node){
  if(!node||node.tagName!=='P'||(node.textContent||'').trim())return false;
  const imgs=node.querySelectorAll?.('img')||[];
  return imgs.length===1&&imgs[0].classList?.contains('jfInlineGlyph');
}
function jfDeskMarkInlineGlyphs(root){
  if(!root?.querySelectorAll||!document.createRange)return;
  for(const img of root.querySelectorAll('img')){
    if(img.classList?.contains('jfInlineGlyph'))continue;
    if(img.closest?.('figure,figcaption,pre'))continue;
    // Calibre routinely places rare-character miniatures in table cells.
    // Ordinary table photos must NOT become one-character glyphs.
    const cell=img.closest?.('td,th');
    const legacyInline=/\bkindle-cn-inline-image\b/.test(String(img.className||''));
    if(cell&&!legacyInline&&img.dataset?.jfGlyphHint!=='1')continue;
    const paragraph=img.closest?.('p,li,blockquote,td,th');
    if(!paragraph)continue;
    let before='',after='';
    try{
      const range=document.createRange();
      range.selectNodeContents(paragraph);range.setEndBefore(img);
      before=range.toString();
      range.selectNodeContents(paragraph);range.setStartAfter(img);
      after=range.toString();
    }catch{continue}
    const imageOnly=paragraph.tagName==='P'&&
      paragraph.querySelectorAll('img').length===1&&!(paragraph.textContent||'').trim();
    let bridge=false;
    if(imageOnly){
      const prev=paragraph.previousElementSibling,next=paragraph.nextElementSibling;
      if(prev?.tagName==='P'&&next?.tagName==='P'&&
         jfDeskCanBridgeGlyphText(prev.textContent,next.textContent)){
        before=prev.textContent;after=next.textContent;bridge=true;
      }
    }
    const [w,h]=jfDeskGlyphDimensions(img);
    const hinted=img.dataset?.jfGlyphHint==='1'||
      /^[\u3400-\u9fff\uf900-\ufaff]$/.test(String(img.alt||'').trim())||
      (legacyInline&&w<=96&&h<=96);
    // Explicit Calibre line-glyph bitmaps sometimes sit at the very start
    // or end of a table cell/verse, so only one neighbouring text side exists.
    // Their exact source class and tiny dimensions are strong enough evidence.
    const legacyShape=legacyInline&&w>=8&&h>=8&&w<=120&&h<=120&&
      w/h>=.38&&w/h<=2.4&&/[\u3400-\u9fff]/.test(before+after);
    if(!legacyShape&&!jfDeskIsInlineGlyphShape(w,h,before,after,hinted))continue;
    img.classList.add('jfInlineGlyph');
    img.dataset.jfInlineGlyph='1';
    if(bridge)img.dataset.jfGlyphBridge='1';
  }
}
// Build a single printer paragraph from original adjacent p + glyph-p + p.
// Keep every original child and text character (including whitespace), but
// combine the three boxes so the rare character lives on the same baseline.
// This is done only on clones for the page-engine, never the EPUB source DOM.
// v7.74 · EPUBs may have whitespace text nodes at a broken gaiji boundary.
// Never delete those bytes: character offsets are persisted reading bookmarks.
// Hide ONLY seam whitespace on cloned printer paragraphs (not source EPUB text).
function jfDeskHideGlyphSeamSpace(root,edge){
  const nodes=[];
  const walk=node=>{
    if(node?.nodeType===3||node?.tagName==='TEXT'){nodes.push(node);return;}
    for(const child of Array.from(node?.childNodes||[]))walk(child);
  };
  walk(root);
  const candidates=edge==='all'?nodes:edge==='start'?nodes.slice(0,1):nodes.slice(-1);
  for(const node of candidates){
    if(typeof node.splitText!=='function'||!node.parentNode)continue;
    const value=node.nodeValue||'';
    const match=edge==='start'?/^[\s\u00a0\u3000\u200b\ufeff]+/.exec(value):
      edge==='end'?/[\s\u00a0\u3000\u200b\ufeff]+$/.exec(value):
      /^[\s\u00a0\u3000\u200b\ufeff]+$/.exec(value);
    if(!match||!match[0])continue;
    let target=node;
    if(edge==='end'&&match[0].length<value.length)
      target=node.splitText(value.length-match[0].length);
    else if(edge==='start'&&match[0].length<value.length)
      node.splitText(match[0].length);
    const hidden=document.createElement('span');
    hidden.className='jfGlyphSeamSpace';
    target.parentNode.insertBefore(hidden,target);
    hidden.appendChild(target);
  }
}
// v7.76 · Real-world EPUB inspection: a *single* paragraph may contain
// character bitmap + "\n 匣" repeatedly. v7.74 only treated separate-p
// bridges, so the visible gap survived even though the glyph was cropped.
// This repairs the exact inline structure on PRINT CLONES. The white-space
// bytes are retained as hidden text in jfGlyphSeamSpace to preserve bookmarks.
function jfDeskHideInlineGlyphSeams(root){
  if(!root?.querySelectorAll)return 0;
  let hidden=0;
  for(const glyph of root.querySelectorAll('img.jfInlineGlyph')){
    const previous=glyph.previousSibling,following=glyph.nextSibling;
    const before=previous?.nodeType===3?previous.nodeValue||'':'';
    const after=following?.nodeType===3?following.nodeValue||'':'';
    // Only adjacent, Chinese-sentence whitespace is layout detritus.
    // ASCII prose, captions and meaningful paragraph breaks are untouched.
    if(/[\u3400-\u9fff][ \t\r\n\u00a0\u3000\u200b\ufeff]+$/.test(before)){
      jfDeskHideGlyphSeamSpace(previous,'end');
      hidden++;
    }
    if(/^[ \t\r\n\u00a0\u3000\u200b\ufeff]+(?=[\u3400-\u9fff])/.test(after)){
      jfDeskHideGlyphSeamSpace(following,'start');
      hidden++;
    }
  }
  return hidden;
}
function jfDeskMergeGlyphBlocks(raw,start){
  const source=raw[start];
  if(source?.tagName!=='P'||!(source.textContent||'').trim()||
     source.querySelector?.('img'))return null;
  const merged=document.importNode(source,true);
  let index=start, glyphs=0, chars=(source.textContent||'').length;
  while(index+2<raw.length&&glyphs<5){
    const middle=raw[index+1],after=raw[index+2];
    if(!jfDeskIsGlyphOnlyParagraph(middle)||
       middle.querySelector('img')?.dataset?.jfGlyphBridge!=='1'||
       after?.tagName!=='P'||after.querySelector?.('img')||
       !jfDeskCanBridgeGlyphText(raw[index].textContent,after.textContent))break;
    const nextCount=(middle.textContent||'').length+(after.textContent||'').length;
    if(chars+nextCount>220)break;
    // The EPUB sometimes indents <p> wrappers and their <img> with spaces
    // or NBSP. Such source bytes must not create a full-width visual gap
    // between a reconstructed inline glyph and its neighbouring Hanzi.
    jfDeskHideGlyphSeamSpace(merged,'end');
    const carrier=document.importNode(middle,true);
    jfDeskHideGlyphSeamSpace(carrier,'all');
    const continuation=document.importNode(after,true);
    jfDeskHideGlyphSeamSpace(continuation,'start');
    for(const node of Array.from(carrier.childNodes||[]))
      merged.appendChild(node);
    for(const node of Array.from(continuation.childNodes||[]))
      merged.appendChild(node);
    chars+=nextCount;glyphs++;index+=2;
  }
  return glyphs?{node:merged,end:index,count:glyphs}:null;
}
// v7.74 · White/cream-backed rare-character bitmaps look like stickers.
// For strongly detected inline glyphs ONLY, convert their nearly uniform
// pale backing into transparent alpha and tint remaining strokes to the warm
// print pigment. The source EPUB picture is never modified; the result is
// cached by asset URL and only written into paginated block clones.
function jfDeskGlyphInkPixels(px,w,h){
  if(w<8||h<8||px.length!==w*h*4)return false;
  let pale=0,light=0,dark=0,borderCount=0;
  const luminance=(k)=>.299*px[k]+.587*px[k+1]+.114*px[k+2];
  const check=(x,y)=>{
    const k=(y*w+x)*4;
    if(px[k+3]<220)return;
    borderCount++;
    const l=luminance(k);
    if(l>=205&&Math.max(px[k],px[k+1],px[k+2])-
        Math.min(px[k],px[k+1],px[k+2])<70){pale++;light+=l;}
  };
  const steps=32;
  for(let i=0;i<steps;i++){
    const x=Math.min(w-1,Math.floor((i+.5)*w/steps));
    const y=Math.min(h-1,Math.floor((i+.5)*h/steps));
    check(x,0);check(x,h-1);check(0,y);check(w-1,y);
  }
  if(borderCount<16||pale/borderCount<.78)return false;
  const paper=light/pale;
  for(let i=0;i<px.length;i+=4)
    if(px[i+3]>=80&&luminance(i)<paper-55)dark++;
  if(dark/(w*h)<.012)return false;
  const span=Math.max(80,paper-55);
  for(let i=0;i<px.length;i+=4){
    const l=luminance(i);
    const coverage=Math.min(1,Math.max(0,(paper-l)/span));
    const a=coverage<.045?0:Math.round(px[i+3]*coverage);
    px[i]=72;px[i+1]=53;px[i+2]=34;px[i+3]=a;
  }
  return true;
}
// v7.75 · Alpha alone does not remove the transparent *layout box* around
// a scanned character. Tight cropping removes the phantom half-character
// gap visible after v7.74, but preserves the actual strokes and their aspect.
function jfDeskGlyphTightBounds(px,w,h){
  if(!px||px.length!==w*h*4||w<8||h<8)return null;
  let left=w,top=h,right=-1,bottom=-1,ink=0;
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    if(px[(y*w+x)*4+3]<28)continue;
    left=Math.min(left,x);right=Math.max(right,x);
    top=Math.min(top,y);bottom=Math.max(bottom,y);ink++;
  }
  if(right<left||bottom<top||ink<Math.max(8,w*h*.003))return null;
  const pad=Math.max(1,Math.round(Math.min(w,h)*.018));
  left=Math.max(0,left-pad);right=Math.min(w-1,right+pad);
  top=Math.max(0,top-pad);bottom=Math.min(h-1,bottom+pad);
  return {x:left,y:top,width:right-left+1,height:bottom-top+1};
}
function jfDeskGlyphEmWidth(bounds){
  if(!bounds||!bounds.height)return .96;
  return Math.min(1.10,Math.max(.64,.98*bounds.width/bounds.height));
}
const jfDeskGlyphInkCache=new Map();
function jfDeskGlyphInkForSource(img){
  const url=img?.getAttribute?.('src')||img?.src;
  if(!url||!img.complete||!img.naturalWidth||!img.naturalHeight)return null;
  if(jfDeskGlyphInkCache.has(url))return jfDeskGlyphInkCache.get(url);
  let result=null;
  try{
    const scale=Math.min(1,192/Math.max(img.naturalWidth,img.naturalHeight));
    const c=document.createElement('canvas');
    c.width=Math.max(8,Math.round(img.naturalWidth*scale));
    c.height=Math.max(8,Math.round(img.naturalHeight*scale));
    const ctx=c.getContext('2d',{willReadFrequently:true});
    if(ctx){
      ctx.drawImage(img,0,0,c.width,c.height);
      const frame=ctx.getImageData(0,0,c.width,c.height);
      if(jfDeskGlyphInkPixels(frame.data,c.width,c.height)){
        ctx.putImageData(frame,0,0);
        const box=jfDeskGlyphTightBounds(frame.data,c.width,c.height);
        if(box){
          // The 1–2px safeguard keeps antialiased fringe strokes intact.
          // Crop only the normalized clone; no original asset is rewritten.
          const tight=document.createElement('canvas');
          tight.width=box.width;tight.height=box.height;
          const dest=tight.getContext('2d');
          if(dest){
            dest.drawImage(c,box.x,box.y,box.width,box.height,
              0,0,box.width,box.height);
            result={src:tight.toDataURL('image/png'),
              widthEm:jfDeskGlyphEmWidth(box),cropped:true};
          }
        }
        if(!result)result={src:c.toDataURL('image/png'),widthEm:.96,cropped:false};
      }
    }
  }catch{} // CORS/invalid images must remain the original bitmap, never blank.
  if(jfDeskGlyphInkCache.size>=96)
    jfDeskGlyphInkCache.delete(jfDeskGlyphInkCache.keys().next().value);
  jfDeskGlyphInkCache.set(url,result);
  return result;
}
// v7.75 · A stack of EPUB blank paragraphs can create a large accidental hole
// in an otherwise continuous printed page. Retain the first quiet break and
// conceal redundant consecutive blanks ONLY on page-engine clones. Their source
// text is untouched, so reading-progress offsets remain stable.
// v7.77 · The uploaded Daoguang EPUB uses <div class="empty"></div> to
// signal a modest section pause (137 occurrences). It collides with the
// application's *unscoped* .empty{padding:70px} UI placeholder rule, making
// a single book spacer 140px high. Treat only literal empty EPUB spacers as
// paragraph separators, without touching page-break divs or figure wrappers.
function jfDeskIsBookBlank(node){
  const tag=node?.tagName;
  if(tag!=='P' && !(tag==='DIV'&&node.classList?.contains('empty')))return false;
  if((node.textContent||'').replace(/[\s\u00a0\u3000\u200b\ufeff]/g,'')!=='')return false;
  if(node.querySelector?.('img,svg,picture,object,video,hr,table'))return false;
  return true;
}
// v7.112 · Keep only genuine short editorial labels with their first piece
// of commentary. This is a pagination *semantic*, never an EPUB mutation.
// The generic H1–H6 path is handled by the page engine separately.
function jfDeskIsEditorialHeading(node){
  if(!node||!['P','DIV','H1','H2','H3','H4'].includes(node.tagName))return false;
  if(node.querySelector?.('table,img,svg,picture,figure,video'))return false;
  const title=String(node.textContent||'').replace(/[\s\u00a0\u3000]+/g,'').trim();
  return /^[【\[](?:辑评|评析|笺评|译注|赏析|题解|按语|注释)[】\]]$/.test(title);
}

// v7.118 · Poetry is a reading unit, even when the EPUB emits its title,
// author and verse as separate sibling nodes. Only printed clones are tagged;
// chapter source DOM and stored character offsets remain byte-for-byte intact.
function jfDeskTagPoetryLeads(blocks){
  const tidy=node=>String(node?.textContent||'').replace(/[\s\u00a0\u3000]/g,'').trim();
  const plain=node=>node&&!node.querySelector?.('img,table,figure,svg,picture,video');
  const verse=node=>{
    if(!plain(node))return false;
    const t=tidy(node);
    const poemClass=/(?:^|[-_\s])poem(?:$|[-_\s])/i.test(String(node.className||''))||
      !!node.querySelector?.('[class*="poem"]');
    return t.length>=8&&(poemClass||t.length<=40)&&/[，。！？；]/.test(t)&&
      !/^[【\[]/.test(t)&&!/[()（）《》]/.test(t);
  };
  // Some EPUBs (中华书局 唐诗三百首) wrap an entire chapter in one plain div;
  // top-level siblings alone can never reveal title/author/verse order there.
  // Descend through pure-text wrappers to collect the editorial sequence, but
  // never restructure the paginated blocks themselves.
  const seq=[];
  const flatten=node=>{
    const kids=node.children?Array.from(node.children):[];
    if(node.tagName==='DIV'&&kids.length>1&&plain(node)&&
       kids.every(k=>['P','DIV','H1','H2','H3','H4','H5','H6'].includes(k.tagName))){
      for(const kid of kids)flatten(kid);
      return;
    }
    seq.push(node);
  };
  for(const block of blocks)flatten(block.node);
  for(let i=0;i<seq.length-1;i++){
    const title=seq[i],text=tidy(title);
    const titleText=text.replace(/[〔\[][0-9一二三四五六七八九十]+[〕\]]/g,'');
    if(!plain(title)||titleText.length<1||titleText.length>25||
       /[，。！？；：【】]/.test(titleText))continue;
    const heading=/^H[1-4]$/.test(title.tagName)||
      /(?:^|[-_\s])(?:poem[-_]?title|poetry[-_]?title|title)(?:$|[-_\s])/i.test(String(title.className||''))||
      (title.tagName==='P'&&text.length<=16);
    if(!heading)continue;
    let j=i+1,authorNode=null;
    const short=(n)=>!!n&&tidy(n).length<=4&&!/[，。！？；：]/.test(tidy(n));
    const author=tidy(seq[j]);
    if(author&&author.length<=12&&!/[，。！？；：【】]/.test(author)&&
       ((seq[j+1]&&verse(seq[j+1]))||(short(seq[j+1])&&seq[j+2]&&verse(seq[j+2])))){
      authorNode=seq[j];j++;
    }
    // 其一/其二 markers may sit between the author and the first verse line.
    let v=j,markerNode=null;
    if(short(seq[v])&&seq[v+1]&&verse(seq[v+1])){markerNode=seq[v];v++;}
    if(!seq[v]||!verse(seq[v]))continue;
    // Preserve short verse blocks as one unit, including 4-line or 8-line
    // Preserve short verse blocks as one unit, including 4-line or 8-line
    // poems encoded as multiple <p> elements, but stop at commentary labels.
    // v7.159: anthologies separate 其一/其二 with quiet blank spacers; step
    // over them instead of ending the unit, or the second poem's verse would
    // start a new leaf without its title and author.
    let end=v+1,lastVerse=end;
    while(end<seq.length&&end-v<9){
      const next=seq[end];
      const value=tidy(next);
      if(!value&&plain(next)){end++;continue;}
      if(!value||value.length>26||!verse(next))break;
      end++;lastVerse=end;
    }
    end=lastVerse;
    title.classList.add('jfPrintPoetryLead');
    title.dataset.jfPoetryKeep=String(end-i);
    if(authorNode)authorNode.classList.add('jfPrintPoetryAuthor');
    if(markerNode&&markerNode!==authorNode)markerNode.classList.add('jfPrintPoetryAuthor');
    for(let x=v;x<end;x++){
      if(tidy(seq[x]))seq[x].classList.add('jfPrintPoemBody');
    }
    i=end-1;
  }
}

function jfDeskBlocksFor(sec){
  // Scanned comics are discrete physical leaves, not paragraphs to measure,
  // split or flatten. Reject ambiguous EPUB markup and retain the old engine.
  if(jfDeskPaged&&window.JFComicPages){
    const comic=window.JFComicPages.fromSection(sec);
    if(comic)return comic;
  }
  // This runs after image decode in both normal paging and the book census.
  // The same inline-vs-plate classification is copied into measured blocks.
  jfDeskMarkInlineGlyphs(sec.el);
  const keyedGlyphs=new Map();
  for(const img of sec.el.querySelectorAll?.('img.jfInlineGlyph')||[]){
    const result=jfDeskGlyphInkForSource(img);
    if(result)keyedGlyphs.set(img.getAttribute('src')||img.src,result);
  }
  const raw=Array.prototype.slice.call(sec.el.children);
  // v7.130: annotation source coordinates account for literal XHTML whitespace
  // nodes between top-level elements; page layout offset remains unchanged.
  const sourceStarts=new WeakMap();
  let sourceCursor=0;
  for(const child of sec.el.childNodes){
    if(child.nodeType===1)sourceStarts.set(child,sourceCursor);
    sourceCursor+=(child.textContent||'').length;
  }
  const blocks=[];
  const imprint=jfDeskIsImprintChapter(sec.n,sec.el.textContent);
  let i=0,acc=0,consecutiveBlanks=0;
  for(let k=0;k<raw.length;k++){
    const node=raw[k];
    const blank=jfDeskIsBookBlank(node);
    consecutiveBlanks=blank?consecutiveBlanks+1:0;
    // Isolated image-glyph paragraphs are not book plates. Bridge short
    // sentence fragments into one printed paragraph before measuring pages.
    const bridged=jfDeskMergeGlyphBlocks(raw,k);
    if(bridged){
      jfDeskDecorateImprintBlock(bridged.node,sec.n,imprint,k);
      blocks.push({chapter:sec.n,node:bridged.node,key:sec.n+':'+(i++),
        offset:acc,sourceOffset:sourceStarts.get(node),mergedGlyphs:bridged.count});
      for(let m=k;m<=bridged.end;m++)acc+=raw[m].textContent.length;
      k=bridged.end;
      continue;
    }
    const next=raw[k+1];
    if(next&&jfDeskIsStandalonePlate(node)&&jfDeskIsCaption(next)){
      const wrap=document.createElement('figure');
      wrap.className='jfPrintPlateWithCaption';
      wrap.appendChild(document.importNode(node,true));
      const caption=document.createElement('figcaption');
      // The printed plate groups two ORIGINAL siblings. Its image paragraph
      // has zero ink characters, while trimming the caption changes the
      // printed figure's aggregate textContent. Keep an exact source address
      // for caption ink; never assume sourceStarts(image) also owns caption.
      const rawCaption=next.textContent;
      caption.textContent=rawCaption.trim();
      const captionStart=sourceStarts.get(next);
      if(Number.isSafeInteger(captionStart)){
        caption.dataset.jfEpubCaptionSourceStart=String(
          captionStart+rawCaption.length-rawCaption.trimStart().length);
      }
      wrap.appendChild(caption);
      blocks.push({chapter:sec.n,node:wrap,key:sec.n+':'+(i++),
        offset:acc,sourceOffset:sourceStarts.get(node),mergedCaption:true});
      acc+=node.textContent.length+next.textContent.length;
      k++;
      continue;
    }
    // Decorate the clone, never mutate the EPUB source. The page-engine
    // measures this same node and preserves classes when it splits a block.
    const printed=document.importNode(node,true);
    if(blank){
      printed.classList.add('jfPrintQuietBreak');
      if(consecutiveBlanks>1)printed.classList.add('jfPrintRedundantBlank');
    }
    jfDeskDecorateImprintBlock(printed,sec.n,imprint,k);
    if(jfDeskIsEditorialHeading(printed))printed.classList.add('jfPrintKeepWithNext');
    // EPUBs may wrap a commentary table in a div. Apply the class to the
    // exact table rather than its surrounding prose or unrelated siblings.
    const commentaryTables=printed.tagName==='TABLE'?[printed]:
      Array.from(printed.querySelectorAll?.('table')||[]);
    for(const table of commentaryTables){
      if(!jfDeskIsSourceCommentaryTable(table))continue;
      table.classList.add('jfPrintSourceCommentary');
      if(table.rows.length===1){
        // v7.115: the *same* source-width-aware grid is applied to single
        // and multirow commentary by JFPageEngine.paginate().  No forced
        // 30/70 here: short book titles need only a readable one-em gap.
        table.classList.add('jfPrintSourceSingle');
      }
    }
    blocks.push({chapter:sec.n,node:printed,
                 key:sec.n+':'+(i++),offset:acc,
                 sourceOffset:sourceStarts.get(node)});
    acc+=node.textContent.length;
  }
  // Only the paginated clones receive transparent ink; the source DOM and
  // all textContent lengths (used by saved offsets) remain unchanged.
  for(const block of blocks){
    // Run on BOTH original single-paragraph glyphs and cross-P bridges.
    // Must happen before the common measure/render page-engine receives blocks.
    jfDeskHideInlineGlyphSeams(block.node);
    for(const img of block.node.querySelectorAll?.('img.jfInlineGlyph')||[]){
      const source=img.getAttribute('src')||img.src;
      const normalized=keyedGlyphs.get(source);
      if(normalized){
        img.src=normalized.src;img.dataset.jfPlate='glyph-ink';
        img.style.setProperty('--jf-glyph-width',normalized.widthEm.toFixed(3)+'em');
        img.dataset.jfGlyphCrop=normalized.cropped?'1':'0';
      }
    }
  }
  jfDeskTagPoetryLeads(blocks);
  return blocks;
}

// v7.120 P0 rollback: NEVER discard a previously visited printed leaf.
// The v7.119 eviction path made back navigation depend on fetching and
// repaginating prior chapters, and sometimes lost the source anchor. Reenable
// bounded eviction only with a tested, reversible bidirectional page cache.
// Printed leaves remain incremental; no whole-book repagination on append.
// v7.119: append only the new chapter and the previously unfinished leaf.
// Finished leaf nodes are immutable and need neither fresh clones nor layout.
async function jfDeskPagedLayout(keepPage,reason){
  if(!jfDeskPaged)return;
  const gen=++jfDeskPageGen;
  if(reason==='append'||reason==='prepend')jfDeskLastPageTurn=Date.now();
  const geo=jfDeskPagedGeometry();
  jfDeskCachedGeometry=geo;
  const view=document.getElementById('jfPageView');
  view.style.setProperty('--jf-read-font',jfDeskFont+'px');
  view.style.setProperty('--jf-read-family',jfReadFamilyMap[jfDeskPrefs.family]||jfReadFamilyMap.serif);
  view.style.setProperty('--jf-page-w',geo.pageW+'px');
  view.style.setProperty('--jf-page-h',geo.pageH+'px');
  view.style.setProperty('--jf-pad-x',geo.padX+'px');
  view.style.setProperty('--jf-pad-y',geo.padY+'px');
  const signature=jfDeskLayoutSignature(geo);
  const sections=jfDeskFlow.filter(sec=>!jfDeskPaperOmittedChapter(sec.n))
    .slice().sort((a,b)=>a.n-b.n);
  const sameGeometry=signature===jfDeskPagesSig&&jfDeskPages.length>0&&
    jfDeskPublishedSections.length>0;
  const addCount=sections.length-jfDeskPublishedSections.length;
  const incremental=reason==='append'&&sameGeometry&&addCount>0&&
    jfDeskPublishedSections.every((n,i)=>sections[i]?.n===n);
  // Prepending previously performed a full N-chapter DOM pagination on EVERY
  // reverse boundary. Page objects after the first leaf are immutable: only
  // earlier content and that initial unfinished physical leaf can merge.
  const incrementalPrepend=reason==='prepend'&&sameGeometry&&addCount>0&&
    jfDeskPublishedSections.every((n,i)=>sections[addCount+i]?.n===n);
  const additions=incremental?sections.slice(jfDeskPublishedSections.length):
    incrementalPrepend?sections.slice(0,addCount):sections;
  // Repeatedly waiting for every old chapter's image caused 2.5s blank turns.
  await jfDeskPrepareImages((incremental||incrementalPrepend)?additions.map(sec=>sec.el):null);
  if(gen!==jfDeskPageGen)return;
  // The reader can turn while image preparation is pending. Snapshot the
  // current spread at commit time, not before the asynchronous wait.
  const oldPageIndex=jfDeskPageIndex;
  const previousLeft=jfDeskPages[oldPageIndex];
  const previousRight=jfDeskPages[oldPageIndex+1];
  const host=jfDeskMeasureHost(geo);
  const anchor=keepPage?jfDeskCurrentAnchor():null;
  if(signature!==jfDeskPagesSig){
    jfDeskDropFaces();
    jfDeskCensusToken++;
    jfDeskVerifiedFolios=[];jfDeskMountedFromStart=false;
    jfDeskChapterPages.clear();
    jfDeskChapterPageCounts.clear();
    jfDeskPublishedSections=[];
    jfDeskPagesSig=signature;
    jfDeskLoadFolioCounts();
    jfDeskLoadPhysicalFolios();
  }
  const budget=Math.max(120,geo.innerH);
  let pages;
  if(incremental){
    const previousLeaf=jfDeskPages[jfDeskPages.length-1]||[];
    const tailBlocks=previousLeaf.slice();
    for(const section of additions)tailBlocks.push(...jfDeskBlocksFor(section));
    // This may revise the last leaf when a new poem needs a fresh leaf, but
    // never recomputes any completed earlier page.
    const suffix=window.JFPageEngine?
      window.JFPageEngine.paginate(tailBlocks,budget,host):[];
    pages=jfDeskPages.slice(0,-1).concat(suffix);
  }else if(incrementalPrepend){
    const seam=jfDeskPages[0]||[];
    const blocks=[];
    for(const section of additions)blocks.push(...jfDeskBlocksFor(section));
    blocks.push(...seam);
    const prefix=window.JFPageEngine?
      window.JFPageEngine.paginate(blocks,budget,host):[];
    // Do not remeasure or move every subsequent page. The seam is the only
    // printed page affected by adding earlier source text.
    pages=prefix.concat(jfDeskPages.slice(1));
  }else{
    const blocks=[];
    for(const section of sections)blocks.push(...jfDeskBlocksFor(section));
    pages=blocks.length&&window.JFPageEngine?
      window.JFPageEngine.paginate(blocks,budget,host):[];
  }
  jfDeskChapterPages.clear();
  // Assign each physical leaf to its first source chapter. A leaf can also
  // contain the beginning of the next XHTML section: count it only ONCE.
  // An unmounted prefix cannot yield an exact absolute folio.
  const firstReadable=jfDeskPaperFirstReadable(0);
  const prefixComplete=sections.length>0&&sections[0].n===firstReadable&&
    sections.every((sec,i)=>i===0||Array.from({length:sec.n-sections[i-1].n-1},(_,k)=>sections[i-1].n+k+1).every(jfDeskPaperOmittedChapter));
  jfDeskMountedFromStart=prefixComplete;
  if(!jfDeskVerifiedFolios.length)jfDeskChapterPageCounts.clear();
  if(prefixComplete&&!jfDeskVerifiedFolios.length){
    for(let n=0;n<=sections[sections.length-1].n;n++){
      jfDeskChapterPageCounts.set(n,0);
    }
  }
  for(const page of pages){
    const owner=page[0]?.chapter;
    if(owner==null)continue;
    if(!jfDeskChapterPages.has(owner))jfDeskChapterPages.set(owner,[]);
    jfDeskChapterPages.get(owner).push(page);
    if(prefixComplete&&!jfDeskVerifiedFolios.length)jfDeskChapterPageCounts.set(owner,
      (jfDeskChapterPageCounts.get(owner)||0)+1);
  }
  // Page ownership changes when neighbouring chapters are mounted. The old
  // single-chapter background census is therefore not comparable and must not
  // overwrite these exact contiguous-prefix counts.
  // TXT has no mounted sections: structure the plain chapter text once and cache
  // it under the current chapter number.
  if(!jfDeskFlow.length && jfDeskOutline&&jfDeskOutline.format!=='EPUB'){
    let cached=jfDeskChapterPages.get(jfDeskChapter);
    if(!cached){
      const NL=String.fromCharCode(10);
      const blocks=[];
      let offset=0;
      String(jfReadRawText||'').split(NL+NL).map(s=>s.trim()).filter(Boolean)
        .forEach((text,i)=>{
          const p=document.createElement('p');
          p.textContent=text;
          blocks.push({chapter:jfDeskChapter,node:p,key:'t'+jfDeskChapter+':'+i,offset});
          offset+=text.length;
        });
      cached=window.JFPageEngine?window.JFPageEngine.paginate(blocks,budget,host):[];
      jfDeskChapterPages.set(jfDeskChapter,cached);
      jfDeskChapterPageCounts.set(jfDeskChapter,cached.length);
    }
    for(const page of cached)pages.push(page);
  }
  if(gen!==jfDeskPageGen)return;   // a newer layout already started
  jfDeskPages=pages;                // atomic swap: no half-published page list
  jfDeskPublishedSections=sections.map(sec=>sec.n);
  jfDeskRecountBookPages();
  // Calculate full physical folios offscreen using the SAME continuous flow.
  // This does not mutate the page window or current visual position.
  if(!jfDeskVerifiedFolios.length&&!jfDeskCensusRunning&&
     jfDeskOutline?.format==='EPUB'){
    // v7.121: folio counting is nonessential to reading. Do not start a new
    // expensive main-thread census during rapid page-turn bursts or prefetch.
    clearTimeout(jfDeskCensusStartTimer);
    const waitBook=jfDeskBook?.id,waitSession=jfDeskSession;
    jfDeskCensusStartTimer=setTimeout(()=>{
      if(jfDeskPaged&&!jfDeskCensusRunning&&!jfDeskVerifiedFolios.length&&
         jfDeskBook?.id===waitBook&&jfDeskSession===waitSession&&
         Date.now()-jfDeskLastPageTurn>=9000)
        jfDeskMeasureBook(jfDeskPagedGeometry());
    },10500);
  }
  // Decide single vs spread only after pagination: with one page a spread would
  // show an empty facing page.
  const twoPages=geo.two&&jfDeskPages.length>1;
  view.classList.toggle('single',!twoPages);
  view.querySelector('.jfSheet[data-side="right"]').hidden=!twoPages;
  // Restore by block identity, not by page number: a reflow changes how many
  // pages exist, so the old index is meaningless. Fall back to the first page of
  // the same chapter when the exact block no longer starts a page.
  // Appending a chapter only adds pages at the end: every page before it keeps its
  // index and identity. Re-deriving the index from an anchor in that case moved
  // the reader, which is exactly the "next page skips one" defect. Only a real
  // reflow (font, family, margin, size) may re-locate the reader.
  if(incremental){
    // Appending cannot change any completed page. Retain the exact visible
    // index; remapping by only page[0] formerly jumped to page zero when a
    // leaf contained content from two EPUB chapters.
    jfDeskPageIndex=oldPageIndex;
  }else if(anchor){
    jfDeskPageIndex=jfDeskPageForAnchor(jfDeskPages,anchor.chapter,anchor.offset||0,1);
  }else{
    jfDeskPageIndex=0;
  }
  if(twoPages&&jfDeskPageIndex%2)jfDeskPageIndex-=1;
  const lastAligned=twoPages?
    Math.floor(Math.max(0,jfDeskPages.length-1)/2)*2:
    Math.max(0,jfDeskPages.length-1);
  jfDeskPageIndex=Math.max(0,Math.min(jfDeskPageIndex,lastAligned));
  // Warm the first visible spread before publishing it. Future turns never
  // await an image: each render primes the adjacent spreads in advance.
  if(window.JFPaperTextures?.isEnabled()){
    const step=twoPages?2:1;
    const spreads=[0,1,2].map(i=>({
      left:jfDeskPages[jfDeskPageIndex+i*step],
      right:twoPages?jfDeskPages[jfDeskPageIndex+i*step+1]:null
    }));
    // Paper is an enhancement, not a gate for the user's text.
    window.JFPaperTextures.warm(jfDeskBook?.id,spreads).catch(()=>{});
  }
  // Prefetch must not detach and remount an unchanged visible spread.
  // Reparenting its DOM on each async append caused flicker/late text paint.
  const sameSpread=incremental&&jfDeskPageIndex===oldPageIndex&&
    jfDeskPages[oldPageIndex]===previousLeft&&
    (!twoPages||jfDeskPages[oldPageIndex+1]===previousRight);
  // Backfill prepares a new previous spread offscreen. The backwards
  // navigation queue chooses the target before a single visible paint.
  if(reason!=='prepend'&&!sameSpread)jfDeskPagedRender();
  else if(reason==='append'&&jfDeskPaged)jfDeskWarmFaces();
}
function jfDeskPageForAnchor(pages,chapter,offset,step=1){
  let found=-1,first=-1;
  const position=Number.isSafeInteger(offset)?Math.max(0,offset):0;
  for(let i=0;i<pages.length;i++){
    const blocks=pages[i]||[];
    for(const block of blocks){
      if(block.chapter!==chapter)continue;
      if(first<0)first=i;
      if((block.offset||0)<=position)found=i;
    }
  }
  const at=found>=0?found:first>=0?first:0;
  return Math.floor(at/Math.max(1,step))*Math.max(1,step);
}
function jfDeskCurrentAnchor(){
  const page=jfDeskPages[jfDeskPageIndex];
  const first=page&&page[0];
  return first?{chapter:first.chapter,offset:first.offset||0}:null;
}
// v7.54 · Physical paper stacks are a visual reading-progress indicator.
// A perceptual curve emphasizes the beginning/end without pretending that
// every printed sheet has one screen pixel of physical thickness. No DOM,
// layout measurement or animation is involved in this pure calculation.
function jfDeskStackForProgress(value){
  const raw=Number(value);
  const p=Number.isFinite(raw)?Math.max(0,Math.min(1,raw)):0;
  const thickness=portion=>portion<=0?0:
    Math.round((3.2+25.8*Math.pow(portion,.78))*10)/10;
  return {read:thickness(p),unread:thickness(1-p)};
}
// Plates are scanned on a cream backing that is close to — but not equal to —
// the sheet colour. No blend mode can hide that difference: multiply keeps it,
// darken keeps whichever side is darker. The only honest fix is to key the
// backing out at the pixel level, once per image, and keep the result.
// Return a conservative border orientation. Only samples matching warm,
// high-value photographic *margins* are softened. Dark caption bands, picture
// detail and already-transparent images never get a blanket four-sided mask.
function jfDeskPalePlateEdges(px,w,h){
  if(w<80||h<80)return '';
  const sample=(x,y)=>{
    const at=(Math.max(0,Math.min(h-1,y))*w+Math.max(0,Math.min(w-1,x)))*4;
    const r=px[at],g=px[at+1],b=px[at+2],a=px[at+3];
    return a>=230&&(.299*r+.587*g+.114*b)>=215&&
      Math.max(r,g,b)-Math.min(r,g,b)<=58;
  };
  const sx=Math.max(1,Math.round(w*.019));
  const sy=Math.max(1,Math.round(h*.019));
  let left=0,right=0,top=0,bottom=0;
  const count=24;
  for(let n=0;n<count;n++){
    const x=Math.floor((n+.5)*w/count),y=Math.floor((n+.5)*h/count);
    if(sample(0,y)&&sample(sx,y))left++;
    if(sample(w-1,y)&&sample(w-1-sx,y))right++;
    if(sample(x,0)&&sample(x,sy))top++;
    if(sample(x,h-1)&&sample(x,h-1-sy))bottom++;
  }
  const x=left/count>=.75&&right/count>=.75;
  const y=top/count>=.75&&bottom/count>=.75;
  return x&&y?'xy':x?'x':y?'y':'';
}
const jfDeskPlateDone=new WeakSet();
function jfDeskKnockOutPlate(img){
  if(!img||jfDeskPlateDone.has(img))return;
  // Small character bitmaps must stay legible and in the text flow. Do not
  // transform their URL into a full-page processed photograph.
  if(img.classList?.contains('jfInlineGlyph')){img.dataset.jfPlate='glyph';return;}
  if(!img.naturalWidth||!img.complete)return;
  if(img.dataset.jfPlate==='skip')return;
  jfDeskPlateDone.add(img);
  try{
    const maxW=1600;
    const scale=Math.min(1,maxW/img.naturalWidth);
    const c=document.createElement('canvas');
    c.width=Math.max(1,Math.round(img.naturalWidth*scale));
    c.height=Math.max(1,Math.round(img.naturalHeight*scale));
    const ctx=c.getContext('2d',{willReadFrequently:true});
    ctx.drawImage(img,0,0,c.width,c.height);
    const frame=ctx.getImageData(0,0,c.width,c.height);
    const px=frame.data;
    const total=px.length/4;
    let pale=0;
    for(let i=0;i<px.length;i+=4){
      if(0.299*px[i]+0.587*px[i+1]+0.114*px[i+2]>230)pale++;
    }
    // Only plates with a large pale field are keyed; photos that bleed to the
    // edge keep their own tone, and line art on white is exactly the target.
    if(pale/total<0.22){
      // Never fade an opaque photographic border unless multiple edge samples
      // confirm pale paper all the way 1.9% into those particular sides.
      img.dataset.jfPlate='skip';
      const edge=jfDeskPalePlateEdges(px,c.width,c.height);
      if(edge)img.dataset.jfPlateEdge=edge;
      else delete img.dataset.jfPlateEdge;
      return;
    }
    for(let i=0;i<px.length;i+=4){
      const l=0.299*px[i]+0.587*px[i+1]+0.114*px[i+2];
      if(l>=234){px[i+3]=0;}
      else if(l>212){px[i+3]=Math.round((234-l)/22*255);}
    }
    ctx.putImageData(frame,0,0);
    img.src=c.toDataURL('image/webp',0.94);
    img.dataset.jfPlate='done';
  }catch(error){
    img.dataset.jfPlate='skip';
  }
}
function jfDeskKnockOutPlates(root){
  if(!root||!root.querySelectorAll)return;
  for(const img of root.querySelectorAll('img:not([data-jf-plate])'))jfDeskKnockOutPlate(img);
}

// v7.71 · A full-page plate is different from a prose page which merely owns
// an illustration. Classify the already-paginated blocks without rewriting or
// remeasuring any of them; body paragraphs and captions stay untouched.
function jfDeskIsPlateOnlyPage(page){
  if(!Array.isArray(page)||page.length<1||page.length>2)return false;
  let images=0;
  for(const block of page){
    const node=block?.node;
    if(!node)return false;
    if(node.classList?.contains('jfInlineGlyph')||node.querySelector?.('img.jfInlineGlyph'))return false;
    const count=(node.tagName==='IMG'?1:(node.querySelectorAll?.('img').length||0));
    if(count>1)return false;
    images+=count;
    if(images>1)return false;
    const text=(node.textContent||'').trim();
    if(count){
      const caption=(node.querySelector?.('figcaption')?.textContent||'').trim();
      if(text.length>100||(text&&(!caption||text!==caption)))return false;
    }else if(!jfDeskIsCaption(node))return false;
  }
  return images===1;
}
// Two genuine photographs plus their short captions form an illustrated
// plate, not a prose page. This is a paint-only classification after measured
// pagination. Never center a page with ordinary narrative or glyph bitmaps.
function jfDeskIsPlateGalleryPage(page){
  if(!Array.isArray(page)||page.length<2||page.length>4)return false;
  let pictures=0;
  for(const block of page){
    const node=block?.node;
    if(!node||node.classList?.contains('jfInlineGlyph')||
       node.querySelector?.('img.jfInlineGlyph'))return false;
    const count=(node.tagName==='IMG'?1:(node.querySelectorAll?.('img').length||0));
    if(count>1)return false;
    if(count===0){
      if(!jfDeskIsCaption(node))return false;
      continue;
    }
    const content=(node.textContent||'').trim();
    const caption=(node.querySelector?.('figcaption')?.textContent||'').trim();
    if(content.length>100||(content&&(!caption||content!==caption)))return false;
    pictures++;
  }
  return pictures===2;
}
// A chapter built from individual manga panels must NOT become one panel
// per physical leaf. But its already-composed page should still retain the
// original line art; never put several large images through Canvas knock-out.
function jfDeskIsGraphicScanPage(page){
  if(!Array.isArray(page)||!page.length)return false;
  let pictures=0,letters=0;
  for(const block of page){
    const node=block?.node;
    if(!node||node.querySelector?.('img.jfInlineGlyph'))return false;
    const imgs=node.tagName==='IMG'?[node]:Array.from(node.querySelectorAll?.('img')||[]);
    if(imgs.some(img=>img.classList?.contains('jfInlineGlyph')))return false;
    pictures+=imgs.length;
    letters+=String(node.textContent||'').replace(/[\s\u00a0\u3000]/g,'').length;
    if(letters>Math.max(90,pictures*35))return false;
  }
  return pictures>=2&&letters<=Math.max(90,pictures*35);
}
// v7.73 · Read-only diagnosis when the EPUB doesn't match our conservative
// classifiers. It describes the actual visible DOM without private book HTML.
window.JFReaderGlyphAudit=()=>{
  const root=document.getElementById('jfPageView');
  if(!root)return {error:'paper-book view unavailable'};
  const pictures=Array.from(root.querySelectorAll('.jfSheet .jfSheetBody img')).map(img=>{
    const r=img.getBoundingClientRect(),cs=getComputedStyle(img);
    return {side:img.closest('.jfSheet')?.dataset?.side||'',
      alt:String(img.alt||'').slice(0,40),natural:[img.naturalWidth,img.naturalHeight],
      authored:[img.dataset.jfSourceWidth||null,img.dataset.jfSourceHeight||null],
      displayed:[Math.round(r.width),Math.round(r.height)],
      classification:img.dataset.jfInlineGlyph||null,
      crop:img.dataset.jfGlyphCrop||null,
      bridge:img.dataset.jfGlyphBridge||null,
      display:cs.display,context:img.parentElement?.textContent?.trim().slice(0,60)||''};
  });
  const abnormalText=Array.from(root.querySelectorAll('.jfSheet .jfSheetBody *'))
    .filter(el=>el.children.length===0&&(el.textContent||'').trim().length>0&&
      (el.textContent||'').trim().length<=2&&
      parseFloat(getComputedStyle(el).fontSize)>28).slice(0,16)
    .map(el=>({tag:el.tagName,text:el.textContent?.trim(),
      size:getComputedStyle(el).fontSize}));
  return {version:'7.73',pictures,abnormalText,
    note:'If anomalous glyphs remain, inspect their source element and EPUB dimensions rather than guessing CSS.'};
};
window.JFComicDiagnostics=()=>({
  version:'7.126',bookId:jfDeskBook?.id||null,
  active:jfDeskPageIndex,
  leaves:jfDeskPages.length,
  comicLeaves:jfDeskPages.filter(p=>p.length===1&&p[0]?.comic).length,
  visibleSides:Array.from(document.querySelectorAll('#jfPageView .jfSheet'))
    .filter(el=>!el.hidden).map(el=>({
      side:el.dataset.side,
      comic:el.classList.contains('jf-comic-leaf'),
      gallery:el.classList.contains('jf-comic-gallery')
    })),
  decoded:window.JFComicPages?.stats()
});
// Comic enhancement is local to the reader. The paper shell remains unchanged
// and toggling it never re-paginates or modifies original EPUB pixels.
let jfDeskComicEnhanced=true;
try{jfDeskComicEnhanced=localStorage.getItem('jf-comic-enhanced')!=='0';}catch{}
jfReader.classList.toggle('jf-comic-enhanced',jfDeskComicEnhanced);
document.getElementById('jfReadComicEnhance')?.addEventListener('click',()=>{
  jfDeskComicEnhanced=!jfDeskComicEnhanced;
  jfReader.classList.toggle('jf-comic-enhanced',jfDeskComicEnhanced);
  const control=document.getElementById('jfReadComicEnhance');
  control?.setAttribute('aria-pressed',String(jfDeskComicEnhanced));
  if(control)control.title=jfDeskComicEnhanced?'漫画显示优化：开':'漫画显示优化：关';
  try{localStorage.setItem('jf-comic-enhanced',jfDeskComicEnhanced?'1':'0');}catch{}
  if(jfDeskPaged)jfDeskPagedRender();
});
// v7.122 · Three bounded, laid-out text-face pairs. A cached page turn
// toggles the active face instead of reparenting an entire printed page.
let jfDeskFacePool=null,jfDeskFaceTask=0,jfDeskFaceEpoch=0;
const jfDeskFaceMetrics={hit:0,miss:0,prepares:0,turns:0,renderMs:[]};
function jfDeskDropFaces(){
  ++jfDeskFaceEpoch;
  if(jfDeskFaceTask){
    if(typeof cancelIdleCallback==='function')cancelIdleCallback(jfDeskFaceTask);
    else clearTimeout(jfDeskFaceTask);
    jfDeskFaceTask=0;
  }
  const pool=jfDeskFacePool;
  if(!pool)return;
  const active=pool.slots[pool.active];
  for(const slot of pool.slots){
    if(slot!==active){slot.left.remove();slot.right.remove();}
    else for(const [node,id] of [[slot.left,'jfSheetLeft'],[slot.right,'jfSheetRight']]){
      node.id=id;node.inert=false;node.removeAttribute('aria-hidden');
      node.classList.remove('jf-face-buffer');
      delete node.dataset.jfFaceActive;
      node.replaceChildren();
    }
  }
  jfDeskFacePool=null;
}
function jfDeskFaces(){
  const old=jfDeskFacePool;
  if(old&&(old.session!==jfDeskSession||old.book!==jfDeskBook?.id||
     old.signature!==jfDeskPagesSig||!old.slots[old.active].left.isConnected))
    jfDeskDropFaces();
  if(jfDeskFacePool)return jfDeskFacePool;
  const left=document.getElementById('jfSheetLeft');
  const right=document.getElementById('jfSheetRight');
  if(!left||!right)return null;
  const pool={slots:[{left,right,index:-1,pageA:null,pageB:null}],active:0,
    session:jfDeskSession,book:jfDeskBook?.id,signature:jfDeskPagesSig};
  for(const node of [left,right]){
    node.classList.add('jf-face-buffer');node.dataset.jfFaceActive='true';
    node.inert=false;node.setAttribute('aria-hidden','false');
  }
  const make=node=>{
    const copy=node.cloneNode(false);
    copy.removeAttribute('id');
    copy.classList.add('jf-face-buffer');
    copy.dataset.jfFaceActive='false';
    copy.inert=true;copy.setAttribute('aria-hidden','true');
    node.parentElement.insertBefore(copy,node.nextSibling);
    return copy;
  };
  for(let i=0;i<2;i++)pool.slots.push({left:make(left),right:make(right),
    index:-1,pageA:null,pageB:null});
  jfDeskFacePool=pool;
  return pool;
}
function jfDeskFaceMatches(slot,index,two){
  return slot.index===index&&slot.pageA===jfDeskPages[index]&&
    slot.pageB===(two?jfDeskPages[index+1]:null);
}
function jfDeskPrepareFace(slot,index,two){
  const pageA=jfDeskPages[index]||[];
  const pageB=two?(jfDeskPages[index+1]||[]):[];
  slot.left.replaceChildren(...pageA.map(x=>x.node.cloneNode(true)));
  slot.right.replaceChildren(...pageB.map(x=>x.node.cloneNode(true)));
  const heading=page=>jfDeskOutline?.chapters?.[page?.[0]?.chapter]?.title||'';
  slot.left.dataset.running=heading(pageA);
  slot.right.dataset.running=pageB.length?heading(pageB):'';
  slot.index=index;slot.pageA=jfDeskPages[index];
  slot.pageB=two?jfDeskPages[index+1]:null;
  jfDeskFaceMetrics.prepares++;
}
function jfDeskShowFace(index,two){
  const pool=jfDeskFaces();
  if(!pool)return null;
  let slot=pool.slots.find(x=>jfDeskFaceMatches(x,index,two));
  if(slot)jfDeskFaceMetrics.hit++;
  else{
    jfDeskFaceMetrics.miss++;
    slot=pool.slots.find((x,i)=>i!==pool.active&&x.index<0)||
      pool.slots.filter((x,i)=>i!==pool.active)
        .sort((a,b)=>Math.abs(b.index-index)-Math.abs(a.index-index))[0]||
      pool.slots[pool.active];
    jfDeskPrepareFace(slot,index,two);
  }
  if(slot!==pool.slots[pool.active]){
    const old=pool.slots[pool.active];
    for(const el of [old.left,old.right]){
      el.removeAttribute('id');el.dataset.jfFaceActive='false';
      el.inert=true;el.setAttribute('aria-hidden','true');
    }
    slot.left.id='jfSheetLeft';slot.right.id='jfSheetRight';
    slot.left.dataset.jfFaceActive='true';
    slot.right.dataset.jfFaceActive='true';
    for(const el of [slot.left,slot.right]){
      el.inert=false;el.setAttribute('aria-hidden','false');
    }
    pool.active=pool.slots.indexOf(slot);
  }
  return slot;
}
function jfDeskWarmFaces(){
  if(!jfDeskPaged||jfReader.hidden||!jfDeskFacePool)return;
  const epoch=++jfDeskFaceEpoch;
  if(jfDeskFaceTask){
    if(typeof cancelIdleCallback==='function')cancelIdleCallback(jfDeskFaceTask);
    else clearTimeout(jfDeskFaceTask);
    jfDeskFaceTask=0;
  }
  const session=jfDeskSession,book=jfDeskBook?.id,sig=jfDeskPagesSig;
  const index=jfDeskPageIndex;
  const two=jfDeskPagedGeometry().two&&jfDeskPages.length>1;
  const step=two?2:1;
  const candidates=[index+step,index-step].filter(n=>n>=0&&n<jfDeskPages.length);
  const work=deadline=>{
    jfDeskFaceTask=0;
    if(epoch!==jfDeskFaceEpoch||jfDeskSession!==session||
       jfDeskBook?.id!==book||jfDeskPagesSig!==sig||
       jfDeskPageIndex!==index||jfReader.hidden)return;
    if(deadline&&deadline.timeRemaining()<5){enqueue();return;}
    const pool=jfDeskFacePool;
    if(!pool)return;
    window.JFPaperTextures?.warm(book,[{
      left:jfDeskPages[index],
      right:two?jfDeskPages[index+1]:null
    }]).catch(()=>{});
    window.JFComicPages?.warm(
      jfDeskPages.slice(index,index+step*3),session+'#'+book);
    for(const n of candidates){
      if(pool.slots.some(x=>jfDeskFaceMatches(x,n,two)))continue;
      const free=pool.slots.find((x,i)=>i!==pool.active&&!candidates.includes(x.index));
      if(!free)continue;
      jfDeskPrepareFace(free,n,two);
      // Force typography/layout while idle, not during the later click.
      free.left.getBoundingClientRect();
      if(two)free.right.getBoundingClientRect();
      window.JFPaperTextures?.warm(book,[{
        left:jfDeskPages[n],right:two?jfDeskPages[n+1]:null
      }]).catch(()=>{});
      break; // one spread per idle task, never clone many sheets in one frame
    }
    if(candidates.some(n=>!pool.slots.some(x=>jfDeskFaceMatches(x,n,two))))enqueue();
  };
  function enqueue(){
    jfDeskFaceTask=typeof requestIdleCallback==='function'?
      requestIdleCallback(work):setTimeout(()=>work(null),65);
  }
  enqueue();
}
window.jfDeskPaintDiagnostics=()=>({
  ...jfDeskFaceMetrics,active:jfDeskPageIndex,
  prepared:jfDeskFacePool?.slots.map(x=>x.index)||[]
});
function jfDeskPagedRender(direction){
  const geo=jfDeskCachedGeometry||jfDeskPagedGeometry();
  const twoPages=geo.two&&jfDeskPages.length>1;
  const renderStart=performance.now();
  const face=jfDeskShowFace(jfDeskPageIndex,twoPages);
  const left=face?.left||document.getElementById('jfSheetLeft');
  const right=face?.right||document.getElementById('jfSheetRight');
  const pageA=jfDeskPages[jfDeskPageIndex]||[];
  const pageB=twoPages?(jfDeskPages[jfDeskPageIndex+1]||[]):[];
  // Scanner pages bypass photographic knock-out and occupy nearly the whole
  // physical sheet. Only the active leaf changes its paper geometry.
  const comicA=pageA.length===1&&!!pageA[0].comic;
  const comicB=pageB.length===1&&!!pageB[0].comic;
  const galleryA=!comicA&&jfDeskIsGraphicScanPage(pageA);
  const galleryB=!comicB&&jfDeskIsGraphicScanPage(pageB);
  left.parentElement.classList.toggle('jf-comic-leaf',comicA);
  right.parentElement.classList.toggle('jf-comic-leaf',comicB);
  left.parentElement.classList.toggle('jf-comic-gallery',galleryA);
  right.parentElement.classList.toggle('jf-comic-gallery',galleryB);
  // Pure photo pages receive an optical centre without altering page-engine
  // measurements; a chapter ending with one photo no longer hugs the top.
  left.parentElement.classList.toggle('jf-plate-only',!comicA&&jfDeskIsPlateOnlyPage(pageA));
  right.parentElement.classList.toggle('jf-plate-only',!comicB&&jfDeskIsPlateOnlyPage(pageB));
  left.parentElement.classList.toggle('jf-plate-gallery',!comicA&&jfDeskIsPlateGalleryPage(pageA));
  right.parentElement.classList.toggle('jf-plate-gallery',!comicB&&jfDeskIsPlateGalleryPage(pageB));
  // One deterministic texture group per real two-page spread, not guessed parity.
  if(window.JFPaperTextures){
    const paper=window.JFPaperTextures,bookId=jfDeskBook?.id;
    paper.applySpread(left.parentElement,right.parentElement,bookId,pageA,pageB,twoPages);
    // Warm decoded photographic neighbors in the idle face-preparation task,
    // never perform ten expensive image-cache lookups in a page-turn frame.
  }
  if(!face){
    left.replaceChildren(...pageA.map(x=>x.node));
    right.replaceChildren(...pageB.map(x=>x.node));
  }
  window.JFEpubPaperToc?.renderNotes?.(left,right,jfDeskPaperNotes);
  const first=pageA[0]||pageB[0];
  if(first)jfDeskChapter=first.chapter;
  window.JFEpubPaperToc?.sync();
  // Never rasterize, recolor or re-encode black-and-white comic scans.
  // The legacy per-pixel canvas pass was particularly expensive on large JPGs.
  if(comicA)window.JFComicPages?.decorate(left,jfDeskSession+'#'+jfDeskBook?.id,
    jfDeskComicEnhanced);
  else if(!galleryA)jfDeskKnockOutPlates(left);
  if(comicB)window.JFComicPages?.decorate(right,jfDeskSession+'#'+jfDeskBook?.id,
    jfDeskComicEnhanced);
  else if(!galleryB)jfDeskKnockOutPlates(right);
  const comicVisible=comicA||comicB||galleryA||galleryB;
  const comicControl=document.getElementById('jfReadComicEnhance');
  if(comicControl){
    comicControl.hidden=!comicVisible;
    comicControl.setAttribute('aria-pressed',String(jfDeskComicEnhanced));
  }
  // Folio and running head: page numbers follow the book, the head follows the chapter.
  const leftSheet=left.parentElement, rightSheet=right.parentElement;

  const runningTitle=page=>{const chapter=page?.[0]?.chapter??jfDeskChapter;
    return jfDeskOutline?.chapters?.[chapter]?.title||'';};
  left.dataset.running=runningTitle(pageA);
  right.dataset.running=pageB.length?runningTitle(pageB):'';
  const sel=document.getElementById('jfReadChapters');
  if(sel)sel.value=String(jfDeskChapter);
  // Reading progress drives how much paper is stacked on each outer edge: the
  // left edge thickens as pages are read, the right one thins out.
  // Thickness is a statement about the book, not about the mounted array.
  //   read stack   = sheets physically before this spread
  //   unread stack = sheets physically after it
  // The folio number must also be a book-wide number; jfDeskPageIndex is only an
  // index into whatever chapters happen to be mounted.
  const book=jfDeskBookPages;
  const pageA0=jfDeskPages[jfDeskPageIndex]||[];
  const chapterOfPage=pageA0[0]?pageA0[0].chapter:jfDeskChapter;
  // A page is exact if its text-start anchor matches the full-book physical
  // census, or if the mounted window is a contiguous prefix of the book.
  // A window that begins mid-leaf must NOT guess chapter-based page numbers.
  const leftPageNumber=jfDeskExactPhysicalFolio(pageA0,jfDeskPageIndex);
  const rightPageNumber=pageB.length?
    jfDeskExactPhysicalFolio(pageB,jfDeskPageIndex+1):null;
  const exactNumber=leftPageNumber!=null;
  if(jfDeskOutline.format==='TXT'){
    // A one-chapter TXT may contain hundreds of leaves. Its chapter bounds
    // cannot determine whether the visible spread can turn.
    const prev=document.getElementById('jfReadPrev'),next=document.getElementById('jfReadNext');
    const active=document.activeElement;
    prev.disabled=jfDeskPageIndex===0;
    next.disabled=jfDeskPageIndex+(twoPages?2:1)>=jfDeskPages.length;
    if((active===prev||active===next)&&active.disabled)jfDeskFocusBody();
  }
  const folio=exactNumber?'第 '+leftPageNumber+(rightPageNumber!=null?' 至 '+rightPageNumber:'')+' 页':'';
  jfDeskLocation([left.dataset.running,folio].filter(Boolean).join('，'));
  for(const [sheet,num,side] of [[leftSheet,leftPageNumber,'左页'],[rightSheet,rightPageNumber,'右页']]){
    sheet.setAttribute('role','group');
    sheet.setAttribute('aria-label',num==null?side:'第 '+num+' 页');
  }
  const totalSheets=book.total>0?book.total:0;
  const readPages=exactNumber?Math.max(0,leftPageNumber-1):0;
  const unreadPages=book.exact&&rightPageNumber!=null?
    Math.max(0,totalSheets-rightPageNumber):0;
  // A source-text anchor is stable under census updates and reopened chapter
  // windows. Exact folio counts are independent metadata, not a new percent.
  const progress=jfDeskStableReadingProgress(chapterOfPage,pageA0[0]?.offset);
  const stacks=jfDeskStackForProgress(progress);
  const readVisible=progress>0;
  const unreadVisible=progress<1;
  const readWidth=readVisible?stacks.read.toFixed(1)+'px':'0px';
  const unreadWidth=unreadVisible?stacks.unread.toFixed(1)+'px':'0px';
  jfDeskStackState={total:totalSheets,exact:book.exact,left:leftPageNumber,right:rightPageNumber,
                    read:readPages,unread:unreadPages,readPx:readWidth,unreadPx:unreadWidth,
                    progress:Math.round(progress*100),progressExact:false,
                    folio:exactNumber?'exact':'pending',
                    bookId:jfDeskBook?.id,session:jfDeskSession,layout:jfDeskPagesSig,
                    page:pageA0};
  // Folio numbers are book-wide values, never the index into the mounted array.
  if(leftSheet){
    leftSheet.dataset.page=exactNumber?String(leftPageNumber):'';
    leftSheet.dataset.folioExact=exactNumber?'true':'false';
  }
  if(rightSheet){
    rightSheet.dataset.page=rightPageNumber!=null?String(rightPageNumber):'';
    rightSheet.dataset.folioExact=exactNumber?'true':'false';
  }
  // v7.154 · per-leaf paper aging: every folio gets its own foxing spots and
  // grain offset, derived deterministically from the book id + folio so the
  // same page always looks the same and no two pages look alike.
  const ageLeaf=(sheet,folio)=>{
    if(!sheet)return;
    const key=(jfDeskBook?.id||'jf')+'#'+String(folio??'');
    let h=2166136261;
    for(let i=0;i<key.length;i++){h^=key.charCodeAt(i);h=Math.imul(h,16777619);}
    const rand=()=>{h^=h<<13;h^=h>>>17;h^=h<<5;return(h>>>0)/4294967296;};
    sheet.style.setProperty('--jf-age-x1',(4+rand()*38).toFixed(1)+'%');
    sheet.style.setProperty('--jf-age-y1',(3+rand()*36).toFixed(1)+'%');
    sheet.style.setProperty('--jf-age-x2',(52+rand()*42).toFixed(1)+'%');
    sheet.style.setProperty('--jf-age-y2',(50+rand()*42).toFixed(1)+'%');
    sheet.style.setProperty('--jf-tex-x',Math.round(rand()*160)+'px');
    sheet.style.setProperty('--jf-tex-y',Math.round(rand()*160)+'px');
  };
  ageLeaf(leftSheet,leftPageNumber);
  ageLeaf(rightSheet,rightPageNumber);
  // v7.154 · ghost bleed: each leaf carries a reversed, blurred whisper of the
  // facing page, as if the ink had soaked through the paper. Text only, inert.
  const ghostLeaf=(sheet,source)=>{
    if(!sheet)return;
    let ghost=sheet.querySelector(':scope > .jfGhost');
    const text=source?source.innerText:'';
    if(!text.trim()){
      if(ghost)ghost.hidden=true;
      return;
    }
    if(!ghost){
      ghost=document.createElement('div');
      ghost.className='jfGhost';
      ghost.setAttribute('aria-hidden','true');
      sheet.insertBefore(ghost,sheet.firstChild);
    }
    ghost.hidden=false;
    if(ghost.textContent!==text)ghost.textContent=text;
  };
  ghostLeaf(leftSheet,twoPages?right:null);
  ghostLeaf(rightSheet,twoPages?left:null);
  // v7.156 · unified aging overlay for the photographed stock: pulp, foxing,
  // trimmed-edge oxidation and the overhead lamp live on the sheet
  // BACKGROUND, which the opaque photo covers completely. This inert layer
  // re-carries the physical-book aging ABOVE the photo and BELOW the text,
  // so the eight photo groups read as one aged volume.
  const agingLeaf=sheet=>{
    if(!sheet)return;
    let aging=sheet.querySelector(':scope > .jfAging');
    if(!aging){
      aging=document.createElement('div');
      aging.className='jfAging';
      aging.setAttribute('aria-hidden','true');
      sheet.insertBefore(aging,sheet.querySelector(':scope > .jfSheetBody')||null);
    }
  };
  agingLeaf(leftSheet);
  agingLeaf(rightSheet);
  const leftStack=left.parentElement&&left.parentElement.querySelector('.jfSheetStack');
  const rightStack=right.parentElement&&right.parentElement.querySelector('.jfSheetStack');
  if(leftStack)leftStack.style.setProperty('--jf-stack-w',readWidth);
  if(rightStack)rightStack.style.setProperty('--jf-stack-w',unreadWidth);
  const pageView=document.getElementById('jfPageView');
  pageView.style.setProperty('--jf-stack-read',readWidth);
  pageView.style.setProperty('--jf-stack-unread',unreadWidth);
  // No sheets, no stack: the element is removed from paint entirely, shadow included.
  if(leftStack){leftStack.dataset.empty=readVisible?'false':'true';leftStack.dataset.sheets=String(readPages);}
  if(rightStack){rightStack.dataset.empty=unreadVisible?'false':'true';rightStack.dataset.sheets=String(unreadPages);}
  // The physical book shell lives OUTSIDE the paper sheets. Keep its two
  // independent side/bottom edges in lockstep with the same book-wide census,
  // and remove each side completely when the sheet count reaches zero.
  for(const side of ['left','right']){
    const empty=side==='left'?!readVisible:!unreadVisible;
    for(const el of pageView.querySelectorAll('.jfBookPile[data-side="'+side+'"]')){
      el.dataset.empty=empty?'true':'false';
    }
  }
  // Only the old-paper variant replaces the former CSS faked paper piles with
  // matched original WebPs. The stage derives from the same book-wide progress
  // as the folio/census, never the mounted chapter window or local index.
  window.JFPaperCovers?.apply(pageView,jfDeskBook?.id,twoPages);
  // A light transition sells the turn without touching layout. Skipped when the
  // user asked for reduced motion or when the caller only re-renders in place.
  if(direction){
    // No forced synchronous layout or whole-sheet transform animation.
    const view=document.getElementById('jfPageView');
    view.classList.remove('jf-turning');
    clearTimeout(jfDeskTurnTimer);
  }
  jfDeskUpdateProgress();
  window.JFEpubSelection?.pageRendered?.();
  jfDeskFaceMetrics.turns++;
  jfDeskFaceMetrics.renderMs.push(performance.now()-renderStart);
  if(jfDeskFaceMetrics.renderMs.length>100)jfDeskFaceMetrics.renderMs.shift();
  jfDeskWarmFaces();
}
let jfDeskTurnTimer=0;
// Page counts behind each stack thickness; diagnostics only.
let jfDeskStackState=null;
// Mode and size changes re-measure every page. Paint a busy layer first, give the
// browser a frame to draw it, then do the expensive work after that frame.
let jfDeskBusyTimer=0;
// Its own token: the layout increments jfDeskPageGen internally, so that counter
// can never identify "my" request.
let jfDeskBusyToken=0;
async function jfDeskPagedRelayoutWithBusy(reason){
  if(!jfDeskPaged)return;
  const busy=document.getElementById('jfPageBusy');
  if(busy)busy.hidden=false;
  const token=++jfDeskBusyToken;
  try{
    await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
    await Promise.race([
      jfDeskPagedLayout(true,reason),
      new Promise(r=>{clearTimeout(jfDeskBusyTimer);jfDeskBusyTimer=setTimeout(r,4000);})
    ]);
  }catch(error){
    console.warn('[JustFun] 书页调整失败，保留当前页面',error);
  }finally{
    // A superseded request must not close the layer of the newest one.
    if(token===jfDeskBusyToken&&busy)busy.hidden=true;
  }
}
function jfDeskPagedTotal(){return jfDeskPages.length||1;}
// Explain abnormal whitespace: chapter end, an unsplittable image, or a split
// refused by the orphan/widow rule.
function jfDeskPagedReportFill(){
  const geo=jfDeskPagedGeometry();
  const two=jfDeskPages.length>1;
  const idx=jfDeskPageIndex;
  const pages=two?[jfDeskPages[idx],jfDeskPages[idx+1]].filter(Boolean):[jfDeskPages[idx]];
  const reasons={end:'chapter end',scaled:'scaled figure',oversized:'unsplittable block',split:'split'};
  const short=[];
  for(const page of pages){
    if(!page)continue;
    const h=page.reduce((s,b)=>{
      const el=b.node;const cs=getComputedStyle(el);
      return s+el.getBoundingClientRect().height+(parseFloat(cs.marginBottom)||0);
    },0);
    const fill=h/geo.innerH;
    if(fill<0.72){
      const flags=[...new Set(page.map(b=>reasons[b.scaled?'scaled':b.oversized?'oversized':b.split?'split':'end']).filter(Boolean))];
      short.push({fill:Math.round(fill*100),why:flags.join('/')});
    }
  }
  if(short.length)console.info('[JustFun] short page',JSON.stringify(short));
}
function jfDeskNextReadableAfterMounted(){
  if(!jfDeskFlow.length)return -1;
  let maxN=-1;for(const item of jfDeskFlow)if(item.n>maxN)maxN=item.n;
  const total=jfDeskOutline?.chapters.length||0;
  for(let n=maxN+1;n<total;n++)if(!jfDeskPaperOmittedChapter(n))return n;
  return -1;
}
function jfDeskForwardInflightAppend(){
  const prefix=jfDeskSession+'#'+jfDeskBook?.id+'#';
  const lastPublished=jfDeskPages[jfDeskPages.length-1]?.[0]?.chapter??-1;
  for(const [key,promise] of jfDeskAppendTasks){
    if(!key.startsWith(prefix))continue;
    const n=Number(key.slice(prefix.length));
    // The section can already be mounted while its page list is still being
    // measured. Waiting for this pending commit prevents a false "end of book".
    if(Number.isInteger(n)&&n>=lastPublished)return promise;
  }
  return null;
}
// Preload physical spreads, not a single XHTML chapter. Poetry anthologies
// often have one short poem per file; one outstanding pump owns look-ahead.
let jfDeskPrefetchTask=null;
function jfDeskPagedPrefetch(){
  if(jfDeskPrefetchTask||!jfDeskPaged||jfReader.hidden)return;
  const session=jfDeskSession,bookId=jfDeskBook?.id;
  const alive=()=>jfDeskPaged&&!jfReader.hidden&&jfDeskSession===session&&
    jfDeskBook?.id===bookId;
  const task=(async()=>{
    for(let attempts=0;attempts<8&&alive();attempts++){
      const step=(jfDeskPagedGeometry().two&&jfDeskPages.length>1)?2:1;
      const ready=Math.floor((jfDeskPages.length-1)/step)-
        Math.floor(jfDeskPageIndex/step);
      if(ready>=3)break;
      const inflight=jfDeskForwardInflightAppend();
      const n=inflight?-1:jfDeskNextReadableAfterMounted();
      if(!inflight&&n<0)break;
      const loaded=await (inflight||jfDeskFlowAppend(n));
      if(!alive())break;
      if(!inflight&&!loaded&&!jfDeskFlow.some(sec=>sec.n===n))break;
      if(typeof requestAnimationFrame==='function')
        await new Promise(resolve=>requestAnimationFrame(resolve));
    }
  })();
  jfDeskPrefetchTask=task;
  task.catch(error=>{if(alive())console.warn('[JustFun] 预载章节失败',error);})
    .finally(()=>{if(jfDeskPrefetchTask===task)jfDeskPrefetchTask=null;});
}
function jfDeskForwardBusy(value){
  if(typeof document==='undefined')return;
  const button=document.getElementById('jfReadNext');
  if(!button)return;
  button.classList.toggle('jf-next-waiting',!!value);
  button.setAttribute('aria-busy',String(!!value));
}
// Warm HTML only: a backward prefetch must NEVER change a visible leaf.
function jfDeskPrefetchPreviousHtml(){
  if(!jfDeskPaged||jfReader.hidden||!jfDeskFlow.length)return;
  const min=Math.min(...jfDeskFlow.map(sec=>sec.n));
  let warmed=0;
  for(let n=min-1;n>=0&&warmed<3;n--){
    if(jfDeskPaperOmittedChapter(n))continue;
    warmed++;
    jfDeskFlowFetchOnce(n).catch(()=>{});
  }
}
function jfDeskSpreadStamp(index,step){
  const leaf=jfDeskPages.slice(index,index+step);
  return leaf.flatMap(page=>(page||[]).map(block=>
    [block.chapter,block.offset||0,block.key||'',block.node?.textContent?.length||0].join(':')
  )).join('|');
}
function jfDeskSpreadReady(index,step){
  if(!jfDeskPages[index])return false;
  // Appending reflows the final leaf, even if it already contains text.
  // Wait for one leaf beyond the destination so a chapter joining the right
  // page cannot consume a second Next press at the very same position.
  if(index+step<jfDeskPages.length)return true;
  // At the true end even a lone left-hand page is complete.
  return jfDeskNextReadableAfterMounted()<0&&!jfDeskForwardInflightAppend();
}
// v7.103: a forward turn at the end of the mounted chapter window is not
// necessarily the end of the book. Save the requested turns, await the same
// append task as prefetch and commit each turn exactly once after pagination.
let jfDeskForwardPending=0,jfDeskForwardTask=null,jfDeskForwardGeneration=0;
// v7.121 · A burst of dozens of physical turns must produce at most ONE
// expensive printed DOM swap per animation frame. Page indices advance
// synchronously so commands still count exactly; paint catches up atomically.
let jfDeskPaintFrame=0,jfDeskPaintDirection=null;
function jfDeskPaintTurn(direction){
  jfDeskPaintDirection=direction;
  if(typeof requestAnimationFrame!=='function'){
    jfDeskPagedRender(direction);
    return;
  }
  if(jfDeskPaintFrame)return;
  const session=jfDeskSession,bookId=jfDeskBook?.id;
  jfDeskPaintFrame=requestAnimationFrame(()=>{
    jfDeskPaintFrame=0;
    if(!jfDeskPaged||jfReader.hidden||jfDeskSession!==session||
       jfDeskBook?.id!==bookId)return;
    jfDeskPagedRender(jfDeskPaintDirection);
  });
}
function jfDeskQueueForwardTurn(){
  jfDeskForwardPending=Math.min(8,jfDeskForwardPending+1);
  jfDeskForwardBusy(true);
  if(jfDeskForwardTask)return true;
  const bookId=jfDeskBook?.id,session=jfDeskSession,gen=jfDeskForwardGeneration;
  const alive=()=>jfDeskPaged&&!jfReader.hidden&&jfDeskSession===session&&
    jfDeskBook?.id===bookId&&jfDeskForwardGeneration===gen;
  const task=(async()=>{
    while(alive()&&jfDeskForwardPending>0){
      const step=(jfDeskPagedGeometry().two&&jfDeskPages.length>1)?2:1;
      const last=Math.floor((jfDeskPages.length-1)/step)*step;
      const aligned=Math.floor(jfDeskPageIndex/step)*step;
      if(aligned<last&&jfDeskSpreadReady(aligned+step,step)){
        jfDeskForwardPending--;
        jfDeskPageIndex=aligned+step;
        jfDeskLastPageTurn=Date.now();
        jfDeskPaintTurn('next');
        if(jfDeskPageIndex>=last-2)jfDeskPagedPrefetch();
        continue;
      }
      const beforeSpread=jfDeskSpreadStamp(aligned,step);
      const inflight=jfDeskForwardInflightAppend();
      const n=inflight?-1:jfDeskNextReadableAfterMounted();
      if(!inflight&&n<0){jfDeskForwardPending=0;break;} // actual final chapter
      try{
        const loaded=await (inflight||jfDeskFlowAppend(n));
        if(!alive())break;
        if(!inflight&&!loaded&&!jfDeskFlow.some(x=>x.n===n)){
          jfDeskForwardPending=0;break;
        }
        // If a concurrent layout superseded the append, publish it before
        // checking the boundary again. Empty chapters may yield zero pages.
        if(jfDeskPages.length<=last&&(inflight||jfDeskFlow.some(x=>x.n===n)))
          await jfDeskPagedLayout(true,'append');
        // The newly appended text can fill the currently visible RIGHT leaf.
        // That newly appearing content is the requested turn. Never skip it
        // just because the next *spread* is still beyond the mount boundary.
        if(jfDeskPageIndex===aligned&&
           jfDeskSpreadStamp(aligned,step)!==beforeSpread){
          jfDeskForwardPending--;
          continue;
        }
      }catch(error){
        if(alive())jfDeskMessage('下一章节加载失败：'+(error.message||error),true);
        jfDeskForwardPending=0;break;
      }
    }
  })();
  jfDeskForwardTask=task;
  task.catch(error=>{
    if(alive())jfDeskMessage('翻页失败：'+(error.message||error),true);
    jfDeskForwardPending=0;
  }).finally(()=>{
    if(jfDeskForwardTask===task)jfDeskForwardTask=null;
    if(!alive())jfDeskForwardPending=0;
    jfDeskForwardBusy(false);
  });
  return true;
}
// v7.120: queued backward navigation. No user click is silently dropped.
let jfDeskBackwardPending=0,jfDeskBackwardTask=null,jfDeskBackwardGeneration=0;
function jfDeskBackwardBusy(value){
  if(typeof document==='undefined')return;
  const button=document.getElementById('jfReadPrev');
  if(!button)return;
  button.classList.toggle('jf-prev-waiting',!!value);
  button.setAttribute('aria-busy',String(!!value));
}
function jfDeskQueueBackwardTurn(){
  if(!jfDeskFlow.length||!jfDeskPaged)return false;
  if(!jfDeskBackwardTask&&jfDeskPageIndex===0){
    let n=Math.min(...jfDeskFlow.map(sec=>sec.n))-1;
    while(n>=0&&jfDeskPaperOmittedChapter(n))n--;
    if(n<0)return false;
  }
  jfDeskBackwardPending=Math.min(8,jfDeskBackwardPending+1);
  jfDeskBackwardBusy(true);
  if(jfDeskBackwardTask)return true;
  const bookId=jfDeskBook?.id,session=jfDeskSession,gen=jfDeskBackwardGeneration;
  const alive=()=>jfDeskPaged&&!jfReader.hidden&&jfDeskSession===session&&
    jfDeskBook?.id===bookId&&jfDeskBackwardGeneration===gen;
  const task=(async()=>{
    let attempts=0;
    while(alive()&&jfDeskBackwardPending>0&&attempts++<32){
      const step=(jfDeskPagedGeometry().two&&jfDeskPages.length>1)?2:1;
      if(jfDeskPageIndex>=step){
        jfDeskPageIndex-=step;
        jfDeskBackwardPending--;
        jfDeskLastPageTurn=Date.now();
        jfDeskPaintTurn('prev');
        continue;
      }
      let n=Math.min(...jfDeskFlow.map(sec=>sec.n))-1;
      while(n>=0&&jfDeskPaperOmittedChapter(n))n--;
      if(n<0){jfDeskBackwardPending=0;break;}
      const oldPage=jfDeskPages[jfDeskPageIndex];
      const first=oldPage?.[0];
      if(!first){jfDeskBackwardPending=0;break;}
      const beforeStamp=jfDeskSpreadStamp(jfDeskPageIndex,step);
      try{
        jfDeskBackfillBusy=true;
        const added=await jfDeskFlowPrepend(n);
        if(!alive())break;
        if(!added||!jfDeskPublishedSections.includes(n)){
          jfDeskBackwardPending=0;
          jfDeskMessage('上一章节尚未完成排版，请重试',true);
          break;
        }
        const at=jfDeskPageForAnchor(jfDeskPages,first.chapter,first.offset||0,1);
        // When the former first page becomes RIGHT, the new facing LEFT
        // is already earlier. Otherwise move back by one entire spread.
        const target=Math.max(0,Math.floor((at-1)/step)*step);
        const changed=target!==jfDeskPageIndex||
          jfDeskSpreadStamp(target,step)!==beforeStamp;
        jfDeskPageIndex=target;
        if(changed){
          jfDeskBackwardPending--;
          jfDeskLastPageTurn=Date.now();
          jfDeskPaintTurn('prev');
          jfDeskPrefetchPreviousHtml();
        }
        // Empty prior XHTML contributes zero leaves: keep searching, not stuck.
      }catch(error){
        if(alive())jfDeskMessage('上一章节加载失败：'+(error.message||error),true);
        jfDeskBackwardPending=0;break;
      }finally{jfDeskBackfillBusy=false;}
    }
  })();
  jfDeskBackwardTask=task;
  task.catch(error=>{
    if(alive())jfDeskMessage('上一页恢复失败：'+(error.message||error),true);
    jfDeskBackwardPending=0;
  }).finally(()=>{
    if(jfDeskBackwardTask===task)jfDeskBackwardTask=null;
    if(!alive())jfDeskBackwardPending=0;
    jfDeskBackwardBusy(false);
  });
  return true;
}
function jfDeskPageTurn(delta){
  if(!jfDeskPaged||jfReader.hidden)return false;
  jfDeskLastPageTurn=Date.now();
  // Backtracking cancels a deferred next; never jump forward behind the user.
  if(delta<0){jfDeskForwardPending=0;jfDeskForwardBusy(false);}
  else if(jfDeskBackwardTask){
    jfDeskBackwardPending=0;jfDeskBackwardGeneration++;
    return false;
  }
  const geo=jfDeskCachedGeometry||jfDeskPagedGeometry();
  const step=(geo.two&&jfDeskPages.length>1)?2:1;
  // The index must stay aligned to the spread grid, otherwise the last spread can
  // start on an odd page and repeat the page already shown beside it.
  const aligned=Math.floor(jfDeskPageIndex/step)*step;
  if(aligned!==jfDeskPageIndex)jfDeskPageIndex=aligned;
  const lastAligned=Math.floor((jfDeskPages.length-1)/step)*step;
  const next=Math.max(0,Math.min(lastAligned,jfDeskPageIndex+delta*step));
  if(delta>0&&next>jfDeskPageIndex&&!jfDeskSpreadReady(next,step))
    return jfDeskQueueForwardTurn();
  if(next===jfDeskPageIndex){
    if(delta>0)return (jfDeskForwardInflightAppend()||
      jfDeskNextReadableAfterMounted()>=0)?jfDeskQueueForwardTurn():false;
    return jfDeskQueueBackwardTurn();
  }
  jfDeskPageIndex=next;
  jfDeskPaintTurn(delta>0?'next':'prev');
  if(delta>0)jfDeskPagedPrefetch();
  return true;
}
async function jfDeskPagedToggle(){
  if(jfDeskPagedSwitchPromise)return jfDeskPagedSwitchPromise.catch(()=>false);
  if(jfReader.hidden||jfDeskRestoring||!jfDeskBook||!jfDeskOutline||jfDeskOutline.nativePdf)return false;
  const bookId=jfDeskBook.id,session=jfDeskSession;
  const oldMode=jfDeskPaged;
  const position=jfDeskCurrentPosition();
  const task=(async()=>{
    jfDeskPaged=!oldMode;
    jfDeskPageButtons();
    if(!jfDeskPaged){jfDeskCachedGeometry=null;jfDeskDropFaces();}
    jfReader.classList.toggle('paged',jfDeskPaged);
    jfDeskSyncTypographyControls();
    if(jfDeskPaged){
      // The printed sheets and the measurement host inherit from jfPageView,
      // NOT the continuous jfReadText element.
      const view=document.getElementById('jfPageView');
      view.style.setProperty('--jf-read-font',jfDeskFont+'px');
      view.style.setProperty('--jf-read-family',jfReadFamilyMap[jfDeskPrefs.family]||jfReadFamilyMap.serif);
      await jfDeskEnsureBookFonts();
    }
    window.JFEpubPaperToc?.close();window.JFEpubPaperToc?.sync();
    jfDeskPaperNotes.clear();
    window.JFPaperTextures?.syncButton();
    // Paper-book is a VIEW MODE, not a global theme preference. Switching one
    // book must not silently switch every other book into the paper theme.
    jfReader.classList.toggle('paper',jfDeskPaged||jfDeskPrefs.theme==='paper');
    const btn=document.getElementById('jfReadPaged');
    if(btn){btn.setAttribute('aria-pressed',String(jfDeskPaged));btn.classList.toggle('active',jfDeskPaged);}
    if(!jfDeskPaged){
      jfReadText.style.removeProperty('--jf-page-w');
      jfReadText.style.removeProperty('--jf-page-gap');
    }
    await jfDeskShowChapter(Math.max(0,position.chapter),position.ratio,position.offset,
      null,position.anchorY);
    if(jfDeskSession!==session||jfDeskBook?.id!==bookId)return false;
    if(jfDeskPaged&&!jfDeskPages.length)throw Error('纸书页尚未准备完成，无法保存阅读模式');
    const here=jfDeskCurrentPosition();
    // Save immediately, even if the user changes the view and closes without
    // turning/scrolling. The existing Workspace progress is already per book.
    await jfDeskMutate({action:'progress',bookId,chapter:here.chapter,
      ratio:here.ratio,offset:here.offset,anchorY:here.anchorY,scroll:here.scroll,
      mode:jfDeskPaged?'paged':'flow',total:jfDeskOutline.chapters.length});
    if(jfDeskSession!==session||jfDeskBook?.id!==bookId)return false;
    jfDeskMessage(jfDeskPaged?'纸书翻页：← → 或点击页面左右两侧':'已返回连续滚动');
    return true;
  })();
  jfDeskPagedSwitchPromise=task;
  try{return await task;}
  catch(error){
    if(jfDeskSession===session&&jfDeskBook?.id===bookId){
      clearTimeout(jfDeskProgressTimer);
      jfDeskPaged=oldMode;
      jfReader.classList.toggle('paged',oldMode);
      jfDeskSyncTypographyControls();
      jfDeskPageButtons();
      jfReader.classList.toggle('paper',oldMode||jfDeskPrefs.theme==='paper');
      window.JFPaperTextures?.syncButton();
      const btn=document.getElementById('jfReadPaged');
      if(btn){btn.setAttribute('aria-pressed',String(oldMode));btn.classList.toggle('active',oldMode);}
      // A failed write must not leave the DOM in the new mode with the button
      // saying old mode, or let the failed mode's debounce overwrite it later.
      try{await jfDeskShowChapter(Math.max(0,position.chapter),position.ratio,
        position.offset,null,position.anchorY);}catch{}
      jfDeskMessage('阅读模式切换失败：'+(error.message||error),true);
    }
    return false;
  }finally{
    if(jfDeskPagedSwitchPromise===task)jfDeskPagedSwitchPromise=null;
  }
}

document.getElementById('jfReadTheme').addEventListener('click',()=>{
  if(jfDeskPaged){jfDeskSyncTypographyControls();return;}
  jfDeskSetPref({theme:jfDeskPrefs.theme==='paper'?'dark':'paper'});
});
document.getElementById('jfReadPaged').addEventListener('click',jfDeskPagedToggle);
document.getElementById('jfReadImmersive').addEventListener('click',jfDeskImmersiveToggle);
// ---- v7.32 immersive reading ------------------------------------------------
// Hides the header/footer chrome; scrolling down keeps it hidden, scrolling up
// (or hovering the top strip) brings it back, matching the PDF reader habit.
let jfDeskImmersive=false,jfDeskImmersiveLast=0;
function jfDeskSyncImmersive(enabled){
  jfDeskImmersive=!!enabled;
  const btn=document.getElementById('jfReadImmersive');
  if(btn){btn.setAttribute('aria-pressed',String(jfDeskImmersive));btn.classList.toggle('active',jfDeskImmersive);}
  jfReader.classList.toggle('immersive-hidden',jfDeskImmersive);
  jfDeskImmersiveLast=jfReadCenter.scrollTop;
}
async function jfDeskImmersiveToggle(){
  if(jfReader.hidden)return;
  jfDeskSyncImmersive(!jfDeskImmersive);
  if(jfDeskImmersive&&document.activeElement?.matches?.('#jfReadImmersive:focus-visible'))jfDeskFocusBody();
  const tip=window.jfRelayClient?'轻点书页中央显示工具栏':'沉浸阅读：按 Esc 返回普通阅读';
  jfDeskMessage(jfDeskImmersive?tip:'已退出沉浸阅读');
  // Only paper-book geometry needs re-measuring; continuous mode is untouched.
  if(jfDeskPaged)await jfDeskPagedRelayoutWithBusy('immersive');
}
function jfDeskImmersiveOnScroll(){
  if(!jfDeskImmersive||jfReader.hidden)return;
  const top=jfReadCenter.scrollTop;
  if(top>jfDeskImmersiveLast+6)jfReader.classList.add('immersive-hidden');
  else if(top<jfDeskImmersiveLast-6)jfReader.classList.remove('immersive-hidden');
  jfDeskImmersiveLast=top;
}

document.getElementById('jfReadNotes').addEventListener('click',event=>{
  jfDeskOpenNotes();
  if(event.detail===0)document.getElementById('jfDeskNewNote').focus({preventScroll:true});
});
jfReader.addEventListener('focusin',event=>{
  if(jfDeskImmersive&&event.target.closest('.jfReaderHeader,.jfReadFooter')&&event.target.matches(':focus-visible'))
    jfReader.classList.remove('immersive-hidden');
});
document.getElementById('jfReadExcerpt').addEventListener('click',jfDeskExcerpt);
jfReadCenter.addEventListener('scroll',()=>{if(jfReader.hidden||jfDeskRestoring)return;
  jfDeskImmersiveOnScroll();
  if(jfDeskOutline?.nativePdf){jfPdfJsOnScroll();return;}
  if(jfDeskPaged){jfDeskUpdateProgress();return;}
  jfDeskUpdateProgress();
  jfDeskFlowOnScroll();
},{passive:true});
// In paged mode a click on the left/right half turns the page, unless the user
// was selecting text or hit an interactive element.
jfReadCenter.addEventListener('click',event=>{
  if(!jfDeskPaged||jfReader.hidden||jfDeskOutline?.nativePdf)return;
  // Dragging across the two printed leaves can dispatch a synthetic click
  // after the browser collapses its Selection. Never turn the page then.
  if(window.JFEpubSelection?.suppressTurn?.())return;
  if((window.getSelection()?.toString()||'').trim())return;
  if(event.target.closest('a,button,input,select,textarea,label,#jfEpubTocPane,#jfEpubNotePane'))return;
  const rect=jfReadCenter.getBoundingClientRect();
  jfDeskPageTurn(event.clientX<rect.left+rect.width/2?-1:1);
});
window.addEventListener('resize',()=>{if(jfDeskPaged&&!jfReader.hidden)jfDeskPagedRelayoutWithBusy('resize');});
document.addEventListener('keydown',event=>{
  if(event.target.closest?.('dialog[open]'))return;
  // Preserve the native Space action and allow cancelling a page-number edit.
  if(event.key===' '&&event.target.closest?.('button,summary,[role="button"]'))return;
  if(event.key==='Escape'&&event.target.id==='jfPdfGoPage')return;
  if(!jfReader.hidden && jfNotesPanel.hidden && !event.altKey && !event.ctrlKey && !event.metaKey &&
    !['INPUT','TEXTAREA','SELECT'].includes(document.activeElement?.tagName) &&
    !document.activeElement?.isContentEditable){
    const key=event.key;
    if(jfDeskPaged && (key==='ArrowRight'||key==='ArrowLeft'||key==='PageDown'||key==='PageUp'||key===' ')){
      jfDeskPageTurn(key==='ArrowLeft'||key==='PageUp'||(key===' '&&event.shiftKey)?-1:1);
      event.preventDefault();event.stopImmediatePropagation();return;
    }
    if(jfDeskOutline?.nativePdf && jfDeskPdfInfo && (key==='ArrowRight'||key==='ArrowLeft')){
      jfDeskShowPdfPage(jfDeskChapter+(key==='ArrowRight'||key==='PageDown'?1:-1));
      event.preventDefault();event.stopImmediatePropagation();return;
    }
    if(['PageDown','PageUp',' ','ArrowDown','ArrowUp'].includes(key)){
      const delta=(key==='PageUp'||key==='ArrowUp'||(key===' '&&event.shiftKey)?-1:1)*(key==='ArrowDown'||key==='ArrowUp'?120:Math.round(jfReadCenter.clientHeight*.84));
      jfReadCenter.scrollBy({top:delta,behavior:window.matchMedia('(prefers-reduced-motion:reduce)').matches?'auto':'smooth'});
      event.preventDefault();event.stopImmediatePropagation();return;
    }
    if(key==='Home'||key==='End'){
      jfReadCenter.scrollTo({top:key==='Home'?0:jfReadCenter.scrollHeight,behavior:'instant'});
      event.preventDefault();event.stopImmediatePropagation();return;
    }
  }
  if(event.key==='Escape'){
    if(jfPdfMarkMenu&&!jfPdfMarkMenu.hidden){jfPdfMarkMenuClose();event.stopImmediatePropagation();event.preventDefault();return;}
    if(!document.getElementById('jfPdfMarksList').hidden){jfPdfJsMarksListClose();event.stopImmediatePropagation();event.preventDefault();return;}
    if(!document.getElementById('jfPdfQuoteChooser').hidden){jfDeskQuoteDismiss();event.stopImmediatePropagation();event.preventDefault();return;}
    if(!document.getElementById('jfPdfCapturePanel').hidden||jfPdfJsState.capture){jfPdfJsCaptureClear();event.stopImmediatePropagation();event.preventDefault();return;}
    if(!jfNotesPanel.hidden){if(document.body.classList.contains('jfNotesMode')){document.querySelector('[data-media-kind=books]').click();}else jfDeskCloseNotes();event.stopImmediatePropagation();event.preventDefault();}
    else if(!jfReader.hidden&&jfDeskImmersive){
      // First Escape exits immersive reading without closing the book.
      jfDeskImmersiveToggle();event.stopImmediatePropagation();event.preventDefault();return;
    }
    else if(!jfReader.hidden&&window.jfRelayClient){
      document.getElementById('jfRelayReturn')?.focus({preventScroll:true});
      event.stopImmediatePropagation();event.preventDefault();
    }
    else if(!jfReader.hidden){jfDeskCloseReader();event.stopImmediatePropagation();event.preventDefault();}
  }
},true);

// v6.85 · Adjustable divider between the notes index and the writing canvas.
const jfNoteDivider=document.getElementById('jfDeskNotesDivider');
jfNoteDivider.setAttribute('aria-controls','jfDeskNoteList');
let jfNoteDividerDrag=null,jfNoteListWidth=null;
function jfNoteSplitLimits(){
  const panel=document.getElementById('jfDeskNotes');
  const css=getComputedStyle(panel),padding=parseFloat(css.paddingLeft)||0;
  const right=parseFloat(css.paddingRight)||0;
  const inner=Math.max(320,panel.clientWidth-padding-right);
  return {inner,padding,min:Math.min(155,inner*.3),max:inner*.45};
}
function jfNoteSplitApply(value){
  const panel=document.getElementById('jfDeskNotes');
  const bounds=jfNoteSplitLimits();
  const target=Math.max(bounds.min,Math.min(bounds.max,value));
  jfNoteListWidth=target;
  jfNoteDivider.setAttribute('aria-valuemin',String(Math.round(bounds.min)));
  jfNoteDivider.setAttribute('aria-valuemax',String(Math.round(bounds.max)));
  jfNoteDivider.setAttribute('aria-valuenow',String(Math.round(target)));
  jfNoteDivider.setAttribute('aria-valuetext',Math.round(target/bounds.inner*100)+'%');
  panel.style.setProperty('--jf-note-list-width',target+'px');
  requestAnimationFrame(()=>{
    const list=document.getElementById('jfDeskNoteList').getBoundingClientRect();
    const editor=document.getElementById('jfDeskEditor').getBoundingClientRect();
    const p=panel.getBoundingClientRect();
    const x=editor.left>list.right? (editor.left+list.right)/2:list.right+7;
    jfNoteDivider.style.left=(x-p.left)+'px';
  });
}
function jfNoteSplitInit(){
  if(!document.body.classList.contains('jfNotesMode'))return;
  const min=jfNoteSplitLimits();
  jfNoteSplitApply(jfNoteListWidth ?? Math.min(252,min.inner*.24));
}
jfNoteDivider.addEventListener('pointerdown',e=>{
  if(e.button!==0)return;
  e.preventDefault();e.stopPropagation();
  jfNoteDividerDrag={x:e.clientX,width:jfNoteListWidth||252};
  jfNoteDivider.classList.add('jfDragging');jfNoteDivider.setPointerCapture(e.pointerId);
});
jfNoteDivider.addEventListener('pointermove',e=>{
  if(!jfNoteDividerDrag)return;
  jfNoteSplitApply(jfNoteDividerDrag.width+e.clientX-jfNoteDividerDrag.x);
});
function jfNoteSplitEnd(){jfNoteDividerDrag=null;jfNoteDivider.classList.remove('jfDragging');}
jfNoteDivider.addEventListener('pointerup',jfNoteSplitEnd);
jfNoteDivider.addEventListener('pointercancel',jfNoteSplitEnd);
jfNoteDivider.addEventListener('keydown',e=>{
  if(e.key==='Home'||e.key==='End'){
    e.preventDefault();jfNoteSplitApply(e.key==='Home'?0:Infinity);return;
  }
  if(e.key==='ArrowLeft'||e.key==='ArrowRight'){
    e.preventDefault();jfNoteSplitApply((jfNoteListWidth||252)+(e.key==='ArrowRight'?14:-14));
  }
});
window.addEventListener('resize',jfNoteSplitInit);
requestAnimationFrame(jfNoteSplitInit);
