"""Only synthetic PNGs in a new temporary library. No external server or library arguments."""
import base64, json, os, pathlib, subprocess, tempfile, time, urllib.request, urllib.error
from contextlib import contextmanager
from playwright.sync_api import sync_playwright
from isolated import BUILD, launch, stop

PNG = base64.b64decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=')

@contextmanager
def server(tmp, lib):
    hook = tmp / 'disk.cjs'
    hook.write_text("""
const fs=require('node:fs'),path=require('node:path'),write=fs.writeFileSync;
fs.writeFileSync=function(file,...args){
  if(String(file).includes('data.json.tmp-') && fs.existsSync(path.join(__dirname,'full')))
    throw Object.assign(new Error('synthetic disk full'),{code:'ENOSPC'});
  return write.call(this,file,...args);
};
""", encoding='utf8')
    prior = os.environ.get('NODE_OPTIONS')
    os.environ['NODE_OPTIONS'] = '--require="' + hook.as_posix() + '"'
    try:
        proc, port, log = launch(BUILD, lib, tmp / 'home')
    finally:
        if prior is None:
            del os.environ['NODE_OPTIONS']
        else:
            os.environ['NODE_OPTIONS'] = prior
    origin = f'http://127.0.0.1:{port}'
    def api(route, status=200, **payload):
        assert proc.poll() is None and origin+'/' in (tmp/'home/server.log').read_text(encoding='utf8',errors='ignore')
        req = urllib.request.Request(origin+'/api/'+route,
            data=json.dumps(payload).encode() if payload else None,
            headers={'Origin':origin,'Content-Type':'application/json'})
        try:
            with urllib.request.urlopen(req, timeout=10) as response:
                assert response.status == status
                return json.load(response)
        except urllib.error.HTTPError as exc:
            assert exc.code == status, (route, exc.code, exc.read())
    try:
        api.origin = origin
        yield api
    finally:
        stop(proc,log)

def rows(api,count):
    for _ in range(140):
        data = api('data')
        if data['scanStatus']=='ready' and len(data['items'])==count:
            return data['items']
        time.sleep(.15)
    raise AssertionError((data['scanStatus'],len(data['items']),count))

with tempfile.TemporaryDirectory(prefix='jf-architecture-test-identity-') as td:
    tmp=pathlib.Path(td)
    lib=tmp/'library'
    lib.mkdir()
    dirs=[lib,lib/'data',lib/'album']
    for i,d in enumerate(dirs):
        d.mkdir(exist_ok=True)
        (d/f'{i}.png').write_bytes(PNG)
    with server(tmp,lib) as api:
        initial={r['originalName']:r['key'] for r in rows(api,3)}
        for i,d in enumerate(dirs):
            key=initial[f'{i}.png']
            assert api('media-rename',key=key,name=f'old{i}')['ok']
        for i,d in reversed(list(enumerate(dirs))):
            (d/f'{i}.png').write_bytes(PNG+b'new')
        both=rows(api,6)
        assert len({r['key'] for r in both})==6, 'path reuse must not alias the previous file'
        keys={r['originalName']:r['key'] for r in both}
        for i in range(3):
            assert keys[f'old{i}.png']==initial[f'{i}.png']
        fresh=keys['0.png']
        (tmp/'full').touch()
        api('media-rename',500,key=fresh,name='失败.png')
        assert (lib/'0.png').read_bytes()==PNG+b'new' and not (lib/'失败.png').exists()
        assert next(r for r in api('data')['items'] if r['key']==fresh)['originalName']=='0.png'
        api('update-text',500,key=fresh,field='title',value='must not persist')
        assert next(r for r in api('data')['items'] if r['key']==fresh)['title']!='must not persist'
        (tmp/'full').unlink()
        assert api('media-tags',key=fresh,tags=['new'])['ok']
    with server(tmp,lib) as api:
        current={r['key']:r for r in rows(api,6)}
        assert set(current)==set(keys.values())
        assert current[fresh]['tags']==['new'] and not current[initial['0.png']].get('tags')
        assert current[fresh]['title']!='must not persist'
        assert api('delete',key=fresh)['ok']
        assert api('media-delete-batch',keys=[keys['1.png'],keys['2.png']])['deleted']==2
        for i,d in enumerate(dirs):
            assert (d/f'old{i}.png').read_bytes()==PNG and not (d/f'{i}.png').exists()
        assert api('media-move',keys=[keys['old2.png']],target='data')['moved']==1
        (lib/'album/old2.png').write_bytes(PNG+b'reused')
        (lib/'rescan.png').write_bytes(PNG)
        moved=[r for r in rows(api,5) if r['originalName']=='old2.png']
        assert len(moved)==2 and len({r['key'] for r in moved})==2
        assert next(r for r in moved if r['relativeDir']=='data')['key']==keys['old2.png']
print('PASS original-name identity, path reuse, disk-full rollback, restart, tag, single/batch delete and move')

with tempfile.TemporaryDirectory(prefix='jf-architecture-test-hls-identity-') as td:
    tmp=pathlib.Path(td)
    lib=tmp/'library'
    lib.mkdir()
    playlist=lib/'Second.m3u8'
    playlist.write_text('#EXTM3U\n#EXT-X-TARGETDURATION:8\n#EXTINF:8.0,\nmissing.ts\n#EXT-X-ENDLIST\n')
    subprocess.run(['ffmpeg','-loglevel','error','-f','lavfi','-i','testsrc2=size=128x128:rate=12:duration=8',
                    '-c:v','libvpx-vp9','-speed','8',str(lib/'First.webm')],check=True,timeout=40)
    with server(tmp,lib) as api, sync_playwright() as pw:
        good,bad=sorted(rows(api,2),key=lambda row:row['title'])
        assert bad['hlsReady'] is False
        api('delete',409,key=bad['key'])
        api('media-delete-batch',409,keys=[good['key'],bad['key']])
        assert playlist.is_file() and (lib/'First.webm').is_file()
        browser=pw.chromium.launch(executable_path='/usr/bin/chromium',headless=True,args=['--no-sandbox'])
        page=browser.new_page()
        page.goto(api.origin,wait_until='domcontentloaded')
        page.wait_for_function("allItems.length===2")
        page.evaluate("""()=>{
          const q=[...allItems].sort((a,b)=>a.title.localeCompare(b.title));
          jfPipSession=jfPipBuild(q,0,null);
          jfPipSession.video.muted=true;
          jfPipLoad(jfPipSession);
        }""")
        page.wait_for_function('jfPipSession.video.currentTime>0.1')
        page.evaluate('()=>jfPipStep(jfPipSession,1)')
        # Chromium can report the previous currentSrc even after unloading.
        # Check actual decoder state, detached source and disabled writes.
        page.wait_for_function("""()=>{const s=jfPipSession,v=s.video;
          return s.index===1 && v.paused && v.currentTime===0 && !v.getAttribute('src')
            && v.networkState===v.NETWORK_EMPTY && v.readyState===v.HAVE_NOTHING
            && s.status.textContent && s.favorite.disabled && s.rating.disabled;}""")
        page.evaluate('()=>jfPipStep(jfPipSession,-1)')
        page.wait_for_function("""()=>{const s=jfPipSession;
          return s.index===0 && s.video.currentTime>0.1 && !s.favorite.disabled && !s.rating.disabled;}""")
        browser.close()
print('PASS single/batch HLS protection, unavailable PiP target and return to normal playback')
