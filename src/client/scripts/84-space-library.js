// A session-only view of the *same* sorted video library. The grid/text
// preference and the feed's playback queue stay owned by their normal paths.
const jfSpaceHost = document.getElementById('jfSpaceView');
const jfSpaceButton = document.getElementById('jfSpaceToggle');
const jfSpaceTitle = jfSpaceButton.title || '空间选片';
let jfSpaceSession = null;

function jfSpaceReady(){
  return !!jfSpaceSession && !jfSpaceHost.hidden && !jfSpaceSession.inFeed;
}
function jfSpaceCanNavigate(event){
  if(!jfSpaceReady() || jfSpaceHost.inert || event.defaultPrevented || event.isComposing ||
     event.altKey || event.metaKey || event.ctrlKey || (event.key==='Escape' && mediaSelectMode))return false;
  const target = event.target;
  if(target!==document.body && (!(target instanceof Node) || !jfSpaceHost.contains(target)))return false;
  if(target.closest?.('input,textarea,select,[contenteditable],[role="slider"],[role="textbox"]'))return false;
  return !document.querySelector('dialog[open],#feedOverlay.open,#assetView.open,#unifiedContext:not([hidden])');
}
function jfSpaceSelect(key, shift=false){
  if(jfSpaceReady() && currentRenderedItems.some(item=>item.key===key))toggleUnifiedSelection(key, shift);
}
function jfSpacePlay(key, shift=false){
  if(!jfSpaceReady() || !currentRenderedItems.some(item=>item.key===key))return;
  if(mediaSelectMode)toggleUnifiedSelection(key, shift);
  else openFeed(key);
}

function jfSpaceEnter(){
  if(jfSpaceSession || libraryMode!=='video' || document.body.classList.contains('jfBooksMode'))return;
  // Start at the visible row in a long library, never the offscreen overscan.
  const visible = Array.from(grid.querySelectorAll('[data-media-key]')).find(tile=>{
    const box = tile.getBoundingClientRect();
    return box.bottom>0 && box.top<window.innerHeight;
  });
  jfSpaceSession = {
    gridY:window.scrollY,
    key:(mediaSelectMode && unifiedLastSelectedKey) || visible?.dataset.mediaKey || '',
    inFeed:false
  };
  ++jfMediaTabRestoreToken;
  render();
  window.scrollTo({top:0,behavior:'instant'});
  jfSpaceHost.focus({preventScroll:true});
}
function jfSpaceExit(){
  if(!jfSpaceReady())return;
  const top = jfSpaceSession.gridY;
  ++jfMediaTabRestoreToken;
  jfSpaceSession = null;
  document.body.classList.remove('jfSpaceFiltersOpen');
  document.getElementById('jfSpaceFilters').setAttribute('aria-expanded','false');
  render();
  jfSpaceButton.focus({preventScroll:true});
  window.scrollTo({top,behavior:'instant'});
  if(jfCoverVirtualState)jfPaintVideoWindow(true);
}
jfSpaceButton.addEventListener('click',()=>jfSpaceSession ? jfSpaceExit() : jfSpaceEnter());

// Called by media rendering and by Books, which bypasses the media renderer.
function jfSpaceSyncLibrary(video){
  const active = video && !!jfSpaceSession;
  jfSpaceButton.hidden = !video;
  jfSpaceButton.setAttribute('aria-pressed',String(active));
  jfSpaceButton.title = active ? '退出空间选片' : jfSpaceTitle;
  if(active===!jfSpaceHost.hidden)return active;
  if(active){
    jfStopHoverPreview();
    jfReleaseVideoWindow();
    grid.replaceChildren();
  }else{
    if(jfSpaceSession){
      jfSpaceSession.key = jfSpaceCurrentKey() || jfSpaceSession.key;
      jfSpaceSession.inFeed = false;
    }
    jfSpaceDispose();
  }
  jfSpaceHost.hidden = !active;
  grid.hidden = active;
  document.body.classList.toggle('jfSpaceActive',active);
  document.querySelector('[data-media-kind="video"]').setAttribute('aria-controls',active?'jfSpaceView':'grid');
  return active;
}
function jfSpaceShowItems(items){
  if(!jfSpaceReady())return;
  const focused = jfSpaceHost.contains(document.activeElement);
  jfSpaceSession.key = jfSpaceCurrentKey() || jfSpaceSession.key;
  jfSpaceRender(items, jfSpaceSession.key);
  if(focused && document.activeElement===document.body)jfSpaceHost.focus({preventScroll:true});
}

// A second open (delete-next, annotation navigation) must not replace the
// return position. Keep the carousel unmounted throughout feed refreshes.
function jfSpaceSuspend(){
  if(!jfSpaceReady())return;
  jfSpaceSession.inFeed = true;
  jfSpaceSession.spaceY = window.scrollY;
  jfSpaceSession.key = jfSpaceCurrentKey() || jfSpaceSession.key;
  jfSpaceDispose();
}
function jfSpaceResume(key){
  if(!jfSpaceSession?.inFeed)return false;
  const state = jfSpaceSession;
  state.inFeed = false;
  if(key && currentRenderedItems.some(item=>item.key===key))state.key = key;
  jfSpaceShowItems(currentRenderedItems);
  window.scrollTo({top:state.spaceY,behavior:'instant'});
  // Let the shell remove inert once the player has left the modal stack.
  queueMicrotask(()=>{
    if(jfSpaceSession===state && jfSpaceReady() && !jfSpaceHost.inert &&
       !document.querySelector('dialog:modal'))jfSpaceHost.focus({preventScroll:true});
  });
  return true;
}
