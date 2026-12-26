// One temporary listener per desktop hand-off. Never route a tablet request
// through the main API: even an authenticated tablet gets one resource only.
const jfRelayControl=(()=>{
  const pairingMs=3*60*1000,activeMs=12*60*60*1000;
  let current=null,starting=false,compressed=null;
  const secret=()=>crypto.randomBytes(24).toString('base64url');
  const fail=(status,message)=>{throw jfReaderError(status,message);};
  function respondError(res,error){
    if(res.headersSent){res.destroy();return;}
    const status=error.status||500;
    sendJson(res,{ok:false,error:status<500?error.message:'接力服务暂不可用，请重新连接'},status);
  }
  async function post(req,workspace=false){
    if(req.method!=='POST')fail(405,'请使用 POST');
    if(!workspace&&req.headers['x-jf-relay']!=='1')fail(403,'接力请求无效');
    if(!/^application\/json(?:;|$)/i.test(req.headers['content-type']||''))fail(415,'仅接受 JSON');
    if(Number(req.headers['content-length'])>32768)fail(413,'接力请求过大');
    const body=await parseBody(req).catch(()=>fail(400,'无效请求'));
    if(!body||typeof body!=='object'||Array.isArray(body))fail(400,'无效请求');
    return body;
  }
  function position(value){
    function valid(x,depth){
      if(x===null||typeof x==='boolean'||typeof x==='string'||Number.isFinite(x))return true;
      return depth<6&&typeof x==='object'&&Object.keys(x).every(key=>
        !['__proto__','constructor','prototype'].includes(key)&&valid(x[key],depth+1));
    }
    if(!value||typeof value!=='object'||Array.isArray(value)||!valid(value,0)||
       Buffer.byteLength(JSON.stringify(value))>16384)fail(400,'接力位置无效');
    return value;
  }
  function snapshot({state,kind,id,position,updatedAt,expiresAt,claimed,events}){
    return {ok:true,state,kind,id,position,updatedAt,expiresAt,claimed,connected:events.size>0};
  }
  function events(s,res){
    // Keep the return signal independent of progress writes. A reader can
    // remain on one page indefinitely while the desktop takes back control.
    if(s.events.size>=4)fail(429,'平板连接过多');
    res.writeHead(200,{'Content-Type':'text/event-stream; charset=utf-8',
      'Cache-Control':'no-store, no-transform','Connection':'keep-alive'});
    res.write(': connected\n\n');
    s.events.add(res);
    const heartbeat=setInterval(()=>{
      if(!res.write(': ping\n\n'))res.destroy();
    },30000).unref();
    res.once('close',()=>{clearInterval(heartbeat);s.events.delete(res);});
  }
  function closeEvents(s){
    for(const res of s.events)res.end('data: ended\n\n');
    s.events.clear();
  }
  function finish(s){
    if(!s||s.state==='ended')return;
    clearTimeout(s.timer);
    s.state='ended';
    s.onReturn?.();
    s.cookie=s.ticket=s.code=null;
    closeEvents(s);
    const server=s.server;
    server.close();
    // Stop any open media streams too. Allow the end response to flush.
    setTimeout(()=>server.closeAllConnections(),200).unref();
    s.server=null;
    s.timer=setTimeout(()=>{if(current===s)current=null;},activeMs).unref();
  }
  // A desk-side take-back can arrive between two position samples. Let
  // the connected tablet flush the latest frame/line, but never wait
  // indefinitely for a sleeping device.
  async function reclaim(s){
    if(s.state==='active'&&s.events.size){
      s.returning??=new Promise(resolve=>{
        const timer=setTimeout(resolve,900);
        s.onReturn=()=>{clearTimeout(timer);resolve();};
        for(const stream of s.events)stream.write('data: return\n\n');
      });
      await s.returning;
    }
    finish(s);
  }
  function arm(s,ms){
    clearTimeout(s.timer);
    s.expiresAt=Date.now()+ms;
    s.timer=setTimeout(()=>finish(s),ms).unref();
  }
  function check(s){
    if(s!==current||s.state==='ended'||Date.now()>=s.expiresAt)fail(410,'接力已结束，请重新扫码');
  }
  function video(id){
    const item=catalog.items.find(v=>v.key===id&&v.state==='ready');
    if(!item||itemMediaKind(item)!=='video'||!fs.existsSync(managedPath(item)))fail(404,'视频已移动或不存在');
    return item;
  }
  function details(s){
    // Same-origin tabs share cookies. Only claim and resume may issue the
    // current write grant. Reading status must not hand it to a stale tab.
    const data=snapshot(s);
    if(s.kind==='book')data.book=s.book;
    else{
      const item=itemPublic(video(s.id));
      data.video={};
      for(const key of ['key','kind','mediaUrl','title','rotation','originalExt','originalName','displayName',
        'duration','durationText','resolution','codec','hlsError','hlsReady','hlsDetectedFormat','hlsDirectMime'])
        data.video[key]=item[key];
    }
    return data;
  }
  function claim(s,res,{ticket,code}){
    if(s.state!=='waiting')fail(409,'此接力已被领取');
    if(ticket!==s.ticket){
      if(typeof code!=='string'||!/^\d{8}$/.test(code))fail(403,'请重新扫码或输入配对码');
      if(s.attempts>=5)fail(429,'配对码已停用，请扫码');
      if(code!==s.code){s.attempts++;fail(403,'配对码不正确');}
    }
    const data=details(s);
    s.state='active';
    s.claimed=true;
    s.ticket=s.code=null;
    s.cookie='jfRelay'+s.port+'='+secret();
    arm(s,activeMs);
    res.setHeader('Set-Cookie',s.cookie+'; Path=/; HttpOnly; SameSite=Strict; Max-Age='+activeMs/1000);
    sendJson(res,{...data,...snapshot(s),grant:s.grant});
  }
  function resume(s,res){
    if(s.returning)fail(409,'电脑正在收回接力');
    const data=details(s);
    closeEvents(s);
    s.grant=secret();
    s.seq=0;
    sendJson(res,{...data,...snapshot(s),grant:s.grant});
  }
  function workspace(s,data){
    // jfReadingUpdate returns the complete workspace. Expose only the
    // revision for optimistic locking and this book's reading position.
    const saved=data.progress[s.id];
    return {ok:true,revision:data.revision,progress:saved?{[s.id]:saved}:{},
      notes:[],marks:[],lastExcerptNoteId:null,preferences:data.preferences};
  }
  async function resource(s,req,res,{pathname,searchParams}){
    const read=req.method==='GET'||req.method==='HEAD';
    const id=s.id;
    if(s.kind==='video'&&read){
      if(pathname==='/media/'+id){
        const item=video(id);
        if(jfHlsIsPlaylist(item))return jfHlsServe(req,res,item);
        return streamMedia(req,res,item);
      }
      const match=/^\/api\/hls\/([a-f0-9]{16})\/([a-f0-9]{32})(\.[a-z0-9]{1,10})?$/.exec(pathname);
      if(match&&match[1]===id)return jfHlsServe(req,res,video(id),match[2],match[3]||'');
    }
    if(s.kind!=='book')fail(403,'仅限本次接力内容');
    if(pathname==='/api/reading/workspace'){
      if(req.method==='GET')return sendJson(res,workspace(s,jfReadingPublic()));
      const body=await post(req,true);
      check(s);
      if(req.headers['x-jf-relay-grant']!==s.grant)fail(403,'接力已变更，请重新连接');
      if(body.action!=='progress'||body.bookId!==id)fail(403,'仅可更新当前书籍进度');
      const {revision,chapter,ratio,total,offset,scroll,anchorY,mode}=body;
      const result=jfReadingUpdate({action:'progress',bookId:id,revision,chapter,ratio,total,offset,scroll,anchorY,mode});
      return sendJson(res,workspace(s,result));
    }
    if(!read)fail(403,'只允许读取当前书籍');
    if(pathname.startsWith('/api/jf-pdf/'))return jfPdfJsServeAsset(req,res,pathname.slice('/api/jf-pdf/'.length));
    if(searchParams.get('id')!==id)fail(403,'仅限本次接力内容');
    switch(pathname){
      case '/api/reading/outline':return sendJson(res,await jfReadingOutline(id));
      case '/api/reading/chapter':return sendJson(res,await jfReadingChapter(id,Number(searchParams.get('chapter'))));
      case '/api/reading/pdf':return jfReadingPdf(req,res,id);
      case '/api/reading/epub-asset':return jfReadingEpubAsset(res,id,searchParams.get('src'));
      default:fail(403,'仅限本次接力内容');
    }
  }
  // The existing offline ICO includes a full 256px PNG. Use that exact
  // image on the home screen, without another binary in the release.
  function homeIcon(){
    for(let i=0;i<APP_FAVICON_ICO.readUInt16LE(4);i++){
      const entry=6+16*i;
      if(APP_FAVICON_ICO[entry]||APP_FAVICON_ICO[entry+1])continue;
      const offset=APP_FAVICON_ICO.readUInt32LE(entry+12);
      return APP_FAVICON_ICO.subarray(offset,offset+APP_FAVICON_ICO.readUInt32LE(entry+8));
    }
    fail(404,'未找到图标');
  }
  function bootstrap(){
    const html=compiledHomeHTML||(compiledHomeHTML=htmlPage());
    return html.replace('<head>','<head><script>window.jfRelayClient=true</script><link rel="apple-touch-icon" href="/apple-touch-icon.png">')
      .replace('name="apple-mobile-web-app-title" content="本地媒体库"','name="apple-mobile-web-app-title" content="Just Fun"')
      .replace('<title>本地媒体库</title>','<title>Just Fun · 接力</title>');
  }
  async function home(req,res){
    // Only the public application shell is cached. Never cache a grant,
    // account data, a book or session progress in a bootstrap response.
    const gzip=String(req.headers['accept-encoding']||'').split(',').some(v=>v.trim()==='gzip');
    res.setHeader('Content-Type','text/html; charset=utf-8');
    res.setHeader('Vary','Accept-Encoding');
    if(!gzip)return res.end(bootstrap());
    if(!compressed){
      const pack=require('node:util').promisify(jfReaderZlib.gzip);
      compressed=pack(bootstrap(),{level:1}).catch(error=>{compressed=null;throw error;});
    }
    const body=await compressed;
    res.setHeader('Content-Encoding','gzip');
    res.setHeader('Content-Length',body.length);
    res.end(body);
  }
  async function tablet(s,req,res){
    try{
      check(s);
      const remote=req.socket.remoteAddress;
      const iface=s.networks.find(v=>v.address===req.socket.localAddress&&req.headers.host===v.address+':'+s.port);
      if(!iface||!jfLanPrivateIPv4(remote)||!jfLanSameSubnet(remote,iface))fail(403,'仅限同一局域网');
      const base='http://'+req.headers.host;
      const url=new URL(req.url,base);
      if(url.origin!==base||req.headers.origin&&req.headers.origin!==base)fail(403,'来源不受信任');
      res.setHeader('Cache-Control','private, no-store');
      res.setHeader('Referrer-Policy','same-origin');
      res.setHeader('Cross-Origin-Resource-Policy','same-origin');
      res.setHeader('X-Frame-Options','DENY');
      res.setHeader('X-Content-Type-Options','nosniff');
      const path=url.pathname;
      const read=req.method==='GET'||req.method==='HEAD';
      // Public bootstrap has no session secrets or library contents.
      if(read&&path==='/')return await home(req,res);
      if(read&&path==='/manifest.webmanifest'){
        res.writeHead(200,{'Content-Type':'application/manifest+json'});
        res.end(JSON.stringify({...JSON.parse(manifestJson()),name:'Just Fun 接力',short_name:'Just Fun',display:'standalone',
          icons:[{src:'/apple-touch-icon.png',type:'image/png',sizes:'256x256'}]}));
        return;
      }
      if(read&&path==='/apple-touch-icon.png'){
        const png=homeIcon();
        res.writeHead(200,{'Content-Type':'image/png','Content-Length':png.length});
        res.end(png);
        return;
      }
      if(read&&path==='/favicon.ico'){
        res.writeHead(200,{'Content-Type':'image/x-icon'});
        res.end(APP_FAVICON_ICO);
        return;
      }
      const site=req.headers['sec-fetch-site'];
      if(site&&site!=='same-origin'&&site!=='none')fail(403,'来源不受信任');
      if(path==='/api/relay/claim'){
        const body=await post(req);
        check(s);
        return claim(s,res,body);
      }
      if(!s.cookie||!String(req.headers.cookie||'').split(/;\s*/).includes(s.cookie))fail(403,'请先扫码接力');
      if(read&&path==='/api/relay/current')return sendJson(res,details(s));
      if(path==='/api/relay/resume'){
        await post(req);
        check(s);
        return resume(s,res);
      }
      if(req.method==='GET'&&path==='/api/relay/events')return events(s,res);
      if(path==='/api/relay/progress'||path==='/api/relay/end'){
        const body=await post(req);
        check(s);
        if(body.grant!==s.grant)fail(403,'接力已变更，请重新连接');
        if(!Number.isSafeInteger(body.seq)||body.seq<1)fail(400,'接力进度序号无效');
        // pagehide and periodic saves may arrive out of order. A late end
        // request must not shut down a session that already advanced.
        if(body.seq<=s.seq)return sendJson(res,snapshot(s));
        if(body.position!==undefined||path==='/api/relay/progress'){
          s.position=position(body.position);
          s.updatedAt=Date.now();
        }
        s.seq=body.seq;
        if(path==='/api/relay/end')finish(s);
        return sendJson(res,snapshot(s));
      }
      await resource(s,req,res,url);
    }catch(error){respondError(res,error);}
  }
  function listen(server,port){
    return new Promise((resolve,reject)=>{
      const error=e=>{server.removeListener('listening',ready);reject(e);};
      const ready=()=>{server.removeListener('error',error);resolve(server.address().port);};
      server.once('error',error);
      server.once('listening',ready);
      server.listen(port,'0.0.0.0');
    });
  }
  async function start(body){
    const {kind,id}=body;
    if(!['video','book'].includes(kind)||typeof id!=='string'||!/^[a-f0-9]{16}$/.test(id))fail(400,'接力内容无效');
    const all=jfLanNetworkList(),routed=all.filter(v=>!v.address.startsWith('169.254.'));
    const networks=routed.length?routed:all;
    if(!networks.length)fail(409,'未找到局域网，请先连接 Wi-Fi');
    const virtual=v=>Number(/virtual|vEthernet|VMware|vbox|WSL|docker|VPN|TAP|TUN|虚拟/i.test(v.name));
    networks.sort((a,b)=>virtual(a)-virtual(b));
    const s={kind,id,networks,position:position(body.position),updatedAt:Date.now(),
      state:'waiting',claimed:false,ticket:secret(),session:secret(),grant:secret(),seq:0,attempts:0,events:new Set(),
      code:String(crypto.randomInt(100000000)).padStart(8,'0')};
    if(kind==='book')s.book=(await jfBookFindById(id)).info;
    else video(id);
    if(current){finish(current);clearTimeout(current.timer);current=null;}
    s.server=http.createServer({headersTimeout:10000,requestTimeout:15000},(req,res)=>tablet(s,req,res));
    try{s.port=await listen(s.server,3867);}
    catch(error){
      if(error.code!=='EADDRINUSE'&&error.code!=='EACCES')throw error;
      s.port=await listen(s.server,0);
    }
    s.server.on('error',()=>finish(s));
    current=s;
    arm(s,pairingMs);
    const links=networks.map(({address,name})=>({name,url:'http://'+address+':'+s.port+'/#relay='+s.ticket}));
    return {ok:true,links,session:s.session,code:s.code,expiresAt:s.expiresAt};
  }
  return async function control(req,res,path,port){
    try{
      const remote=req.socket.remoteAddress?.replace(/^::ffff:/,'');
      if(remote!=='127.0.0.1'||!['127.0.0.1:'+port,'localhost:'+port].includes(req.headers.host))
        fail(403,'请从本机发起接力');
      const body=await post(req);
      if(path==='/api/relay/start'){
        if(starting)fail(409,'接力正在启动');
        starting=true;
        try{return sendJson(res,await start(body));}
        finally{starting=false;}
      }
      const s=current;
      if(!s||body.session!==s.session)fail(410,'接力已结束');
      if(path==='/api/relay/stop')await reclaim(s);
      else if(path==='/api/relay/status'){
        if(s.state==='waiting'&&body.position!==undefined){
          s.position=position(body.position);
          s.updatedAt=Date.now();
        }
      }else fail(404,'未知接力操作');
      sendJson(res,snapshot(s));
    }catch(error){respondError(res,error);}
  };
})();
