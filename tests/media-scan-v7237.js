// Synthetic files only. Exercise the production scanner, catalog and encrypted
// journals without opening any real media directory or depending on dist/.
const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),crypto=require('node:crypto');
const path=require('node:path'),vm=require('node:vm');
const server=name=>fs.readFileSync(path.join(__dirname,'../src/server',name+'.js'),'utf8');
const bootstrap=server('00-bootstrap');
const media=bootstrap.slice(bootstrap.indexOf('function isArchiveSidecar'),bootstrap.indexOf('const MEDIA_EXTENSIONS'));
const modules=['15-metadata-vault','20-catalog-and-backup','30-media-library','35-hls-playlists'].map(server);
async function trial(hash,run){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'jf-architecture-test-scan-'));
  const cache=path.join(root,'.test-cache'),main=path.join(cache,'data.json'),data=path.join(root,'data');
  try{
    fs.mkdirSync(data);
    const c=vm.createContext({fs:Object.create(fs),crypto,Buffer,path,process,console,require,setImmediate,
      targetDir:root,CACHE_DIR:cache,DATA_FILE:main,DATA_BACKUP_FILE:main+'.bak',DATA_DIR:data,
      PWD_ENABLED:hash,HASH_ENABLED:hash,VAULT_SALT_FILE:path.join(cache,'vault.json'),
      FRAME_SUBDIR:'1001',AUDIO_SUBDIR:'1002',logStep(){},elapsedText(){return '';},
      safeManagedName:name=>/^[a-f0-9]{32}$/.test(name),itemMediaKind:item=>item.kind,
      mediaKindFromExt:()=>'image',MEDIA_EXTENSIONS:new Set(['.png']),MIME_BY_EXT:{'.png':'image/png'},
      jfRecoverPendingHlsMove(){},jfPrefSyncDivider(){}});
    const read=code=>vm.runInContext(code,c);
    read([media,...modules].join('\n'));
    if(hash)c.vaultUnlock('scan-test');
    c.loadCatalogAfterUnlock();
    assert.equal(read('catalogLoadError'),null);
    await run(c,read);
  }finally{fs.rmSync(root,{recursive:true,force:true});}
}
async function ordinary(c,read){
  const n=Number(process.env.JF_SCAN_FIXTURES||1024);
  const overSmall=read('VAULT_MAX_READ')+1,overCatalog=read('VAULT_CATALOG_MAX')+1;
  assert.throws(()=>c.vaultCheckSize(overSmall,path.join(c.CACHE_DIR,'unrelated.json')),{code:'JF_STORAGE_LIMIT'});
  for(const file of [c.DATA_FILE,c.DATA_BACKUP_FILE,c.DATA_FILE+'.pre-restore.bak']){
    c.vaultCheckSize(overSmall,file);
    assert.throws(()=>c.vaultCheckSize(overCatalog,file),{code:'JF_STORAGE_LIMIT'});
  }
  const source=path.join(c.targetDir,'album'),nested=path.join(c.DATA_DIR,'new');
  fs.mkdirSync(source);
  fs.mkdirSync(nested);
  for(let i=0;i<n;i++)fs.writeFileSync(path.join([source,nested,c.targetDir][i%3],i+'.png'),'sample');
  fs.writeFileSync(path.join(source,'skip.png'),'123 path=PAX');
  fs.writeFileSync(path.join(source,'skip.pdf'),'document');
  const {saveCatalog}=c;
  let writes=0,syncStats=0,asyncStats=0,active=0,peak=0,prepared=0;
  c.saveCatalog=()=>{writes++;saveCatalog();};
  const ingest=c.ingestNewFiles;
  c.ingestNewFiles=scan=>{prepared=scan.prepared.size;return ingest(scan);};
  c.fs.lstatSync=(file,...args)=>{
    if(file.endsWith('.png'))syncStats++;
    return fs.lstatSync(file,...args);
  };
  Object.defineProperty(c.fs,'promises',{value:{...fs.promises,lstat:async file=>{
    active++;peak=Math.max(peak,active);asyncStats++;
    try{return await fs.promises.lstat(file);}finally{active--;}
  }}});
  const start=Date.now();
  await c.scanAll();
  assert.equal(read('catalog.items.length'),n);
  assert.equal(prepared,n,'build original-name records during bounded discovery, excluding sidecars');
  assert.equal(read('catalog.scanStatus'),'ready');
  assert.equal(writes,n>=512?3:4,'large idle batches must not publish a second status-only ETag');
  assert.equal(syncStats,0,'do not repeat per-file synchronous lstat on commit');
  assert(peak>1&&peak<=32,'bounded asynchronous stat queue');
  const imported=Date.now(),initialWrites=writes;
  const stamp=read('catalog.updatedAt');
  c.loadCatalogAfterUnlock();
  c.jfRestorePhotoScanStatus();
  assert.equal(read('catalog.scanStatus'),'ready','warm gallery is ready before first request');
  asyncStats=0;
  let yielded=false;
  setImmediate(()=>{yielded=true;});
  await c.scanAll();
  assert(yielded);
  assert.equal(syncStats,0);
  assert.equal(asyncStats,n+1);
  assert.equal(writes,initialWrites,'idle pass must not rewrite the catalog');
  assert.equal(read('catalog.updatedAt'),stamp,'a restart must preserve the existing ETag');
  console.log({n,importMs:imported-start,idleMs:Date.now()-imported,initialWrites,peak,syncStats});
  const rows=read('catalog.items');
  for(const row of rows)row.readOnly=true;
  assert((await c.jfMediaScanInputs()).dirty,'legacy flags alone require a pass');
  await c.scanAll();
  assert(!rows.some(row=>row.readOnly),'even unchanged legacy items need repair');
  assert.equal(syncStats,0,'legacy migration must reuse verified asynchronous file stats');
  assert(!(await c.jfMediaScanInputs()).dirty,'a repaired catalog returns to idle');
  const cached=rows.find(row=>row.managedName==='2.png');
  cached.readOnly=true;
  c.jfRenameMedia(cached,'renamed.PNG');
  assert.equal(cached.readOnly,false);
  assert.equal(cached.managedName,'renamed.png');
  assert.equal(fs.readFileSync(path.join(c.targetDir,'renamed.png'),'utf8'),'sample');
  // No calls to watcher hooks. The periodic sweep alone catches all changes.
  fs.writeFileSync(path.join(source,'0.png'),'longer replacement');
  const stale=rows.find(row=>row.managedName==='0.png');
  stale.readOnly=true;
  assert.throws(()=>c.jfRenameMedia(stale,'wrong.png'),/发生变化/);
  assert(stale.readOnly && !fs.existsSync(path.join(source,'wrong.png')));
  fs.unlinkSync(path.join(nested,'1.png'));
  fs.writeFileSync(path.join(c.targetDir,'new.png'),'new');
  await c.scanAll();
  assert.equal(read('catalog.items.length'),n);
  assert.equal(read('catalog.items.find(x=>x.originalName==="0.png").size'),18);
  assert(!read('catalog.items.some(x=>x.originalName==="1.png")'));
  assert(read('catalog.items.some(x=>x.originalName==="new.png")'));
}
async function rotating(c,read){
  // Exercise the large-library threshold without creating 10k disk files.
  const names=Array.from({length:10000},(_,i)=>i+'.png');
  const items=read('catalog.items');
  const seen=new Set();
  let calls=0,replaced='';
  for(const [i,name] of names.entries())items.push({
    key:i.toString(16).padStart(16,'0'),state:'ready',kind:'image',managedName:name,
    modifiedTimeMs:123,modifiedAt:new Date(123).toISOString(),fingerprint:'10000-123'
  });
  Object.defineProperty(c.fs,'promises',{value:{
    readdir:async()=>names.map(name=>({name,isFile:()=>true,isDirectory:()=>false,isSymbolicLink:()=>false})),
    lstat:async file=>{
      calls++;seen.add(file);
      return {isFile:()=>true,isSymbolicLink:()=>false,size:10000,mtimeMs:path.basename(file)===replaced?987:123};
    }
  }});
  read('catalog.folders.push({relativeDir:"data/gone",state:"ready"})');
  for(let i=0;i<8;i++){
    const scan=await c.jfMediaScanInputs(true);
    assert.equal(scan.dirty,false);
    assert.equal(scan.stats.size,1250,'only verified metadata is available in each periodic snapshot');
  }
  assert.equal(calls,10000);
  assert.equal(seen.size,10000);
  replaced='0.png';
  const changed=await c.jfMediaScanInputs(true);
  assert(changed.dirty);
  assert.equal(changed.stats.size,10000,'recheck everything before committing any partial sweep');
  replaced='';
  names.pop();
  const deleted=await c.jfMediaScanInputs(true);
  assert(deleted.dirty);
  assert.equal(deleted.stats.size,9999);
  names.push('replacement.png');
  const added=await c.jfMediaScanInputs(true);
  assert(added.dirty);
  assert(added.prepared.has('/replacement.png'),'same-count replacements are noticed immediately');
  names.pop();names.push('9999.png');
  assert.equal((await c.jfMediaScanInputs()).stats.size,10000,'watchers and startup always check every file');
  items[0].state='pending';
  assert.equal((await c.jfMediaScanInputs(true)).stats.size,10000,'pending journals disable rotation');
  items[0].state='ready';
  c.HASH_ENABLED=true;
  assert.equal((await c.jfMediaScanInputs(true)).stats.size,10000,'Hash disables rotation');
}
async function vanished(c,read){
  const file=path.join(c.targetDir,'vanished.png');
  fs.writeFileSync(file,'synthetic');
  const ingest=c.ingestNewFiles;
  c.ingestNewFiles=scan=>{
    assert(scan.prepared.has('/vanished.png'));
    fs.unlinkSync(file);
    return ingest(scan);
  };
  await c.scanAll();
  assert.equal(read('catalog.items.length'),0,'a staged record must not resurrect a removed file');
}
async function hashed(c,read){
  const names=Array.from({length:24},(_,i)=>i+'.png');
  for(const name of names)fs.writeFileSync(path.join(c.DATA_DIR,name),name);
  const save=c.saveCatalog;
  c.saveCatalog=()=>{throw Error('simulated storage limit');};
  assert.throws(()=>c.ingestDataTree(),/storage limit/);
  assert.equal(read('catalog.items.length'),0);
  assert.deepEqual(fs.readdirSync(c.DATA_DIR).sort(),names.slice().sort());
  let writes=0;
  c.saveCatalog=()=>{writes++;save();};
  const rename=fs.renameSync;
  let moved=0;
  c.fs.renameSync=(from,to)=>{
    if(path.dirname(from)===c.DATA_DIR){
      const rows=c.vaultReadJson(c.DATA_FILE).items;
      assert.equal(rows.length,names.length);
      assert(rows.every(item=>item.state==='pending'));
      assert(rows.some(item=>item.pendingOriginalName===path.basename(from)&&item.managedName===path.basename(to)));
      if(++moved===12)throw Error('locked fixture');
    }
    return rename(from,to);
  };
  c.ingestDataTree();
  assert.equal(writes,2);
  assert.equal(read('catalog.items.filter(x=>x.state==="ready").length'),names.length);
  // The backup is the write-ahead journal. A simulated power loss can leave
  // some destinations in place while the rest still use their source names.
  const pending=c.vaultReadJson(c.DATA_BACKUP_FILE);
  c.vaultWriteBytes(c.DATA_FILE,JSON.stringify(pending));
  c.fs.renameSync=rename;
  c.loadCatalogAfterUnlock();
  c.recoverPendingImports();
  assert.equal(read('catalog.items.length'),names.length);
  for(const row of read('catalog.items')){
    assert.equal(row.state,'ready');
    assert(!row.pendingOriginalName);
    assert.equal(fs.readFileSync(c.managedPath(row),'utf8'),row.originalName);
  }
  await c.scanAll();
  assert.equal(read('catalog.items.length'),names.length);
}
async function interruptedSource(c,read){
  const album=path.join(c.targetDir,'album'),file=path.join(album,'single.png');
  fs.mkdirSync(album);
  fs.writeFileSync(file,'first');
  c.fs.renameSync=(from,to)=>{
    if(from===file)throw Error('locked file');
    fs.renameSync(from,to);
  };
  c.ingestSourceTree();
  const pending=c.vaultReadJson(c.DATA_BACKUP_FILE);
  assert.equal(pending.items[0].state,'pending');
  c.vaultWriteBytes(c.DATA_FILE,JSON.stringify(pending));
  fs.writeFileSync(file,'replaced while the app was closed');
  c.fs.renameSync=fs.renameSync;
  c.loadCatalogAfterUnlock();
  await c.scanAll();
  assert.equal(read('catalog.items.length'),1,'do not duplicate unconfirmed source imports');
  assert.equal(read('catalog.items[0].state'),'pending');
  assert.equal(fs.readFileSync(file,'utf8'),'replaced while the app was closed');
}
(async()=>{
  await trial(false,ordinary);
  await trial(false,rotating);
  await trial(false,vanished);
  await trial(true,hashed);
  await trial(true,interruptedSource);
  console.log('PASS media scan, idle I/O, missed events, encrypted batch journal & interrupted renames');
})().catch(error=>{console.error(error);process.exitCode=1;});
