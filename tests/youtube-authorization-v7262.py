"""Isolated YouTube opt-in test. All account data and videos are synthetic.
--tool runs the installed downloader on loopback, without contacting YouTube.
"""
import json
from pathlib import Path
import runpy
import sys
import time

base = runpy.run_path(str(Path(__file__).with_name('youtube-clipper-v7260.py')))
action = base['action']
WATCH, ID = base['WATCH'], base['ID']
FILENAME = 'JustFun-YouTube.cookies.txt'
JAR = '# Netscape HTTP Cookie File\n#HttpOnly_.youtube.com\tTRUE\t/\tTRUE\t0\tJF_TEST\tSYNTHETIC_SESSION\n'

PRELUDE = r"""
;(()=>{
  const cp=require('child_process'),fs=require('fs'),path=require('path'),spawn=cp.spawn;
  const home=process.env.USERPROFILE,record=value=>fs.appendFileSync(path.join(__dirname,'calls'),value+'\n');
  cp.spawn=(cmd,args,opts)=>{
    if(/powershell\.exe$/i.test(cmd)&&args.some(a=>a.includes('OpenFileDialog'))){
      record('picker');
      const script=args.at(-1);
      if(!script.includes("$dialog.ShowDialog() -eq 'OK'"))throw Error('unrecognized picker');
      // Exercise the Windows Forms setup and UTF-8 result without opening a window.
      const selected=fs.existsSync(path.join(home,'选择.txt'));
      args[args.length-1]=script.replace("$dialog.ShowDialog() -eq 'OK'",selected?'$true':'$false')
        .replace('$dialog.FileName',"(Join-Path $env:USERPROFILE '选择.txt')");
      return spawn(cmd,args,opts);
    }
    if(cmd!=='yt-dlp')return spawn(cmd,args,opts);
    const url=new URL(args.at(-1)),id=url.searchParams.get('v');
    const cookie=args.indexOf('--cookies'),probe=args.includes('--simulate');
    if(url.href!=='https://www.youtube.com/watch?v='+id||!args.includes('--ignore-config')||
       args.some(a=>a.includes('SYNTHETIC_SESSION')||a.includes('cookies-from-browser'))||
       !args.includes('--no-plugin-dirs')||args.at(-2)!=='--'||opts.shell)throw Error('unsafe invocation');
    if(cookie>=0){
      const file=args[cookie+1];
      if(path.dirname(path.dirname(file))!==home||!path.basename(path.dirname(file)).startsWith('.justfun-yt-')||
         !fs.readFileSync(file,'utf8').includes('SYNTHETIC_SESSION')||
         (process.platform!=='win32'&&(fs.statSync(file).mode&0o077)))throw Error('expected private job copy');
    }
    record((cookie>=0?'account ':'anon ')+(probe?'probe ':'save ')+id);
    if((id==='Jf_a-Z12345'&&cookie>=0||id==='unlisted001'||id==='access00001')&&fs.existsSync(path.join(__dirname,id+'.json'))){
      const p=args.indexOf('--proxy');
      if(p>=0)args.splice(p,2);
      return spawn(cmd,[...args.slice(0,-2),'--proxy','','--load-info-json',path.join(__dirname,id+'.json')],opts);
    }
    return spawn(process.execPath,[path.join(__dirname,'fake.js'),id,cookie>=0?'yes':'no',String(probe)],opts);
  };
})();
"""

FAKE = r"""
const fs=require('fs'),path=require('path'),id=process.argv[2],auth=process.argv[3]==='yes';
const fail=message=>{console.error('ERROR: [youtube] '+message+' https://secret.invalid/?token=bad');process.exit(1);};
if(id==='format00001'){
  console.error('WARNING: Sign in for some formats');
  fail('Requested format is not available. Use --list-formats');
}
if(id==='unavail0001')fail('Video unavailable. This video is not available in your country');
if(id==='removed0001')fail('This video has been removed by the uploader');
if(id==='verify00001')fail('Sign in to confirm you’re not a bot');
if(id==='network0001')fail('Unable to download webpage: connection timed out');
if(id==='protect0001')fail('This video is DRM protected. Sign in');
if(id==='access00001'&&!auth){
  console.log('JF_ACCESS:'+JSON.stringify({id,availability:'private'}));
  process.exit(0);
}
if(!auth&&id!=='unlisted001')fail('Sign in to confirm your age');
if(id==='denied00001')fail('Private video. Sign in');
if(id==='expired0001')fail('The provided YouTube account cookies are no longer valid. They have been rotated');
const info={id,availability:auth?'private':'unlisted',title:'合成测试',channel:'演示频道',
  width:640,height:360,duration:2,has_drm:id==='blocked0001',is_live:id==='livestream1'};
console.log('JF_META:'+JSON.stringify(info));
if(process.argv[4]==='true')process.exit(0);
fs.copyFileSync(path.join(__dirname,'sample.mp4'),'video.mp4');
console.log('JF_DONE:'+id);
"""


def fixtures(root, server):
    base['fixtures'](root, server)
    if '--tool' in sys.argv:
        info = json.loads((root/'sample.json').read_text())
        for key in (ID, 'unlisted001', 'access00001'):
            info.update(id=key, availability='unlisted' if key=='unlisted001' else 'private')
            (root/(key+'.json')).write_text(json.dumps(info), encoding='utf8')


def exercise(context, root, origin, library):
    home=root/'home'
    jar=home/FILENAME
    jar.write_text(JAR, encoding='utf8', newline='\n')
    worker = context.service_workers[0] if context.service_workers else context.wait_for_event('serviceworker')
    action['configure_shortcut'](context)
    action['observe_actions'](worker)
    submitted=[]

    def intercept(route):
        url=route.request.url
        if url.startswith((origin+'/', 'chrome-extension://')):
            if url.endswith('/clip-video'):
                submitted.append(route.request.post_data_json)
            route.continue_()
        elif url.startswith(WATCH):
            route.fulfill(content_type='text/html; charset=utf-8',body='<main>本地模拟</main>')
        else:
            route.abort()
    context.route('**/*',intercept)
    app=context.new_page()
    app.goto(origin+'/')
    app.wait_for_function("document.documentElement.dataset.jfQuickClip==='1' && !document.body.classList.contains('jfBooting')")
    library_id=app.request.get(origin+'/api/reading/clip-status').json()['library']
    calls=lambda: (root/'calls').read_text().splitlines()
    clip=lambda key: dict(id='yt-'+key,url=WATCH+key)
    tab=context.new_page()
    tab.goto(WATCH+ID)
    tab.bring_to_front()
    worker.evaluate('observedClicks.length=activatedTabs.length=0')
    steps=[]

    def interact(value):
        steps.append(value)
        if len(steps)==1:
            assert '需要登录' in value and '重试' in value and '授权' not in value and 'cookies.txt' not in value, value
            assert submitted==[clip(ID)] and calls()==['anon save '+ID]
            return "document.querySelector('#guide').click()"
        if len(steps)==2:
            assert FILENAME in value and '用本机授权' in value, value
            return "document.querySelector('#authorize').click()"

    content=action['trigger'](tab,worker,'!',interact=interact)
    assert '视频已存入媒体库' in content and '640×360' in content, content
    assert len(submitted)==2 and set(submitted[1])=={'id','url','youtubeRetry'}, submitted
    assert calls()==['anon save '+ID,'account save '+ID]
    # A native chooser can dismiss the popup. A second toolbar click should
    # recover the completed job by status only, without submitting it again.
    worker.evaluate('observedClicks.length=activatedTabs.length=0')
    assert '640×360' in action['trigger'](tab,worker,reopen=True)
    assert len(submitted)==2 and calls()==['anon save '+ID,'account save '+ID]
    storage=worker.evaluate('chrome.storage.session.get(null)')
    assert 'youtubeRetry' not in str(storage) and not worker.evaluate('queued()')
    assert jar.read_bytes()==JAR.encode() and not list(home.glob('.justfun-yt-*'))
    [movie]=library.glob('*.mp4')
    assert movie.name.endswith('[yt-'+ID+'].mp4')
    print('PASS Chrome login prompt, in-panel setup, explicit one-video retry and MP4 publication')

    def post(data, status=200, bound=True):
        headers={'Origin':origin}
        if bound:
            headers['X-JF-Clip-Library']=library_id
        r=app.request.post(origin+'/api/reading/clip-video',data=data,headers=headers)
        assert r.status==status,(r.text(),data)
        if status!=200:
            return
        job=r.json()['job']
        for _ in range(240):
            state=app.request.get(origin+'/api/reading/clip-video?job='+job).json()
            assert all(s not in str(state) for s in ('secret.invalid','token=bad',str(home),FILENAME,'SYNTHETIC_SESSION'))
            if state['stage']!='downloading':
                assert not list(home.glob('.justfun-yt-*'))
                return job,state
            time.sleep(.08)
        raise AssertionError(state)

    def offer(key):
        job,state=post(clip(key))
        assert state['stage']=='failed' and state.get('youtubeAuth'),state
        return dict(clip(key),youtubeRetry=job)

    post(submitted[1],409)
    for attr in ('cookies','filename','youtubeAuth','session','args'):
        post({**clip(ID),attr:'fake'},400)
    again=offer(ID)
    post(again,409,bound=False)
    post(dict(clip('different01'),youtubeRetry=again['youtubeRetry']),409)
    post(dict(id='bili-BV1dK4y1w7aK-p1',url='https://www.bilibili.com/video/BV1dK4y1w7aK/',
              youtubeRetry=again['youtubeRetry']),409)
    assert post(again)[1]['existing'] and len(list(library.glob('*.mp4')))==1
    assert calls()[-1]=='account probe '+ID
    assert post(clip('unlisted001'))[1]['stage']=='done' and calls()[-1]=='anon save unlisted001'
    assert offer('access00001')
    verify=post(clip('verify00001'))[1]
    assert verify['youtubeAuth']=='file' and '网页完成验证' in verify['error']
    assert not list(home.glob('.justfun-yt-*'))
    for key,why in [('format00001','音画版本'),('unavail0001','不可用'),('removed0001','不可用'),
                    ('network0001','网络'),('protect0001','受保护')]:
        job,state=post(clip(key))
        assert why in state['error'] and 'youtubeAuth' not in state,state
        post(dict(clip(key),youtubeRetry=job),409)
    for key,why in [('denied00001','无权'),('expired0001','失效'),('blocked0001','受保护'),('livestream1','直播')]:
        _,state=post(offer(key))
        assert state['stage']=='failed' and why in state['error'],state
    print('PASS unlisted, private, protected, expired, unavailable and format errors, replay and receiver guards')

    for bad in ['not a jar',JAR.replace('youtube.com','youtube.com.invalid'),JAR.replace('\t0\t','\t1\t'),
                JAR+'example.org\tFALSE\t/\tTRUE\t0\tOTHER\tforeign\n', 'x'*262145]:
        jar.write_text(bad,encoding='utf8')
        _,state=post(offer(ID))
        assert state['stage']=='failed' and state.get('youtubeAuth') and calls()[-1]=='anon probe '+ID,state
    # Missing files must not silently switch an earlier 'use file' consent
    # into a picker request.
    jar.write_text(JAR,encoding='utf8')
    ready=offer(ID)
    jar.unlink()
    assert post(ready)[1]['stage']=='failed' and calls()[-1]=='anon probe '+ID
    if sys.platform=='win32':
        _,state=post(offer(ID))
        assert '取消' in state['error'] and calls()[-1]=='picker',state
        (home/'选择.txt').write_text(JAR,encoding='utf8')
        assert post(offer(ID))[1]['existing']
        assert calls()[-2:]==['picker','account probe '+ID]
        print('PASS Windows picker with simulated selection and cancellation, Unicode file name')
    else:
        _,state=post(offer(ID))
        assert state['youtubeAuth']=='setup' and calls()[-1]=='anon probe '+ID
    assert len(list(library.glob('*.mp4')))==2
    data=app.request.get(origin+'/api/data').text()
    assert not list(library.rglob('.youtube-*')) and not list(home.glob('.justfun-yt-*'))
    for text in [data,str(submitted),str(storage),(home/'server.log').read_text(errors='ignore')]:
        assert all(v not in text for v in ('SYNTHETIC_SESSION','secret.invalid',FILENAME))
    print('PASS reject mixed-site, expired and malformed files, cleanup and no session data in library/API/logs')


if __name__=='__main__':
    base['main'](exercise=exercise,fixtures=fixtures,prelude=PRELUDE,fake=FAKE)
