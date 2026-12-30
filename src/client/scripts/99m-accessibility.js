// Keyboard navigation and focus boundaries for the shared application shell.
(()=>{
  const byId=id=>document.getElementById(id);
  const header=document.querySelector('body>.studioHeader');
  const rail=byId('studioMediaRail'),toggle=byId('studioRailToggle');
  const tabs=Array.from(rail.querySelectorAll('[role=tab]'));
  const notes=byId('jfDeskNotes'),reader=byId('jfReader');
  const canFocus='button,a[href],input,textarea,select,[tabindex],[contenteditable=true],video[controls],audio[controls]';
  function usable(el){
    if(!el?.isConnected||el.closest('[hidden],[inert],[aria-hidden=true]')||el.matches(':disabled'))return false;
    if(!el.getClientRects().length)return false;
    return getComputedStyle(el).visibility==='visible';
  }
  function focus(el){
    if(!usable(el))return false;
    el.focus({preventScroll:true});
    return document.activeElement===el;
  }

  header.addEventListener('focusin',()=>header.classList.remove('studioHeaderCollapsed'));
  byId('jfSkipContent').addEventListener('click',()=>{
    const target=document.body.classList.contains('jfNotesMode')?notes:
      document.body.classList.contains('jfBooksMode')?byId('jfBooksWorkspace'):
      jfSpaceReady()?byId('jfSpaceView'):byId('grid');
    const first=Array.from(target.querySelectorAll(canFocus)).find(el=>el.tabIndex>=0&&usable(el));
    if(!focus(first))focus(target);
    document.activeElement.scrollIntoView({block:'nearest'});
  });
  const creatorPanel=byId('creatorPanel'),creatorToggle=byId('creatorToggle');
  function creatorState(){
    creatorToggle.setAttribute('aria-expanded',String(!creatorPanel.classList.contains('collapsed')));
  }
  creatorState();
  new MutationObserver(creatorState).observe(creatorPanel,{attributes:true,attributeFilter:['class']});
  header.addEventListener('keydown',e=>{
    if(e.key==='Escape'&&!creatorPanel.classList.contains('collapsed')&&
       (creatorPanel.contains(e.target)||e.target===creatorToggle)){
      e.preventDefault();creatorToggle.click();focus(creatorToggle);
    }
  });

  // A single tab stop for the media tabs. Arrow keys preview focus without
  // switching libraries or discarding a note, Enter/Space activate normally.
  const selected=()=>tabs.find(b=>b.getAttribute('aria-selected')==='true')||tabs[0];
  function tabStop(node){
    for(const b of tabs)b.tabIndex=b===node?0:-1;
  }
  function syncRail(){
    const open=rail.classList.contains('railOpen');
    if(!open&&rail.contains(document.activeElement))focus(toggle);
    rail.inert=!open;
    tabStop(selected());
  }
  syncRail();
  const railObserver=new MutationObserver(syncRail);
  railObserver.observe(rail,{attributes:true,attributeFilter:['class']});
  for(const [i,b] of tabs.entries()){
    railObserver.observe(b,{attributes:true,attributeFilter:['aria-selected']});
    b.setAttribute('aria-controls',i===4?'jfDeskNotes':i===3?'jfBooksWorkspace':'grid');
  }
  function enterRail(){
    if(!rail.classList.contains('railOpen'))studioSetRail(true);
    syncRail();
    // The opening transition can leave inherited visibility hidden until
    // the first paint. Never steal focus back if the user has moved on.
    function enterAfterPaint(retries){
      if(document.activeElement!==toggle||!rail.classList.contains('railOpen'))return;
      if(!focus(selected())&&retries)requestAnimationFrame(()=>enterAfterPaint(retries-1));
    }
    enterAfterPaint(3);
  }
  toggle.addEventListener('click',e=>{
    if(!e.detail&&rail.classList.contains('railOpen'))enterRail();
  });
  toggle.addEventListener('keydown',e=>{
    if(['ArrowUp','ArrowDown','ArrowRight'].includes(e.key)){e.preventDefault();enterRail();}
  });
  rail.addEventListener('keydown',e=>{
    if(e.key==='Escape'){e.preventDefault();focus(toggle);studioSetRail(false);return;}
    const i=tabs.indexOf(e.target);
    if(i<0||e.altKey||e.ctrlKey||e.metaKey)return;
    const index={ArrowUp:i-1,ArrowDown:i+1,ArrowLeft:i-1,ArrowRight:i+1,Home:0,End:tabs.length-1}[e.key];
    if(index===undefined)return;
    e.preventDefault();
    const b=tabs[(index+tabs.length)%tabs.length];
    tabStop(b);focus(b);
  });

  // Non-native modal screens are siblings under body. Only watch their
  // boundaries, never card lists, PDF pages or video time updates.
  const base='#feedOverlay,#assetView,#jfReader,#jfRemotePad';
  const popups='#jfBookDetail,#jfPhotoCropDialog,#jfPdfQuoteChooser,#clipShelfBack,'+
    '#unifiedRenameBack,#unifiedMoveBack,#unifiedAlbumBack,#jfAiAudioOverlay,.shotStudioBack,.portraitDialogBack';
  const library='#jfSkipContent,.studioHeader,#studioRailToggle,#studioMediaRail,#studioEntrance,#photoToolbar,'+
    '#jfMediaPreference,#assetFolders,#folderTiles,#folderContext,#grid,#jfSpaceView,#jfBooksWorkspace,#unifiedBatchBar,#audioDock';
  const blocked=new Set(),history=[];
  let stack=[];
  const roots=()=>Array.from(document.body.children);
  function active(el){
    if(el.hidden)return false;
    if(el===notes)return !document.body.classList.contains('jfNotesMode')&&reader.hidden;
    if(el.matches('#feedOverlay,#assetView'))return el.classList.contains('open');
    return true;
  }
  function companions(layer){
    if(!layer)return [];
    const list=[layer];
    if(layer===reader&&!notes.hidden)list.push(notes);
    if(layer.matches(base))for(const id of ['jfRelaySync','jfRelayDisconnect'])list.push(byId(id));
    if(layer.id==='feedOverlay')list.push(byId('jfMarkPopover'),byId('jfAiLearningDrawer'),
      byId('multiDock'),byId('miniSyncStart'),byId('miniVisibilityToggle'));
    if(layer===reader)list.push(byId('jfPdfMarkMenu'));
    return list.filter(Boolean);
  }
  const inside=(list,el)=>list.some(root=>root.contains(el));
  function remember(el){
    if(!el||el===document.body||el===document.documentElement)return;
    const index=history.indexOf(el);
    if(index!==-1)history.splice(index,1);
    history.unshift(el);
    history.length=Math.min(history.length,12);
  }
  document.addEventListener('focusin',e=>remember(e.target),true);
  // A deliberate blur (for example leaving search before Alt+1…5) ends the
  // focus trail. Don't pull the cursor back into an unrelated text field.
  document.addEventListener('focusout',e=>{
    if(!e.relatedTarget&&usable(e.target))history.length=0;
  },true);
  document.addEventListener('click',e=>remember(e.target.closest?.(canFocus)),true);
  function enter(layer){
    if(layer.matches('#feedOverlay,#assetView,#jfRemotePad')){focus(layer);return;}
    const first=Array.from(layer.querySelectorAll(canFocus)).find(el=>el.tabIndex>=0&&usable(el));
    if(!focus(first)){layer.tabIndex=-1;focus(layer);}
  }
  function reconcile(){
    const list=roots();
    const standalone=document.body.classList.contains('jfNotesMode');
    const role=standalone?'main':!reader.hidden?'region':'dialog';
    if(notes.getAttribute('role')!==role)notes.setAttribute('role',role);
    // The side-by-side notes pane is a sibling, outside the reader dialog.
    // A modal accessibility tree would hide it while the editor has focus.
    const modal=String(notes.hidden);
    if(reader.getAttribute('aria-modal')!==modal)reader.setAttribute('aria-modal',modal);
    const layers=list.filter(el=>el.matches(base+','+popups+',#jfDeskNotes')&&active(el));
    const previous=stack.at(-1);
    stack=stack.filter(entry=>layers.includes(entry.el));
    for(const el of layers){
      if(stack.some(entry=>entry.el===el))continue;
      const opener=el.id==='jfPhotoCropDialog'?byId('photoMoreToggle'):
        history.find(node=>node.isConnected&&!el.contains(node));
      stack.push({el,opener});
    }
    const current=stack.at(-1),layer=current?.el;
    const allowed=companions(layer);
    const locked=new Set();
    if(layer)for(const node of list){
      if(node===layer||allowed.includes(node))continue;
      if(node.matches(library)||layers.includes(node)||node===notes&&!node.hidden)locked.add(node);
    }
    for(const node of blocked)if(!locked.has(node)){
      node.inert=false;blocked.delete(node);
    }
    for(const node of locked)if(!node.inert){node.inert=true;blocked.add(node);}
    if(previous===current||document.querySelector('dialog:modal')||document.fullscreenElement)return;
    if(previous&&!layers.includes(previous.el)){
      const back=previous.opener;
      if((!layer||inside(allowed,back))&&(!usable(document.activeElement)||document.activeElement===document.body)&&focus(back))return;
    }
    if(layer&&!inside(allowed,document.activeElement))enter(layer);
  }
  const watch=new MutationObserver(changes=>{
    if(changes.some(c=>c.type==='childList'&&[...c.addedNodes,...c.removedNodes].some(n=>n.matches?.(base+','+popups)))||
       changes.some(c=>c.type==='attributes'))reconcile();
  });
  watch.observe(document.body,{childList:true,attributes:true,attributeFilter:['class']});
  for(const el of roots())if(el.matches(base+','+popups+',#jfDeskNotes')){
    watch.observe(el,{attributes:true,attributeFilter:el.matches('#assetView,#feedOverlay')?['aria-hidden']:['hidden']});
  }
  reconcile();

  // Native <dialog> manages inertness and return focus itself.
  window.addEventListener('keydown',e=>{
    if(e.key!=='Tab'||e.defaultPrevented||e.altKey||e.ctrlKey||e.metaKey||document.fullscreenElement)return;
    const layer=stack.at(-1)?.el;
    if(!layer||document.querySelector('dialog:modal'))return;
    // Follow document order, including controls moved inside another root
    // (e.g. the retry button on a remote). Only measure the boundary stops.
    const allowed=companions(layer);
    const scope=roots().filter(el=>allowed.includes(el));
    function boundary(last){
      for(const node of last?scope.slice().reverse():scope){
        const controls=node.querySelectorAll(canFocus);
        for(let i=0;i<=controls.length;i++){
          const index=last?controls.length-i:i;
          const el=index?controls[index-1]:node;
          if(el.tabIndex>=0&&usable(el))return el;
        }
      }
    }
    const current=document.activeElement;
    if(inside(scope,current)&&current.tabIndex>=0&&current!==boundary(!e.shiftKey))return;
    e.preventDefault();
    (boundary(e.shiftKey)||layer).focus();
  },true);
})();
