"""X post -> installed MV3 shortcut -> local library. No live websites or media."""
from io import BytesIO
import json
from pathlib import Path
import runpy
from tempfile import TemporaryDirectory
from unittest.mock import patch
from zipfile import ZipFile

from playwright.sync_api import expect, sync_playwright
from isolated import BUILD, launch, sha, stop, urlopen


action = runpy.run_path(str(Path(__file__).with_name('clipper-action-v7240.py')))
flow = runpy.run_path(str(Path(__file__).with_name('clipper-flow-v7239.py')))
SINGLE, MULTI, PRIVATE, NEIGHBOR, OFFLINE, PARTIAL = [str(1700000001234567890 + i) for i in range(6)]
A, B, C, D, E, F, G, H, I = [str(1600000001234567890 + i) for i in range(9)]
DETAIL, MISSING, ATTACHMENT = '1900123456789012345', '1900123456789012346', '1900123456789012311'
LEGACY, PREVIEW_MEDIA = '1900123456789012347', '1900123456789012312'
PREVIEW = f'https://platform.twitter.com/embed/Tweet.html?id={LEGACY}&dnt=true'
CDN = 'https://video.twimg.com/ext_tw_video/'
PRELUDE = r"""
;(function(){
  const fs=require('node:fs'),path=require('node:path');
  require('node:https').get=(url,options,receive)=>{
    fs.appendFileSync(path.join(__dirname,'requests'),url.href+'\n');
    const req=new (require('node:events').EventEmitter)();
    req.setTimeout=()=>{};
    setImmediate(()=>{
      const small=url.pathname.includes('/576x1024/');
      const file=path.join(__dirname,small?'smaller.mp4':'fixture.mp4');
      const res=fs.createReadStream(file);
      res.statusCode=url.pathname.endsWith('/expired.mp4')?403:200;
      res.headers={'content-type':'video/mp4','content-length':String(fs.statSync(file).size)};
      receive(res);
    });
    return req;
  };
})();
"""


def variant(media_id, size='720x1280'):
    name = 'expired' if media_id == H and size == '720x1280' else 'demo'
    return f'{CDN}{media_id}/pu/vid/avc1/{size}/{name}.mp4?tag=12'


def tweet(post, *ids):
    media = []
    for media_id in ids:
        poster = f'https://pbs.twimg.com/ext_tw_video_thumb/{media_id}/pu/img/demo.jpg'
        variants = [
            {'content_type': 'video/mp4', 'bitrate': 1400000, 'url': variant(media_id, '576x1024')},
            {'content_type': 'application/x-mpegURL', 'url': f'{CDN}{media_id}/pu/pl/list.m3u8'},
        ]
        if media_id != C:
            variants.append({'content_type': 'video/mp4', 'bitrate': 700000, 'url': variant(media_id)})
        media.append({'id_str': media_id, 'type': 'video', 'media_url_https': poster,
                      'video_info': {'variants': variants, 'aspect_ratio': [9, 16]}})
    return {'id_str': post, 'full_text': f'合成短片 {post} https://t.co/demo', 'extra': 'not-for-export',
            'user': {'screen_name': 'demo', 'name': '演示作者', 'protected': post == PRIVATE},
            'extended_entities': {'media': media}}


def render(target):
    # First visible article belongs to another post. The main world alone
    # sees the React properties. A blob: element cannot provide the MP4 URLs.
    posts = [tweet(NEIGHBOR, E)]
    if target:
        posts.append(target)
    return """<!doctype html><meta charset="utf-8"><main></main>
    <script>
    for (const tweet of %s) {
      const detail=tweet.id_str==='%s';
      const article=document.createElement(detail?'div':'article');
      article.dataset.testid='tweet';
      if (detail) {
        // No permalink to the original in the card. Both visible links
        // belong to other posts, and only the player has the post data.
        article.setAttribute('role','article');
        article.innerHTML=`<div data-testid="User-Name"><a href="/demo">演示作者 @demo</a></div>
          <div data-testid="tweetText" style="height:45vh;overflow:hidden">
            <a href="/demo/status/1811111111111111111">参考推文</a>${'长文内容。'.repeat(900)}
          </div>
          <div data-testid="quoteTweet" role="link">
            <a href="/other/status/1822222222222222222"><time>yesterday</time></a></div>`;
      } else {
        article.innerHTML=`<a href="/demo/status/${tweet.id_str}"><time>today</time></a>
          <div data-testid="User-Name">演示作者 @demo</div>
          <div data-testid="tweetText">${tweet.full_text}</div>`;
        article.__reactProps$demo={children:{props:{tweet}}};
      }
      for (const media of tweet.extended_entities.media) {
        const player=document.createElement('div');
        player.dataset.testid='videoPlayer';
        player.innerHTML=`<video width="120" height="140" preload="none"
           poster="${media.media_url_https}" src="blob:${location.origin}/demo"></video>`;
        if (detail) {
          player.__reactFiber$demo={return:{memoizedProps:{tweet}}};
          player.querySelector('video').height=480;
        }
        article.append(player);
      }
      document.querySelector('main').append(article);
    }
    </script>""" % (json.dumps(posts), DETAIL)


def exercise(context, root, origin, library):
    worker = context.service_workers[0] if context.service_workers else context.wait_for_event('serviceworker')
    action['configure_shortcut'](context)
    action['observe_actions'](worker)
    posts = {SINGLE: tweet(SINGLE, A), MULTI: tweet(MULTI, B, C), PRIVATE: tweet(PRIVATE, D),
             OFFLINE: tweet(OFFLINE, F, G), PARTIAL: tweet(PARTIAL, H, I),
             DETAIL: tweet(DETAIL, ATTACHMENT), MISSING: None}
    submitted, unexpected = [], []

    def intercept(route):
        url = route.request.url
        if url.startswith((origin + '/', 'chrome-extension://')):
            if url == origin + '/api/reading/clip-video':
                submitted.append(route.request.post_data_json)
            route.continue_()
        elif url == PREVIEW:
            route.fulfill(content_type='text/html; charset=utf-8', body=render(tweet(LEGACY, PREVIEW_MEDIA)))
        elif url.startswith(('https://x.com/demo/status/', 'https://twitter.com/demo/status/')):
            post = url.split('?')[0].split('/')[-1]
            route.fulfill(content_type='text/html; charset=utf-8', body=render(posts[post]))
        else:
            if not url.startswith('https://pbs.twimg.com/ext_tw_video_thumb/'):
                unexpected.append(url)
            route.abort()

    context.route('**/*', intercept)
    app = context.new_page()
    app.goto(origin + '/')
    app.wait_for_function("document.documentElement.dataset.jfQuickClip==='1' && !document.body.classList.contains('jfBooting')")

    def click(post, expected='✓', site='x.com'):
        source = context.new_page()
        suffix = '' if post in (DETAIL, MISSING) else '?s=20'
        source.goto(PREVIEW if post == LEGACY else f'https://{site}/demo/status/{post}{suffix}')
        if post == DETAIL:
            assert source.locator('[role="article"] video').evaluate("""v=>{
                const r=v.getBoundingClientRect();
                return r.top>0 && r.top<innerHeight && r.bottom>innerHeight;
            }""")
        source.bring_to_front()
        worker.evaluate('observedClicks.length=activatedTabs.length=0')
        # The shared shortcut helper returns the toolbar title. Also read the
        # visible popup before dismissal to distinguish its action buttons.
        def popup_text(*args):
            content = action['popup_text'](*args)
            if post == MISSING:
                assert '打开公开预览' in content.splitlines() and '请打开含视频的原帖' not in content, content
            else:
                assert '打开公开预览' not in content, content
            if post == LEGACY:
                assert '重启 Just Fun' in content and '抖音' not in content, content
            return content
        with patch.dict(action['trigger'].__globals__, popup_text=popup_text):
            return action['trigger'](source, worker, expected)

    def wait_for_recovery(post, count):
        app.wait_for_function("""([post, count])=>
            allItems.filter(x=>x.sourceUrl?.endsWith("/"+post)).length===count
        """, arg=[post, count], timeout=15000)
        for _ in range(50):
            if not worker.evaluate('queued()'):
                return
            app.wait_for_timeout(100)
        raise AssertionError('video saved but still marked pending')

    requests = root / 'requests'
    requests.touch()
    assert '受限制' in click(PRIVATE, '!')
    assert not requests.read_text() and not submitted and not worker.evaluate('queued()')
    assert '720×1280' in click(SINGLE)
    [clip] = submitted
    assert clip['id'] == f'x-{SINGLE}-{A}' and clip['url'] == f'https://x.com/demo/status/{SINGLE}', clip
    assert clip['urls'] == [variant(A)] and clip['bitrate'] == 700000, clip
    assert clip['title'] == f'合成短片 {SINGLE}' and '演示作者' in clip['author'], clip
    assert 'not-for-export' not in str(clip)
    summary = click(MULTI)
    assert '已收录 2 个视频' in summary and '720×1280' in summary and '576×1024' in summary
    assert {c['id'] for c in submitted[1:]} == {f'x-{MULTI}-{B}', f'x-{MULTI}-{C}'}, submitted
    assert '已收录 2 个视频' in click(MULTI, site='twitter.com')
    assert sorted(requests.read_text().splitlines()) == sorted([variant(A), variant(B), variant(C, '576x1024')])
    assert len(list(library.glob('*.mp4'))) == 3 and not list(library.rglob('*.epub'))
    status, _, data = urlopen(origin + '/api/data')
    assert status == 200 and b'video.twimg.com' not in data
    items = json.loads(data)['items']
    for post, media in [(SINGLE, A), (MULTI, B), (MULTI, C)]:
        [movie] = library.glob(f'*x-{post}-{media}*.mp4')
        sample = root / ('smaller.mp4' if media == C else 'fixture.mp4')
        assert sha(movie) == sha(sample) and action['video_info'](movie) == action['video_info'](sample)
        [item] = [row for row in items if row['originalName'] == movie.name]
        assert item['sourceUrl'] == f'https://x.com/demo/status/{post}', item
        assert '合成短片' in item['title'] and item['creator'] == clip['author'], item
    assert not unexpected and not worker.evaluate('queued()'), unexpected
    print('PASS X shortcut, highest MP4, multi-video, post isolation, protected author and legacy host dedup')

    # Same page URL, different media. Both entries must survive in the
    # outbox, then flush once when the original receiver comes back.
    app.close()
    assert '2 个视频' in click(OFFLINE, '…')
    pending = worker.evaluate('queued().then(rows=>rows.map(([,row])=>row.clip.id))')
    assert sorted(pending) == [f'x-{OFFLINE}-{m}' for m in (F, G)], pending
    app = context.new_page()
    app.goto(origin + '/')
    wait_for_recovery(OFFLINE, 2)
    assert len(list(library.glob('*.mp4'))) == 5
    assert sorted(requests.read_text().splitlines()[-2:]) == [variant(F), variant(G)]
    print('PASS X offline batch queued separately and resumed on reopening')

    # The first video expires after capture. The other video must still save,
    # without a low-quality retry and without a blanket success message.
    assert '1/2' in click(PARTIAL, '!')
    assert sorted(requests.read_text().splitlines()[5:]) == [variant(H), variant(I)]
    [saved] = library.glob(f'*x-{PARTIAL}-*.mp4')
    assert I in saved.name and sha(saved) == sha(root / 'fixture.mp4')
    assert not worker.evaluate('queued()')

    app.bring_to_front()
    app.reload()
    [single] = [row for row in items if row['sourceUrl'].endswith('/' + SINGLE)]
    card = app.locator(f'#grid [data-media-key="{single["key"]}"]')
    card.click(button='right', timeout=10000)
    source = app.locator('#unifiedContext [data-context-action="source"]')
    expect(source).to_be_visible()
    expect(source).to_have_accessible_name('打开原帖')
    # The original URL is fulfilled by the same local synthetic post route.
    with context.expect_page() as opened:
        source.click()
    original = opened.value
    original.wait_for_load_state()
    assert original.url == single['sourceUrl'] and original.evaluate('!opener && !document.referrer')
    original.close()
    app.bring_to_front()
    card.locator('.jfMediaOpen').press('Enter')
    app.wait_for_function("""url=>{
        const v = getCurrentFeedVideo();
        return v?.currentSrc === url && v.videoWidth===720 && v.videoHeight===1280 && v.currentTime>0.1;
    }""", arg=origin + single['mediaUrl'], timeout=12000)
    print('PASS X partial failure, no quality downgrade, original post in media menu and 720×1280 playback')

    # Never replace a missing detail post with a visible video reply.
    before = requests.read_text().splitlines()
    submitted.clear()
    missing = click(MISSING, '!')
    assert not submitted and requests.read_text().splitlines() == before
    assert '720×1280' in click(DETAIL)
    [clip] = submitted
    assert clip['id'] == f'x-{DETAIL}-{ATTACHMENT}' and clip['url'] == f'https://x.com/demo/status/{DETAIL}'
    assert requests.read_text().splitlines() == before + [variant(ATTACHMENT)]
    [saved] = library.glob(f'*x-{DETAIL}-{ATTACHMENT}*.mp4')
    assert sha(saved) == sha(root / 'fixture.mp4')
    assert '请打开含视频的原帖' not in missing, missing
    print('PASS X partially visible long post without permalink, misleading links and reply-only detail')

    # Updating the ZIP on disk does not restart a running Douyin-only server.
    # Its lookup can reject the X ID without receiving the URL or caption.
    status = app.evaluate("async()=> (await fetch('/api/reading/clip-status')).json()")
    clip_id = f'x-{LEGACY}-{PREVIEW_MEDIA}'
    before = requests.read_text().splitlines()
    submitted.clear()
    probes = []

    def old_receiver(route):
        if route.request.url.endswith('/clip-status'):
            return route.fulfill(json={'ok': True, 'library': status['library']})
        if route.request.url.endswith('/clip-lookup'):
            probes.append(route.request.post_data_json)
        else:
            submitted.append(route.request.post_data_json)
        route.fulfill(status=400, json={'ok': False, 'error': '抖音作品编号无效'})

    endpoint = origin + '/api/reading/clip-*'
    app.route(endpoint, old_receiver)
    assert '重启 Just Fun' in click(LEGACY, '…')
    assert probes == [{'kind': 'video', 'id': clip_id}], probes
    assert not submitted and requests.read_text().splitlines() == before
    [pending] = worker.evaluate('queued().then(rows=>rows.map(([,row])=>row))')
    assert pending['library'] == status['library'] and pending['clip']['id'] == clip_id
    assert pending['clip']['urls'] == [variant(PREVIEW_MEDIA)]

    app.unroute(endpoint, old_receiver)
    assert status.get('xVideo') is True, status
    app.reload()
    wait_for_recovery(LEGACY, 1)
    assert [c['id'] for c in submitted] == [clip_id], submitted
    assert requests.read_text().splitlines() == before + [variant(PREVIEW_MEDIA)]
    [saved] = library.glob(f'*{clip_id}*.mp4')
    assert sha(saved) == sha(root / 'fixture.mp4')
    print('PASS X preview queued before legacy import, restart guidance, same-library recovery once')


if __name__ == '__main__':
    with TemporaryDirectory(prefix='jf-architecture-test-x-') as tmp, sync_playwright() as pw:
        root = Path(tmp)
        library = root / 'library'
        library.mkdir()
        flow['make_video_samples'](root)
        script = root / 'douyin.js'
        script.write_bytes(b"'use strict';\n" + PRELUDE.encode() + BUILD.read_bytes())
        proc, port, log = launch(script, library, root / 'home')
        try:
            origin = f'http://127.0.0.1:{port}'
            status, _, data = urlopen(origin + '/api/reading/web-clipper.zip')
            assert status == 200
            ext = root / 'extension'
            with ZipFile(BytesIO(data)) as archive:
                archive.extractall(ext)
            args = ['--no-sandbox', '--disable-background-networking', '--disable-extensions-except=' + str(ext),
                    '--load-extension=' + str(ext), '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1']
            with pw.chromium.launch_persistent_context(
                root / 'profile', channel='chromium', headless=True, args=args
            ) as context:
                exercise(context, root, origin, library)
        finally:
            stop(proc, log)
