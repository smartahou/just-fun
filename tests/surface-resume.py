"""Switch real desk cards across paper, PDF and reflowed books without losing text anchors."""
from pathlib import Path
import runpy
import shutil
from tempfile import TemporaryDirectory

from playwright.sync_api import sync_playwright

from isolated import BUILD, ROOT, launch, stop


fixture = runpy.run_path(str(ROOT / 'tests/relay-v7228.py'))['fixture']


def switch(page, title):
    page.keyboard.press('Alt+Backquote')
    page.wait_for_function("""jfSurface.isOpen() &&
        !document.getElementById('jfSurface').hasAttribute('aria-busy')""")
    page.locator(f'#jfSurface .jfSurfaceCard[title="{title}"]').click()
    page.wait_for_function("""title=>!jfSurface.isOpen() && !jfDeskRestoring &&
        jfDeskBook?.title===title""", arg=title)


def position(page):
    return page.evaluate('jfDeskItems.current().position')


def reference(page, book):
    return page.evaluate("""id=>{
        const key=Object.keys(localStorage).find(k=>k.startsWith('jf.surface.'));
        return JSON.parse(localStorage[key]).recent.find(i=>i.id===id).position;
    }""", book)


def exercise(page):
    page.wait_for_function("!document.body.classList.contains('jfBooting')")
    switch(page, 'pages')
    page.wait_for_function('jfDeskFlow.length===4')
    page.mouse.move(620, 350)
    # Derive the wheel distance from this browser's chapter geometry so a
    # different system fallback font doesn't land on the wrong chapter.
    distance = page.evaluate("""()=>{
        const chapter=jfDeskFlow.find(s=>s.n===1).el.getBoundingClientRect();
        return Math.round(chapter.top-jfReadCenter.getBoundingClientRect().top+chapter.height*.35);
    }""")
    page.mouse.wheel(0, distance)
    page.wait_for_function('jfDeskCurrentPosition().chapter===1')
    epub = position(page)
    epub_id = page.evaluate('jfDeskBook.id')
    switch(page, 'prose')
    page.mouse.move(620, 350)
    page.mouse.wheel(0, 1440)
    page.wait_for_function('jfReadCenter.scrollTop>=1400')
    txt = position(page)
    txt_id = page.evaluate('jfDeskBook.id')
    assert epub['offset'] > 0 and txt['offset'] > 0
    switch(page, 'second')
    page.locator('#jfReadPaged').click()
    page.wait_for_function('jfDeskPaged && !jfDeskRestoring && jfDeskPages.length>3')
    page.keyboard.press('ArrowRight')
    page.wait_for_function('jfDeskPageIndex===2')
    paper = position(page)
    switch(page, 'scan')
    page.evaluate('async()=>{await jfPdfJsPage(4,true);jfReadCenter.scrollTop+=312}')
    page.wait_for_function('jfDeskItems.current()?.position.chapter===4')
    pdf = position(page)
    switch(page, 'second')
    assert position(page)['mode'] == 'paged' and position(page)['offset'] == paper['offset']
    switch(page, 'scan')
    restored = position(page)
    assert restored['chapter'] == 4 and abs(restored['y']-pdf['y']) < .03, (pdf, restored)

    # A ratio alone moves the reading line when the window is resized.
    references = {book: reference(page, book) for book in (txt_id, epub_id)}
    page.set_viewport_size({'width': 640, 'height': 820})
    switch(page, 'prose')
    line = page.evaluate("""offset=>jfDeskRangeAtOffset(jfReadText,offset)
        .getClientRects()[0].top-jfReadCenter.getBoundingClientRect().top""", txt['offset'])
    assert abs(line-txt['anchorY']) <= 2, (txt, position(page), line)
    for book, point in ((txt_id, txt), (epub_id, epub)):
        saved = references[book]
        assert (saved.get('offset'), saved.get('anchorY')) == (point['offset'], point['anchorY']), (point, saved)
    switch(page, 'pages')
    line = page.evaluate("""p=>jfDeskRangeAtOffset(jfDeskFlow.find(s=>s.n===p.chapter).el,p.offset)
        .getClientRects()[0].top-jfReadCenter.getBoundingClientRect().top""", epub)
    assert abs(line-epub['anchorY']) <= 2, (epub, position(page), line)
    print('PASS surface EPUB/TXT anchors, paper spread and PDF page after card switches and resize')


def main():
    with TemporaryDirectory(prefix='jf-architecture-test-resume-') as tmp, sync_playwright() as pw:
        root = Path(tmp)
        lib = root / 'lib'
        fixture(lib)
        shutil.copy(lib / 'pages.epub', lib / 'second.epub')
        proc, port, log = launch(BUILD, lib, root / 'home')
        try:
            browser = pw.chromium.launch(executable_path='/usr/bin/chromium', args=['--no-sandbox'])
            page = browser.new_page(viewport={'width': 1400, 'height': 900})
            page.goto(f'http://127.0.0.1:{port}/', wait_until='domcontentloaded')
            exercise(page)
            browser.close()
        finally:
            stop(proc, log)


if __name__ == '__main__':
    main()
