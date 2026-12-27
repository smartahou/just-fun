(() => {
  // LAN and relay readers may open saved books but cannot trigger outbound requests.
  if(window.jfRelayClient||!['127.0.0.1','localhost','[::1]'].includes(location.hostname))return;
  const el=id=>document.getElementById('jfWeb'+id);
  const trigger=el('Import'),dialog=el('Dialog'),form=dialog.querySelector('form'),input=el('Url');
  const status=el('Status'),submit=el('Submit'),summary=el('Summary'),progress=el('Progress');
  const tag='稍后阅读';
  let options={},pending=null,preview=null,failed='',tagged=false;
  function message(text,error=false){
    status.textContent=text;
    status.classList.toggle('error',error);
  }
  function render(){
    const busy=!!pending,book=options.book,fixed=!!(book||options.clip||options.mode);
    input.readOnly=busy||fixed;
    el('Methods').hidden=fixed;
    el('Manage').hidden=!book;
    el('Tag').textContent=tagged?'移出稍后阅读':'加入稍后阅读';
    el('Repair').hidden=!book?.webRepairable;
    el('Preview').hidden=!!options.mode||!!options.clip&&!failed;
    el('Preview').textContent=failed==='preview'?'重试预览':preview?'重新预览':'预览';
    el('Later').hidden=!!options.mode||!!book;
    submit.textContent=busy?'处理中…':failed==='repair'?'重新补图':failed==='save'?'重试':
      book||preview?.existing?'另存新版':options.mode==='later'?tag:'保存并阅读';
    el('Cancel').textContent=busy?'取消导入':'取消';
    progress.hidden=!busy;
    for(const control of form.querySelectorAll('button:not(#jfWebCancel),#jfWebText,#jfWebName'))
      control.disabled=busy||(!preview&&!!options.clip&&(control===submit||control===el('Later')));
  }
  function detail(title,labels,excerpt){
    summary.querySelector('strong').textContent=title;
    summary.querySelector('div').textContent=labels.filter(Boolean).join(' · ');
    summary.querySelector('p').textContent=excerpt||'';
    summary.hidden=false;
  }
  function invalidate(){
    failed='';preview=null;summary.hidden=true;
    message('保存到本地「网页收藏」，可离线阅读和批注。');
    render();
  }
  function panel(name,button,open){
    el(name).hidden=!open;
    el(button).setAttribute('aria-expanded',String(open));
  }
  function show(settings={}){
    if(dialog.open||pending)return false;
    form.reset();
    options=settings;
    const {url,mode,book,clip}=settings;
    input.value=book?.webUrl||clip?.url||url||'';
    tagged=book?.tags?.includes(tag)||false;
    panel('Manual','Paste',false);
    panel('Help','ClipHelp',false);
    el('Title').querySelector('span').textContent=book?'管理网页收藏':clip?'采集预览':mode==='later'?tag:'导入网页';
    invalidate();
    if(book){
      el('Original').href=book.webUrl;
      detail(book.title,[book.webAuthor,book.webDate,new URL(book.webUrl).hostname,book.webArchive&&'作者公开存档'],
        '收藏于 '+new Date(book.webSavedAt).toLocaleString('zh-CN')+(book.webMissing?' · '+book.webMissing+' 张配图未保存':''));
      message((book.webRepairable?'补图只重试缺少的配图。':'')+'另存新版会重新获取原文，保留旧版和笔记。');
    }
    dialog.showModal();
    if(mode||clip)void run(clip?'preview':'save');
    return true;
  }
  function cancel(){
    pending?.abort();
    pending=null;
    dialog.close();
    options={};preview=null;
    form.reset();
    for(const child of summary.children)child.textContent='';
  }
  function watch(request,job){
    const labels={scan:'正在检查本地收藏…',fetch:'正在获取原文…',archive:'正在读取作者的周刊存档…',
      extract:'正在整理正文和章节…',package:'正在排版…',save:'正在保存到书架…'};
    let timer;
    async function poll(){
      try{
        const response=await fetch('/api/reading/web-progress?job='+job,{cache:'no-store',signal:request.signal});
        if(response.ok){
          const result=await response.json();
          if(request!==pending)return;
          if(result.stage==='images'&&result.total){
            progress.max=result.total;progress.value=result.done;
            message('配图 '+result.done+' / '+result.total+'，已保存 '+result.saved+' 张');
          }else if(labels[result.stage]){
            progress.removeAttribute('value');
            message(labels[result.stage]);
          }
        }
      }catch{} // The POST is authoritative, even if a progress query fails.
      if(request===pending)timer=setTimeout(poll,350);
    }
    timer=setTimeout(poll,300);
    return ()=>clearTimeout(timer);
  }
  function payload(action){
    const url=input.value.trim();
    if(!/^https?:\/\//i.test(url)||!input.validity.valid){
      input.focus();throw Error('请输入以 https:// 或 http:// 开头的完整文章网址。');
    }
    const body={url,job:crypto.randomUUID()};
    if(action==='repair')return {...body,repairId:options.book.id};
    if(action!=='preview'){
      body.refreshId=options.book?.id||preview?.existing?.id;
      if(preview)return {...body,token:preview.token,selection:!!options.clip?.selection};
      if(options.clip)throw Error('请先重新预览这篇文章。');
    }
    if(options.clip)return {...body,html:options.clip.html,title:options.clip.title,selection:!!options.clip.selection};
    if(!el('Manual').hidden){
      const text=el('Text').value.trim();
      if(text.replace(/\s/g,'').length<24)throw Error('请粘贴至少 24 个非空白字符。');
      const article=document.createElement('article');
      for(const line of text.split(/\n+/)){
        const p=document.createElement('p');p.textContent=line;article.append(p);
      }
      return {...body,title:el('Name').value.trim(),html:article.outerHTML};
    }
    return body;
  }
  async function setTag(book,add){
    await jfPrefPost({action:'tags',kind:'books',ids:[book.id],tag,add});
    void jfBooksLoad(true);
  }
  async function complete(result,settings,later){
    const {book,restored,missingImages,existing}=result;
    let notice=later?'已加入稍后阅读':restored?'已补全 '+restored+' 张配图':existing?'已打开书架中的本地副本':'';
    if(later){
      try{await setTag(book,true);}
      catch{notice='已保存到书架，未能添加「稍后阅读」标签';}
    }else void jfBooksLoad(true);
    if(settings.onSaved)await settings.onSaved(book);
    else if(!later&&await jfDeskItems.open({kind:'book',id:book.id})===false)
      notice='已保存到书架，请先保存当前编辑再打开';
    if(book.webArchive&&!existing&&!restored)notice=(notice?notice+'，':'')+'正文来自作者公开存档';
    if(missingImages)notice=(notice?notice+'，':'')+missingImages+' 张配图未保存';
    if(notice)unifiedToast(notice);
  }
  async function run(action,later=options.mode==='later'){
    if(pending)return;
    let body;
    try{body=payload(action);}catch(error){message(error.message,true);return;}
    const request=pending=new AbortController(),settings=options;
    failed='';
    if(action==='preview'){preview=null;summary.hidden=true;}
    progress.removeAttribute('value');
    message(action==='repair'?'正在检查缺失配图…':'正在提取正文…');
    render();
    const stop=watch(request,body.job);
    let result;
    try{
      const response=await fetch('/api/reading/'+(action==='preview'?'web-preview':'import-web'),{
        method:'POST',signal:request.signal,headers:{'Content-Type':'application/json'},body:JSON.stringify(body)
      });
      result=await response.json();
      if(pending!==request)return;
      if(!response.ok||!result.ok)throw Error(result.error||'网页导入失败，请检查网址。');
    }catch(error){
      if(pending!==request)return;
      pending=null;failed=action;
      if(body.token&&error.message.includes('过期')){preview=null;failed='preview';summary.hidden=true;}
      render();
      message(error instanceof TypeError||error instanceof SyntaxError?'无法连接本地阅读服务，请稍后重试。':error.message,true);
      return;
    }finally{stop();}
    pending=null;
    if(action==='preview'){
      preview=result;
      const p=result.preview;
      detail(p.title,[p.author,p.date,p.archive?'作者公开存档':new URL(body.url).hostname,p.sections.length+' 节',p.imageCount+' 张配图'],p.preview);
      message(result.existing?'已有本地副本，保存将新增一版。旧版和笔记保留。':
        p.imageCount>48?'最多下载前 48 张配图，其余保留替代文字。':'确认后保存正文并下载配图。');
      render();submit.focus();return;
    }
    cancel();
    try{await complete(result,settings,later);}catch{unifiedToast('文章已保存，请到书架打开');}
  }
  trigger.hidden=false;
  trigger.onclick=()=>show();
  el('Cancel').onclick=cancel;
  dialog.oncancel=event=>{event.preventDefault();cancel();};
  dialog.onkeydown=event=>event.stopPropagation();
  dialog.onclick=event=>{
    if(event.target!==dialog||pending)return;
    const r=dialog.getBoundingClientRect();
    if(event.clientX<r.left||event.clientX>r.right||event.clientY<r.top||event.clientY>r.bottom)cancel();
  };
  form.oninput=()=>{if(!pending)invalidate();};
  form.onsubmit=event=>{event.preventDefault();void run(failed==='repair'?'repair':'save');};
  el('Preview').onclick=()=>run('preview');
  el('Later').onclick=()=>run('save',true);
  el('Repair').onclick=()=>run('repair');
  el('Tag').onclick=async()=>{
    const book=options.book;
    el('Tag').disabled=true;
    try{
      const added=!tagged;
      await setTag(book,added);
      if(options.book===book){cancel();unifiedToast(added?'已加入稍后阅读':'已移出稍后阅读');}
    }catch{if(options.book===book){message('标签保存失败，请重试。',true);render();}}
  };
  el('Paste').onclick=()=>{
    panel('Help','ClipHelp',false);
    panel('Manual','Paste',el('Manual').hidden);
    invalidate();
    if(!el('Manual').hidden)el('Name').focus();
  };
  el('ClipHelp').onclick=()=>{
    if(!el('Manual').hidden){panel('Manual','Paste',false);invalidate();}
    panel('Help','ClipHelp',el('Help').hidden);
  };
  document.addEventListener('jf-web-clip',event=>{
    const clip=event.detail;
    if(!clip||typeof clip.url!=='string'||typeof clip.html!=='string'||!clip.html||
       !/^https?:\/\//i.test(clip.url)||document.querySelector('dialog[open]'))return;
    if(show({clip}))event.preventDefault();
  });
  document.addEventListener('jf-web-saved',()=>{
    if(jfReader.hidden&&document.body.classList.contains('jfBooksMode')&&!document.body.classList.contains('jfNotesMode'))
      void jfBooksLoad(false,true);
  });
  document.addEventListener('jf-web-open',event=>{
    const id=event.detail;
    if(typeof id!=='string'||!/^[a-f0-9]{16}$/.test(id)||document.querySelector('dialog[open]'))return;
    event.preventDefault();
    void jfDeskItems.open({kind:'book',id}).then(opened=>{
      if(opened===false)unifiedToast('已收藏，请先完成当前编辑');
    }).catch(()=>unifiedToast('已收藏，请从书架打开'));
  });
  document.documentElement.dataset.jfWebClip='1';
  document.documentElement.dataset.jfQuickClip='1';
  window.jfWebLibrary={show};
})();
