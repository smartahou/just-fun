// Jobs belong to books, not DOM nodes. Repainting the shelf or closing the
// dialog must not interrupt a running export or lose the download.
const jfBookExports=(()=>{
  const api='/api/reading/pdf-optimize',jobs=new Map();
  const svg=paths=>'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+paths+'</svg>';
  const exportIcon=svg('<path d="M16 14v6a1.5 1.5 0 0 1-1.5 1.5h-10A1.5 1.5 0 0 1 3 20V6a1.5 1.5 0 0 1 1.5-1.5H9M9.5 9.5v8m-3-3 3 3 3-3"/><path d="M17 2c.5 3.6 1.6 4.7 5 5-3.4.5-4.5 1.6-5 5-.5-3.4-1.6-4.5-5-5 3.4-.3 4.5-1.4 5-5Z"/>');
  const modes={
    compact:['轻量','优先减小文件，细节可能减少',svg('<path d="M3 21 16 8M7 17l1-7 6-6a4.25 4.25 0 0 1 6 6l-6 6-7 1Zm7-1v-4h4"/>')],
    balanced:['均衡','增强扫描页，只替换体积变小的图片',svg('<path d="M3 7h3m6 0h9M3 17h9m6 0h3"/><circle cx="9" cy="7" r="3"/><circle cx="15" cy="17" r="3"/>')],
    clear:['清晰','优先保留细节，文件可能增大',svg('<path d="M12 3c.9 6.5 2.5 8.1 9 9-6.5.9-8.1 2.5-9 9-.9-6.5-2.5-8.1-9-9 6.5-.9 8.1-2.5 9-9ZM19 2v4m-2-2h4"/>')]
  };
  let active=null;
  const url=job=>api+'?job='+encodeURIComponent(job.id);
  const key=job=>job.bookId+'/'+job.mode;
  const busy=job=>['starting','running','cancelling'].includes(job?.status);
  function current(id){
    const items=Object.keys(modes).map(mode=>jobs.get(id+'/'+mode)).filter(Boolean);
    return items.find(busy)||items.filter(j=>j.status==='ready').sort((a,b)=>b.expiresAt-a.expiresAt)[0]||items[0];
  }
  const buttonFor=id=>document.querySelector('[data-jf-book-rank="'+CSS.escape(id)+'"] .jfBookExportButton');
  function badge(button,job){
    if(!button)return;
    button.dataset.status=job?.status||'';
    button.title=job?.status==='ready'?'下载优化副本':job?.status==='running'?'查看优化进度':'优化并导出 PDF';
    button.setAttribute('aria-label',button.title+' · '+button.dataset.title);
  }
  function update(job){
    const id=job.bookId;
    jobs.set(key(job),job);
    badge(buttonFor(id),current(id));
    if(active?.id===id)active.render();
    if(job.status==='running')setTimeout(()=>refresh(job),job.error?2500:750);
    if(job.expiresAt)setTimeout(()=>{
      if(jobs.get(key(job))!==job)return;
      jobs.delete(key(job));badge(buttonFor(id),current(id));
      if(active?.id===id)active.render();
    },Math.max(0,job.expiresAt-Date.now()));
  }
  async function refresh(job,method='GET'){
    if(jobs.get(key(job))!==job)return;
    let next;
    try{
      const response=await fetch(url(job),{method,cache:'no-store',headers:{'Content-Type':'application/json'}});
      const data=await response.json();
      next=response.ok&&data.ok?data.job:{...job,status:'failed',error:data.error||'任务已失效'};
      if(next.status==='cancelled'&&job.release)next.status='released';
    }catch{
      next={...job,status:'running',error:'连接中断，正在重试…'};
    }
    // An in-flight status read can finish after cancellation or a new job.
    if(jobs.get(key(job))===job)update(next);
  }
  async function start(book,mode){
    const task={bookId:book.id,status:'starting',mode};
    update(task);
    try{
      const result=await mediaPost(api,{id:book.id,mode});
      update(result.job);
    }catch(e){update({...task,status:'failed',error:e.message});}
  }
  // A page refresh does not end the server job. Recover only metadata for
  // this shelf. A stale list must not resurrect a cancelled job.
  async function resume(){
    const before=new Map(jobs);
    try{
      const result=await (await fetch(api,{cache:'no-store'})).json();
      if(!result.ok)return;
      const latest=new Map(result.jobs.map(job=>[key(job),job]));
      for(const [k,job] of latest){
        if(jobs.get(k)!==before.get(k)||busy(jobs.get(k)))continue;
        if(job.status==='running'||job.status==='ready')update(job);
      }
      for(const [k,job] of before){
        if(jobs.get(k)===job&&job.status==='ready'&&!latest.has(k)){
          jobs.delete(k);
          badge(buttonFor(job.bookId),current(job.bookId));
        }
      }
    }catch{} // A failed metadata request must not block the bookshelf.
  }
  function open(book){
    const dialog=document.createElement('dialog');
    dialog.id='jfBookExportDialog';
    dialog.setAttribute('aria-labelledby','jfBookExportTitle jfBookExportName');
    dialog.innerHTML=`
      <div class="jfBookExportHead">
        ${exportIcon}
        <div><strong id="jfBookExportTitle">优化 PDF</strong><div id="jfBookExportName"></div></div>
        <button id="jfBookExportClose" type="button" title="关闭" aria-label="关闭">${svg('<path d="m5 5 14 14M5 19 19 5"/>')}</button>
      </div>
      <fieldset aria-label="优化方式">${Object.entries(modes).map(([key,[label,,icon]])=>
        '<label><input type="radio" name="mode" value="'+key+'">'+icon+label+'</label>').join('')}</fieldset>
      <div id="jfBookExportStatus" role="status"></div>
      <progress hidden aria-label="优化进度"></progress>
      <div class="jfBookExportActions">
        <span id="jfBookExportSize"></span>
        <button id="jfBookExportStart" type="button">生成副本</button>
        <button id="jfBookExportCancel" type="button" hidden>取消</button>
        <button id="jfBookExportRelease" title="释放临时副本，保留原书" aria-label="释放临时副本，保留原书" type="button" hidden>${svg('<path d="M4 6h16M9 6V3h6v3M6 6l1 14h10l1-14M10 10v6m4-6v6"/>')}</button>
        <a id="jfBookExportDownload" download hidden>${svg('<path d="M12 2v13m-5-5 5 5 5-5M3 15v3a3 3 0 0 0 3 3h12a3 3 0 0 0 3-3v-3"/>')}下载副本</a>
      </div>`;
    const select=s=>dialog.querySelector(s);
    const field=select('fieldset'),progress=select('progress'),status=select('#jfBookExportStatus');
    const generate=select('#jfBookExportStart'),cancel=select('#jfBookExportCancel'),download=select('#jfBookExportDownload');
    const release=select('#jfBookExportRelease');
    select('#jfBookExportName').textContent=book.title;
    select('#jfBookExportName').title=book.name;
    select('[value="'+(current(book.id)?.mode||'balanced')+'"]').checked=true;
    const mode=()=>select('input:checked').value;
    const selected=()=>jobs.get(book.id+'/'+mode());
    function render(){
      const job=selected(),working=busy(job),ready=job?.status==='ready';
      const size=jfBooksFormat(job?.sourceBytes||book.size);
      field.disabled=working;
      for(const input of field.elements)input.parentElement.classList.toggle('ready',jobs.get(book.id+'/'+input.value)?.status==='ready');
      progress.hidden=!working;
      if(job?.total){progress.max=job.total;progress.value=job.page;}
      else progress.removeAttribute('value');
      let info=modes[mode()][1];
      if(working)info=job.error||(job.status==='cancelling'?'正在结束…':job.total?'正在处理 · '+job.page+' / '+job.total+' 页':'正在读取…');
      if(job?.status==='failed')info=job.error||'优化失败';
      if(job?.status==='cancelled')info='已取消，原书未改动';
      if(job?.status==='released')info='临时副本已释放，原书未改动';
      if(ready){
        info=job.images?'已优化 '+job.images+' 张图片':'没有可优化的扫描图';
        if(job.images&&job.outputBytes>=job.sourceBytes)info=job.mode==='clear'?'清晰优先，副本未缩小':'此档未能缩小文件';
        if(job.expiresAt)info+=' · '+new Date(job.expiresAt).toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit',hour12:false})+' 前下载';
        download.href=api+'/file?job='+encodeURIComponent(job.id);
      }else download.removeAttribute('href');
      status.textContent=info;
      status.classList.toggle('error',job?.status==='failed');
      select('#jfBookExportSize').textContent=ready?size+' → '+jfBooksFormat(job.outputBytes):size+' · 保留原书';
      generate.hidden=working||ready;
      cancel.hidden=!working;
      cancel.disabled=job?.status!=='running';
      download.hidden=release.hidden=!ready;
    }
    field.onchange=render;
    generate.onclick=()=>start(book,mode());
    cancel.onclick=release.onclick=e=>{
      const job={...selected(),status:'cancelling',error:'',release:e.currentTarget===release};
      update(job);refresh(job,'DELETE');
    };
    select('#jfBookExportClose').onclick=()=>dialog.close();
    dialog.onkeydown=e=>e.stopPropagation();
    dialog.onclick=e=>{
      if(e.target!==dialog)return;
      const r=dialog.getBoundingClientRect();
      if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)dialog.close();
    };
    const view={id:book.id,render};
    dialog.onclose=()=>{
      dialog.remove();
      if(active===view){
        active=null;
        buttonFor(book.id)?.focus({preventScroll:true});
      }
    };
    active=view;
    document.body.append(dialog);
    render();
    dialog.showModal();
  }
  function button(book){
    const button=jfPrefButton('',()=>open(book));
    button.className='jfBookExportButton';
    button.dataset.title=book.title;
    button.setAttribute('aria-haspopup','dialog');
    button.innerHTML=exportIcon;
    badge(button,current(book.id));
    return button;
  }
  return {button,resume,local:['127.0.0.1','localhost','[::1]'].includes(location.hostname)};
})();
