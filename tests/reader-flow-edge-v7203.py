"""Real EPUB scroll boundaries, including input received during a chapter request."""
import json, pathlib, tempfile, urllib.request, zipfile
from playwright.sync_api import sync_playwright
from isolated import BUILD, launch, stop


def make_book(dest):
    with zipfile.ZipFile(dest, 'w') as z:
        z.writestr('mimetype', 'application/epub+zip')
        z.writestr('META-INF/container.xml', '<container><rootfiles><rootfile full-path="book.opf"/></rootfiles></container>')
        items = ''.join(f'<item id="c{i}" href="{i}.xhtml" media-type="application/xhtml+xml"/>' for i in range(9))
        spine = ''.join(f'<itemref idref="c{i}"/>' for i in range(9))
        z.writestr('book.opf', f'<package><metadata><dc:title>Flow</dc:title></metadata><manifest>{items}</manifest><spine>{spine}</spine></package>')
        for i in range(9):
            text = ''.join(f'<p>Section {i}, paragraph {j}. 连续滚动阅读。</p>' for j in range(45))
            z.writestr(f'{i}.xhtml', f'<html xmlns="http://www.w3.org/1999/xhtml"><body><h1>Section {i}</h1>{text}</body></html>')


with tempfile.TemporaryDirectory(prefix='jf-architecture-test-flow-edge-') as td, sync_playwright() as pw:
    root = pathlib.Path(td)
    lib = root/'library'
    lib.mkdir()
    make_book(lib/'flow.epub')
    proc, port, log = launch(BUILD, lib, root/'home')
    base = f'http://127.0.0.1:{port}'
    try:
        with urllib.request.urlopen(base+'/api/books?refresh=1', timeout=15) as response:
            book = json.load(response)['books'][0]['id']
        browser = pw.chromium.launch(executable_path='/usr/bin/chromium', args=['--no-sandbox'])
        for width, scheme in [(1440, 'light'), (390, 'dark')]:
            page = browser.new_page(viewport={'width':width, 'height':850}, color_scheme=scheme)
            errors = []
            page.on('pageerror', lambda e: errors.append(str(e)))
            page.goto(base, wait_until='domcontentloaded')
            page.wait_for_function("typeof jfDeskOpenReader==='function'")
            page.evaluate('id=>jfDeskOpenReader(id,0)', book)
            page.wait_for_function("!jfDeskRestoring && jfDeskFlow.length>=5 && !jfDeskFlowBusy")
            center = page.locator('#jfReadCenter')
            center.hover()
            page.mouse.wheel(0, 200)
            # Two scroll events within one task. The final one reaches the
            # bottom and there will be no upward wheel to rescue a missed load.
            center.evaluate("""c=>{
              c.scrollTop=250;
              c.dispatchEvent(new Event('scroll'));
              c.scrollTop=c.scrollHeight;
              c.dispatchEvent(new Event('scroll'));
            }""")
            page.locator('#jfReadText [data-chapter="5"]').wait_for(state='attached', timeout=5000)
            assert 'Section 5' in page.locator('#jfReadText [data-chapter="5"]').inner_text()
            print('PASS final scroll at bottom', width, flush=True)

            # Reverse during a real, delayed prepend. Recheck where the user
            # stopped, even if they never move again after the response.
            pending = []
            page.route('**/api/reading/chapter?*chapter=1', lambda route: pending.append(route))
            assert page.evaluate('()=>jfDeskCloseReader()')
            page.evaluate('id=>jfDeskOpenReader(id,2)', book)
            page.wait_for_function("!jfDeskRestoring && jfDeskFlow.some(s=>s.n===6)")
            center.evaluate("c=>{c.scrollTop=0;c.dispatchEvent(new Event('scroll'))}")
            for _ in range(120):
                if pending:
                    break
                page.wait_for_timeout(25)
            assert len(pending)==1, 'expected a single previous chapter fetch'
            center.evaluate("c=>{c.scrollTop=c.scrollHeight;c.dispatchEvent(new Event('scroll'))}")
            pending[0].continue_()
            page.locator('#jfReadText [data-chapter="7"]').wait_for(state='attached', timeout=5000)
            chapters = page.locator('#jfReadText [data-chapter]').evaluate_all('els=>els.map(x=>+x.dataset.chapter)')
            assert chapters == list(range(1,8)), chapters
            assert not errors, errors
            print('PASS reverse while loading, distinct ordered chapters', width, flush=True)
            page.close()
        browser.close()
    finally:
        stop(proc, log)
