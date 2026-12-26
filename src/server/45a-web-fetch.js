// One outbound path for both the article and its illustrations. Limit connections
// to global unicast destinations, including on redirects and for literal IPs.
const jfWebNet=require('node:net');
const jfWebSpecial=new jfWebNet.BlockList();
for(const cidr of [
  '0.0.0.0/8','10.0.0.0/8','100.64.0.0/10','127.0.0.0/8','169.254.0.0/16','172.16.0.0/12',
  '192.0.0.0/24','192.0.2.0/24','192.88.99.0/24','192.168.0.0/16','198.18.0.0/15',
  '198.51.100.0/24','203.0.113.0/24','224.0.0.0/4','240.0.0.0/4',
  '2001::/23','2001:db8::/32','2002::/16','3fff::/20'
]){
  const [ip,bits]=cidr.split('/');
  jfWebSpecial.addSubnet(ip,Number(bits),ip.includes(':')?'ipv6':'ipv4');
}
function jfWebPublicIp(ip){
  const family=jfWebNet.isIP(ip);
  if(family===4)return !jfWebSpecial.check(ip,'ipv4');
  // Only 2000::/3. Excludes mapped IPv4, local, NAT64 and multicast.
  return family===6&&/^[23][\da-f]{3}:/i.test(ip)&&!ip.includes('%')&&!jfWebSpecial.check(ip,'ipv6');
}
function jfWebUrl(raw,base){
  if(raw instanceof URL)raw=raw.href;
  if(typeof raw!=='string'||!raw.trim()||raw.length>4096||/[\x00-\x1f\\]/.test(raw)||
      (!base&&!/^https?:\/\//i.test(raw.trim())))throw jfReaderError(400,'请输入完整的 HTTP 或 HTTPS 网址');
  let url;
  try{url=new URL(raw,base);}catch{throw jfReaderError(400,'网址格式无效');}
  if(!/^https?:$/.test(url.protocol)||url.username||url.password||url.port||url.href.length>4096)
    throw jfReaderError(400,'仅支持不带登录信息、使用默认端口的 HTTP 或 HTTPS 网址');
  const host=url.hostname.replace(/^\[|\]$/g,'').replace(/\.$/,'');
  if(jfWebNet.isIP(host)?!jfWebPublicIp(host):
    !host.includes('.')||/(?:^|\.)(?:localhost|local|localdomain|lan|home|internal|arpa|onion)$/.test(host))
    throw jfReaderError(403,'只能导入公网网页');
  url.hash='';
  return url;
}
// The socket receives the vetted answers directly. Never resolve the hostname
// a second time. Preserve its original Host header and TLS certificate checks.
function jfWebLookup(host,options,done){
  require('node:dns').lookup(host,{all:true},(error,answers)=>{
    if(error||!answers?.length)return done(jfReaderError(502,'无法解析网站地址'));
    if(!answers.every(a=>jfWebPublicIp(a.address)))return done(jfReaderError(403,'只能导入公网网页'));
    if(options.all)return done(null,answers);
    done(null,answers[0].address,answers[0].family);
  });
}
function jfWebImageMatches(data,type){
  if(type==='image/png')return data.subarray(0,8).toString('hex')==='89504e470d0a1a0a';
  if(type==='image/jpeg')return data.subarray(0,3).toString('hex')==='ffd8ff';
  if(type==='image/gif')return /^GIF8[79]a$/.test(data.toString('latin1',0,6));
  return type==='image/webp'&&data.toString('latin1',0,4)==='RIFF'&&data.toString('latin1',8,12)==='WEBP';
}
function jfWebDecode(data,contentType){
  const charset=/\bcharset\s*=\s*["']?([\w.-]+)/i.exec(contentType)?.[1]||
    /<meta\b[^>]*\bcharset\s*=\s*["']?([\w.-]+)/i.exec(data.toString('latin1',0,4096))?.[1];
  if(charset)try{return new TextDecoder(charset).decode(data);}catch{}
  return jfReadingTextDecode(data);
}
async function jfWebFetch(raw,{image=false,signal,timeoutMs=image?6000:12000}={}){
  let url=jfWebUrl(raw);
  const deadline=AbortSignal.timeout(timeoutMs);
  const stop=signal?AbortSignal.any([signal,deadline]):deadline;
  const types=image?['image/jpeg','image/png','image/webp','image/gif']:
    ['text/html','application/xhtml+xml','text/plain','text/markdown'];
  const limit=(image?4:2)*1024*1024;
  try{
    for(let hop=0;hop<=4;hop++){
      stop.throwIfAborted();
      const client=require(url.protocol==='https:'?'node:https':'node:http');
      const res=await new Promise((resolve,reject)=>{
        client.get(url,{
          agent:false,lookup:jfWebLookup,signal:stop,rejectUnauthorized:true,
          headers:{Accept:types.join(', '),'Accept-Encoding':'gzip, deflate, br','User-Agent':'Just-Fun/1.0 (Reader)'}
        },resolve).once('error',reject);
      });
      try{
        const {statusCode:status,headers}=res;
        if([301,302,303,307,308].includes(status)&&headers.location){
          const next=jfWebUrl(headers.location,url);
          if(url.protocol==='https:'&&next.protocol!=='https:')throw jfReaderError(403,'网页跳转到了不安全的连接');
          url=next;
          continue;
        }
        if(status!==200)throw jfReaderError(502,'网站未返回可读内容（HTTP '+status+'）');
        const contentType=headers['content-type']||'';
        const type=contentType.split(';')[0].trim().toLowerCase();
        const encoding=(headers['content-encoding']||'identity').trim().toLowerCase();
        if(!['identity','gzip','br','deflate'].includes(encoding))throw jfReaderError(415,'暂不支持网站使用的压缩方式');
        if(!types.includes(type))
          throw jfReaderError(415,image?'不支持这种图片格式':'仅支持 HTML 或文本网页');
        const overLimit=()=>jfReaderError(413,image?'图片超过 4 MB':'网页超过 2 MB');
        if(Number(headers['content-length'])>limit)throw overLimit();
        const chunks=[];
        let size=0;
        for await(const chunk of res){
          size+=chunk.length;
          if(size>limit)throw overLimit();
          chunks.push(chunk);
        }
        let data=Buffer.concat(chunks,size);
        if(encoding!=='identity'){
          const zlib=require('node:zlib');
          const decompress={gzip:zlib.gunzip,br:zlib.brotliDecompress,deflate:zlib.inflate}[encoding];
          try{data=await require('node:util').promisify(decompress)(data,{maxOutputLength:limit});}
          catch(error){
            if(error.code==='ERR_BUFFER_TOO_LARGE')throw overLimit();
            throw jfReaderError(422,'网站返回的压缩内容无法读取');
          }
          stop.throwIfAborted();
        }
        if(image&&!jfWebImageMatches(data,type))throw jfReaderError(415,'图片格式与内容不符');
        return {url:url.href,type,data,...(image?{}:{text:jfWebDecode(data,contentType)})};
      }finally{res.destroy();}
    }
    throw jfReaderError(502,'网页跳转次数过多');
  }catch(error){
    if(stop.aborted)throw jfReaderError(504,signal?.aborted?'已停止下载':'网站响应超时，请稍后再试');
    if(error.status)throw error;
    throw jfReaderError(502,'连接网站失败，请检查网络及网址');
  }
}
