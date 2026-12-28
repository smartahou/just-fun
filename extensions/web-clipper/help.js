const messages=new Map([
  ['direct',['无痕窗口直接保存','请在同一浏览器打开本机 Just Fun。无痕收藏不会进入待导入列表，普通窗口的待导入内容请在普通窗口管理。']],
  ['pending',['待导入','打开本机 Just Fun 即可自动重试。文章保留 12 小时，视频链接保留 10 分钟。']],
  ['missing',['还没找到本机书房','请启动 Just Fun，用当前浏览器打开电脑上的本机主页，等加载完成后回到文章再试。']],
  ['multiple',['打开了多个书房','请只保留要接收文章的 Just Fun 标签页，再回到文章点击扩展图标。']],
  ['busy',['书房暂时无法接收','请回到 Just Fun，完成当前操作，确认网页导入功能可用后再试。']],
  ['size',['文章太长了','请在原网页中选中想保留的段落，再点击扩展图标。']],
  ['select',['没有识别出正文','请在原网页上选中至少 24 个正文字符，再点击扩展图标。']],
  ['private',['正在编辑文字','为保护隐私，采集器会跳过输入框和编辑区。请先点击正文，再试一次。']],
  ['unsupported',['暂不支持此页面','请打开公开的 HTTP 或 HTTPS 文章页，避免使用带有登录凭证的网址。']],
  ['changed',['页面已发生变化','请确认文章和 Just Fun 仍然打开，回到文章再试。']]
]);
const [heading,message]=messages.get(location.hash.slice(1))||messages.get('missing');
document.getElementById('heading').textContent=heading;
document.getElementById('message').textContent=message;
document.getElementById('close').addEventListener('click',()=>window.close());

if(location.hash==='#pending'){
  const list=document.getElementById('items'),retry=document.getElementById('retry');
  const status=document.getElementById('message');
  status.setAttribute('role','status');
  let pendingTimer,revision=0;
  async function refresh(options={}){
    const turn=++revision;
    clearTimeout(pendingTimer);
    const items=await chrome.runtime.sendMessage(options);
    if(turn!==revision)return;
    if(items.some(item=>item.busy))pendingTimer=setTimeout(()=>refresh(),1500);
    status.textContent=items.length?message:'没有待导入的内容';
    list.hidden=retry.hidden=!items.length;
    list.replaceChildren();
    for(const {key,title,busy} of items){
      const row=document.createElement('li'),label=document.createElement('span'),button=document.createElement('button');
      label.textContent=label.title=title;
      button.textContent=busy?'导入中':'移除';
      button.disabled=busy;
      button.setAttribute('aria-label',button.textContent+' '+title);
      button.onclick=()=>refresh({remove:key});
      row.append(label,button);
      list.append(row);
    }
  }
  retry.onclick=()=>refresh({retry:true});
  chrome.runtime.onMessage.addListener(message=>{if(message.refreshed)void refresh();});
  chrome.storage.onChanged.addListener((changes,area)=>{
    if(area==='session'&&Object.keys(changes).some(k=>k.startsWith('clip:')))void refresh();
  });
  void refresh();
}
