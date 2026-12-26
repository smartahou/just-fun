(() => {
  // Web imports write to the local library. Relay and LAN readers can only
  // open copies that have already been saved.
  if(window.jfRelayClient||!['127.0.0.1','localhost','[::1]'].includes(location.hostname))return;
  const trigger=document.getElementById('jfWebImport'),dialog=document.getElementById('jfWebDialog');
  const form=dialog.querySelector('form'),input=document.getElementById('jfWebUrl');
  const submit=document.getElementById('jfWebSubmit'),status=document.getElementById('jfWebStatus');
  const hint='文章存入本地「网页收藏」，可离线阅读。';
  let pending=null;

  function render(message=hint,error=false){
    input.readOnly=submit.disabled=!!pending;
    submit.textContent=pending?'正在导入…':'保存并阅读';
    status.textContent=message;
    status.classList.toggle('error',error);
  }
  function cancel(){
    pending?.abort();
    pending=null;
    dialog.close();
  }
  trigger.hidden=false;
  trigger.onclick=()=>{
    form.reset();
    render();
    dialog.showModal();
  };
  document.getElementById('jfWebCancel').onclick=cancel;
  dialog.oncancel=event=>{event.preventDefault();cancel();};
  dialog.onkeydown=event=>event.stopPropagation();
  dialog.onclick=event=>{
    if(event.target!==dialog||pending)return;
    const r=dialog.getBoundingClientRect();
    if(event.clientX<r.left||event.clientX>r.right||event.clientY<r.top||event.clientY>r.bottom)cancel();
  };
  input.oninput=()=>{if(!pending&&status.classList.contains('error'))render();};
  form.onsubmit=async event=>{
    event.preventDefault();
    if(pending)return;
    const url=input.value.trim();
    if(!/^https?:\/\//i.test(url)||!input.validity.valid){
      render('请输入以 https:// 或 http:// 开头的完整文章网址。',true);
      input.focus();return;
    }
    const request=new AbortController();
    pending=request;
    render('正在提取正文和配图，请稍候。');
    let result;
    try{
      const response=await fetch('/api/reading/import-web',{
        method:'POST',signal:request.signal,headers:{'Content-Type':'application/json'},body:JSON.stringify({url})
      });
      result=await response.json();
      if(!response.ok||!result.ok||!result.book?.id)throw Error(result.error||'未能导入网页，请检查网址。');
    }catch(error){
      if(pending!==request)return;
      pending=null;
      render(error instanceof TypeError||error instanceof SyntaxError?'无法连接本地阅读服务，请稍后重试。':error.message,true);
      input.focus();return;
    }
    if(pending!==request||!dialog.open)return;
    pending=null;
    dialog.close();
    void jfBooksLoad(true);
    void jfDeskOpenReader(result.book.id);
    if(result.missingImages)unifiedToast('已打开本地副本，'+result.missingImages+' 张配图未保存');
    else if(result.existing)unifiedToast('已打开书架中的本地副本');
  };
})();
