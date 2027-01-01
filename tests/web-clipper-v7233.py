"""Exercise unpacked MV3 capture in an isolated Playwright Chromium profile.

No live site or installed browser profile. The synthetic source origin is added
to a temporary manifest because a headless API call does not grant activeTab.
The toolbar handler, script execution and tab-to-tab transport run in Chromium.
"""
import json
import shutil
from contextlib import nullcontext
from io import BytesIO
from pathlib import Path
from tempfile import TemporaryDirectory
from zipfile import ZipFile

from playwright.sync_api import expect, sync_playwright

from isolated import BUILD, ROOT, launch, stop, urlopen

SOURCE = 'https://article.test/story/one?part=2#intro'
LOCAL = 'http://localhost:39531/'
RECEIVER = """<!doctype html><html data-jf-web-clip="1">
<div id="jfWebImport"></div><div id="jfBooksWorkspace"></div><div id="jfReader"></div>
<script>
  window.received=[];
  document.addEventListener('jf-web-clip', event=>{
    if(!window.busy){event.preventDefault();received.push(event.detail)}
  });
</script></html>"""
TEXT = '岸边的银杏树铺满了金黄色的叶子，微风拂过，远处传来了钟声。'
ARTICLE = f"""<!doctype html><html><head><title>投稿园地</title>
<meta name="author" content="河畔读者"><meta property="article:published_time" content="2026-12-25">
</head><body><nav>目录</nav><main><article>
<h1>银杏与河流</h1><p id="first">开篇。{TEXT}尾声。</p>
<h2>第二节</h2><p><a href="../two?a=1&amp;b=2" onclick="unsafe()">下一页</a></p>
<figure><img width="300" height="120" data-src="/leaf.png" alt="金黄 &amp; 绿色"><figcaption>河上的落叶</figcaption></figure>
<p><a href="https://shop.test/?token=hidden100">商店</a><a href="javascript:unsafe()">互动</a></p>
<pre><code>&lt;example&gt;</code></pre>
<div style="display:none">hidden1</div><aside>hidden2</aside>
<div hidden>hidden3</div><div data-private>hidden4</div>
<details><summary>说明</summary>hidden5</details>
<div class="recommendations comments">hidden6</div><button>hidden7</button>
<form><input value="hidden8"><textarea>hidden9</textarea></form>
<div contenteditable="true">hidden10</div><div class="ad-slot">hidden11</div>
<script>document.querySelector('article').insertAdjacentHTML('beforeend','<p>脚本渲染的段落</p>')</script>
</article></main></body></html>"""


def fixture(root, origin):
    status, headers, data = urlopen(origin + '/api/reading/web-clipper.zip')
    assert status == 200 and headers['Content-Type'] == 'application/zip', (status, headers)
    folder = root / 'extension'
    with ZipFile(BytesIO(data)) as archive:
        assert sorted(archive.namelist()) == ['bilibili.js', 'clipper.js', 'douyin.js', 'help.html', 'help.js', 'icon128.png',
                                              'icon32.png', 'manifest.json', 'popup.html', 'popup.js', 'x.js', 'youtube-parts.js', 'youtube.js']
        archive.extractall(folder)
    for file in folder.iterdir():
        source = ROOT / 'extensions/web-clipper' / file.name
        if file.suffix == '.png':
            assert file.read_bytes() == source.read_bytes(), file
        else:
            assert file.read_text(encoding='utf8') == source.read_text(encoding='utf8'), file
    manifest = folder / 'manifest.json'
    package = json.loads(manifest.read_text(encoding='utf8'))
    assert package['permissions'] == ['activeTab', 'scripting', 'storage', 'contextMenus', 'alarms']
    assert package['host_permissions'] == ['http://127.0.0.1/*', 'http://localhost/*']
    assert not {'externally_connectable', 'content_scripts', 'optional_permissions'}.intersection(package)
    package['host_permissions'].append('https://article.test/*')
    manifest.write_text(json.dumps(package), encoding='utf8')
    return folder


def select_excerpt(source):
    source.evaluate("""() => {
      const r=document.createRange(), n=document.querySelector('#first').firstChild;
      r.setStart(n,3);r.setEnd(n,n.length-3);getSelection().addRange(r);
    }""")


def exercise(context, origin, lib):
    worker = context.service_workers[0] if context.service_workers else context.wait_for_event('serviceworker', timeout=12000)
    assert worker.evaluate("chrome.runtime.onMessage.hasListeners() && !!chrome.runtime.getManifest().action.default_popup")
    unexpected = []

    def route(request):
        url = request.request.url
        if url.startswith(('chrome-extension://', origin + '/')):
            request.continue_()
        elif url.startswith(('http://127.0.0.1:', 'http://localhost:')):
            request.fulfill(content_type='text/html', body=RECEIVER)
        elif url.startswith('https://article.test/story/'):
            request.fulfill(content_type='text/html; charset=utf-8', body=ARTICLE)
        else:
            unexpected.append(url)
            request.abort()

    context.route('**/*', route)
    source = context.new_page()
    source.goto(SOURCE)

    def send(reason=None):
        source.bring_to_front()
        with (context.expect_page(timeout=12000) if reason else nullcontext()) as opened:
            worker.evaluate("""async () => {
                const [tab]=await chrome.tabs.query({active:true,lastFocusedWindow:true});
                await sendArticle(tab,'preview');
            }""")
        if reason:
            help_page = opened.value
            expect(help_page).to_have_url(worker.url.replace('clipper.js', 'help.html#' + reason))
            expect(help_page.locator('h1')).to_be_visible()
            assert help_page.locator('h1').inner_text()
            assert help_page.evaluate('document.documentElement.scrollWidth<=innerWidth')
            help_page.close()

    send('missing')
    app = context.new_page()
    app.goto(LOCAL)
    second = context.new_page()
    second.goto('http://localhost:39532/')
    send('multiple')
    assert not second.evaluate('received') and not app.evaluate('received')
    second.evaluate("delete document.documentElement.dataset.jfWebClip")
    send()
    assert not second.evaluate('received')
    payload, = app.evaluate('received')
    assert payload['url'] == SOURCE.split('#')[0] and payload['title'] == '银杏与河流'
    html = payload['html']
    for value in [TEXT, '河畔读者', '2026-12-25', '脚本渲染的段落', '<h2>第二节</h2>',
                  'https://article.test/two?a=1&amp;b=2', 'https://article.test/leaf.png',
                  '<figcaption>河上的落叶</figcaption>', '<code>&lt;example&gt;</code>']:
        assert value in html, (value, html)
    assert not any(x in html for x in ['hidden', 'unsafe', '<script', '<form', 'javascript:', '目录']), html

    select_excerpt(source)
    send()
    selected = app.evaluate('received[1].html')
    assert TEXT in selected and not any(x in selected for x in ['开篇', '尾声', '第二节', 'leaf.png']), selected
    source.locator('input').focus()
    send('private')
    source.reload()
    app.evaluate('window.busy=true')
    send('busy')
    source.evaluate("document.querySelector('#first').textContent='A'.repeat(580000)")
    send('size')
    source.goto(SOURCE.split('?')[0] + '?access_token=private')
    send('unsupported')
    assert app.evaluate('received.length') == 2
    app.close()
    second.close()

    # Run the downloaded clipper against the actual detached Just Fun app.
    # No illustration in this fixture so the local server never needs the network.
    source.goto(SOURCE)
    source.locator('figure').evaluate('node=>node.remove()')
    app = context.new_page()
    app.set_viewport_size(dict(width=1440, height=900))
    app.on('pageerror', lambda error: unexpected.append(str(error)))
    app.goto(origin + '/')
    app.wait_for_function("!document.body.classList.contains('jfBooting')")
    summary = app.locator('#jfWebSummary')
    select_excerpt(source)
    send()
    expect(summary).to_be_visible()
    expect(summary).to_contain_text(TEXT)
    for value in ['开篇', '尾声', '第二节', '脚本渲染的段落']:
        expect(summary).not_to_contain_text(value)
    app.locator('#jfWebCancel').click()
    expect(app.locator('#jfWebDialog')).to_be_hidden()
    assert not list(lib.rglob('*.epub'))

    source.evaluate('getSelection().removeAllRanges()')
    with app.expect_response('**/api/reading/web-preview') as preview:
        send()
    assert preview.value.ok, preview.value.text()
    expect(app.locator('#jfWebDialog')).to_be_visible()
    expect(app.locator('#jfWebUrl')).to_have_value(SOURCE.split('#')[0])
    expect(summary).to_be_visible()
    for value in ['银杏与河流', '河畔读者', '2026-12-25', TEXT]:
        expect(summary).to_contain_text(value)
    assert not list(lib.rglob('*.epub'))
    with app.expect_response('**/api/reading/import-web') as saved:
        app.locator('#jfWebSubmit').click()
    assert saved.value.ok, saved.value.text()
    assert saved.value.json()['book']['webUrl'] == SOURCE.split('#')[0]
    expect(app.locator('#jfWebDialog')).to_be_hidden()
    expect(app.locator('#jfReader')).to_be_visible()
    reading = app.locator('#jfReadText')
    expect(reading).to_contain_text('开篇。' + TEXT + '尾声。')
    expect(reading).to_contain_text('脚本渲染的段落')
    expect(reading).not_to_contain_text('hidden')
    expect(reading.locator('a').filter(has_text='下一页')).to_have_attribute('href', 'https://article.test/two?a=1&b=2')
    assert len(list(lib.rglob('*.epub'))) == 1
    assert not unexpected, unexpected


if __name__ == '__main__':
    with TemporaryDirectory(prefix='jf-architecture-test-clipper-') as tmp, sync_playwright() as pw:
        root = Path(tmp)
        lib = root / 'library'
        lib.mkdir()
        script = root / 'douyin.js'
        shutil.copyfile(BUILD, script)
        proc, port, log = launch(script, lib, root / 'home')
        try:
            origin = f'http://127.0.0.1:{port}'
            ext = fixture(root, origin)
            with pw.chromium.launch_persistent_context(
                root / 'profile', channel='chromium', headless=True, viewport={'width': 360, 'height': 640},
                args=['--no-sandbox', '--disable-extensions-except=' + str(ext), '--load-extension=' + str(ext)]
            ) as context:
                exercise(context, origin, lib)
        finally:
            stop(proc, log)
    print('PASS downloaded MV3 clipper, article and selection capture, privacy, receiver guards, preview, EPUB and reader')
