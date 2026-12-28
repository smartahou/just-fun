'use strict';
// A loopback CONNECT proxy terminates the tunnel at an in-process TLS
// server. The DNS answers are synthetic and no public socket is allowed.
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),vm=require('node:vm');
const net=require('node:net'),http=require('node:http'),https=require('node:https'),tls=require('node:tls');
const {execFileSync}=require('node:child_process');
const {once}=require('node:events');
const host='video.twimg.com',address='93.184.216.34';
const url=new URL('https://'+host+'/amplify_video/123/vid/avc1/3840x2160/sample.mp4?tag=TEST_ONLY');

function fixtures(dir){
  const gitSSL=[process.env.ProgramFiles,process.env['ProgramFiles(x86)']]
    .filter(Boolean).map(root=>path.join(root,'Git','usr','bin','openssl.exe')).find(p=>fs.existsSync(p));
  const run=(bin,args)=>execFileSync(bin,args,{cwd:dir,windowsHide:true,stdio:'pipe',timeout:20000});
  run(gitSSL||'openssl',['req','-x509','-newkey','rsa:2048','-nodes','-days','1',
    '-subj','/CN='+host,'-addext','subjectAltName=DNS:'+host,'-keyout','key.pem','-out','cert.pem']);
  run('ffmpeg',['-loglevel','error','-nostdin','-f','lavfi','-i','color=c=blue:size=3840x2160:rate=1',
    '-frames:v','1','-c:v','mpeg4','fixture.mp4']);
  const read=file=>fs.readFileSync(path.join(dir,file));
  return {key:read('key.pem'),cert:read('cert.pem'),movie:read('fixture.mp4')};
}

async function exercise(dir){
  const {key,cert,movie}=fixtures(dir);
  const calls=[],tunnels=[],sockets=new Set();
  let trusted=true,mixed=false,stalled=false,denied=false;
  const origin=https.createServer({key,cert},(req,res)=>{
    calls.push({sni:req.socket.servername,host:req.headers.host,url:req.url});
    res.writeHead(200,{'Content-Type':'video/mp4','Content-Length':movie.length});
    res.end(movie);
  });
  const proxy=http.createServer();
  proxy.on('connection',socket=>{
    // After CONNECT the HTTP server no longer handles the peer's FIN.
    socket.allowHalfOpen=false;
    sockets.add(socket);
    socket.once('close',()=>sockets.delete(socket));
  });
  proxy.on('connect',(req,socket,head)=>{
    tunnels.push({target:req.url,headers:req.headers,head:head.length});
    if(denied){socket.end('HTTP/1.1 407 Proxy Authentication Required\r\n\r\n');return;}
    if(stalled){socket.resume();return;}
    socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
    origin.emit('connection',socket);
  });
  proxy.listen(0,'127.0.0.1');
  await once(proxy,'listening');
  const {port}=proxy.address();
  const connect=net.Socket.prototype.connect;
  net.Socket.prototype.connect=function(...args){
    const [opts]=Array.isArray(args[0])?args[0]:args;
    assert.equal(opts.host,'127.0.0.1','unexpected outbound socket');
    assert.equal(Number(opts.port),port);
    return connect.apply(this,args);
  };
  try{
    const lookup=(name,opts,done)=>{
      assert.equal(name,host);
      const rows=[{address,family:4}];
      if(mixed)rows.push({address:'127.0.0.1',family:4});
      queueMicrotask(()=>done(null,rows));
    };
    const c=vm.createContext({process,Buffer,URL,AbortSignal,AbortController,fs,path,http,CACHE_DIR:dir,
      setImmediate,setTimeout,clearTimeout,
      require(name){
        if(name==='node:dns')return {lookup};
        if(name==='node:tls')return {...tls,connect:opts=>tls.connect({...opts,ca:trusted?[cert]:[]})};
        return require(name);
      },
      jfReaderError:(status,message)=>Object.assign(new Error(message),{status})});
    for(const name of ['45a-web-fetch','45c-video-import']){
      const file=path.join(__dirname,'../src/server',name+'.js');
      vm.runInContext(fs.readFileSync(file,'utf8'),c,{filename:file});
    }
    c.jfVideoSystemProxy=async()=>({host:'127.0.0.1',port});
    const file=path.join(dir,'result.mp4');
    async function download(signal=AbortSignal.timeout(5000)){
      const handle=await fs.promises.open(file,'w+');
      try{
        const progress={bytes:0,total:0};
        const info=await c.jfVideoDownload(url,handle,progress,signal,{left:movie.length},{mediaId:'123'});
        assert.equal(progress.bytes,movie.length);
        assert.equal(progress.total,movie.length);
        return info;
      }finally{await handle.close();}
    }
    const info=await download();
    assert.deepEqual([info.width,info.height],[3840,2160]);
    assert.deepEqual(fs.readFileSync(file),movie);
    assert.deepEqual(calls,[{sni:host,host,url:url.pathname+url.search}]);
    assert.equal(tunnels.length,1);
    assert.equal(tunnels[0].target,address+':443');
    assert.equal(tunnels[0].head,0);
    assert.doesNotMatch(JSON.stringify(tunnels),/TEST_ONLY|sample\.mp4|cookie|authorization/i);

    mixed=true;
    await assert.rejects(download(),/公网/);
    assert.equal(tunnels.length,1,'private DNS answers must stop CONNECT');
    mixed=false;
    trusted=false;
    await assert.rejects(download(),{code:'DEPTH_ZERO_SELF_SIGNED_CERT'});
    assert.equal(tunnels.length,2);
    assert.equal(calls.length,1,'untrusted peer must never see the GET');
    assert.equal(fs.statSync(file).size,0);

    trusted=true;
    denied=true;
    await assert.rejects(download(),/系统代理/);
    assert.equal(calls.length,1,'a refused tunnel never receives the video request');
    denied=false;
    stalled=true;
    await assert.rejects(download(AbortSignal.timeout(300)));
    assert.equal(tunnels.length,4);
    c.setTimeout=(fn,ms)=>setTimeout(fn,ms===20000?300:ms);
    await assert.rejects(download(),/连接 X 视频源超时/);
    assert.equal(tunnels.length,5);
    for(let n=0;sockets.size&&n<100;n++)await new Promise(resolve=>setTimeout(resolve,10));
    assert.equal(sockets.size,0,'cancel must release an unanswered CONNECT');
    console.log('PASS X proxy: pinned CONNECT, TLS identity and privacy, synthetic 4K MP4, mixed DNS, proxy refusal, timeout and cancellation');
  }finally{
    net.Socket.prototype.connect=connect;
    for(const socket of sockets)socket.destroy();
    proxy.close();
  }
}

const dir=fs.mkdtempSync(path.join(os.tmpdir(),'jf-architecture-test-x-proxy-'));
exercise(dir).catch(error=>{console.error(error);process.exitCode=1;})
  .finally(()=>fs.rmSync(dir,{recursive:true,force:true}));
