// Runs only on the article tab after an explicit toolbar click. Serialize
// visible prose, not arbitrary DOM, form state, scripts or page storage.
function readArticle(expectedUrl){
  if(location.href!==expectedUrl)return {error:'changed'};
  function publicLink(value){
    if(!value||value.length>4096||value.startsWith('#'))return '';
    try{
      const url=new URL(value,document.baseURI);
      if(!/^https?:$/.test(url.protocol)||url.port||url.username||url.password||
         !url.hostname.includes('.')||/(?:^|\.)(?:localhost|local|internal|lan|arpa|home|onion)\.?$/i.test(url.hostname)||
         /^(?:0|10|127|169\.254|172\.(?:1[6-9]|2\d|3[01])|192\.168)\./.test(url.hostname))return '';
      for(const key of url.searchParams.keys()){
        if(/(?:token|password|secret|credential|session|signature|authorization|private[_-]?key|api[_-]?key|^sig$|^auth$)/i.test(key))return '';
      }
      return url.href.length<=4096?url.href:'';
    }catch{return '';}
  }
  const url=publicLink(location.href).split('#')[0];
  if(!url)return {error:'unsupported'};
  const ignore='nav,aside,footer,form,fieldset,input,button,textarea,select,dialog,script,style,'+
    'link,meta,noscript,template,svg,math,iframe,object,embed,video,audio,canvas,[hidden],[inert],'+
    '[aria-hidden="true"],[contenteditable],[role="navigation"],[role="dialog"],[role="textbox"],'+
    '[role="search"],[role="complementary"],.sr-only,.visually-hidden,[data-private],.comments,#comments,article .related';
  function visible(el){
    if(el.matches(ignore)||el.namespaceURI!=='http://www.w3.org/1999/xhtml')return false;
    if(/(?:^|[\s_-])(?:comments?|advertisement|ads?|sponsored|sidebar|toolbar|cookie-banner|share|social|related|pagination|recommended)(?:$|[\s_-])/i.test(el.id+' '+el.className))return false;
    if(el.parentElement?.matches('details:not([open])')&&el.localName!=='summary')return false;
    const style=getComputedStyle(el);
    return style.display!=='none'&&style.visibility==='visible'&&style.opacity!=='0'&&style.contentVisibility!=='hidden';
  }
  function exposed(el){
    for(let p=el;p;p=p.parentElement)if(!visible(p))return false;
    return true;
  }
  const selection=getSelection();
  if(document.activeElement?.matches('input,textarea,[contenteditable]'))return {error:'private'};
  const range=selection?.rangeCount&&!selection.isCollapsed?selection.getRangeAt(0):null;
  let root;
  if(range){
    root=range.commonAncestorContainer;
    if(root.nodeType!==Node.ELEMENT_NODE)root=root.parentElement;
    if(!root||!exposed(root))return {error:'private'};
  }else{
    const containers=['[itemprop="articleBody"],.entry-content,.post-content,.article-content,.article-body,'+
      '.markdown-body,#js_content,#article_content,.RichContent-inner','article','main,[role="main"]'];
    for(const selector of containers){
      const options=Array.from(document.querySelectorAll(selector)).slice(0,60).filter(exposed);
      let length=23;
      for(const n of options){
        const size=n.innerText.trim().length;
        if(size>length){root=n;length=size;}
      }
      if(root)break;
    }
    // Without a semantic article boundary, ask for a deliberate selection
    // rather than exporting an entire dashboard, mailbox or account page.
    if(!root)return {error:'select'};
  }

  const escape=s=>s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
  function label(selector){
    const node=Array.from(document.querySelectorAll(selector)).find(exposed);
    return node?.innerText?.trim().slice(0,160)||'';
  }
  const meta=selector=>document.querySelector(selector)?.content?.trim().slice(0,160)||'';
  const title=label('h1')||meta('meta[property="og:title"]')||document.title.trim().slice(0,160)||location.hostname;
  const author=meta('meta[name="author"]')||label('[rel="author"],[itemprop="author"],.byline,.author');
  const date=meta('meta[property="article:published_time"],meta[name="date"]')||
    Array.from(document.querySelectorAll('time[datetime]')).find(exposed)?.dateTime?.slice(0,32)||'';
  const tags=new Set('p div h1 h2 h3 h4 h5 h6 ul li ol em i s b strong code pre blockquote sup sub del figure figcaption table tbody thead tr th td section'.split(' '));
  const parts=['<html><head><title>',escape(title),'</title><meta name="author" content="',escape(author),
    '"><meta property="article:published_time" content="',escape(date),'"></head><body><article>'];
  let length=0,count=0,characters=0;
  function add(value){
    length+=value.length;
    if(length>550000)throw Error('size');
    parts.push(value);
  }
  function visit(node,depth){
    if(++count>50000||depth>100)throw Error('size');
    if(range&&!range.intersectsNode(node))return;
    if(node.nodeType===Node.TEXT_NODE){
      const start=range?.startContainer===node?range.startOffset:0;
      const end=range?.endContainer===node?range.endOffset:node.length;
      if(end-start>550000)throw Error('size');
      const data=node.data.slice(start,end);
      characters+=data.replace(/\s/g,'').length;
      add(escape(data));return;
    }
    if(node.nodeType!==Node.ELEMENT_NODE||!visible(node))return;
    const tag=node.localName;
    if(tag==='details'&&!node.open){
      const summary=node.querySelector(':scope > summary');
      if(summary)visit(summary,depth+1);
      return;
    }
    if(tag==='br'){add('<br>');return;}
    if(tag==='img'){
      const src=['data-src','data-original','data-lazy-src','data-actualsrc'].map(k=>publicLink(node.getAttribute(k))).find(Boolean)
        ||publicLink(node.currentSrc)||publicLink(node.getAttribute('src'));
      const alt=escape(node.alt.slice(0,160));
      if(src&&(!node.width||node.width>2)&&(!node.height||node.height>2))add('<img src="'+escape(src)+'" alt="'+alt+'">');
      else if(alt)add(alt);
      return;
    }
    const href=tag==='a'&&publicLink(node.getAttribute('href'));
    if(href)add('<a href="'+escape(href)+'">');
    else if(tags.has(tag))add('<'+tag+'>');
    for(const child of node.childNodes)visit(child,depth+1);
    if(href||tags.has(tag))add('</'+tag+'>');
  }
  try{visit(root,0);}catch{return {error:'size'};}
  if(characters<24)return {error:'select'};
  parts.push('</article></body></html>');
  const clip={url,title,html:parts.join('')};
  if(JSON.stringify(clip).length>550000)return {error:'size'};
  return {clip};
}

// Check the marker on both probe and delivery. Pin the exact document so
// a local tab navigating in between can never receive the article.
function localReader(origin,clip){
  if(location.origin!==origin||location.pathname!=='/'||location.protocol!=='http:'||
    !['127.0.0.1','localhost'].includes(location.hostname)||
    document.documentElement.dataset.jfWebClip!=='1'||!document.getElementById('jfWebImport')||
    !document.getElementById('jfBooksWorkspace')||!document.getElementById('jfReader'))return false;
  if(!clip)return true;
  return !document.dispatchEvent(new CustomEvent('jf-web-clip',{cancelable:true,detail:clip}));
}
function help(reason){
  return chrome.tabs.create({url:chrome.runtime.getURL('help.html#'+reason)});
}
async function sendArticle(tab){
  if(!tab?.id||tab.incognito||!/^https?:\/\//i.test(tab.url||''))return help('unsupported');
  const tabs=await chrome.tabs.query({url:['http://127.0.0.1/*','http://localhost/*']});
  const matches=[];
  for(const candidate of tabs){
    if(candidate.id===tab.id||candidate.incognito||candidate.discarded||candidate.status!=='complete')continue;
    try{
      const origin=new URL(candidate.url).origin;
      const [probe]=await chrome.scripting.executeScript({
        target:{tabId:candidate.id},func:localReader,args:[origin]
      });
      if(probe?.result&&probe.documentId)matches.push({candidate,origin,documentId:probe.documentId});
    }catch{} // A loopback tab can close while Chrome enumerates it.
  }
  if(matches.length!==1)return help(matches.length?'multiple':'missing');
  const {candidate,origin,documentId}=matches[0];
  let payload;
  try{
    const [capture]=await chrome.scripting.executeScript({target:{tabId:tab.id},func:readArticle,args:[tab.url]});
    payload=capture?.result;
  }catch{return help('unsupported');}
  if(!payload?.clip)return help(payload?.error||'select');
  try{
    const [sent]=await chrome.scripting.executeScript({
      target:{tabId:candidate.id,documentIds:[documentId]},func:localReader,args:[origin,payload.clip]
    });
    if(!sent?.result)return help('busy');
    await chrome.tabs.update(candidate.id,{active:true});
    await chrome.windows.update(candidate.windowId,{focused:true});
  }catch{return help('changed');}
}
chrome.action.onClicked.addListener(tab=>sendArticle(tab).catch(()=>help('changed')));
