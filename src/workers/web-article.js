'use strict';
// No browser, network or file access. The main thread supplies the article,
// then only the images that passed the same outbound policy as the page.
const {parentPort,workerData}=require('node:worker_threads');
const {parse}=require('parse5');
const {zipSync,strToU8}=require('fflate');
const MarkdownIt=require('markdown-it');

const clean=s=>s.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]/g,'');
const escape=s=>clean(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
const attr=(n,key)=>n.attrs?.find(a=>a.name===key)?.value||'';
const clip=(s,n)=>s.slice(0,n).replace(/[\ud800-\udbff]$/,'');
const label=s=>typeof s==='string'?clip(clean(s).replace(/\s+/g,' ').trim(),160):'';
const text=n=>n.nodeName==='#text'?n.value:(n.childNodes||[]).map(text).join('');
const skip=new Set(['script','style','noscript','template','link','object','iframe','embed','canvas',
  'audio','video','svg','math','form','input','button','select','textarea','nav','aside','footer','dialog']);

// A date in the publisher's local day is more useful here than a UTC timestamp.
// Reject invalid calendar dates instead of silently rolling into the next month.
function day(value){
  const parts=/^(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})(?:日|[T\s]|$)/.exec(label(value));
  if(!parts)return '';
  const [,y,m,d]=parts,iso=y+'-'+m.padStart(2,'0')+'-'+d.padStart(2,'0');
  const time=Date.parse(iso);
  return Number.isFinite(time)&&new Date(time).toISOString().startsWith(iso)?iso:'';
}
function byline(value){
  const author=label(value).replace(/^(?:作者[：:\s]*|撰文[：:\s]*|by\s+)/i,'').trim();
  return !/^https?:\/\//i.test(author)&&author.length<=100?author:'';
}
function schemaArticle(n,meta){
  const raw=text(n);
  if(raw.length>128*1024)return;
  try{
    const data=JSON.parse(raw);
    const records=Array.isArray(data)?data:Array.isArray(data?.['@graph'])?data['@graph']:[data];
    const post=records.find(r=>[].concat(r?.['@type']).some(t=>typeof t==='string'&&/(?:Article|BlogPosting|NewsPosting)$/i.test(t)));
    if(!post)return;
    meta.title||=label(post.headline)||label(post.name);
    meta.author||=byline([].concat(post.author).map(v=>byline(v?.name||v)).filter(Boolean).slice(0,5).join('、'));
    meta.date||=day(post.datePublished);
  }catch{} // Optional structured data is often malformed. Never evaluate it.
}
function articleRoot(html){
  const doc=parse(html),meta={},structured={},visible={};
  let count=0,headline='',title='',best=null,ranking=0,lang='',base='';
  function visit(n,depth){
    if(++count>60000||depth>120)throw Error('页面结构过于复杂');
    if(n.nodeName==='#text')return n.value.trim().length;
    const tag=n.tagName;
    if(tag==='html')lang=attr(n,'lang');
    if(tag==='base'&&!base)base=attr(n,'href');
    if(tag==='title'&&!title)title=label(text(n));
    const property=attr(n,'itemprop').toLowerCase();
    if(tag==='meta'){
      const key=(attr(n,'property')||attr(n,'name')||property).toLowerCase(),value=attr(n,'content');
      if(/^(?:og:title|twitter:title|headline)$/.test(key))meta.title||=label(value);
      if(/^(?:author|article:author|byl|dc.creator|parsely-author)$/.test(key))meta.author||=byline(value);
      if(/^(?:article:published_time|datepublished|pubdate|date|date.created|dc.date|publishdate|parsely-pub-date)$/.test(key))meta.date||=day(value);
    }
    if(tag==='script'&&attr(n,'type').toLowerCase()==='application/ld+json')schemaArticle(n,structured);
    const identity=attr(n,'id')+' '+attr(n,'class');
    if(skip.has(tag)||n.attrs?.some(a=>a.name==='hidden')||attr(n,'aria-hidden')==='true'||
       /^(?:navigation|complementary|contentinfo|dialog|banner|toolbar)$/i.test(attr(n,'role'))||
       /(?:^|[\s_-])(?:comments?|related|sidebar|breadcrumbs?|share|advertisement|newsletter|social|pagination|entry-nav|ads?|adverts?|promo|sponsored|recommend(?:ed|ations?)?|subscribe|cookie-banner|toolbar|site-header|site-footer)(?:$|[\s_-])/i.test(identity)||
       /(?:display\s*:\s*none|visibility\s*:\s*hidden)/i.test(attr(n,'style'))){
      n.childNodes=[];n.omit=true;return 0;
    }
    let length=0;
    for(const child of n.childNodes||[])length+=visit(child,depth+1);
    if(tag==='h1'&&!headline)headline=label(text(n));
    if(/(?:^|\s)(?:entry-title|post-title|article-title|rich_media_title)(?:$|\s)/i.test(identity)||property==='headline')
      visible.title||=label(text(n));
    const author=property==='author'||attr(n,'rel')==='author'||
      /(?:^|\s)(?:vcard author|author|author-name|byline|post-author|js_name)(?:$|\s)/i.test(identity);
    const date=property==='datepublished'||/(?:^|\s)(?:published|post-date|publish_time|article-date)(?:$|\s)/i.test(identity);
    if(author&&!visible.author)visible.author=byline(text(n));
    if((date||tag==='time')&&!visible.date)
      visible.date=day(attr(n,'datetime')||attr(n,'title')||text(n));
    if((date||author||/(?:^|\s)(?:asset-meta|entry-meta|post-meta)(?:$|\s)/.test(identity))&&length<128){
      n.omit=true;return 0;
    }
    // Discount long link directories so a site-wide wrapper cannot outscore
    // the meaningful article inside it merely by containing more links.
    const weight=/(?:^|\s)(?:(?:entry|post|article)[-_](?:content|body)|markdown-body|rich_media_content|js_content|articleContent|articleBody|Post-RichText)(?:$|\s)/i.test(identity)||
        property==='articlebody'?8:tag==='article'?6:tag==='main'||attr(n,'role')==='main'?4:
        /(?:^|\s)(?:content|main-content|post)(?:$|\s)/i.test(identity)?2:tag==='body'?1:0;
    const score=weight*length;
    if(score>ranking){best=n;ranking=score;}
    return tag==='a'?0:length;
  }
  visit(doc,0);
  if(!best)throw Error('未找到正文');
  return {best,base,title:visible.title||meta.title||structured.title||headline||title,
    author:meta.author||structured.author||visible.author||'',date:meta.date||structured.date||visible.date||'',
    lang:lang.length<=64&&/^[a-z]{2,3}(?:-[a-z\d]{2,8})*$/i.test(lang)?lang:'und'};
}

// Keep only one image per source. Prefer a full-size lazy-load target; pick
// the closest responsive candidate to 1400 CSS px or a 2x density where possible.
function pictureSource(n,resolve){
  for(const key of ['data-src','data-original','data-lazy-src','data-actualsrc','data-url']){
    const href=resolve(attr(n,key));
    if(href)return href;
  }
  const sources=n.parentNode?.tagName==='picture'?n.parentNode.childNodes.filter(s=>s.tagName==='source'):[];
  for(const source of [n,...sources]){
    if(/image\/(?:avif|svg)/i.test(attr(source,'type')))continue;
    const set=attr(source,'data-srcset')||attr(source,'srcset');
    if(/data:/i.test(set))continue;
    let best='',score=Infinity;
    for(const item of set.split(',',64)){
      const [raw,descriptor='1x']=item.trim().split(/\s+/,2);
      const href=resolve(raw);
      if(!href||!/^(\d+(?:\.\d+)?)[wx]$/.test(descriptor))continue;
      const width=parseFloat(descriptor)*(descriptor.endsWith('x')?700:1);
      const distance=Math.abs(width-1400);
      if(distance<score){best=href;score=distance;}
    }
    if(best)return best;
  }
  return resolve(attr(n,'src'));
}

// Wide comparison tables would be illegible on a single paper leaf.
// Expand each record with the corresponding column labels in that case.
function renderTable(n,render){
  const rows=[],children=n.childNodes||[];
  const caption=children.find(c=>c.tagName==='caption');
  let output=caption?render(caption):'';
  function visit(node){
    if(node.omit)return;
    if(node.tagName==='tr'){
      const cells=node.childNodes.filter(c=>!c.omit&&['td','th'].includes(c.tagName));
      if(cells.length)rows.push(cells.map(c=>({head:c.tagName==='th',body:render(c)})));
    }else if(/^(?:table|thead|tbody|tfoot)$/.test(node.tagName))node.childNodes.forEach(visit);
  }
  visit(n);
  if(!rows.length)return output;
  const header=rows[0].every(c=>c.head);
  if(rows.some(r=>r.length>4||r.some(c=>c.body.length>220||c.body.includes('\x01')))){
    // Never multiply a bulky heading or an image by the number of records.
    const repeat=header&&rows[0].every(c=>c.body.length<=220&&!c.body.includes('\x01'))&&
      rows[0].reduce((sum,c)=>sum+c.body.length+18,0)*rows.length<=3000000;
    const labels=repeat?rows.shift().map(c=>c.body):[];
    if(!rows.length)return '<p>'+output+labels.join('　')+'</p>';
    return output+rows.map(row=>'<p>'+row.map((c,i)=>
      (labels[i]?'<strong>'+labels[i]+'</strong>：':'')+c.body).join('<br/>')+'</p>').join('');
  }
  function row(cells,first){
    return '<tr>'+cells.map(c=>c.head?'<th scope="'+(first?'col':'row')+'">'+c.body+'</th>':'<td>'+c.body+'</td>').join('')+'</tr>';
  }
  const head=header?'<thead>'+row(rows.shift(),true)+'</thead>':'';
  return '<table>'+(output?'<caption>'+output+'</caption>':'')+head+'<tbody>'+rows.map(cells=>row(cells,false)).join('')+'</tbody></table>';
}

function extract({source,url,type,content,title:hint,author,date}){
  let html=clean(content);
  if(type==='text/markdown'||(type==='text/plain'&&/\.md$/i.test(new URL(url).pathname))){
    html=new MarkdownIt({html:false}).render(html);
  }else if(type==='text/plain'){
    html=html.split(/\r?\n\s*\r?\n/).map(p=>'<p>'+escape(p)+'</p>').join('');
  }
  const root=articleRoot(html);
  const title=root.title||label(hint)||new URL(source).hostname;
  const images=[],index=new Map(),blocks=[];
  let base=url;
  function resolve(raw){
    if(!raw||raw.length>4096||raw.startsWith('#'))return '';
    try{
      const u=new URL(raw,base);
      if(/^https?:$/.test(u.protocol)&&!u.username&&!u.password&&!u.port&&u.href.length<=4096)return u.href;
    }catch{}
    return '';
  }
  base=resolve(root.base)||url;
  // Rebuild from plain text and a small vocabulary. No source attributes,
  // CSS, element ids, arbitrary tags or remote image URLs enter the reader.
  function render(n){
    if(n.omit)return '';
    if(n.nodeName==='#text')return escape(n.value);
    const tag=n.tagName;
    if(tag==='br')return '<br/>';
    if(tag==='table')return renderTable(n,render);
    if(tag==='img'){
      if(['width','height'].some(k=>/^(?:0|1|2)(?:px)?$/.test(attr(n,k))))return '';
      const alt=escape(label(attr(n,'alt')));
      const src=pictureSource(n,resolve).split('#')[0];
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
    if(tag==='ol'&&/^\d{1,6}$/.test(attr(n,'start')))return '<ol start="'+attr(n,'start')+'">'+inner+'</ol>';
    if(/^(?:em|i|b|strong|code|sub|sup|s|u|mark|kbd|small|del|pre|blockquote|ol|ul|li|p|h[1-6]|figure|figcaption)$/.test(tag))
      return '<'+tag+'>'+inner+'</'+tag+'>';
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
    if(/^(?:html|body|main|article|section|div|header|address|details|dl|dt|dd)$/.test(tag)){
      flush();
      for(const child of n.childNodes||[])walk(child);
      flush();return;
    }
    if(/^(?:p|h[1-6]|blockquote|ul|ol|pre|table|figure|figcaption)$/.test(tag)){
      flush();
      const name=/^h[1-3]$/.test(tag)?label(text(n)):'';
      if(tag==='h1'&&name&&!heading){heading=name;return;}
      const body=render(n).trim();
      if(body)blocks.push({html:body,section:name,level:tag});
    }else pending+=render(n);
  }
  walk(root.best);flush();
  const chapters=[{title:heading||title,body:'<h1>'+escape(heading||title)+'</h1>'}];
  const splitAt=blocks.some(b=>b.level==='h2')?'h2':'h3';
  let length=0;
  for(const [i,block] of blocks.entries()){
    length+=block.html.length;
    if(length>3000000||blocks.length>12000)throw Error('正文过长');
    // Avoid creating a cover consisting solely of the title before the first heading.
    if(block.section&&(block.level===splitAt||block.level==='h1')&&chapters.length<120){
      if(!i)chapters[0].title=block.section;
      else chapters.push({title:block.section,body:''});
    }
    chapters.at(-1).body+=block.html+'\n';
  }
  const prose=blocks.map(b=>b.html).join(' ').replace(/<br\/>|<\/(?:li|p|th|td|caption|figcaption)>/g,' ')
    .replace(/<[^>]*>|\x01\d+\x02[^\x03]*\x03/g,'')
    .replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&quot;/g,'"').replace(/&amp;/g,'&')
    .replace(/\s+/g,' ').trim();
  if(prose.replace(/\s/g,'').length<24||/^(?:just a moment|attention required|access denied|请登录|安全验证|人机验证)/i.test(title))
    throw Error('没有找到可阅读的正文，请尝试公开文章页');
  return {title:heading||title,author:root.author||byline(author),date:root.date||day(date),lang:root.lang,
    preview:clip(prose,400),chapters,images};
}

function buildBook(article,assets,{source,key,revision,archive}){
  const {title,chapters,lang,author,date,images}=article;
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
  // Leave alt text readable offline. A later retry needs only failed image
  // URLs and their stable source indices, never the live HTML document.
  const missing=images.slice(0,48).map((url,index)=>({index,url})).filter(item=>!pictures[item.index]);
  if(missing.length)files['META-INF/jf-missing.json']=strToU8(JSON.stringify(missing));
  chapters.forEach(({title:name,body},i)=>{
    const file='ch'+i+'.xhtml';
    const html=body.replace(/\x01(\d+)\x02([^\x03]*)\x03/g,(_,idx,alt)=>{
      if(pictures[idx])return '<img src="'+pictures[idx]+'" alt="'+alt+'"/>';
      return Number(idx)<48?'<!--jf-missing:'+idx+'-->'+alt+'<!--/jf-missing-->':alt;
    });
    add(file,page(name,html));
    manifest.push('<item id="c'+i+'" href="'+file+'" media-type="application/xhtml+xml"/>');
    spine.push('<itemref idref="c'+i+'"/>');
    toc.push('<li><a href="'+file+'">'+escape(name)+'</a></li>');
  });
  add('nav.xhtml',page(title,'<nav epub:type="toc"><ol>'+toc.join('')+'</ol></nav>'));
  const id=key+(revision?':'+revision:'');
  add('book.opf','<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id">'+
    '<metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="id">urn:justfun:web:'+escape(id)+'</dc:identifier>'+
    '<dc:title>'+escape(title)+'</dc:title><dc:language>'+lang+'</dc:language><dc:source>'+escape(source)+'</dc:source>'+
    (author?'<dc:creator>'+escape(author)+'</dc:creator>':'')+(date?'<dc:date>'+date+'</dc:date>':'')+
    (archive?'<meta name="jf:archive" content="weekly"/>':'')+
    '<meta name="jf:missing" content="'+(images.length-pictures.filter(Boolean).length)+'"/>'+
    '<meta property="dcterms:modified">'+new Date().toISOString().split('.')[0]+'Z</meta></metadata>'+
    '<manifest>'+manifest.join('')+'</manifest><spine>'+spine.join('')+'</spine></package>');
  // Store already-compressed pictures and UTF-8 XML. EPUB requires mimetype first, uncompressed.
  return zipSync(files,{level:0});
}

if(parentPort){
  const article=extract(workerData);
  const {title,author,date,preview,images}=article;
  parentPort.postMessage({images:images.slice(0,48),imageCount:images.length,title,author,date,preview,
    sections:article.chapters.map(ch=>ch.title)});
  parentPort.once('message',assets=>{
    const book=buildBook(article,assets,workerData);
    parentPort.postMessage({book,title,missingImages:images.length-assets.filter(Boolean).length},[book.buffer]);
  });
}else module.exports={extract,buildBook};
