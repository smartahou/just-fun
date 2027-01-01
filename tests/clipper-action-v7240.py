"""Trigger the installed MV3 action via Chromium's shortcut UI and activeTab.

Run after building, with Playwright's full Chromium and FFmpeg. All profiles,
library files and synthetic pages are disposable. The extension ZIP is untouched.
"""
from io import BytesIO
import json
from pathlib import Path
import re
import runpy
import subprocess
from tempfile import TemporaryDirectory
from zipfile import ZipFile

from playwright.sync_api import expect, sync_playwright
from isolated import BUILD, launch, sha, stop, urlopen


ARTICLE = 'https://article.test/spring'
FEED = 'https://www.douyin.com/recommend'
DISCOVER = 'https://www.douyin.com/jingxuan'
WORK = '7390102030405060708'
DISCOVER_ID = '7390102030405060709'
CDN = 'https://v3-web.douyinvod.com/'
VIDEO = {'aweme_id': WORK, 'desc': '春日样片', 'video': {'bit_rate': [
    {'bit_rate': rate, 'play_addr': {'url_list': [CDN + name]}}
    for rate, name in [(900, 'low'), (11000, 'high-b'), (1900, 'medium')]
]}}


def video_info(file):
    raw = subprocess.check_output(['ffprobe', '-v', 'error', '-select_streams', 'v:0',
                                   '-show_entries', 'stream=width,height,bit_rate', '-of', 'json',
                                   str(file)], timeout=10)
    [track] = json.loads(raw)['streams']
    return {key: int(track[key]) for key in ('width', 'height', 'bit_rate')}


def configure_shortcut(context):
    settings = context.new_page()
    settings.goto('chrome://extensions/shortcuts')
    settings.locator('cr-icon-button#edit').click()
    settings.keyboard.press('Control+Shift+Y')
    expect(settings.get_by_role('textbox')).to_have_value(re.compile(r'Ctrl\s*\+\s*Shift\s*\+\s*Y'))
    settings.close()


def popup_text(source, worker, retry=False, interact=None):
    # A browser-action popup is a separate, short-lived Chromium target.
    # Read the visible panel, then dismiss it before the next shortcut.
    cdp = source.context.new_cdp_session(source)
    url = worker.url.replace('clipper.js', 'popup.html')
    try:
        [popup] = [t for t in cdp.send('Target.getTargets')['targetInfos'] if t['url'] == url]
        session = cdp.send('Target.attachToTarget', {'targetId': popup['targetId']})['sessionId']
        replies = []
        cdp.on('Target.receivedMessageFromTarget', lambda e: replies.append(json.loads(e['message'])))
        for i in range(1, 161):
            cdp.send('Target.sendMessageToTarget', {'sessionId': session, 'message': json.dumps({
                'id': i, 'method': 'Runtime.evaluate', 'params': {
                    'expression': "document.body.dataset.state!=='busy' && document.body.innerText"}})})
            source.wait_for_timeout(50)
            for row in replies:
                if row.get('id') == 1000:
                    assert 'exceptionDetails' not in row.get('result', {}), row
                value = row.get('result', {}).get('result', {}).get('value')
                if value:
                    if interact:
                        expression=interact(value)
                        if expression:
                            cdp.send('Target.sendMessageToTarget', {'sessionId':session,'message':json.dumps({
                                'id':1000,'method':'Runtime.evaluate','params':{'expression':expression}})})
                            replies.clear()
                            break
                    if retry:
                        assert '打开作品详情' in value and '重试' in value and '最高清晰度' in value, value
                        print('popup', value, flush=True)
                        # The source finishes rendering while the panel stays
                        # open. Retry must re-read this work and deliver once.
                        source.evaluate("""video=>{
                          const node=document.createElement('script');
                          node.type='application/json';node.textContent=JSON.stringify(video);
                          document.body.append(node);
                        }""", VIDEO)
                        cdp.send('Target.sendMessageToTarget', {'sessionId': session, 'message': json.dumps({
                            'id': 1000, 'method': 'Runtime.evaluate',
                            'params': {'expression': "document.getElementById('retry').click()"}})})
                        replies.clear()
                        retry = False
                        break
                    cdp.send('Target.closeTarget', {'targetId': popup['targetId']})
                    source.wait_for_timeout(450)
                    return value
        raise AssertionError('no visible result in the action popup')
    finally:
        cdp.detach()


def observe_actions(worker):
    # Observe native events only. Do not call the worker's collection functions.
    worker.evaluate("""() => {
      globalThis.observedClicks = [];
      globalThis.activatedTabs = [];
      chrome.runtime.onMessage.addListener((message,sender) => {
        if(sender.url===chrome.runtime.getURL('popup.html') && message.capture)
          chrome.tabs.get(message.tabId).then(tab => observedClicks.push(tab.url));
      });
      chrome.tabs.onActivated.addListener(({tabId}) => activatedTabs.push(tabId));
    }""")


def trigger(source, worker, expected='✓', retry=False, interact=None, reopen=False):
    # No source host permissions. Navigation to the other origin must also
    # revoke the previous activeTab grant, even when reusing the same tab.
    tab_id, url, private = worker.evaluate("""async () => {
      const [tab] = await chrome.tabs.query({active:true,lastFocusedWindow:true});
      return [tab.id,tab.url ?? null,tab.incognito];
    }""")
    assert url==(source.url if reopen else None),url
    # Playwright keyboard.press alone misses the browser-level accelerator.
    # Send a native key code as well as CDP's virtual key code to dispatch it.
    cdp = source.context.new_cdp_session(source)
    try:
        for event in ('rawKeyDown', 'keyUp'):
            cdp.send('Input.dispatchKeyEvent', dict(type=event, key='Y', code='KeyY',
                     windowsVirtualKeyCode=ord('Y'), nativeVirtualKeyCode=ord('Y'), modifiers=2 | 8))
    finally:
        cdp.detach()
    for _ in range(100):
        state = worker.evaluate("""async tabId => {
          const tab = await chrome.tabs.get(tabId);
          return [tab.active,tab.url,await chrome.action.getBadgeText({tabId}),
                  await chrome.action.getTitle({tabId}),observedClicks,activatedTabs];
        }""", tab_id)
        active, granted, badge, title, clicks, activated = state
        assert active and not activated, state
        if clicks and (badge in ('!', '✓') or title.startswith('已加入待导入')):
            break
        source.wait_for_timeout(100)
    assert granted == source.url and clicks == [source.url] and badge == expected, state
    content = popup_text(source, worker, retry, interact)
    if interact:
        return content
    if '?modal_id=' in source.url and '未识别到当前视频' in content:
        assert '打开作品详情' in content and '重试' in content, content
    if '/video/' in source.url:
        assert '打开作品详情' not in content, content
        if '不允许下载' in content:
            assert '重试' not in content, content
    if private:
        assert '无痕' in content and '待导入' not in content, content
    if retry:
        assert worker.evaluate('observedClicks') == [source.url, source.url]
        print('retry popup', content, flush=True)
        assert '视频已存入媒体库' in content and '720×1280' in content and '11 kbps' in content, content
        assert '最高清晰度' not in content, content
        return content
    assert 'Just Fun' in content and title.split(' · ')[0] in content, (title, content)
    print('popup', content, flush=True)
    return title


def exercise(context, root, origin, library):
    worker = context.service_workers[0] if context.service_workers else context.wait_for_event('serviceworker')
    assert worker.evaluate("chrome.runtime.getManifest().action.default_popup === 'popup.html'")
    configure_shortcut(context)
    unexpected, public_requests = [], []

    def intercept(route):
        url = route.request.url
        if url.startswith((origin + '/', 'chrome-extension://')):
            route.continue_()
        elif url in (ARTICLE, ARTICLE + '/offline'):
            route.fulfill(content_type='text/html; charset=utf-8', body=(
                '<title>河畔的春天</title><article><p>河边的杨树长出了第一片叶子，'
                '附近的居民带着孩子来散步。晚霞从桥的一端飘到了另一端。</p></article>'))
        elif url == FEED:
            incomplete = {**VIDEO, 'video': {'bit_rate': [{'bit_rate': 11000}]}}
            route.fulfill(content_type='text/html; charset=utf-8', body=(
                f'<div data-e2e="feed-active-video" data-e2e-vid="{WORK}"><video></video></div>'
                f'<script>window._ROUTER_DATA = {json.dumps(incomplete)};</script>'))
        elif url == ARTICLE + '/empty':
            route.fulfill(content_type='text/html', body='<main>short</main>')
        elif url == DISCOVER:
            route.fulfill(content_type='text/html', body=(
                f'<div data-e2e="feed-active-video" data-e2e-vid="{DISCOVER_ID}"><video></video></div>'))
        elif url == 'https://www.douyin.com/video/' + DISCOVER_ID:
            public_requests.append(route.request.headers)
            data = {**VIDEO, 'aweme_id': DISCOVER_ID}
            route.fulfill(content_type='text/html', body=(
                '<img src="/not-requested"><script>throw Error("must not run")</script>'
                f'<script type="application/json">{json.dumps(data)}</script>'))
        else:
            unexpected.append(url)
            route.abort()

    context.route('**/*', intercept)
    app = context.new_page()
    app.goto(origin + '/')
    app.wait_for_function("document.documentElement.dataset.jfQuickClip==='1' && !document.body.classList.contains('jfBooting')")
    source = context.new_page()
    source.goto(ARTICLE)
    source.bring_to_front()
    observe_actions(worker)
    with app.expect_request('**/api/reading/import-web') as saved:
        assert '文章已收藏' in trigger(source, worker)
    payload = saved.value.post_data_json
    assert payload['url'] == ARTICLE and payload['quick'] and '杨树' in payload['html'], payload
    assert len(list(library.rglob('*.epub'))) == 1
    expect(app.locator('#jfReader')).to_be_hidden()
    expect(app.locator('#jfWebDialog')).to_be_hidden()

    source.goto(FEED)
    worker.evaluate('observedClicks.length = 0')
    with app.expect_request('**/api/reading/clip-video') as saved:
        trigger(source, worker, '!', retry=True)
    payload = saved.value.post_data_json
    assert payload['id'] == WORK and payload['bitrate'] == 11000 and payload['urls'] == [CDN + 'high-b'], payload
    assert (root / 'requests').read_text().splitlines() == [CDN + 'high-b']
    [movie] = library.glob('*.mp4')
    assert sha(movie) == sha(root / 'fixture.mp4')
    source.goto(ARTICLE + '/empty')
    worker.evaluate('observedClicks.length = 0')
    assert '24' in trigger(source, worker, '!')
    # A feed can expose the work ID and no list of renditions. Only read
    # metadata for that same public work, with no credentials or referrer.
    context.add_cookies([dict(name='fixture', value='local', url=DISCOVER)])
    source.goto(DISCOVER)
    worker.evaluate('observedClicks.length = 0')
    with app.expect_request('**/api/reading/clip-video') as saved:
        assert '视频已存入媒体库' in trigger(source, worker)
    [headers] = public_requests
    assert 'cookie' not in headers and 'referer' not in headers
    payload = saved.value.post_data_json
    assert payload['id'] == DISCOVER_ID and payload['urls'] == [CDN + 'high-b'], payload
    assert len(list(library.glob('*.mp4'))) == 2
    app.close()
    source.goto(ARTICLE + '/offline')
    worker.evaluate('observedClicks.length = 0')
    assert '同一浏览器' in trigger(source, worker, '…')
    assert worker.evaluate('queued().then(items=>items.length)') == 1
    assert not unexpected, unexpected


def exercise_detail(context, root, origin, library):
    # The first detail response is consumed by the web player. Repeating
    # the very same request can return HTTP 200 with a zero-length body.
    worker = context.service_workers[0] if context.service_workers else context.wait_for_event('serviceworker')
    configure_shortcut(context)
    observe_actions(worker)
    site = 'https://www.douyin.com'
    detail = site + '/aweme/v1/web/aweme/detail/?aweme_id='
    public, denied, missing, invalid, stale, playing = [str(7390102030405060720 + i) for i in range(6)]
    seen = set()
    smaller = video_info(root / 'smaller.mp4')
    larger = video_info(root / 'fixture.mp4')
    assert smaller['bit_rate'] > larger['bit_rate'], (smaller, larger)
    print('Measured MP4 tracks', smaller, larger)

    def intercept(route):
        url = route.request.url
        if url.startswith((origin + '/', 'chrome-extension://')):
            route.continue_()
        elif url == CDN + 'high-b':
            route.fulfill(content_type='video/mp4', path=root / 'fixture.mp4')
        elif url.startswith(site + '/video/'):
            route.fulfill(content_type='text/html', body="""
              <div data-e2e="video-detail"><div data-e2e="player-container"><video></video></div></div>
              <script>
              fetch('/aweme/v1/web/aweme/detail/?aweme_id='+location.pathname.split('/').pop())
                .then(r=>r.json()).then(({aweme_detail:w})=>{
                  const awemeInfo={awemeId:w.aweme_id,desc:w.desc,...w.visibility,
                    download:{allowDownload:w.video_control.allow_download,url:'https://v3-web.douyinvod.com/unrelated'},
                    authenticationToken:'not-for-export',video:{bitRateList:w.video.bit_rate.map(s=>({
                      bitRate:s.bit_rate,width:s.play_addr.width,height:s.play_addr.height,
                      playAddr:s.play_addr.url_list.map(src=>({src})),playerAccessKey:'private'
                    }))}};
                  const player=document.querySelector('[data-e2e="player-container"]');
                  player.__reactFiber$fixture={return:{return:{memoizedProps:{awemeInfo}}}};
                  window.ready=true;
                });
              </script>""")
        elif url.startswith(detail):
            item = url[len(detail):]
            if item in seen:
                route.fulfill(status=200, body='')
                return
            seen.add(item)
            high = [] if item == invalid else [CDN + 'high-a', CDN + 'high-b']
            variants = [{'bit_rate': rate, 'play_addr': {'url_list': addresses}}
                        for rate, addresses in [(900, [CDN + 'low']), (11000, high), (1800, [CDN + 'medium'])]]
            if item in (public, playing):
                # Both renditions are downloadable. Only the 720p tier is
                # acceptable, even when its preferred address returns 403.
                variants = [{'bit_rate': track['bit_rate'], 'play_addr': {
                    'width': track['width'], 'height': track['height'], 'url_list': [CDN + name for name in names]}}
                    for track, names in [(smaller, ['higher-rate']), (larger, ['high-b', 'unavailable'])]]
                if item == playing:
                    variants = variants[:1]
            route.fulfill(json={'aweme_detail': {
                'aweme_id': public if item == stale else item, 'desc': '春日样片',
                'visibility': {'isPrivate': False, 'isFriendLimit': False,
                               'status': {'privateStatus': 0, 'isProhibited': False}} if item == public else {},
                'video_control': {'allow_download': item not in (public, denied)},
                'video': {'bit_rate': [] if item == missing else variants}}})
        else:
            route.abort()

    context.route('**/*', intercept)
    app = context.new_page()
    app.goto(origin + '/')
    app.wait_for_function("document.documentElement.dataset.jfQuickClip==='1' && !document.body.classList.contains('jfBooting')")

    def run(item, badge='!'):
        source = context.new_page()
        source.goto(site + '/video/' + item)
        source.wait_for_function('window.ready')
        if item == playing:
            source.locator('video').evaluate("""(v, url) => {
                v.width=144; v.height=256; v.muted=true; v.src=url; return v.play();
            }""", CDN + 'high-b')
            source.wait_for_function("document.querySelector('video').videoWidth===720")
        source.bring_to_front()
        worker.evaluate("observedClicks.length=activatedTabs.length=0")
        return trigger(source, worker, badge)

    (root / 'requests').touch()
    before = (root / 'requests').read_text().splitlines()
    assert '不允许下载' in run(denied)
    assert '未提供清晰度列表' in run(missing)
    assert '最高清晰度地址不可用' in run(invalid)
    assert '已变化' in run(stale)
    assert (root / 'requests').read_text().splitlines() == before
    assert not worker.evaluate('queued()')
    with app.expect_request('**/api/reading/clip-video') as saved:
        title = run(public, '✓')
        assert '已存入媒体库' in title and '720×1280' in title, title
    payload = saved.value.post_data_json
    [movie] = library.glob('*' + public + '*.mp4')
    imported = video_info(movie)
    assert imported == larger, (imported, payload)
    assert payload['id'] == public and payload['bitrate'] == larger['bit_rate'], payload
    assert (payload['width'], payload['height']) == (720, 1280), payload
    assert payload['urls'] == [CDN + 'unavailable', CDN + 'high-b'], payload
    assert 'private' not in str(payload) and 'not-for-export' not in str(payload)
    assert (root / 'requests').read_text().splitlines() == before + [CDN + 'unavailable', CDN + 'high-b']
    assert sha(movie) == sha(root / 'fixture.mp4')
    # A valid file alone does not prove it can be played. Open this exact
    # import through its library card and wait for decoded frames on /media.
    app.bring_to_front()
    item = app.wait_for_function("""name => allItems.find(row =>
        row.kind === 'video' && row.originalName === name)""", arg=movie.name, timeout=15000).json_value()
    app.locator(f'#grid [data-media-key="{item["key"]}"] .jfMediaOpen').press('Enter')
    playback = app.wait_for_function("""url => {
        const video = getCurrentFeedVideo();
        if (!video || video.currentSrc !== url) return;
        if (video.error) throw Error(video.error.message);
        const stats = video.getVideoPlaybackQuality();
        const frames = stats.totalVideoFrames - stats.droppedVideoFrames;
        if (video.currentTime >= 0.25 && frames >= 2)
            return {width:video.videoWidth, height:video.videoHeight, duration:video.duration,
                    time:video.currentTime, frames};
    }""", arg=origin + '/media/' + item['key'], timeout=12000).json_value()
    assert (playback['width'], playback['height']) == (720, 1280) and abs(playback['duration'] - 1) < 0.05, playback
    print('PASS imported library card playback', playback)
    # A measured currentSrc can be sharper than a partial rendition list.
    # A CSS layout width must never participate in selection.
    with app.expect_request('**/api/reading/clip-video') as saved:
        assert '720×1280' in run(playing, '✓')
    payload = saved.value.post_data_json
    assert payload['id'] == playing and payload['urls'] == [CDN + 'high-b'], payload
    assert (payload['width'], payload['height']) == (720, 1280)
    [direct] = library.glob('*' + playing + '*.mp4')
    assert video_info(direct) == larger and sha(direct) == sha(root / 'fixture.mp4')
    print('PASS decoded video element exceeds the partial list')
    print('PASS rendered player, empty repeated detail, denied, missing, invalid, stale and highest MP4')


def exercise_private(context, root, origin, library):
    # Enable incognito through the browser UI in a disposable profile.
    worker = context.service_workers[0] if context.service_workers else context.wait_for_event('serviceworker')
    extension_id = worker.evaluate('chrome.runtime.id')
    configure_shortcut(context)
    settings = context.new_page()
    settings.goto('chrome://extensions/')
    developer = settings.locator('#devMode').first
    if developer.get_attribute('aria-checked') != 'true':
        developer.click()
    expect(developer).to_have_attribute('aria-checked', 'true')
    settings.goto('chrome://extensions/?id=' + extension_id)
    allow = settings.locator('#allow-incognito cr-toggle')
    with context.expect_event('serviceworker') as restarted:
        allow.click()
    expect(allow).to_have_attribute('aria-checked', 'true')
    settings.close()
    worker = restarted.value
    assert worker.evaluate('chrome.extension.isAllowedIncognitoAccess()')
    observe_actions(worker)
    # Use Chromium's own incognito window. A second Playwright profile is
    # a different off-the-record partition, outside this extension's scope.
    with context.expect_page():
        window_id = worker.evaluate("chrome.windows.create({incognito:true,url:'about:blank'}).then(w=>w.id)")
    work = '7390102030405060710'
    modal = DISCOVER + '?modal_id=' + work
    detail = 'https://www.douyin.com/video/' + work + '?modeFrom='
    direct_id = '7390102030405060711'
    direct = 'https://www.douyin.com/video/' + direct_id + '?modeFrom='

    def intercept(route):
        if route.request.url in (modal, detail, direct):
            item = direct_id if route.request.url == direct else work
            metadata = {**VIDEO, 'aweme_id': item}
            if route.request.url == modal:
                # The selected item lives on the feed component, without
                # a player-container or a serialized video list.
                route.fulfill(content_type='text/html', body="""
                  <div data-e2e="feed-active-video" data-e2e-vid="111"><video></video></div>
                  <div data-e2e="modal-video-container">
                    <div data-e2e="feed-active-video"><video></video></div>
                    <div><video></video></div>
                  </div>
                  <script>
                    const id = new URL(location.href).searchParams.get('modal_id');
                    for (const card of document.querySelectorAll('[data-e2e="feed-active-video"]')) {
                      const awemeId = card.dataset.e2eVid ||= id;
                      const current = awemeId === id;
                      const rendition = (bitRate,width,height,...names) => ({bitRate,width,height,
                        playAddr:names.map(name=>({src:'https://v3-web.douyinvod.com/'+name}))});
                      const item = {awemeId, download:{allowDownload:false}, isPrivate:false, isFriendLimit:false,
                        status:{isProhibited:false,privateStatus:0},
                        video:{bitRateList:current ? [rendition(11000,720,1280,'high-b','mislabeled'),
                          rendition(22000,576,1024,'higher-rate')] : [rendition(75000,1080,1920,'background')]}};
                      let fiber = {memoizedProps:{item}};
                      for(let i=0;i<6;i++)fiber={return:fiber};
                      card.__reactFiber$fixture = fiber;
                    }
                  </script>""")
                return
            route.fulfill(content_type='text/html', body=(
                f'<div data-e2e="video-detail" data-aweme-id="{item}"><video></video></div>'
                f'<script type="application/json">{json.dumps(metadata)}</script>'))
        elif route.request.url.startswith((origin + '/', 'chrome-extension://')):
            route.continue_()
        else:
            route.abort()

    def open_source(url):
        with context.expect_page() as opened:
            worker.evaluate("windowId=>chrome.tabs.create({windowId,url:'about:blank'})", window_id)
        source = opened.value
        source.goto(url)
        source.bring_to_front()
        assert worker.evaluate("chrome.tabs.query({active:true,lastFocusedWindow:true}).then(ts=>ts[0].incognito)")
        worker.evaluate("observedClicks.length=activatedTabs.length=0")
        return source

    context.route('**/*', intercept)
    # No receiver. The panel should explain how to retry, never send an
    # incognito URL into the regular browser session's automatic outbox.
    before = worker.evaluate('chrome.storage.session.get(null)')
    assert '打开本机 Just Fun' in trigger(open_source(modal), worker, '!')
    app = context.new_page()
    app.goto(origin + '/')
    app.wait_for_function("document.documentElement.dataset.jfQuickClip==='1' && !document.body.classList.contains('jfBooting')")
    # A cold modal can lose its player during initialization. Offer the
    # right work's detail page instead of collecting the background feed.
    cold = open_source(modal)
    cold.evaluate("document.querySelectorAll('video').forEach(v => v.remove())")
    assert '未识别到当前视频' in trigger(cold, worker, '!')
    assert not list(library.glob('*' + work + '*.mp4'))
    # The first URL actually serves 576p despite being advertised as 720p.
    # Retry the other advertised 720p URL before publishing the file.
    source = open_source(modal)
    requests = root / 'requests'
    prior = requests.read_text().splitlines() if requests.exists() else []
    with app.expect_request('**/api/reading/clip-video') as saved:
        assert '视频已存入媒体库' in trigger(source, worker)
    payload = saved.value.post_data_json
    assert payload['id'] == work and payload['bitrate'] == 11000, payload
    assert (payload['width'], payload['height']) == (720, 1280), payload
    assert payload['urls'] == [CDN + 'mislabeled', CDN + 'high-b'], payload
    assert requests.read_text().splitlines() == prior + payload['urls']
    [movie] = library.glob('*' + work + '*.mp4')
    assert sha(movie) == sha(root / 'fixture.mp4')
    # The same recording in a separate private detail tab should deduplicate.
    assert '已收录' in trigger(open_source(detail), worker)
    # A fresh detail URL can also save directly to an incognito app tab.
    app.close()
    private_app = open_source(origin + '/')
    private_app.wait_for_function("document.documentElement.dataset.jfQuickClip==='1' && !document.body.classList.contains('jfBooting')")
    source = open_source(direct)
    with private_app.expect_request('**/api/reading/clip-video') as saved:
        assert '视频已存入媒体库' in trigger(source, worker)
    payload = saved.value.post_data_json
    assert payload['id'] == direct_id and payload['bitrate'] == 11000 and payload['urls'] == [CDN + 'high-b'], payload
    [movie] = library.glob('*' + direct_id + '*.mp4')
    assert sha(movie) == sha(root / 'fixture.mp4')
    assert worker.evaluate('chrome.storage.session.get(null)') == before
    worker.evaluate('id=>chrome.windows.remove(id)', window_id)
    print('PASS private browser action, no receiver, ordinary/private receivers, highest MP4, duplicate detail and no outbox')


if __name__ == '__main__':
    with TemporaryDirectory(prefix='jf-architecture-test-native-action-') as tmp, sync_playwright() as pw:
        root = Path(tmp)
        library = root / 'library'
        library.mkdir()
        # Same local-only HTTPS transport as the end-to-end clipper regression.
        flow = runpy.run_path(str(Path(__file__).with_name('clipper-flow-v7239.py')))
        flow['make_video_samples'](root)
        prelude = flow['PRELUDE']
        script = root / 'douyin.js'
        script.write_bytes(b"'use strict';\n" + prelude.encode() + BUILD.read_bytes())
        proc, port, log = launch(script, library, root / 'home')
        try:
            origin = f'http://127.0.0.1:{port}'
            status, _, data = urlopen(origin + '/api/reading/web-clipper.zip')
            assert status == 200
            ext = root / 'extension'
            with ZipFile(BytesIO(data)) as archive:
                archive.extractall(ext)
            manifest = json.loads((ext / 'manifest.json').read_text(encoding='utf8'))
            assert manifest['host_permissions'] == ['http://127.0.0.1/*', 'http://localhost/*']
            assert 'activeTab' in manifest['permissions'] and 'tabs' not in manifest['permissions']
            assert not manifest.get('optional_host_permissions')
            args = ['--no-sandbox', '--disable-background-networking', '--disable-extensions-except=' + str(ext),
                    '--load-extension=' + str(ext), '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1']
            for test in (exercise, exercise_detail, exercise_private):
                with pw.chromium.launch_persistent_context(
                    root / test.__name__, channel='chromium', headless=True, args=args
                ) as context:
                    test(context, root, origin, library)
        finally:
            stop(proc, log)
    print('PASS original ZIP, native Chromium action, activeTab grant and revocation, quiet EPUB and highest-only feed MP4')
