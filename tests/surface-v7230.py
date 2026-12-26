"""Liquid desktop. Use real app clicks, gestures, rendered cards and storage in an isolated library."""
from pathlib import Path
import runpy
from tempfile import TemporaryDirectory

from PIL import Image
from playwright.sync_api import expect, sync_playwright

from isolated import BUILD, launch, sha, stop

relay = runpy.run_path(str(Path(__file__).with_name('relay-v7228.py')))
tiles = '#jfSurface .jfSurfaceTile'
scan = tiles + ':has(.jfSurfaceCard[title="scan"])'
video = tiles + '[data-kind="video"]'
photo = tiles + '[data-kind="image"]'


def shown(page):
    expect(page.locator('#jfSurface')).to_be_visible()
    expect(page.locator(tiles)).to_have_count(5)
    page.wait_for_function("!document.getElementById('jfSurface').hasAttribute('aria-busy')")


def coords(page):
    return page.locator(scan).evaluate('e=>[e.offsetLeft,e.offsetTop]')


def pinch(page, scale):
    page.evaluate("""scale=>{
        const surface=document.getElementById('jfReadCenter');
        function fire(type, d){
            const touches=d?[0,1].map(i=>new Touch({identifier:i,target:surface,
                clientX:innerWidth/2+(i-.5)*d,clientY:280})):[];
            surface.dispatchEvent(new TouchEvent(type,{touches,bubbles:true,cancelable:true}));
        }
        fire('touchstart',240);
        fire('touchmove',190);
        fire('touchmove',240*scale);
        fire('touchend',0);
    }""", scale)


def exercise(page):
    page.wait_for_function("!document.body.classList.contains('jfBooting')")
    page.locator('#jfGlassToggle').click()
    page.locator('#studioRailToggle').click()
    page.locator('[data-media-kind=books]').click()
    page.locator('.jfBookTile[title="scan.pdf"]').click()
    relay['pdf_page'](page, 0)
    page.evaluate('jfPdfJsPage(3,true)')
    relay['pdf_page'](page, 3)
    page.wait_for_function('!jfDeskRestoring && jfDeskPdfZoom===1')
    pinch(page, .41)
    shown(page)
    assert page.evaluate("jfDeskPdfZoom===1 && jfPdfPinchBaseZoom===null")
    expect(page.locator(scan + ' img')).to_be_visible()
    expect(page.locator(scan)).to_contain_text('第 4 页')
    page.locator('#jfSurfaceClose').click()
    relay['pdf_page'](page, 3)
    page.locator('#jfBookSurface').click()
    shown(page)
    page.mouse.move(1, 1)
    pos = coords(page)
    card = page.locator(scan + ' .jfSurfaceCard')
    card.hover()
    box = card.bounding_box()
    page.mouse.down()
    page.mouse.move(box['x']+box['width']/2+84, box['y']+box['height']/2+56, steps=12)
    page.mouse.up()
    moved = coords(page)
    assert moved[0]-pos[0] >= 75 and moved[1]-pos[1] >= 48, (moved, pos)
    expect(page.locator('#jfSurface')).to_be_visible()
    page.keyboard.press('Escape')
    page.locator('#jfBookSurface').click()
    shown(page)
    assert coords(page) == moved
    store = page.evaluate("""()=>localStorage[Object.keys(localStorage).find(k=>k.startsWith('jf.surface.'))]""")
    assert store and 'scan' not in store and 'prose' not in store and 'data:image' not in store
    page.reload(wait_until='domcontentloaded')
    page.wait_for_function("!document.body.classList.contains('jfBooting')")
    page.locator('#jfSurfaceToggle').click()
    shown(page)
    assert coords(page) == moved
    print('PASS pinch at fit, unchanged page and zoom, drag vs tap, persisted library layout and private references')

    page.locator('#jfSurfaceStack').click()
    page.wait_for_function("""()=>{const a=[...document.querySelectorAll('.jfSurfaceTile[data-kind=book]')];
        return Math.abs(a[0].offsetLeft-a[1].offsetLeft)<22}""")
    k = page.locator(scan).get_attribute('data-key')
    page.locator('.jfSurfaceTab[data-key="'+k+'"]').click()
    assert page.locator(scan).evaluate("e=>Number(e.style.zIndex)===5")
    page.locator('#jfSurfaceSpread').click()
    page.wait_for_function("""()=>!document.querySelector('.jfSurfaceStage').classList.contains('arranging')""")
    page.locator(photo).hover()
    page.locator(photo+' .jfSurfaceRemove').click()
    expect(page.locator(photo)).to_have_count(0)
    page.locator('#jfSurfaceAdd').click()
    page.locator('.jfSurfacePicker button[data-key^="image:"]').click()
    page.keyboard.press('Escape')
    shown(page)
    page.locator(photo+' .jfSurfaceCard').click()
    expect(page.locator('#assetView')).to_have_class('assetView photoDetail open')
    page.locator('#jfPhotoSurface').click()
    shown(page)
    print('PASS stack, restore focus, spread, remove reference, re-add and open photo')

    page.locator(video+' .jfSurfaceCard').click()
    page.wait_for_function("getCurrentFeedVideo()?.readyState>=2")
    page.evaluate("""()=>{const v=getCurrentFeedVideo();v.pause();v.currentTime=7;v.playbackRate=1.25}""")
    page.wait_for_function("!getCurrentFeedVideo().seeking")
    page.locator('#feedToolsToggle').click()
    page.locator('#jfVideoSurface').click()
    shown(page)
    expect(page.locator(video+' img')).to_be_visible()
    page.locator(scan+' .jfSurfaceCard').click()
    relay['pdf_page'](page, 3)
    page.locator('#jfBookSurface').click()
    shown(page)
    page.locator(video+' .jfSurfaceCard').click()
    page.wait_for_function("""()=>{const v=getCurrentFeedVideo();
        return v?.currentTime>=6.9 && v.currentTime<10 && v.playbackRate===1.25}""")
    page.evaluate('getCurrentFeedVideo().play()')
    page.keyboard.press('Alt+Backquote')
    shown(page)
    assert page.evaluate('getCurrentFeedVideo().paused')
    page.keyboard.press('Escape')
    page.wait_for_function('!getCurrentFeedVideo().paused')
    print('PASS photo to video, captured frame, resume PDF and video with rate, auto-pause and return')

    page.evaluate('closeFeed()')
    page.locator('#jfSurfaceToggle').click()
    shown(page)
    for width, height in [(820, 1180), (390, 844), (320, 568), (740, 360)]:
        page.set_viewport_size({'width': width, 'height': height})
        page.wait_for_function("""()=>[...document.querySelectorAll('.jfSurfaceCard')].every(e=>{
            const b=e.getBoundingClientRect();
            return b.x>=0 && b.right<=innerWidth && b.y>38 && b.bottom<innerHeight-36
                && e.contains(document.elementFromPoint(b.x+b.width/2, b.y+b.height/2))})""", timeout=3500)
    page.locator('#jfSurfaceClose').click()
    page.locator('#jfSurfaceToggle').click()
    shown(page)
    print('PASS 820, 390, 320 and landscape touch layouts with reachable cards')

    page.set_viewport_size({'width': 1280, 'height': 850})
    temporary = page.locator('.jfSurfaceTile[data-key^="image:temp-"]')
    for source in ('paste', 'drop'):
        page.evaluate("""async type=>{
            const c=document.createElement('canvas');c.width=24;c.height=48;
            c.getContext('2d').fillRect(0,0,18,42);
            const blob=await new Promise(r=>c.toBlob(r));
            const transfer=new DataTransfer();
            transfer.items.add(new File([blob],'private-chart.png',{type:'image/png'}));
            const target=document.querySelector('#jfSurface');
            target.dispatchEvent(type==='paste'?new ClipboardEvent(type,{clipboardData:transfer}):
                new DragEvent(type,{dataTransfer:transfer}));
        }""", source)
        expect(temporary).to_have_count(1)
        temporary.locator('.jfSurfaceCard').click()
        expect(page.locator('.jfSurfaceLightbox img')).to_be_visible()
        page.keyboard.press('Escape')
        expect(page.locator('.jfSurfaceLightbox')).to_be_hidden()
        data = page.evaluate("()=>localStorage[Object.keys(localStorage).find(k=>k.startsWith('jf.surface.'))]")
        assert all(s not in data for s in ['temp-', 'private-chart', 'blob:', 'data:image'])
        if source == 'paste':
            temporary.hover()
            temporary.locator('.jfSurfaceRemove').click()
            expect(temporary).to_have_count(0)
    page.keyboard.press('Escape')
    page.locator('#jfSurfaceToggle').click()
    expect(temporary).to_have_count(1)
    page.reload(wait_until='domcontentloaded')
    page.wait_for_function("!document.body.classList.contains('jfBooting')")
    page.locator('#jfSurfaceToggle').click()
    shown(page)
    expect(temporary).to_have_count(0)
    print('PASS paste and drop a private image, enlarge, release or retain only until reload')

    # A new browser document has no in-memory PDF toggles. Verify both the
    # visible page and the controls, not just the serialized position.
    page.locator(scan+' .jfSurfaceCard').click()
    relay['pdf_page'](page, 3)
    page.locator('#jfPdfNight').click()
    page.locator('#jfPdfSharpen').click()
    page.evaluate('jfDeskPdfScale(1.45)')
    relay['pdf_page'](page, 3)
    page.locator('#jfBookSurface').click()
    shown(page)
    page.reload(wait_until='domcontentloaded')
    page.wait_for_function("!document.body.classList.contains('jfBooting')")
    page.locator('#jfSurfaceToggle').click()
    shown(page)
    page.locator(scan+' .jfSurfaceCard').click()
    relay['pdf_page'](page, 3)
    assert page.evaluate('jfDeskPdfZoom===1.45 && jfPdfJsState.night && !!jfPdfJsState.sharp')
    for button in ['#jfPdfNight', '#jfPdfSharpen']:
        expect(page.locator(button)).to_have_attribute('aria-pressed', 'true')
    expect(page.locator('.jfPdfVirtualPage.jfPdfPageNight.jfPdfSharpStrong[data-pdf-index="3"]')).to_be_visible()
    print('PASS PDF desk resume restores zoom, night and scan enhancement on reload')


def main():
    with TemporaryDirectory(prefix='jf-architecture-test-surface-') as tmp, sync_playwright() as pw:
        root = Path(tmp)
        lib = root / 'library'
        relay['fixture'](lib)
        Image.new('RGB', (700, 450), '#174683').save(lib / 'night.jpg')
        originals = {p: sha(p) for p in lib.iterdir()}
        proc, port, log = launch(BUILD, lib, root / 'home')
        try:
            browser = pw.chromium.launch(executable_path='/usr/bin/chromium', args=['--no-sandbox'])
            page = browser.new_page(viewport={'width': 1280, 'height': 850}, has_touch=True)
            page.set_default_timeout(9000)
            errors = []
            page.on('pageerror', lambda error: errors.append(str(error)))
            page.goto(f'http://127.0.0.1:{port}', wait_until='domcontentloaded')
            exercise(page)
            browser.close()
            assert not errors, errors
            assert all(sha(path) == digest for path, digest in originals.items())
        finally:
            stop(proc, log)


if __name__ == '__main__':
    main()
