// Exercise the production catalog, filesystem and scanner on disposable fixtures only.
const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os');
const vm=require('node:vm'),path=require('node:path'),crypto=require('node:crypto');
const source=f=>fs.readFileSync(path.join(__dirname,'../src/server',f+'.js'),'utf8');
function trial(hash,encrypted,run){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'jf-architecture-test-integrity-'));
  const cache=path.join(root,'.douyin-nav-cache'),main=path.join(cache,'data.json'),backup=main+'.bak';
  try {
    const c=vm.createContext({fs:Object.create(fs),crypto,Buffer,path,process,console,require,
      targetDir:root,CACHE_DIR:cache,DATA_FILE:main,DATA_BACKUP_FILE:backup,DATA_DIR:path.join(root,'data'),
      PWD_ENABLED:encrypted,HASH_ENABLED:hash,VAULT_SALT_FILE:path.join(cache,'vault.json'),
      logStep(){},safeManagedName:s=>/^[a-f0-9]{32}$/.test(s),removeCover(){},itemMediaKind:x=>x.kind,
      isArchiveSidecar:()=>false,isPaxHeaderPayload:()=>false,mediaKindFromExt:()=>'image',
      MEDIA_EXTENSIONS:new Set(['.png']),MIME_BY_EXT:{'.png':'image/png'}});
    // Lower both production limits for boundary checks, including encrypted expansion.
    const vault=source('15-metadata-vault')
      .replace('const VAULT_MAX_READ=64*1024*1024;', 'const VAULT_MAX_READ=8192;')
      .replace('const VAULT_CATALOG_MAX=192*1024*1024;', 'const VAULT_CATALOG_MAX=8192;');
    vm.runInContext([vault,source('20-catalog-and-backup'),source('30-media-library')].join('\n'),c);
    if(encrypted)c.vaultUnlock('fixture-only');
    const evalJS=s=>vm.runInContext(s,c);
    c.loadCatalogAfterUnlock();
    assert.equal(evalJS('catalogLoadError'),null);
    c.saveCatalog();
    run(c,evalJS);
  }finally{fs.rmSync(root,{recursive:true,force:true});}
}
for(const encrypted of [false,true])trial(false,encrypted,(c,read)=>{
  assert.equal(read('VAULT_MAX_READ'),8192);
  const before=[c.DATA_FILE,c.DATA_BACKUP_FILE].map(p=>fs.readFileSync(p));
  const stamp=read('catalog.updatedAt');
  read("catalog.padding='x'.repeat("+(encrypted?6500:8200)+")");
  assert.throws(()=>c.saveCatalog(),/容量|上限/);
  assert.equal(read('catalog.updatedAt'),stamp);
  assert.deepEqual([c.DATA_FILE,c.DATA_BACKUP_FILE].map(p=>fs.readFileSync(p)),before);
  read("catalog.padding='x'.repeat(4000)");
  c.saveCatalog();c.loadCatalogAfterUnlock();
  assert.equal(read('catalog.padding.length'),4000);
  fs.writeFileSync(c.DATA_FILE,Buffer.alloc(8193));
  c.loadCatalogAfterUnlock();
  assert(read('catalogLoadError && !catalogLoadedFromBackup'));
  assert.throws(()=>c.saveCatalog());
  assert.equal(fs.statSync(c.DATA_FILE).size,8193);
});
trial(false,false,(c,read)=>{
  const key='1'.repeat(16);
  const original={key,managedName:'enhanced.mp4',enhancementSourceKey:'2'.repeat(16),relativeDir:'root',tags:['old']};
  fs.writeFileSync(c.DATA_FILE,JSON.stringify({items:[original]}));
  c.loadCatalogAfterUnlock();
  assert.equal(read('catalogLoadError'),null);
  assert.equal(read('catalog.items[0].key'),key);
  assert.equal(read('catalog.items[0].tags[0]'),'old');
  assert.equal(c.managedPath(read('catalog.items[0]')),path.join(c.targetDir,original.managedName));
  const next='3'.repeat(16),candidates=[key,next];
  c.crypto={randomBytes:()=>Buffer.from(candidates.shift(),'hex')};
  assert.equal(c.jfNewMediaKey(),next,'do not reuse a legacy key even on collision');
  const raw=JSON.stringify({items:[{key,managedName:'a.png'},{key,managedName:'b.png'}]});
  fs.writeFileSync(c.DATA_FILE,raw);
  c.loadCatalogAfterUnlock();
  assert.match(read('catalogLoadError?.message')||'',/重复/);
  assert(!read('catalogLoadedFromBackup'));
  assert.throws(()=>c.saveCatalog());
  assert.equal(fs.readFileSync(c.DATA_FILE,'utf8'),raw);
});
trial(false,false,(c,read)=>{
  // Failed clip changes cannot hitch a ride on the next successful save.
  const key='a'.repeat(16);
  read("catalog.items.push({key:'"+key+"',kind:'video',state:'ready',managedName:'a.mp4'})");
  const file=path.join(c.targetDir,'a.mp4');
  fs.writeFileSync(file,'fixture');
  const item=read('catalog.items[0]'),st=fs.statSync(file);
  item.fingerprint=st.size+'-'+Math.floor(st.mtimeMs);
  fs.writeFileSync(file,'replacement');
  assert.throws(()=>c.deleteIndexedMediaFile(item),/发生变化/);
  assert.equal(fs.readFileSync(file,'utf8'),'replacement');
  const spec={action:'create',sourceKey:key,name:'original',a:0};
  const clip=c.mutateClip(spec);
  c.fs.writeFileSync=()=>{throw Object.assign(Error('disk full'),{code:'ENOSPC'});};
  for(const change of [spec,{action:'update',id:clip.id,name:'lost'},{action:'delete',id:clip.id}]){
    assert.throws(()=>c.mutateClip(change),/disk full/);
    assert.equal(read('catalog.clips.length'),1);
    assert.equal(read('catalog.clips[0].name'),'original');
  }
  delete c.fs.writeFileSync;
  c.saveCatalog();c.loadCatalogAfterUnlock();
  assert.equal(read('catalog.clips[0].id'),clip.id);
  const before=fs.readFileSync(c.DATA_FILE);
  c.fs.readFileSync=(p,...args)=>{
    if(p===c.DATA_FILE)throw Object.assign(Error('unavailable'),{code:'EIO'});
    return fs.readFileSync(p,...args);
  };
  c.loadCatalogAfterUnlock();
  assert(read('catalogLoadError && !catalogLoadedFromBackup'));
  assert.throws(()=>c.saveCatalog());
  assert.deepEqual(fs.readFileSync(c.DATA_FILE),before);
});
trial(true,false,(c,read)=>{
  const dir=path.join(c.targetDir,'pics'),sub=path.join(dir,'album');
  fs.mkdirSync(sub,{recursive:true});
  fs.writeFileSync(path.join(sub,'one.png'),'data');
  c.ingestSourceTree();
  const item=read('catalog.items[0]'),file=path.join(sub,item.managedName);
  assert(c.safeManagedName(item.managedName));
  item.tags=['retained'];c.saveCatalog();
  for(const [method,where] of [['readdirSync',dir],['lstatSync',file]]){
    let faults=0;
    c.fs[method]=(p,...args)=>{
      if(p===where){faults++;throw Object.assign(Error('fixture read error'),{code:'EIO'});}
      return fs[method](p,...args);
    };
    fs.writeFileSync(path.join(dir,method+'.png'),'trigger');
    c.ingestSourceTree();c.reconcileCatalog();
    assert(faults>0);
    delete c.fs[method];
    c.ingestSourceTree();c.reconcileCatalog();c.saveCatalog();c.loadCatalogAfterUnlock();
    for(const p of [c.DATA_FILE,c.DATA_BACKUP_FILE]){
      const row=c.vaultReadJson(p).items.find(x=>x.key===item.key);
      assert.equal(row?.originalName,'one.png');assert.deepEqual([...row.tags],['retained']);
    }
    assert(read('catalog.folders').some(f=>f.relativeDir==='source/pics/album'));
  }
  fs.unlinkSync(file);c.ingestSourceTree();
  assert(!read('catalog.items').some(x=>x.key===item.key),'confirmed disappearance must still reconcile');
});
console.log('PASS catalog capacity, duplicate legacy keys, stale delete, clip rollback, transient I/O and confirmed removal');
