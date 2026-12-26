#!/usr/bin/env node
'use strict';
// Exercise the actual outbound path without making a DNS lookup or sending traffic.
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {EventEmitter}=require('node:events');
const {Readable}=require('node:stream');
const zlib=require('node:zlib');
const source=fs.readFileSync(path.join(__dirname,'../src/server/45a-web-fetch.js'),'utf8');
const good={address:'93.184.216.34',family:4};
const responses=[],requests=[],resolved=[];
function lookup(host,options,done){
  assert.equal(options.all,true);
  resolved.push(host);
  if(host==='mixed.example')return done(null,[good,{address:'fd00::3',family:6}]);
  if(host==='private.example')return done(null,[{address:'192.168.1.2',family:4}]);
  if(host==='broken.example')return done(Error('secret DNS context'));
  done(null,[good]);
}
function get(url,options,receive){
  const req=new EventEmitter();
  queueMicrotask(()=>{
    assert.equal(options.agent,false);
    assert.equal(options.rejectUnauthorized,true);
    assert.deepEqual(options.headers['Accept-Encoding'].split(/,\s*/).sort(),['br','deflate','gzip']);
    assert(!Object.keys(options.headers).some(x=>/cookie|referer|authorization/i.test(x)));
    options.lookup(url.hostname,{all:true},(error,addresses)=>{
      if(error)return req.emit('error',error);
      assert.deepEqual(addresses,[good]);
      requests.push(url.href);
      const step=responses.shift();
      assert(step,'unplanned request');
      if(step.wait){
        const timer=setTimeout(()=>req.emit('error',Error('abort not received')),1000);
        options.signal.addEventListener('abort',()=>{
          clearTimeout(timer);
          req.emit('error',options.signal.reason);
        },{once:true});
        return;
      }
      const res=Readable.from(step.data||[Buffer.from('ok')]);
      res.statusCode=step.status||200;
      res.headers={'content-type':'text/html',...step.headers};
      receive(res);
    });
  });
  return req;
}
const {jfWebUrl,jfWebFetch}=vm.runInNewContext(source+'\n;({jfWebUrl,jfWebFetch})',{
  URL,Buffer,TextDecoder,AbortSignal,
  jfReaderError:(status,message)=>Object.assign(Error(message),{status}),
  jfReadingTextDecode:data=>data.toString(),
  require:id=>id==='node:dns'?{lookup}:['node:https','node:http'].includes(id)?{get}:require(id)
});
async function checkEncoding(base){
  // Serve the encoded length and cut the response inside the compression header.
  // Only the network is mocked. Node's actual decoders and size limits run here.
  function serve(encoding,data,type='text/html'){
    responses.push({headers:{'content-type':type,'content-encoding':encoding,'content-length':String(data.length)},
      data:[data.subarray(0,2),data.subarray(2)]});
  }
  const html=Buffer.from('<h1>压缩网页</h1><p>在河边阅读，抵达故事的下一章。</p>');
  const textLimit=2*1024*1024;
  const oversized=Buffer.alloc(textLimit+1,97);
  for(const [encoding,compress] of Object.entries({gzip:zlib.gzipSync,br:zlib.brotliCompressSync,deflate:zlib.deflateSync})){
    const bytes=compress(html);
    serve(' '+encoding.toUpperCase()+' ',bytes);
    const result=await jfWebFetch(base);
    assert.equal(result.type,'text/html');
    assert.deepEqual(result.data,html,encoding);
    assert.equal(result.text,html.toString(),encoding);

    serve(encoding,bytes.subarray(0,bytes.length-3));
    await assert.rejects(jfWebFetch(base),{status:422,message:/压缩/},encoding+' truncated');

    const small=compress(oversized);
    assert.ok(small.length<textLimit);
    serve(encoding,small);
    await assert.rejects(jfWebFetch(base),{status:413,message:/2 MB/},encoding+' expanded length');
  }
  serve('gzip',zlib.gzipSync(oversized.subarray(0,textLimit)));
  assert.equal((await jfWebFetch(base)).data.length,textLimit);
  serve('deflate',zlib.deflateSync(Buffer.from([0xd6,0xd0])),'text/plain; charset=gbk');
  assert.equal((await jfWebFetch(base)).text,'中');

  const png=Buffer.from('89504e470d0a1a0a','hex');
  serve('br',zlib.brotliCompressSync(png),'image/png');
  assert.deepEqual((await jfWebFetch(base,{image:true})).data,png);
  serve('gzip',zlib.gzipSync(html),'image/png');
  await assert.rejects(jfWebFetch(base,{image:true}),{status:415});
  const tooBig=Buffer.alloc(4*1024*1024+1);
  png.copy(tooBig);
  serve('gzip',zlib.gzipSync(tooBig),'image/png');
  await assert.rejects(jfWebFetch(base,{image:true}),{status:413,message:/4 MB/});

  for(const encoding of ['unknown','gzip, br']){
    serve(encoding,html);
    await assert.rejects(jfWebFetch(base),{status:415},encoding);
  }
}
async function main(){
  const base='https://news.example/post';
  for(const u of ['file:///etc', 'ftp://some.example/', 'https://guest:pass@news.example/', 'https://x.y:8443',
    'http://localhost./', 'http://machine', 'http://router.local', 'http://127.1', 'http://0x7f000001',
    'https://169.254.169.254/', 'http://0.0.0.0', 'http://172.31.255.255/', 'http://192.168.0.1/',
    'https://100.64.0.5/', 'http://198.18.0.1/', 'http://224.0.0.1/', 'http://255.255.255.255',
    'http://[::1]', 'https://[::ffff:10.0.0.1]/', 'http://[fc00::1]/', 'http://[fe80::1]/',
    'http://[64:ff9b::a00:1]/', 'http://[2001:db8::1]/', 'http://[2002:7f00:1::]/']){
    assert.throws(()=>jfWebUrl(u),e=>[400,403].includes(e.status),u);
  }
  assert.equal(jfWebUrl('HTTPS://NEWS.Example:443/post#heading').href,base);
  assert.equal(jfWebUrl('/story',base).href,'https://news.example/story');
  assert.equal(jfWebUrl('https://[2606:4700::1111]').hostname,'[2606:4700::1111]');
  await assert.rejects(jfWebFetch('https://mixed.example/'),{status:403});
  await assert.rejects(jfWebFetch('https://private.example/'),{status:403});
  await assert.rejects(jfWebFetch('https://broken.example/'),e=>e.status===502&&!e.message.includes('secret'));
  assert.equal(requests.length,0);
  responses.push({status:302,headers:{location:'https://private.example/'}});
  await assert.rejects(jfWebFetch(base),{status:403});
  assert.deepEqual(requests,[base]);
  assert.deepEqual(resolved.slice(-2),['news.example','private.example']);
  responses.push({status:301,headers:{location:'/story#fragment'}},
    {headers:{'content-type':'text/plain; charset=gbk'},data:[Buffer.from([0xd6,0xd0])]});
  const result=await jfWebFetch(base);
  assert.equal(result.url,'https://news.example/story');
  assert.equal(result.type,'text/plain');
  assert.equal(result.text,'中');
  assert.equal(result.data.length,2);
  responses.push({status:302,headers:{location:'http://news.example/path'}});
  await assert.rejects(jfWebFetch(base),{status:403});
  responses.push({status:403},{headers:{'content-type':'application/pdf'}},
    {headers:{'content-length':'999999999'}},{data:[Buffer.alloc(2097152),Buffer.alloc(1)]});
  for(const status of [502,415,413,413])await assert.rejects(jfWebFetch(base),{status});
  const webp=Buffer.from('RIFFxxxxWEBPtest');
  responses.push({headers:{'content-type':'image/svg+xml'}},{headers:{'content-type':'image/png'}},
    {headers:{'content-type':'image/webp'},data:[webp]});
  for(let i=0;i<2;i++)await assert.rejects(jfWebFetch(base,{image:true}),{status:415});
  const picture=await jfWebFetch(base,{image:true});
  assert.equal(picture.type,'image/webp');
  assert(picture.data.equals(webp));
  assert.equal(picture.text,undefined);
  await checkEncoding(base);
  for(let i=0;i<5;i++)responses.push({status:307,headers:{location:'/loop'}});
  await assert.rejects(jfWebFetch(base),{status:502});
  responses.push({wait:true});
  await assert.rejects(jfWebFetch(base,{timeoutMs:20}),{status:504});
  await assert.rejects(jfWebFetch(base,{signal:AbortSignal.abort()}),{status:504});
  assert.equal(responses.length,0);
  console.log('PASS web fetch: normalized URLs, public DNS pinning, redirects, gzip/br/deflate, coding errors, compressed and inflated bounds, charset, image signatures, timeout, abort');
}
main().catch(error=>{console.error(error);process.exitCode=1;});
