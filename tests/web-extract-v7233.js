#!/usr/bin/env node
'use strict';
const assert=require('node:assert/strict');
const {Worker}=require('node:worker_threads');
const {unzipSync,strFromU8}=require('fflate');
const {extract,buildBook}=require('../src/workers/web-article');
const url='https://paper.example/posts/42';
const base={source:url,url,type:'text/html',key:'article'};
const library='这是模拟的图书馆专栏，沿岸的学生常在河边阅读，在山间做笔记。';
const read=(content,options={})=>extract({...base,content,...options});
const fixture='<html lang="zh"><head><title>文章 | 站点</title><base href="../media/"></head>'+
  '<header><h1>站点名称</h1></header><article><h1 class="entry-title">周末刊 &amp; 特辑</h1>'+
  '<div class="asset-meta"><p class="vcard author">作者： <a href="/">王小河</a></p>'+
  '<abbr class="published" title="2026-12-25T23:20:00-08:00">2026年12月25日</abbr></div>'+
  '<div class="entry-content"><p>'+library+'</p><h2>古树</h2>'+
  '<figure><img src="data:,0" data-lazy-src="oak.webp#crop" alt="老树"><figcaption>图一：老树</figcaption></figure>'+
  '<p><img srcset="oak.webp 1400w, tree-small.jpg 400w" src="blank.gif"></p>'+
  '<picture><source srcset="fern.png 2x,fern-thumb.png 1x"><img></picture>'+
  '<p><a href="the-photo?t=1&amp;r=2">现场</a></p><p>常青树<span hidden>广告</span>在河岸边。</p>'+
  '<div class="ad-slot"><p>广告</p></div><div class="recommend-list">推荐阅读</div>'+
  '<div role="navigation"><a href="/x">下一篇</a></div><p style="display: none">隐藏</p>'+
  '<blockquote><p>摘自旅行随笔。</p></blockquote><ol start="3"><li>城市</li><li>乡村</li></ol>'+
  '<pre><code>&lt;abc&gt;\n   const x = 1 &amp; 2;</code></pre></div></article>'+
  '<div id="comments"><p class="vcard author">评论人</p><p>留言</p></div></html>';
const article=read(fixture);
assert.equal(article.title,'周末刊 & 特辑');
assert.equal(article.author,'王小河');
assert.equal(article.date,'2026-12-25');
assert.equal(article.chapters.length,2);
assert.deepEqual(article.images,['https://paper.example/media/oak.webp','https://paper.example/media/fern.png']);
assert.ok(article.preview.startsWith(library));
assert.doesNotMatch(article.preview,/<p>|&amp;|\x01|广告|下一篇|推荐阅读|隐藏|留言|评论人|站点名称/);
assert.match(article.preview,/<abc>/);
assert.match(article.preview,/城市 乡村/);
const xml=unzipSync(buildBook(article,[{type:'image/webp',data:Uint8Array.of(1)},null],{...base,revision:'2'}));
const opf=strFromU8(xml['book.opf']),chapter=strFromU8(xml['ch1.xhtml']);
assert.match(opf,/<dc:creator>王小河<\/dc:creator><dc:date>2026-12-25<\/dc:date>/);
assert.match(opf,/<meta name="jf:missing" content="1"\/>/);
assert.match(opf,/urn:justfun:web:article:2/);
assert.deepEqual(JSON.parse(strFromU8(xml['META-INF/jf-missing.json'])),[{index:1,url:article.images[1]}]);
assert.ok(chapter.includes('<!--jf-missing:1--><!--/jf-missing-->'));
assert.match(chapter,/<figure><img src="images\/0.webp" alt="老树"\/><figcaption>图一：老树<\/figcaption><\/figure>/);
assert.match(chapter,/<a href="https:\/\/paper.example\/media\/the-photo\?t=1&amp;r=2">现场<\/a>/);
assert.match(chapter,/<pre><code>&lt;abc&gt;\n   const x = 1 &amp; 2;<\/code><\/pre>/);
assert.match(chapter,/<ol start="3"><li>城市<\/li><li>乡村<\/li><\/ol>/);
assert.match(chapter,/<blockquote><p>摘自旅行随笔。<\/p><\/blockquote>/);
assert.doesNotMatch(chapter,/广告|下一篇|推荐阅读|隐藏|留言|评论人|站点名称/);

// Preserve a readable fallback beyond the download cap, without a broken retry entry.
const gallery=read('<p>'+library+'</p>'+Array.from({length:50},(_,i)=>'<img src="/'+i+'.jpg" alt="图 '+i+'">').join(''));
const picture={type:'image/jpeg',data:Uint8Array.of(1)};
const partial=unzipSync(buildBook(gallery,[null,...Array(47).fill(picture)],base));
assert.match(strFromU8(partial['book.opf']),/<meta name="jf:missing" content="3"\/>/);
assert.deepEqual(JSON.parse(strFromU8(partial['META-INF/jf-missing.json'])),[{index:0,url:gallery.images[0]}]);
const page=strFromU8(partial['ch0.xhtml']);
assert.ok(page.includes('<!--jf-missing:0-->图 0<!--/jf-missing-->'));
assert.ok(page.includes('图 48图 49'));
assert.doesNotMatch(page,/jf-missing:48|jf-missing:49/);
assert.equal(unzipSync(buildBook(article,[picture,picture],base))['META-INF/jf-missing.json'],undefined);

// Respect declared dates rather than inventing them from a URL or time zone conversion.
const metadata=read('<meta property="og:title" content="夜间开馆"><meta name="author" content="R &amp; D">'+
  '<meta property="article:published_time" content="2024-02-29T00:20:00+08:00"><article><p>'+library+'</p></article>');
assert.deepEqual([metadata.title,metadata.author,metadata.date],['夜间开馆','R & D','2024-02-29']);
const graph=read('<script type="application/ld+json">{"@graph":[{"@type":"Organization","name":"媒体集团"},'+
  '{"@type":"NewsArticle","headline":"阅读新知","datePublished":"2023-02-29",'+
  '"author":[{"@type":"Person","name":"甲"},{"name":"乙"}]}]}</script><article><p>'+library+'</p></article>');
assert.deepEqual([graph.title,graph.author,graph.date],['阅读新知','甲、乙','']);
const capture=read('<p>'+library+'</p>',{title:'采集标题',author:' 王先生 ',date:'2026年7月1日'});
assert.deepEqual([capture.title,capture.author,capture.date],['采集标题','王先生','2026-07-01']);

// No title-only chapter. Link-heavy related material must not displace the article.
const simple=read('<main><article><h1>读者手册</h1><h2>入馆</h2><p>'+library+'</p><h2>借阅</h2><p>'+library+'</p></article>'+
  '<div>'+'<a href="/a">热门分享热门分享热门分享</a>'.repeat(100)+'</div></main>');
assert.equal(simple.chapters.length,2);
assert.match(simple.chapters[0].body,/<h1>读者手册<\/h1>.*<h2>入馆<\/h2>/s);
assert.doesNotMatch(simple.preview,/热门分享/);
assert.ok(read('<p>'+library.repeat(40)+'</p>').preview.length<=400);
const emojis=read('<h1>'+'河'.repeat(159)+'🌻</h1><p>'+'山'.repeat(399)+'🌻</p>');
assert.equal(emojis.title,'河'.repeat(159));
assert.equal(emojis.preview,'山'.repeat(399));
const tables=read('<article><p>'+library+'</p><table><caption>阅览室</caption><tr><th>楼层</th><th>藏书</th></tr>'+
  '<tr><th>三楼</th><td>历史</td></tr></table><table><tr><th>一</th><th>二</th><th>三</th><th>四</th><th>五</th></tr>'+
  '<tr><td>甲</td><td>乙</td><td>丙</td><td>丁</td><td>戊</td></tr></table></article>').chapters[0].body;
assert.match(tables,/<table><caption>阅览室<\/caption>/);
assert.match(tables,/<th scope="col">楼层<\/th>/);
assert.match(tables,/<th scope="row">三楼<\/th>/);
assert.match(tables,/<strong>五<\/strong>：戊/);
const verbose='长'.repeat(300);
const verboseTable=read('<p>'+library+'</p><table><tr><th>'+verbose+'</th></tr>'+
  '<tr><td>第一行</td></tr><tr><td>第二行</td></tr></table>');
assert.equal(verboseTable.chapters[0].body.split(verbose).length,2);
assert.throws(()=>read('<p>拒绝访问</p><script>load()</script>'));
assert.throws(()=>read('<title>Just a moment...</title><p>'+library+'</p>'));

async function handshake(){
  const worker=new Worker(require.resolve('../src/workers/web-article'),{workerData:{...base,content:fixture}});
  try{
    const result=await new Promise((resolve,reject)=>{
      worker.on('error',reject);
      worker.on('message',message=>{
        if(message.book)return resolve(message);
        try{
          assert.deepEqual(message.sections,['周末刊 & 特辑','古树']);
          assert.equal(message.imageCount,2);
          assert.equal(message.preview,article.preview);
          assert.equal(message.author,article.author);
          assert.equal(message.date,article.date);
          worker.postMessage([null,null]);
        }catch(error){reject(error);}
      });
    });
    assert.equal(result.missingImages,2);
    assert.ok(result.book.length);
  }finally{await worker.terminate();}
}
handshake().then(()=>console.log('PASS structured extraction, metadata, image candidates, tables, preview and worker protocol'))
  .catch(error=>{console.error(error);process.exitCode=1;});
