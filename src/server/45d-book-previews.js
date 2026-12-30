// Derived thumbnails belong to the current library. No source names or paths.
function jfPreviewLocal(req){
  return !PWD_ENABLED&&!HASH_ENABLED&&!!catalog.libraryId&&
    ['127.0.0.1','::ffff:127.0.0.1','::1'].includes(req.socket.remoteAddress);
}
function jfPreviewKey(book){
  return [catalog.libraryId,book.id,book.size,book.modified].join(':');
}
function jfPreviewDb(write,work){
  if(PWD_ENABLED||HASH_ENABLED||!catalog.libraryId)return;
  const file=path.join(CACHE_DIR,'book-covers-v1.sqlite');
  let db;
  try{
    if(fs.lstatSync(CACHE_DIR).isSymbolicLink())return;
    for(const suffix of ['','-journal','-shm','-wal']){
      const st=fs.lstatSync(file+suffix,{throwIfNoEntry:false});
      if(!suffix&&!st&&!write)return;
      if(st&&(!st.isFile()||st.nlink!==1))return;
    }
    db=new (require('node:sqlite').DatabaseSync)(file);
    db.exec('PRAGMA trusted_schema=OFF; PRAGMA synchronous=NORMAL');
    if(write)db.exec('CREATE TABLE IF NOT EXISTS covers(id TEXT PRIMARY KEY, stamp TEXT, mime TEXT, data BLOB); BEGIN IMMEDIATE');
    const result=work(db);
    if(write){
      // Evict in batches to keep the working set bounded.
      const pages=db.prepare('PRAGMA page_count').get().page_count-db.prepare('PRAGMA freelist_count').get().freelist_count;
      if(pages*db.prepare('PRAGMA page_size').get().page_size>128*1024*1024||
         db.prepare('SELECT count(*) AS n FROM covers').get().n>4096){
        db.exec('DELETE FROM covers WHERE rowid IN (SELECT rowid FROM covers ORDER BY rowid LIMIT 64)');
      }
      db.exec('COMMIT');
    }
    return result;
  }catch{
    // Missing SQLite or damaged derived data must not stop reading a book.
  }finally{try{db?.close();}catch{}}
}
function jfPreviewForget(id){
  if(!PWD_ENABLED&&!HASH_ENABLED&&fs.existsSync(path.join(CACHE_DIR,'book-covers-v1.sqlite')))
    jfPreviewDb(true,db=>db.prepare('DELETE FROM covers WHERE id=?').run(id));
}
function jfEpubPreview(info,save){
  if(save&&save.data.length>2*1024*1024)return;
  return jfPreviewDb(!!save,db=>{
    const key=jfPreviewKey(info);
    if(save){
      db.prepare('INSERT OR REPLACE INTO covers VALUES(?,?,?,?)').run(info.id,key,save.mime,save.data);
      return;
    }
    const row=db.prepare('SELECT mime,data FROM covers WHERE id=? AND stamp=? AND length(data) BETWEEN 1 AND 2097152').get(info.id,key);
    if(row&&/^image\/(jpeg|png|webp|gif|bmp)$/.test(row.mime)&&row.data instanceof Uint8Array)
      return {mime:row.mime,data:Buffer.from(row.data)};
  });
}
// Accept only small JPEG thumbnails with the dimensions of a rendered page.
function jfPreviewJpeg(data){
  if(!data||data.length<32||data.length>262144||data[0]!==255||data[1]!==216||
     data[data.length-2]!==255||data[data.length-1]!==217)return false;
  for(let i=2;i+9<data.length;){
    if(data[i]!==255)return false;
    const marker=data[i+1],length=data.readUInt16BE(i+2);
    if(length<2||i+2+length>data.length)return false;
    if(marker===192||marker===194){
      const h=data.readUInt16BE(i+5),w=data.readUInt16BE(i+7);
      return length>=8&&h>0&&w>0&&Math.max(w,h)<=442;
    }
    if(marker===218)return false;
    i+=2+length;
  }
  return false;
}
async function jfBookPreviews(req){
  jfReadingCheckOrigin(req);
  if(!jfPreviewLocal(req))throw jfReaderError(403,'当前连接不允许持久化封面');
  const body=await parseBody(req);
  if(body?.library!==catalog.libraryId)throw jfReaderError(409,'媒体库已变化');
  const write=body.op==='save',items=body.items;
  if((!write&&body.op!=='read')||!Array.isArray(items)||!items.length||items.length>16)
    throw jfReaderError(400,'封面批次无效');
  const records=await Promise.all(items.map(async item=>{
    const id=item?.id;
    if(typeof id!=='string'||!/^[a-f0-9]{16}$/.test(id))return;
    const book=jfBookScanCache.byId?.get(id);
    if(!book||book.ext!=='PDF'||item.key!==jfPreviewKey(book))return;
    if(!write)return {id,key:item.key};
    if(typeof item.url!=='string'||item.url.length>350000||!item.url.startsWith('data:image/jpeg;base64,'))return;
    const data=Buffer.from(item.url.slice(23),'base64');
    if(!jfPreviewJpeg(data))return;
    const actual=await jfBookFindById(id).catch(()=>null);
    if(actual&&jfPreviewKey(actual.info)===item.key)return {id,key:item.key,data};
  }));
  const valid=records.filter(Boolean);
  if(!valid.length)return {ok:true,images:{}};
  const images=jfPreviewDb(write,db=>{
    const found={};
    if(write){
      const put=db.prepare("INSERT OR REPLACE INTO covers VALUES(?,?,'image/jpeg',?)");
      for(const row of valid)put.run(row.id,row.key,row.data);
    }else{
      const get=db.prepare("SELECT data FROM covers WHERE id=? AND stamp=? AND mime='image/jpeg' AND length(data) BETWEEN 32 AND 262144");
      for(const row of valid){
        const value=get.get(row.id,row.key)?.data;
        if(!(value instanceof Uint8Array))continue;
        const jpeg=Buffer.from(value);
        if(jfPreviewJpeg(jpeg))found[row.id]='data:image/jpeg;base64,'+jpeg.toString('base64');
      }
    }
    return found;
  });
  return {ok:!!images,images:images||{}};
}
