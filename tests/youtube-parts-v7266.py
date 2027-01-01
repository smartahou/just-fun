"""Check original byte preservation through a real MediaSource with isolated synthetic tracks."""
import base64
import json
import runpy
from pathlib import Path
from tempfile import TemporaryDirectory
import subprocess
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
ID = 'sampleyt001'
WATCH = 'https://www.youtube.com/watch?v=' + ID

def synthetic(root):
    out = {}
    for kind, args in [
        ('video', ['-i','testsrc2=s=640x360:r=24:d=4','-an','-c:v','libx264','-preset','ultrafast','-g','24']),
        ('audio', ['-i','sine=duration=4:sample_rate=48000','-vn','-c:a','aac'])
    ]:
        path = root / (kind + '.mp4')
        subprocess.run(['ffmpeg','-nostdin','-v','error','-f','lavfi',*args,'-movflags','dash+empty_moov',
                        '-frag_duration','1000000',str(path)],check=True,timeout=20)
        out[kind] = path.read_bytes()
    return out

def html(tracks):
    response = dict(playabilityStatus=dict(status='OK'),videoDetails=dict(videoId=ID,lengthSeconds='4',
        title='隔离测试',author='测试者'),streamingData=dict(serverAbrStreamingUrl='PRIVATE',
        adaptiveFormats=[dict(width=640,height=360,itag=137,mimeType='video/mp4')]))
    data = {key:base64.b64encode(val).decode() for key,val in tracks.items()}
    return """<div id="movie_player"><video muted class="html5-main-video"></video></div><script>
    const info=window.ytInitialPlayerResponse="""+json.dumps(response)+""",media="""+json.dumps(data)+""";
    const root=document.querySelector('#movie_player'),film=document.querySelector('video');
    const before=[MediaSource.prototype.addSourceBuffer,URL.createObjectURL,SourceBuffer.prototype.appendBuffer];
    root.getVideoData=()=>({video_id:info.videoDetails.videoId});
    root.getPlayerResponse=()=>info;
    root.loadVideoById=(id,start)=>{
      if(id!==info.videoDetails.videoId||start!==0)throw Error('Unexpected resume');
      const ms=new MediaSource();
      film.src=URL.createObjectURL(ms);
      ms.addEventListener('sourceopen',()=>{
        ms.duration=4;
        for(const [type,mime] of [['video','video/mp4; codecs="avc1.42c01e"'],['audio','audio/mp4; codecs="mp4a.40.2"']]){
          const sb=ms.addSourceBuffer(mime),data=Uint8Array.from(atob(media[type]),v=>v.charCodeAt(0));
          if(window.resumeHistory&&type==='audio')sb.timestampOffset=2;
          const cuts=[0,10,4096,data.length];
          let i=0;
          const append=()=>{if(i<3)sb.appendBuffer(data.subarray(cuts[i],cuts[++i]))};
          sb.addEventListener('updateend',append);append();
        }
      });
    };
    </script>"""

def check(page, tracks):
    page.route('**/*',lambda route: route.fulfill(content_type='text/html',body=html(tracks)) if route.request.url==WATCH else route.abort())
    page.goto(WATCH)
    for path in ['youtube.js','youtube-parts.js']:
        script = ROOT/'extensions/web-clipper'/path
        if script.exists():
            page.add_script_tag(path=script)
    assert page.evaluate("typeof jfYouTubeParts==='function'"), 'missing explicit original segment transfer'
    def call(command):
        return page.evaluate("([cmd,id])=>jfYouTubeParts(cmd,id,'test')",[command,ID])
    for extra in ['isPrivate','isLive','isUpcoming','isPaid','isRental','isMembersOnly']:
        page.evaluate('key=>info.videoDetails[key]=true',extra)
        assert call('start').get('error'),extra
        page.evaluate('key=>delete info.videoDetails[key]',extra)
    result=call('start')
    assert not result.get('error'),result
    buffers={'video':bytearray(),'audio':bytearray()}
    for _ in range(100):
        msg=call('next')
        assert not msg.get('error'),str(msg)[:100]
        if msg.get('data'):
            buf=base64.b64decode(msg['data'],validate=True)
            assert 0<len(buf)<=524288
            buffers[msg['track']].extend(buf)
        elif msg.get('end'):
            break
        else:
            page.wait_for_timeout(60)
    else:
        raise AssertionError(str(msg)[:120])
    assert buffers==tracks
    call('stop')
    assert page.evaluate("before.every((f,i)=>f===[MediaSource.prototype.addSourceBuffer,URL.createObjectURL,SourceBuffer.prototype.appendBuffer][i])")
    print('PASS real browser SourceBuffer MP4, exact bytes from typed array slices, cleanup, restricted player excluded')

def popup(context,root,origin,library):
    base = runpy.run_path(str(Path(__file__).with_name('youtube-player-v7263.py')))
    action = base['action']
    worker = context.service_workers[0] if context.service_workers else context.wait_for_event('serviceworker')
    action['configure_shortcut'](context)
    action['observe_actions'](worker)
    app = context.new_page()
    app.goto(origin+'/')
    app.wait_for_function("document.documentElement.dataset.jfQuickClip==='1' && !document.body.classList.contains('jfBooting')")
    page = context.new_page()
    tracks=synthetic(root)
    page.route('**/*',lambda route: route.fulfill(content_type='text/html',body=html(tracks)) if route.request.url==WATCH else route.abort())
    page.goto(WATCH)
    page.bring_to_front()
    worker.evaluate('observedClicks.length=activatedTabs.length=0')
    def save_from_panel(text):
        if '已存入媒体库' in text:
            return
        assert '分段保存' in text and '静音' in text and '从头加载' in text,text
        assert 'iiiLab' not in text and 'PRIVATE' not in text,text
        return "document.querySelector('#parts').click()"
    # Withhold both tracks to keep a cancellable transfer at 0%.
    page.evaluate("() => { window.originalLoad=root.loadVideoById; root.loadVideoById=()=>{}; }")
    def cancel_from_panel(text):
        if '分段保存已取消' in text:
            return
        return save_from_panel(text)+""";
          const cancel=setInterval(()=>{
            const stop=document.querySelector('#stopParts'), meter=document.querySelector('#partsMeter');
            if(!stop.hidden&&!meter.hidden&&document.body.innerText.includes('0%')){
              clearInterval(cancel);
              stop.click();
            }
          },20);"""
    result=action['trigger'](page,worker,'!',interact=cancel_from_panel)
    assert '分段保存已取消' in result and not list(library.glob('*yt-'+ID+'*.mp4')),result
    assert worker.evaluate('segmentRuns.size')==0
    # A live page may resume after loadVideoById, despite requesting t=0.
    # The worker must discard that startup data and bind both new tracks
    # in a fresh document, before movie_player exists.
    page.evaluate("() => { root.loadVideoById=window.originalLoad; window.resumeHistory=true; }")
    def fresh_document(route):
        body="<html><body><script>setTimeout(()=>{"+\
             "const host=document.createElement('div');document.body.appendChild(host);"+\
             "host.innerHTML="+json.dumps(html(tracks).split('<script>')[0])+";"+\
             html(tracks).split('<script>')[1].split('</script>')[0]+\
             "root.loadVideoById(info.videoDetails.videoId,0);},600)</script></body></html>"
        route.fulfill(content_type='text/html',body=body)
    page.route(WATCH+'&t=0s',fresh_document)
    worker.evaluate('observedClicks.length=activatedTabs.length=0')
    result=action['trigger'](page,worker,'!',interact=save_from_panel,reopen=True)
    assert '已存入媒体库' in result,result
    assert page.url==WATCH+'&t=0s',page.url
    result=worker.evaluate("""async () => {
      const [tab]=await chrome.tabs.query({active:true,lastFocusedWindow:true});
      return [await chrome.action.getBadgeText({tabId:tab.id}),await chrome.action.getTitle({tabId:tab.id}),(await chrome.tabs.get(tab.id)).mutedInfo.muted];
    }""")
    print('segment action',result)
    assert result[0]=='✓' and not result[2],result
    [movie]=library.glob('*yt-'+ID+'*.mp4')
    for track,kind in [('video','v'),('audio','a')]:
        def packets(path):
            return subprocess.check_output(['ffprobe','-v','error','-select_streams',kind+':0','-show_packets',
                '-show_entries','packet=data_hash','-show_data_hash','sha256','-of','csv=p=0',str(path)],timeout=15)
        assert packets(movie)==packets(root/(track+'.mp4'))
    assert 'PRIVATE' not in str(worker.evaluate('chrome.storage.session.get(null)'))
    print('PASS MV3 action, library publication, original A/V packet hashes')

if __name__=='__main__':
    with TemporaryDirectory(prefix='jf-architecture-test-yt-raw-') as tmp, sync_playwright() as pw:
        browser=pw.chromium.launch(channel='chromium',headless=True,args=['--disable-background-networking'])
        try:
            check(browser.new_page(),synthetic(Path(tmp)))
        finally:
            browser.close()
    prev=runpy.run_path(str(Path(__file__).with_name('youtube-player-v7263.py')))
    prev['base']['main'](exercise=popup,fixtures=lambda *_:None,prelude=prev['base']['PRELUDE'],fake=prev['FAKE'])
