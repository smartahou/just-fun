/*
 * Just Fun v7.130 · EPUB source-mapped annotations.
 * Reader pages own source offsets; annotation is a view over those immutable
 * coordinates. No DOM mutation, source guessing, or layout work during drag.
 */
(function(){
'use strict';
const reader=document.getElementById('jfReader');
const center=document.getElementById('jfReadCenter');
if(!reader||!center)return;
const colors=['blue','mint','amber','rose','violet'];
const colorNames={amber:'茶褐',blue:'青蓝',mint:'草绿',rose:'淡红',violet:'灰紫'};
const LAST_COLOR_KEY='jf.epub.annotation.lastColor.v1';
let lastColor='amber';
try{
  const stored=localStorage.getItem(LAST_COLOR_KEY);
  if(colors.includes(stored))lastColor=stored;
}catch{}
reader.dataset.jfEpubSelectionColor=lastColor;
function rememberColor(color){
  if(!colors.includes(color))return;
  lastColor=color;
  reader.dataset.jfEpubSelectionColor=color;
  try{localStorage.setItem(LAST_COLOR_KEY,color);}catch{}
}
const menu=document.createElement('div');
menu.id='jfEpubSelectionMenu';
menu.className='jfEpubSelectionMenu';
menu.setAttribute('role','toolbar');
menu.setAttribute('aria-label','选中内容操作');
menu.hidden=true;
for(const [action,label] of [['copy','复制'],['mark','标记'],['note','加入笔记']]){
  const button=document.createElement('button');
  button.type='button';button.dataset.action=action;button.textContent=label;
  menu.append(button);
}
const palette=document.createElement('span');
palette.className='jfEpubColorPalette';
palette.setAttribute('role','group');
palette.setAttribute('aria-label','划线颜色');
for(const color of ['amber','blue','mint','rose','violet']){
  const button=document.createElement('button');
  button.type='button';button.dataset.color=color;
  button.title=colorNames[color]+'划线';
  button.setAttribute('aria-label',colorNames[color]+'划线');
  button.setAttribute('aria-pressed','false');
  palette.append(button);
}
menu.insertBefore(palette,menu.querySelector('[data-action=note]'));
reader.append(menu);
const key=color=>'jf-epub-mark-'+color;
const transient='jf-epub-selection';
let active=null,dragging=false,moved=false,pointerAt=null,dragEnded=0;
let imageDragStart=null;
let liveFrame=0,liveSelectedImages=[];
let dismissOnClick=false;
// Only a held text drag in the outer upper corner enters the cross-page path.
const EDGE_DWELL_MS=720;
let edgeTimer=0,edgeDirection=0,virtual=null,virtualFrame=0,lastDragPoint=null;
let dragSeed=null,edgeLocked=false,dragOriginInText=false;
let settleTimer=0,settleFrame=0,paintFrame=0,observerFrame=0;
let blockCache=null,sourceCache=new WeakMap(),resolvedLegacy=new WeakMap();
let imageCatalogCache=new WeakMap();
let viewGeneration=0,paintedMarks=[],lastPaintKey=null;
const metrics={selectEvents:0,dragEvents:0,settles:0,
  maps:0,redraws:0,skipped:0,paintMs:0,lastReasons:{},lastVisible:0};
const supported=()=>!!globalThis.CSS?.highlights&&typeof Highlight==='function';
const canRead=()=>!reader.hidden&&!!jfDeskBook&&!jfDeskOutline?.nativePdf;
const ready=()=>canRead()&&!jfDeskRestoring;
const current=()=>window.getSelection();
const selecting=()=>{const s=current();return !!s&&!s.isCollapsed;};
function stopEdge(){
  if(edgeTimer)clearTimeout(edgeTimer);
  edgeTimer=0;edgeDirection=0;
}
function stopVirtual(){
  stopEdge();
  if(virtualFrame)cancelAnimationFrame(virtualFrame);
  virtualFrame=0;virtual=null;lastDragPoint=null;
  dragSeed=null;edgeLocked=false;dragOriginInText=false;
  imageDragStart=null;
}
const cancelTimer=()=>{
  if(settleTimer)clearTimeout(settleTimer);settleTimer=0;
  if(settleFrame)cancelAnimationFrame(settleFrame);settleFrame=0;
};
function sourceFor(chapter){
  const section=jfDeskFlow.find(s=>s.n===chapter)?.el;
  if(!section)return null;
  let text=sourceCache.get(section);
  if(text===undefined){text=section.textContent;sourceCache.set(section,text);}
  return text;
}
function clearTransient(){
  if(liveFrame)cancelAnimationFrame(liveFrame);
  liveFrame=0;
  if(supported())CSS.highlights.delete(transient);
  for(const img of liveSelectedImages)img.removeAttribute('data-jf-epub-image-preview');
  liveSelectedImages=[];
}
function visibleImages(){
  const roots=jfDeskPaged?[
    document.getElementById('jfSheetLeft'),
    document.getElementById('jfSheetRight')
  ]:[jfReadText];
  return roots.flatMap(root=>Array.from(
    root?.querySelectorAll('img[data-jf-epub-image-index]')||[]));
}
function sourceImages(chapter){
  const sec=jfDeskFlow.find(x=>x.n===chapter)?.el;
  if(!sec)return [];
  let catalog=imageCatalogCache.get(sec);
  if(!catalog){
    catalog=Array.from(sec.querySelectorAll('img[data-jf-epub-image-index]'))
      .filter(img=>!img.classList.contains('jfInlineGlyph')&&
        img.hasAttribute('data-jf-epub-image-offset'))
      .map(img=>({chapter,imageIndex:Number(img.dataset.jfEpubImageIndex),
        offset:Number(img.dataset.jfEpubImageOffset),
        label:String(img.alt||'').trim().slice(0,120),original:img}))
      .filter(entry=>Number.isSafeInteger(entry.offset)&&entry.offset>=0);
    imageCatalogCache.set(sec,catalog);
  }
  return catalog;
}
function imageAt(x,y){
  const target=document.elementFromPoint(x,y);
  let img=target?.closest?.('img[data-jf-epub-image-index]');
  // Native hit-testing can land on the surrounding <p>/<figure>, especially
  // for white-matted and transparent postcard illustrations. Recognize the
  // printed picture's small local margin, never the entire sheet/figure.
  if(!img&&!target?.closest?.('figcaption')){
    const wrapper=target?.closest?.('figure,p,div');
    const candidates=wrapper?.querySelectorAll('img[data-jf-epub-image-index]');
    if(candidates?.length===1){
      const candidate=candidates[0],r=candidate.getBoundingClientRect();
      if(x>=r.left-18&&x<=r.right+18&&y>=r.top-18&&y<=r.bottom+18)
        img=candidate;
    }
  }
  return img&&!img.classList.contains('jfInlineGlyph')&&imageMarkRef(img)?img:null;
}
function imagesInSelection(chapter,start,end,nativeRange=null,focusImage=null,anchorImage=null){
  // The image has zero textContent length, so its immutable source offset
  // sits BETWEEN two text characters. An endpoint touching the image itself
  // is included explicitly; ordinary text ranges include interior pictures.
  if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end))return [];
  const contained=[];
  const nativeIds=new Set();
  if(nativeRange){
    for(const img of visibleImages()){
      if(Number(img.dataset.jfEpubImageChapter)===chapter&&
         nativeRange.intersectsNode(img))
        nativeIds.add(Number(img.dataset.jfEpubImageIndex));
    }
  }
  for(const entry of sourceImages(chapter)){
    const inside=entry.offset>start&&entry.offset<end;
    const focused=(focusImage?.chapter===chapter&&
      focusImage.imageIndex===entry.imageIndex)||
      (anchorImage?.chapter===chapter&&
      anchorImage.imageIndex===entry.imageIndex);
    const native=entry.offset>=start&&entry.offset<=end&&
      nativeIds.has(entry.imageIndex);
    if(inside||focused||native){
      contained.push({type:'epub-image',bookId:jfDeskBook.id,
        chapter,imageIndex:entry.imageIndex,label:entry.label});
    }
    if(contained.length>=24)break;
  }
  return contained;
}
function imageMarkRef(img){
  if(!img||img.tagName!=='IMG'||img.classList.contains('jfInlineGlyph')||
     (!jfReadText.contains(img)&&!document.getElementById('jfPageView')?.contains(img)))
    return null;
  const chapter=Number(img.dataset.jfEpubImageChapter);
  const imageIndex=Number(img.dataset.jfEpubImageIndex);
  if(!Number.isSafeInteger(chapter)||chapter<0||!Number.isSafeInteger(imageIndex)||
     imageIndex<0||!img.hasAttribute('data-jf-epub-image-index')||
     !img.hasAttribute('data-jf-epub-image-chapter'))return null;
  return {type:'epub-image',bookId:jfDeskBook.id,chapter,imageIndex,
    label:String(img.alt||'').trim().slice(0,120)};
}
function clearImageFocus(){
  active?.imageElement?.removeAttribute('data-jf-epub-image-active');
}
function clearPaint(){
  if(supported())for(const c of colors)CSS.highlights.delete(key(c));
  for(const img of visibleImages())img.removeAttribute('data-jf-epub-image-color');
  paintedMarks=[];lastPaintKey=null;
}
function invalidate(){
  blockCache=null;lastPaintKey=null;
  viewGeneration++;
}
function blocks(){
  if(blockCache)return blockCache;
  const result=[];
  if(jfDeskPaged){
    const two=jfDeskPagedGeometry().two;
    for(const [sheet,page] of [
      [document.getElementById('jfSheetLeft'),jfDeskPages[jfDeskPageIndex]||[]],
      [document.getElementById('jfSheetRight'),two?jfDeskPages[jfDeskPageIndex+1]||[]:[]]
    ]){
      if(!sheet)continue;
      for(let i=0;i<page.length;i++){
        const item=page[i],el=sheet.children[i];
        if(!el||item.comic||!Number.isSafeInteger(item.chapter))continue;
        const source=sourceFor(item.chapter);
        // The paginator joins an image-only <p> with its following caption
        // into a standalone <figure>. That figure is NOT a verbatim EPUB
        // text span: text nodes between siblings and trimmed caption edges
        // can change its aggregate textContent. Index the displayed caption
        // separately at the source position captured BEFORE pagination.
        // This is required for real image→caption→image mixed selections.
        if(el.classList.contains('jfPrintPlateWithCaption')){
          const caption=el.querySelector(
            ':scope > figcaption[data-jf-epub-caption-source-start]');
          const start=Number(caption?.dataset.jfEpubCaptionSourceStart);
          const ink=caption?.textContent||'';
          if(caption&&caption.hasAttribute('data-jf-epub-caption-source-start')&&
             Number.isSafeInteger(start)&&start>=0&&ink&&
             source?.slice(start,start+ink.length)===ink){
            result.push({el:caption,chapter:item.chapter,offset:start,
              len:ink.length,text:ink});
          }
          continue;
        }
        let offset=Number.isSafeInteger(item.sourceOffset)?item.sourceOffset:null;
        // Older page objects never carry explicit source coordinates. Use
        // their nominal offset ONLY when the original text matches exactly.
        if(offset===null&&Number.isSafeInteger(item.offset)&&
           source?.slice(item.offset,item.offset+el.textContent.length)===el.textContent)
          offset=item.offset;
        if(offset===null||source?.slice(offset,offset+el.textContent.length)!==el.textContent)
          continue;
        result.push({el,chapter:item.chapter,offset,len:el.textContent.length,
          text:el.textContent});
      }
    }
  }else{
    const sections=jfReadText.querySelectorAll('.jfEpubChapter[data-chapter]');
    if(sections.length){
      for(const el of sections)result.push({
        el,chapter:Number(el.dataset.chapter),offset:0,len:el.textContent.length,
        text:el.textContent
      });
    }else if(jfReadText.firstChild){
      result.push({el:jfReadText,chapter:jfDeskChapter,offset:0,
        len:jfReadText.textContent.length,text:jfReadText.textContent});
    }
  }
  metrics.maps++;
  blockCache=result;
  return result;
}
function owner(node){
  const el=node?.nodeType===1?node:node?.parentElement;
  if(!el)return null;
  return blocks().find(b=>b.el.contains(node))||null;
}
function indexFor(block){
  if(block.index)return block.index;
  const starts=new WeakMap(),nodes=[];
  const walker=document.createTreeWalker(block.el,NodeFilter.SHOW_TEXT);
  let node,at=0;
  while((node=walker.nextNode())){
    const len=node.nodeValue.length;
    starts.set(node,at);
    nodes.push({node,start:at,end:at+len});
    at+=len;
  }
  block.index={starts,nodes};
  return block.index;
}
function position(node,at){
  const block=owner(node);
  if(!block)return null;
  // Most caret hits and drag endpoints are text nodes: look up the cached
  // source index instead of rebuilding a DOM Range over the whole paragraph.
  if(node.nodeType===3){
    const start=indexFor(block).starts.get(node);
    if(start!==undefined){
      const offset=block.offset+start+at;
      return offset>=block.offset&&offset<=block.offset+block.len?
        {chapter:block.chapter,offset}:null;
    }
  }
  // Element boundary endpoints are uncommon; preserve their exact behavior.
  try{
    const prefix=document.createRange();
    prefix.selectNodeContents(block.el);
    prefix.setEnd(node,at);
    const offset=block.offset+prefix.toString().length;
    if(offset<block.offset||offset>block.offset+block.len)return null;
    return {chapter:block.chapter,offset};
  }catch{return null;}
}
function rangesFor(chapter,start,end){
  if(end<=start)return [];
  const source=sourceFor(chapter);
  if(typeof source!=='string')return [];
  const output=[];
  for(const block of blocks()){
    if(block.chapter!==chapter||block.offset>=end||
       block.offset+block.len<=start)continue;
    const from=Math.max(start,block.offset),to=Math.min(end,block.offset+block.len);
    const localStart=from-block.offset,localEnd=to-block.offset;
    if(block.text.slice(localStart,localEnd)!==source.slice(from,to))
      continue;
    // The visible leaf's text node index is built at most once per render.
    const {nodes}=indexFor(block);
    let lo=0,hi=nodes.length;
    while(lo<hi){
      const mid=(lo+hi)>>>1;
      if(nodes[mid].end<=localStart)lo=mid+1;else hi=mid;
    }
    const a=nodes[lo];
    let last=lo;
    while(last<nodes.length&&nodes[last].end<localEnd)last++;
    const z=nodes[last];
    if(!a||!z)continue;
    const range=document.createRange();
    try{
      range.setStart(a.node,localStart-a.start);
      range.setEnd(z.node,localEnd-z.start);
      if(range.toString()===source.slice(from,to))output.push(range);
    }catch{}
  }
  return output;
}
function virtualReference(){
  if(!virtual||!ready()||virtual.bookId!==jfDeskBook?.id||
     virtual.session!==jfDeskSession)return null;
  const source=sourceFor(virtual.chapter);
  if(typeof source!=='string')return null;
  const start=Math.min(virtual.anchor,virtual.focus);
  const end=Math.max(virtual.anchor,virtual.focus);
  if(end-start>5000)return null;
  if(end===start&&virtual.anchorImage){
    const ref={type:'epub-image',bookId:virtual.bookId,
      chapter:virtual.anchorImage.chapter,imageIndex:virtual.anchorImage.imageIndex,
      label:virtual.anchorImage.label||''};
    const imageElement=visibleImages().find(img=>
      Number(img.dataset.jfEpubImageChapter)===ref.chapter&&
      Number(img.dataset.jfEpubImageIndex)===ref.imageIndex)||
      (virtual.originElement?.isConnected?virtual.originElement:null);
    const rect=imageElement?.getBoundingClientRect()||virtual.originRect;
    return {ref,images:[ref],imageElement,
      rects:rect?[rect]:[],session:virtual.session};
  }
  if(end<=start)return null;
  const span=source.slice(start,end),text=span.trim();
  if(!text)return null;
  const leading=span.length-span.trimStart().length;
  const images=imagesInSelection(virtual.chapter,start,end,null,
    virtual.imageFocus,virtual.anchorImage);
  const point=virtual.lastRect||(lastDragPoint?{
    left:lastDragPoint.x,top:lastDragPoint.y,bottom:lastDragPoint.y,
    width:0,height:0}:null);
  return {ref:{bookId:virtual.bookId,chapter:virtual.chapter,
      anchorStart:start+leading,text},
    images,quoteText:text,rects:point?[point]:[],
    session:virtual.session};
}
function reference(){
  if(!ready())return null;
  if(active?.imageElement)return active;
  if(virtual)return virtualReference();
  const sel=current();
  if(!sel||sel.isCollapsed||sel.rangeCount!==1)return null;
  const range=sel.getRangeAt(0);
  const a=position(range.startContainer,range.startOffset);
  const z=position(range.endContainer,range.endOffset);
  if(!a||!z||a.chapter!==z.chapter||z.offset<=a.offset)return null;
  const source=sourceFor(a.chapter);
  if(typeof source!=='string')return null;
  const span=source.slice(a.offset,z.offset);
  const text=span.trim();
  if(!text||text.length>5000)return null;
  const start=a.offset+span.length-span.trimStart().length;
  if(source.slice(start,start+text.length)!==text)return null;
  // The browser may insert page headers/spine when a Range crosses leaves.
  // Canonical chapter text is the only valid durable selection value.
  const raw=range.toString().trim();
  const clean=s=>s.replace(/[\s\u00a0\u200b]+/g,'');
  const quoteText=clean(raw)===clean(text)?raw:text;
  // Measure only two endpoint glyphs, never the entire spread.
  const first=document.createRange(),last=document.createRange();
  const len=node=>node.nodeType===3?node.nodeValue.length:node.childNodes.length;
  first.setStart(range.startContainer,range.startOffset);
  first.setEnd(range.startContainer,Math.min(len(range.startContainer),range.startOffset+1));
  last.setStart(range.endContainer,Math.max(0,range.endOffset-1));
  last.setEnd(range.endContainer,range.endOffset);
  const rects=[first.getBoundingClientRect(),last.getBoundingClientRect()]
    .filter(r=>r.width>0&&r.height>0);
  const images=imagesInSelection(a.chapter,a.offset,z.offset,range);
  return {ref:{bookId:jfDeskBook.id,chapter:a.chapter,anchorStart:start,text},
    images,quoteText,rects,session:jfDeskSession};
}
function savedFor(ref){
  return (jfDeskWorkspace?.marks||[]).find(m=>
    m.type===(ref.type||'text')&&m.bookId===ref.bookId&&m.chapter===ref.chapter&&
    (ref.type==='epub-image'?m.imageIndex===ref.imageIndex:
      m.anchorStart===ref.anchorStart&&m.text===ref.text))||null;
}
function markOffset(mark){
  const source=sourceFor(mark.chapter);
  if(!source||!mark.text||!Number.isSafeInteger(mark.anchorStart))return null;
  if(source.slice(mark.anchorStart,mark.anchorStart+mark.text.length)===mark.text)
    return mark.anchorStart;
  if(resolvedLegacy.has(mark))return resolvedLegacy.get(mark);
  // Legacy v7.129 wrong anchors are accepted only if the entire excerpt
  // appears exactly once in the original chapter; never guess duplicates.
  const at=source.indexOf(mark.text);
  const resolved=at>=0&&source.indexOf(mark.text,at+1)<0?at:null;
  resolvedLegacy.set(mark,resolved);
  return resolved;
}
function paint(){
  paintFrame=0;
  if(!ready()||!supported()||selecting())return;
  const now=performance.now();
  const present=blocks();
  const images=visibleImages();
  const chapters=new Set(present.map(b=>b.chapter));
  for(const img of images)chapters.add(Number(img.dataset.jfEpubImageChapter));
  const marks=(jfDeskWorkspace?.marks||[]).filter(m=>
    (m.type==='text'||m.type==='epub-image')&&
    m.bookId===jfDeskBook.id&&chapters.has(m.chapter));
  const sig=viewGeneration+'|'+jfDeskBook.id+'|'+marks.map(m=>
    m.type+':'+m.chapter+':'+(m.type==='epub-image'?m.imageIndex:
      m.anchorStart+':'+m.text)+':'+(m.color||'blue')).join('\x1f');
  if(sig===lastPaintKey)return;
  const output=new Map(colors.map(c=>[c,[]]));
  const visible=[];
  const reasons={};
  const imageColors=new Map();
  for(const mark of marks){
    if(mark.type==='epub-image'){
      imageColors.set(mark.chapter+':'+mark.imageIndex,
        colors.includes(mark.color)?mark.color:'blue');
      continue;
    }
    const from=markOffset(mark);
    if(from===null){
      reasons.unresolved=(reasons.unresolved||0)+1;continue;
    }
    const spans=rangesFor(mark.chapter,from,from+mark.text.length);
    if(!spans.length){
      reasons.notVisible=(reasons.notVisible||0)+1;continue;
    }
    // The server stores blue as an omitted color field.
    const color=mark.color||'blue';
    const col=colors.includes(color)?color:'blue';
    output.get(col).push(...spans);
    visible.push({mark,from,to:from+mark.text.length});
  }
  // Compute the COMPLETE next state first. Replace each registry entry
  // atomically; never clear every mark before checking the next ranges.
  for(const col of colors){
    const ranges=output.get(col);
    if(ranges.length)CSS.highlights.set(key(col),new Highlight(...ranges));
    else CSS.highlights.delete(key(col));
  }
  for(const img of images){
    const saved=imageColors.get(img.dataset.jfEpubImageChapter+':'+
      img.dataset.jfEpubImageIndex);
    if(saved)img.dataset.jfEpubImageColor=saved;
    else img.removeAttribute('data-jf-epub-image-color');
  }
  paintedMarks=visible;lastPaintKey=sig;
  metrics.redraws++;metrics.skipped+=Object.values(reasons).reduce((a,b)=>a+b,0);
  metrics.lastReasons=reasons;metrics.lastVisible=visible.length;
  metrics.paintMs=performance.now()-now;
}
function schedulePaint(force=false){
  if(force)lastPaintKey=null;
  if(paintFrame)cancelAnimationFrame(paintFrame);
  paintFrame=requestAnimationFrame(paint);
}
function resetSelection(removeNative){
  cancelTimer();stopVirtual();dismissOnClick=false;
  clearImageFocus();
  active=null;menu.hidden=true;
  reader.classList.remove('jfEpubSelecting');
  clearTransient();
  if(removeNative)current()?.removeAllRanges();
  schedulePaint();
}
function placeMenu(snap,near=null){
  const mark=snap.savedMark||savedFor(snap.ref);
  menu.querySelector('[data-action=copy]').textContent=snap.imageElement?
    '复制图片':snap.images?.length?'复制图文':'复制';
  menu.querySelector('[data-action=mark]').textContent=mark?'取消标记':'标记';
  for(const button of palette.querySelectorAll('[data-color]')){
    button.setAttribute('aria-pressed',String(
      (mark?(mark.color||'blue'):lastColor)===button.dataset.color));
  }
  menu.hidden=false;
  const width=menu.offsetWidth||230,height=menu.offsetHeight||44;
  const rect=near||snap.rects?.[snap.rects.length-1]||
    (lastDragPoint?{left:lastDragPoint.x,top:lastDragPoint.y,
      bottom:lastDragPoint.y,width:0,height:0}:null);
  const first=snap.rects?.[0]||rect;
  if(!rect){menu.hidden=true;return;}
  const header=reader.querySelector('.jfReaderHeader')?.getBoundingClientRect().bottom||0;
  const x=Math.max(8,Math.min(innerWidth-width-8,rect.left+rect.width/2-width/2));
  const above=(first?.top??rect.top)-height-12;
  const y=above>=header+6?above:Math.min(innerHeight-height-8,rect.bottom+12);
  menu.style.left=x+'px';menu.style.top=Math.max(header+5,y)+'px';
}

/* Source-addressed cross-spread drag. Normal dragging never visits this code
 * until the user dwells in an outer upper corner with a nonempty Selection. */
function drawVirtual(){
  virtualFrame=0;
  if(!virtual||!ready()||!supported())return;
  const snap=virtualReference();
  if(!snap){clearTransient();return;}
  const spans=snap.ref.type==='epub-image'?[]:
    rangesFor(snap.ref.chapter,snap.ref.anchorStart,
      snap.ref.anchorStart+snap.ref.text.length);
  if(spans.length){
    const first=virtual.focus<virtual.anchor;
    const focusRange=first?spans[0]:spans[spans.length-1];
    const rects=focusRange.getClientRects();
    virtual.lastRect=rects.length?(first?rects[0]:rects[rects.length-1]):null;
    CSS.highlights.set(transient,new Highlight(...spans));
  }else{
    // An image has no text Range. Keep its physical rectangle for toolbar
    // placement instead of wiping the only valid selection geometry.
    virtual.lastRect=snap.ref.type==='epub-image'?
      (snap.rects?.[0]||virtual.originRect||null):null;
    if(supported())CSS.highlights.delete(transient);
  }
  drawLive(snap);
}
function scheduleVirtual(){
  if(virtualFrame)cancelAnimationFrame(virtualFrame);
  virtualFrame=requestAnimationFrame(drawVirtual);
}
function drawLive(snap){
  if(!snap||!ready())return;
  if(supported()){
    const spans=snap.ref?.type==='epub-image'?[]:
      rangesFor(snap.ref.chapter,snap.ref.anchorStart,
        snap.ref.anchorStart+snap.ref.text.length);
    if(spans.length)CSS.highlights.set(transient,new Highlight(...spans));
    else CSS.highlights.delete(transient);
  }
  const selected=new Set((snap.images||[]).map(i=>i.chapter+':'+i.imageIndex));
  const currentImages=[];
  for(const img of visibleImages()){
    const id=img.dataset.jfEpubImageChapter+':'+img.dataset.jfEpubImageIndex;
    if(selected.has(id)){
      img.dataset.jfEpubImagePreview=lastColor;
      currentImages.push(img);
    }else img.removeAttribute('data-jf-epub-image-preview');
  }
  for(const old of liveSelectedImages){
    if(!currentImages.includes(old))old.removeAttribute('data-jf-epub-image-preview');
  }
  liveSelectedImages=currentImages;
  reader.classList.add('jfEpubSelecting');
}
function livePreview(){
  liveFrame=0;
  if(!dragging||!ready()||active?.imageElement)return;
  const snap=reference();
  if(snap)drawLive(snap);
}
function scheduleLivePreview(){
  if(!liveFrame)liveFrame=requestAnimationFrame(livePreview);
}
function cornerDirection(x,y){
  if(!ready()||!jfDeskPaged||!jfDeskPagedGeometry().two)return 0;
  const left=document.getElementById('jfSheetLeft')?.parentElement?.getBoundingClientRect();
  const right=document.getElementById('jfSheetRight')?.parentElement?.getBoundingClientRect();
  if(!left||!right)return 0;
  const nearTop=r=>Math.min(88,r.height*.14);
  const nearBottom=r=>Math.min(88,r.height*.14);
  const nearSide=r=>Math.min(94,r.width*.22);
  // Accept the narrow outer gutter past each sheet: a real drag can end
  // slightly outside the paper without its native Selection staying alive.
  if(x>=left.left-20&&x<=left.left+nearSide(left)&&
     y>=left.top-12&&y<=left.top+nearTop(left))return -1;
  // Forward: lower OUTER corner of the right leaf, never upper-right.
  if(x<=right.right+20&&x>=right.right-nearSide(right)&&
     y>=right.bottom-nearBottom(right)&&y<=right.bottom+12)return 1;
  return 0;
}
function adjacentSource(direction,chapter,anchor){
  const step=jfDeskPagedGeometry().two?2:1;
  const index=jfDeskPageIndex+direction*step;
  // Unprepared and chapter-crossing spreads are not auto-turned: never lose
  // a real native selection to a pending fetch or an unsupported text anchor.
  if(index<0||index>=jfDeskPages.length||
     !jfDeskSpreadReady(index,step))return null;
  const source=sourceFor(chapter);
  if(typeof source!=='string')return null;
  const items=(jfDeskPages[index]||[]).concat(step===2?
    jfDeskPages[index+1]||[]:[]);
  let low=Infinity,high=-Infinity;
  for(const item of items){
    if(item.chapter!==chapter||item.comic||
       !Number.isSafeInteger(item.sourceOffset)||!item.node)continue;
    const from=item.sourceOffset,to=from+item.node.textContent.length;
    if(source.slice(from,to)!==item.node.textContent)continue;
    low=Math.min(low,from);high=Math.max(high,to);
  }
  if(!Number.isFinite(low)||!Number.isFinite(high)||high<=low)return null;
  const limit=direction<0?low:high;
  if(Math.abs(limit-anchor)>5000||limit===anchor)return null;
  // Checking this boundary proves the neighbouring spread can be selected.
  // It is NOT the selection endpoint: flipping pages must not add any text.
  return {index};
}
function captureDragSeed(){
  // Remember only genuine text endpoints. Browser caret clamping in a wide
  // paper margin must never replace our last valid source selection.
  if(!dragging||virtual||!ready())return;
  if(moved&&lastDragPoint&&
     !textPointAt(lastDragPoint.x,lastDragPoint.y))return;
  const sel=current();
  if(!sel||sel.isCollapsed||sel.rangeCount!==1)return;
  const a=position(sel.anchorNode,sel.anchorOffset);
  const b=position(sel.focusNode,sel.focusOffset);
  if(!a||!b||a.chapter!==b.chapter||a.offset===b.offset||
     Math.abs(a.offset-b.offset)>5000)return;
  dragSeed={bookId:jfDeskBook.id,session:jfDeskSession,
    chapter:a.chapter,anchor:a.offset,focus:b.offset};
}
function edgeTurn(direction){
  edgeTimer=0;
  if(!dragging||!ready()||edgeDirection!==direction||!lastDragPoint||
     cornerDirection(lastDragPoint.x,lastDragPoint.y)!==direction)return;
  // Use the most recent native range; dragging into the outer gutter can
  // collapse the live browser selection before the dwell timer fires.
  captureDragSeed();
  let original=virtual;
  if(!original){
    const seed=dragSeed;
    if(!seed||seed.bookId!==jfDeskBook?.id||
       seed.session!==jfDeskSession)return;
    original={...seed,index:jfDeskPageIndex,lastRect:null,pending:null};
  }
  if(original.pending)return;
  const target=adjacentSource(direction,original.chapter,original.anchor);
  if(!target)return;
  // A second dwell on the newly shown spread must start a fresh timer.
  edgeDirection=0;
  virtual=original;virtual.pending=target;
  // The native Range points into the leaves that the paginator will replace.
  // Only clear it AFTER storing its exact source coordinates.
  current()?.removeAllRanges();
  reader.classList.add('jfEpubSelecting');
  menu.hidden=true;active=null;cancelTimer();
  if(!jfDeskPageTurn(direction)){
    virtual.pending=null;
    scheduleVirtual();
  }
}
function enterVirtual(){
  if(virtual||!dragSeed||dragSeed.bookId!==jfDeskBook?.id||
     dragSeed.session!==jfDeskSession)return;
  virtual={...dragSeed,index:jfDeskPageIndex,lastRect:null,pending:null};
  current()?.removeAllRanges();
  reader.classList.add('jfEpubSelecting');
  menu.hidden=true;active=null;cancelTimer();
  scheduleVirtual();
}
function armEdge(direction){
  if(!direction){
    stopEdge();
    // One dwell = one turn. Leaving the corner re-enables the next one.
    edgeLocked=false;
    return;
  }
  if(edgeLocked){stopEdge();return;}
  if(direction===edgeDirection)return;
  stopEdge();
  edgeDirection=direction;
  edgeTimer=setTimeout(()=>edgeTurn(direction),EDGE_DWELL_MS);
}
function extendVirtual(point){
  if(!virtual||virtual.pending||point.chapter!==virtual.chapter||
     Math.abs(point.offset-virtual.anchor)>5000)return;
  if(virtual.focus===point.offset&&!virtual.imageFocus)return;
  virtual.focus=point.offset;
  virtual.imageFocus=null;
  scheduleVirtual();
}
function startImageDrag(img){
  const ref=imageMarkRef(img);
  if(!ref||virtual)return false;
  const entry=sourceImages(ref.chapter).find(x=>x.imageIndex===ref.imageIndex);
  if(!entry)return false;
  virtual={bookId:ref.bookId,session:jfDeskSession,chapter:ref.chapter,
    anchor:entry.offset,focus:entry.offset,index:jfDeskPageIndex,
    imageFocus:ref,anchorImage:ref,lastRect:img.getBoundingClientRect(),
    originElement:img,originRect:img.getBoundingClientRect(),pending:null};
  current()?.removeAllRanges();
  reader.classList.add('jfEpubSelecting');
  menu.hidden=true;active=null;cancelTimer();
  scheduleVirtual();
  return true;
}
function extendVirtualImage(img){
  if(!virtual||virtual.pending)return;
  const ref=imageMarkRef(img);
  if(!ref||ref.chapter!==virtual.chapter)return;
  const picture=sourceImages(ref.chapter).find(x=>x.imageIndex===ref.imageIndex);
  if(!picture||Math.abs(picture.offset-virtual.anchor)>5000)return;
  virtual.focus=picture.offset;
  virtual.imageFocus={chapter:ref.chapter,imageIndex:ref.imageIndex};
  scheduleVirtual();
}
function settle(){
  settleFrame=0;
  if(dragging||!ready())return;
  metrics.settles++;
  if(virtual&&!virtual.lastRect)drawVirtual();
  const snap=reference();
  if(!snap){
    if(active?.savedMark&&!selecting())return;
    resetSelection(false);return;
  }
  active=snap;
  reader.classList.add('jfEpubSelecting');
  drawLive(snap);
  placeMenu(snap);
}
function scheduleSettle(delay=0){
  if(settleTimer)clearTimeout(settleTimer);settleTimer=0;
  if(settleFrame)cancelAnimationFrame(settleFrame);settleFrame=0;
  if(dragging)return;
  if(delay>0)settleTimer=setTimeout(()=>{
    settleTimer=0;settleFrame=requestAnimationFrame(settle);
  },delay);
  else settleFrame=requestAnimationFrame(settle);
}
function selectionMarkParts(snap,color='amber'){
  if(!snap?.ref||snap.ref.type==='epub-image')return [];
  return [{...snap.ref,type:'text',length:snap.ref.text.length,color},
    ...(snap.images||[]).map(img=>({...img,color}))];
}
async function persistMark(snap,color){
  const saved=snap.savedMark||savedFor(snap.ref);
  if(saved){
    if((saved.color||'blue')===color)return false;
    await jfDeskMutate({action:'recolor-mark',mark:saved,color});
    return 'recolored';
  }
  const parts=selectionMarkParts(snap,color);
  if(parts.length>1)await jfDeskMutate({action:'mark-group',marks:parts});
  else await jfDeskMutate({action:'mark',mark:snap.imageElement?
    {...snap.ref,color}:parts[0]});
  return 'added';
}
function selectImage(img){
  if(!ready()||!imageMarkRef(img))return false;
  const ref=imageMarkRef(img);
  const rect=img.getBoundingClientRect();
  if(!rect.width||!rect.height)return false;
  cancelTimer();
  if(active?.imageElement!==img)clearImageFocus();
  stopVirtual();dragging=false;pointerAt=null;dismissOnClick=false;
  reader.classList.remove('jfEpubDragging');
  current()?.removeAllRanges();
  clearTransient();
  active={ref,session:jfDeskSession,imageElement:img,
    rects:[rect],image:true};
  const saved=savedFor(ref);
  img.dataset.jfEpubImageActive=saved?(saved.color||'blue'):lastColor;
  reader.classList.add('jfEpubSelecting');
  placeMenu(active,rect);
  return true;
}
function imageCanvas(img,maxSide=1440){
  if(!img?.complete||!img.naturalWidth||!img.naturalHeight)
    throw Error('图片尚未完成加载');
  const scale=Math.min(1,maxSide/Math.max(img.naturalWidth,img.naturalHeight));
  const canvas=document.createElement('canvas');
  canvas.width=Math.max(1,Math.round(img.naturalWidth*scale));
  canvas.height=Math.max(1,Math.round(img.naturalHeight*scale));
  const ctx=canvas.getContext('2d');
  if(!ctx)throw Error('无法处理图片');
  ctx.fillStyle='#f3eee3';ctx.fillRect(0,0,canvas.width,canvas.height);
  ctx.drawImage(img,0,0,canvas.width,canvas.height);
  return canvas;
}
function quoteImageJpeg(img){
  let canvas=imageCanvas(img,1400);
  for(let step=0;step<11;step++){
    const quality=Math.max(.4,.86-step*.047);
    const jpeg=canvas.toDataURL('image/jpeg',quality);
    if(jpeg.length<=225000&&jpeg.length>=150)return jpeg;
    // Size limits are imposed by the note vault; downsample in memory only.
    if(step%2===1){
      const smaller=document.createElement('canvas');
      smaller.width=Math.max(1,Math.floor(canvas.width*.82));
      smaller.height=Math.max(1,Math.floor(canvas.height*.82));
      smaller.getContext('2d').drawImage(canvas,0,0,smaller.width,smaller.height);
      canvas=smaller;
    }
  }
  throw Error('图片过大，暂时无法保存为笔记摘录');
}
async function applyColor(color){
  const snap=active;
  if(!colors.includes(color)||!snap||snap.ref.bookId!==jfDeskBook?.id||
     snap.session!==jfDeskSession)return;
  const saved=snap.savedMark||savedFor(snap.ref);
  rememberColor(color);
  resetSelection(true);
  if(saved&&(saved.color||'blue')===color)return;
  try{
    await persistMark(snap,color);
    jfDeskMessage(saved?'已更换标记颜色':'已标记选中内容');
  }catch(error){jfDeskMessage('划线保存失败：'+error.message,true);}
}
function legacyCopy(text){
  // Do not insert the fallback control into paginated book DOM.
  const field=document.createElement('textarea');
  field.value=text;field.readOnly=true;
  field.style.cssText='position:fixed;left:-9999px;top:0;opacity:0;pointer-events:none';
  document.body.append(field);field.focus();field.select();
  let ok=false;
  try{ok=!!document.execCommand('copy');}catch{}
  field.remove();return ok;
}
async function copy(){
  const snap=active;
  if(!snap||snap.ref.bookId!==jfDeskBook?.id||snap.session!==jfDeskSession)return;
  if(snap.images?.length){
    try{
      if(!navigator.clipboard?.write||typeof ClipboardItem!=='function')
        throw Error('当前浏览器不支持图文混合剪贴板');
      if(snap.images.length>6)throw Error('一次最多复制六幅图文插图');
      const source=sourceFor(snap.ref.chapter);
      const start=snap.ref.anchorStart,end=start+snap.ref.text.length;
      const escapeHtml=text=>text.replace(/&/g,'&amp;').replace(/</g,'&lt;')
        .replace(/>/g,'&gt;').replace(/"/g,'&quot;');
      let html='',plain='',cursor=start;
      const appendText=(from,to)=>{
        const text=source.slice(from,to);
        html+='<span>'+escapeHtml(text)+'</span>';
        plain+=text;
      };
      for(const imageRef of snap.images){
        const info=sourceImages(imageRef.chapter)
          .find(i=>i.imageIndex===imageRef.imageIndex);
        if(!info)throw Error('原图已离开当前书籍');
        const at=Math.max(cursor,Math.min(end,info.offset));
        appendText(cursor,at);
        const jpeg=quoteImageJpeg(info.original);
        html+='<img src="'+jpeg+'" alt="'+escapeHtml(imageRef.label||'插图')+'">';
        plain+='[图片：'+(imageRef.label||'插图')+']';
        cursor=at;
      }
      appendText(cursor,end);
      await navigator.clipboard.write([new ClipboardItem({
        'text/html':new Blob([html],{type:'text/html'}),
        'text/plain':new Blob([plain],{type:'text/plain'})
      })]);
      resetSelection(true);jfDeskMessage('已复制图文内容');
    }catch(error){jfDeskMessage('图文复制失败：'+error.message,true);}
    return;
  }
  if(snap.imageElement){
    try{
      if(!navigator.clipboard?.write||typeof ClipboardItem!=='function')
        throw Error('当前浏览器未开放图片剪贴板');
      const canvas=imageCanvas(snap.imageElement,2048);
      const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));
      if(!blob)throw Error('图片编码失败');
      await navigator.clipboard.write([new ClipboardItem({'image/png':blob})]);
      resetSelection(true);jfDeskMessage('已复制图片');
    }catch(error){jfDeskMessage('图片复制失败：'+error.message,true);}
    return;
  }
  const text=snap.quoteText||snap.ref.text;
  if(!text)return;
  try{
    let copied=false;
    if(navigator.clipboard?.writeText){
      try{await navigator.clipboard.writeText(text);copied=true;}catch{}
    }
    if(!copied)copied=legacyCopy(text);
    if(!copied)throw Error('浏览器未授权剪贴板写入');
    resetSelection(true);
    jfDeskMessage('已复制选中文字');
  }catch(error){jfDeskMessage('复制失败：'+error.message,true);}
}
async function mark(){
  const snap=active;
  if(!snap||snap.ref.bookId!==jfDeskBook?.id||snap.session!==jfDeskSession)return;
  const saved=snap.savedMark||savedFor(snap.ref);
  resetSelection(true);
  try{
    if(saved)await jfDeskMutate({action:'delete-mark',mark:saved});
    else await persistMark(snap,lastColor);
    jfDeskMessage(saved?'已取消标记':'已标记选中内容');
  }catch(error){jfDeskMessage('标记保存失败：'+error.message,true);}
}
function quote(){
  const snap=active;
  if(!snap||snap.ref.bookId!==jfDeskBook?.id||snap.session!==jfDeskSession)return false;
  if(snap.imageElement){
    try{
      const image=quoteImageJpeg(snap.imageElement);
      resetSelection(true);
      jfDeskChooseQuote({type:'image',image,text:snap.ref.label,
        bookId:snap.ref.bookId,chapter:snap.ref.chapter,anchorStart:null,
        epubImageIndex:snap.ref.imageIndex,markColor:lastColor});
    }catch(error){jfDeskMessage('图片摘录失败：'+error.message,true);}
    return true;
  }
  if(snap.images?.length){
    try{
      const images=snap.images.slice(0,6);
      if(images.length!==snap.images.length)
        throw Error('一次图文摘录最多包含六张图片');
      const start=snap.ref.anchorStart,end=start+snap.ref.text.length;
      const chapterSource=sourceFor(snap.ref.chapter);
      const parts=[];
      let cursor=start;
      const addText=(from,to)=>{
        const raw=chapterSource.slice(from,to),text=raw.trim();
        if(!text)return;
        parts.push({type:'text',bookId:snap.ref.bookId,
          chapter:snap.ref.chapter,anchorStart:from+raw.length-raw.trimStart().length,
          text,sourceText:text});
      };
      for(const imageRef of images){
        const info=sourceImages(imageRef.chapter)
          .find(e=>e.imageIndex===imageRef.imageIndex);
        const img=info?.original;
        if(!img)throw Error('选中图片已离开阅读窗口');
        const at=Math.max(cursor,Math.min(end,info.offset));
        addText(cursor,at);
        const image=quoteImageJpeg(img);
        parts.push({type:'image',image,text:imageRef.label,
          bookId:imageRef.bookId,chapter:imageRef.chapter,
          anchorStart:null,epubImageIndex:imageRef.imageIndex});
        cursor=at;
      }
      addText(cursor,end);
      const markParts=selectionMarkParts(snap,lastColor);
      resetSelection(true);
      jfDeskChooseQuote({parts,markParts,bookId:snap.ref.bookId,
        chapter:snap.ref.chapter,anchorStart:start});
    }catch(error){jfDeskMessage('图文摘录失败：'+error.message,true);}
    return true;
  }
  resetSelection(true);
  jfDeskChooseQuote({...snap.ref,text:snap.quoteText||snap.ref.text,
    sourceText:snap.ref.text,markColor:lastColor});
  return true;
}
function refresh(){schedulePaint(true);}
function pageRendered(){
  cancelTimer();
  if(virtual&&virtual.session===jfDeskSession&&
     virtual.bookId===jfDeskBook?.id&&jfDeskPaged){
    if(virtual.pending&&jfDeskPageIndex===virtual.pending.index){
      // Keep the exact selection endpoint unchanged when pages flip.
      virtual.index=jfDeskPageIndex;virtual.pending=null;
      edgeLocked=true;
      stopEdge();
    }
    current()?.removeAllRanges();
    invalidate();schedulePaint();scheduleVirtual();
    // Do NOT re-arm while the pointer is still at the same corner.
    // Otherwise a stationary mouse would repeatedly flip entire spreads.
    if(!dragging)scheduleSettle();
    return;
  }
  stopVirtual();
  clearImageFocus();
  active=null;menu.hidden=true;dragging=false;pointerAt=null;dismissOnClick=false;
  imageDragStart=null;
  reader.classList.remove('jfEpubDragging','jfEpubSelecting');
  current()?.removeAllRanges();
  clearTransient();invalidate();schedulePaint();
}
function restoreReady(){invalidate();schedulePaint();}
function reset(){
  cancelTimer();
  if(paintFrame)cancelAnimationFrame(paintFrame);paintFrame=0;
  if(observerFrame)cancelAnimationFrame(observerFrame);observerFrame=0;
  stopVirtual();
  clearImageFocus();
  active=null;dragging=false;pointerAt=null;dismissOnClick=false;blockCache=null;
  imageDragStart=null;
  sourceCache=new WeakMap();imageCatalogCache=new WeakMap();
  resolvedLegacy=new WeakMap();
  reader.classList.remove('jfEpubSelecting','jfEpubDragging');
  clearTransient();clearPaint();current()?.removeAllRanges();
}
for(const button of menu.querySelectorAll('button')){
  button.addEventListener('pointerdown',event=>event.preventDefault());
  button.addEventListener('click',()=>{
    if(button.dataset.color)void applyColor(button.dataset.color);
    else if(button.dataset.action==='copy')void copy();
    else if(button.dataset.action==='mark')void mark();
    else if(button.dataset.action==='note')quote();
  });
}
document.addEventListener('pointerdown',event=>{
  if(!ready()||!center.contains(event.target)||
     event.target.closest('button,a,input,textarea,select'))return;
  // Preserve whether this pointer-down began with an open selection. The
  // following click must dismiss it before the reader's page-turn handler.
  dismissOnClick=!!active||!menu.hidden||selecting();
  stopVirtual();
  dragging=true;moved=false;pointerAt={x:event.clientX,y:event.clientY};
  lastDragPoint={x:event.clientX,y:event.clientY};
  dragOriginInText=!!textPointAt(event.clientX,event.clientY);
  imageDragStart=imageAt(event.clientX,event.clientY);
  reader.classList.add('jfEpubDragging');
  clearImageFocus();
  menu.hidden=true;active=null;clearTransient();cancelTimer();
},{capture:true,passive:true});
document.addEventListener('pointermove',event=>{
  if(!dragging||!pointerAt)return;
  metrics.dragEvents++;lastDragPoint={x:event.clientX,y:event.clientY};
  if(Math.hypot(event.clientX-pointerAt.x,event.clientY-pointerAt.y)>6)
    moved=true;
  if(!moved)return;
  const direction=jfDeskPaged?cornerDirection(event.clientX,event.clientY):0;
  const onText=!direction?textPointAt(event.clientX,event.clientY):null;
  const onImage=!direction?imageAt(event.clientX,event.clientY):null;
  if(!virtual&&!dragOriginInText&&!dragSeed){
    // Allow entering a picture FROM its surrounding blank paper. The gesture
    // becomes a real selection only after the pointer actually hits the
    // visible picture or its small bounded local margin.
    const start=imageDragStart||onImage;
    if(start&&startImageDrag(start)&&event.cancelable)event.preventDefault();
  }
  if(virtual){
    if(event.cancelable)event.preventDefault();
    // Moving across a picture is meaningful selection, not blank paper.
    if(onImage)extendVirtualImage(onImage);
    else if(onText)extendVirtual(onText);
    if(current()?.rangeCount)current().removeAllRanges();
    armEdge(direction);
  }else{
    if(onText&&selecting())captureDragSeed();
    if(!onText&&dragOriginInText&&dragSeed){
      enterVirtual();
      if(onImage)extendVirtualImage(onImage);
      if(event.cancelable)event.preventDefault();
      armEdge(direction);
    }else if(direction&&(selecting()||dragSeed))armEdge(direction);
    else armEdge(0);
  }
  scheduleLivePreview();
},{passive:false});
function endPointer(event){
  if(!dragging)return;
  dragging=false;pointerAt=null;stopEdge();
  imageDragStart=null;
  reader.classList.remove('jfEpubDragging');
  if(moved){dragEnded=Date.now();dismissOnClick=false;}
  if(liveFrame){cancelAnimationFrame(liveFrame);liveFrame=0;}
  if(virtual)scheduleSettle(0);
  else scheduleSettle(event.pointerType==='touch'?110:25);
}
document.addEventListener('pointerup',endPointer,{passive:true});
document.addEventListener('pointercancel',endPointer,{passive:true});
document.addEventListener('selectionchange',()=>{
  if(!canRead())return;
  metrics.selectEvents++;
  if(dragging){captureDragSeed();scheduleLivePreview();return;}
  if(virtual)return;
  if(!selecting()&&!active&&menu.hidden)return;
  scheduleSettle(120);
  if(!selecting())schedulePaint();
});
center.addEventListener('selectstart',event=>{
  if(virtual)event.preventDefault();
},true);
document.addEventListener('keyup',event=>{
  if(event.shiftKey&&canRead())scheduleSettle(20);
});
document.addEventListener('keydown',event=>{
  if(event.key==='Escape'&&(!menu.hidden||virtual)){
    event.preventDefault();event.stopImmediatePropagation();resetSelection(true);
  }
},true);
function caretAt(x,y){
  if(document.caretPositionFromPoint){
    const p=document.caretPositionFromPoint(x,y);
    if(p)return position(p.offsetNode,p.offset);
  }
  const p=document.caretRangeFromPoint?.(x,y);
  return p?position(p.startContainer,p.startOffset):null;
}
function textPointAt(x,y){
  // Do not consult the text-node index for pointer events over the header,
  // footer, book shell or outside the printed sheets at all.
  const target=document.elementFromPoint(x,y);
  if(!target?.closest?.('#jfSheetLeft,#jfSheetRight')&&
     !jfReadText.contains(target))return null;
  // caretRangeFromPoint snaps blank page areas to the closest character.
  // Validate one neighbouring glyph rectangle before accepting that caret
  // as an extension endpoint. There is no per-mark geometry scan here.
  let node=null,offset=-1;
  const p=document.caretPositionFromPoint?.(x,y);
  if(p){node=p.offsetNode;offset=p.offset;}
  else{
    const r=document.caretRangeFromPoint?.(x,y);
    if(r){node=r.startContainer;offset=r.startOffset;}
  }
  if(!node||node.nodeType!==Node.TEXT_NODE||!owner(node))return null;
  const len=node.nodeValue.length;
  if(!len)return null;
  const range=document.createRange();
  for(const at of [Math.min(offset,len-1),Math.max(0,offset-1)]){
    try{
      range.setStart(node,at);range.setEnd(node,at+1);
      for(const rect of range.getClientRects()){
        const dx=Math.max(0,rect.left-x,x-rect.right);
        const dy=Math.max(0,rect.top-y,y-rect.bottom);
        if(dx<=13&&dy<=9)return position(node,offset);
      }
    }catch{}
  }
  return null;
}
center.addEventListener('click',event=>{
  if(!ready())return;
  // The web reader owns external anchors, including linked images and text
  // that overlaps a highlight. Don't consume the link as an annotation tap.
  if(jfDeskBook?.webUrl&&event.target.closest('a[href][target="_blank"]'))return;
  const img=imageAt(event.clientX,event.clientY);
  if(img&&!moved&&selectImage(img)){
    event.preventDefault();event.stopImmediatePropagation();
    return;
  }
  if(dismissOnClick){
    dismissOnClick=false;
    if(!moved){
      resetSelection(true);
      event.preventDefault();event.stopImmediatePropagation();
      return;
    }
  }
  if(virtual||selecting()||!paintedMarks.length)return;
  // One caret hit-test, not getClientRects() on every stored mark.
  const point=caretAt(event.clientX,event.clientY);
  if(!point)return;
  const hit=paintedMarks.find(m=>m.mark.chapter===point.chapter&&
    point.offset>=m.from-1&&point.offset<=m.to+1);
  if(!hit)return;
  const ref={...hit.mark,anchorStart:hit.from};
  active={ref,savedMark:hit.mark,session:jfDeskSession};
  placeMenu(active,{left:event.clientX,top:event.clientY,
    bottom:event.clientY,width:0});
  event.preventDefault();event.stopImmediatePropagation();
},true);
// A tap outside the page closes a stale toolbar without interfering with
// actual header/footer controls. Pointer actions on the toolbar are exempt.
document.addEventListener('pointerdown',event=>{
  if(!ready()||center.contains(event.target)||menu.contains(event.target))return;
  if(active||!menu.hidden||virtual)resetSelection(true);
},true);
window.addEventListener('resize',()=>{invalidate();schedulePaint(true);});
center.addEventListener('dragstart',event=>{
  // Native image dragging creates a browser thumbnail instead of a reader
  // selection, and can accidentally trigger a page turn on drop.
  if(event.target.closest?.('img[data-jf-epub-image-index]'))event.preventDefault();
},true);
function jumpImage(mark){
  if(!ready()||!mark||mark.bookId!==jfDeskBook?.id||
     !Number.isSafeInteger(mark.imageIndex))return false;
  const selector='img[data-jf-epub-image-chapter="'+mark.chapter+
    '"][data-jf-epub-image-index="'+mark.imageIndex+'"]';
  if(jfDeskPaged){
    const at=jfDeskPages.findIndex(page=>page.some(item=>
      item.node?.matches?.(selector)||item.node?.querySelector?.(selector)));
    if(at<0)return false;
    const step=jfDeskPagedGeometry().two?2:1;
    jfDeskPageIndex=Math.floor(at/step)*step;
    jfDeskPagedRender();
  }
  const img=(jfDeskPaged?document.getElementById('jfPageView'):jfReadText)
    ?.querySelector(selector);
  if(!img)return false;
  if(!jfDeskPaged)img.scrollIntoView({block:'center'});
  return true;
}
center.addEventListener('scroll',()=>{
  if(active&&!active.savedMark)resetSelection(true);
},{passive:true});
const observer=new MutationObserver(()=>{
  if(jfDeskPaged||reader.hidden||observerFrame)return;
  observerFrame=requestAnimationFrame(()=>{
    observerFrame=0;sourceCache=new WeakMap();invalidate();schedulePaint(true);
  });
});
observer.observe(jfReadText,{subtree:true,childList:true,characterData:true});
window.JFEpubSelection={
  reference,quote,refresh,reset,pageRendered,restoreReady,jumpImage,
  metrics,diagnostics:()=>({...metrics,book:jfDeskBook?.id,
    imageSelectionMenu:!menu.hidden,
    chapter:jfDeskChapter,page:jfDeskPageIndex,visibleBlocks:blocks().length,
    selected:selecting(),painted:paintedMarks.length,
    crossPage:!!virtual,edgeDirection,edgeLocked,
    anchor:virtual?.anchor,focus:virtual?.focus,dragSeed:!!dragSeed,
    lastColor,imageDrag:!!imageDragStart,
    selectedImages:active?.images?.length||virtualReference()?.images?.length||0}),
  suppressTurn:()=>moved&&Date.now()-dragEnded<480
};
})();