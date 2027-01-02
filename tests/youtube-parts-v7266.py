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
          if(window.midroll)cuts.splice(3,0,window.breakOffsets[type]);
          let i=0;
          const append=()=>{
            if(i===cuts.length-1)return;
            const push=()=>sb.appendBuffer(data.subarray(cuts[i],cuts[++i]));
            if(window.midroll&&i===3)window.midroll(push);
            else push();
          };
          sb.addEventListener('updateend',append);append();
        }
      });
    };
    </script>"""

def midroll(root,tracks):
    # Play a separate, deliberately different clip. Hold the two main tracks
    # after their first fragment, then let the same SourceBuffers continue.
    path=root/'ad.mp4'
    subprocess.run(['ffmpeg','-nostdin','-v','error','-f','lavfi','-i','color=red:s=320x180:r=24:d=1.5',
                    '-an','-c:v','libx264','-preset','ultrafast','-movflags','dash+empty_moov',str(path)],
                   check=True,timeout=20)
    offsets={k:v.index(b'moof',v.index(b'moof')+4)-4 for k,v in tracks.items()}
    assert min(offsets.values())>4096,offsets
    return """
    window.breakOffsets="""+json.dumps(offsets)+""";
    const resume=[];
    window.midroll=push=>{
      if(resume.push(push)!==2)return;
      const ad=document.createElement('video'),source=new MediaSource();
      root.classList.add('ad-showing','ad-interrupting');
      const original=root.getVideoData;
      root.getVideoData=()=>({video_id:'samplead001'});
      ad.className='html5-main-video';
      ad.muted=true;
      root.prepend(ad);
      ad.addEventListener('ended',()=>{
        window.adEnded=ad.currentTime;
        ad.remove();
        root.getVideoData=original;
        root.classList.remove('ad-showing','ad-interrupting');
        for(const next of resume)next();
      });
      source.addEventListener('sourceopen',()=>{
        const sb=source.addSourceBuffer('video/mp4; codecs="avc1.42c01e"');
        sb.addEventListener('updateend',()=>source.endOfStream(),{once:true});
        sb.appendBuffer(Uint8Array.from(atob('"""+base64.b64encode(path.read_bytes()).decode()+"""'),v=>v.charCodeAt(0)));
        ad.play();
      },{once:true});
      ad.src=URL.createObjectURL(source);
    };
    """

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
    # Even an ad already playing when the action opens must lead to a
    # cancellable wait. Do not start a transfer or touch that player.
    page.evaluate("""() => {
      root.classList.add('ad-showing');window.startedDuringAd=false;
      root.loadVideoById=()=>{window.startedDuringAd=true;};
    }""")
    worker.evaluate('observedClicks.length=activatedTabs.length=0')
    def cancel_ad(text):
        if '分段保存已取消' in text:
            return
        return save_from_panel(text)+""";
          const cancel=setInterval(()=>{
            const stop=document.querySelector('#stopParts');
            if(!stop.hidden&&document.querySelector('#title').innerText.includes('广告')){
              clearInterval(cancel);
              stop.click();
            }
          },20);"""
    result=action['trigger'](page,worker,'!',interact=cancel_ad,reopen=True)
    assert '分段保存已取消' in result and not page.evaluate('window.startedDuringAd'),result
    assert not list(library.glob('*yt-'+ID+'*.mp4'))
    page.evaluate("root.classList.remove('ad-showing')")
    print('PASS opening during pre-roll, waiting and cancelling without touching the player')
    # A live page may resume after loadVideoById, despite requesting t=0.
    # The worker must discard that startup data and bind both new tracks
    # in a fresh document, before movie_player exists.
    page.evaluate("() => { root.loadVideoById=window.originalLoad; window.resumeHistory=true; }")
    interrupt=midroll(root,tracks)
    def fresh_document(route):
        body="<html><body><script>setTimeout(()=>{"+\
             "const host=document.createElement('div');document.body.appendChild(host);"+\
             "host.innerHTML="+json.dumps(html(tracks).split('<script>')[0])+";"+\
             html(tracks).split('<script>')[1].split('</script>')[0]+interrupt+\
             "root.loadVideoById(info.videoDetails.videoId,0);},600)</script></body></html>"
        route.fulfill(content_type='text/html',body=body)
    page.route(WATCH+'&t=0s',fresh_document)
    worker.evaluate('observedClicks.length=activatedTabs.length=0')
    worker.evaluate("""()=>{
      globalThis.adPanel=[];
      chrome.runtime.onMessage.addListener((msg,sender)=>{
        if(sender.url===chrome.runtime.getURL('popup.html')&&msg.adSnapshot)adPanel.push(msg.adSnapshot);
      });
    }""")
    def observe_ad(text):
        click=save_from_panel(text)
        if click:
            return """new MutationObserver(()=>{
              const title=document.querySelector('#title').innerText,stop=document.querySelector('#stopParts');
              if(title.includes('广告'))chrome.runtime.sendMessage({adSnapshot:{title,
                canStop:!!stop.getClientRects().length&&!stop.disabled}});
            }).observe(document.body,{childList:true,subtree:true});"""+click
    result=action['trigger'](page,worker,'!',interact=observe_ad,reopen=True)
    assert '已存入媒体库' in result,result
    snapshots=worker.evaluate('adPanel')
    assert any(item['canStop'] for item in snapshots),snapshots
    assert page.evaluate('window.adEnded>=1.4')
    print('PASS visible, cancellable mid-roll wait and return to the original player',snapshots[0])
    assert page.url==WATCH+'&t=0s',page.url
    result=worker.evaluate("""async () => {
      const [tab]=await chrome.tabs.query({active:true,lastFocusedWindow:true});
      return [await chrome.action.getBadgeText({tabId:tab.id}),await chrome.action.getTitle({tabId:tab.id}),(await chrome.tabs.get(tab.id)).mutedInfo.muted];
    }""")
    print('segment action',result)
    assert result[0]=='✓' and not result[2],result
    worker.evaluate('observedClicks.length=activatedTabs.length=0')
    receipt=action['trigger'](page,worker,'✓',reopen=True)
    assert '已存入媒体库' in receipt and '640×360' in receipt,receipt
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
