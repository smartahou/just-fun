"""Offline Bilibili collector. --extractor adds the real yt-dlp Python
extractor, format selection and muxer using synthetic pages and loopback A/V."""
import json
from pathlib import Path
import runpy
import subprocess
import sys
import time

from playwright.sync_api import expect
from isolated import urlopen

base = runpy.run_path(str(Path(__file__).with_name('youtube-clipper-v7260.py')))
action = base['action']
BV = 'BV1dK4y1w7aK'
ROOT = 'https://www.bilibili.com/video/'
URL = ROOT + BV + '/'

PRELUDE = r"""
;(()=>{
  const cp=require('child_process'),fs=require('fs'),path=require('path'),spawn=cp.spawn;
  cp.spawn=(cmd,args,opts)=>{
    if(cmd!=='yt-dlp')return spawn(cmd,args,opts);
    const url=new URL(args.at(-1)),work=url.pathname.split('/')[2],part=url.searchParams.get('p')||'1';
    if(url.origin!=='https://www.bilibili.com'||args.at(-2)!=='--'||opts.shell||
       args[args.indexOf('--use-extractors')+1]!=='BiliBili'||!args.includes('--no-playlist')||
       !args.includes('--ignore-config')||!args.includes('--no-plugin-dirs')||
       !args.includes('--format-sort-force')||args.some(a=>/cookie/i.test(a)))throw Error('unexpected command');
    const probe=args.includes('--simulate');
    fs.appendFileSync(path.join(__dirname,'calls'),(probe?'probe ':'save ')+work+' '+part+'\n');
    const driver=path.join(__dirname,'extractor.py');
    if(fs.existsSync(driver)&&['BV1dK4y1w7aK','av12345'].includes(work)&&Number(part)<=2){
      const proxy=args.indexOf('--proxy');
      if(proxy>=0)args.splice(proxy,2);
      return spawn(PYTHON,['-B',driver,'--proxy','',...args],opts);
    }
    return spawn(process.execPath,[path.join(__dirname,'fake.js'),work,part],opts);
  };
})();
""".replace('PYTHON', json.dumps(sys.executable))

FAKE = r"""
const fs=require('fs'),path=require('path'),[work,part]=process.argv.slice(2);
const bv='BV1dK4y1w7aK';
if(part==='5'){console.error('HTTP Error 412: https://example.invalid/?token=private');process.exit(1);}
const id=part==='3'?bv+'_p1':part==='4'?bv:part==='7'?'BV1aK4y1w7aK_p7':
  work==='BV1xK4y1w7aK'?work:bv+'_p'+part;
const info={id,_old_archive_ids:['bilibili 12345_part'+part],title:'测试投稿 p0'+part+' 演示',
  uploader:'测试作者',width:640,height:360,duration:2,availability:part==='6'?'premium_only':'public'};
console.log('JF_META:'+JSON.stringify(info));
fs.copyFileSync(path.join(__dirname,part==='1'?'part1-mux.mp4':'sample.mp4'),'video.mp4');
console.log('JF_DONE:'+id);
"""

# Exercise the installed extractor with a two-part page. All web requests
# are replaced by data here, only the locally generated streams use sockets.
DRIVER = r"""
import json
from types import SimpleNamespace
import yt_dlp
from yt_dlp.extractor.bilibili import BiliBiliIE
origin='http://127.0.0.1:PORT/'
pages=[{'page':i, 'cid':100+i, 'part':'演示'+str(i)} for i in [1,2]]
state=dict(videoData=dict(bvid='BV1dK4y1w7aK',aid=12345,cid=101,pages=pages,title='测试投稿'),
           upData=dict(name='测试作者'))
def html(self,url,*args,**kwargs):
    return '<script>window.__INITIAL_STATE__='+json.dumps(state)+';</script>',SimpleNamespace(url=url)
def play(self,video,cid,*args,**kwargs):
    assert cid in (101,102)
    v=dict(mimeType='video/mp4',codecs='avc1.64001e',frameRate='12')
    return dict(timelength=2000,dash=dict(
      video=[dict(v,id=16,width=320,height=180,bandwidth=1200000,baseUrl=origin+'small.mp4'),
             dict(v,id=32,width=640,height=360,bandwidth=480000,baseUrl=origin+('part1.mp4' if cid==101 else 'video.mp4'))],
      audio=[dict(id=30280,mimeType='audio/mp4',codecs='mp4a.40.2',bandwidth=128000,baseUrl=origin+'audio.m4a')]))
old=yt_dlp.YoutubeDL.urlopen
def local(self,req):
    if not req.url.startswith(origin):raise AssertionError('non-fixture request')
    return old(self,req)
yt_dlp.YoutubeDL.urlopen=local
BiliBiliIE._download_webpage_handle=html
BiliBiliIE._download_json=lambda self,url,*a,**kw: {'data':pages} if 'pagelist' in url else {}
BiliBiliIE._download_playinfo=play
yt_dlp.main()
"""


def fixtures(root, server):
    base['fixtures'](root, server)
    for args in [
        ['-f','lavfi','-i','color=blue:s=640x360:r=12:d=2','-c:v','libx264','part1.mp4'],
        ['-i','part1.mp4','-i','audio.m4a','-c','copy','part1-mux.mp4'],
    ]:
        subprocess.run(['ffmpeg','-nostdin','-v','error',*args],cwd=root,check=True,timeout=30)
    if '--extractor' in sys.argv:
        (root/'extractor.py').write_text(DRIVER.replace('PORT', str(server.server_port)), encoding='utf8')


def exercise(context, root, origin, library):
    worker = context.service_workers[0] if context.service_workers else context.wait_for_event('serviceworker')
    action['configure_shortcut'](context)
    action['observe_actions'](worker)
    clips = []

    def intercept(route):
        url = route.request.url
        if url.startswith((origin+'/', 'chrome-extension://')):
            if url.endswith('/clip-video'):
                clips.append(route.request.post_data_json)
            route.continue_()
        elif url.startswith((ROOT, 'https://m.bilibili.com/video/')):
            route.fulfill(content_type='text/html; charset=utf-8', body='<main>模拟投稿</main>')
        else:
            route.abort()
    context.route('**/*', intercept)
    app = context.new_page()
    app.goto(origin+'/')
    app.wait_for_function("document.documentElement.dataset.jfQuickClip==='1' && !document.body.classList.contains('jfBooting')")

    def click(url, badge='✓'):
        tab = context.new_page()
        tab.goto(url)
        tab.bring_to_front()
        worker.evaluate('observedClicks.length=activatedTabs.length=0')
        return action['trigger'](tab,worker,badge)

    assert '单条投稿' in click(URL+'?p=0','!')
    assert not clips
    assert '640×360' in click(URL+'?p=2&spm_id_from=discard&t=72')
    assert clips == [dict(id='bili-'+BV+'-p2',url=URL+'?p=2')], clips
    assert '已收录' in click(ROOT+'av12345/?p=2')
    assert '640×360' in click(ROOT+'av12345/')
    assert '已收录' in click(URL.replace('www.', 'm.')+'?p=1')
    assert (root/'calls').read_text().splitlines()==[
        'save '+BV+' 2','probe av12345 2','probe av12345 1','save '+BV+' 1','probe '+BV+' 1']
    items = json.loads(urlopen(origin+'/api/data')[2])['items']
    assert len(items)==2 and {i['sourceUrl'] for i in items}=={URL,URL+'?p=2'}, items
    assert all(i['creator']=='测试作者' and '测试投稿' in i['title'] for i in items)
    item=next(i for i in items if i['sourceUrl']==URL+'?p=2')
    assert item['originalName'].endswith('[bili-'+BV+'-p2].mp4')
    tracks=json.loads(subprocess.check_output(['ffprobe','-v','error','-show_entries',
        'stream=codec_type,width,duration','-of','json',origin+item['mediaUrl']],timeout=15))['streams']
    assert tracks[0]['width']==640 and tracks[1]['codec_type']=='audio'
    assert all(float(t['duration'])>=1.95 for t in tracks)
    def picture(source):
        return subprocess.check_output(['ffmpeg','-v','error','-nostdin','-i',str(source),
            '-map','0:v:0','-f','hash','-hash','sha256','-'],timeout=15)
    expected={URL:picture(root/'part1.mp4'), URL+'?p=2':picture(root/'video.mp4')}
    assert len(set(expected.values()))==2
    for row in items:
        assert picture(origin+row['mediaUrl']) == expected[row['sourceUrl']]
    print('PASS decoded P1 and P2 frame hashes match distinct originals')
    app.bring_to_front()
    app.reload()
    card=app.locator(f'#grid [data-media-key="{item["key"]}"]')
    card.click(button='right',timeout=10000)
    source=app.locator('#unifiedContext [data-context-action="source"]')
    expect(source).to_have_accessible_name('在 B 站打开')
    with context.expect_page() as opened:
        source.click()
    original=opened.value
    original.wait_for_load_state()
    assert original.url==URL+'?p=2' and original.evaluate('!opener && !document.referrer')
    original.close()
    app.bring_to_front()
    card.locator('.jfMediaOpen').press('Enter')
    app.wait_for_function("()=>{const v=getCurrentFeedVideo();return v?.videoWidth===640 && v.currentTime>0.1}",timeout=12000)
    print('PASS installed Bilibili popup, selected part, canonical AV/BV dedup, uploader, highest A/V and original part link')

    def post(work, part, expected=200, **extra):
        data={'id':f'bili-{work}-p{part}', 'url':ROOT+work+'/'+(f'?p={part}' if part>1 else ''), **extra}
        result=app.request.post(origin+'/api/reading/clip-video',data=data,headers={'Origin':origin})
        assert result.status==expected, result.text()
        if expected!=200:
            return
        job=result.json()['job']
        for _ in range(120):
            state=app.request.get(origin+'/api/reading/clip-video?job='+job).json()
            if state['stage']!='downloading':
                return state
            time.sleep(.08)
        raise AssertionError(state)
    for args in [dict(url=URL),dict(url=URL+'?p=3'),dict(url=URL+'?p=2&t=10'),
                 dict(url=URL.replace('com','com.net')+'?p=2'),dict(urls=['https://example.invalid/'])]:
        post(BV,2,400,**args)
    for work,part,why in [(BV,3,'分 P'),(BV,4,'分 P'),(BV,5,'拒绝'),(BV,6,'公开'),
                           (BV,7,'分 P'),('av67890',2,'分 P')]:
        result=post(work,part)
        assert result['stage']=='failed' and why in result['error'] and 'token=' not in str(result),result
    assert len(json.loads(urlopen(origin+'/api/data')[2])['items'])==2
    assert post('BV1xK4y1w7aK',1)['stage']=='done'
    assert not list(library.rglob('.bilibili-*'))
    print('PASS single-part ID, part mismatch, unverified AV, 412, restricted, canonical-only requests and cleanup')


if __name__=='__main__':
    base['main'](exercise=exercise, fixtures=fixtures, prelude=PRELUDE, fake=FAKE,
                 flags=['--hash'] if '--hash' in sys.argv else [])
