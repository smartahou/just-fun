'use strict';
// No browser, network or file access. The main thread supplies the article,
// then only the images that passed the same outbound policy as the page.
const {parentPort,workerData}=require('node:worker_threads');
const {parse}=require('parse5');
const {zipSync,strToU8}=require('fflate');
const MarkdownIt=require('markdown-it');

const clean=s=>s.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]/g,'');
const escape=s=>clean(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
const attr=(n,key)=>n.attrs?.find(a=>a.name===key)?.value;
const label=s=>s.replace(/\s+/g,' ').trim().slice(0,160);
const text=n=>n.nodeName==='#text'?n.value:(n.childNodes||[]).map(text).join('');
const skip=new Set(['script','style','noscript','template','link','object','iframe','embed','canvas',
  'audio','video','svg','math','form','input','button','select','textarea','nav','aside','footer','dialog']);
function articleRoot(html){
  const doc=parse(html);
  let count=0,headline='',title='',ogTitle='',best=null,ranking=0,lang='';
  function visit(n,depth){
    if(++count>60000||depth>120)throw Error('页面结构过于复杂');
    if(n.nodeName==='#text')return n.value.trim().length;
    const tag=n.tagName;
    if(tag==='html')lang=attr(n,'lang')||'';
    if(tag==='title'&&!title)title=label(text(n));
    if(tag==='meta'&&attr(n,'property')==='og:title')ogTitle=label(attr(n,'content')||'');
    const identity=(attr(n,'id')||'')+' '+(attr(n,'class')||'');
    if(skip.has(tag)||attr(n,'hidden')!=null||attr(n,'aria-hidden')==='true'||
       /(?:^|[\s_-])(?:comments?|related|sidebar|breadcrumb|share|advertisement|newsletter|social|pagination|entry-nav)(?:$|[\s_-])/i.test(identity)||
       /(?:display\s*:\s*none|visibility\s*:\s*hidden)/i.test(attr(n,'style')||'')){
      n.childNodes=[];n.omit=true;return 0;
    }
    let length=0;
    for(const child of n.childNodes||[])length+=visit(child,depth+1);
    if(tag==='h1'&&!headline)headline=label(text(n));
    const weight=/(?:^|\s)(?:(?:entry|post|article)[-_](?:content|body)|markdown-body)(?:$|\s)/i.test(identity)||
        attr(n,'itemprop')==='articleBody'?8:tag==='article'?6:tag==='main'||attr(n,'role')==='main'?4:
        /(?:^|\s)(?:content|main-content|post)(?:$|\s)/i.test(identity)?2:tag==='body'?1:0;
    const score=weight*length;
    if(score>ranking){best=n;ranking=score;}
    return length;
  }
  visit(doc,0);
  if(!best)throw Error('未找到正文');
  return {best,title:ogTitle||headline||title,lang:lang.length<=64&&/^[a-z]{2,3}(?:-[a-z\d]{2,8})*$/i.test(lang)?lang:'und'};
}

function extract({source,url,type,content}){
  let html=clean(content);
  if(type==='text/markdown'||(type==='text/plain'&&/\.md$/i.test(new URL(url).pathname))){
    html=new MarkdownIt({html:false}).render(html);
  }else if(type==='text/plain'){
    html=html.split(/\r?\n\s*\r?\n/).map(p=>'<p>'+escape(p)+'</p>').join('');
  }
  const root=articleRoot(html);
  const title=root.title||new URL(source).hostname;
  const images=[],index=new Map(),blocks=[];
  function resolve(raw){
    if(!raw||raw.length>4096||raw.startsWith('#'))return '';
    try{
      const u=new URL(raw,url);
      if(/^https?:$/.test(u.protocol)&&!u.username&&!u.password&&!u.port&&u.href.length<=4096)return u.href;
    }catch{}
    return '';
  }
  // Rebuild from plain text and a small vocabulary. No source attributes,
  // CSS, element ids, arbitrary tags or remote image URLs enter the reader.
  function render(n){
    if(n.omit)return '';
    if(n.nodeName==='#text')return escape(n.value);
    const tag=n.tagName;
    if(tag==='br')return '<br/>';
    if(tag==='img'){
      if(['width','height'].some(k=>/^(?:0|1|2)(?:px)?$/.test(attr(n,k))))return '';
      const alt=escape(label(attr(n,'alt')||''));
      const src=resolve(attr(n,'data-src')||attr(n,'data-original')||attr(n,'src'));
      if(!src)return alt;
      if(!index.has(src)){index.set(src,images.length);images.push(src);}
      return '\x01'+index.get(src)+'\x02'+alt+'\x03';
    }
    const inner=(n.childNodes||[]).map(render).join('');
    if(!inner.trim())return inner;
    if(tag==='a'){
      const href=resolve(attr(n,'href'));
      if(href)return '<a href="'+escape(href)+'">'+inner+'</a>';
    }
    if(/^(?:em|i|b|strong|code|sub|sup|s|u|mark|kbd|small|del|pre|blockquote|ol|ul|li|p|h[1-6]|figcaption)$/.test(tag))
      return '<'+tag+'>'+inner+'</'+tag+'>';
    if(tag==='tr')return '<p>'+inner+'</p>';
    if(tag==='td'||tag==='th')return inner+'　';
    return inner;
  }
  // Flatten layout wrappers so headings delimit real EPUB spine entries.
  let pending='',heading='';
  function flush(){
    if(pending.trim())blocks.push({html:'<p>'+pending.trim()+'</p>'});
    pending='';
  }
  function walk(n){
    if(n.omit)return;
    const tag=n.tagName;
    if(/^(?:html|body|main|article|section|div|header|figure|address|details|table|thead|tbody|tfoot|dl|dt|dd)$/.test(tag)){
      flush();
      for(const child of n.childNodes||[])walk(child);
      flush();return;
    }
    if(/^(?:p|h[1-6]|blockquote|ul|ol|pre|tr|figcaption)$/.test(tag)){
      flush();
      const body=render(n).trim();
      if(!body)return;
      const name=/^h[1-3]$/.test(tag)?label(text(n)):'';
      if(tag==='h1'&&!heading){heading=name;return;}
      blocks.push({html:body,section:name,level:tag});
    }else pending+=render(n);
  }
  walk(root.best);flush();
  const chapters=[{title:heading||title,body:'<h1>'+escape(heading||title)+'</h1>'}];
  const splitAt=blocks.some(b=>b.level==='h2')?'h2':'h3';
  let length=0;
  for(const block of blocks){
    length+=block.html.length;
    if(length>3000000||blocks.length>12000)throw Error('正文过长');
    if(block.section&&(block.level===splitAt||block.level==='h1')&&chapters.length<120)
      chapters.push({title:block.section,body:''});
    chapters.at(-1).body+=block.html+'\n';
  }
  const prose=blocks.map(b=>b.html).join('').replace(/<[^>]*>|\x01\d+\x02[^\x03]*\x03|\s/g,'');
  if(prose.length<24||/^(?:just a moment|attention required|access denied|请登录|安全验证|人机验证)/i.test(title))
    throw Error('没有找到可阅读的正文，请尝试公开文章页');
  return {title:heading||title,lang:root.lang,chapters,images};
}

function buildBook(article,assets,{source,key}){
  const {title,chapters,lang}=article;
  const files={mimetype:strToU8('application/epub+zip')};
  const add=(file,xml)=>{files[file]=strToU8('<?xml version="1.0" encoding="UTF-8"?>'+xml);};
  const page=(name,body)=>'<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="'+lang+'"><head><title>'+escape(name)+'</title></head><body>'+body+'</body></html>';
  add('META-INF/container.xml','<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="book.opf" media-type="application/oebps-package+xml"/></rootfiles></container>');
  const manifest=['<item id="toc" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>'];
  const spine=[],toc=[],pictures=[];
  for(const [i,asset] of assets.entries()){
    if(!asset)continue;
    const ext={'image/png':'png','image/jpeg':'jpg','image/webp':'webp','image/gif':'gif'}[asset.type];
    if(!ext)continue;
    const file='images/'+i+'.'+ext;
    manifest.push('<item id="i'+i+'" href="'+file+'" media-type="'+asset.type+'"'+(!pictures.length?' properties="cover-image"':'')+'/>');
    files[file]=asset.data;pictures[i]=file;
  }
  chapters.forEach(({title:name,body},i)=>{
    const file='ch'+i+'.xhtml';
    const html=body.replace(/\x01(\d+)\x02([^\x03]*)\x03/g,(_,idx,alt)=>
      pictures[idx]?'<img src="'+pictures[idx]+'" alt="'+alt+'"/>':alt);
    add(file,page(name,html));
    manifest.push('<item id="c'+i+'" href="'+file+'" media-type="application/xhtml+xml"/>');
    spine.push('<itemref idref="c'+i+'"/>');
    toc.push('<li><a href="'+file+'">'+escape(name)+'</a></li>');
  });
  add('nav.xhtml',page(title,'<nav epub:type="toc"><ol>'+toc.join('')+'</ol></nav>'));
  add('book.opf','<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id">'+
    '<metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="id">urn:justfun:web:'+key+'</dc:identifier>'+
    '<dc:title>'+escape(title)+'</dc:title><dc:language>'+lang+'</dc:language><dc:source>'+escape(source)+'</dc:source>'+
    '<meta property="dcterms:modified">'+new Date().toISOString().split('.')[0]+'Z</meta></metadata>'+
    '<manifest>'+manifest.join('')+'</manifest><spine>'+spine.join('')+'</spine></package>');
  // Store already-compressed pictures and UTF-8 XML. EPUB requires mimetype first, uncompressed.
  return zipSync(files,{level:0});
}

if(parentPort){
  const article=extract(workerData);
  parentPort.postMessage({images:article.images.slice(0,48)});
  parentPort.once('message',assets=>{
    const book=buildBook(article,assets,workerData);
    parentPort.postMessage({book,title:article.title,missingImages:article.images.length-assets.filter(Boolean).length},[book.buffer]);
  });
}else module.exports={extract,buildBook};
