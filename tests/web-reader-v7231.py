"""Offline Chromium regression for importing an article, printing it and annotating it."""
import json
import runpy
import shutil
import time
from pathlib import Path
from tempfile import TemporaryDirectory

from playwright.sync_api import expect, sync_playwright

from isolated import BUILD, ROOT, launch, stop


choose = runpy.run_path(str(ROOT / 'tests/epub-selection-v7129.py'))['choose']
URL = 'https://example.org/issues/425.html'
TITLE = '实验周刊第四百二十五期'
QUOTE = '窗外的云朵倒映在河面上'
NOTE = '网页摘录与随想'
COMMENT = '读到这里，想起故乡的河。'


def fixture(script):
    """Replace only the network boundary in a detached copy. Keep extraction and storage real."""
    # Synthetic 240×120 monochrome stripes.
    image = ('iVBORw0KGgoAAAANSUhEUgAAAPAAAAB4AQAAAADkzUKKAAAAJUlEQVR42u3JIQEAAAwC'
             'MPpHISUNri43u/QUrbXWWmuttdb6swdq+1coziPTUQAAAABJRU5ErkJggg==')
    source = (
        f'<html><head><title>{TITLE}</title></head><body><nav>站点导航</nav>'
        f'<article><h1>{TITLE}</h1><p>夏天来了，{QUOTE}，桥上的行人慢下脚步。</p>'
        '<p><a href="../river?issue=425&amp;part=2#map">查看地图</a></p>'
        '<p><img src="fig.png" onload="window.leaked=true" alt="河面"></p>'
        '<script>window.leaked=true</script><h2>河岸上的人们</h2>'
        + ''.join(f'<p>第{i}段。' + '城里的人们常沿着堤岸散步，路旁长满野花。' * 5 + '</p>'
                  for i in range(1, 61))
        + '</article><footer>页脚广告</footer></body></html>'
    )
    shutil.copyfile(BUILD, script)
    with script.open('a', encoding='utf-8') as out:
        out.write(f"""
            ;jfWebFetch=async (request, {{image=false,signal}}={{}}) => {{
              const url=String(request);
              if(url==='https://example.org/slow')return new Promise((resolve,reject)=>{{
                const fs=require('node:fs');
                fs.writeFileSync('slow-started','');
                signal.addEventListener('abort',()=>{{
                  fs.writeFileSync('slow-aborted','');
                  reject(Error('canceled'));
                }},{{once:true}});
              }});
              if(image && url==='https://example.org/issues/fig.png')
                return {{url,type:'image/png',data:Buffer.from('{image}','base64')}};
              if(image || url!=={json.dumps(URL)}) throw Error('Unexpected fixture URL: '+url);
              const text={json.dumps(source, ensure_ascii=False)};
              return {{url,type:'text/html',text,data:Buffer.from(text)}};
            }};
        """)


def wait_marker(home, marker):
    deadline = time.monotonic() + 5
    while not (home / marker).exists():
        assert time.monotonic() < deadline, marker
        time.sleep(.02)


def check_dialog(page, home):
    page.set_viewport_size(dict(width=390, height=844))
    page.locator('#jfWebImport').click()
    expect(page.locator('#jfWebDialog')).to_be_in_viewport(ratio=.99)
    page.locator('#jfWebUrl').fill('file:///bad.html')
    page.locator('#jfWebSubmit').click()
    expect(page.locator('#jfWebStatus.error')).to_be_visible()
    page.keyboard.press('Escape')
    expect(page.locator('#jfWebDialog')).to_be_hidden()
    page.set_viewport_size(dict(width=1440, height=900))
    page.locator('#jfWebImport').click()
    page.locator('#jfWebUrl').fill('https://example.org/slow')
    page.locator('#jfWebSubmit').click()
    expect(page.locator('#jfWebSubmit')).to_be_disabled()
    # Confirm the slow import reached the server, then cancel it from the dialog.
    wait_marker(home, "slow-started")
    busy = page.request.post('/api/reading/import-web', data={'url': 'https://example.org/other'})
    assert busy.status == 409, busy.text()
    page.locator('#jfWebCancel').click()
    wait_marker(home, "slow-aborted")
    expect(page.locator('#jfWebDialog')).to_be_hidden()
    assert not page.request.get('/api/books?refresh=1').json()['books']


def open_note(page):
    page.locator('#studioRailToggle').click()
    page.locator('[data-media-kind=notes]').click()
    page.locator('.jfDeskNoteItem').filter(has_text=NOTE).click()
    expect(page.locator('.jfDeskQuoteBody')).to_have_text(QUOTE)
    expect(page.locator('.jfDeskQuoteMeta')).to_have_text(TITLE + ' · 第 1 节')
    expect(page.locator('.jfDeskQuoteJump')).to_have_text('回到文章')


def import_web(page, existing):
    page.locator('#jfWebImport').click()
    expect(page.locator('#jfWebDialog')).to_be_visible()
    page.locator('#jfWebUrl').fill(URL)
    with page.expect_response('**/api/reading/import-web') as response:
        page.locator('#jfWebSubmit').click()
    result = response.value.json()
    assert result['ok'] and result['existing'] is existing, result
    book = result['book']
    assert book['webUrl'] == URL and book['ext'] == 'EPUB' and TITLE in book['title'], book
    expect(page.locator('#jfWebDialog')).to_be_hidden()
    expect(page.locator('#jfReadTitle')).to_contain_text(TITLE)
    expect(page.locator('#jfReadFormat a')).to_have_attribute('href', URL)
    page.wait_for_function('() => jfDeskFlow.length && !jfDeskRestoring')
    return book['id']


def check_paper(page):
    expect(page.locator('#jfReader.paper.paged')).to_be_visible()
    page.wait_for_function("""word => {
      const sheet=document.querySelector('.jfSheet[data-side=left]');
      return !jfDeskRestoring && !jfDeskPagedSwitchPromise && jfDeskPages.length>2 &&
        getComputedStyle(sheet,'::after').backgroundImage.includes('data:image/webp') &&
        [...document.querySelectorAll('#jfSheetLeft p,#jfSheetRight p')]
          .some(p=>p.textContent.includes(word));
    }""", arg=QUOTE)


def annotate(page):
    book_id = import_web(page, False)
    text = page.locator('#jfReadText')
    expect(text).to_contain_text(QUOTE)
    expect(text).not_to_contain_text('站点导航')
    expect(text).not_to_contain_text('页脚广告')
    expect(text.locator('script, [onload]')).to_have_count(0)
    expect(page.locator('#jfReadChapters option').last).to_have_text('河岸上的人们')
    link = text.get_by_role('link', name='查看地图')
    expect(link).to_have_attribute('href', 'https://example.org/river?issue=425&part=2#map')
    expect(link).to_have_attribute('target', '_blank')
    assert {'noopener', 'noreferrer'} <= set(link.get_attribute('rel').split())
    photo = text.locator('img').first
    expect(photo).to_have_js_property('naturalWidth', 240)
    assert '/api/reading/epub-asset?' in photo.get_attribute('src')
    assert not page.evaluate('window.leaked')

    size = text.evaluate('el => parseFloat(getComputedStyle(el).fontSize)')
    page.locator('#jfReadLarger').click()
    expect(text).to_have_css('font-size', f'{size+2:g}px')
    page.locator('#jfReadTypographyToggle').click()
    page.locator('#jfReadFamily').select_option('sans')
    assert 'sans-serif' in text.evaluate('el=>getComputedStyle(el).fontFamily')
    page.locator('#jfReadPaged').click()
    check_paper(page)
    choose(page, QUOTE)
    page.locator('#jfEpubSelectionMenu [data-action=note]').click()
    page.locator('#jfPdfQuoteOptions button[data-note-id=new]').click()
    page.locator('#jfPdfQuoteNewTitle').fill(NOTE)
    page.locator('#jfPdfQuoteCommit').click()
    expect(page.locator('#jfPdfQuoteChooser')).to_be_hidden()
    page.locator('#jfReadBack').click()
    expect(page.locator('#jfReader')).to_be_hidden()
    expect(page.locator('.jfBookTile')).to_have_count(1)
    expect(page.locator('.jfWebBadge')).to_be_visible()
    page.locator('#jfBooksSearch').fill('example.org')
    expect(page.locator('.jfBookTile')).to_have_count(1)
    open_note(page)
    expect(page.locator('.jfDeskNoteItem small')).to_have_text(QUOTE)
    page.locator('#jfDeskExcerpt .jfNoteTextChunk').last.click()
    page.keyboard.insert_text(COMMENT)
    page.wait_for_function('s => jfDeskWorkspace.notes.some(n => n.content.includes(s))', arg=COMMENT)
    return book_id


def reopen(page, book_id):
    expect(page.locator('.jfBookTile')).to_have_count(1)
    assert import_web(page, True) == book_id
    check_paper(page)
    assert page.evaluate("jfDeskPrefs.family==='sans'")
    page.wait_for_function("""word => [...(CSS.highlights.get('jf-epub-mark-amber')||[])]
        .some(r=>r.toString()===word)""", arg=QUOTE)
    page.locator('#jfReadBack').click()
    expect(page.locator('#jfReader')).to_be_hidden()
    shelf = page.request.get('/api/books?refresh=1').json()['books']
    assert [(b['id'], b['webUrl']) for b in shelf] == [(book_id, URL)], shelf
    open_note(page)
    expect(page.locator('#jfDeskExcerpt')).to_contain_text(COMMENT)
    page.locator('.jfDeskQuoteJump').click()
    check_paper(page)
    assert page.evaluate('jfDeskBook.id') == book_id


def main():
    with TemporaryDirectory(prefix='jf-architecture-test-web-reader-') as td, sync_playwright() as pw:
        root = Path(td)
        lib = root / 'library'
        lib.mkdir()
        script = root / 'douyin.js'
        fixture(script)
        errors = []
        with pw.chromium.launch(executable_path='/usr/bin/chromium', args=['--no-sandbox']) as browser:
            for cold_start in (True, False):
                if not cold_start:
                    with script.open('a', encoding='utf-8') as out:
                        out.write("\n;jfWebFetch=async()=>{throw Error('offline')};\n")
                proc, port, log = launch(script, lib, root / 'home')
                try:
                    origin = f'http://127.0.0.1:{port}'
                    page = browser.new_page(base_url=origin, viewport=dict(width=1440, height=900))
                    page.set_default_timeout(20000)
                    page.on('pageerror', lambda exc: errors.append(str(exc)))
                    page.route(lambda url: url.startswith(('http:', 'https:')) and
                               not url.startswith(origin + '/'),
                               lambda route: (errors.append(route.request.url), route.abort()))
                    page.goto('/', wait_until='domcontentloaded')
                    page.wait_for_function("!document.body.classList.contains('jfBooting')")
                    page.locator('#studioRailToggle').click()
                    page.locator('[data-media-kind=books]').click()
                    if cold_start:
                        check_dialog(page, root / 'home')
                        book_id = annotate(page)
                    else:
                        reopen(page, book_id)
                    page.close()
                    assert not errors, errors
                finally:
                    stop(proc, log)
    print('PASS web import, local illustration, typography, paper, offline restart, duplicate URL and note link')


if __name__ == '__main__':
    main()
