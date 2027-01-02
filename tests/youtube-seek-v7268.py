"""Drive real Chromium MSE through a late ad-related interruption and a nonzero retry.

The MV3 popup, local receiver and remux come from the packaged build. Only
the player and its media are synthetic, in an isolated profile and library.
"""
import base64
import json
from pathlib import Path
import runpy
from unittest.mock import patch

from playwright.sync_api import BrowserType

player = runpy.run_path(str(Path(__file__).with_name('youtube-player-v7263.py')))
resume = runpy.run_path(str(Path(__file__).with_name('youtube-resume-v7268.py')))
action, key = player['action'], player['ID']
watch = player['WATCH'] + key


def fixture(source, work=key):
    def encode(data):
        return base64.b64encode(data).decode('ascii')

    media = {kind: dict(init=encode(init), parts=list(map(encode, parts)))
             for kind, (_, init, parts) in source.items()}
    response = dict(playabilityStatus=dict(status='OK'),
                    videoDetails=dict(videoId=work, lengthSeconds=str(resume['SECONDS']), title='测试断点'),
                    streamingData=dict(serverAbrStreamingUrl='PRIVATE',
                                       adaptiveFormats=[dict(width=320, height=180, mimeType='video/mp4')]))
    return """<div id="movie_player"><video muted class="html5-main-video"></video></div>
    <script>
    const info=window.ytInitialPlayerResponse=""" + json.dumps(response) + """;
    const tracks=""" + json.dumps(media) + """;
    const root=document.querySelector('#movie_player'), film=root.querySelector('video');
    const loads=[], decode=data=>Uint8Array.from(atob(data),c=>c.charCodeAt(0));
    root.getVideoData=()=>({video_id:info.videoDetails.videoId});
    root.getPlayerResponse=()=>info;
    root.loadVideoById=(id,from)=>{
      if(id!==info.videoDetails.videoId || loads.length>=2 || (loads.length && !from))
        throw Error('unexpected restart from zero');
      const entry={from,bytes:0};
      loads.push(entry);
      const ms=new MediaSource();
      film.src=URL.createObjectURL(ms);
      ms.addEventListener('sourceopen',()=>{
        ms.duration=Number(info.videoDetails.lengthSeconds);
        for(const [kind,mime] of [['video','video/mp4; codecs="avc1.64000c"'],
                                  ['audio','audio/mp4; codecs="mp4a.40.2"']]){
          const sb=ms.addSourceBuffer(mime), track=tracks[kind];
          // The first player has no data past ~60s. Its replacement
          // delivers only the init and the range near the requested seek.
          const range=from?track.parts.slice(from-1):track.parts.slice(0,60);
          const parts=[track.init,...range].map(decode);
          const data=new Uint8Array(parts.reduce((length,x)=>length+x.length,0));
          let at=0;
          for(const piece of parts){ data.set(piece,at); at+=piece.length; }
          entry.bytes+=data.length;
          sb.appendBuffer(data);
          if(!from && kind==='audio' && !window.waitForPause){
            // The extension advances within both loaded tracks after the
            // queue drains. At that point a short ad reuses one buffer.
            film.addEventListener('seeking',()=>{
              entry.cut=film.currentTime;
              root.classList.add('ad-showing');
              try{sb.appendBuffer(decode(track.parts[0]));}
              finally{root.classList.remove('ad-showing');}
            },{once:true});
          }
        }
      },{once:true});
    };
    </script>"""


def popup_button(page, worker, button):
    # A background click closes the panel. A pause click is available only
    # during a busy state. Neither can use the helper waiting for a result.
    cdp = page.context.new_cdp_session(page)
    url = worker.url.replace('clipper.js', 'popup.html')
    try:
        for event in ('rawKeyDown', 'keyUp'):
            cdp.send('Input.dispatchKeyEvent', dict(type=event, key='Y', code='KeyY',
                     windowsVirtualKeyCode=ord('Y'), nativeVirtualKeyCode=ord('Y'), modifiers=2 | 8))
        for _ in range(100):
            targets = [t for t in cdp.send('Target.getTargets')['targetInfos'] if t['url'] == url]
            if targets:
                break
            page.wait_for_timeout(50)
        [target] = targets
        session = cdp.send('Target.attachToTarget', {'targetId': target['targetId']})['sessionId']
        # Use the real popup control as soon as Chrome shows it.
        expression = """(()=>{
          const poll=setInterval(()=>{
            const button=document.getElementById('""" + button + """');
            if(button && button.getClientRects().length && !button.disabled){
              clearInterval(poll);button.click();
            }
          },20);
        })()"""
        cdp.send('Target.sendMessageToTarget', {'sessionId': session, 'message': json.dumps({
            'id': 1, 'method': 'Runtime.evaluate', 'params': {'expression': expression}})})
    finally:
        cdp.detach()


def pause_and_resume(context, worker, source, library):
    work = 'pauseyt0001'
    url = player['WATCH'] + work
    src = url + '&list=PRIVATE'
    viewer = url + '&t=12s'
    body = fixture(source, work)

    def route(request):
        if request.request.url == src:
            request.fulfill(content_type='text/html', body=body)
        elif request.request.url == viewer:
            request.fulfill(content_type='text/html', body='<title>Watching</title>')
        else:
            request.abort()

    context.route('https://www.youtube.com/**', route)
    page = context.new_page()
    page.goto(src)
    page.bring_to_front()
    page.evaluate('window.waitForPause=true; film.currentTime=12.75')
    tab_id = worker.evaluate('chrome.tabs.query({active:true,lastFocusedWindow:true}).then(([t])=>t.id)')
    with context.expect_page(timeout=12000) as opened:
        popup_button(page, worker, 'backgroundParts')
    other = opened.value
    other.wait_for_url(viewer, timeout=8000)
    assert other.url == viewer, other.url
    page.wait_for_function('loads.length===1 && film.currentTime>55', timeout=12000)
    tab = worker.evaluate('id=>chrome.tabs.get(id)', tab_id)
    assert not tab['active'] and tab['mutedInfo']['muted'] and tab['url'] == src, tab
    assert not other.evaluate("!!window[Symbol.for('justfun.youtube.parts')]")
    page.bring_to_front()
    popup_button(page, worker, 'pauseParts')
    page.wait_for_function("!window[Symbol.for('justfun.youtube.parts')]", timeout=10000)
    assert not list(library.glob('*yt-' + work + '*.mp4'))

    def continue_once(text):
        if '已存入媒体库' not in text:
            assert '已暂停' in text and '继续保存' in text, text
            return "document.querySelector('#parts').click()"

    result = action['popup_text'](page, worker, interact=continue_once)
    loads = page.evaluate('loads')
    assert '已存入媒体库' in result and len(loads) == 2, (result, loads)
    assert 45 <= loads[1]['from'] <= 49, loads
    assert not worker.evaluate('id=>chrome.tabs.get(id).then(t=>t.mutedInfo.muted)', tab_id)
    assert other.url == viewer
    verify(library, work, source)
    print('PASS background tab at viewing position, muted source, popup pause and continue', loads)


def verify(library, work, source):
    [movie] = library.glob('*yt-' + work + '*.mp4')
    packets = resume['fixtures']['packets']
    for kind, (track, _, _) in source.items():
        original = packets(track, kind[0])[1]
        stream, saved = packets(movie, kind[0])
        assert abs(float(stream['duration']) - resume['SECONDS']) < .12, stream
        assert original == saved, (kind, len(original), len(saved))


def exercise(context, root, origin, library):
    worker = context.service_workers[0] if context.service_workers else context.wait_for_event('serviceworker')
    action['configure_shortcut'](context)
    action['observe_actions'](worker)
    app = context.new_page()
    app.goto(origin + '/')
    app.wait_for_function("document.documentElement.dataset.jfQuickClip==='1' && !document.body.classList.contains('jfBooting')")
    source = next(resume['tracks'](root))
    body = fixture(source)
    page = context.new_page()
    page.route('**/*', lambda route: route.fulfill(content_type='text/html', body=body)
               if route.request.url == watch else route.abort())
    page.goto(watch)
    page.bring_to_front()
    worker.evaluate('observedClicks.length=activatedTabs.length=0')
    clicked = False

    def save_once(text):
        nonlocal clicked
        if not clicked:
            assert '分段保存' in text, text
            clicked = True
            return "document.querySelector('#parts').click()"

    result = action['trigger'](page, worker, '!', interact=save_once)
    loads = page.evaluate('loads')
    assert '已存入媒体库' in result, (result, loads)
    first, retry = loads
    assert first['from'] == 0 and 58 <= first['cut'] <= 61, loads
    assert 45 <= retry['from'] <= 49 and 0 < retry['bytes'] < first['bytes'] / 2, loads
    assert worker.evaluate('segmentRuns.size') == 0
    assert not page.evaluate("!!window[Symbol.for('justfun.youtube.parts')]")
    verify(library, key, source)
    print('PASS packaged MV3 late ad interruption, one nonzero seek, original A/V packet hashes', loads)
    pause_and_resume(context, worker, source, library)


if __name__ == '__main__':
    # A browser-created tab can start navigation before route interception.
    # The disposable profile must never send non-loopback traffic off-box.
    launch = BrowserType.launch_persistent_context

    def offline(self, *args, **kwargs):
        kwargs['proxy'] = dict(server='http://127.0.0.1:1', bypass='127.0.0.1,localhost')
        return launch(self, *args, **kwargs)

    with patch.object(BrowserType, 'launch_persistent_context', offline):
        player['base']['main'](exercise=exercise, fixtures=lambda *_: None,
                               prelude=player['base']['PRELUDE'], fake=player['FAKE'])
