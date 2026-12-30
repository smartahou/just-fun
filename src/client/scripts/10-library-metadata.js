

const VIDEO_VIEW_PREF = 'justfun-video-view-v1';
let videoViewMode = 'cover';
try { videoViewMode = localStorage.getItem(VIDEO_VIEW_PREF) === 'text' ? 'text' : 'cover'; } catch (_) {}
// Expose a native primary action alongside the independent card controls.
function jfMediaOpenButton(item){
  const action=item.kind==='video'?'播放视频':item.kind==='audio'?'播放音频':item.livePhoto?'查看实况照片':'查看图片';
  const name=unifiedMediaName(item);
  return '<button type="button" class="jfMediaOpen" aria-keyshortcuts="ArrowLeft ArrowRight" data-media-action="'+action+'" data-name="'+esc(name)+'"'+
    ' aria-label="'+(mediaSelectMode?'选择':action)+' '+esc(name)+'"'+
    (mediaSelectMode?' aria-pressed="'+mediaSelectedKeys.has(item.key)+'"':'')+
    (item.kind==='audio'&&item.key===activeAudioKey?' aria-current="true"':'')+'></button>';
}
let jfCreatorLinks=new Map();
const jfCreatorHint='选择或输入作者，多位作者用顿号「、」分隔';
let jfCreatorChoices=[];
function jfCreatorEditButton(item){
  const author=String(item.creator||'').trim();
  return `<button class="creatorEditBtn" aria-haspopup="dialog" type="button" data-key="${esc(item.key)}" title="修改作者 · ${jfCreatorHint}" aria-label="修改作者">${studioIcon(author ? 'rename' : 'addCreator')}</button>`;
}
function jfCreatorHome(name){
  const href=jfCreatorLinks.get(name);
  return typeof href==='string'&&/^https?:\/\//i.test(href)?href:'';
}
function jfCreatorAnchor(name,css){
  const href=jfCreatorHome(name);
  if(!href)return '';
  const label=esc('访问 '+name+' 的主页');
  return '<a class="'+css+'" href="'+esc(href)+'" target="_blank" rel="noopener noreferrer" title="'+label+'" aria-label="'+label+'">↗</a>';
}
function jfCreatorMarkup(item,textMode=false){
  const credit=String(item.creator||'').trim();
  const names=jfCreatorNames(credit), label=names.join('、');
  const title=esc((label?label+' · ':'')+'双击修改作者，'+jfCreatorHint);
  let html='<span class="creatorText" data-key="'+esc(item.key)+'" title="'+title+'">'+esc(label)+'</span>';
  if(!names.length)return html;
  const multi=names.length>1;
  if(!multi)html+=jfCreatorAnchor(label,'creatorLinkBtn');
  if(!textMode||multi){
    const action=multi?'作者主页 · '+names.length+' 人':'编辑 '+esc(label)+' 的主页';
    html+='<button class="creatorLinkBtn creatorLinkCardEdit" type="button" data-creator="'+esc(multi?credit:label)+'" '+
      (multi?'aria-haspopup="dialog" ':'')+'title="'+action+'" aria-label="'+action+'">'+studioIcon('link')+'</button>';
  }
  return html;
}

function jfOpenCreatorLinks(opener){
  const credit=opener.dataset.creator;
  const key=opener.closest('[data-media-key]')?.dataset.mediaKey;
  const names=jfCreatorNames(credit);
  if(names.length===1)return editCreatorLink(names[0]);
  if(!names.length)return;
  const {d,body}=jfPrefDialog('作者主页');
  d.classList.add('jfCreatorHomes');
  const close=d.querySelector('header button');
  close.setAttribute('aria-label','关闭');
  close.title='关闭';
  close.textContent='×';
  // A saved link can replace the card. Focus the tile first if its hover
  // controls went back to display:none while the dialog was open.
  d.addEventListener('close',()=>{
    const tile=key&&document.querySelector('#grid [data-media-key="'+CSS.escape(key)+'"]');
    const trigger=tile?.querySelector('.creatorLinkCardEdit');
    if(!trigger||document.activeElement===trigger)return;
    if(!trigger.offsetWidth)tile.focus({preventScroll:true});
    trigger.focus({preventScroll:true});
  });
  for(const name of names){
    const row=document.createElement('div');
    const label=document.createElement('span');
    label.textContent=name;
    const edit=jfPrefButton('',async()=>{
      edit.disabled=true;
      try{await editCreatorLink(name);sync();}
      finally{edit.disabled=false;edit.focus({preventScroll:true});}
    });
    edit.title='编辑 '+name+' 的主页';
    edit.setAttribute('aria-label',edit.title);
    edit.innerHTML=studioIcon('rename');
    function sync(){
      row.replaceChildren(label,edit);
      label.insertAdjacentHTML('afterend',jfCreatorAnchor(name,'jfCreatorVisit'));
    }
    sync();
    body.append(row);
  }
  // An old link for the group is not an individual's homepage.
  if(jfCreatorHome(credit)){
    const group=document.createElement('div');
    group.innerHTML='<span>'+esc(credit)+'</span>'+jfCreatorAnchor(credit,'jfCreatorVisit');
    body.append(group);
  }
}

function videoTextCard(item){
  const key=esc(item.key), title=esc(item.displayName || item.title || '未命名');
  const author=String(item.creator||'').trim();
  const meta=[item.durationText, item.sizeText].filter(Boolean).map(esc).join(' <span class="metaSep">·</span> ');
  return '<article class="card mediaTile videoTextTile'+(mediaSelectedKeys.has(item.key)?' unifiedSelected':'')+'" data-key="'+key+'" data-media-key="'+key+'" data-favorite="'+(item.favorite?'true':'false')+'" tabindex="-1" title="双击卡片播放">'+jfMediaOpenButton(item)+
    '<button type="button" class="mediaTileCheck" data-media-select="'+key+'" aria-label="选择视频">✓</button>'+
    '<div class="videoTextContent">'+
      '<div class="videoTextHeading"><span class="titleText" data-key="'+key+'" title="'+title+'">'+title+'</span>'+jfPrefRankMarkup('video',item)+jfCreatorEditButton(item)+'<button type="button" class="unifiedMore" aria-haspopup="menu" aria-expanded="false" data-media-more="'+key+'" aria-label="更多文件操作">'+studioIcon('more')+'</button></div>'+
      (author?'<div class="videoTextAuthor">'+jfCreatorMarkup(item,true)+'</div>':'')+
      '<div class="videoTextMeta">'+meta+'</div>'+
      '<div class="videoTextFoot">'+jfRatingMarkup(item)+
      '<button type="button" class="iconBtn jfCardTagEdit" data-jf-edit-tags="'+key+'" title="编辑标签" aria-label="编辑标签">'+jfPrefTagIcon()+'</button>'+
      '<button type="button" class="iconBtn multiBtn videoTextMulti" data-key="'+key+'" title="多开视频" aria-label="多开视频">'+studioIcon('multi')+'</button></div>'+
    '</div></article>';
}
function card(item, slot) {
  if(videoViewMode==='text') return videoTextCard(item);

  const ratio = jfVideoCoverRatio(item);
  const orientation = ratio >= 1 ? 'landscape' : 'portrait';
  const coverLoad = slot?.visible ? 'loading="eager" fetchpriority="high"' : 'loading="lazy"';
  // A fast jump may already have a real image in flight for this slot.
  const cover = !item.cover ? '<div class="empty">暂无封面</div>' : slot?.started ? '' :
    '<img class="cover" alt="" data-jf-pending ' + coverLoad + ' decoding="async" src="' + esc(item.cover) + '">';
  return `
  <article class="card mediaTile jfCoverTile${mediaSelectedKeys.has(item.key) ? ' unifiedSelected' : ''}" data-key="${esc(item.key)}" tabindex="-1" data-media-key="${esc(item.key)}" data-orientation="${orientation}" style="${slot ? '--jf-slot-w:'+slot.width+'px;' : ''}--jf-video-ratio:${ratio}" data-favorite="${item.favorite ? 'true' : 'false'}">
    ${jfMediaOpenButton(item)}
    <button type="button" class="mediaTileCheck" data-media-select="${esc(item.key)}" aria-label="选择媒体">✓</button>
    ${jfPrefRankMarkup('video',item)}
    <div class="coverWrap" data-feed-key="${esc(item.key)}">
      ${cover}
      <div class="badges">
        ${item.durationText ? '<span class="badge">' + esc(item.durationText) + '</span>' : ''}
        ${item.resolution ? '<span class="badge">' + esc(item.resolution) + '</span>' : ''}
      </div>
      <div class="jfCoverInfo">
        <div class="jfCoverDetails">
          <div class="creatorRow">${jfCreatorMarkup(item)}</div>
          ${Array.isArray(item.tags) ? item.tags.map(t=>`<button type="button" class="jfTagChip" data-jf-tag="${esc(t)}" title="搜索标签：${esc(t)}">${esc(t)}</button>`).join('') : ''}
        </div>
        <span class="titleText" data-key="${esc(item.key)}" title="双击修改名称">${esc(item.displayName || item.title || '未命名')}</span>
        <div class="actions">
          ${jfRatingMarkup(item)}
          <div class="iconActions">
            ${jfCreatorEditButton(item)}
            <button type="button" class="iconBtn jfCardTagEdit" data-jf-edit-tags="${esc(item.key)}" title="编辑标签" aria-label="编辑标签">${jfPrefTagIcon()}</button>
            <button class="iconBtn multiBtn" type="button" data-key="${esc(item.key)}" title="多开" aria-label="多开">${studioIcon('multi')}</button>
            <button type="button" class="unifiedMore" aria-haspopup="menu" aria-expanded="false" data-media-more="${esc(item.key)}" title="更多文件操作" aria-label="更多文件操作">${studioIcon('more')}</button>
            <button class="iconBtn deleteBtn" type="button" data-key="${esc(item.key)}" title="删除媒体" aria-label="删除媒体">${studioIcon('delete')}</button>
          </div>
        </div>
      </div>
    </div>
  </article>`;
}

async function renameCreatorEverywhere(
  oldName
) {
  const from =
    String(oldName || '').trim();

  if (!from) {
    return;
  }

  const entered =
    prompt(
      '统一修改作者名\n将「' +
      from +
      '」修改为：',
      from
    );

  if (entered === null) {
    return;
  }

  const to =
    String(entered).trim();

  if (!to) {
    alert('作者名不能为空');
    return;
  }

  if (to === from) {
    return;
  }

  try {
    const response =
      await fetch(
        '/api/update-creator-bulk',
        {
          method:'POST',
          headers:{
            'Content-Type':
              'application/json'
          },
          body:
            JSON.stringify({
              from,
              to
            })
        }
      );

    const data =
      await response.json();

    if (
      !response.ok ||
      !data.ok
    ) {
      throw new Error(
        data.error ||
        '统一修改失败'
      );
    }

    for(const item of allItems){
      if(item.creator)item.creator=jfRenameCreator(item,from,to);
    }
    if(jfCreatorLinks.has(from)&&!jfCreatorLinks.has(to))jfCreatorLinks.set(to,jfCreatorLinks.get(from));
    jfCreatorLinks.delete(from);
    if(selectedCreator===from)selectedCreator=to;

    renderCreatorTags();
    render();
  } catch (error) {
    alert(
      error.message ||
      '统一修改失败'
    );
  }
}

function normalizeCreatorLink(value) {
  let link = String(value || '').trim();
  if (!link) return '';
  const lower = link.toLowerCase();
  if (!lower.startsWith('http://') && !lower.startsWith('https://')) {
    link = 'https://' + link;
  }
  try {
    const parsed = new URL(link);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
    return parsed.href;
  } catch {
    return '';
  }
}

async function editCreatorLink(creatorName) {
  const creator = String(creatorName || '').trim();
  if (!creator) {
    alert('请先设置作者名');
    return;
  }

  const entered = prompt('「'+creator+'」的主页，留空可删除', jfCreatorHome(creator));
  if (entered === null) return;

  const raw = String(entered).trim();
  const link = normalizeCreatorLink(raw);
  if (raw && !link) {
    alert('链接格式无效，请输入 http:// 或 https:// 链接');
    return;
  }

  try {
    const response = await fetch('/api/update-creator-link', {
      method:'POST',
      headers:{'Content-Type':'application/json'},
      body:JSON.stringify({ creator, link })
    });
    const data = await response.json();
    if (!response.ok || !data.ok) throw new Error(data.error || '保存失败');

    if(link)jfCreatorLinks.set(creator,link);
    else jfCreatorLinks.delete(creator);
    renderCreatorTags();
    render();
  } catch (error) {
    alert(error.message || '保存失败');
  }
}

function renderCreatorTags() {
  const counts = new Map();

  let total=0;
  for(const item of allItems){
    if(item.kind!=='video')continue;
    total++;
    for(const name of jfCreatorNames(item.creator))counts.set(name,(counts.get(name)||0)+1);
  }

  if (
    selectedCreator &&
    !counts.has(selectedCreator)
  ) {
    selectedCreator = '';
  }

  const creators =
    [...counts.entries()]
      .sort(
        (a,b) =>
          b[1] - a[1] ||
          a[0].localeCompare(b[0], 'zh-CN')
      );

  jfCreatorChoices=creators;
  const panel=document.querySelector('#creatorTags');
  const linkIcon=studioIcon('link');
  panel.innerHTML =
    [
      '<button class="creatorTag ' +
        (!selectedCreator ? 'on' : '') +
        '" aria-pressed="'+(!selectedCreator)+'" data-creator="">全部 ' +
        total +
        '</button>',
      ...creators.map(
        ([name,count]) =>
          '<span class="creatorTagGroup">' +
            '<button class="creatorTag ' +
            (selectedCreator === name ? 'on' : '') +
            '" aria-pressed="'+(selectedCreator===name)+'" data-creator="' +
            esc(name) +
            '" title="' +
            esc(name) +
            ' · ' +
            count +
            ' 个作品">' +
            esc(name) +
            ' ' +
            count +
            '</button>' +
            '<button class="creatorRename" type="button" data-creator="' +
            esc(name) +
            '" title="统一修改该作者名" aria-label="统一修改 ' +
            esc(name) +
            ' 的作者名">✎</button>' +
            jfCreatorAnchor(name,'creatorLinkEdit') +
            '<button class="creatorLinkEdit" type="button" data-creator-link-edit="' + esc(name) + '" title="编辑作者主页" aria-label="编辑 '+esc(name)+' 的主页">'+linkIcon+'</button>' +
          '</span>'
      )
    ].join('');

  panel.onclick=event=>{
    const button=event.target.closest('button');
    if(!button)return;
    if(button.matches('.creatorRename'))return renameCreatorEverywhere(button.dataset.creator);
    if(button.hasAttribute('data-creator-link-edit'))return editCreatorLink(button.dataset.creatorLinkEdit);
    if(!button.matches('.creatorTag'))return;
    const previous=panel.querySelector('.creatorTag.on');
    previous?.classList.remove('on');
    previous?.setAttribute('aria-pressed','false');
    selectedCreator=button.dataset.creator;
    button.classList.add('on');
    button.setAttribute('aria-pressed','true');
    render();
  };

  const creatorToggleEl =
    document.querySelector('#creatorToggle');

  creatorToggleEl.title =
    '创作者' +
    (creators.length
      ? ' · ' + creators.length + ' 人'
      : '');

  creatorToggleEl.setAttribute(
    'aria-label',
    creatorToggleEl.title
  );

  creatorToggleEl.classList.toggle(
    'open',
    creatorOpen
  );
}

// 素材区：目录显示原名；实际目录/文件仍然是 hash。
function folderDisplayName(relativeDir) {
  if (relativeDir === 'root') return '原媒体目录';
  if (relativeDir === 'data') return 'data';
  if (relativeDir === 'source') return '子目录';
  if (relativeDir === 'data/1001') return '截图与精选帧';
  if (relativeDir === 'data/1002') return '提取的音轨';
  const folder = allFolders.find(x=>x.relativeDir===relativeDir);
  return folder ? folder.originalName : relativeDir;
}

function audioDisplayName(item) {
  return item.displayName || item.originalName || item.title || '未命名音频';
}
function unifiedMediaName(item) {
  if (!item) return '';
  if (item.displayName) return item.displayName;
  if (item.kind === 'video') {
    const base=item.title || item.originalName || '未命名视频';
    const ext=item.originalExt || '';
    return base + (ext && !base.toLowerCase().endsWith(ext.toLowerCase()) ? ext : '');
  }
  return item.originalName || item.title || '未命名素材';
}
function naturalFileOrder(a,b) {
  const an = unifiedMediaName(a);
  const bn = unifiedMediaName(b);
  const diff = filenameCollator.compare(an,bn);
  return (fileSortAscending ? 1 : -1) * (diff || a.key.localeCompare(b.key));
}

// 单曲循环默认开启；A-B 循环优先于整曲循环。用户可逐条设置 A/B。
const AUDIO_LOOP_STORAGE_KEY = 'douyin-audio-single-loop';
