"""Installed ZIP -> isolated Chromium worker -> real loopback API -> EPUB/MP4.
Only synthetic pages, work metadata and local FFmpeg-generated media.
"""
import json
import os
import runpy
import subprocess
from pathlib import Path
from tempfile import TemporaryDirectory

from playwright.sync_api import expect, sync_playwright
from isolated import BUILD, launch, stop, sha

old = runpy.run_path(str(Path(__file__).with_name('web-clipper-v7233.py')))
story = 'https://article.test/story/'
work = '7390102030405060708'
site = 'https://www.douyin.com'
detail = site + '/aweme/v1/web/aweme/detail/?aweme_id=' + work
cdn = 'https://v3-web.douyinvod.com/'
movie = site + '/video/' + work
# Stub the transport, never the import handler or media filesystem.
PRELUDE = r"""
;(function(){
  const fs=require('node:fs'),path=require('node:path');
  require('node:https').get=(url,options,receive)=>{
    fs.appendFileSync(path.join(__dirname,'requests'),url.href+'\n');
    const req=new (require('node:events').EventEmitter)();
    req.setTimeout=()=>{};
    setImmediate(()=>{
      const smaller=['/higher-rate','/mislabeled'].includes(url.pathname);
      const file=path.join(__dirname,smaller?'smaller.mp4':'fixture.mp4');
      const res=fs.createReadStream(file);
      res.statusCode=smaller||url.pathname==='/high-b'?200:url.pathname==='/unavailable'?403:404;
      res.headers={'content-type':'video/mp4','content-length':String(fs.statSync(file).size)};
      receive(res);
    });
    return req;
  };
})();
"""


def make_video_samples(root):
    # Match the reported portrait dimensions. A lower CRF gives the
    # smaller rendition a higher measured bitrate than the larger one.
    for name, size, crf in [('smaller.mp4', '576x1024', '22'), ('fixture.mp4', '720x1280', '44')]:
        subprocess.run(['ffmpeg', '-loglevel', 'error', '-nostdin', '-f', 'lavfi', '-i',
                        f'testsrc2=size={size}:rate=8:duration=1', '-an', '-c:v', 'libvpx-vp9',
                        '-deadline', 'realtime', '-speed', '8', '-b:v', '0', '-crf', crf,
                        str(root / name)], check=True, timeout=20)


def exercise(context, root, origin, library):
    worker = context.service_workers[0] if context.service_workers else context.wait_for_event('serviceworker')
    assert worker.evaluate('chrome.contextMenus.onClicked.hasListeners() && chrome.runtime.onMessage.hasListeners() && !!chrome.runtime.getManifest().action.default_popup')
    alias = origin.replace('127.0.0.1', 'localhost')
    bad, details = [], []
    feed = site + "/recommend"
    swipe = []
    urls = [cdn + 'higher-rate', cdn + 'high-a']
    variants = [{'bit_rate': 900, 'play_addr': {'url_list': [cdn + 'low']}},
                {'bit_rate': '11000', 'play_addr': {'url_list': urls[::-1]}},
                {'bit_rate': 1800, 'play_addr': {'url_list': [cdn + 'medium']}}]

    def intercept(route):
        addr = route.request.url
        if addr == feed:
            rows = [{'aweme_id': w, 'desc': w, 'video': {'bit_rate': variants}}
                    for w in ['444444441', '444444442']]
            route.fulfill(content_type='text/html; charset=utf-8', body=(
                '<div data-e2e="feed-active-video" data-aweme-id="444444441">'
                '<video width="320" height="180"></video></div>'
                '<script type="application/json">' + json.dumps(rows) + '</script>'))
        elif addr == origin + '/api/reading/clip-status' and swipe:
            source.locator('[data-aweme-id]').evaluate("(node,id)=>node.dataset.awemeId=id", swipe.pop())
            route.continue_()
        elif addr.startswith((origin + '/', alias + '/', 'chrome-extension://')):
            route.continue_()
        elif addr.startswith(story):
            route.fulfill(content_type='text/html; charset=utf-8',
                          body=old['ARTICLE'].replace('data-src="/leaf.png"', '').replace('银杏与河流', addr.split('/')[-1]))
        elif addr == movie:
            route.fulfill(content_type='text/html; charset=utf-8',
                          body='<video style="width:300px;height:180px"></video><script>fetch("' + detail +
                          '").then(res=>res.json()).then(()=>window.ready=true)</script>')
        elif addr == detail:
            details.append(route.request.headers)
            route.fulfill(json={'aweme_detail': {'aweme_id': work, 'desc': '河畔测试',
                                                  'author': {'nickname': '演示'},
                                                  'video': {'bit_rate': variants}}})
        else:
            bad.append(addr)
            route.abort()

    context.route('**/*', intercept)
    source = context.new_page()
    source.goto(story + 'one')

    def collect(mode='save'):
        source.bring_to_front()
        return worker.evaluate("""async mode=>{
          const [tab]=await chrome.tabs.query({active:true,lastFocusedWindow:true});
          await sendArticle(tab,mode);
          const opts={tabId:tab.id};
          return [await chrome.action.getBadgeText(opts),await chrome.action.getTitle(opts),
                  (await queued()).length,(await chrome.tabs.get(tab.id)).active];
        }""", mode)

    def screenshot(page, name):
        if os.getenv('JF_CLIP_SCREENSHOTS'):
            page.screenshot(path=str(Path(os.environ['JF_CLIP_SCREENSHOTS']) / (name + '.png')))

    def local(address=origin):
        app = context.new_page()
        app.on('pageerror', lambda e: bad.append(str(e)))
        app.goto(address + '/')
        app.wait_for_function("document.documentElement.dataset.jfQuickClip==='1' && !document.body.classList.contains('jfBooting')")
        return app

    # Session outbox, duplicate click, removal and automatic replay on startup.
    for _ in range(2):
        status = collect()
        assert status[0] == '…' and status[2:] == [1, True], status
    manager = context.new_page()
    manager.goto(worker.url.replace('clipper.js', 'help.html#pending'))
    expect(manager.locator('li')).to_have_count(1)
    for theme, width in [('light', 390), ('dark', 1280)]:
        manager.set_viewport_size(dict(width=width, height=740))
        manager.emulate_media(color_scheme=theme)
        assert manager.evaluate('document.documentElement.scrollWidth<=innerWidth')
        screenshot(manager, theme)
    manager.locator('li button').click()
    expect(manager.locator('li')).to_have_count(0)
    manager.close()
    assert collect()[2] == 1
    app = local()
    app.wait_for_function("fetch('/api/reading/clip-status').then(r=>r.ok)")
    for _ in range(100):
        if not worker.evaluate('queued().then(rows=>rows.length)'):
            break
        app.wait_for_timeout(100)
    assert len(list(library.rglob('*.epub'))) == 1, worker.evaluate('queued()')
    expect(app.locator('#jfReader')).to_be_hidden()
    expect(app.locator('#jfWebDialog')).to_be_hidden()
    assert app.evaluate("""async()=> (await fetch('/api/reading/clip-status',{
      headers:{'X-JF-Clip-Library':'incorrect'}})).status""") == 409

    source.goto(story + 'two')
    status = collect()
    assert status[0] == '✓' and status[2:] == [0, True], status
    expect(app.locator('#jfReader')).to_be_hidden()
    old['select_excerpt'](source)
    status = collect()
    assert status[0] == '✓' and '选段' in status[1] and status[2:] == [0, True], status
    assert len(list(library.rglob('*.epub'))) == 3
    status = collect()
    assert not status[3], status
    expect(app.locator('#jfReadText')).to_contain_text(old['TEXT'])
    expect(app.locator('#jfReadText')).not_to_contain_text('尾声')
    assert len(list(library.rglob('*.epub'))) == 3
    source.evaluate('getSelection().removeAllRanges()')
    with app.expect_request('**/api/reading/clip-lookup') as reopened:
        status = collect()
    assert reopened.value.post_data_json == {'url': story + 'two'}
    assert status[2:] == [0, False], status
    expect(app.locator('#jfReadText')).to_contain_text('尾声')
    assert len(list(library.rglob('*.epub'))) == 3
    source.goto(story + 'three')
    status = collect('read')
    assert status[2:] == [0, False], status
    expect(app.locator('#jfReadText')).to_contain_text('尾声')
    assert len(list(library.rglob('*.epub'))) == 4

    # Legacy variants with no dimensions still rank by bitrate. Never
    # fall back to a lower tier when the top URLs fail.
    source.goto(movie)
    source.wait_for_function('window.ready')
    top = variants[1]['play_addr']
    top['url_list'] = [cdn + 'dead-a', cdn + 'dead-b']
    status = collect()
    assert status[0] == '!' and status[2:] == [0, True], status
    assert not list(library.glob('*.mp4'))
    requests = root / 'requests'
    assert requests.read_text().splitlines() == [cdn + 'dead-b', cdn + 'dead-a']
    top['url_list'] = []
    status = collect()
    assert status[0] == '!' and '最高清晰度' in status[1], status
    top['url_list'] = urls[::-1]
    with app.expect_request('**/api/reading/clip-video') as saved:
        status = collect()
    payload = saved.value.post_data_json
    assert payload['urls'] == urls and payload['bitrate'] == 11000 and payload['id'] == work, payload
    assert status[0] == '✓' and status[2:] == [0, True], status
    assert '11 kbps' in status[1] and '河畔测试' in status[1], status
    assert not any('cookie' in r or 'referer' in r for r in details[1:])
    [result] = library.glob('*.mp4')
    assert sha(result) == sha(root / 'smaller.mp4')
    assert '演示' in result.name and work in result.name
    count = len(details)
    status = collect()
    assert '已收录' in status[1] and len(details) <= count + 1, status
    assert requests.read_text().splitlines() == [cdn + 'dead-b', cdn + 'dead-a', cdn + 'higher-rate']
    # A subsequent detail response can expose a higher-resolution tier for
    # an existing work. Preserve the old bytes and save the better copy once.
    top.update(width=576, height=1024)
    variants.append({'bit_rate': 8500, 'play_addr': {'width': 720, 'height': 1280, 'url_list': [cdn + 'high-b']}})
    with app.expect_request('**/api/reading/clip-video') as upgrade:
        status = collect()
    upgraded = upgrade.value.post_data_json
    assert upgraded['id'] == work and upgraded['urls'] == [cdn + 'high-b'], upgraded
    assert (upgraded['width'], upgraded['height'], upgraded['bitrate']) == (720, 1280, 8500), upgraded
    assert status[0] == '✓' and '已另存高清副本' in status[1], status
    assert sha(result) == sha(root / 'smaller.mp4')
    [sharper] = [p for p in library.glob('*.mp4') if p != result and p.name.endswith(f'[dy-{work}].mp4')]
    assert sha(sharper) == sha(root / 'fixture.mp4')
    status = collect()
    assert status[0] == '✓' and '已收录' in status[1], status
    assert len(list(library.glob('*.mp4'))) == 2
    assert requests.read_text().splitlines() == [cdn + 'dead-b', cdn + 'dead-a', cdn + 'higher-rate', cdn + 'high-b']
    assert not bad, bad
    # Late completion from another work must not mask the new request
    # even on feeds that reuse a single tab and URL.
    assert worker.evaluate("""async()=>{
      const [tab]=await chrome.tabs.query({active:true,lastFocusedWindow:true});
      const previous={tabId:tab.id,fingerprint:await digest(tab.url),request:'older'};
      await badge(previous,'!','stale');
      return await chrome.action.getBadgeText({tabId:tab.id});
    }""") == '✓'
    # The feed player is recycled with the same URL while the receiver
    # is being probed. Bind to the work at the time of the click.
    source.goto(feed)
    swipe.append('444444442')
    with app.expect_request('**/api/reading/clip-video') as sent:
        status = collect()
    assert status[0] == '✓' and not swipe, status
    assert sent.value.post_data_json['id'] == '444444441'
    assert source.locator('[data-aweme-id]').get_attribute('data-aweme-id') == '444444442'
    assert any('444444441' in p.name for p in library.glob('*.mp4'))
    assert not any('444444442' in p.name for p in library.glob('*.mp4'))
    assert not bad, bad

    # Reopening the same library in another tab must still deliver exactly once,
    # including when a bookmark uses localhost instead of the launcher's IP.
    imports = []
    context.on('request', lambda r: imports.append(r.url) if r.url.endswith('/api/reading/import-web') else None)
    for index, address in enumerate((origin, alias), 1):
        second = local(address)
        source.goto(story + 'duplicate-tab-' + str(index))
        status = collect()
        assert status[0] == '✓' and status[2:] == [0, True], (address, status)
        assert len(imports) == index, imports
        assert len(list(library.rglob('*.epub'))) == 4 + index
        second.close()
    assert not bad, bad

    # Reject accidental cross-origin submissions, including lookups.
    for path in ('clip-lookup', 'clip-video'):
        response = context.request.post(origin + '/api/reading/' + path, data=payload,
                                        headers={'Origin': site, 'Sec-Fetch-Site': 'cross-site'})
        assert response.status == 403, response.status


if __name__ == '__main__':
    with TemporaryDirectory(prefix='jf-architecture-test-clip-flow-') as tmp, sync_playwright() as pw:
        root = Path(tmp)
        library = root / 'library'
        library.mkdir()
        make_video_samples(root)
        script = root / 'douyin.js'
        script.write_bytes(b"'use strict';\n" + PRELUDE.encode() + BUILD.read_bytes())
        proc, port, log = launch(script, library, root / 'home')
        try:
            origin = f'http://127.0.0.1:{port}'
            ext = old['fixture'](root, origin)
            manifest = ext / 'manifest.json'
            package = json.loads(manifest.read_text(encoding='utf8'))
            package['host_permissions'].append(site + '/*')  # simulate toolbar grant in the disposable profile
            manifest.write_text(json.dumps(package), encoding='utf8')
            with pw.chromium.launch_persistent_context(
                root / 'profile', channel='chromium', headless=True, viewport={'width': 1280, 'height': 800},
                args=['--no-sandbox', '--disable-extensions-except=' + str(ext), '--load-extension=' + str(ext)]
            ) as browser:
                exercise(browser, root, origin, library)
        finally:
            stop(proc, log)
    print('PASS MV3 session outbox, quiet full/excerpt EPUB, reopen, immersive reading and highest-only MP4 to library')
