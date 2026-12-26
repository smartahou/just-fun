'use strict';
const {workerData,parentPort}=require('node:worker_threads');
if(!workerData.repair){
  require('./web-article.js');
}else{
  // Rebuild only from the previous readable snapshot plus verified image
  // bytes. No re-fetch of the article and no change to the original archive.
  const {zipSync,strToU8,strFromU8}=require('fflate');
  const {files,missing,count}=workerData.repair;
  const remaining=[],inserted=new Map();
  let opf=strFromU8(files['book.opf']);
  parentPort.postMessage({images:missing.map(m=>m.url)});
  parentPort.once('message',assets=>{
    let hasCover=opf.includes('properties="cover-image"');
    missing.forEach((entry,i)=>{
      const asset=assets[i];
      if(!asset){remaining.push(entry);return;}
      const id=entry.index;
      const ext={'image/png':'png','image/jpeg':'jpg','image/webp':'webp','image/gif':'gif'}[asset.type];
      if(!ext)throw Error('Invalid image type');
      const file='images/'+id+'.'+ext;
      files[file]=asset.data;
      const item='<item id="i'+id+'" href="'+file+'" media-type="'+asset.type+'"'+(hasCover?'':' properties="cover-image"')+'/>';
      opf=opf.replace('</manifest>',item+'</manifest>');
      hasCover=true;
      inserted.set(id,file);
    });
    if(!inserted.size){parentPort.postMessage({noImages:true});return;}
    const restored=new Set();
    for(const name of Object.keys(files)){
      if(!/^ch\d+\.xhtml$/.test(name))continue;
      const html=strFromU8(files[name]).replace(/<!--jf-missing:(\d+)-->([^<>"]*)<!--\/jf-missing-->/g,(match,n,alt)=>{
        const index=Number(n),file=inserted.get(index);
        if(!file)return match;
        restored.add(index);
        return '<img src="'+file+'" alt="'+alt+'"/>';
      });
      files[name]=strToU8(html);
    }
    if(restored.size!==inserted.size)throw Error('Invalid placeholder');
    const missingImages=Math.max(count-inserted.size,remaining.length);
    opf=opf.replace(/<meta name="jf:missing" content="\d+"\/>/,'<meta name="jf:missing" content="'+missingImages+'"/>')
      .replace(/<dc:identifier id="id">[^<]*<\/dc:identifier>/,'<dc:identifier id="id">urn:justfun:web:'+workerData.key+':'+workerData.revision+'</dc:identifier>')
      .replace(/<meta property="dcterms:modified">[^<]*<\/meta>/,'<meta property="dcterms:modified">'+new Date().toISOString().split('.')[0]+'Z</meta>');
    files['book.opf']=strToU8(opf);
    if(remaining.length)files['META-INF/jf-missing.json']=strToU8(JSON.stringify(remaining));
    else delete files['META-INF/jf-missing.json'];
    const book=zipSync(files,{level:0});
    parentPort.postMessage({book,title:workerData.title,missingImages,restored:restored.size},[book.buffer]);
  });
}
