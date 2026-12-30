// Just Fun v6.97 · Books share the current library and its optional --hash mode.
// Hash name map is vault-protected where password mode is enabled.
const JF_BOOK_EXTENSIONS=new Set(['.pdf','.epub','.txt','.md','.markdown']);
const JF_BOOK_SKIP_DIRS=new Set(['.just-fun-cache','.douyin-nav-cache','.git','.svn','node_modules','__MACOSX','PaxHeader','PaxHeaders']);
const jfBookScanCache={at:0,value:null,pending:null,changed:new Set()};
const jfBookRelative=Symbol('actual relative book path');
const JF_BOOK_NAME_INDEX=path.join(CACHE_DIR,'reading','book-names.json');
function jfBookNamesRead(){
  if(!fs.existsSync(JF_BOOK_NAME_INDEX))return {};
  const data=vaultReadJson(JF_BOOK_NAME_INDEX);
  if(!data||data.version!==1||!data.names||typeof data.names!=='object'||Array.isArray(data.names))throw jfReaderError(409,'书籍 Hash 索引损坏，已停止读写防止原名丢失');
  return data.names;
}
function jfBookNamesSave(names){
  fs.mkdirSync(path.dirname(JF_BOOK_NAME_INDEX),{recursive:true});
  vaultWriteJson(JF_BOOK_NAME_INDEX,{version:1,names});
}
// Only anonymous metadata is cached. Never use rows as a file list or as
// authority to open/delete a file. A rebuild always starts with real Dirents.
const jfBookCollator=new Intl.Collator('zh-CN',{numeric:true,sensitivity:'base'});
const jfBookYield=()=>new Promise(resolve=>setImmediate(resolve));
function jfBookWatchChange(name){
  if(!name || HASH_ENABLED || !path.extname(name) || JF_BOOK_EXTENSIONS.has(path.extname(name).toLowerCase()) ||
     jfBookScanCache.dirs?.has(name.replace(/\\/g,'/'))){
    jfBookScanCache.dirty=true;
    if(jfBookScanCache.large)jfBookScanCache.changed.add(name.replace(/\\/g,'/'));
  }
}
function jfBookOpenCache(){
  if(PWD_ENABLED||HASH_ENABLED||!catalog.libraryId)return null;
  const file=path.join(CACHE_DIR,'book-stats-v1.sqlite');
  let db;
  try{
    if(fs.lstatSync(CACHE_DIR).isSymbolicLink())return null;
    for(const suffix of ['','-journal','-shm','-wal']){
      const st=fs.lstatSync(file+suffix,{throwIfNoEntry:false});
      if(st&&(!st.isFile()||st.nlink!==1))return null;
    }
    db=new (require('node:sqlite').DatabaseSync)(file);
    db.exec('PRAGMA trusted_schema=OFF; CREATE TABLE IF NOT EXISTS stats(id TEXT PRIMARY KEY, bytes INTEGER NOT NULL, modified INTEGER NOT NULL) WITHOUT ROWID');
    return db;
  }catch{try{db?.close();}catch{}return null;}
}
async function jfBookCachedStats(){
  const file=path.join(CACHE_DIR,'book-stats-v1.sqlite');
  if(PWD_ENABLED||HASH_ENABLED||!fs.existsSync(file))return null;
  const db=jfBookOpenCache();
  if(!db)return null;
  try{
    const rows=new Map();
    for(const {id,bytes,modified} of db.prepare('SELECT id,bytes,modified FROM stats LIMIT 250000').iterate()){
      if(Number.isSafeInteger(bytes)&&bytes>=0&&Number.isSafeInteger(modified))rows.set(id,{size:bytes,modified});
      if(rows.size%2048===0)await jfBookYield();
    }
    return rows;
  }catch{return null;}finally{db.close();}
}
async function jfBookStoreStats(books,previous){
  if(PWD_ENABLED||HASH_ENABLED||(books.length<1000&&!fs.existsSync(path.join(CACHE_DIR,'book-stats-v1.sqlite'))))return;
  const db=jfBookOpenCache();
  if(!db)return;
  try{
    const put=db.prepare('INSERT OR REPLACE INTO stats VALUES(?,?,?)'),remove=db.prepare('DELETE FROM stats WHERE id=?');
    const remaining=previous?new Set(previous.keys()):null;
    const updates=books.filter(b=>{
      remaining?.delete(b.id);
      const old=previous?.get(b.id);
      return old?.size!==b.size||old.modified!==b.modified;
    });
    // Sequential primary keys avoid journaling almost every database page
    // once per batch on large first imports. Unchanged rows do no writes.
    updates.sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0);
    if(!previous)db.exec('DELETE FROM stats');
    for(let i=0;i<updates.length;i+=2048){
      db.exec('BEGIN');
      for(const b of updates.slice(i,i+2048))put.run(b.id,b.size,b.modified);
      db.exec('COMMIT');
      await jfBookYield();
    }
    if(remaining?.size){
      const removed=[...remaining];
      for(let i=0;i<removed.length;i+=2048){
        db.exec('BEGIN');
        for(const id of removed.slice(i,i+2048))remove.run(id);
        db.exec('COMMIT');
        await jfBookYield();
      }
    }
  }catch{/* Read-only, unavailable or damaged cache: keep using the directory. */}
  finally{db.close();}
}
async function jfBookHashBatch(batch,names){
  const jobs=batch.filter(b=>b&&!b.known);
  if(!jobs.length)return;
  for(const b of jobs){
    let hash;
    do{
      hash=crypto.randomBytes(16).toString('hex');
      b.target=path.join(path.dirname(b.absolute),hash);
      b.targetRel=b.rel.slice(0,-b.original.length)+hash;
    }while(fs.existsSync(b.target)||Object.hasOwn(names,b.targetRel));
    names[b.targetRel]={name:b.original,id:b.id};
  }
  // One durable name map BEFORE any rename. An interruption can only leave
  // redundant entries for files that still have their original names.
  jfBookNamesSave(names);
  let failed=false;
  for(const b of jobs){
    try{
      const st=await fs.promises.lstat(b.absolute);
      if(!st.isFile()||st.ino!==b.stat.ino||st.dev!==b.stat.dev||st.size!==b.stat.size||st.mtimeMs!==b.stat.mtimeMs||fs.existsSync(b.target))
        throw Error('书籍已在目录外发生变化');
      await fs.promises.rename(b.absolute,b.target);b.absolute=b.target;
    }
    catch{delete names[b.targetRel];b.failed=failed=true;}
  }
  if(failed)jfBookNamesSave(names);
}
async function jfBookDelete(id,expected={}){
  if(jfBookScanCache.pending)await jfBookScanCache.pending;
  const {info,file,stat}=await jfBookFindById(id);
  // Another tab can refresh the index after a same-path replacement.
  if(('size' in expected&&expected.size!==info.size)||('modified' in expected&&expected.modified!==info.modified))
    throw jfReaderError(409,'书籍已变化，请刷新书架');
  const st=await fs.promises.lstat(file);
  if(st.ino!==stat.ino||st.dev!==stat.dev||st.size!==stat.size||st.mtimeMs!==stat.mtimeMs)
    throw jfReaderError(409,'书籍已变化，请刷新书架');
  if(!st.isFile()||st.isSymbolicLink())throw jfReaderError(403,'不是合法书籍文件');
  // jfBookFindById checks root containment, identity, mtime and size.
  await fs.promises.unlink(file);
  jfPreviewForget(id);
  if(HASH_ENABLED){
    const names=jfBookNamesRead();
    const rel=info[jfBookRelative];
    if(names[rel]){delete names[rel];jfBookNamesSave(names);}
  }
  jfBookScanCache.value=null;jfBookScanCache.at=0;
  return {ok:true,deleted:info.id};
}
async function jfListBooks(force=false){
  const cache=jfBookScanCache;
  if(cache.pending){
    if(force&&!cache.forced){await cache.pending;return jfListBooks(true);}
    return cache.pending;
  }
  const recent=cache.large?Date.now()-cache.verifiedAt<120000:Date.now()-cache.at<15000;
  if(!force&&cache.value&&!cache.dirty&&recent)return cache.value;
  const incremental=cache.large&&!force&&cache.dirty&&cache.byId&&recent;
  const changed=cache.changed;
  cache.changed=new Set();cache.dirty=false;cache.forced=force;
  cache.pending=(async()=>{
    const books=[],dirs=new Set(),stack=[{absolute:targetDir,relative:'',depth:0}];
    const bookNames=HASH_ENABLED?jfBookNamesRead():{};
    const reserved=HASH_ENABLED?new Set(Object.values(bookNames).map(b=>b.id)):null;
    // On a warm start, avoid a blocking stat per title. Check visible results
    // below and revalidate the entire snapshot on the next scheduled pass.
    const previous=cache.byId||await jfBookCachedStats();
    const warm=!force&&!cache.byId&&previous?.size>=1000;
    let visited=0,skipped=0;
    while(stack.length){
      const dir=stack.pop();
      let entries;
      try{entries=await fs.promises.readdir(dir.absolute,{withFileTypes:true});}
      catch(error){if(dir.depth===0)throw error;skipped++;continue;}
      const sidecars=new Map();
      for(const e of entries)if(e.isFile()&&/\.(?:jpe?g|png|webp)$/i.test(e.name))sidecars.set(e.name.toLowerCase(),e.name);
      const chunk=HASH_ENABLED?1024:256;
      for(let i=0;i<entries.length;i+=chunk){
        const batch=[];
        for(const entry of entries.slice(i,i+chunk)){
          visited++;
          if(entry.name.startsWith('.')||isArchiveSidecar(entry.name))continue;
          if(!HASH_ENABLED&&!entry.isDirectory()&&!JF_BOOK_EXTENSIONS.has(path.extname(entry.name).toLowerCase()))continue;
          const rel=dir.relative?dir.relative+'/'+entry.name:entry.name;
          if(entry.isDirectory()){
            if(dir.depth<16&&!JF_BOOK_SKIP_DIRS.has(entry.name)&&
               !(dir.relative==='data'&&/^(?:1001|1002)$/.test(entry.name))){
              dirs.add(rel);stack.push({absolute:path.join(dir.absolute,entry.name),relative:rel,depth:dir.depth+1});
            }else skipped++;
            continue;
          }
          if(!entry.isFile())continue;
          const known=HASH_ENABLED?bookNames[rel]:null;
          const original=known?.name||entry.name,ext=path.extname(original).toLowerCase();
          if(!JF_BOOK_EXTENSIONS.has(ext))continue;
          let id=known?.id||crypto.createHash('sha256').update(rel).digest('hex').slice(0,16);
          // Hash imports free the original path. Reusing that path must never
          // alias the previous book or inherit its progress and delete target.
          if(reserved&&!known){
            while(reserved.has(id))id=crypto.randomBytes(8).toString('hex');
            reserved.add(id);
          }
          batch.push({known,original,ext,id,rel,absolute:path.join(dir.absolute,entry.name)});
        }
        for(let j=0;j<batch.length;j+=32)await Promise.all(batch.slice(j,j+32).map(async b=>{
          const row=(warm||(incremental&&!changed.has(b.rel)))&&dir.relative!==JF_WEB_FOLDER&&previous.get(b.id);
          if(row){b.stat={size:row.size,mtimeMs:row.modified};return;}
          try{
            const stat=await fs.promises.lstat(b.absolute);
            if(stat.isFile())b.stat=stat;
          }catch{}
        }));
        if(HASH_ENABLED)await jfBookHashBatch(batch.filter(b=>b.stat),bookNames);
        for(const {failed,id,original,ext,absolute,stat,rel,targetRel} of batch){
          if(failed||!stat){skipped++;continue;}
          const stem=original.slice(0,-ext.length);
          const coverName=sidecars.size&&['.jpg','.jpeg','.png','.webp'].map(e=>sidecars.get((stem+e).toLowerCase())).find(Boolean)||null;
          books.push({id,[jfBookRelative]:targetRel||rel,name:original,title:stem,
            ...(dir.relative===JF_WEB_FOLDER&&ext==='.epub'?jfWebBookInfo(absolute,stat,stem):null),
            managedName:path.basename(absolute),ext:ext.slice(1).toUpperCase(),relativeDir:dir.relative||'root',
            size:stat.size,modified:Math.floor(stat.mtimeMs),coverName});
        }
        await jfBookYield();
      }
    }
    books.sort((a,b)=>jfBookCollator.compare(a.title,b.title)||a.id.localeCompare(b.id));
    await jfBookStoreStats(books,cache.beforeVerify||previous);
    cache.beforeVerify=warm?previous:null;
    if(!incremental)cache.verifiedAt=Date.now();
    // Older Hash libraries can already contain two identical IDs. Fail
    // closed on lookup instead of opening or deleting whichever was last.
    const byId=new Map();
    for(const b of books)byId.set(b.id,byId.has(b.id)?null:b);
    cache.byId=byId;
    cache.dirs=dirs;cache.large=visited>2000&&!warm;cache.warm=!!warm;cache.shelf=null;
    cache.at=Date.now();cache.value={ok:true,books,total:books.length,truncated:false,skipped};
    return cache.value;
  })();
  try{return await cache.pending;}
  catch(e){cache.dirty=true;cache.large=false;throw e;}
  finally{cache.pending=null;}
}
// The unparameterized endpoint remains compatible with existing local clients.
// Interactive views never need to transfer the entire catalog to the browser.
function jfBookShelfIndex(books){
  const prefs=catalog.libraryPreference;
  const cached=jfBookScanCache.shelf;
  if(cached?.books===books&&cached.prefs?.bookTags===prefs?.bookTags){
    if(cached.prefs?.books?.entries!==prefs?.books?.entries){
      cached.entries=prefs?.books?.entries||{};
      cached.ranked=null;cached.key=null;
    }
    cached.prefs=prefs;
    return cached;
  }
  const folders=new Set(),hosts=new Set(),counts=new Map(),editions=new Map(),numbers=new Map();
  const tags=prefs?.bookTags||{},entries=prefs?.books?.entries||{};
  let hasPdf=false;
  for(const b of books){
    folders.add(b.relativeDir);
    if(b.ext==='PDF')hasPdf=true;
    if(b.webUrl){
      hosts.add(new URL(b.webUrl).hostname);
      if(!editions.has(b.webUrl))editions.set(b.webUrl,[]);
      editions.get(b.webUrl).push(b);
    }
    for(const tag of tags[b.id]||[]){
      const key=tag.toLowerCase(),item=counts.get(key)||{tag,count:0};
      item.count++;counts.set(key,item);
    }
  }
  for(const versions of editions.values())if(versions.length>1)
    versions.sort((a,b)=>a.webSavedAt-b.webSavedAt).forEach((b,i)=>numbers.set(b.id,i+1));
  const index={books,prefs,tags,entries,numbers,hasPdf,hosts:[...hosts].sort(),
    folders:[...folders].sort((a,b)=>a==='root'?-1:b==='root'?1:jfBookCollator.compare(a,b)),
    tagCounts:[...counts.values()].sort((a,b)=>b.count-a.count||a.tag.localeCompare(b.tag,'zh-CN'))};
  jfBookScanCache.shelf=index;
  return index;
}
function jfBookMatches(index,params){
  const q=(params.get('q')||'').trim().toLocaleLowerCase(),folder=params.get('folder')||'all';
  const selected=params.getAll('tag'),any=params.get('any')==='1',rank=params.get('sort')==='pref';
  const web=folder===JF_WEB_FOLDER,host=web&&params.get('host'),state=web&&params.get('state');
  const progress=state==='unread'?jfReadingLoad().progress:null;
  const key=JSON.stringify([q,folder,selected,any,rank,host,state]);
  if(!progress&&index.key===key)return index.matches;
  const {books,entries,tags}=index;
  if(q&&!index.text)index.text=books.map(b=>[b.title,b.name,b.ext,b.relativeDir,b.webUrl,b.webAuthor,b.webDate].join(' ').toLocaleLowerCase());
  let rows=books;
  if(rank){
    // Reuse this order across searches. The page order must match drag/drop.
    if(!index.ranked)index.ranked=books.map((b,i)=>({id:b.id,title:b.title,preference:entries[b.id],i})).sort(jfPreferenceOrder);
    rows=index.ranked;
  }
  if(!q&&folder==='all'&&!selected.length&&!rank)return books;
  const matches=[];
  for(let i=0;i<rows.length;i++){
    const pos=rank?rows[i].i:i,b=books[pos];
    if(q&&!index.text[pos].includes(q))continue;
    if(folder!=='all'&&folder!==b.relativeDir&&(folder==='root'||!b.relativeDir.startsWith(folder+'/')))continue;
    if(selected.length&&!jfTagMatches(tags[b.id],selected,any))continue;
    if(host&&(!b.webUrl||new URL(b.webUrl).hostname!==host))continue;
    if(state==='later'&&!tags[b.id]?.includes('稍后阅读'))continue;
    if(state==='missing'&&!(b.webMissing>0))continue;
    if(progress&&Number.isSafeInteger(progress[b.id]?.chapter)&&progress[b.id].chapter>=0)continue;
    matches.push(b);
  }
  if(!progress){index.key=key;index.matches=matches;}
  return matches;
}
async function jfBookVerifyVisible(slice){
  if(jfBookScanCache.warm){
    // Same-name replacements while Just Fun was closed must not paint a stale
    // thumbnail. File/Range endpoints still perform their own identity checks.
    await Promise.all(slice.map(async b=>{
      try{
        const st=await fs.promises.lstat(path.join(targetDir,b[jfBookRelative]));
        if(st.isFile()){b.size=st.size;b.modified=Math.floor(st.mtimeMs);}
      }catch{jfBookScanCache.dirty=true;}
    }));
  }
}
async function jfBookShelfResponse(params,local){
  const result=await jfListBooks(params.get('refresh')==='1');
  const view=params.get('view'),{books,total}=result;
  const common={...result,pdfCoverCacheId:local&&!PWD_ENABLED&&!HASH_ENABLED?catalog.libraryId:undefined};
  const detail=b=>({...b,tags:jfPrefBookTags(b.id),preference:jfPrefEntry('books',b.id)});
  if(view==='lookup'||view==='desk'){
    const items=params.getAll('id').slice(0,128).map(id=>jfBookScanCache.byId.get(id)).filter(Boolean);
    if(view==='desk')items.push(...books.slice(0,32));
    return {...common,books:[...new Set(items)].map(detail)};
  }
  const pageSize=120;
  if(!['tags','shelf','duel','pair'].includes(view)||(view==='shelf'&&total<=pageSize))
    return {...common,books:books.map(detail)};
  const index=jfBookShelfIndex(books);
  if(view==='tags')return {ok:true,tagCounts:index.tagCounts};
  if(view==='pair'){
    // Membership follows the active filters. The displayed sort order has no
    // bearing on random selection and would require a fresh sort after votes.
    params.delete('sort');
    const recent=params.getAll('recent').slice(-20);
    let covered=0;
    const candidates=[];
    for(const book of jfBookMatches(index,params)){
      if(!jfBookScanCache.byId.get(book.id))continue;
      const preference=index.entries[book.id];
      if(preference?.count>0)covered++;
      candidates.push({id:book.id,preference,book});
    }
    const pair=jfChoosePair(candidates,recent);
    const choices=pair?pair.map(x=>x.book):[];
    await jfBookVerifyVisible(choices);
    return {ok:true,total:candidates.length,covered,books:choices.map(detail)};
  }
  const rows=jfBookMatches(index,params);
  if(view==='duel')return {ok:true,books:rows.map(b=>({id:b.id,title:b.title,preference:index.entries[b.id]}))};
  const pages=Math.max(1,Math.ceil(rows.length/pageSize));
  const page=Math.max(1,Math.min(pages,Math.floor(Number(params.get('page'))||1)));
  // The shelf can center the same bounded read anywhere in the result
  // set. Keep the numbered API for existing clients.
  const requested=Number(params.get('start'));
  const start=params.has('start')&&Number.isSafeInteger(requested)
    ?Math.max(0,Math.min(rows.length-pageSize,requested)):(page-1)*pageSize;
  const slice=rows.slice(start,start+pageSize);
  await jfBookVerifyVisible(slice);
  const folderPage=Math.max(1,Math.min(Math.ceil(index.folders.length/80),Math.floor(Number(params.get('dirs'))||1)));
  const folders=index.folders.slice((folderPage-1)*80,folderPage*80);
  const active=params.get('folder');
  if(active&&active!=='all'&&index.folders.includes(active)&&!folders.includes(active))folders.unshift(active);
  return {...common,paged:true,start,page:Math.floor(start/pageSize)+1,pages,pageSize,matches:rows.length,folders,folderPage,folderCount:index.folders.length,
    hosts:index.hosts,tagCounts:index.tagCounts,hasPdf:index.hasPdf,
    books:slice.map(b=>({...detail(b),edition:index.numbers.get(b.id)}))};
}

// Optional, read-only cover resolution. No source book or sidecar is ever changed.
// The bundled JS works on Windows without extra installation; first-page PDF raster
// is available only if the host already provides the Poppler pdftoppm executable.
// Fallback when Windows has no Poppler: extract a large JPEG image embedded near
// the beginning of the PDF, which covers many scanned-first-page documents.
// This is deliberately NOT a PDF renderer: compressed vector/JPX documents
// still require the real rendering engine. Never read an unbounded PDF into RAM.
async function jfPdfEmbeddedCover(file){
  const fh=await fs.promises.open(file,'r');
  try{
    const stat=await fh.stat();
    const size=Math.min(stat.size,8*1024*1024);
    if(size<200)return null;
    const raw=Buffer.allocUnsafe(size);
    const {bytesRead}=await fh.read(raw,0,size,0);
    const pdf=raw.subarray(0,bytesRead);
    if(pdf.subarray(0,5).toString('latin1')!=='%PDF-')return null;
    const txt=pdf.toString('latin1');
    const image=/\/Subtype\s*\/Image\b/g;
    let m,checked=0;
    while((m=image.exec(txt)) && ++checked<30){
      const obj=txt.lastIndexOf('obj',m.index);
      const dictEnd=txt.indexOf('stream',m.index);
      if(obj<0||m.index-obj>2048||dictEnd<0||dictEnd-m.index>2000)continue;
      const dict=txt.slice(obj,dictEnd);
      if(!/\/Filter\s*(?:\[\s*)?\/DCTDecode\b/.test(dict))continue;
      const w=Number((dict.match(/\/Width\s+(\d+)/)||[])[1]);
      const h=Number((dict.match(/\/Height\s+(\d+)/)||[])[1]);
      if(!w||!h||w<240||h<320||w*h>120000000)continue;
      const start=dictEnd+6+(txt[dictEnd+6]==='\r'?1:0)+(txt[dictEnd+6]==='\n'||txt[dictEnd+7]==='\n'?1:0);
      const jpegStart=pdf.indexOf(Buffer.from([0xff,0xd8,0xff]),start);
      if(jpegStart<start||jpegStart-start>4)continue;
      const jpegEnd=pdf.indexOf(Buffer.from([0xff,0xd9]),jpegStart+16);
      if(jpegEnd<0||jpegEnd-jpegStart>3*1024*1024)continue;
      const tail=txt.indexOf('endstream',jpegEnd);
      if(tail<0||tail-jpegEnd>20)continue;
      return Buffer.from(pdf.subarray(jpegStart,jpegEnd+2));
    }
    return null;
  }finally{await fh.close();}
}
const jfBookCoverCache=new Map();
let jfBookCoverJobs=0;
async function jfBookCover(req,res,id){
  const {info,file,stat}=await jfBookFindById(id);
  if(info.coverName){
    const image=path.join(path.dirname(file),info.coverName);
    const st=await fs.promises.lstat(image).catch(()=>null);
    const ext=path.extname(image).toLowerCase();
    if(st?.isFile() && st.size>0 && st.size<=8000000 && ['.jpg','.jpeg','.png','.webp'].includes(ext)){
      const mime={'.jpg':'image/jpeg','.jpeg':'image/jpeg','.png':'image/png','.webp':'image/webp'}[ext];
      res.writeHead(200,{'Content-Type':mime,'Content-Length':st.size,'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'});
      fs.createReadStream(image).on('error',()=>res.destroy()).pipe(res);return;
    }
  }
  // EPUB carries its own cover inside the archive. There is no sidecar image and
  // no page to rasterise, so read the entry the OPF points at and serve it. The
  // bytes are cached by id+size+mtime, the same key style used for PDF covers.
  if(info.ext==='EPUB'&&stat.size>0&&typeof jfReadingEpubCover==='function'){
    const key='epub:'+info.id+':'+stat.size+':'+stat.mtimeMs;
    const local=jfPreviewLocal(req);
    const policy=local?'private, max-age=86400':'private, no-store';
    const cached=jfBookCoverCache.get(key)||(local&&jfEpubPreview(info));
    if(cached){
      res.writeHead(200,{'Content-Type':cached.mime,'Content-Length':cached.data.length,
        'Cache-Control':policy,'X-Content-Type-Options':'nosniff'});
      res.end(cached.data);return;
    }
    try{
      // v7.125: inspect only the ZIP directory and cover entry, never load
      // the complete image-heavy EPUB just to draw its shelf thumbnail.
      const extracted=jfReadingEpubCover({file,size:stat.size});
      if(extracted&&extracted.data&&extracted.data.length){
        const mime={jpg:'image/jpeg',jpeg:'image/jpeg',png:'image/png',webp:'image/webp',gif:'image/gif',bmp:'image/bmp'}[extracted.ext]||'image/jpeg';
        // Bound retained cover bytes: an unusually large illustration must
        // not remain as a permanent high-resolution thumbnail in RAM.
        if(extracted.data.length<=8*1024*1024){
          jfBookCoverCache.set(key,{mime,data:extracted.data});
          if(local)jfEpubPreview(info,{mime,data:extracted.data});
          if(jfBookCoverCache.size>30)jfBookCoverCache.delete(jfBookCoverCache.keys().next().value);
        }
        res.writeHead(200,{'Content-Type':mime,'Content-Length':extracted.data.length,
          'Cache-Control':policy,'X-Content-Type-Options':'nosniff'});
        res.end(extracted.data);return;
      }
    }catch{}
  }
  if(info.ext!=='PDF'||stat.size===0||stat.size>100*1024*1024){res.writeHead(204);res.end();return;}
  const key=info.id+':'+stat.size+':'+stat.mtimeMs;
  if(jfBookCoverCache.has(key)){
    const b=jfBookCoverCache.get(key);res.writeHead(200,{'Content-Type':b.subarray(0,3).equals(Buffer.from('ffd8ff','hex'))?'image/jpeg':'image/png','Content-Length':b.length,'Cache-Control':'private, no-store'});res.end(b);return;
  }
  // Bounded subprocesses and buffers: never block video playback or cache on disk.
  if(jfBookCoverJobs>=2){res.writeHead(503,{'Retry-After':'2'});res.end();return;}
  jfBookCoverJobs++;
  try{
    // Do not launch a missing Poppler process before the built-in Windows renderer.
    // Share native raster frames with the reader and its adjacent-page requests.
    if(process.platform==='win32'){
      const native=await jfPdfRenderShared(file,[info.id,stat.size,stat.mtimeMs,1,440].join(':'),1,440).catch(()=>null);
      if(native){
        jfBookCoverCache.set(key,native);if(jfBookCoverCache.size>30)jfBookCoverCache.delete(jfBookCoverCache.keys().next().value);
        res.writeHead(200,{'Content-Type':'image/png','Content-Length':native.length,'Cache-Control':'private,no-store','X-Content-Type-Options':'nosniff','X-Just-Fun-Cover':'native-page'});res.end(native);return;
      }
      // The scan-JPEG fallback is cheaper than another Windows renderer launch.
      const embedded=await jfPdfEmbeddedCover(file).catch(()=>null);
      if(embedded){
        jfBookCoverCache.set(key,embedded);if(jfBookCoverCache.size>20)jfBookCoverCache.delete(jfBookCoverCache.keys().next().value);
        res.writeHead(200,{'Content-Type':'image/jpeg','Content-Length':embedded.length,'Cache-Control':'private,no-store','X-Content-Type-Options':'nosniff','X-Just-Fun-Cover':'embedded-image'});res.end(embedded);return;
      }
      // Native backend unavailable and no embedded JPEG. Try local Poppler.
    }
    const result=await new Promise((resolve,reject)=>{
      const child=spawn('pdftoppm',['-f','1','-l','1','-singlefile','-scale-to','440','-png',file],{windowsHide:true,stdio:['ignore','pipe','ignore']});
      let done=false;const chunks=[];let length=0;
      const timeout=setTimeout(()=>{child.kill();fail(new Error('PDF thumbnail renderer timeout'));},8000);
      const fail=e=>{if(!done){done=true;clearTimeout(timeout);reject(e);}};
      child.once('error',fail);
      child.stdout.on('data',b=>{length+=b.length;if(length>4*1024*1024){child.kill();fail(new Error('thumbnail too large'));}else chunks.push(b);});
      child.once('close',code=>{if(done)return;done=true;clearTimeout(timeout);const png=Buffer.concat(chunks);if(code===0&&png.length>100&&png.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex')))resolve(png);else reject(new Error('unsupported PDF thumbnail'));});
    });
    jfBookCoverCache.set(key,result);if(jfBookCoverCache.size>30)jfBookCoverCache.delete(jfBookCoverCache.keys().next().value);
    res.writeHead(200,{'Content-Type':'image/png','Content-Length':result.length,'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'});res.end(result);
  }catch(e){
    if(process.platform==='win32'){res.writeHead(204,{'Cache-Control':'private,no-store'});res.end();return;}
    const embedded=await jfPdfEmbeddedCover(file).catch(()=>null);
    if(embedded){
      jfBookCoverCache.set(key,embedded);
      if(jfBookCoverCache.size>20)jfBookCoverCache.delete(jfBookCoverCache.keys().next().value);
      res.writeHead(200,{'Content-Type':'image/jpeg','Content-Length':embedded.length,'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','X-Just-Fun-Cover':'embedded-image'});
      res.end(embedded);
    }else{res.writeHead(204,{'Cache-Control':'private, no-store'});res.end();}
  }
  finally{jfBookCoverJobs--;}

}

