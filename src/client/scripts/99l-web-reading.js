// Saved web articles are EPUBs. Keep links, positions and citations attached
// to the existing reader and encrypted workspace, never to a live web view.
(() => {
  function urlFor(value){
    try{
      const url=new URL(value);
      if(/^https?:$/.test(url.protocol)&&!url.username&&!url.password)return url;
    }catch{}
    return null;
  }
  function original(url){
    const link=document.createElement('a');
    link.href=url.href;link.rel='noopener noreferrer';link.target='_blank';
    link.title='在浏览器中打开原文 · '+url.hostname;
    link.textContent='查看原文 ↗';
    return link;
  }
  function source(book,section=''){
    return {url:book.webUrl,title:book.title,author:book.webAuthor||'',date:book.webDate||'',section};
  }
  function metadata(url,src){
    return [url.hostname,src.author,src.date].filter(Boolean).join(' · ');
  }
  function withSource(payload,book,outline){
    const attach=ref=>{
      if(!ref||ref.bookId!==book.id||ref.webSource)return ref;
      const section=outline?.chapters?.[ref.chapter]?.title||'';
      return {...ref,webSource:source(book,section)};
    };
    if(payload.action==='mark')return {...payload,mark:attach(payload.mark)};
    if(payload.action==='mark-group')return {...payload,marks:payload.marks.map(attach)};
    if(payload.action!=='note')return payload;
    const out={...payload};
    if(payload.note.quotes)out.note={...payload.note,quotes:payload.note.quotes.map(attach)};
    if(payload.alsoMark)out.alsoMark=attach(payload.alsoMark);
    if(payload.alsoMarks)out.alsoMarks=payload.alsoMarks.map(attach);
    return out;
  }
  function citation(row,label,jump,quote,book){
    const src=quote.webSource||source(book),url=urlFor(src.url);
    if(!url)return;
    row.classList.add('jfWebCitation');
    label.textContent=src.title+' · 第 '+(quote.chapter+1)+' 节';
    label.title=label.textContent;
    const detail=document.createElement('span');
    detail.textContent=[src.section!==src.title?src.section:'',metadata(url,src)].filter(Boolean).join(' · ');
    detail.title=detail.textContent;
    jump.textContent='回到文章';
    row.append(detail,original(url));
    // Multiple saved editions share a URL, never a chapter/offset identity.
    return book?.webUrl===src.url&&book.id===quote.bookId?quote:null;
  }
  function header(format,book){
    const url=urlFor(book.webUrl);
    if(!url)return;
    const info=document.createElement('span');
    info.textContent=metadata(url,source(book))+(book.webArchive?' · 作者公开存档':'');
    format.title=info.textContent;
    format.replaceChildren(original(url),info);
  }

  const history=[],previous=document.createElement('button');
  previous.type='button';previous.id='jfWebPrevious';previous.className='jfReadIcon';
  previous.innerHTML='<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.8" aria-hidden="true"><path d="M9 4 3 10l6 6M4 10h10c5 0 7 3 7 8v2"/></svg>';
  previous.hidden=true;
  document.getElementById('jfReadBack').after(previous);
  let navigating=false;
  function sync(){
    const back=history.at(-1);
    previous.hidden=!back;
    previous.title=back?'返回上一篇 · '+back.title:'';
    previous.setAttribute('aria-label',previous.title);
  }
  function clear(){
    history.length=0;
    sync();
  }
  function opening(id){if(!navigating&&id!==jfDeskBook?.id)clear();}
  function closed(){if(!navigating)clear();}
  async function navigate(target,back=false){
    if(!target||navigating||jfReader.hidden||!jfDeskBook?.webUrl)return;
    if(jfDeskRestoring){unifiedToast('正在恢复阅读位置，请稍后再试');return;}
    if(target.id===jfDeskBook.id&&!back){unifiedToast('已在阅读这篇文章');return;}
    navigating=true;
    previous.disabled=true;
    try{
      const here={id:jfDeskBook.id,title:jfDeskBook.title,position:jfDeskCurrentPosition()};
      if(jfDeskPaged)here.position.spreadStart=jfDeskPublishedSections[0];
      // Use the normal close path. A failed note or progress write must keep
      // both the active document and the back stack intact.
      if(!await jfDeskCloseReader()){
        unifiedToast('请先保存当前笔记和阅读位置');
        return;
      }
      // New articles inherit paper mode. Returning to a visited article uses
      // its own mode and position, even if a later visit changed its progress.
      const start=target.position||(jfDeskWorkspace.progress[target.id]?null:{mode:here.position.mode,chapter:0});
      await jfDeskOpenReader(target.id,undefined,start);
      if(jfReader.hidden)return;
      if(!jfDeskBook||!document.getElementById('jfReadError').hidden){
        await jfDeskOpenReader(here.id,undefined,here.position);
        unifiedToast('文章未能打开，已返回原来的阅读位置');
        return;
      }
      if(jfDeskBook.id!==target.id)return;
      if(back)history.pop();
      else{
        history.push(here);
        if(history.length>64)history.shift();
      }
    }finally{
      navigating=false;
      previous.disabled=false;
      if(jfReader.hidden)clear();
      else sync();
    }
  }
  previous.addEventListener('click',()=>navigate(history.at(-1),true));
  window.jfWebReading={withSource,citation,header,opening,closed};

  // On a receiver the ordinary target=_blank link remains fully functional.
  if(window.jfRelayClient||!['127.0.0.1','localhost','[::1]'].includes(location.hostname))return;
  const dialog=document.createElement('dialog');
  dialog.id='jfWebLinkDialog';
  dialog.setAttribute('aria-labelledby','jfWebLinkTitle');
  dialog.setAttribute('aria-describedby','jfWebLinkUrl');
  dialog.innerHTML=[
    '<div class="jfWebLinkHead"><h2 id="jfWebLinkTitle"></h2><button type="button" aria-label="取消" id="jfWebLinkClose">×</button></div>',
    '<p id="jfWebLinkUrl" dir="ltr"></p>',
    '<div class="jfWebLinkActions"><button id="jfWebLinkRead" type="button" autofocus>在阅读器中打开</button>',
    '<button id="jfWebLinkLater" type="button">稍后阅读</button>',
    '<a id="jfWebLinkBrowser" rel="noopener noreferrer" target="_blank">在浏览器中打开 ↗</a></div>'
  ].join('');
  document.body.append(dialog);
  const browser=dialog.querySelector('#jfWebLinkBrowser');
  dialog.querySelector('#jfWebLinkClose').onclick=()=>dialog.close();
  browser.onclick=()=>dialog.close();
  dialog.onkeydown=e=>e.stopPropagation();
  dialog.onclick=e=>{
    if(e.target!==dialog)return;
    const box=dialog.getBoundingClientRect();
    if(e.clientX<box.left||e.clientX>box.right||e.clientY<box.top||e.clientY>box.bottom)dialog.close();
  };
  let session;
  function save(mode){
    const url=browser.href,opened=session;
    dialog.close();
    if(opened!==jfDeskSession||jfReader.hidden)return;
    window.jfWebLibrary.show({url,mode,onSaved:async book=>{
      if(mode==='read'&&opened===jfDeskSession&&!jfReader.hidden)await navigate(book);
    }});
  }
  dialog.querySelector('#jfWebLinkRead').onclick=()=>save('read');
  dialog.querySelector('#jfWebLinkLater').onclick=()=>save('later');
  jfReadCenter.addEventListener('click',event=>{
    if(!jfDeskBook?.webUrl||!window.jfWebLibrary?.show||window.jfRelayClient||
       event.defaultPrevented||event.button!==0||event.altKey||event.shiftKey||event.ctrlKey||event.metaKey)return;
    const link=event.target.closest('.jfEpubChapter a[href],.jfSheetBody a[href]');
    if(!link)return;
    const url=urlFor(link.getAttribute('href'));
    if(!url)return;
    event.preventDefault();
    if(navigating||dialog.open||window.getSelection()?.toString().trim())return;
    session=jfDeskSession;
    browser.href=url.href;
    dialog.querySelector('#jfWebLinkTitle').textContent=link.textContent.trim().slice(0,120)||url.hostname;
    dialog.querySelector('#jfWebLinkUrl').textContent=url.href;
    dialog.classList.toggle('paper',jfReader.classList.contains('paper'));
    dialog.showModal();
  });
})();
