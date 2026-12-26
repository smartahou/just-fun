// By the time ResizeObserver runs, rotation may already have clamped scrollLeft.
// Keep the last reading point measured with a matching page and viewport width.
let jfRelayLastPdfAnchor=null;
function jfRelayPdfTarget(){
  const frame=jfReadCenter.getBoundingClientRect();
  return {clientX:frame.left+frame.width/2,clientY:frame.top+Math.min(frame.height*.35,240)};
}
function jfRelayPdfResizeAnchor(){
  const anchor=jfRelayLastPdfAnchor;
  if(anchor?.generation!==jfPdfJsState.generation||!jfPdfJsState.pages.has(anchor.index))return null;
  return {...anchor,...jfRelayPdfTarget()};
}
function jfRelayPdfAnchor(){
  const {clientX,clientY}=jfRelayPdfTarget();
  const anchor=jfPdfJsTakeZoomAnchor(clientX,clientY);
  if(anchor&&window.jfRelayClient===true){
    const page=jfPdfJsState.pages.get(anchor.index);
    if(page.el.style.width!==jfPdfJsPageWidth()+'px')return jfRelayPdfResizeAnchor()||anchor;
    jfRelayLastPdfAnchor={...anchor,generation:jfPdfJsState.generation};
  }
  return anchor;
}

// Only send a page/character anchor and presentation settings. Absolute scroll
// positions, the workspace and the contents of the book stay out of the QR state.
function jfRelayBookPosition(){
  if(jfReader.hidden||!jfDeskBook||!jfDeskOutline||jfDeskRestoring)return null;
  if(jfDeskOutline.nativePdf){
    // Match the reader's page indicator even when two pages share the viewport.
    const anchor=jfRelayPdfAnchor();
    if(!anchor||!jfPdfJsState.doc)return null;
    return {chapter:anchor.index,ratio:anchor.ratioY,x:anchor.ratioX,y:anchor.ratioY,
      zoom:jfDeskPdfZoom,night:jfPdfJsState.night,sharp:!!jfPdfJsState.sharp};
  }
  const here=jfDeskCurrentPosition();
  if(!jfDeskPaged&&!jfDeskFlow.length){
    const caret=jfDeskCaretInSection(jfReadText,jfReadCenter.getBoundingClientRect().top);
    if(caret)Object.assign(here,caret);
  }else if(jfDeskPaged&&!jfDeskFlow.length){
    here.ratio=Math.min(1,here.offset/Math.max(1,jfReadRawText.length));
  }
  const {chapter,ratio,mode,offset,anchorY}=here;
  const {font,side,theme,family}=jfDeskPrefs;
  return {chapter,ratio,mode,prefs:{font,side,theme,family},
    ...(Number.isSafeInteger(offset)?{offset}:{}),...(Number.isFinite(anchorY)?{anchorY}:{})};
}

function jfRelayReadPoint(value){
  if(!value||!Number.isSafeInteger(value.chapter)||value.chapter<0)throw Error('接力阅读位置无效');
  const bound=(n,min,max,fallback)=>Number.isFinite(n)?Math.max(min,Math.min(max,n)):fallback;
  const ratio=bound(value.ratio,0,1,0);
  const pref=value.prefs||{};
  return {
    chapter:value.chapter,ratio,mode:value.mode==='paged'?'paged':'flow',
    offset:Number.isSafeInteger(value.offset)&&value.offset>=0&&value.offset<=5000000?value.offset:null,
    anchorY:bound(value.anchorY,-200,500,null),
    x:bound(value.x,0,1,.5),y:bound(value.y,0,1,ratio),zoom:bound(value.zoom,.25,2.8,1),
    night:value.night===true,sharp:value.sharp===true,
    prefs:{
      font:Math.round(bound(pref.font,13,28,jfDeskPrefs.font)),
      side:Math.round(bound(pref.side,6,100,jfDeskPrefs.side)),
      family:typeof pref.family==='string'&&Object.hasOwn(jfReadFamilyMap,pref.family)?pref.family:jfDeskPrefs.family,
      theme:['paper','dark'].includes(pref.theme)?pref.theme:jfDeskPrefs.theme
    }
  };
}

async function jfRelaySeekPdf(point){
  const {doc}=jfPdfJsState;
  const index=Math.min(doc.numPages-1,point.chapter);
  // The virtual placeholder assumes portrait paper. Use PDF.js's cached page
  // dimensions before projecting the anchor, including for landscape scans.
  const page=await doc.getPage(index+1);
  if(doc!==jfPdfJsState.doc)return;
  await jfPdfJsPage(index,true);
  const record=jfPdfJsState.pages.get(index);
  if(doc!==jfPdfJsState.doc||!record?.el.isConnected)return;
  if(!record.canvas){
    const natural=page.getViewport({scale:1});
    record.el.style.height=Math.round(jfPdfJsPageWidth()*natural.height/natural.width)+'px';
  }
  jfPdfJsRestoreZoomAnchor({index,ratioX:point.x,ratioY:point.y,...jfRelayPdfTarget()});
  if(window.jfRelayClient===true)jfRelayPdfAnchor();
  jfPdfScan.schedule();
}

async function jfRelayOpenBook(book,position){
  if(window.jfRelayClient!==true||typeof book?.id!=='string'||!/^[a-f0-9]{16}$/.test(book.id))
    throw Error('接力书籍无效');
  const point=jfRelayReadPoint(position);
  jfDeskWorkspace=await jfDeskApi('workspace');
  jfDeskSaveFailed=false;
  jfDeskPrefs=point.prefs;
  jfApplyTextReadingPrefs();
  jfPdfJsState.night=point.night;
  jfPdfJsState.sharp=point.sharp?1:0;
  document.getElementById('jfPdfNight').setAttribute('aria-pressed',String(point.night));
  document.getElementById('jfPdfSharpen').setAttribute('aria-pressed',String(point.sharp));
  await jfDeskOpenReader(book.id,undefined,point);
  if(jfDeskBook?.id!==book.id||!document.getElementById('jfReadError').hidden)
    throw Error('接力书籍打开失败');
}

async function jfRelayApplyBookPosition(position){
  // On return keep this screen's font, zoom, reading mode and theme.
  if(jfReader.hidden||!jfDeskBook||!jfDeskOutline)return;
  const point=jfRelayReadPoint(position);
  if(jfDeskOutline.nativePdf){
    if(jfPdfJsState.doc)await jfRelaySeekPdf(point);
    return;
  }
  const chapter=Math.min(jfDeskOutline.chapters.length-1,point.chapter);
  await jfDeskShowChapter(chapter,point.ratio,point.offset,null,point.anchorY);
}

function jfRelayHoldBook(hold,resumeLocal=false){
  if(!hold&&!jfDeskProgressGate.held)return;
  const bookId=hold?jfDeskBook?.id:jfDeskProgressGate.bookId;
  if(!bookId)return;
  jfDeskProgressGate={bookId,held:!!hold};
  if(jfDeskBook?.id!==bookId)return;
  clearTimeout(jfDeskProgressTimer);
  jfDeskProgressSignature='';
  jfPdfJsState.pendingProgress=null;
  jfPdfJsState.lastSaved=-1;
  // Cancelling before the tablet claimed the QR must not lose a recent turn
  // whose normal 900 ms write was still pending when the dialog opened.
  if(!hold&&resumeLocal&&!jfReader.hidden){
    if(jfDeskOutline?.nativePdf)jfPdfJsDisplayPage(jfDeskChapter);
    else jfDeskUpdateProgress();
  }
}
