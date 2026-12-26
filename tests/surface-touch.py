"""Tablet desk: real Chromium pinch and drag, full stacks and layered dismissal."""
from pathlib import Path
from tempfile import TemporaryDirectory

from PIL import Image
from playwright.sync_api import expect, sync_playwright

from isolated import BUILD, launch, sha, stop


def exercise(page):
    cdp = page.context.new_cdp_session(page)

    def touch(kind, points):
        cdp.send('Input.dispatchTouchEvent', {
            'type': kind,
            'touchPoints': [dict(id=i+1, x=x, y=y) for i, (x, y) in enumerate(points)]
        })

    desk = page.locator('#jfSurface')
    cards = page.locator('.jfSurfaceCard')
    page.locator('#studioRailToggle').tap()
    page.locator('[data-media-kind=books]').tap()
    page.locator('.jfBookTile[title="scan.pdf"]').tap()
    ready = "!jfDeskRestoring && jfPdfJsState.pages.get(0)?.status==='ready'"
    page.wait_for_function(ready)
    touch('touchStart', [(250, 455), (570, 455)])
    for dx in [130, 108, 90, 68]:
        touch('touchMove', [(410-dx, 455), (410+dx, 455)])
    touch('touchEnd', [])
    expect(cards).to_have_count(6)
    assert page.evaluate('jfDeskPdfZoom===1 && jfPdfPinchBaseZoom===null')

    card = cards.first
    box = card.bounding_box()
    x, y = box['x']+box['width']/2, box['y']+box['height']/2
    touch('touchStart', [(x, y)])
    for delta in [20, 45, 70]:
        touch('touchMove', [(x+delta, y+delta)])
    touch('touchEnd', [])
    expect(desk).to_be_visible()
    assert card.bounding_box()['x'] > box['x']+50
    expect(page.locator('.jfSurfaceTile.moving')).to_have_count(0)
    print('PASS two-finger pinch at fit and touch drag without opening a card')

    add = page.locator('#jfSurfaceAdd')
    picker = page.locator('.jfSurfacePicker')
    add.focus()
    page.keyboard.press('Enter')
    expect(page.locator('#jfSurfaceAttach')).to_be_focused()
    available = picker.locator('[aria-pressed=false]')
    # A high-z card used to cover the picker, making its rows impossible
    # to tap, even though the picker was still visible.
    for count in range(7, 13):
        available.first.tap()
        expect(cards).to_have_count(count)
    available.first.tap()
    expect(cards).to_have_count(12)
    expect(page.locator('.jfSurfaceStatus')).to_contain_text('已满')
    page.keyboard.press('Escape')
    expect(add).to_be_focused()
    expect(picker).to_be_hidden()
    expect(desk).to_be_visible()
    print('PASS picker above a full stack and Escape restores toolbar focus')

    page.locator('#jfSurfaceStack').tap()
    page.locator('#jfSurfaceClose').focus()
    page.keyboard.press('Tab')
    expect(card).to_be_focused()
    assert card.evaluate('e=>Number(e.parentNode.style.zIndex)===12')
    page.keyboard.press('Tab')
    expect(page.locator('.jfSurfaceRemove').first).to_be_focused()
    page.keyboard.press('Enter')
    expect(cards).to_have_count(11)
    expect(cards.first).to_be_focused()
    page.locator('#jfSurfaceSpread').tap()
    page.set_viewport_size({'width': 1080, 'height': 820})
    page.wait_for_function("""()=>{const stage=document.querySelector('.jfSurfaceStage');
        return stage.clientWidth>900 && [...stage.children].every(t=>
            t.offsetLeft>=0 && t.offsetTop>=0 &&
            t.offsetLeft+t.offsetWidth<=stage.clientWidth &&
            t.offsetTop+t.offsetHeight<=stage.clientHeight)}""")
    # Close a picker with a real tap over an underlying card, not a click
    # forced through the overlay. It must not leave the desk.
    first = cards.first.bounding_box()
    add.tap()
    page.touchscreen.tap(first['x']+first['width']/2, first['y']+first['height']/2)
    expect(picker).to_be_hidden()
    expect(desk).to_be_visible()
    expect(cards).to_have_count(11)
    page.locator('.jfSurfaceRemove').last.tap()
    expect(cards).to_have_count(10)
    add.tap()
    desk.evaluate('d=>d.requestClose()')
    expect(picker).to_be_hidden()
    expect(desk).to_be_visible()
    page.locator('#jfSurfaceClose').tap()
    expect(desk).to_be_hidden()
    page.wait_for_function(ready)
    assert page.evaluate('jfDeskChapter===0 && jfDeskPdfZoom===1')
    print('PASS keyboard lift and removal, rotate, outside tap, touch removal and back')


def main():
    with TemporaryDirectory(prefix='jf-architecture-test-surface-touch-') as tmp, sync_playwright() as pw:
        root = Path(tmp)
        lib = root / 'library'
        lib.mkdir()
        sheets = [Image.new('L', (360, 510), 225+i) for i in range(7)]
        sheets[0].save(lib/'scan.pdf', save_all=True, append_images=sheets[1:])
        for n in range(14):
            (lib/f'book-{n:02}.txt').write_text(f'合成书籍 {n}\n' + '正文。\n'*50, encoding='utf-8')
        before = {p: sha(p) for p in lib.iterdir()}
        proc, port, log = launch(BUILD, lib, root/'home')
        try:
            browser = pw.chromium.launch(executable_path='/usr/bin/chromium', args=['--no-sandbox'])
            page = browser.new_page(viewport={'width': 820, 'height': 1080},
                                    has_touch=True, is_mobile=True, reduced_motion='reduce')
            errors = []
            page.on('pageerror', lambda exc: errors.append(str(exc)))
            page.goto(f'http://127.0.0.1:{port}/', wait_until='domcontentloaded')
            page.wait_for_function("!document.body.classList.contains('jfBooting')")
            exercise(page)
            browser.close()
            assert not errors, errors
            assert all(sha(p) == digest for p, digest in before.items())
        finally:
            stop(proc, log)


if __name__ == '__main__':
    main()
