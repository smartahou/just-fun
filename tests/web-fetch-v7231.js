#!/usr/bin/env node
'use strict';
// Exercise the actual outbound path without making a DNS lookup or sending traffic.
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {EventEmitter}=require('node:events');
const {Readable}=require('node:stream');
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
  for(let i=0;i<5;i++)responses.push({status:307,headers:{location:'/loop'}});
  await assert.rejects(jfWebFetch(base),{status:502});
  responses.push({wait:true});
  await assert.rejects(jfWebFetch(base,{timeoutMs:20}),{status:504});
  await assert.rejects(jfWebFetch(base,{signal:AbortSignal.abort()}),{status:504});
  assert.equal(responses.length,0);
  console.log('PASS web fetch: normalized URLs, public DNS pinning, redirects, content bounds, charset, image signatures, timeout, abort');
}
main().catch(error=>{console.error(error);process.exitCode=1;});
