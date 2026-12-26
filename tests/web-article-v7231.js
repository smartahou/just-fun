#!/usr/bin/env node
'use strict';
const assert=require('node:assert/strict');
const {unzipSync,strFromU8}=require('fflate');
const {extract,buildBook}=require('../src/workers/web-article');
const source='https://example.org/post?a=1&b=2';
const options={source,url:'https://example.org/path/article.html',type:'text/html',key:'document'};
const h1='图书馆 & 河畔';
const input='<html lang="zh-CN"><title>图书馆 » 博客</title><body><header>导航</header>'+
  '<h1>图书馆 &amp; 河畔</h1><div class="entry-content" id="main-content">'+
  '<p style="color:red" onclick="evil()">河畔的图书馆在清晨开门，<strong>第一批读者</strong>已经坐在了窗边。</p>'+
  '<a href="javascript:evil()">引用</a><a href="../other?a=1&amp;b=2#quote" ping="/other">出处</a>'+
  '<img width="1" src="/tracker"><p><img src="/river.png" onerror="evil()"></p>'+
  '<h2>沿岸步道</h2><img data-src="/river.png" alt="河 &amp; 岸"><img src="missing.jpg" alt="树影">'+
  '<pre>&lt;script&gt;示例&lt;/script&gt;</pre><blockquote>从图书馆走到河边只有十分钟。</blockquote>'+
  '<div hidden>广告</div><script>evil()</script><iframe src="/other">嵌入</iframe><svg onload="evil()"></svg>'+
  '<div id="related_entries">相关</div></div><div id="comments">评论</div><footer>页脚</footer></body></html>';
const article=extract({...options,content:input});
assert.equal(article.title,h1);
assert.equal(article.lang,'zh-CN');
assert.equal(extract({...options,content:input.replace('zh-CN','zh'+'-us'.repeat(22000))}).lang,'und');
assert.deepEqual(article.chapters.map(c=>c.title),[h1,'沿岸步道']);
assert.deepEqual(article.images,['https://example.org/river.png','https://example.org/path/missing.jpg']);
const book=buildBook(article,[{type:'image/png',data:Uint8Array.of(1,2,3)},null],options);
assert.equal(strFromU8(book.slice(30,58)),'mimetypeapplication/epub+zip');
assert.equal(book[8],0);
const zip=unzipSync(book);
const read=name=>strFromU8(zip[name]);
assert.match(read('book.opf'),/<dc:source>https:\/\/example.org\/post\?a=1&amp;b=2<\/dc:source>/);
assert.equal(read('book.opf').match(/cover-image/g).length,1);
assert.ok(read('nav.xhtml').includes('沿岸步道'));
assert.equal(read('nav.xhtml').match(/<li>/g).length,2);
const chapters=read('ch0.xhtml')+read('ch1.xhtml');
assert.equal(chapters.match(/src="images\/0\.png"/g).length,2);
assert.match(chapters,/alt="河 &amp; 岸"/);
assert.match(chapters,/树影/);
assert.match(chapters,/&lt;script&gt;示例&lt;\/script&gt;/);
assert.match(chapters,/<strong>第一批读者<\/strong>/);
assert.ok(chapters.includes('<a href="https://example.org/other?a=1&amp;b=2#quote">出处</a>'));
assert.doesNotMatch(chapters,/evil|javascript:|onerror|onclick|ping=|<script|<svg|<iframe|style=|导航|广告|相关|评论|页脚|src="https?:/);
const md=extract({...options,type:'text/markdown',content:'# 河流日记\n\n从桥上看过去，河水穿过城区，河边的孩子正在和家人一起散步。\n\n## 入夜\n\n![桥](pic.jpg)'});
assert.deepEqual(md.chapters.map(c=>c.title),['河流日记','入夜']);
assert.deepEqual(md.images,['https://example.org/path/pic.jpg']);
assert.throws(()=>extract({...options,content:'<main><script>load()</script>请开启 JS</main>'}));
assert.throws(()=>extract({...options,content:'<div>'.repeat(300)+'<p>deep</p>'}));
// Publication may fail mid-write. Keep existing files and remove our partial copy.
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const targetDir=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'jf-architecture-test-web-publish-'));
try{
  const code=fs.readFileSync(path.join(__dirname,'../src/server/45b-web-books.js'),'utf8');
  const io=Object.create(fs);
  const publish=vm.runInNewContext(code+'\n;jfWebStore',{
    targetDir,path,fs:io,crypto:require('node:crypto'),
    jfReaderError:(status,message)=>Object.assign(Error(message),{status})
  });
  const save=()=>publish(book,'../../abc:DEF*',source,new AbortController().signal);
  const folder=path.join(targetDir,'网页收藏');
  io.writeFileSync=(fd,data)=>{fs.writeSync(fd,data,0,8);throw Error('full');};
  assert.throws(save,/full/);
  assert.deepEqual(fs.readdirSync(folder),[]);
  delete io.writeFileSync;
  save();
  const [name]=fs.readdirSync(folder);
  assert.match(name,/\.epub$/);
  assert.throws(save,{code:'EEXIST'});
  assert.deepEqual(fs.readdirSync(folder),[name]);
  assert.deepEqual(fs.readFileSync(path.join(folder,name)),Buffer.from(book));
  fs.renameSync(folder,path.join(targetDir,'saved'));
  const other=path.join(targetDir,'other');
  fs.mkdirSync(other);
  fs.symlinkSync(other,folder,'junction');
  assert.throws(save,{status:403});
  assert.deepEqual(fs.readdirSync(other),[]);
}finally{
  fs.rmSync(targetDir,{recursive:true,force:true});
}
console.log('PASS article extraction, safe markup, chapters, EPUB package, Markdown and non-destructive publication');
