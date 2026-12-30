


function makeExtensionlessCoverName(seed) {
  return crypto
    .createHash('sha256')
    .update(
      String(seed) +
      '|' +
      Date.now() +
      '|' +
      crypto
        .randomBytes(8)
        .toString('hex')
    )
    .digest('hex')
    .slice(0, 32);
}

function migrateLegacyCoverFiles() {
  let changed = false;
  let migrated = 0;

  // 1. 先迁移 data.json 中明确引用的旧封面。
  for (const item of catalog.items) {
    if (!item.cover) {
      continue;
    }

    const oldRel =
      String(item.cover);

    const oldFull =
      path.join(
        ASSET_DIR,
        oldRel
      );

    if (
      !fs.existsSync(
        oldFull
      )
    ) {
      continue;
    }

    if (
      !path.extname(
        path.basename(
          oldRel
        )
      )
    ) {
      continue;
    }

    let newName;

    do {
      newName =
        makeExtensionlessCoverName(
          item.key +
          '|' +
          oldRel
        );
    } while (
      fs.existsSync(
        path.join(
          COVER_DIR,
          newName
        )
      )
    );

    const newRel =
      `covers/${newName}`;

    const newFull =
      path.join(
        ASSET_DIR,
        newRel
      );

    try {
      fs.renameSync(
        oldFull,
        newFull
      );

      item.cover =
        newRel;

      changed =
        true;

      migrated++;

      logStep(
        `旧封面去后缀：${path.basename(oldFull)} → ${newName}`
      );
    } catch (error) {
      logStep(
        `旧封面迁移失败：${path.basename(oldFull)} · ${error.message}`
      );
    }
  }

  // 2. 再处理 covers 目录中遗留的孤立带后缀文件。
  //    即便已不在 data.json 中引用，也不让目录里继续出现 .jpg/.png 等。
  try {
    const files =
      fs.readdirSync(
        COVER_DIR,
        {
          withFileTypes: true
        }
      );

    for (const entry of files) {
      if (!entry.isFile()) {
        continue;
      }

      if (
        !path.extname(
          entry.name
        )
      ) {
        continue;
      }

      const oldFull =
        path.join(
          COVER_DIR,
          entry.name
        );

      let newName;

      do {
        newName =
          makeExtensionlessCoverName(
            entry.name
          );
      } while (
        fs.existsSync(
          path.join(
            COVER_DIR,
            newName
          )
        )
      );

      try {
        fs.renameSync(
          oldFull,
          path.join(
            COVER_DIR,
            newName
          )
        );

        migrated++;

        logStep(
          `遗留截图去后缀：${entry.name} → ${newName}`
        );
      } catch (error) {
        logStep(
          `遗留截图迁移失败：${entry.name} · ${error.message}`
        );
      }
    }
  } catch {}

  if (changed) {
    saveCatalog();
  }

  if (migrated) {
    logStep(
      `截图迁移完成：共处理 ${migrated} 个旧文件`
    );
  } else {
    logStep(
      '截图迁移检查：没有发现带后缀的旧截图'
    );
  }
}

// A batch may spend time in the journal before its final rename. Match the
// original file identity again, including on restart, before touching it.
function jfMatchPendingImport(item,file){
  if(!item.pendingIdentity)return; // Pre-batch journals have no identity record.
  const stat=fs.lstatSync(file);
  jfCheckOrdinaryMediaFile(file,stat,item.originalExt);
  const identity=item.pendingIdentity;
  if(stat.dev!==identity.dev||stat.ino!==identity.ino||stat.size!==identity.size||
     stat.mtimeMs!==identity.mtimeMs)throw Error('媒体文件正在外部变化，稍后重新扫描');
}

function recoverPendingImports() {
  if(!catalog.items.some(item=>item.state==='pending'))return;
  let changed = false;

  for (
    const item of catalog.items
  ) {
    if (
      item.state !==
      'pending'
    ) {
      continue;
    }

    const managed =
      managedPath(
        item
      );

    const original =
      originalPendingPath(
        item
      );

    if (
      jfLstatExists(
        managed
      )
    ) {
      try{jfMatchPendingImport(item,managed);}
      catch(error){logStep('保留未完成导入：'+item.originalName+' · '+error.message);continue;}
      item.state =
        'ready';
      delete item.pendingIdentity;
      if(item.pendingOriginalName){delete item.pendingOriginalName;item.readOnly=false;}

      changed =
        true;

      continue;
    }

    if (
      original &&
      jfLstatExists(
        original
      )
    ) {
      try {
        jfMatchPendingImport(item,original);
        fs.renameSync(
          original,
          managed
        );

        item.state =
          'ready';
        delete item.pendingIdentity;
        if(item.pendingOriginalName){delete item.pendingOriginalName;item.readOnly=false;}

        changed =
          true;

        logStep(
          `恢复上次未完成导入：${item.originalName} → ${item.managedName}`
        );
      } catch (error) {
        logStep(
          `恢复导入失败：${item.originalName} · ${error.message}`
        );
      }
    }
  }

  const before =
    catalog.items.length;

  catalog.items =
    catalog.items.filter(
      item =>
        item.state !== 'pending' ||
        jfLstatExists(
          managedPath(
            item
          )
        ) ||
        (
          item.originalName &&
          jfLstatExists(
            originalPendingPath(
              item
            )
          )
        )
    );

  if (
    changed ||
    before !==
      catalog.items.length
  ) {
    saveCatalog();
  }
}

// 管理 data/ 内分组目录：原名只存在 data.json，磁盘上是 32 位 hash。
function randomFolderHash(parentDir) {
  let h;
  do {
    h = crypto.randomBytes(16).toString('hex');
  } while (fs.existsSync(path.join(targetDir, safeMediaRelativeDir(parentDir), h)));
  return h;
}

function recoverPendingFolders() {
  let changed = false;
  for (const folder of catalog.folders) {
    if (folder.state !== 'pending') continue;
    const parent = path.join(targetDir, safeMediaRelativeDir(folder.parentDir));
    const dest = path.join(targetDir, safeMediaRelativeDir(folder.relativeDir));
    const source = path.join(parent, folder.originalName);
    if (fs.existsSync(dest)) {
      folder.state = 'ready'; changed = true;
    } else if (fs.existsSync(source)) {
      fs.renameSync(source, dest);
      folder.state = 'ready'; changed = true;
    }
  }
  if (changed) saveCatalog();
}

// Collect a single write set, including data/ descendants. No disk changes
// to media are permitted until the complete rename journal is durable.
function jfScannedMedia(name,relativeDir,stat){
  const parsed=parseOriginalName(name),ext=path.extname(name).toLowerCase();
  return {key:jfNewMediaKey(),managedName:name,originalName:name,originalExt:ext,
    ...(relativeDir?{relativeDir}:{}),readOnly:false,kind:mediaKindFromExt(ext),
    mime:MIME_BY_EXT[ext]||'application/octet-stream',creator:parsed.creator,title:parsed.title,
    rating:0,rotation:0,cover:'',coverTime:0,duration:0,durationText:'',width:0,height:0,
    resolution:'',codec:'',size:stat.size,sizeText:formatBytes(stat.size),
    importedAt:new Date().toISOString(),modifiedTimeMs:Number(stat.mtimeMs)||0,
    modifiedAt:new Date(stat.mtimeMs).toISOString(),fingerprint:stat.size+'-'+Math.floor(stat.mtimeMs),state:'ready'};
}

function ingestDataTree(scan) {
  fs.mkdirSync(DATA_DIR, {recursive:true});
  recoverPendingFolders();
  const known=new Map();
  for(const item of catalog.items)if(item.relativeDir?.startsWith('data'))
    known.set(item.relativeDir+'/'+(item.pendingOriginalName||item.managedName),item);
  const folderIds=new Set(catalog.folders.map(folder=>folder.relativeDir));
  const imports=[],newFolders=[];
  const walk = (relativeDir, depth) => {
    if (depth > 12) return;
    const dir = path.join(targetDir, safeMediaRelativeDir(relativeDir));
    if (!fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir, {withFileTypes:true})) {
      if (entry.isSymbolicLink() || isArchiveSidecar(entry.name)) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (relativeDir === 'data' && [FRAME_SUBDIR, AUDIO_SUBDIR].includes(entry.name)) {
          walk(relativeDir + '/' + entry.name, depth + 1);
          continue;
        }
        let childName = entry.name;
        if (!HASH_ENABLED) {
          if(!folderIds.has(relativeDir+'/'+childName)) {
            newFolders.push({relativeDir:relativeDir+'/'+childName,parentDir:relativeDir,originalName:childName,state:'ready'});
          }
          walk(relativeDir+'/'+childName,depth+1);
          continue;
        }
        if (!safeManagedName(childName)) {
          const hash = randomFolderHash(relativeDir);
          const newRel = relativeDir + '/' + hash;
          const record = {relativeDir:newRel, parentDir:relativeDir,
            originalName:childName, state:'pending'};
          catalog.folders.push(record);
          saveCatalog();
          fs.renameSync(full, path.join(dir, hash));
          record.state = 'ready';
          saveCatalog();
          childName = hash;
        } else if (!folderIds.has(relativeDir + '/' + childName)) {
          // 如果磁盘有未知 hash 目录但索引丢失，绝不猜测或覆盖原名。
          continue;
        }
        walk(relativeDir + '/' + childName, depth + 1);
      } else if (entry.isFile()) {
        const id=relativeDir+'/'+entry.name;
        const existing=known.get(id);
        if((existing&&(!HASH_ENABLED||existing.state!=='ready'))||safeManagedName(entry.name)||
           !MEDIA_EXTENSIONS.has(path.extname(entry.name).toLowerCase()))continue;
        const stat=scan?.stats.get(id)||fs.lstatSync(full);
        if(!stat.isFile()||stat.isSymbolicLink()||(scan?.stats.has(id)?scan.pax.has(id):isPaxHeaderPayload(full,stat)))continue;
        imports.push({item:existing||scan?.prepared.get(id)||jfScannedMedia(entry.name,relativeDir,stat),file:full,stat,fresh:!existing});
      }
    }
  };
  walk('data', 0);
  jfCommitMediaImports(imports,newFolders);
}

// The library has ONE global Hash setting. `source/` is a legacy virtual path
// prefix for existing nested folders, never a second "work-directory mode".
// Neither folders nor media acquire a different Hash policy from their location.
function jfCheckOrdinaryMediaFile(file,stat,ext){
  if(!MEDIA_EXTENSIONS.has(ext) || !stat.isFile() || stat.isSymbolicLink())
    throw new Error('不是可管理的普通媒体文件');
  // No symlinks/reparse points in source-folder ancestors. Preserve all documents.
  let current=targetDir;
  const relative=path.relative(targetDir,path.dirname(file));
  if(relative.startsWith('..')||path.isAbsolute(relative))throw new Error('媒体文件超出库目录');
  for(const part of relative.split(path.sep).filter(Boolean)){
    current=path.join(current,part);
    const info=fs.lstatSync(current);
    if(!info.isDirectory()||info.isSymbolicLink())throw new Error('目录包含符号链接，拒绝导入');
  }
}
// Hash adoption clears its own flag only after the import journal commits.
function jfLegacyMediaReady(item){
  if(!item.readOnly || item.state!=='ready')return false;
  const ext=String(item.originalExt||'').toLowerCase();
  return MEDIA_EXTENSIONS.has(ext) && (HASH_ENABLED
    ?safeManagedName(item.managedName)
    :path.extname(item.managedName).toLowerCase()===ext);
}

// The old per-file readOnly bit is not a directory permission. Revalidate
// the actual file even when the initial scan has not reached this row yet.
function jfRenameMedia(item,name){
  const from=verifyIndexedMediaSource(item,{strictMedia:true});
  const changes=[[item,'displayName',name]];
  if(jfLegacyMediaReady(item))changes.push([item,'readOnly',false]);
  if(HASH_ENABLED)return jfCatalogPatch(changes);
  if(safeManagedName(item.managedName))throw new Error('匿名媒体与当前库设置不一致，请检查 Hash 设置');

  // The editor sends a full name, while older API callers send only a stem.
  const ext=path.extname(item.managedName);
  const stem=name.toLowerCase().endsWith(ext.toLowerCase())?name.slice(0,-ext.length):name;
  if(!stem.trim() || stem==='.' || stem==='..')throw new Error('文件名无效');
  const next=safeOriginalFilename(stem+ext);
  const to=path.join(path.dirname(from),next);
  changes.push([item,'managedName',next],[item,'originalName',next]);
  if(from===to)return jfCatalogPatch(changes);
  if(jfLstatExists(to))throw Object.assign(new Error('同名文件已存在'),{code:'EEXIST'});
  fs.renameSync(from,to);
  try{jfCatalogPatch(changes);}
  catch(error){
    if(jfLstatExists(from))throw new Error('索引保存失败，原文件名已被占用，文件保留在 '+next);
    fs.renameSync(to,from);
    throw error;
  }
}

// Preserve keys/annotations for legacy originals. A failed first save rolls
// back in memory and leaves every source untouched. A failed final save leaves
// the complete pending journal on disk for recoverPendingImports().
function jfCommitMediaImports(imports,folders=[]){
  if(!imports.length&&!folders.length)return;
  const before=catalog.items.length,beforeFolders=catalog.folders.length;
  const journal=[],destinations=new Set();
  function restore(row){
    row.item.state='ready';row.item.managedName=row.original;
    delete row.item.pendingOriginalName;
    delete row.item.pendingIdentity;
  }
  try{
    for(const folder of folders)catalog.folders.push(folder);
    for(const row of imports){
      const {item,file,stat}=row;
      if(HASH_ENABLED){
        jfCheckOrdinaryMediaFile(file,stat,item.originalExt);
        const original=item.managedName;
        if(path.extname(original).toLowerCase()!==item.originalExt.toLowerCase())
          throw new Error('原媒体扩展名已改变，拒绝匿名改名');
        let name,destination;
        do{
          name=makeManagedName(original,stat);
          destination=path.join(path.dirname(file),name);
        }while(destinations.has(destination)||jfLstatExists(destination));
        destinations.add(destination);
        journal.push({...row,original,destination});
        item.managedName=name;item.pendingOriginalName=original;item.state='pending';
        item.pendingIdentity={dev:stat.dev,ino:stat.ino,size:stat.size,mtimeMs:stat.mtimeMs};
      }
      if(row.fresh)catalog.items.push(item);
    }
    saveCatalog();
  }catch(error){
    for(const row of journal)restore(row);
    catalog.items.length=before;catalog.folders.length=beforeFolders;
    throw error;
  }
  if(!journal.length)return;
  for(const row of journal){
    const {item,file,destination}=row;
    try{
      jfMatchPendingImport(item,file);
      if(jfLstatExists(destination))throw new Error('匿名文件名冲突，取消改名');
      fs.renameSync(file,destination);
      delete item.pendingOriginalName;
      delete item.pendingIdentity;
      item.state='ready';item.readOnly=false;
    }catch(error){
      restore(row);
      logStep('媒体匿名命名失败：'+row.original+' · '+error.message);
    }
  }
  saveCatalog();
}

function ingestSourceTree(scan){
  const imports=[];
  const isSource=x=>x.relativeDir==='source'||String(x.relativeDir||'').startsWith('source/');
  const indexed=new Map(catalog.items.filter(isSource)
    .map(x=>[x.relativeDir+'/'+(x.pendingOriginalName||x.managedName),x]));
  const folders=new Map(catalog.folders.filter(x=>x.relativeDir==='source'||x.relativeDir.startsWith('source/'))
    .map(x=>[x.relativeDir,x]));
  let changed=false;
  const discovered=new Set(),seenDirs=new Set(['source']);
  // A failed enumeration proves nothing about its descendants. Keep the
  // complete subtree, including folder names and extensionless Hash leaves.
  const unreadable=new Set();
  function keepUnreadable(id){
    if(!unreadable.size)return false;
    while(id){
      if(unreadable.has(id))return true;
      const split=id.lastIndexOf('/');
      if(split<0)break;
      id=id.slice(0,split);
    }
    return false;
  }
  const walk=(absolute,virtual,depth)=>{
    if(depth>32)return;
    let children;
    try{children=fs.readdirSync(absolute,{withFileTypes:true});}
    catch{unreadable.add(virtual);return;}
    for(const entry of children){
      if(entry.isSymbolicLink()||isArchiveSidecar(entry.name)||entry.name.startsWith('.')||
         entry.name==='node_modules'||entry.name==='.git')continue;
      if(depth===0&&entry.name==='data')continue;
      const physical=path.join(absolute,entry.name);
      if(entry.isDirectory()){
        if(depth<32){
          // A real folder is a valid move target even while empty or when it
          // contains documents only; the index must not depend on media count.
          const child=virtual+'/'+entry.name;
          seenDirs.add(child);
          walk(physical,child,depth+1);
        }
        continue;
      }
      if(!entry.isFile())continue;
      // Root media belong exclusively to ingestNewFiles(), never to the
      // backward-compatible nested-folder virtual index.
      if(depth===0)continue;
      const id=virtual+'/'+entry.name;
      let item=indexed.get(id);
      const ext=path.extname(entry.name).toLowerCase();
      // Anonymous files have no extension, but are recognized through the
      // persisted catalog rather than guessed from their contents.
      if(!item&&!MEDIA_EXTENSIONS.has(ext))continue;
      let stat;
      try{stat=scan?.stats.get(id)||fs.lstatSync(physical);if(!stat.isFile()||stat.isSymbolicLink())continue;}
      catch{unreadable.add(id);continue;}
      if(!item&&(scan?.stats.has(id)?scan.pax.has(id):isPaxHeaderPayload(physical,stat)))continue;
      let parent=virtual;
      while(parent&&parent!=='source'){
        seenDirs.add(parent);parent=parent.slice(0,parent.lastIndexOf('/'));
      }
      const fp=`${stat.size}-${Math.floor(stat.mtimeMs)}`;
      if(item){
        if(item.state==='pending'){
          discovered.add(id);continue;
        }
        if(item.fingerprint!==fp){
          item.fingerprint=fp;item.size=stat.size;item.sizeText=formatBytes(stat.size);
          item.modifiedTimeMs=Number(stat.mtimeMs)||0;
          item.modifiedAt=new Date(stat.mtimeMs).toISOString();
          item.duration=0;item.durationText='';item.resolution='';
          item.width=0;item.height=0;item.codec='';item.cover='';item.coverTime=0;
          jfClearManualCover(item);
          item.probeAttemptFingerprint='';item.coverAttemptFingerprint='';
          item.probeFailedFingerprint='';item.probeFailedAt=0;changed=true;
        }
      }else{
        item=scan?.prepared.get(id)||jfScannedMedia(entry.name,virtual,stat);
        indexed.set(id,item);
        imports.push({item,file:physical,stat,fresh:true});
        discovered.add(id);continue;
      }
      if(HASH_ENABLED&&!safeManagedName(item.managedName)){
        imports.push({item,file:physical,stat});
      }
      discovered.add(item.relativeDir+'/'+item.managedName);
    }
  };
  walk(targetDir,'source',0);
  if(unreadable.size)logStep('有 '+unreadable.size+' 处目录或文件暂不可读，已保留索引，等待重新扫描');
  const before=catalog.items.length;
  // Never discard a write-ahead pending record during an interrupted rename.
  catalog.items=catalog.items.filter(x=>{
    if(x.state==='pending'||!isSource(x))return true;
    const id=x.relativeDir+'/'+x.managedName;
    return discovered.has(id)||keepUnreadable(id);
  });
  if(before!==catalog.items.length)changed=true;
  const beforeFolders=catalog.folders.length;
  catalog.folders=catalog.folders.filter(x=>!isSource(x)||seenDirs.has(x.relativeDir)||keepUnreadable(x.relativeDir));
  if(beforeFolders!==catalog.folders.length)changed=true;
  for(const dir of seenDirs){
    if(dir==='source'||folders.has(dir))continue;
    const i=dir.lastIndexOf('/');
    catalog.folders.push({relativeDir:dir,parentDir:dir.slice(0,i),originalName:dir.slice(i+1),state:'ready',readOnly:true});
    changed=true;
  }
  const hasSource=discovered.size>0||seenDirs.size>1||unreadable.has('source');
  const sourceRoot=catalog.folders.find(x=>x.relativeDir==='source');
  if(hasSource&&!sourceRoot){
    catalog.folders.push({relativeDir:'source',parentDir:'root',originalName:'子目录',state:'ready',readOnly:true});
    changed=true;
  }
  if(!hasSource&&sourceRoot){catalog.folders=catalog.folders.filter(x=>x!==sourceRoot);changed=true;}
  if(sourceRoot&&sourceRoot.originalName==='工作学习目录'){
    sourceRoot.originalName='子目录';changed=true;
  }
  if(imports.length)jfCommitMediaImports(imports);
  else if(changed)saveCatalog();
}

function ingestNewFiles(scan) {
  const started=Date.now();
  const known=new Map();
  for(const item of catalog.items)if(!item.relativeDir)
    known.set(item.pendingOriginalName||item.managedName,item);
  const imports=[];
  let failed=0;
  for(const entry of fs.readdirSync(targetDir,{withFileTypes:true})){
    if(!entry.isFile()||isArchiveSidecar(entry.name)||!MEDIA_EXTENSIONS.has(path.extname(entry.name).toLowerCase()))continue;
    const existing=known.get(entry.name);
    if(existing&&(!HASH_ENABLED||existing.state!=='ready'||safeManagedName(existing.managedName)))continue;
    try{
      const file=path.join(targetDir,entry.name);
      const id='/'+entry.name;
      const stat=scan?.stats.get(id)||fs.lstatSync(file);
      if(!stat.isFile()||stat.isSymbolicLink()||(scan?.stats.has(id)?scan.pax.has(id):isPaxHeaderPayload(file,stat)))continue;
      imports.push({item:existing||scan?.prepared.get(id)||jfScannedMedia(entry.name,'',stat),file,stat,fresh:!existing});
    }catch(error){
      failed++;
      logStep('导入失败：'+entry.name+' · '+error.message);
    }
  }
  jfCommitMediaImports(imports);
  if(imports.length||failed)logStep('新增媒体处理完成：成功 '+imports.length+'，失败 '+failed+'，耗时 '+elapsedText(started));
  return {added:imports.length,failed};
}

function reconcileCatalog(scan) {
  const before =
    catalog.items.length;

  catalog.items =
    catalog.items.filter(
      item => {
        if (
          item.state ===
          'pending'
        ) {
          return true;
        }

        // Nested entries were already reconciled by the directory walk.
        // existsSync would misinterpret EACCES/EIO as confirmed removal.
        if(item.relativeDir==='source'||item.relativeDir?.startsWith('source/'))return true;
        if(scan?.stats.has((item.relativeDir||'')+'/'+item.managedName))return true;
        let exists;
        try{exists=jfLstatExists(managedPath(item));}
        catch{return true;}

        if (!exists) {
          removeCover(
            item
          );
        }

        return exists;
      }
    );

  const removed =
    before -
    catalog.items.length;

  if (removed) {
    logStep(
      `清理 ${removed} 个已不存在的视频记录`
    );

    saveCatalog();
  }
}

function syncFileModificationTimes(scan) {
  let changed = false;

  for (const item of catalog.items) {
    if (item.state !== 'ready') {
      continue;
    }

    try {
      const scanned=scan?.stats.get((item.relativeDir||'')+'/'+item.managedName);
      const stat=scanned||fs.lstatSync(managedPath(item));
      if(!stat.isFile()||stat.isSymbolicLink())continue;
      const modifiedTimeMs =
        Number(stat.mtimeMs) || 0;

      const modifiedAt =
        modifiedTimeMs
          ? new Date(modifiedTimeMs)
              .toISOString()
          : '';

      if (
        Number(item.modifiedTimeMs || 0) !==
          modifiedTimeMs ||
        String(item.modifiedAt || '') !==
          modifiedAt
      ) {
        item.modifiedTimeMs =
          modifiedTimeMs;
        item.modifiedAt =
          modifiedAt;
        changed = true;
      }
      // Refresh deletion guards on normal scans, including root, data and
      // anonymous files. Failed reads must not replace the prior fingerprint.
      if(item.fingerprint || item.readOnly){
        const fingerprint=`${stat.size}-${Math.floor(stat.mtimeMs)}`;
        if(item.fingerprint!==fingerprint){
          item.fingerprint=fingerprint;
          item.size=stat.size;
          item.sizeText=formatBytes(stat.size);
          changed=true;
        }
      }
      // The asynchronous walk excludes symlinks and non-files. Reuse that
      // evidence, never follow a missing entry or re-stat a whole library.
      if(scanned && jfLegacyMediaReady(item)){
        safeMediaRelativeDir(item.relativeDir);
        safeOriginalFilename(item.managedName);
        item.readOnly=false;
        changed=true;
      }
    } catch {}
  }

  if (changed) {
    saveCatalog();
  }

  return changed;
}

async function probeVideo(filePath) {
  if (!HAS_FFPROBE) {
    return {};
  }

  // Never block all HTTP requests while probing a malformed/unresponsive video.
  const result=await new Promise(resolve=>{
    let child,stdout='',size=0,settled=false;
    const done=(status)=>{
      if(settled)return;
      settled=true;clearTimeout(timer);
      if(child)activeMediaChildren.delete(child);
      resolve({status,stdout});
    };
    try{child=spawn('ffprobe',['-v','error','-print_format','json',
      '-show_format','-show_streams',filePath],{windowsHide:true,stdio:['ignore','pipe','ignore']});}
    catch{return resolve({status:-1,stdout:''});}
    activeMediaChildren.add(child);
    const timer=setTimeout(()=>{try{child.kill('SIGKILL');}catch{};done(-1);},15000);
    child.stdout.on('data',buf=>{
      size+=buf.length;
      if(size>5*1024*1024){try{child.kill('SIGKILL');}catch{};done(-1);}
      else if(!settled)stdout+=buf.toString();
    });
    child.on('error',()=>done(-1));
    child.on('close',code=>done(code));
  });

  if (
    result.status !== 0 ||
    !result.stdout
  ) {
    return {};
  }

  try {
    const data =
      JSON.parse(
        result.stdout
      );

    const video =
      (data.streams || [])
        .find(
          stream =>
            stream.codec_type ===
            'video'
        ) || {};

    const duration =
      Number(
        data.format &&
        data.format.duration
      ) ||
      Number(
        video.duration
      ) ||
      0;

    const width =
      Number(
        video.width
      ) || 0;

    const height =
      Number(
        video.height
      ) || 0;

    const tags={...(data.format?.tags||{}),...(video.tags||{})};
    const appleLive=Object.entries(tags).some(([k,v])=>/com\.apple\.quicktime\.content\.identifier/i.test(k) && typeof v==='string' && v.trim().length>5);
    return {
      appleLive,
      duration,
      durationText:
        formatDuration(
          duration
        ),
      width,
      height,
      resolution:
        width && height
          ? `${width}×${height}`
          : '',
      codec:
        video.codec_name || ''
    };
  } catch {
    return {};
  }
}

function clampCoverTime(
  duration,
  time
) {
  duration =
    Number(duration);

  time =
    Number(time);

  if (
    !Number.isFinite(duration) ||
    duration <= 0
  ) {
    return 0;
  }

  if (
    !Number.isFinite(time)
  ) {
    time =
      duration * 0.35;
  }

  return Math.max(
    0.2,
    Math.min(
      Math.max(
        0.2,
        duration - 0.2
      ),
      time
    )
  );
}

async function writeCover(
  item,
  time,
  precise = false,
  frameIndex = null
) {
  if (
    NO_SCREENSHOT ||
    !HAS_FFMPEG ||
    (!item.duration && !jfHlsReady(item))
  ) {
    return null;
  }

  const t = jfHlsIsPlaylist(item)&&!Number(item.duration)
    ? Math.max(0.1,Number(time)||0.5)
    : precise
      ? Math.max(0,Math.min(Number(time)||0,Math.max(0,Number(item.duration)-0.001)))
      : clampCoverTime(item.duration,time);

  const stamp =
    Date.now()
      .toString(36) +
    '-' +
    crypto
      .randomBytes(3)
      .toString('hex');

  const rel =
    `covers/${
      crypto
        .createHash('sha256')
        .update(
          item.key +
          '|' +
          stamp +
          '|' +
          t
        )
        .digest('hex')
        .slice(0, 32)
    }`;

  const out =
    path.join(
      ASSET_DIR,
      rel
    );

  const temp =
    out + '.tmp.jpg';

  const indexed=Number.isSafeInteger(frameIndex)&&frameIndex>=0&&frameIndex<=120000;
  const previousCover=item.cover;
  // Async capture: never block the HTTP loop while FFmpeg is decoding.
  // A stalled encoder must be killed, with the old cover left untouched.
  let succeeded=false;
  const hls=jfHlsIsPlaylist(item)&&!jfHlsDirectVideo(item)&&!jfHlsBinaryTs(item);
  const source=hls?jfHlsLocalUrl(item):managedPath(item);
  const makeArgs=(seek)=>[
    '-hide_banner','-loglevel','error','-nostdin','-y',
    ...(indexed?[]:['-ss',String(seek)]),
    '-i',source,'-frames:v','1',
    ...(indexed?['-vsync','0']:[]),
    '-vf',indexed?`select=eq(n\\,${frameIndex}),scale=720:-2`:'scale=720:-2',
    '-q:v','4',temp
  ];
  try {
    try{
      await runCommand('ffmpeg',makeArgs(t),{
        stdio:['ignore','ignore','pipe'],timeoutMs:60000});
    }catch(error){
      // Some HLS manifests (and containers with a broken index) cannot seek
      // directly to a percentage. Still capture the first decoded frame rather
      // than leaving a permanent blank cover. Skip the retry only when the
      // frame is already indexed or the requested point was the very start.
      if(indexed||(!hls&&Number(t)<=0))throw error;
      try{fs.unlinkSync(temp);}catch{}
      await runCommand('ffmpeg',makeArgs(0),{
        stdio:['ignore','ignore','pipe'],timeoutMs:60000});
    }
    succeeded=true;
  } catch (error) {
    try {fs.unlinkSync(temp);} catch {}
    throw error;
  }

  if (
    item.cover !== previousCover || // A newer upload won while FFmpeg was running.
    !succeeded ||
    !fs.existsSync(
      temp
    )
  ) {
    try {
      fs.unlinkSync(
        temp
      );
    } catch {}

    return null;
  }

  fs.renameSync(
    temp,
    out
  );

  const old =
    coverFullPath(
      item
    );

  item.cover =
    rel;

  jfClearManualCover(item);
  item.coverTime =
    t;

  if (
    old &&
    old !== out
  ) {
    try {
      if (
        fs.existsSync(
          old
        )
      ) {
        fs.unlinkSync(
          old
        );
      }
    } catch {}
  }

  return {
    rel,
    time:t
  };
}

function jfClearManualCover(item){
  delete item.coverManual;
  delete item.coverRatio;
}

// Read the stored poster, never the video. The browser normalizes orientation
// on its JPEG canvas. Direct uploads may also supply PNG or WebP.
function jfCoverImageRatio(bytes){
  const ratio=(w,h)=>w&&h?w/h:0;
  if(bytes.length>=24 && bytes.toString('hex',0,8)==='89504e470d0a1a0a' &&
      bytes.toString('latin1',12,16)==='IHDR'){
    return ratio(bytes.readUInt32BE(16),bytes.readUInt32BE(20));
  }
  if(bytes.length>=25 && bytes.toString('latin1',0,4)==='RIFF' && bytes.toString('latin1',8,12)==='WEBP'){
    const chunk=bytes.toString('latin1',12,16);
    if(chunk==='VP8X'&&bytes.length>=30)return ratio(1+bytes.readUIntLE(24,3),1+bytes.readUIntLE(27,3));
    if(chunk==='VP8L'&&bytes[20]===0x2f){
      const size=bytes.readUInt32LE(21);
      return ratio(1+(size&0x3fff),1+((size>>>14)&0x3fff));
    }
    if(chunk==='VP8 '&&bytes.length>=30 && bytes.toString('hex',23,26)==='9d012a')
      return ratio(bytes.readUInt16LE(26)&0x3fff,bytes.readUInt16LE(28)&0x3fff);
    return 0;
  }
  if(bytes[0]!==0xff||bytes[1]!==0xd8)return 0;
  // Skip JPEG metadata segments to the first start-of-frame marker.
  let pos=2;
  while(pos<bytes.length && bytes[pos]===0xff){
    while(bytes[pos]===0xff)pos++;
    const marker=bytes[pos++];
    if(pos+2>bytes.length||marker===0xda||marker===0xd9)break;
    const length=bytes.readUInt16BE(pos);
    if(length<2)break;
    if(marker>=0xc0&&marker<=0xcf&&![0xc4,0xc8,0xcc].includes(marker)){
      if(length<8||pos+8>bytes.length)break;
      return ratio(bytes.readUInt16BE(pos+5),bytes.readUInt16BE(pos+3));
    }
    pos+=length;
  }
  return 0;
}

// Manual cover upload for videos. FFmpeg frame capture fails for some
// containers/HLS manifests, which used to leave the clip with no cover and no
// way to set one. This stores a user-supplied image directly (no decoder
// involved) and marks it manual so rescans keep it instead of overwriting it.
function setCoverImage(item, dataUrl) {
  const match=/^data:image\/(?:jpeg|jpg|png|webp);base64,([A-Za-z0-9+/=\s]+)$/i.exec(String(dataUrl||''));
  if(!match)throw new Error('仅支持 JPEG、PNG 或 WebP 图片');
  const bytes=Buffer.from(match[1].replace(/\s+/g,''),'base64');
  if(!bytes.length)throw new Error('图片内容为空');
  if(bytes.length>8*1024*1024)throw new Error('图片需小于 8MB');
  const coverRatio=jfCoverImageRatio(bytes);
  if(!coverRatio)throw new Error('图片内容无法识别');
  const rel='covers/'+makeExtensionlessCoverName(item.key);
  const out=path.join(ASSET_DIR,rel);
  fs.mkdirSync(path.dirname(out),{recursive:true});
  const temp=out+'.tmp-'+crypto.randomBytes(4).toString('hex');
  fs.writeFileSync(temp,bytes);
  fs.renameSync(temp,out);
  const old=coverFullPath(item);
  item.cover=rel;
  item.coverManual=true;
  item.coverRatio=coverRatio;
  if(old&&old!==out){try{if(fs.existsSync(old))fs.unlinkSync(old);}catch{}}
  saveCatalog();
  return {rel,time:Number(item.coverTime)||0};
}

// 探测一次失败（导入拷贝未完成、网盘/硬盘休眠、瞬时 IO 错误）不能把条目
// 永久锁死：只有拿到有效元数据才写成功指纹；失败登记时间与指纹，冷却后再试。
// 旧版本把失败的尝试也写进了 probeAttemptFingerprint，历史条目完全无元数据
// （duration/resolution 均为空）时同样按“待重试”处理一次。
const PROBE_RETRY_COOLDOWN_MS = 10 * 60 * 1000;
function probeDue(item) {
  if (REFRESH) return true;
  if (item.duration && item.resolution) return false;
  if (item.probeAttemptFingerprint === item.fingerprint && item.fingerprint &&
      (item.duration || item.resolution)) return false;
  if (item.probeFailedFingerprint === item.fingerprint &&
      Number.isFinite(item.probeFailedAt) &&
      Date.now() - item.probeFailedAt < PROBE_RETRY_COOLDOWN_MS) return false;
  return true;
}

// The first import of a large photo library may have persisted its metadata
// before announcing readiness. Restore that transient status before serving
// requests; a status-only save on restart would invalidate the entire ETag.
function jfRestorePhotoScanStatus(){
  if(catalog.items.length>=512&&catalog.items.every(item=>
    item.state==='ready'&&itemMediaKind(item)==='image')){
    catalog.scanStatus='ready';
    catalog.scanMessage=HASH_ENABLED?'就绪 · 匿名媒体库':'就绪 · 原名媒体库';
  }
}

// Old uploaded posters have no dimensions. Backfill them once, with one
// bounded read at a time, outside startup and /api/data serialization.
async function jfBackfillCoverRatios(items){
  const buffer=Buffer.allocUnsafe(64*1024);
  for(const item of items){
    const rel=item.cover;
    if(!rel||!item.coverManual||item.coverRatio!=null)continue;
    let handle;
    try{
      handle=await fs.promises.open(coverFullPath(item),'r');
      const {bytesRead}=await handle.read(buffer,0,buffer.length,0);
      if(item.cover===rel)item.coverRatio=jfCoverImageRatio(buffer.subarray(0,bytesRead));
    }catch{} // Transient read errors can retry on the next scan.
    finally{if(handle)await handle.close().catch(()=>{});}
  }
}

async function enrichCatalog(published=false) {
  const started =
    Date.now();

  const legacyCovers=[];
  let needsSave=false;
  const jobs =
    catalog.items.filter(
      item => {
        if (
          item.state !==
          'ready'
        ) {
          return false;
        }

        if (itemMediaKind(item) !== 'video' || jfHlsChildKeys.has(item.key)) return false;

        const cover=coverFullPath(item);
        const missingCover=!item.cover||!cover||!fs.existsSync(cover);
        if(item.coverManual){
          if(missingCover){
            jfClearManualCover(item);
            item.cover='';
            item.coverAttemptFingerprint='';
            needsSave=true;
          }else if(item.coverRatio==null)legacyCovers.push(item);
        }
        if(jfHlsIsPlaylist(item)&&(!jfHlsReady(item)||!jfHlsServerPort))return false;
        const freshProbe=probeDue(item);
        const freshCover=!NO_SCREENSHOT && (REFRESH||missingCover) &&
          (REFRESH||!item.coverAttemptFingerprint||item.coverAttemptFingerprint!==item.fingerprint);
        return freshProbe || (freshCover && (item.duration>0||freshProbe||jfHlsReady(item)));
      }
    );

  if(legacyCovers.length){
    await jfBackfillCoverRatios(legacyCovers);
    needsSave ||= legacyCovers.some(item=>item.coverRatio!=null);
  }
  logStep(
    `缓存检查：共 ${catalog.items.length} 个媒体，视频需要处理 ${jobs.length}`
  );

  // 没有待处理视频时，不更新索引时间戳、不重写 data.json/.bak。
  // 原版本每 15 秒无条件保存一次，导致浏览器重复拉取完整媒体库。
  if (!jobs.length) {
    const message = HASH_ENABLED ? '就绪 · 匿名媒体库' : '就绪 · 原名媒体库';
    if (catalog.scanStatus !== 'ready' || catalog.scanMessage !== message) {
      catalog.scanStatus = 'ready';
      catalog.scanMessage = message;
      // A just-published media batch already invalidated /api/data. The
      // no-job status is transient; avoid writing the whole catalog twice.
      if(!published)needsSave=true;
    }
    if(needsSave)saveCatalog();
    return;
  }

  catalog.scanStatus = 'scanning';
  const stills=new Set();
  const stillId=item=>(item.relativeDir||'')+'/'+path.parse(item.originalName||item.managedName||'').name.toLowerCase();
  for(const item of catalog.items)if(item.state==='ready'&&IMAGE_EXTENSIONS.has(String(item.originalExt||'').toLowerCase()))
    stills.add(stillId(item));
  let lastCheckpoint=Date.now();

  for (
    let i = 0;
    i < jobs.length;
    i++
  ) {
    const item =
      jobs[i];

    catalog.scanMessage =
      `正在处理 ${i + 1}/${jobs.length}：${item.creator || '未设置创作者'} · ${item.title}`;

    if(i===0)saveCatalog();

    const itemStarted =
      Date.now();

    if(probeDue(item)){
      const probeHls=jfHlsIsPlaylist(item)&&!jfHlsDirectVideo(item)&&!jfHlsBinaryTs(item);
      const meta=await probeVideo(probeHls?
        jfHlsLocalUrl(item):managedPath(item));
      // Apple metadata and an accompanying same-stem still image are strong indicators.
      // Exported MP4 may have lost both: those remain video until the owner classifies them.
      const paired=!jfHlsIsPlaylist(item)&&Number(meta.duration)>0&&Number(meta.duration)<=10&&stills.has(stillId(item));
      Object.assign(item,meta);
      if(item.livePhotoManual!==false && (meta.appleLive||paired))item.livePhoto=true;
      if(meta.duration||meta.resolution){
        // 成功指纹只在拿到有效元数据后写入，避免一次瞬时失败永久跳过探测与封面。
        item.probeAttemptFingerprint=item.fingerprint;
        item.probeFailedFingerprint='';
        item.probeFailedAt=0;
      } else {
        item.probeFailedFingerprint=item.fingerprint||'';
        item.probeFailedAt=Date.now();
      }
    }

    const cover =
      coverFullPath(
        item
      );

    // A manually uploaded cover stays put across rescans while its file exists;
    // only fall back to auto-capture once that file is gone.
    const manualCover = item.coverManual === true && !!item.cover && !!cover && fs.existsSync(cover);
    if (item.coverManual && !manualCover) jfClearManualCover(item);
    if (
      !manualCover &&
      !NO_SCREENSHOT &&
      (item.duration||jfHlsReady(item)) &&
      (
        REFRESH ||
        !item.cover ||
        !cover ||
        !fs.existsSync(
          cover
        )
      )
    ) {
      if(REFRESH || !item.coverAttemptFingerprint || item.coverAttemptFingerprint!==item.fingerprint){
        try {await writeCover(item,item.coverTime || item.duration * 0.35);}
        catch (error) {logStep('封面处理失败：'+error.message);}
        item.coverAttemptFingerprint=item.fingerprint;
      }
    }

    // Probe and cover results are rebuildable. Checkpoint progress in batches
    // without delaying any user mutation or import journal write.
    if(i+1<jobs.length&&((i+1)%32===0||Date.now()-lastCheckpoint>=5000)){
      saveCatalog();
      lastCheckpoint=Date.now();
    }
    // Do not monopolize the HTTP event loop while indexing a large work tree.
    await new Promise(resolve=>setImmediate(resolve));

    logStep(
      `[${i + 1}/${jobs.length}] 完成：${elapsedText(itemStarted)}`
    );
  }

  catalog.scanStatus =
    'ready';

  catalog.scanMessage =
    HASH_ENABLED ? '就绪 · 匿名媒体库' : '就绪 · 原名媒体库';

  saveCatalog();

  logStep(
    `扫描完成：${elapsedText(started)}`
  );
}

// A read-only pass can yield to HTTP requests without exposing half-imported
// files. Only positive hits are reused. Missing paths, moves and deletes still
// run the normal live checks in the commit phase. Keep the I/O queue bounded.
let jfMediaSweepSlot=0;
async function jfMediaScanInputs(periodic=false){
  const stamp=catalog.updatedAt;
  const known=new Map(),folders=new Set(),stats=new Map(),pax=new Set(),prepared=new Map();
  let dirty=false;
  for(const item of catalog.items){
    known.set((item.relativeDir||'')+'/'+item.managedName,item);
    if(item.state!=='ready'||jfLegacyMediaReady(item)||(HASH_ENABLED&&!safeManagedName(item.managedName)))dirty=true;
  }
  for(const folder of catalog.folders){
    if(folder.state==='pending')dirty=true;
    if(folder.relativeDir!=='source')folders.add(folder.relativeDir);
  }
  // Always enumerate every name. Only the 15s safety sweep may rotate stat
  // checks on unchanged original-name photos. Hash and interrupted imports,
  // startup, watcher callbacks and coalesced passes use full verification.
  const rotate=periodic&&!HASH_ENABLED&&!dirty&&known.size>=10000;
  const slot=rotate?jfMediaSweepSlot++%8:-1;
  let skipped=0;
  async function inspect(file,id,item,name,virtual){
    let stat;
    try{stat=await fs.promises.lstat(file);}
    catch{dirty=true;return;}
    if(!stat.isFile()||stat.isSymbolicLink()){dirty=true;return;}
    stats.set(id,stat);
    if(!item){
      if(isPaxHeaderPayload(file,stat))pax.add(id);
      else{
        dirty=true;
        // Perform CPU-heavy parsing and key generation in the existing
        // bounded async batches. A fresh directory walk and current index
        // still decide which candidates can be inserted at commit time.
        if(!HASH_ENABLED&&!rotate)prepared.set(id,jfScannedMedia(name,virtual,stat));
      }
    }else if(item.modifiedTimeMs!==stat.mtimeMs||!item.modifiedAt||
       (item.fingerprint&&item.fingerprint!==stat.size+'-'+Math.floor(stat.mtimeMs)))dirty=true;
  }
  async function walk(dir,virtual,depth,data){
    let entries;
    try{entries=await fs.promises.readdir(dir,{withFileTypes:true});}
    catch{dirty=true;return;}
    const children=[],pending=[];
    for(const entry of entries){
      const name=entry.name;
      if(entry.isSymbolicLink()||isArchiveSidecar(name))continue;
      if(entry.isDirectory()){
        if(depth>=(data?12:32))continue;
        if(!data&&(name.startsWith('.')||name==='node_modules'))continue;
        const dataRoot=!virtual&&name==='data';
        const id=dataRoot?'data':(virtual||'source')+'/'+name;
        const generated=virtual==='data'&&[FRAME_SUBDIR,AUDIO_SUBDIR].includes(name);
        if(!dataRoot&&!generated&&!folders.delete(id)){
          if(data&&HASH_ENABLED&&safeManagedName(name))continue;
          dirty=true;
        }
        children.push([path.join(dir,name),id,dataRoot?0:depth+1,data||dataRoot]);
      }else if(entry.isFile()){
        if(virtual&&!data&&name.startsWith('.'))continue;
        const id=virtual+'/'+name,item=known.get(id);
        if(!item&&!MEDIA_EXTENSIONS.has(path.extname(name).toLowerCase()))continue;
        if(rotate&&item?.kind==='image'&&item.fingerprint&&item.modifiedAt&&
           (parseInt(String(item.key).slice(-1),16)&7)!==slot){
          skipped++;
          continue;
        }
        pending.push(inspect(path.join(dir,name),id,item,name,virtual));
        if(pending.length===32){
          await Promise.all(pending);
          pending.length=0;
        }
      }
    }
    await Promise.all(pending);
    for(const args of children)await walk(...args);
  }
  await walk(targetDir,'',0,false);
  // data/ folders may be retained as virtual groups after their physical
  // directory disappears. Only missing source folders need reconciliation.
  for(const folder of folders)if(folder?.startsWith('source/')){dirty=true;break;}
  if(stats.size+skipped-pax.size!==catalog.items.length||stamp!==catalog.updatedAt)dirty=true;
  // A partial snapshot can never authorize a commit, even if a watcher raced
  // the sweep. Re-read all inputs and build the write set from scratch.
  if(dirty&&rotate)return jfMediaScanInputs();
  return {dirty,stats,pax,prepared};
}

let scanRunning = false;
let rescanPending = false;

async function scanAll(
  reason = '', periodic = false
) {
  if (scanRunning) {
    rescanPending =
      true;

    return;
  }

  scanRunning =
    true;

  try {
    do {
      rescanPending =
        false;

      if (reason) {
        logStep(
          reason
        );
      }

      jfRecoverPendingHlsMove();
      recoverPendingImports();
      const scan=await jfMediaScanInputs(periodic);
      periodic=false;
      const large=scan.dirty&&scan.stats.size>=512;
      if(large)await new Promise(resolve=>setImmediate(resolve));
      const priorStamp=catalog.updatedAt;
      if(scan.dirty){
        ingestNewFiles(scan);
        ingestDataTree(scan);
        ingestSourceTree(scan);
      }
      await jfHlsScan();
      if(scan.dirty){
        reconcileCatalog(scan);
        syncFileModificationTimes(scan);
      }
      scan.stats.clear();
      scan.prepared.clear();

      await enrichCatalog(large&&catalog.updatedAt!==priorStamp);
      // Yield only once the visible items and scan status agree. Awaiting
      // an already resolved HLS scan alone does not unblock HTTP requests.
      if(large)await new Promise(resolve=>setImmediate(resolve));
      // Resolve HLS children and Live Photos before placing newly visible clips.
      jfPrefSyncDivider();
      // Yield between coalesced passes so HTTP playback and library polling
      // cannot be starved by a sustained burst of filesystem changes.
      if (rescanPending) await new Promise(resolve => setImmediate(resolve));
    } while (
      rescanPending
    );
  } finally {
    scanRunning =
      false;
  }
}

// 统一媒体标注。兼容已有 catalog.clips（旧视频 A/B 片段原样保留）。
// b === null 代表单点书签；b > a 代表区间。记录只保存在缓存，绝不写入原媒体。
// Stored as a restricted palette token, never arbitrary CSS or user-provided markup.
const CLIP_COLORS=new Set(['default','amber','rose','violet','green','blue']);
function validClipColor(value){
  if(typeof value!=='string'||!CLIP_COLORS.has(value))throw new Error('标注颜色无效');
  return value;
}
function publicClip(clip) {
  const source = catalog.items.find(item => item.key === clip.sourceKey && item.state === 'ready' &&
    (itemMediaKind(item)==='video' || itemMediaKind(item)==='audio'));
  return {
    id:clip.id, sourceKey:clip.sourceKey, name:clip.name, a:clip.a,
    b:Number.isFinite(clip.b)?clip.b:null,
    kind:source?itemMediaKind(source):(clip.kind==='audio'?'audio':'video'),
    favorite:!!clip.favorite, color:CLIP_COLORS.has(clip.color)?clip.color:'default', createdAt:clip.createdAt, updatedAt:clip.updatedAt,
    sourceTitle:source?(source.title||source.originalName||'未命名媒体'):(clip.sourceTitle||'源媒体'),
    sourceAvailable:!!source, sourceDuration:source?Number(source.duration||0):0
  };
}
function validateClipRange(item, start, end) {
  const a=Number(start), duration=Number(item.duration||0);
  if(!Number.isFinite(a)||a<0||a>604800||(duration>0&&a>duration+.25))
    throw new Error('标注起点无效或超过媒体长度');
  let b=null;
  if(end !== null && end !== undefined && end !== '') {
    b=Number(end);
    if(!Number.isFinite(b)||b-a<.06||b>604800||(duration>0&&b>duration+.25))
      throw new Error('终点必须晚于起点至少 0.06 秒，且不能超过媒体长度');
    b=Math.round(b*1000)/1000;
  }
  return {a:Math.round(a*1000)/1000,b};
}
function validClipName(value) {
  const name=String(value==null?'':value).replace(/[\x00-\x1f\x7f]/g,'').trim();
  if(!name||name.length>100) throw new Error('标注名称应为 1–100 字符');
  return name;
}
function clipSource(key) {
  const item=catalog.items.find(x=>x.key===key&&x.state==='ready'&&
    (itemMediaKind(x)==='video'||itemMediaKind(x)==='audio'));
  if(!item||!fs.existsSync(managedPath(item))) throw new Error('源媒体已不存在，无法操作标注');
  return item;
}
function mutateClip(body) {
  const action=String(body.action||''), clips=catalog.clips;
  if(action==='create') {
    if(clips.length>=10000)throw new Error('标注记录已达上限');
    const source=clipSource(String(body.sourceKey||''));
    const range=validateClipRange(source,body.a,body.b);
    const now=new Date().toISOString();
    const clip={id:crypto.randomBytes(12).toString('hex'),sourceKey:source.key,
      sourceTitle:source.title||source.originalName||'',kind:itemMediaKind(source),
      name:validClipName(body.name),...range,color:body.color===undefined?'default':validClipColor(body.color),favorite:!!body.favorite,createdAt:now,updatedAt:now};
    jfCatalogPatch([[catalog,'clips',[...clips,clip]]]);
    return publicClip(clip);
  }
  if(!/^[a-f0-9]{24}$/.test(String(body.id||'')))throw new Error('标注 ID 无效');
  const index=clips.findIndex(c=>c.id===body.id);
  if(index<0)throw new Error('标注不存在');
  const clip=clips[index];
  if(action==='delete') {
    jfCatalogPatch([[catalog,'clips',clips.toSpliced(index,1)]]);
    return {id:body.id};
  }
  if(action==='update') {
    const patch={};
    if(body.name!==undefined)patch.name=validClipName(body.name);
    if(body.a!==undefined||Object.prototype.hasOwnProperty.call(body,'b')){
      Object.assign(patch,validateClipRange(clipSource(clip.sourceKey),
        body.a===undefined?clip.a:body.a,
        Object.prototype.hasOwnProperty.call(body,'b')?body.b:clip.b));
    }
    if(body.color!==undefined)patch.color=validClipColor(body.color);
    if(body.favorite!==undefined) {
      if(typeof body.favorite!=='boolean')throw new Error('收藏状态无效');
      patch.favorite=body.favorite;
    }
    const edited={...clip,...patch,updatedAt:new Date().toISOString()};
    jfCatalogPatch([[clips,index,edited]]);
    return publicClip(edited);
  }
  throw new Error('未知标注操作');
}
