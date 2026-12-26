"""Preserve a panned scan across a tablet rotation and a round trip."""
from pathlib import Path
from tempfile import TemporaryDirectory

from PIL import Image, ImageDraw
from playwright.sync_api import sync_playwright

from isolated import BUILD, launch, sha, stop


def anchor(page):
    # Measure the actual page, independently of any coordinates saved for relay.
    page.wait_for_function("""()=>{
        const r=jfPdfJsState.pages.get(3);
        return !jfDeskRestoring && r?.status==='ready' && r.el.offsetWidth===jfPdfJsPageWidth();
    }""")
    return page.evaluate("""()=>{
        const rect=jfPdfJsState.pages.get(3).el.getBoundingClientRect();
        const frame=jfReadCenter.getBoundingClientRect();
        return [(frame.left+frame.width/2-rect.left)/rect.width,
                (frame.top+Math.min(frame.height*.35,240)-rect.top)/rect.height];
    }""")


def check(page, expected):
    actual = anchor(page)
    assert all(abs(a-b) < .004 for a, b in zip(actual, expected)), (page.viewport_size, actual, expected)


def exercise(desktop, tablet, url):
    # This geometry check works without a LAN interface. The separate end-to-end
    # relay test exercises QR pairing and resource authorization.
    for page in (desktop, tablet):
        page.goto(url, wait_until='domcontentloaded')
        page.wait_for_function("!document.body.classList.contains('jfBooting')")
    desktop.locator('#studioRailToggle').click()
    desktop.locator('[data-media-kind=books]').click()
    desktop.locator('.jfBookTile').first.click()
    desktop.wait_for_function("jfPdfJsState.pages.get(0)?.status==='ready'")
    desktop.evaluate('jfPdfJsPage(3,true)')
    anchor(desktop)
    desktop.evaluate('jfDeskPdfScale(1.7)')
    anchor(desktop)
    desktop.evaluate("""()=>{
        const r=jfPdfJsState.pages.get(3);
        jfReadCenter.scrollTop+=jfPdfJsPagePosition(r)+r.el.offsetHeight*.52-240;
        jfReadCenter.scrollLeft=290;
    }""")
    point = anchor(desktop)
    payload = desktop.evaluate('[jfDeskBook,jfRelayBookPosition()]')
    tablet.evaluate("""async ([book,position])=>{
        window.jfRelayClient=true;
        await jfRelayOpenBook(book,position);
    }""", payload)
    check(tablet, point)
    for width, height in ((1080, 820), (820, 1080))*2:
        tablet.set_viewport_size({'width': width, 'height': height})
        check(tablet, point)
    desktop.evaluate('position=>jfRelayApplyBookPosition(position)', tablet.evaluate('jfRelayBookPosition()'))
    check(desktop, point)


def main():
    with TemporaryDirectory(prefix='jf-architecture-test-anchor-') as tmp, sync_playwright() as pw:
        root = Path(tmp)
        lib = root / 'library'
        lib.mkdir()
        pdf = lib / 'scan.pdf'
        pages = [Image.new('L', (480, 680), 241) for _ in range(9)]
        for i, sheet in enumerate(pages):
            draw = ImageDraw.Draw(sheet)
            for y in range(40, 645, 25):
                draw.text((45, y), f'Page {i+1} line {y} fine print', fill=50)
        pages[0].save(pdf, 'PDF', save_all=True, append_images=pages[1:])
        before = sha(pdf)
        proc, port, log = launch(BUILD, lib, root / 'home')
        try:
            browser = pw.chromium.launch(executable_path='/usr/bin/chromium', args=['--no-sandbox'])
            desktop = browser.new_page(viewport={'width': 1400, 'height': 900})
            tablet = browser.new_page(viewport={'width': 820, 'height': 1080}, has_touch=True)
            exercise(desktop, tablet, f'http://127.0.0.1:{port}/')
            browser.close()
        finally:
            stop(proc, log)
        assert before == sha(pdf)
        print('PASS relay PDF anchor across devices, repeated rotations and return')


if __name__ == '__main__':
    main()
