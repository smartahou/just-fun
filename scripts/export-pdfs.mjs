// A small client for the local bookshelf API. Output is confined to the
// caller's working directory, with exclusive creation even on repeated runs.
import {writeFile} from 'node:fs/promises';
import {setTimeout as sleep} from 'node:timers/promises';

const [base,mode,...ids]=process.argv.slice(2);
const labels={balanced:'均衡',compact:'轻量',clear:'清晰'};
const api='/api/reading/pdf-optimize';

async function request(path,method='GET',payload){
  const response=await fetch(base+path,{
    method,redirect:'error',headers:{'Content-Type':'application/json'},
    body:JSON.stringify(payload)
  });
  if(response.ok&&response.headers.get('content-type')==='application/pdf')
    return new Uint8Array(await response.arrayBuffer());
  const data=await response.json();
  if(!response.ok||!data.ok)throw Error(data.error||'请求失败 '+response.status);
  return data;
}

async function exportBook(book){
  let {job}=await request(api,'POST',{id:book.id,mode});
  const query='?job='+encodeURIComponent(job.id);
  while(job.status==='running'){
    await sleep(850);
    ({job}=await request(api+query));
  }
  if(job.status!=='ready')throw Error(job.error||'任务已结束');
  const title=book.title.replace(/[\\/:*?"<>|]/g,'_').slice(0,80);
  const filename=title+' · '+labels[mode]+' · '+book.id+'.pdf';
  const bytes=await request(api+'/file'+query);
  if(!(bytes instanceof Uint8Array)||bytes.length!==job.outputBytes)throw Error('副本下载不完整');
  await writeFile(filename,bytes,{flag:'wx'});
  console.log(filename,job.sourceBytes,'→',job.outputBytes,'bytes');
  await request(api+query,'DELETE');
}

async function main(){
  if(!/^http:\/\/(?:127\.0\.0\.1|localhost):\d+$/.test(base)||
      (mode!==undefined&&(!Object.hasOwn(labels,mode)||!ids.length)))
    throw Error('用法  node scripts/export-pdfs.mjs http://127.0.0.1:端口 [balanced|compact|clear 书籍ID ...]');
  const {books}=await request('/api/books?refresh=1');
  const pdfs=new Map(books.filter(book=>book.ext==='PDF').map(book=>[book.id,book]));
  if(!ids.length){
    for(const book of pdfs.values())console.log(book.id,book.relativeDir,book.name);
    return;
  }
  for(const id of new Set(ids)){
    try{
      if(!pdfs.has(id))throw Error('未找到该 PDF');
      await exportBook(pdfs.get(id));
    }catch(error){
      process.exitCode=1;
      console.error(id,error.code==='EEXIST'?'已有同名副本，未覆盖':error.message);
    }
  }
}

main().catch(error=>{console.error(error.message);process.exitCode=1;});
