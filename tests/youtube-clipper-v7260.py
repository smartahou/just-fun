"""Offline MV3 -> receiver -> synthetic MP4. --tool also runs installed yt-dlp
against a local split-track fixture, with no site lookup or real footage."""
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from io import BytesIO
import json
from pathlib import Path
import runpy
import subprocess
import sys
from tempfile import TemporaryDirectory
from threading import Thread
import time
from zipfile import ZipFile

from playwright.sync_api import expect, sync_playwright
from isolated import BUILD, launch, sha, stop, urlopen

action = runpy.run_path(str(Path(__file__).with_name('clipper-action-v7240.py')))
ID = 'Jf_a-Z12345'
WATCH = 'https://www.youtube.com/watch?v='
URL = WATCH + ID
# Keep the packaged code unmodified. Intercept only the downloader's
# process boundary. Never give the test downloader an external URL.
PRELUDE = r"""
;(()=>{
  const cp=require('child_process'),fs=require('fs'),path=require('path'),spawn=cp.spawn;
  cp.spawn=(cmd,args,opts)=>{
    if(cmd!=='yt-dlp')return spawn(cmd,args,opts);
    const url=new URL(args.at(-1)),id=url.searchParams.get('v');
    const probe=args.includes('--simulate');
    if(url.href!=='https://www.youtube.com/watch?v='+id||!args.includes('--ignore-config')||
       !args.includes('--format-sort-force')||!args[args.indexOf('-S')+1].startsWith('res,fps')||
       !args.includes('--no-plugin-dirs')||!args.includes('--no-playlist')||args.at(-2)!=='--'||
       opts.shell||args.some(a=>/cookie/i.test(a)))throw Error('unexpected command');
    fs.appendFileSync(path.join(__dirname,'calls'),(probe?'probe ':'save ')+id+'\n');
    if(id==='missing0001')return spawn('jf-test-missing-yt-dlp',[],opts);
    const p=args.indexOf('--proxy');
    if(p>=0)args.splice(p,2);
    if(id==='Jf_a-Z12345'&&fs.existsSync(path.join(__dirname,'sample.json'))){
      return spawn(cmd,[...args.slice(0,-2),'--proxy','','--load-info-json',path.join(__dirname,'sample.json')],opts);
    }
    return spawn(process.execPath,[path.join(__dirname,'fake.js'),id,String(probe)],opts);
  };
})();
"""

FAKE = r"""
const fs=require('fs'),path=require('path'),id=process.argv[2],probe=process.argv[3]==='true';
if(id==='private0001'){console.error('Private video https://secret.invalid/?token=hidden');process.exit(1);}
if(id==='live0000001')process.exit(0);
const lower=id==='upgrade0001'&&!fs.existsSync(path.join(__dirname,'hd'));
const info={id:id==='changed0001'?'other':id,title:'本地合成测试',channel:'演示频道',duration:2,
  width:lower?320:640,height:lower?180:360,availability:'public',filesize:id==='toolarge001'?9*1024**3:100000};
console.log('JF_META:'+JSON.stringify(info));
if(probe)process.exit(0);
console.log('JF_BYTES:"137" 75000');
console.log('JF_BYTES:"140" 25000');
if(id==='partial0001'){fs.writeFileSync('video.mp4.part','partial');process.exit(1);}
console.log('JF_MERGE:'+id);
fs.copyFileSync(path.join(__dirname,id==='silent00001'?'video.mp4':lower||id==='lowres00001'?'small.mp4':'sample.mp4'),'video.mp4');
console.log('JF_DONE:'+id);
"""


def fixtures(root, server):
    def encode(*args):
        subprocess.run(['ffmpeg', '-nostdin', '-v', 'error', *args], cwd=root, check=True, timeout=30)
    encode('-f', 'lavfi', '-i', 'testsrc2=s=640x360:r=12:d=2', '-c:v', 'libx264', 'video.mp4')
    encode('-f', 'lavfi', '-i', 'sine=duration=2', '-c:a', 'aac', 'audio.m4a')
    encode('-i', 'video.mp4', '-i', 'audio.m4a', '-c', 'copy', 'sample.mp4')
    encode('-i', 'sample.mp4', '-vf', 'scale=320:180', '-c:v', 'libx264', '-c:a', 'copy', 'small.mp4')
    if '--tool' not in sys.argv:
        return
    info = dict(id=ID, title='本地合成测试', channel='演示频道', duration=2, availability='public',
                live_status='not_live', extractor='youtube', extractor_key='Youtube', formats=[])
    for fmt, name, w, h, v, a in [
        ('18', 'small.mp4', 320, 180, 'avc1', 'aac'), ('137', 'video.mp4', 640, 360, 'avc1', 'none'),
        ('140', 'audio.m4a', None, None, 'none', 'aac')
    ]:
        # Give the low-resolution, combined stream a higher extractor preference.
        # The real CLI would otherwise choose it even with an explicit -S res.
        info['formats'].append(dict(format_id=fmt, preference=5 if fmt=='18' else 0,
            url=f'http://127.0.0.1:{server.server_port}/{name}',
            filesize=(root / name).stat().st_size, ext=name.split('.')[1], width=w, height=h, vcodec=v, acodec=a))
    (root / 'sample.json').write_text(json.dumps(info), encoding='utf8')


def api(app, root, library):
    def post(body, expected=200):
        result = app.request.post(app.url + 'api/reading/clip-video', data=body,
                                  headers={'Origin': app.url.rstrip('/')})
        assert result.status == expected, (result.status, result.text())
        return result.json()

    def run(key):
        clip = dict(id='yt-'+key, url=WATCH+key)
        job = post(clip)['job']
        if key == 'upgrade0001':
            assert post(clip)['job'] == job
        for _ in range(180):
            state = app.request.get(app.url + 'api/reading/clip-video?job='+job).json()
            assert 'secret.invalid' not in str(state) and 'token=' not in str(state)
            if state['stage'] != 'downloading':
                return state
            time.sleep(.08)
        raise AssertionError(state)

    valid = dict(id='yt-'+ID, url=URL)
    for data in [dict(valid, id='yt-bad'), dict(valid, url=URL+'&list=bad'), dict(valid, url=WATCH+'other123456'),
                 dict(valid, urls=['https://bad.invalid/']), dict(valid, title='fake'),
                 dict(valid, url=URL.replace('youtube.com', 'youtube.com.test'))]:
        post(data, 400)
    before = set(library.glob('*.mp4'))
    for key, text in [('private0001','不可用'), ('partial0001','失败'), ('lowres00001','清晰度'),
                      ('silent00001','音轨'), ('changed0001','变化'), ('toolarge001','8 GiB'),
                      ('missing0001','未找到 yt-dlp'), ('live0000001','直播')]:
        state = run(key)
        assert state['stage'] == 'failed' and text in state['error'], (key, state)
    assert before == set(library.glob('*.mp4'))
    assert not list(library.rglob('.youtube-*'))
    print('PASS canonical ID only, missing tool, restricted/live, partial, silent, smaller and oversize rejected')
    first = run('upgrade0001')
    assert first['width'] == 320, first
    (root / 'hd').touch()
    second = run('upgrade0001')
    assert second['upgraded'] and second['width'] == 640, second
    assert len(list(library.glob('*.mp4'))) == len(before) + 2
    assert not list(library.rglob('.youtube-*'))
    print('PASS concurrent requests coalesce, HD upgrade retains original')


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
        elif url.startswith(('https://www.youtube.com/', 'https://m.youtube.com/')):
            route.fulfill(content_type='text/html; charset=utf-8', body='<main>模拟视频</main>')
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
        return action['trigger'](tab, worker, badge)

    assert '单个' in click('https://www.youtube.com/playlist?list=wrong', '!')
    assert not clips
    assert '640×360' in click(URL+'&list=playlist&si=private&t=90')
    assert '已收录' in click('https://m.youtube.com/shorts/'+ID+'?feature=share')
    assert clips == [dict(id='yt-'+ID, url=URL)] * 2, clips
    assert (root / 'calls').read_text().splitlines() == ['save '+ID, 'probe '+ID]
    [movie] = library.glob('*.mp4')
    [item] = json.loads(urlopen(origin+'/api/data')[2])['items']
    assert item['sourceUrl'] == URL and item['creator'] == '演示频道' and item['title'] == '本地合成测试'
    assert movie.name.endswith('[yt-'+ID+'].mp4')
    tracks = json.loads(subprocess.check_output(['ffprobe','-v','error','-show_entries',
        'stream=codec_type,width,duration','-of','json',str(movie)]))['streams']
    assert len(tracks)==2 and tracks[0]['width']==640 and tracks[1]['codec_type']=='audio'
    assert all(float(t['duration'])>=1.95 for t in tracks)
    app.bring_to_front()
    app.reload()
    card = app.locator(f'#grid [data-media-key="{item["key"]}"]')
    card.click(button='right', timeout=10000)
    link = app.locator('#unifiedContext [data-context-action="source"]')
    expect(link).to_have_accessible_name('在 YouTube 打开')
    with context.expect_page() as opened:
        link.click()
    original = opened.value
    original.wait_for_load_state()
    assert original.url == URL and original.evaluate('!opener && !document.referrer')
    original.close()
    app.bring_to_front()
    card.locator('.jfMediaOpen').press('Enter')
    app.wait_for_function("""()=>{const v=getCurrentFeedVideo();return v?.videoWidth===640 && v.currentTime>0.15}""",timeout=12000)
    print('PASS installed toolbar, Shorts dedup, title, source, complete A/V and browser playback')
    app.close()
    assert '待导入' in click(WATCH+'offline0001', '…')
    assert len(worker.evaluate('queued()')) == 1
    app=context.new_page()
    app.goto(origin+'/')
    app.wait_for_function("allItems.some(i=>i.sourceUrl?.endsWith('offline0001'))", timeout=15000)
    print('PASS offline save resumes in bound library')
    saved=sha(movie)
    api(app, root, library)
    assert sha(movie)==saved


def main(*, exercise=exercise, fixtures=fixtures, prelude=PRELUDE, fake=FAKE, flags=()):
    with TemporaryDirectory(prefix='jf-architecture-test-yt-') as tmp, sync_playwright() as pw:
        root=Path(tmp)
        library=root/'library'
        library.mkdir()
        server=ThreadingHTTPServer(('127.0.0.1',0),partial(SimpleHTTPRequestHandler,directory=tmp))
        Thread(target=server.serve_forever,daemon=True).start()
        fixtures(root,server)
        script=root/'douyin.js'
        (root/'fake.js').write_text(fake,encoding='utf8')
        script.write_bytes(b"'use strict';\n"+prelude.encode()+BUILD.read_bytes())
        proc,port,log=launch(script,library,root/'home',flags)
        try:
            origin=f'http://127.0.0.1:{port}'
            status,_,data=urlopen(origin+'/api/reading/web-clipper.zip')
            assert status==200
            ext=root/'extension'
            with ZipFile(BytesIO(data)) as archive:
                archive.extractall(ext)
            args=['--no-sandbox','--disable-background-networking','--disable-extensions-except='+str(ext),
                  '--load-extension='+str(ext),'--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1']
            with pw.chromium.launch_persistent_context(root/'profile',channel='chromium',headless=True,args=args) as context:
                exercise(context,root,origin,library)
        finally:
            stop(proc,log)
            server.shutdown()
            server.server_close()


if __name__=='__main__':
    main()
