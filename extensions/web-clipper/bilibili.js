// Match only ordinary submissions. Keep the case of the BV suffix and never
// turn an ambiguous or malformed part number into a request for part one.
function jfBiliPage(raw){
  let page;
  try{page=new URL(raw);}catch{return null;}
  const {hostname:host,pathname:path,searchParams:query}=page;
  if(!/^(?:[\w-]+\.)?bilibili\.com$/.test(host))return null;
  if(/^\/(?:read|opus)(?:\/|$)/.test(path))return null;
  if(page.protocol!=='https:'||page.port||page.username||page.password)return {};
  let work;
  if(host==='player.bilibili.com'&&path==='/player.html'){
    if(query.getAll('bvid').length>1||query.getAll('aid').length>1)return {};
    work=query.has('bvid')?query.get('bvid'):'av'+(query.get('aid')||'');
    if(query.has('cid')&&!query.has('page')&&!query.has('p'))return {};
  }else if(['www.bilibili.com','bilibili.com','m.bilibili.com'].includes(host)){
    work=/^\/video\/([^/]+)\/?$/.exec(path)?.[1];
  }
  if(!/^(?:BV[A-Za-z0-9]{10}|av[1-9]\d{0,15})$/i.test(work||''))return {};
  work=(/^bv/i.test(work)?'BV':'av')+work.slice(2);
  const parts=[...query.getAll('p'),...query.getAll('page')];
  const part=parts[0]??'1';
  if(parts.length>1||!/^[1-9]\d{0,3}$/.test(part))return {};
  return {id:'bili-'+work+'-p'+part,
    url:'https://www.bilibili.com/video/'+work+'/'+(part==='1'?'':'?p='+part)};
}
