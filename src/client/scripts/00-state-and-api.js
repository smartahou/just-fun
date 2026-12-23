
// 工作台级快捷键；不劫持播放器、弹窗中的方向键或媒体按键。
document.addEventListener('keydown', event => {
  const target=event.target;
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase()==='k') {
    if (document.querySelector('.feedOverlay.open, .assetView.open, .shotStudioBack, .clipShelfBack:not([hidden])')) return;
    event.preventDefault(); document.querySelector('#search').focus(); document.querySelector('#search').select();
  } else if (event.key==='/' && !event.ctrlKey && !event.metaKey && !event.altKey &&
    !target.closest('input, textarea, select, [contenteditable="true"]') &&
    !document.querySelector('.feedOverlay.open, .assetView.open, .shotStudioBack, .clipShelfBack:not([hidden])')) {
    event.preventDefault(); document.querySelector('#search').focus();
  }
});
let allItems = [];
let allFolders = [];
// 媒体目录导航：首次进入视频默认「原媒体目录」；保留每类媒体上次浏览位置。
// 仅保存界面偏好，不写入媒体库 data.json，也不影响 hash 文件名。
const MEDIA_FOLDER_DEFAULTS = {video:'root', image:'all', audio:'all'};
function safeMediaFolderValue(value) {
  if (value === 'root' || value === 'all' || value === 'data') return value;
  // Virtual work/study folders have real Unicode names. Validate against the
  // server-provided tree rather than the restricted data/ Hash grammar.
  if (typeof value === 'string' && (value === 'source' || value.startsWith('source/')))
    return allFolders.some(x=>x.relativeDir===value && x.readOnly===true) ? value : null;
  return typeof value === 'string' && value.startsWith('data/') && value.slice(5).split('/').every(part => /^(?:[a-f0-9]{32}|1001|1002)$/i.test(part)) ? value : null;
}
// Folder choice and active media tab are transient UI state, never remembered across reloads.
try { localStorage.removeItem('douyin-media-folders-v1'); sessionStorage.removeItem('douyin-media-current-tab-v1'); } catch (_) {}
const mediaFolderPositions = {...MEDIA_FOLDER_DEFAULTS};
let libraryMode = 'video';
let activeFolder = MEDIA_FOLDER_DEFAULTS.video;
function mediaFolderExists(dir) {
  return dir === 'all' || dir === 'root' || dir === 'data' ||
    dir === 'data/1001' || dir === 'data/1002' ||
    allFolders.some(folder => folder.relativeDir === dir);
}
function rememberMediaFolder(dir) {
  const value = safeMediaFolderValue(dir);
  if (!value || !mediaFolderExists(value)) return false;
  activeFolder = value;
  mediaFolderPositions[libraryMode] = value;
  return true;
}
function ensureMediaFolderExists() {
  if (mediaFolderExists(activeFolder)) return;
  rememberMediaFolder(MEDIA_FOLDER_DEFAULTS[libraryMode]);
}
function changeMediaCategory(kind) {
  if (!Object.hasOwn(MEDIA_FOLDER_DEFAULTS, kind)) return;
  const switching = kind !== libraryMode;
  libraryMode = kind;
  // 切回任意媒体页都继续上次使用的目录；首次进入仍使用默认值。
  const destination = mediaFolderPositions[kind] || MEDIA_FOLDER_DEFAULTS[kind];
  if (switching) {
    if (!rememberMediaFolder(destination)) rememberMediaFolder(MEDIA_FOLDER_DEFAULTS[kind]);
  } else {
    ensureMediaFolderExists();
  }
}
// Each media tab has its own *session-only* browsing context. Do not persist
// search terms, selections or scroll positions to disk / localStorage.
const jfMediaTabSessions = Object.create(null);
let jfMediaTabRestoreToken = 0;
function jfSaveMediaTabSession(kind=libraryMode) {
  if (!Object.hasOwn(MEDIA_FOLDER_DEFAULTS,kind)) return;
  jfMediaTabSessions[kind] = {
    scrollY: Math.max(0,window.scrollY),
    search: document.getElementById('search').value,
    folder: activeFolder,
    favoriteOnly: unifiedFavoriteOnly,
    sortMode, sortDirection, fileSortAscending,
    selectedCreator, creatorOpen,
    selecting: mediaSelectMode,
    selectedKeys: [...mediaSelectedKeys],
    lastSelectedKey: unifiedLastSelectedKey
  };
}
function jfLoadMediaTabSession(kind) {
  const state=jfMediaTabSessions[kind];
  document.getElementById('search').value=state?.search || '';
  unifiedFavoriteOnly=state?.favoriteOnly || false;
  sortMode=state?.sortMode || 'rating';
  sortDirection=state?.sortDirection || 'desc';
  fileSortAscending=state?.fileSortAscending ?? true;
  selectedCreator=state?.selectedCreator || '';
  creatorOpen=state?.creatorOpen || false;
  document.getElementById('creatorPanel').classList.toggle('collapsed',!creatorOpen);
  mediaSelectMode=state?.selecting || false;
  photoSelectMode=mediaSelectMode && kind==='image';
  mediaSelectedKeys.clear();
  const available=new Set(allItems.filter(item=>item.kind===kind).map(item=>item.key));
  for(const key of state?.selectedKeys || [])if(available.has(key))mediaSelectedKeys.add(key);
  unifiedLastSelectedKey=available.has(state?.lastSelectedKey)?state.lastSelectedKey:null;
  // Folder selection must be validated against the currently indexed library.
  if(state?.folder)rememberMediaFolder(state.folder);
  ensureMediaFolderExists();
  updateSortButtons();
  if(kind==='video')renderCreatorTags();
}
function jfRestoreMediaTabScroll(kind) {
  const token=++jfMediaTabRestoreToken;
  const target=Math.max(0,jfMediaTabSessions[kind]?.scrollY || 0);
  const apply=()=>{
    if(token!==jfMediaTabRestoreToken || libraryMode!==kind || document.body.classList.contains('jfBooksMode'))return;
    window.scrollTo(0,target);
    if(kind==='video' && jfCoverVirtualState)jfPaintVideoWindow(true);
  };
  apply();
  // A second pass follows CSS layout / virtual cover mounting; stale restores
  // are cancelled by the token when users switch tabs again immediately.
  requestAnimationFrame(apply);
}

let fileSortAscending = true;
const filenameCollator = new Intl.Collator('zh-CN', {numeric:true, sensitivity:'base'});
let imageViewerList = [];
let imageViewerIndex = 0;
let photoSelectMode = false;
let photoSelectedKeys = new Set();
let mediaSelectMode = false;
let unifiedFavoriteOnly = false;
const mediaSelectedKeys = photoSelectedKeys;
let unifiedRenameKey = null;
let unifiedLastSelectedKey = null;
let unifiedSuppressClickUntil = 0;
let unifiedToastTimer = null;
let photoOriginalRatio = false;
let photoObserver = null;
let photoTileSize = (typeof window !== 'undefined' && window.matchMedia('(max-width:700px)').matches) ? 105 : 150;
let photoViewerZoomed = false;
let photoViewerTouchStart = null;
let photoViewerScale=1, photoViewerPanX=0, photoViewerPanY=0;
// User-adjustable viewer response: high-resolution trackpads still scale continuously.
// The default is visibly faster than the old ~12.5% per 100px notch.
let jfPhotoZoomSpeed=1.6;
try{
  const stored=Number(localStorage.getItem('jf-photo-zoom-speed'));
  if(Number.isFinite(stored)&&stored>=0.6&&stored<=3.5)jfPhotoZoomSpeed=stored;
}catch{}
function jfPhotoSetZoomSpeed(next){
  jfPhotoZoomSpeed=Math.max(.6,Math.min(3.5,Math.round(Number(next)*10)/10));
  const control=document.getElementById('photoZoomSpeedRange');
  const output=document.getElementById('photoZoomSpeedValue');
  if(control)control.value=String(jfPhotoZoomSpeed);
  if(output)output.textContent=jfPhotoZoomSpeed.toFixed(1)+'×';
  try{localStorage.setItem('jf-photo-zoom-speed',String(jfPhotoZoomSpeed));}catch{}
}
function jfPhotoWheelFactor(deltaY,deltaMode=0){
  const unit=deltaMode===1?16:deltaMode===2?window.innerHeight:1;
  const pixels=Math.max(-120,Math.min(120,Number(deltaY||0)*unit));
  return Math.exp(-pixels*.00118*jfPhotoZoomSpeed);
}
// 静态图片与实况视频共享同一套相机缩放坐标与平移变换。
function applyPhotoTransform(){
  const surface=document.querySelector('#assetView .photoImageSurface');
  if(!surface)return;
  const transform='translate3d('+photoViewerPanX+'px,'+photoViewerPanY+'px,0) scale('+photoViewerScale+')';
  for(const media of [document.getElementById('assetViewImg'),surface.querySelector('.jfLivePhotoVideo')]){
    if(media){media.style.transform=transform;media.style.cursor=photoViewerScale>1?'grab':'zoom-in';}
  }
  surface.style.cursor=photoViewerScale>1?'grab':'zoom-in';
  photoViewerZoomed=photoViewerScale>1;
}
function setPhotoScale(scale,cx,cy){
  const surface=document.querySelector('.photoImageSurface');if(!surface)return;
  const rect=surface.getBoundingClientRect();
  const centerX=rect.left+rect.width/2,centerY=rect.top+rect.height/2;
  const newScale=Math.min(8,Math.max(1,scale));
  const factor=newScale/photoViewerScale;
  if(newScale===1){photoViewerPanX=0;photoViewerPanY=0;}
  else if(Number.isFinite(cx)&&Number.isFinite(cy)){
    photoViewerPanX=(cx-centerX)-(cx-centerX-photoViewerPanX)*factor;
    photoViewerPanY=(cy-centerY)-(cy-centerY-photoViewerPanY)*factor;
  }
  photoViewerScale=newScale;applyPhotoTransform();
}

let selectedCreator = '';
let creatorOpen = false;
const jfPrefSort = {video:true, image:true, books:true};
let sortMode = 'rating';
let sortDirection = 'desc';
let lastStamp = '';


// VOLUME_PREF_START
// 全局视频音量偏好：默认 10%。用户在任意视频上调整后，
// 会持久化到浏览器本地，并立即同步到当前页面的其他视频。
// 只记音量值，不记 muted 状态，避免误点静音后永久静音。
const DEFAULT_VIDEO_VOLUME = 0.10;
const VIDEO_VOLUME_STORAGE_KEY = 'douyin-video-volume';

function normalizeRememberedVolume(value) {
  const number = Number(value);

  if (!Number.isFinite(number)) {
    return DEFAULT_VIDEO_VOLUME;
  }

  return Math.max(
    0,
    Math.min(1, number)
  );
}

function readRememberedVolume() {
  try {
    const raw =
      localStorage.getItem(
        VIDEO_VOLUME_STORAGE_KEY
      );

    if (
      raw === null ||
      raw === ''
    ) {
      return DEFAULT_VIDEO_VOLUME;
    }

    return normalizeRememberedVolume(
      raw
    );
  } catch {
    return DEFAULT_VIDEO_VOLUME;
  }
}

let rememberedVideoVolume =
  readRememberedVolume();

function saveRememberedVolume(value) {
  rememberedVideoVolume =
    normalizeRememberedVolume(
      value
    );

  try {
    localStorage.setItem(
      VIDEO_VOLUME_STORAGE_KEY,
      String(rememberedVideoVolume)
    );
  } catch {}

  return rememberedVideoVolume;
}

function applyRememberedVolume(video) {
  if (!video) {
    return;
  }

  const current =
    Number(video.volume);

  if (
    !Number.isFinite(current) ||
    Math.abs(
      current -
      rememberedVideoVolume
    ) > 0.0001
  ) {
    try {
      video.volume =
        rememberedVideoVolume;
    } catch {}
  }
}

function hasIndependentVolume(video) {
  return Boolean(
    video &&
    video.dataset &&
    video.dataset.independentVolume === '1'
  );
}

function syncRememberedVolume(
  sourceVideo
) {
  document
    .querySelectorAll('video')
    .forEach(
      video => {
        if (
          video !== sourceVideo &&
          !hasIndependentVolume(video)
        ) {
          applyRememberedVolume(
            video
          );
        }
      }
    );
}

function installRememberedVolume(video) {
  if (!video) {
    return;
  }

  // 每次视频重新进入使用状态时，都重新套用当前全局音量。
  applyRememberedVolume(video);

  if (
    video.dataset.volumeMemoryInstalled ===
      '1'
  ) {
    return;
  }

  video.dataset.volumeMemoryInstalled =
    '1';

  video.addEventListener(
    'volumechange',
    () => {
      // 多开窗口使用独立音量：只改变当前 video，
      // 不覆盖全局记忆，也不影响其他普通/多开视频。
      if (
        hasIndependentVolume(
          video
        )
      ) {
        return;
      }

      const next =
        normalizeRememberedVolume(
          video.volume
        );

      // 我们给其他普通视频同步音量时也会触发 volumechange。
      // 值已经一致就直接退出，避免事件互相递归。
      if (
        Math.abs(
          next -
          rememberedVideoVolume
        ) <= 0.0001
      ) {
        return;
      }

      saveRememberedVolume(
        next
      );

      syncRememberedVolume(
        video
      );
    }
  );
}
// VOLUME_PREF_END

const esc = value =>
  String(value ?? '')
    .replaceAll('&','&amp;')
    .replaceAll('<','&lt;')
    .replaceAll('>','&gt;')
    .replaceAll('"','&quot;');

function formatTime(sec) {
  sec = Number(sec);

  if (!Number.isFinite(sec)) {
    return '';
  }

  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = Math.floor(sec % 60);

  return h
    ? h + ':' + String(m).padStart(2,'0') + ':' + String(s).padStart(2,'0')
    : m + ':' + String(s).padStart(2,'0');
}

function feedRatingMarkup(item) {
  const rating =
    Number(item.rating || 0);

  const stars =
    [1,2,3,4,5]
      .map(n => {
        const fill =
          Math.max(
            0,
            Math.min(
              100,
              (rating - (n - 1)) * 100
            )
          );

        return (
          '<button class="ratingStar" type="button" aria-label="评分 ' + n + '">' +
            '<span class="ratingStarBase">★</span>' +
            '<span class="ratingStarFill" style="width:' + fill + '%">★</span>' +
          '</button>'
        );
      })
      .join('');

  return (
    '<div class="stars feedRating" data-key="' +
      esc(item.key) +
      '" data-rating="' +
      rating +
      '" title="拖动或点击评分">' +
      stars +
      '<span class="ratingValue">' +
        rating.toFixed(1) +
      '</span>' +
    '</div>'
  );
}

// 仅生成新视频，不改动原视频或缓存里的原有记录。
const portraitPendingKeys = new Set();

// 水平取景范围用 0..1 表示：0=最左，0.5=正中，1=最右。
// 在 Canvas 中持续绘制源视频帧，所见即所得地选择整个视频的固定裁剪位置。
function choosePortraitCrop(item, previewTime) {
  return new Promise(resolve => {
    let finished = false;
    let cropX = 0.5;
    let previewReady = false;
    let imageWidth = 1;
    let imageHeight = 1;
    let cropWidth = 1;
    let cropHeight = 1;
    let dragging = false;
    let grabDelta = 0;
    let frameHandle = null;
    let frameHandleKind = '';
    let initializedGeometry = false;
    let motionMode='fixed',motionTrack=[],motionTarget=null,motionLastTime=-1,motionRecording=false,tracking=null,selectTarget=false,targetStart=null;
    let smoothTrack=null,lastSample=-Infinity,manualLive=false,dragRect=null,travelPixels=0,cropRatio=1,lastPaintX=NaN,lastMotionLabel='',lastManualTime=-1;
    let visionWorker=null,visionReady=false,visionInit=null,visionEpoch=0,visionRequest=0,visionPending=null;
    let autoInterpolation='smooth',autoIncomplete=false,visionLoss=null,visionHoldFrom=null;

    const backdrop = document.createElement('div');
    backdrop.className = 'portraitDialogBack';
    backdrop.setAttribute('role', 'dialog');
    backdrop.setAttribute('aria-modal', 'true');
    backdrop.setAttribute('aria-label', '选择竖屏裁剪范围');
    backdrop.innerHTML =
      '<div class="portraitDialog">' +
        '<div class="portraitDialogTop"><div>' +
          '<h3>选择 9:16 竖屏画面</h3>' +
          '<p>移动白框选择保留的画面，视频不拉伸。</p>' +
        '</div><button class="portraitClose" type="button" aria-label="关闭">×</button></div>' +
        '<div class="portraitMotionBar" role="group" aria-label="取景模式"><button type="button" data-motion="fixed" aria-pressed="true">固定画面</button><button type="button" data-motion="manual" aria-pressed="false">手动跟随</button><button type="button" data-motion="track" aria-pressed="false">自动跟踪</button><button type="button" class="portraitPickTarget" hidden>重新选人</button><button type="button" class="portraitKeepPosition" hidden>保持最后取景</button><button type="button" class="portraitResetMotion" hidden>重来</button><span class="portraitMotionInfo"></span></div>' +
        '<div class="portraitStage"><div class="portraitFrame">' +
          '<canvas aria-label="动态视频裁剪预览"></canvas>' +
          '<div class="portraitMask portraitMaskLeft"></div><div class="portraitMask portraitMaskRight"></div><div class="portraitSelection"></div><div class="portraitTrackingBox" hidden></div>' +
        '</div></div>' +
        '<div class="portraitPlayerBar">' +
          '<button class="portraitPlayback" type="button" disabled>▶ 播放</button>' +
          '<input class="portraitTimeline" type="range" min="0" max="100" step="0.05" value="0" disabled aria-label="视频播放进度">' +
          '<span class="portraitClock">0:00 / 0:00</span>' +
          '<button class="portraitSound" type="button" aria-label="开启预览声音" title="开启预览声音">静音</button>' +
        '</div>' +
        '<div class="portraitScaleBox"><label for="portraitHorizontal">水平取景</label>' +
          '<input id="portraitHorizontal" type="range" min="0" max="100" step="0.1" value="50" disabled aria-label="水平裁剪位置">' +
          '<span class="portraitCropValue">50%</span></div>' +
        '<div class="portraitDialogBottom"><span class="portraitDialogHelp">正在加载视频预览…</span>' +
          '<div class="portraitDialogActions"><button class="portraitCancel" type="button">取消</button>' +
          '<button class="portraitSubmit" type="button" disabled>生成竖屏视频</button></div></div>' +
      '</div>';
    document.body.appendChild(backdrop);

    const frame = backdrop.querySelector('.portraitFrame');
    const canvas = backdrop.querySelector('canvas');
    const highlight = backdrop.querySelector('.portraitSelection');
    const maskLeft=backdrop.querySelector('.portraitMaskLeft'),maskRight=backdrop.querySelector('.portraitMaskRight');
    const slider = backdrop.querySelector('#portraitHorizontal');
    const value = backdrop.querySelector('.portraitCropValue');
    const help = backdrop.querySelector('.portraitDialogHelp');
    const submit = backdrop.querySelector('.portraitSubmit');
    const playButton = backdrop.querySelector('.portraitPlayback');
    const timeline = backdrop.querySelector('.portraitTimeline');
    const clock = backdrop.querySelector('.portraitClock');
    const soundButton = backdrop.querySelector('.portraitSound');
    const stage = backdrop.querySelector('.portraitStage');
    const targetBox=backdrop.querySelector('.portraitTrackingBox'),motionInfo=backdrop.querySelector('.portraitMotionInfo'),pick=backdrop.querySelector('.portraitPickTarget'),keep=backdrop.querySelector('.portraitKeepPosition'),reset=backdrop.querySelector('.portraitResetMotion');
    const video = document.createElement('video');
    video.preload = 'auto';
    video.muted = true; // 后台原视频也可能带声音，避免自动播放时突发音量。
    video.playsInline = true;

    function updateBox() {
      if (!previewReady || finished) return;
      const aspect = imageWidth / imageHeight;
      const maxW = Math.min(900, Math.max(1, stage.clientWidth - 16));
      const maxH = Math.max(100, window.innerHeight * 0.48);
      const w = Math.max(1, Math.min(maxW, maxH * aspect));
      const h = w / aspect;
      frame.style.width = w + 'px';
      frame.style.height = h + 'px';
      const percentW = cropWidth / imageWidth * 100;
      const percentH = cropHeight / imageHeight * 100;
      highlight.style.width = percentW + '%';
      highlight.style.height = percentH + '%';
      highlight.style.left = '0';
      highlight.style.top = (100 - percentH) / 2 + '%';
      cropRatio=cropWidth/imageWidth;travelPixels=w*(1-cropRatio);
      // Keep the old vertical mask for an already-narrow source.
      frame.classList.toggle('portraitVerticalCrop',percentH<99.99);
      lastPaintX=NaN;paintCrop();
    }
    function paintCrop(){
      if(!previewReady||finished||cropX===lastPaintX)return;
      lastPaintX=cropX;
      highlight.style.transform='translate3d('+travelPixels*cropX+'px,0,0)';
      maskLeft.style.transform='scaleX('+((1-cropRatio)*cropX)+')';
      maskRight.style.transform='scaleX('+((1-cropRatio)*(1-cropX))+')';
      slider.value=String(cropX*100);
      const label=Math.round(cropX*100)+'%';if(value.textContent!==label)value.textContent=label;
    }
    function motionLabel(label){if(label!==lastMotionLabel){motionInfo.textContent=label;lastMotionLabel=label;}}
    function playbackTrack(){return smoothTrack||(smoothTrack=autoInterpolation==='cinematic'?motionTrack.map(({t,x,v})=>({t,x,v:v||0})):jfPortraitSmoothManual(motionTrack));}

    function setCropX(next) {
      next=Math.max(0,Math.min(1,Number(next)));
      if(!Number.isFinite(next))return;
      if(motionMode==='fixed'){cropX=next;paintCrop();return;}
      if(tracking){stopMotion();targetBox.hidden=true;}
      visionLoss=null;visionHoldFrom=null;keep.hidden=true;
      if(autoInterpolation==='cinematic'){autoInterpolation='monotone';motionTrack=motionTrack.map(({t,x,anchor})=>({t,x,anchor}));smoothTrack=null;}
      const t=video.currentTime;
      if(!manualLive){recordMotion(t,cropX,true,true);lastManualTime=t;lastSample=-Infinity;}
      // Raw mouse coordinates are the live preview. No velocity cap or lag.
      cropX=next;paintCrop();
      if(video.paused){recordMotion(t,cropX,true,true);manualLive=false;motionRecording=false;motionLabel('已调整 · 播放可查看效果');return;}
      manualLive=true;motionRecording=true;motionTarget=null;
      recordMotion(t,cropX);
      motionLabel('正在记录 · 鼠标移开保持画面');
    }
    function recordMotion(time,x,exact=false,anchor=false){
      if(!Number.isFinite(time))return;
      const interval=Math.max(.12,(Number(video.duration)||0)/1200);
      if(!exact&&time-lastSample<interval)return;
      lastSample=time;
      const t=Math.max(0,Math.round(time*1000)/1000);
      const point={t,x:Math.round(Math.min(1,Math.max(0,x))*10000)/10000,...(anchor?{anchor:true}:{})};
      // Replace the section being re-recorded, without destroying later edits.
      if(manualLive&&lastManualTime>=0&&t>lastManualTime)motionTrack=motionTrack.filter(p=>p.t<=lastManualTime||p.t>t);
      if(manualLive)lastManualTime=t;
      let lo=0,hi=motionTrack.length;
      while(lo<hi){const mid=(lo+hi)>>1;if(motionTrack[mid].t<t)lo=mid+1;else hi=mid;}
      if(motionTrack[lo]?.t===t)motionTrack[lo]=point;
      else if(motionTrack.length<1800)motionTrack.splice(lo,0,point);
      else{manualLive=false;motionRecording=false;tracking=null;motionTarget=null;help.textContent='记录已满，请缩短片段或重新录制。';return;}
      smoothTrack=null;
    }
    function endManual(){
      if(!manualLive)return;
      recordMotion(video.currentTime,cropX,true,true);
      manualLive=false;motionRecording=false;motionTarget=null;lastManualTime=-1;
      motionLabel('已记录 · 可拖进度回看');
    }
    function stopMotion(){
      endManual();
      if(motionRecording)recordMotion(video.currentTime,cropX,true,true);
      motionTarget=null;motionRecording=false;motionLastTime=-1;tracking=null;targetBox.hidden=true;
      cancelVisionScan();
      visionEpoch++;
    }
    function armTarget(){
      video.pause();stopMotion();selectTarget=true;targetStart=null;frame.classList.add('portraitPicking');
      help.textContent='框选人物，系统会提前分析后续画面，再自动播放。';
      motionLabel('等待选择目标');
    }
    function setMode(mode,resetTrack=false){
      video.pause();stopMotion();selectTarget=false;targetStart=null;frame.classList.remove('portraitPicking');
      const fresh=motionMode==='fixed'||resetTrack;
      motionMode=mode;
      visionLoss=null;visionHoldFrom=null;keep.hidden=true;
      if(mode!=='track'&&!visionReady)disposeVision();
      if(fresh&&mode!=='fixed'){motionTrack=[{t:0,x:cropX,anchor:true}];smoothTrack=null;autoInterpolation='smooth';autoIncomplete=false;video.currentTime=0;}
      for(const b of backdrop.querySelectorAll('[data-motion]'))b.setAttribute('aria-pressed',String(b.dataset.motion===mode));
      pick.hidden=mode!=='track';reset.hidden=mode==='fixed';targetBox.hidden=true;
      if(mode==='manual'){
        help.textContent='点击播放，鼠标在画面上移动即可跟随；移出画面保持位置。暂停时可拖白框调整。';
        motionLabel('播放后移动鼠标');
      }else if(mode==='track')armTarget();
      else{help.textContent='拖动白框，整段视频使用这个位置。';motionLabel('');}
      paintCrop();
    }
    for(const b of backdrop.querySelectorAll('[data-motion]'))b.onclick=()=>{if(previewReady&&b.dataset.motion!==motionMode)setMode(b.dataset.motion);};
    reset.onclick=()=>setMode(motionMode,true);
    pick.onclick=armTarget;
    function keepLostPosition(play=true){
      if(!visionLoss)return;
      visionLoss=null;autoIncomplete=false;selectTarget=false;targetStart=null;frame.classList.remove('portraitPicking');targetBox.hidden=true;keep.hidden=true;
      motionLabel('保持最后取景 · 可重新选人');
      help.textContent='后续保持最后取景位置。可在任意后续画面重新选人。';
      if(play&&!video.ended)video.play().catch(()=>{});
    }
    keep.onclick=()=>keepLostPosition(true);
    function pointInFrame(event){
      const r=frame.getBoundingClientRect();
      return {x:Math.max(0,Math.min(1,(event.clientX-r.left)/r.width)),y:Math.max(0,Math.min(1,(event.clientY-r.top)/r.height))};
    }
    function showTarget(a,b){
      targetBox.hidden=false;
      targetBox.style.left=Math.min(a.x,b.x)*100+'%';targetBox.style.top=Math.min(a.y,b.y)*100+'%';
      targetBox.style.width=Math.abs(a.x-b.x)*100+'%';targetBox.style.height=Math.abs(a.y-b.y)*100+'%';
    }
    function cancelVisionScan(){
      // Cancel the independent decoder and any pending inference; keep its
      // completed trajectory for review/manual edits.
      const scan=visionScan;
      visionScan=null;
      if(scan){if(!scan.complete&&!finished&&scan.samples.length)rebuildVisionTrack(scan);scan.controller.abort();if(scan.decoder)jfDisposeVideoSource(scan.decoder);}
      if(visionPending){const p=visionPending;visionPending=null;clearTimeout(p.timer);p.reject(Error('已取消'));}
      if(previewReady)submit.disabled=false;
    }
    let visionScan=null;
    function disposeVision(){
      cancelVisionScan();visionEpoch++;
      visionWorker?.terminate();visionWorker=null;visionReady=false;visionInit=null;
    }
    function visionFailure(message){
      if(finished)return;
      disposeVision();stopMotion();video.pause();targetBox.hidden=true;
      help.textContent='自动跟踪不可用：'+message+'。可重新选人或切换手动跟随。';
      motionLabel('跟踪未启动');
    }
    async function ensureVision(){
      if(visionReady)return;
      if(visionInit)return visionInit;
      const promise=(async()=>{
        const response=await fetch('/api/jf-vision/prepare',{method:'POST'});
        const result=await response.json();
        if(!response.ok||!result.ok)throw Error(result.error||'模型准备失败');
        if(finished||motionMode!=='track')throw Error('已取消');
        if(typeof Worker!=='function'||typeof createImageBitmap!=='function')throw Error('浏览器不支持后台视觉识别');
        await new Promise((resolve,reject)=>{
          const w=new Worker('/api/jf-vision/worker.js');visionWorker=w;
          const timer=setTimeout(()=>reject(Error('模型初始化超时')),60000);
          w.onerror=e=>{clearTimeout(timer);if(w!==visionWorker)return;if(visionReady)visionFailure(e.message||'后台识别异常');else reject(Error(e.message||'后台识别启动失败'));};
          w.onmessage=({data:m})=>{
            if(w!==visionWorker)return;
            if(m.type==='ready'){clearTimeout(timer);visionReady=true;resolve();return;}
            if(m.type==='error'){clearTimeout(timer);if(visionReady)visionFailure(m.error);else reject(Error(m.error));return;}
            if(m.type==='result'&&visionPending?.id===m.id){
              const p=visionPending;visionPending=null;clearTimeout(p.timer);p.resolve(m);
            }
          };
          w.postMessage({type:'init'});
        });
      })();
      visionInit=promise;
      try{await promise;}finally{if(visionInit===promise)visionInit=null;}
    }
    function waitVisionMedia(decoder,events,predicate,signal){
      if(signal.aborted)return Promise.reject(Error('已取消'));
      if(predicate())return Promise.resolve();
      return new Promise((resolve,reject)=>{
        const cleanup=()=>{clearTimeout(timer);for(const name of events)decoder.removeEventListener(name,check);decoder.removeEventListener('error',fail);signal.removeEventListener('abort',abort);};
        const done=()=>{cleanup();resolve();},fail=()=>{cleanup();reject(Error('无法读取后续视频帧'));},abort=()=>{cleanup();reject(Error('已取消'));};
        const check=()=>{if(predicate())done();};
        const timer=setTimeout(fail,15000);
        for(const name of events)decoder.addEventListener(name,check);
        decoder.addEventListener('error',fail,{once:true});signal.addEventListener('abort',abort,{once:true});
        check();
      });
    }
    async function visionBitmap(source,rotated){
      const rotation=rotated?0:Number(item.rotation||0),turned=rotation===90||rotation===270;
      const sw=source.videoWidth||source.width,sh=source.videoHeight||source.height;
      const w=Math.min(480,turned?sh:sw),h=Math.max(1,Math.round(w*(turned?sw:sh)/(turned?sh:sw)));
      if(!rotation)return createImageBitmap(source,{resizeWidth:w,resizeHeight:h});
      const c=document.createElement('canvas');c.width=w;c.height=h;
      const ctx=c.getContext('2d');
      if(rotation===90){ctx.translate(w,0);ctx.rotate(Math.PI/2);}
      else if(rotation===180){ctx.translate(w,h);ctx.rotate(Math.PI);}
      else if(rotation===270){ctx.translate(0,h);ctx.rotate(-Math.PI/2);}
      ctx.drawImage(source,0,0,turned?h:w,turned?w:h);
      return createImageBitmap(c);
    }
    async function inferVision(scan,source,t,rotated){
      const bitmap=await visionBitmap(source,rotated);
      if(visionScan!==scan||scan.controller.signal.aborted||!visionWorker){bitmap.close();throw Error('已取消');}
      return new Promise((resolve,reject)=>{
        const id=++visionRequest;
        const timer=setTimeout(()=>{if(visionPending?.id===id){visionPending=null;reject(Error('识别超时'));}},15000);
        visionPending={id,timer,resolve,reject};
        try{visionWorker.postMessage({type:'frame',bitmap,id,t,anchor:scan.box,forcePose:scan.count%4===0},[bitmap]);}
        catch(e){clearTimeout(timer);visionPending=null;bitmap.close();reject(e);}
      });
    }
    function rebuildVisionTrack(scan){
      let planned=jfVisionPlanJerk(scan.samples,cropWidth/imageWidth,Math.max(3,1795-scan.prefix.length));
      if(!planned.length)return;
      if(scan.lost||scan.scanned>planned.at(-1).t+.001)planned=jfVisionHoldTrack(planned,scan.scanned);
      motionTrack=scan.prefix.map(p=>({...p,v:p.v||0})).concat(planned);
      smoothTrack=motionTrack.map(({t,x,v})=>({t,x,v:v||0}));
    }
    function syncVisionPlayback(){
      const scan=visionScan;if(!scan||finished||video.seeking)return;
      if(!scan.complete){
        if(!video.paused)video.pause();
        motionLabel('正在分析 '+Math.min(99,Math.round((scan.scanned-scan.start)/Math.max(.01,scan.duration-scan.start)*100))+'%');
        updatePlayButton();return;
      }
      if(scan.intent&&video.paused&&!video.ended&&!scan.playPending){
        scan.playPending=true;
        video.play().catch(()=>{scan.intent=false;help.textContent='点击播放查看运镜效果。';}).finally(()=>{scan.playPending=false;});
      }
      updatePlayButton();motionLabel('分析完成 · 可回看');
    }
    function acceptVision(scan,m){
      const observation=jfVisionObserve(scan,m.candidates,m.t),choice=observation.choice;
      scan.missingSince=observation.missingSince;
      scan.recentGap=Math.max(m.t-scan.scanned,(scan.recentGap||0)*.72);
      scan.scanned=m.t;scan.count++;
      if(!choice){
        if(observation.lost)return false;
      }else{
        scan.prior=scan.box;scan.box={...choice,t:m.t};scan.lastSeen=m.t;
        scan.samples.push({t:m.t,x:choice.x+choice.w/2,box:choice});
      }
      syncVisionPlayback();return true;
    }
    function pauseForVisionLoss(scan){
      const lostAt=scan.missingSince??scan.scanned;
      scan.lost=true;scan.scanned=scan.lastSeen;
      cancelVisionScan();video.pause();tracking=null;targetBox.hidden=true;
      autoIncomplete=true;visionHoldFrom=motionTrack.at(-1)?.t??scan.lastSeen;
      visionLoss={at:lostAt};keep.hidden=false;
      cropX=motionTrack.at(-1)?.x??cropX;paintCrop();
      video.currentTime=Math.min(Math.max(0,scan.duration-.001),Math.max(0,lostAt));updateProgress();updatePlayButton();
      help.textContent='目标在 '+formatTime(lostAt)+' 附近丢失，已暂停并保留此前运镜。可重新选人，或保持最后取景继续。';
      motionLabel('目标丢失 · 等待选择');
    }
    async function scanVision(scan){
      const signal=scan.controller.signal;
      try{
        const first=await inferVision(scan,canvas,scan.start,true);
        if(visionScan!==scan)return;
        if(!acceptVision(scan,first)){
          cancelVisionScan();tracking=null;targetBox.hidden=true;
          help.textContent='未识别到框选的人物，请重新选人。此前轨迹保留。';
          motionLabel('等待重新选人');keep.hidden=!visionLoss;return;
        }
        visionLoss=null;visionHoldFrom=null;keep.hidden=true;
        const decoder=document.createElement('video');scan.decoder=decoder;
        decoder.muted=true;decoder.playsInline=true;decoder.preload='auto';
        jfSetVideoSource(decoder,item.mediaUrl,item);
        await waitVisionMedia(decoder,['loadedmetadata','loadeddata','canplay'],()=>decoder.readyState>=2,signal);
        for(let t=Math.min(scan.end,scan.start+scan.step);t<=scan.end+.0001;){
          if(signal.aborted||visionScan!==scan)return;
          if(Math.abs(decoder.currentTime-t)>.001)decoder.currentTime=t;
          await waitVisionMedia(decoder,['seeked','loadeddata','canplay'],()=>!decoder.seeking&&decoder.readyState>=2&&Math.abs(decoder.currentTime-t)<.06,signal);
          const result=await inferVision(scan,decoder,t,false);
          if(visionScan!==scan)return;
          if(!acceptVision(scan,result)){
            pauseForVisionLoss(scan);return;
          }
          if(t>=scan.end-.0001)break;
          const slots=scan.budget-scan.count;
          scan.step=jfVisionAdaptiveStep(scan.samples,scan.baseStep,scan.end-t,slots);
          t=Math.min(scan.end,t+scan.step);
          // Yield to the UI even if local decoding and inference are fast.
          await new Promise(resolve=>setTimeout(resolve,0));
        }
        if(visionScan!==scan)return;
        // A missing target at the tail is still a lost target, even if the
        // clip ends before the occlusion grace period expires.
        if(scan.missingSince!=null){pauseForVisionLoss(scan);return;}
        scan.scanned=scan.duration;scan.complete=true;autoIncomplete=false;
        rebuildVisionTrack(scan);submit.disabled=false;
        cropX=jfPortraitXAt(playbackTrack(),video.currentTime,autoInterpolation);paintCrop();
        help.textContent='已提前分析剩余视频，可拖动进度回看或直接生成。';
        syncVisionPlayback();
      }catch(e){if(visionScan===scan&&!signal.aborted)visionFailure(e.message);}
      finally{if(scan.decoder){jfDisposeVideoSource(scan.decoder);scan.decoder=null;}}
    }
    async function selectPatch(a,b){
      if(video.seeking||video.readyState<2){help.textContent='等待画面加载完成后重新选人。';return;}
      const seed={x:Math.min(a.x,b.x),y:Math.min(a.y,b.y),w:Math.abs(a.x-b.x),h:Math.abs(a.y-b.y)};
      if(seed.w<.025||seed.h<.025){targetBox.hidden=true;help.textContent='框选范围太小，请重新选人。';return;}
      video.pause();
      const epoch=++visionEpoch;
      motionLabel('准备视觉模型…');help.textContent='首次需要联网下载模型，之后本地离线识别。';
      submit.disabled=true;
      try{
        await ensureVision();
        if(finished||motionMode!=='track'||epoch!==visionEpoch)return;
        const duration=video.duration,start=video.currentTime;
        if(!Number.isFinite(duration)||duration<=0)throw Error('无法读取视频时长');
        const prefix=jfVisionResumePrefix(motionTrack,start,visionHoldFrom);
        const budget=Math.max(30,Math.min(1750,1790-prefix.length));
        if(prefix.length>1750)throw Error('已有轨迹点太多，请重新录制');
        const scan={seed,box:null,prior:null,samples:[],prefix,start,duration,end:Math.max(start,duration-.06),budget,baseStep:Math.max(.065,(duration-start)/budget),step:Math.max(.10,(duration-start)/Math.max(1,budget-1)),scanned:start,lastSeen:start,missingSince:null,count:0,intent:true,buffering:true,complete:false,controller:new AbortController(),decoder:null};
        visionScan=scan;tracking=scan;autoInterpolation='cinematic';smoothTrack=null;autoIncomplete=true;motionRecording=false;
        help.textContent='正在分析整段后续视频，完成后自动播放平滑运镜；可重新选人或取消。';
        motionLabel('正在提前分析');
        scanVision(scan);
      }catch(e){if(!finished&&epoch===visionEpoch&&motionMode==='track')visionFailure(e.message);}
    }
    function updateMotion(){
      if(motionMode==='fixed'||video.seeking)return;
      const t=video.currentTime;
      if(visionScan){
        if(!visionScan.complete){syncVisionPlayback();return;}
        cropX=jfPortraitXAt(playbackTrack(),t,autoInterpolation);
        // Show detections from the displayed timestamp, not the future decoder.
        const samples=visionScan.samples;
        let lo=0,hi=samples.length-1;
        while(lo<hi){const mid=(lo+hi+1)>>1;if(samples[mid].t<=t)lo=mid;else hi=mid-1;}
        const p=samples[lo];
        if(p&&Math.abs(t-p.t)<=Math.max(.6,visionScan.step*1.5)){const b=p.box;showTarget({x:b.x,y:b.y},{x:b.x+b.w,y:b.y+b.h});}else targetBox.hidden=true;
        syncVisionPlayback();
      }else if(manualLive&&!video.paused){
        recordMotion(t,cropX);
      }else if(!motionRecording)cropX=jfPortraitXAt(playbackTrack(),t,autoInterpolation);
      paintCrop();
    }

    function stopFrames() {
      if (frameHandle === null) return;
      if (frameHandleKind === 'video' && typeof video.cancelVideoFrameCallback === 'function') {
        video.cancelVideoFrameCallback(frameHandle);
      } else if (frameHandleKind === 'raf') {
        window.cancelAnimationFrame(frameHandle);
      }
      frameHandle = null;
    }

    function finish(result) {
      if (finished) return;
      finished = true;
      disposeVision();
      window.removeEventListener('resize', updateBox);
      document.removeEventListener('keydown', onKeyboard, true);
      stopFrames();
      jfDisposeVideoSource(video);
      backdrop.remove();
      resolve(result);
    }

    function onKeyboard(event) {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopImmediatePropagation();
        finish(null);
      } else if (event.code === 'Space' && event.target.tagName !== 'INPUT' && event.target.tagName !== 'BUTTON') {
        event.preventDefault();
        event.stopImmediatePropagation();
        togglePlayback();
      }
    }
    document.addEventListener('keydown', onKeyboard, true);
    window.addEventListener('resize', updateBox);
    backdrop.querySelector('.portraitClose').addEventListener('click', () => finish(null));
    backdrop.querySelector('.portraitCancel').addEventListener('click', () => finish(null));
    backdrop.addEventListener('click', e => { if (e.target === backdrop) finish(null); });
    submit.addEventListener('click', () => {
      if(!previewReady)return;
      if(motionMode==='fixed'){finish(cropX);return;}
      if(visionScan&&!visionScan.complete)return;
      if(autoIncomplete&&motionMode==='track'&&!confirm('后续仍有未分析区间，将保持最后取景位置。仍然生成？'))return;
      if(visionLoss)keepLostPosition(false);
      stopMotion();
      const track=jfPortraitNormalizeTrack(playbackTrack(),autoInterpolation);
      finish({cropX:track[0]?.x??cropX,cropTrack:track,cropInterpolation:autoInterpolation});
    });
    slider.addEventListener('input', () => setCropX(Number(slider.value) / 100));

    // 拖动白框，预览帧仍持续更新，无需暂停视频。
    frame.addEventListener('pointerdown', event => {
      if (!previewReady || cropWidth >= imageWidth - 0.001) return;
      if(selectTarget){targetStart=pointInFrame(event);frame.setPointerCapture(event.pointerId);showTarget(targetStart,targetStart);event.preventDefault();return;}
      if (event.button !== 0 && event.pointerType === 'mouse') return;
      const rect = dragRect=frame.getBoundingClientRect();
      const shownWidth = rect.width * cropWidth / imageWidth;
      const currentLeft = rect.width * (1 - cropWidth / imageWidth) * cropX;
      const pointerX = event.clientX - rect.left;
      grabDelta = pointerX >= currentLeft && pointerX <= currentLeft + shownWidth
        ? pointerX - currentLeft : shownWidth / 2;
      dragging = true;
      frame.setPointerCapture(event.pointerId);
      frame.style.cursor = 'grabbing';
      event.preventDefault();
      const maxLeft = rect.width - shownWidth;
      if (maxLeft > 0) setCropX((pointerX - grabDelta) / maxLeft);
    });
    frame.addEventListener('pointermove', event => {
      if(selectTarget&&targetStart){showTarget(targetStart,pointInFrame(event));return;}
      if(!dragging&&!(motionMode==='manual'&&!video.paused&&event.pointerType==='mouse'))return;
      const rect=dragRect||frame.getBoundingClientRect();
      const shownWidth=rect.width*cropRatio,maxLeft=rect.width-shownWidth;
      const offset=dragging?grabDelta:shownWidth/2;
      if(maxLeft>0)setCropX((event.clientX-rect.left-offset)/maxLeft);
    });
    frame.addEventListener('pointerleave',()=>{if(!dragging)endManual();});
    function stopDrag(){dragging=false;dragRect=null;frame.style.cursor='';endManual();}
    frame.addEventListener('pointerup',event=>{if(selectTarget&&targetStart){const a=targetStart,b=pointInFrame(event);targetStart=null;selectTarget=false;frame.classList.remove('portraitPicking');selectPatch(a,b);}stopDrag();});
    frame.addEventListener('pointercancel', stopDrag);
    frame.addEventListener('lostpointercapture', stopDrag);

    function updateProgress() {
      if (finished) return;
      const duration = Number.isFinite(video.duration) ? video.duration : 0;
      const current = Number.isFinite(video.currentTime) ? video.currentTime : 0;
      timeline.disabled = duration <= 0;
      if (duration > 0) timeline.max = String(duration);
      timeline.value = String(Math.min(duration || 0, current));
      clock.textContent = formatTime(current) + ' / ' + formatTime(duration);
    }

    function updatePlayButton() {
      playButton.textContent = video.paused ? (visionLoss&&!visionScan?'▶ 保持取景继续':video.ended ? '↻ 重播' : visionScan?.intent&&!visionScan.complete?'取消自动播放':'▶ 播放') : 'Ⅱ 暂停';
    }

    function togglePlayback() {
      if (!previewReady) return;
      if(visionLoss&&!visionScan){keepLostPosition(true);return;}
      if(visionScan){
        const scan=visionScan;
        if(!scan.complete){scan.intent=!scan.intent;updatePlayButton();return;}
        if(scan.intent&&!video.ended){scan.intent=false;video.pause();updatePlayButton();}
        else{if(video.ended)video.currentTime=0;scan.intent=true;syncVisionPlayback();}
        return;
      }
      if (video.paused || video.ended) {
        if (video.ended) video.currentTime = 0;
        video.play().catch(() => {
          help.textContent = '浏览器阻止了自动播放，请点击播放或检查视频格式。';
        });
      } else {
        video.pause();
        updatePlayButton();
      }
    }

    playButton.addEventListener('click', togglePlayback);
    timeline.addEventListener('input', () => {
      const duration = Number.isFinite(video.duration) ? video.duration : 0;
      if (duration <= 0) return;
      if(!visionScan)stopMotion();
      else if(!visionScan.complete){video.pause();}
      video.currentTime = Math.min(duration, Math.max(0, Number(timeline.value)));
      updateProgress();
    });
    soundButton.addEventListener('click', () => {
      video.muted = !video.muted;
      soundButton.textContent = video.muted ? '静音' : '有声';
      soundButton.title = video.muted ? '开启预览声音' : '关闭预览声音';
      soundButton.setAttribute('aria-label', soundButton.title);
    });

    // Canvas 负责旋转与叠框：保留原图等比显示，编码端同样先旋转再裁剪。
    function drawVideoFrame() {
      if (finished || video.readyState < 2 || !video.videoWidth || !video.videoHeight) return;
      const rotation = Number(item.rotation || 0);
      const turned = rotation === 90 || rotation === 270;
      const rawW = video.videoWidth;
      const rawH = video.videoHeight;
      const width = turned ? rawH : rawW;
      const height = turned ? rawW : rawH;
      if (!initializedGeometry || width !== imageWidth || height !== imageHeight) {
        imageWidth = width;
        imageHeight = height;
        const downscale = Math.min(1, 960 / width, 720 / height);
        canvas.width = Math.max(1, Math.round(width * downscale));
        canvas.height = Math.max(1, Math.round(height * downscale));
        cropWidth = Math.min(width, height * 9 / 16);
        cropHeight = Math.min(height, width * 16 / 9);
        initializedGeometry = true;
        previewReady = true;
        slider.disabled = cropWidth >= imageWidth - 0.001;
        submit.disabled = false;
        playButton.disabled = false;
        help.textContent = slider.disabled
          ? '该画面宽度已完全保留，无法再左右移动。'
          : '边播放边拖动白框，或暂停、跳进度确认主体始终在白框内。';
        updateBox();
      }
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.save();
      if (rotation === 90) {
        ctx.translate(canvas.width, 0);
        ctx.rotate(Math.PI / 2);
      } else if (rotation === 180) {
        ctx.translate(canvas.width, canvas.height);
        ctx.rotate(Math.PI);
      } else if (rotation === 270) {
        ctx.translate(0, canvas.height);
        ctx.rotate(-Math.PI / 2);
      }
      ctx.drawImage(video, 0, 0,
        turned ? canvas.height : canvas.width,
        turned ? canvas.width : canvas.height);
      ctx.restore();
      updateMotion();
    }

    function scheduleFrames() {
      if (finished || video.paused || video.ended || frameHandle !== null) return;
      if (typeof video.requestVideoFrameCallback === 'function') {
        frameHandleKind = 'video';
        frameHandle = video.requestVideoFrameCallback(() => {
          frameHandle = null;
          drawVideoFrame();
          scheduleFrames();
        });
      } else {
        frameHandleKind = 'raf';
        frameHandle = window.requestAnimationFrame(() => {
          frameHandle = null;
          drawVideoFrame();
          scheduleFrames();
        });
      }
    }

    video.addEventListener('play', () => { updatePlayButton(); scheduleFrames(); });
    video.addEventListener('pause', () => {endManual();stopFrames();updatePlayButton();drawVideoFrame();});
    video.addEventListener('ended', () => { if(visionScan)visionScan.intent=false;else stopMotion();stopFrames(); updatePlayButton(); updateProgress(); });
    video.addEventListener('timeupdate', updateProgress);
    video.addEventListener('seeking',()=>{if(motionMode!=='fixed'&&!visionScan)stopMotion();});
    video.addEventListener('seeked', () => { drawVideoFrame(); updateProgress(); scheduleFrames(); });
    video.addEventListener('error', () => {
      if (finished) return;
      help.textContent = '浏览器无法解码该视频，因此无法动态预览裁剪范围。';
    });
    video.addEventListener('loadedmetadata', updateProgress);
    video.addEventListener('loadeddata', async () => {
      if (finished) return;
      const duration = Number.isFinite(video.duration) ? video.duration : 0;
      const time = Math.max(0, Math.min(Number(previewTime) || 0, Math.max(0, duration - 0.2)));
      if (time > 0.05) {
        try { video.currentTime = time; } catch {}
      }
      drawVideoFrame();
      updateProgress();
      // 静音自动播放避免浏览器拦截；即使原片暂停也可以直接观察动态取景。
      try { await video.play(); }
      catch {
        if (!finished) help.textContent = '点击「播放」开始动态预览。';
      }
    }, {once:true});
    jfSetVideoSource(video,item.mediaUrl,item);
  });
}

// v6.20 - unobtrusive transcoding status, works while POST remains pending.
const jfRunningJobs=new Map();
function jfEnhanceHUDTime(s){
  if(!Number.isFinite(s))return '—';
  const n=Math.max(0,Math.floor(s));return (n>=3600?Math.floor(n/3600)+'时':'')+Math.floor(n%3600/60)+'分'+n%60+'秒';
}
function jfEnhanceHUDCount(n){
  return !Number.isFinite(n)?'—':n>=1e8?(n/1e8).toFixed(2)+' 亿':n>=1e4?(n/1e4).toFixed(1)+' 万':String(n);
}
function jfEnhanceHUDBytes(n){
  return !Number.isFinite(n)?'—':n>=1024**3?(n/1024**3).toFixed(2)+' GiB':(n/1024**2).toFixed(1)+' MiB';
}
function jfRenderEnhanceHUD(el,i){
  if(!el.querySelector('[data-jf-stat]')){
    el.innerHTML='<div class="jfInferenceMeta" data-jf-stat="meta"></div><div class="jfInferenceHero"><strong data-jf-stat="frames"></strong><span data-jf-stat="ratio"></span></div><div class="jfInferenceFilm" aria-hidden="true">'+Array.from({length:36},()=>'<i></i>').join('')+'</div><div class="jfInferenceGrid"><section><small>平均推理速度</small><b data-jf-stat="fps"></b></section><section><small>每帧耗时</small><b data-jf-stat="per"></b></section><section><small>推理已用</small><b data-jf-stat="elapsed"></b></section><section><small>预计推理剩余</small><b data-jf-stat="eta"></b></section></div><div class="jfInferenceChart"><small>最近 30 秒 · 实测 FPS</small><div data-jf-stat="spark" class="jfInferenceSpark" aria-hidden="true"></div></div><div class="jfInferenceFoot" data-jf-stat="position"></div><div class="jfInferenceFoot" data-jf-stat="pixels"></div><div class="jfInferenceFoot" data-jf-stat="disk"></div><div class="jfInferenceFoot" data-jf-stat="heartbeat"></div><div class="jfInferenceFoot" data-jf-stat="evidence"></div><div class="jfInferenceFoot" data-jf-stat="checkpoint"></div>';
  }
  const set=(k,v)=>{el.querySelector('[data-jf-stat="'+k+'"]').textContent=v;};
  const fraction=Math.max(0,Math.min(1,i.frames/Math.max(1,i.total)));
  set('meta',i.backend+' · '+i.width+' × '+i.height+' → '+i.outputWidth+' × '+i.outputHeight);
  set('frames',i.frames.toLocaleString()+' / '+i.total.toLocaleString()+' 帧');
  set('ratio',(fraction*100).toFixed(1)+'%');
  el.querySelectorAll('.jfInferenceFilm i').forEach((e,n)=>e.classList.toggle('done',n<Math.floor(fraction*36)));
  set('fps',i.fps===null?'测速中':i.fps.toFixed(2)+' FPS');
  set('per',i.secondsPerFrame===null?'—':i.secondsPerFrame.toFixed(2)+' 秒');
  set('elapsed',jfEnhanceHUDTime(i.elapsedSeconds));set('eta',jfEnhanceHUDTime(i.etaSeconds));
  set('position','原片进度 '+jfEnhanceHUDTime(i.sourceSeconds)+' / '+jfEnhanceHUDTime(i.sourceTotalSeconds));
  set('pixels','已处理模型输出像素 '+jfEnhanceHUDCount(i.processedPixels)+' / '+jfEnhanceHUDCount(i.totalPixels));
  set('disk','当前无损中间文件 '+jfEnhanceHUDBytes(i.intermediateBytes));
  set('evidence','文件确认 '+(i.outputFrames??0)+' 帧 · 引擎报告 '+(i.cliFrames??0)+' 帧'+(i.counterSource==='output'?' · 使用文件计数兜底':''));
  set('checkpoint',i.resumable?'已验证断点 '+i.savedFrames+' 帧 · 本次复用 '+i.reusedFrames+' 帧':'连续推理 · 未开启断点续作');
  set('heartbeat',i.frames===0?'等待首帧 · 已等待 '+jfEnhanceHUDTime(i.lastFrameSeconds):'距最近一次帧计数增长 '+i.lastFrameSeconds+' 秒（非故障判定）');
  const spark=el.querySelector('[data-jf-stat="spark"]'),samples=Array.isArray(i.samples)?i.samples.slice(-30):[];
  const max=Math.max(.01,...samples);
  spark.replaceChildren(...samples.map(v=>{const b=document.createElement('i');b.style.height=(v/max*100)+'%';b.title=v.toFixed(2)+' FPS';return b;}));
}
function jfStartMediaProgress(label){
  const raw=Array.from(crypto.getRandomValues(new Uint8Array(16)),x=>x.toString(16).padStart(2,'0')).join('');
  let panel=document.querySelector('#jfMediaJobHUD');
  if(!panel){
    panel=document.createElement('div');panel.id='jfMediaJobHUD';
    panel.setAttribute('role','status');panel.setAttribute('aria-live','polite');
    panel.innerHTML='<div class="jfJobLine"><span class="jfJobName"></span><span class="jfJobPercent">处理中…</span></div><div class="jfJobTrack"><i></i></div><div class="jfJobInference" hidden></div><button type="button" class="jfJobCancel" hidden>取消转码</button>';
    document.body.appendChild(panel);
  }
  panel.hidden=false;
  panel.querySelector('.jfJobName').textContent=label;
  const percent=panel.querySelector('.jfJobPercent');
  const bar=panel.querySelector('.jfJobTrack i');
  percent.textContent='准备中…';bar.style.width='0%';
  const inference=panel.querySelector('.jfJobInference');
  inference.hidden=true;inference.textContent='';

  const cancel=panel.querySelector('.jfJobCancel');
  const cancellable=['优化视频兼容性','AI 视频增强','安装 AI 引擎'].includes(label);
  const cancelLabel=label==='安装 AI 引擎'?'取消安装':label==='AI 视频增强'?'取消 / 保留已完成断点':'取消转码';
  cancel.hidden=!cancellable;cancel.disabled=false;cancel.textContent=cancelLabel;
  cancel.onclick=cancellable?async()=>{
    if(closed||cancel.disabled)return;
    cancel.disabled=true;cancel.textContent='正在取消…';
    try{await mediaPost('/api/media-progress/cancel',{id:raw});cancelled=true;percent.textContent='取消中…';}
    catch(error){cancel.disabled=false;cancel.textContent=cancelLabel;percent.textContent='取消失败：'+(error.message||error);}
  }:null;
  let closed=false,cancelled=false;
  jfRunningJobs.set(raw,true);
  let polling=false;
  const timer=setInterval(async()=>{
    if(closed||polling||document.hidden)return;
    polling=true;
    try{
      const response=await fetch('/api/media-progress?id='+encodeURIComponent(raw),{cache:'no-store'});
      const data=await response.json();
      if(!response.ok || !data.ok)return;
      if(['AI 视频增强','安装 AI 引擎'].includes(label)&&data.label)panel.querySelector('.jfJobName').textContent=data.label;
      if(label==='AI 视频增强'&&data.inference&&data.status==='running'){
        const i=data.inference;
        inference.hidden=false;
        jfRenderEnhanceHUD(inference,i);
      }else if(label==='AI 视频增强'){inference.hidden=true;inference.textContent='';}
      if(data.status==='cancelling'||data.status==='cancelled')percent.textContent=data.status==='cancelling'?'取消中…':'已取消';
      else if(data.percent===null){percent.textContent='处理中…';}
      else{percent.textContent=data.status==='done'?'100%':data.percent+'%';bar.style.width=data.percent+'%';}
    }catch(_){/* A running conversion must not fail because its progress view timed out. */}
    finally{polling=false;}
  },450);
  return {id:raw,done(success){
    closed=true;clearInterval(timer);jfRunningJobs.delete(raw);
    if(label==='AI 视频增强'){inference.hidden=true;inference.textContent='';}
    if(cancel.onclick)cancel.onclick=null;cancel.hidden=true;
    if(!jfRunningJobs.size){
      if(cancelled){percent.textContent='已取消';}
      else if(success){percent.textContent='已完成';bar.style.width='100%';}
      else{percent.textContent='已结束';}
      setTimeout(()=>{if(!jfRunningJobs.size)panel.hidden=true;},1250);
    }
  }};
}

async function jfTrackedMediaPost(url,body,label){
  const task=jfStartMediaProgress(label);
  let success=false;
  try {
    const result=await mediaPost(url,{...body,jobId:task.id});
    success=true;
    return result;
  }finally{task.done(success);}
}

async function makePortraitVideo(key, button, sourceVideo) {
  const item = allItems.find(x => x.key === key);
  if (!item || item.kind !== 'video') return;
  if (portraitPendingKeys.has(key)) return;

  portraitPendingKeys.add(key);
  const buttonLabel = button && button.querySelector('.feedToolLabel');
  const oldText = buttonLabel ? buttonLabel.textContent : '';
  if (button) button.disabled = true;
  try {
    // 裁剪时暂停背后原播放器，避免两条声音与画面同时运行；关闭后恢复原状态。
    const sourceWasPlaying = Boolean(sourceVideo && !sourceVideo.paused && !sourceVideo.ended);
    if (sourceWasPlaying) sourceVideo.pause();
    let cropX;
    try {
      cropX = await choosePortraitCrop(item, sourceVideo ? sourceVideo.currentTime : item.coverTime);
    } finally {
      if (sourceWasPlaying && sourceVideo && sourceVideo.isConnected) {
        sourceVideo.play().catch(() => {});
      }
    }
    if (cropX === null) return;
    if (button && button.isConnected) {
      button.classList.add('loading');
      button.setAttribute('aria-busy','true');
      if (buttonLabel) buttonLabel.textContent = '处理中';
    }
    const task=jfStartMediaProgress('生成竖屏视频');
    let response;
    try {response = await fetch('/api/create-portrait', {
      method: 'POST',
      headers: {'Content-Type':'application/json'},
      body: JSON.stringify({key,...(typeof cropX==='object'?cropX:{cropX}),jobId:task.id})
    });
    } finally {task.done(Boolean(response && response.ok));}
    const result = await response.json();
    if (!response.ok || !result.ok) {
      throw new Error(result.error || '竖屏生成失败');
    }
    await load();
    alert(result.reused
      ? '这套取景设置已生成过竖屏视频，可在列表中找到。'
      : '9:16 竖屏视频已生成并加入媒体库，原视频保留。\n关闭播放界面即可找到新视频。');
  } catch (error) {
    alert('竖屏生成失败：' + (error.message || error));
  } finally {
    portraitPendingKeys.delete(key);
    if (button && button.isConnected) {
      button.disabled = false;
      button.classList.remove('loading');
      button.removeAttribute('aria-busy');
      if (buttonLabel) buttonLabel.textContent = oldText;
    }
  }
}