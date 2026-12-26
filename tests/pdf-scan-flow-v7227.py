"""Exercise page priority, bounded scan reuse and cancellation in PDF.js."""
from pathlib import Path
import tempfile

from PIL import Image, ImageDraw
from playwright.sync_api import sync_playwright

from isolated import BUILD, launch, sha, stop


def exercise(page):
    page.wait_for_function("jfPdfJsState.pages.get(0)?.status==='ready'")
    # Observe actual PDF.js requests and worker results without mocking either.
    page.evaluate("""()=>{
        const doc=jfPdfJsState.doc, get=doc.getPage.bind(doc);
        const create=window.createImageBitmap;
        const proto=ImageBitmapRenderingContext.prototype, transfer=proto.transferFromImageBitmap;
        window.requested=[];window.started=[];window.views=[];
        doc.getPage=(n)=>{requested.push(n);return get(n)};
        window.createImageBitmap=(src,...args)=>{
            const r=[...jfPdfJsState.pages.values()].find(r=>r.canvas===src);
            if(r)started.push(r.index);
            const bitmap=create(src,...args);
            if(r?.index===1 && window.holdNext){
                return bitmap.then(value=>new Promise(resolve=>{
                    window.heldBitmap=value;
                    window.continueScan=()=>resolve(value);
                }));
            }
            return bitmap;
        };
        proto.transferFromImageBitmap=function(bitmap){
            transfer.call(this,bitmap);
            if(this.canvas.classList.contains('jfPdfScanResult'))views.push(this.canvas);
        };
        window.jumpTo=i=>{
            const r=jfPdfJsState.pages.get(i);
            jfReadCenter.scrollTop+=jfPdfJsPagePosition(r)-18;
        };
    }""")
    page.evaluate('jfPdfJsPage(11)')
    page.wait_for_function("jfPdfJsState.pages.get(11)?.status==='ready'")
    order = page.evaluate('requested.filter(n=>n>=10)')
    assert order[0] == 12, order
    # At 200% the render approaches 14 MP, but each enhanced view is
    # under 1 MP. Both adjacent views should still fit the standby budget.
    page.evaluate('jfDeskPdfScale(2)')
    page.wait_for_function("jfPdfJsState.pages.get(11)?.status==='ready'")
    page.locator('#jfPdfSharpen').click()
    # Small movements within a page must not indefinitely restart its timer.
    page.wait_for_function("""()=>{
        if(started.length)return true;
        jfReadCenter.scrollTop+=jfReadCenter.scrollTop%2===0?1:-1;
        return false;
    }""")
    page.wait_for_function('views.length>=2')
    assert page.evaluate('started') == [11, 12]
    assert page.evaluate("""()=>{const c=jfPdfJsState.pages.get(11).canvas;
        return c.width*c.height>13500000 && views[0].width*views[0].height<1000000}""")
    assert page.evaluate('views[0].isConnected && !views[1].isConnected')
    print('PASS target first, adjacent page enhanced offscreen')

    for index in (12, 11, 12):
        page.evaluate('jumpTo', index)
        page.wait_for_function("""i=>jfDeskChapter===i &&
            jfPdfJsState.pages.get(i).scanCanvas===views[i-11] &&
            views[i-11].isConnected && !views[12-i].isConnected""", arg=index)
    assert page.evaluate('started.filter(i=>i===11||i===12)') == [11, 12]
    print('PASS forward and back reuse the same enhanced canvases')

    for index in (13, 14):
        page.wait_for_function('i=>views.length>=i-10', arg=index)
        page.evaluate('jumpTo', index)
        page.wait_for_function('i=>jfPdfJsState.pages.get(i).scanCanvas?.isConnected', arg=index)
    # The last sheet starts outside PDF.js's render margin at this zoom.
    # Scroll until it can be rendered but is still below the viewport.
    page.evaluate("""()=>{const last=jfPdfJsState.pages.get(15);
        jfReadCenter.scrollTop+=jfPdfJsPagePosition(last)-jfReadCenter.clientHeight-300}""")
    page.wait_for_function('views.length>=5')
    assert page.evaluate('views.filter(v=>v.width && !v.isConnected).length<=2 && !views[0].width')
    # Pause the next prefetch at the asynchronous bitmap hand-off, then
    # disable enhancement before it can reach the worker.
    page.evaluate('()=>{window.holdNext=true;jfPdfJsPage(0)}')
    page.wait_for_function('jfPdfJsState.pages.get(0)?.scanCanvas?.isConnected')
    assert page.evaluate('views.slice(0,5).every(v=>!v.width)')
    page.wait_for_function('window.heldBitmap?.width>0')
    page.locator('#jfPdfSharpen').click()
    page.evaluate('continueScan()')
    page.wait_for_function('heldBitmap.width===0')
    page.wait_for_function("jfPdfJsState.pages.get(0)?.status==='ready'")
    assert page.evaluate('views.every(v=>!v.width) && !document.querySelector(".jfPdfScanResult")')
    print('PASS bounded standby, virtual window eviction and disable')


def main():
    with tempfile.TemporaryDirectory(prefix='jf-architecture-test-scan-flow-') as tmp, sync_playwright() as pw:
        root = Path(tmp)
        lib = root / 'media'
        lib.mkdir()
        pdf = lib / 'flow.pdf'
        sheets = [Image.new('L', (500, 710), 235) for _ in range(16)]
        for n, sheet in enumerate(sheets):
            draw = ImageDraw.Draw(sheet)
            for y in range(60, 660, 18):
                draw.text((56, y), f'Page {n+1}   Chapter 3.14   Fine print    Aa Bb'*2, fill=90)
        sheets[0].save(pdf, 'PDF', save_all=True, append_images=sheets[1:])
        before = sha(pdf)
        proc, port, log = launch(BUILD, lib, root / 'home')
        try:
            browser = pw.chromium.launch(executable_path='/usr/bin/chromium', args=['--no-sandbox'])
            page = browser.new_page(viewport={'width': 810, 'height': 720})
            errors = []
            page.on('pageerror', lambda exc: errors.append(str(exc)))
            page.goto(f'http://127.0.0.1:{port}/', wait_until='domcontentloaded')
            page.wait_for_function("!document.body.classList.contains('jfBooting')")
            page.locator('#studioRailToggle').click()
            page.locator('[data-media-kind=books]').click()
            page.locator('.jfBookTile').first.click()
            exercise(page)
            browser.close()
            assert not errors, errors
        finally:
            stop(proc, log)
        assert before == sha(pdf)


if __name__ == '__main__':
    main()
