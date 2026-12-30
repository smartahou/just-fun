"""Real private-network handoff between isolated desktop and tablet Chromium profiles."""
from contextlib import contextmanager
from ipaddress import ip_address
import json
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory
from urllib.parse import parse_qs, urlsplit
from zipfile import ZipFile

from PIL import Image, ImageDraw
from playwright.sync_api import expect, sync_playwright

from isolated import BUILD, launch, sha, stop


def fixture(lib):
    lib.mkdir()
    sheets = [Image.new('L', (480, 680), 242) for _ in range(9)]
    for i, sheet in enumerate(sheets):
        draw = ImageDraw.Draw(sheet)
        for y in range(40, 645, 25):
            draw.text((45, y), f'Scanned sheet {i+1}   Fine print   3.14159   Test', fill=60)
    sheets[0].save(lib / 'scan.pdf', save_all=True, append_images=sheets[1:])
    (lib / 'prose.txt').write_text('合成的测试段落。窗外是冬天，书桌上摆着一盆花。\n\n' * 320,
                                   encoding='utf-8')
    with ZipFile(lib / 'pages.epub', 'w') as z:
        z.writestr('mimetype', 'application/epub+zip')
        z.writestr('META-INF/container.xml', '<container><rootfiles><rootfile full-path="book.opf" '
                   'media-type="application/oebps-package+xml"/></rootfiles></container>')
        items = ''.join(f'<item id="p{i}" href="{i}.xhtml" media-type="application/xhtml+xml"/>' for i in range(4))
        spine = ''.join(f'<itemref idref="p{i}"/>' for i in range(4))
        z.writestr('book.opf', f'<package><manifest>{items}</manifest><spine>{spine}</spine></package>')
        for i in range(4):
            text = ''.join(f'<p>Chapter {i} · line {n} · 跨屏阅读位置</p>' for n in range(90))
            z.writestr(f'{i}.xhtml', f'<html><body>{text}</body></html>')
    subprocess.run(['ffmpeg', '-nostdin', '-loglevel', 'error', '-f', 'lavfi', '-i',
                    'testsrc2=size=160x120:rate=8:duration=24', '-an', '-c:v', 'libvpx',
                    '-deadline', 'realtime', str(lib / 'clip.webm')], check=True, timeout=30)
    return {p: sha(p) for p in lib.iterdir()}


def denied(response):
    assert 400 <= response.status < 500, (urlsplit(response.url).path, response.status)


@contextmanager
def handoff(desktop, tablet, kind, addresses, *, use_code=False, reclaim=False):
    # The next scan opens a new document, even when the listener reuses its port.
    tablet.goto('about:blank')
    if kind == 'video':
        desktop.locator('#feedToolsToggle').click()
    with desktop.expect_response('**/api/relay/start') as started:
        desktop.locator('#jfVideoRelay' if kind == 'video' else '#jfBookRelay').click()
    assert started.value.ok, started.value.status
    dialog = desktop.locator('#jfRelayDialog')
    expect(dialog).to_be_visible()
    qr = dialog.locator('#jfRelayLink[href] #jfRelayQR')
    expect(qr).to_be_visible()
    assert qr.evaluate("""c=>{
        const pixels=c.getContext('2d').getImageData(0,0,c.width,c.height).data;
        return pixels.some((v,i)=>i%4===0 && v!==pixels[0]);
    }"""), 'QR canvas is blank'
    link = dialog.locator('#jfRelayLink').evaluate('a=>a.href')
    assert link in [entry['url'] for entry in started.value.json()['links']]
    parts = urlsplit(link)
    assert parts.scheme == 'http' and parts.hostname in addresses and parts.port
    assert not parts.query and parts.path == '/'
    origin = f'http://{parts.netloc}'
    ticket, = parse_qs(parts.fragment)['relay']
    item_id = desktop.evaluate('currentFeedKey' if kind == 'video' else 'jfDeskBook.id')
    source = '/media/' + item_id if kind == 'video' else '/api/reading/outline?id=' + item_id
    # The desktop profile has no cookies for the private address. A ticket in
    # the QR fragment should remain unused until an explicit claim succeeds.
    guest = desktop.request
    assert not desktop.context.cookies(origin)
    denied(guest.get(origin + '/api/relay/current'))
    denied(guest.post(origin + '/api/relay/resume', headers={'Origin': origin, 'X-JF-Relay': '1'}, data={}))
    denied(guest.get(origin + source))
    denied(guest.post(origin + '/api/relay/claim', headers={'Origin': origin},
                      data={'ticket': ticket}))
    if use_code:
        # A saved home-screen URL can carry a previous relay cookie. It must
        # prompt for pairing instead of resuming the newly shared item.
        code = ''.join(dialog.locator('#jfRelayCode').inner_text().split())
        assert code == started.value.json()['code'] and len(code) == 8
        tablet.goto(origin, wait_until='domcontentloaded')
        tablet.locator('#jfRelayPin').fill(code)
    with tablet.expect_response('**/api/relay/claim') as claimed:
        if use_code:
            tablet.locator('#jfRelayJoin button[type=submit]').click()
        else:
            tablet.goto(link, wait_until='domcontentloaded')
    assert claimed.value.ok, claimed.value.status
    assert 'httponly' in (claimed.value.header_value('set-cookie') or '').lower()
    headers = {'Origin': origin, 'X-JF-Relay': '1'}
    denied(guest.post(origin + '/api/relay/claim', headers=headers, data={'ticket': ticket}))
    denied(guest.get(origin + '/api/relay/current'))
    current = tablet.request.get(origin + '/api/relay/current')
    assert current.ok, current.status
    item = current.json()
    assert (item['kind'], item['id']) == (kind, item_id)
    assert 'grant' not in item
    denied(tablet.request.post(origin + '/api/relay/end', headers=headers, data={'grant': 'old'}))
    for path in ['/api/data', '/api/books']:
        denied(tablet.request.get(origin + path))
    expect(tablet.locator('#jfRelayDialog')).to_be_hidden(timeout=25000)
    expect(tablet.locator('#jfRelayReturn')).to_be_visible(timeout=15000)
    yield origin
    if reclaim:
        desktop.locator('#jfRelayAction').click()
    else:
        tablet.locator('#jfRelayReturn').click()
    expect(dialog).to_be_hidden(timeout=15000)
    expect(tablet.locator('#jfRelayDialog')).to_have_attribute('data-step', 'done')


def position_sent(tablet, field, value):
    # Confirm the server received progress *before* tapping Return. A final
    # snapshot on return alone would mask broken in-session synchronisation.
    assert tablet.evaluate("""async ([key,target])=>{
        for(let i=0;i<50;i++){
            const r=await fetch('/api/relay/current',{cache:'no-store'});
            if(r.ok && Math.abs((await r.json()).position[key]-target)<.03)return true;
            await new Promise(resolve=>setTimeout(resolve,120));
        }
        return false;
    }""", [field, value]), (field, value)


def pdf_page(page, index):
    # Page selection can change at the start of the smooth scroll. Wait for
    # the reader's actual anchor to follow before taking the next action.
    page.wait_for_function("""i=>!jfDeskRestoring && jfDeskChapter===i &&
        jfPdfJsState.pages.get(i)?.status==='ready' && jfRelayBookPosition()?.chapter===i""",
                           arg=index)
    expect(page.locator(f'.jfPdfVirtualPage[data-pdf-index="{index}"] canvas')).to_be_in_viewport()


def books(desktop, tablet, addresses):
    desktop.locator('#jfClayToggle').click()
    desktop.locator('#studioRailToggle').click()
    desktop.locator('[data-media-kind=books]').click()
    prose = desktop.locator('.jfBookTile[title="prose.txt"]')
    other_id = prose.evaluate('e=>e.closest("[data-jf-book-rank]").dataset.jfBookRank')
    desktop.locator('.jfBookTile[title="scan.pdf"]').click()
    pdf_page(desktop, 0)
    desktop.evaluate('jfPdfJsPage(3,true)')
    pdf_page(desktop, 3)
    desktop.evaluate('jfDeskPdfScale(1.35)')
    desktop.locator('#jfPdfNight').click()
    desktop.locator('#jfPdfSharpen').click()
    pdf_page(desktop, 3)
    scan_id = desktop.evaluate('jfDeskBook.id')
    # Match a WebKit tablet without worker-side canvases. The same local
    # model must still produce a separate view and preserve the PDF canvas.
    tablet.add_init_script("Object.defineProperty(window,'OffscreenCanvas',{value:undefined})")
    with handoff(desktop, tablet, 'book', addresses) as origin:
        pdf_page(tablet, 3)
        expect(tablet.locator('html')).to_have_attribute('data-jf-clay', 'on')
        assert tablet.evaluate("localStorage.getItem('jf-clay')!=='on'")
        expect(tablet.locator('#jfPdfNight')).to_have_attribute('aria-pressed', 'true')
        assert tablet.evaluate('jfDeskPdfZoom') == 1.35
        tablet.wait_for_function("""()=>{const r=jfPdfJsState.pages.get(3);
            return !window.OffscreenCanvas && r?.scanCanvas?.isConnected &&
                r.scanCanvas!==r.canvas && r.scanCanvas.width*r.scanCanvas.height<4100000}""")
        tablet.locator('#jfReadImmersive').tap()
        tablet.wait_for_function("jfReader.classList.contains('immersive-hidden')")
        tablet.touchscreen.tap(410, 500)
        tablet.wait_for_function("!jfReader.classList.contains('immersive-hidden')")
        tablet.locator('#jfReadImmersive').tap()
        tablet.wait_for_function('!jfDeskImmersive')
        for path in ['/api/reading/outline?id=', '/api/reading/chapter?chapter=0&id=']:
            denied(tablet.request.get(origin + path + other_id))
        # A refresh has neither the original fragment nor a fresh ticket.
        tablet.wait_for_function('!location.hash.includes("relay=")')
        old_grant = tablet.evaluate('window.jfRelayGrant')
        tablet.reload(wait_until='domcontentloaded')
        expect(tablet.locator('#jfRelayDialog')).to_be_hidden(timeout=25000)
        pdf_page(tablet, 3)
        grant = tablet.evaluate('window.jfRelayGrant')
        assert grant and grant != old_grant
        headers = {'Origin': origin, 'X-JF-Relay': '1'}
        denied(tablet.request.post(origin + '/api/relay/end', headers=headers,
                                   data={'seq': 100, 'grant': old_grant}))
        workspace = tablet.request.get(origin + '/api/reading/workspace').json()
        denied(tablet.request.post(origin + '/api/reading/workspace',
                                   headers={'Origin': origin, 'X-JF-Relay-Grant': old_grant},
                                   data={'action': 'progress', 'bookId': scan_id, 'chapter': 0, 'total': 9,
                                         'ratio': 0, 'revision': workspace['revision']}))
        tablet.evaluate('jfPdfJsPage(5,true)')
        pdf_page(tablet, 5)
        position_sent(tablet, 'chapter', 5)
        # A delayed save or a duplicate end must not rewind or end the
        # already acknowledged sample, even with the current cookie.
        for operation in ('progress', 'end'):
            stale = tablet.request.post(origin + '/api/relay/' + operation, headers=headers,
                                        data={'grant': grant, 'seq': 1, 'position': {'chapter': 0}})
            assert stale.ok and stale.json()['position']['chapter'] == 5
            assert stale.json()['state'] == 'active'
    pdf_page(desktop, 5)
    print('PASS refresh invalidates earlier writes, late samples cannot rewind or close', flush=True)
    print('PASS PDF page transfer, scan without OffscreenCanvas, private scope, one-use ticket, refresh and return', flush=True)

    desktop.locator('#jfReadBack').click()
    prose.click()
    text_ready = """()=>!jfDeskRestoring && jfReadText.classList.contains('jfTxtProse') &&
        jfReadCenter.scrollHeight > jfReadCenter.clientHeight*2"""
    desktop.wait_for_function(text_ready)
    scroll = 'ratio=>jfReadCenter.scrollTop=(jfReadCenter.scrollHeight-jfReadCenter.clientHeight)*ratio'
    # Reflow shifts percentages across viewport widths. Verify the original
    # visible character is still on the same line relative to the viewport.
    at_character = """({offset,anchorY})=>{
        const rect=jfDeskRangeAtOffset(jfReadText,offset)?.getClientRects()[0];
        return rect && Math.abs(rect.top-jfReadCenter.getBoundingClientRect().top-anchorY)<3;
    }"""
    desktop.evaluate(scroll, .35)
    start = desktop.evaluate('jfRelayBookPosition()')
    assert start['offset'] > 0
    with handoff(desktop, tablet, 'book', addresses, use_code=True) as origin:
        tablet.wait_for_function(text_ready)
        tablet.wait_for_function(at_character, arg=start)
        denied(tablet.request.get(origin + '/api/reading/pdf?id=' + scan_id))
        tablet.evaluate(scroll, .72)
        position_sent(tablet, 'ratio', .72)
        end = tablet.evaluate('jfRelayBookPosition()')
        assert end['offset'] > start['offset']
    desktop.wait_for_function(at_character, arg=end)
    print('PASS numeric pairing, TXT scroll transfer and return, unrelated PDF blocked', flush=True)

    desktop.locator('#jfReadBack').click()
    desktop.locator('.jfBookTile[title="pages.epub"]').click()
    ready = "i=>!jfDeskRestoring && jfDeskFlow.length && jfDeskCurrentPosition().chapter===i"
    desktop.wait_for_function(ready, arg=0)
    desktop.evaluate("jfDeskShowChapter(1,.35)")
    desktop.wait_for_function(ready, arg=1)
    with handoff(desktop, tablet, 'book', addresses, reclaim=True):
        tablet.wait_for_function(ready, arg=1)
        tablet.evaluate("jfDeskShowChapter(2,.45)")
        tablet.wait_for_function(ready, arg=2)
        # Reclaim immediately, before the next periodic position sample.
    desktop.wait_for_function(ready, arg=2)
    print('PASS EPUB chapter transfer, desktop take-back and remote dismissal', flush=True)


def video(desktop, tablet, addresses):
    desktop.locator('#grid .jfCoverTile').click()
    desktop.wait_for_function('getCurrentFeedVideo()?.readyState>=2')
    seek = """([time,rate])=>{const v=getCurrentFeedVideo();
        v.pause();v.currentTime=time;v.playbackRate=rate}"""
    at_time = """([time,rate])=>{const v=getCurrentFeedVideo();return v?.readyState>=2 &&
        v.paused && !v.seeking && v.playbackRate===rate && Math.abs(v.currentTime-time)<.25}"""
    initial, final = [7, 1.25], [16, 1.5]
    desktop.evaluate(seek, initial)
    desktop.wait_for_function(at_time, arg=initial)
    with handoff(desktop, tablet, 'video', addresses):
        tablet.wait_for_function(at_time, arg=initial)
        tablet.evaluate(seek, final)
        tablet.wait_for_function(at_time, arg=final)
        position_sent(tablet, 'time', final[0])
    desktop.wait_for_function(at_time, arg=final)
    print('PASS paused video, time and speed transfer, progress and return', flush=True)


def main():
    interfaces = subprocess.check_output(['node', '-e', """
        console.log(JSON.stringify(Object.values(require('os').networkInterfaces()).flat()
          .filter(x=>x.family==='IPv4' && !x.internal).map(x=>x.address)))
    """])
    addresses = [a for a in json.loads(interfaces) if ip_address(a).is_private]
    if not addresses:
        print('SKIP real relay requires a private IPv4 interface')
        return
    with TemporaryDirectory(prefix='jf-architecture-test-relay-') as tmp, sync_playwright() as pw:
        root = Path(tmp)
        lib = root / 'library'
        originals = fixture(lib)
        # Deliberately launch without --lan. Only the single-item handoff
        # listener may be reachable via the selected private network address.
        proc, port, log = launch(BUILD, lib, root / 'home')
        try:
            browser = pw.chromium.launch(executable_path='/usr/bin/chromium',
                                         args=['--no-sandbox', '--no-proxy-server'])
            desktop = browser.new_page(viewport={'width': 1400, 'height': 900})
            tablet = browser.new_page(viewport={'width': 820, 'height': 1080}, has_touch=True)
            errors = []
            for page in (desktop, tablet):
                page.on('pageerror', lambda error: errors.append(str(error)))
            for exercise in (books, video):
                desktop.goto(f'http://127.0.0.1:{port}/', wait_until='domcontentloaded')
                desktop.wait_for_function("!document.body.classList.contains('jfBooting')")
                exercise(desktop, tablet, addresses)
            browser.close()
            assert not errors, errors
            assert all(sha(path) == digest for path, digest in originals.items())
        finally:
            stop(proc, log)


if __name__ == '__main__':
    main()
