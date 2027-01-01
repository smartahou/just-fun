// Offline only. Exercise CLI classification and the isolated-world reader.
'use strict';
const assert=require('node:assert/strict');
const {test}=require('node:test');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const source=file=>fs.readFileSync(path.join(__dirname,'..',file),'utf8');
const cli={
  JfVideoImportError:class extends Error {},
  jfYoutubeLogin:message=>Object.assign(Error(message),{youtubeAuth:'pick'})
};
vm.runInNewContext(source('src/server/45d-ytdlp-import.js'),cli);
const failure=(text,authorized=false)=>cli.jfDlpFailure(text,'YouTube',authorized);
const denied='unable to download video data: HTTP Error 403: Forbidden';

test('Explicit bot checks can inspect the public player once, ordinary logins cannot',()=>{
  for(const hint of ['请登录，以便我们确认你不是聊天机器人','确认您不是机器人','Sign in to confirm you’re not a bot']){
    const error=failure('ERROR: [youtube] '+hint);
    assert.equal(error.youtubePlayer,true);
    assert.equal(error.youtubeAuth,'pick');
    assert.match(error.message,/要求验证/);
    assert.ok(!failure(hint,true).youtubePlayer);
  }
  assert.ok(!failure('请登录以确认您的年龄').youtubePlayer);
});

test('A public media request denied by the CLI is distinct from webpage and access failures',()=>{
  const error=failure('WARNING: sign in for more formats\nERROR: '+denied+' https://example.invalid/?token=SECRET');
  assert.equal(error.youtubePlayer,true);
  assert.match(error.message,/HTTP 403/);
  assert.doesNotMatch(error.message,/SECRET|example|网络/);
  assert.ok(!error.youtubeAuth);
  assert.ok(!failure(denied,true).youtubePlayer);
  assert.ok(!cli.jfDlpFailure(denied,'B 站',false).youtubePlayer);
  for(const reason of ['Private video','Members-only','Sign in to confirm your age','Premium only','DRM',
      'This is paid content','This video is not available in your country','authentication required','付费视频']){
    assert.ok(!failure('ERROR: '+reason+'. '+denied).youtubePlayer,reason);
  }
  for(const reason of ['unable to download webpage: HTTP Error 403: Forbidden','HTTP Error 403: Forbidden',
      'unable to download webpage: HTTP Error 429: Too Many Requests','HTTP Error 429: Sign in to confirm you’re not a bot']){
    assert.ok(!failure(reason).youtubePlayer,reason);
  }
  assert.match(failure('unable to download video data: HTTP Error 429: Too Many Requests').message,/429/);
  assert.ok(failure('Requested format is not available').youtubePlayer);
});

async function read(status,range,length='4',body='test'){
  const headers={'content-type':'video/mp4'};
  if(range!=null)headers['content-range']=range;
  if(length!=null)headers['content-length']=length;
  const env={
    location:{href:'https://example.invalid/watch'},AbortController,Blob,setTimeout,clearTimeout,
    FileReader:class {
      async readAsDataURL(blob){
        this.result='data:;base64,'+Buffer.from(await blob.arrayBuffer()).toString('base64');
        this.onload();
      }
    },
    fetch:async()=>new Response(body,{status,headers})
  };
  vm.runInNewContext(source('extensions/web-clipper/youtube.js'),env);
  const part=await env.jfYouTubeReadPart(env.location.href,'job','https://example.invalid/file');
  if(part?.data)assert.equal((await env.jfYouTubeReadPart(env.location.href,'job',null)).end,true);
  assert.equal(env.jfYouTubeReaders.size,0);
  return part;
}

test('The browser reader accepts complete 200 and verifiably complete single 206 responses',async()=>{
  for(const part of [await read(200),await read(206,'bytes 0-3/4')]){
    assert.equal(part?.size,4);
    assert.equal(Buffer.from(part.data,'base64').toString(),'test');
  }
  assert.equal((await read(403)).status,403);
});

test('Never publish partial, ambiguous or mismatched responses',async()=>{
  for(const args of [[206],[206,'bytes 0-3/4',null],[206,'bytes 0-3/4','4','abc'],[206,'bytes 0-3/4','4','abcde'],
      [206,'bytes 0-3/5'],[206,'bytes 1-4/5'],[206,'bytes 0-3/*'],[206,'bytes 0-4/5'],[206,'bytes 0-3/4, 5-6/7'],
      [206,'bytes 0-3/4','4e0'],[200,'bytes 0-3/4']]){
    const part=await read(...args);
    assert.ok(!part?.data&&!part?.end,JSON.stringify(args));
  }
});
