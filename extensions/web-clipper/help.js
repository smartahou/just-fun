const messages=new Map([
  ['missing',['还没找到本机书房','请启动 Just Fun，用当前浏览器打开电脑上的本机主页，等加载完成后回到文章再试。']],
  ['multiple',['打开了多个书房','请只保留要接收文章的 Just Fun 标签页，再回到文章点击扩展图标。']],
  ['busy',['书房暂时无法接收','请回到 Just Fun，完成当前操作，确认网页导入功能可用后再试。']],
  ['size',['文章太长了','请在原网页中选中想保留的段落，再点击扩展图标。']],
  ['select',['没有识别出正文','请在原网页上选中至少 24 个正文字符，再点击扩展图标。']],
  ['private',['正在编辑文字','为保护隐私，采集器会跳过输入框和编辑区。请先点击正文，再试一次。']],
  ['unsupported',['暂不支持此页面','请在普通浏览窗口中打开公开的 HTTP 或 HTTPS 文章页，避免使用带有登录凭证的网址。']],
  ['changed',['页面已发生变化','请确认文章和 Just Fun 仍然打开，回到文章再试。']]
]);
const [heading,message]=messages.get(location.hash.slice(1))||messages.get('missing');
document.getElementById('heading').textContent=heading;
document.getElementById('message').textContent=message;
document.querySelector('button').addEventListener('click',()=>window.close());
