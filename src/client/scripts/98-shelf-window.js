// The scrollbar represents the full filtered shelf. A moving slice of at
// most 120 records can straddle any former page boundary. Only nearby rows
// get elements. In particular scrolling never restarts overlapping PDF jobs.
const jfShelfWindow=(()=>{
  const grid=document.getElementById('jfBooksGrid'),retry=document.getElementById('jfShelfRetry');
  const nodes=new Map();
  let layout=null,frame=0;
  const visible=()=>document.body.classList.contains('jfBooksMode')&&
    !document.body.classList.contains('jfNotesMode')&&jfReader.hidden;
  const observer=new ResizeObserver(()=>{
    if(layout&&visible()&&grid.clientWidth!==layout.width)measure(true);
  });
  function release(tile){
    jfPdfJsResetCovers(tile);
    for(const img of tile.querySelectorAll('img'))img.removeAttribute('src');
    tile.remove();
  }
  function clear(keepHeight=false){
    if(frame)cancelAnimationFrame(frame);
    frame=0;
    observer.disconnect();
    layout=null;
    nodes.clear();
    grid.classList.remove('jfShelfWindow');
    // An intermediate zero height would clamp the scroll position during
    // a poll, preference update or return from the reader.
    if(!keepHeight)grid.style.removeProperty('height');
    grid.removeAttribute('aria-busy');
    jfPdfJsResetCovers(grid);
    grid.replaceChildren();
  }
  function measure(keep){
    if(!visible()||!jfShelfPage?.matches)return;
    const style=getComputedStyle(grid);
    const widths=style.gridTemplateColumns.split(' ');
    const cols=widths.length,width=grid.clientWidth,gap=parseFloat(style.rowGap);
    if(!width||!(parseFloat(widths[0])>0))return;
    // Reserve space for both title lines. Metadata and ordering controls
    // must never change the position of any following row after loading.
    const pitch=Math.ceil(parseFloat(widths[0])/.74+45+gap+
      (jfPrefSort.books?35:0)+(jfShelfPage.hosts?.length?23:0));
    const count=jfShelfPage.matches;
    const extent=Math.ceil(count/cols)*pitch-gap;
    // Also handle very large single-column shelves beyond CSS pixel limits.
    const height=Math.min(15000000,extent);
    const old=layout,top=grid.getBoundingClientRect().top;
    grid.style.height=height+'px';
    layout={width,cols,pitch,extent,height,count};
    if(keep&&old&&top<0&&(old.cols!==cols||old.pitch!==pitch)){
      const book=Math.floor(-top*old.extent/old.height/old.pitch)*old.cols;
      const next=Math.floor(book/cols)*pitch*height/extent;
      window.scrollTo({top:scrollY+grid.getBoundingClientRect().top+next,behavior:'instant'});
    }
    paint();
  }
  function schedule(){
    if(!layout||frame||!visible())return;
    frame=requestAnimationFrame(()=>{frame=0;paint();});
  }
  function paint(){
    if(!layout||!visible()||!jfShelfPage)return;
    const {height,extent,count,cols,pitch}=layout;
    const y=-grid.getBoundingClientRect().top;
    const offset=height===extent?0:Math.round((extent-height)*Math.min(1,Math.max(0,y/(height-innerHeight))));
    const firstRow=Math.max(0,Math.floor((y+offset)/pitch));
    const lastRow=Math.max(firstRow,Math.ceil((y+offset+innerHeight)/pitch));
    const start=jfShelfPage.start,limit=jfShelfPage.pageSize,end=start+jfBooks.length;
    const first=Math.max(0,(firstRow-3)*cols),last=Math.min(count,(lastRow+3)*cols);
    // Most scroll frames stay within the same rows. Leave their styles
    // and lazy cover observers alone until the window actually changes.
    const prev=layout.painted,drag=jfPrefDrag?.kind==='books'?jfPrefDrag.key:null;
    if(prev&&prev.first===first&&prev.last===last&&prev.offset===offset&&
       prev.page===jfShelfPage&&prev.drag===drag&&prev.request===jfShelfStart&&retry.hidden)return;
    // Keep an overlapping buffer ahead of the screen. Jumping to a far
    // thumb position requires a single direct read, never a chain of pages.
    const center=Math.floor((firstRow+lastRow)*cols/2);
    const target=Math.max(0,Math.min(count-limit,center-Math.floor(limit/2)));
    const shift=(first<start&&start>0)||(last>end&&end<count);
    if((shift||jfShelfStart!==start)&&retry.hidden&&jfShelfKey===jfShelfQuery().toString()){
      const wanted=shift?target:start;
      if(wanted!==jfShelfStart){
        jfShelfStart=wanted;
        void jfBooksLoad();
      }
    }
    // Keep tab order and any in-progress drag. Drop out-of-window nodes
    // without detaching the controls, images or focus still on screen.
    for(const [i,tile] of nodes){
      if(i>=first&&i<last&&tile.dataset.jfBookRank===jfBooks[i-start]?.id)continue;
      if(jfPrefDrag?.kind==='books'&&tile.dataset.jfBookRank===jfPrefDrag.key)continue;
      release(tile);nodes.delete(i);
    }
    let next=null;
    for(let i=last-1;i>=first;i--){
      let tile=nodes.get(i);
      if(!tile){
        const book=jfBooks[i-start];
        if(book)tile=jfBookTile(book);
        else{
          tile=document.createElement('div');
          tile.className='jfShelfPlaceholder';
          tile.setAttribute('aria-hidden','true');
        }
        nodes.set(i,tile);
        grid.insertBefore(tile,next);
      }
      tile.style.gridColumn=(i%cols+1)+' / span 1';
      tile.style.top=(Math.floor(i/cols)*pitch-offset)+'px';
      next=tile;
    }
    grid.setAttribute('aria-busy',String(shift&&retry.hidden));
    layout.painted={first,last,offset,page:jfShelfPage,drag,request:jfShelfStart};
  }
  function mount(){
    grid.classList.add('jfShelfWindow');
    observer.observe(grid);
    measure(false);
  }
  window.addEventListener('scroll',schedule,{passive:true});
  window.addEventListener('resize',()=>{if(layout)measure(true);});
  grid.addEventListener('dragend',schedule);
  retry.onclick=()=>jfBooksLoad(true);
  return {clear,mount,update:()=>layout?paint():mount(),retry};
})();
