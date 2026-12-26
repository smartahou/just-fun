"""A surface round trip must keep the same left and right pages in paper mode."""
import runpy
import subprocess
from pathlib import Path
from tempfile import TemporaryDirectory

from playwright.sync_api import sync_playwright

from isolated import ROOT, launch, stop


web = runpy.run_path(str(ROOT / 'tests/web-reader-v7231.py'))


def main():
    with TemporaryDirectory(prefix='jf-architecture-test-spread-') as tmp, sync_playwright() as pw:
        root = Path(tmp)
        lib = root / 'lib'
        lib.mkdir()
        subprocess.run(['ffmpeg', '-nostdin', '-loglevel', 'error', '-f', 'lavfi', '-i',
                        'testsrc2=size=160x120:rate=8:duration=12', '-an', '-c:v', 'libvpx',
                        '-deadline', 'realtime', str(lib / 'clip.webm')], check=True, timeout=30)
        script = root / 'fixture.js'
        web['fixture'](script)
        proc, port, log = launch(script, lib, root / 'home')
        try:
            browser = pw.chromium.launch(executable_path='/usr/bin/chromium', args=['--no-sandbox'])
            page = browser.new_page(viewport={'width': 1400, 'height': 900})
            page.goto(f'http://127.0.0.1:{port}/', wait_until='domcontentloaded')
            page.wait_for_function("!document.body.classList.contains('jfBooting')")
            article = page.evaluate("url=>jfDeskApi('import-web','POST',{url})", web['URL'])['book']
            assert page.evaluate("""async id=>{
                const items=await jfDeskItems.collect([],()=>{});
                return jfDeskItems.open(items.find(i=>i.id===id));
            }""", article['id'])
            page.wait_for_function('!jfDeskRestoring && jfReadCenter.scrollHeight>2000')
            page.locator('#jfReadPaged').click()
            page.wait_for_function('jfDeskPaged && !jfDeskRestoring && jfDeskPages.length>7')
            assert page.evaluate('jfDeskPagedGeometry().two')
            for index in (2, 4, 6):
                page.keyboard.press('ArrowRight')
                page.wait_for_function('index=>jfDeskPageIndex===index && !jfDeskRestoring', arg=index)

            def spread():
                return page.evaluate("""()=>jfDeskPages.slice(jfDeskPageIndex,jfDeskPageIndex+2)
                    .map(p=>[p[0].chapter,p[0].offset])""")

            before = spread()
            assert len(before) == 2 and before[0][0] > 0 and before[0][1] > 0, before
            assert page.evaluate("""async ()=>{
                const items=await jfDeskItems.collect([],()=>{});
                return jfDeskItems.open(items.find(i=>i.kind==='video'));
            }""")
            page.wait_for_function('getCurrentFeedVideo()?.readyState>1')
            # Read the persisted reference and resolve the tile again, as the surface does.
            assert page.evaluate("""async id=>{
                const key=Object.keys(localStorage).find(k=>k.startsWith('jf.surface.'));
                const ref=JSON.parse(localStorage[key]).recent.find(i=>i.id===id);
                const items=await jfDeskItems.collect([ref],()=>{});
                return jfDeskItems.open(items.find(i=>i.id===id));
            }""", article['id'])
            page.wait_for_function('jfDeskPaged && !jfDeskRestoring && jfDeskPages.length>1')
            after = spread()
            assert after == before, (before, after)
            assert page.evaluate('jfDeskItems.current().position.offset') == before[0][1]
            assert page.evaluate('jfDeskCloseReader()')
            saved = page.evaluate('id=>jfDeskWorkspace.progress[id]', article['id'])
            assert [saved['chapter'], saved['offset']] == before[0], saved
            # Opening an explicit chapter from the shelf still starts at that chapter.
            page.evaluate('id=>jfDeskOpenReader(id,1)', article['id'])
            assert spread()[0] == [1, 0], spread()
            # A marked cover is excluded even when replaying a prefix. Legacy
            # references without an offset still use the ratio anchor.
            assert page.evaluate("""async ()=>{
                jfDeskOutline.chapters[0].paperOmit='cover';
                await jfDeskShowChapter(1,.65,null,null,null,0);
                const source=jfDeskFlow[0];
                const anchor=Math.round(.65*source.el.textContent.length);
                return source.n===1 && jfDeskPageIndex>0 &&
                    jfDeskPageIndex===jfDeskPageForAnchor(jfDeskPages,1,anchor,2);
            }""")
            browser.close()
            print('PASS surface spread', before, after)
        finally:
            stop(proc, log)


if __name__ == '__main__':
    main()
