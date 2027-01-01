// A local, user-supplied Netscape file for one YouTube job. Neither the
// extension nor the HTTP API can provide a path, browser profile or cookie.
const jfYoutubeFile=path.join(os.homedir(),'JustFun-YouTube.cookies.txt');
function jfYoutubeMode(){
  if(fs.existsSync(jfYoutubeFile))return 'file';
  return process.platform==='win32'?'pick':'setup';
}
function jfYoutubeLogin(message){
  return Object.assign(new JfVideoImportError(message),{youtubeAuth:jfYoutubeMode()});
}

async function jfYoutubePick(){
  // Native picker, not an upload to a local web page. The typed path never
  // becomes part of a command. Return UTF-8 as ASCII even on a GBK console.
  const command=String.raw`
    $ErrorActionPreference = 'Stop'
    Add-Type -AssemblyName System.Windows.Forms
    $dialog = New-Object System.Windows.Forms.OpenFileDialog
    $dialog.Title = 'Just Fun · 仅为当前 YouTube 视频选择授权文件'
    $dialog.Filter = 'YouTube cookies.txt (*.txt)|*.txt'
    if ($dialog.PSObject.Properties['AddToRecent']) { $dialog.AddToRecent = $false }
    if ($dialog.ShowDialog() -eq 'OK') {
      [Console]::Write([Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($dialog.FileName)))
    }`;
  const shell=path.join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe');
  const {stdout}=await runCommand(shell,['-NoProfile','-NonInteractive','-STA','-Command',command],{cwd:os.homedir(),captureStdout:true,timeoutMs:120000})
    .catch(()=>{throw jfYoutubeLogin('未能选择授权文件 · 可改用固定位置');});
  if(!stdout)throw jfYoutubeLogin('已取消选择授权文件');
  return Buffer.from(stdout,'base64').toString('utf8');
}

function jfYoutubeCheckJar(data){
  const lines=data.replace(/^\uFEFF/,'').split(/\r?\n/);
  if(!/^# (?:Netscape )?HTTP Cookie File\b/.test(lines[0]))throw jfYoutubeLogin('请使用 Netscape 格式的 YouTube 授权文件');
  let active=false;
  for(const raw of lines){
    if(!raw.trim()||raw.startsWith('#')&&!raw.startsWith('#HttpOnly_'))continue;
    const fields=raw.replace(/^#HttpOnly_/,'').split('\t');
    const [host,subdomains,route,secure,expires,name,value]=fields;
    if(fields.length!==7||!/^(TRUE|FALSE)$/.test(subdomains)||!/^(TRUE|FALSE)$/.test(secure)||
       !route.startsWith('/')||!name||!/^\d*$/.test(expires)||/[\r\n\0]/.test(raw))
      throw jfYoutubeLogin('授权文件格式有误 · 请更新 YouTube 授权文件');
    if(!/^\.?(?:[a-z0-9-]+\.)*youtube\.com$/i.test(host))
      throw jfYoutubeLogin('请使用只含 youtube.com 的授权文件');
    if(value&&(!Number(expires)||Number(expires)>Date.now()/1000))active=true;
  }
  if(!active)throw jfYoutubeLogin('授权文件为空或已过期 · 请更新 YouTube 授权文件');
  return lines.join(os.EOL);
}

// yt-dlp writes back to --cookies. Use a private, single-job copy outside
// the library, never the original file. Also clean up on orderly shutdown.
const jfYoutubeCopies=new Set();
function jfYoutubeDiscard(file){
  if(!jfYoutubeCopies.has(file))return;
  try{
    fs.rmSync(file,{force:true});
    fs.rmdirSync(path.dirname(file));
    jfYoutubeCopies.delete(file);
  }catch{} // Retry on exit if a local tool still holds the file.
}
process.on('exit',()=>{for(const file of jfYoutubeCopies)jfYoutubeDiscard(file);});

async function jfYoutubeSession(mode){
  const input=mode==='pick'?await jfYoutubePick():jfYoutubeFile;
  let file;
  try{
    if(!path.isAbsolute(input)||!input.toLowerCase().endsWith('.txt')||
       process.platform==='win32'&&!/^[A-Za-z]:\\/.test(input))throw Error();
    const library=await fs.promises.realpath(targetDir);
    const home=await fs.promises.realpath(os.homedir());
    for(const location of [home,await fs.promises.realpath(input)]){
      const relative=path.relative(library,location);
      if(!path.isAbsolute(relative)&&relative!=='..'&&!relative.startsWith('..'+path.sep))
        throw jfYoutubeLogin('请将授权文件和用户主目录放在媒体库之外');
    }
    const info=await fs.promises.lstat(input);
    if(!info.isFile()||info.size>256*1024)throw Error();
    const handle=await fs.promises.open(input,fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW||0));
    let data;
    try{
      const stat=await handle.stat();
      if(stat.ino!==info.ino||stat.dev!==info.dev||stat.size!==info.size)throw Error();
      const buf=Buffer.alloc(info.size+1);
      const {bytesRead}=await handle.read(buf);
      if(bytesRead!==info.size)throw Error();
      data=jfYoutubeCheckJar(buf.toString('utf8',0,bytesRead));
    }finally{await handle.close();}
    const dir=fs.mkdtempSync(path.join(home,'.justfun-yt-'));
    file=path.join(dir,'session.txt');
    jfYoutubeCopies.add(file);
    fs.writeFileSync(file,data,{mode:0o600,flag:'wx'});
    return file;
  }catch(error){
    jfYoutubeDiscard(file);
    if(error instanceof JfVideoImportError)throw error;
    throw jfYoutubeLogin('无法读取授权文件 · 请检查位置、格式与权限');
  }
}
