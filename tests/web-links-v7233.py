"""Offline browser coverage for reading links, returning and archived web citations."""
import json
import runpy
import shutil
from pathlib import Path
from tempfile import TemporaryDirectory

from playwright.sync_api import expect, sync_playwright

from isolated import BUILD, ROOT, launch, stop


choose = runpy.run_path(str(ROOT / 'tests/epub-selection-v7129.py'))['choose']
FIRST = 'https://example.org/letters'
SECOND = 'https://example.org/trail'
THIRD = 'https://example.org/birds'
WORDS = '细雨过后，山谷里有了水声'
NOTE = '步道随笔'
SECTION = '雨后的山路'
SOURCE = dict(url=SECOND, title='行走山间', author='林溪', date='2026-05-19', section=SECTION)
TARGET = '#jfSheetLeft, #jfSheetRight'


def fixture(script):
    """Keep real packaging, library, rendering and storage. Only replace downloads."""
    def article(title, content):
        return (f'<html><head><title>{title}</title><meta name="author" content="林溪">'
                '<meta property="article:published_time" content="2026-05-19T23:21:00+08:00">'
                f'</head><body><article><h1>{title}</h1>{content}</article></body></html>')

    filler = ''.join(f'<p>第{i}处。' + '前方是一片松林，路边的草地上还留着水珠。' * 4 + '</p>' for i in range(23))
    pages = {
        FIRST: article('远方来信', filler + '<p><a href="/trail#forest">山间步道</a></p>' + filler),
        SECOND: article(SOURCE['title'], '<p>我们沿着溪流向上游走去。</p>'
                        + f'<h2>{SECTION}</h2>' + filler
                        + f'<p>{WORDS}。<a href="/birds">沿途的鸟</a></p>' + filler),
        THIRD: article('鸟类观察', '<p>在树林深处，可以听见几种鸟儿的啼鸣。沿着小路向前，山风徐徐吹来。</p>'),
    }
    shutil.copyfile(BUILD, script)
    with script.open('a', encoding='utf-8') as out:
        out.write(f"""
          ;jfWebFetch=async request=>{{
            const url=String(request),text=({json.dumps(pages, ensure_ascii=False)})[url];
            if(!text)throw Error('Unexpected fixture URL '+url);
            return {{url,type:'text/html',text,data:Buffer.from(text)}};
          }};
        """)


def ready(page, url):
    page.wait_for_function("""url => jfDeskBook?.webUrl===url && !jfDeskRestoring &&
        !jfDeskPagedSwitchPromise && jfDeskFlow.length""", arg=url)
    expect(page.locator('#jfReadFormat a')).to_have_attribute('href', url)


def open_first(page):
    page.locator('#studioRailToggle').click()
    page.locator('[data-media-kind=books]').click()
    page.locator('#jfWebImport').click()
    page.locator('#jfWebUrl').fill(FIRST)
    page.locator('#jfWebSubmit').click()
    ready(page, FIRST)
    expect(page.locator('#jfReadFormat')).to_contain_text('example.org · 林溪 · 2026-05-19')
    expect(page.locator('#jfWebPrevious')).to_be_hidden()


def open_links(page):
    link = page.locator('#jfReadText a').filter(has_text='山间步道')
    page.set_viewport_size(dict(width=390, height=844))
    expect(page.locator('#jfReadFormat a')).to_be_in_viewport()
    link.click()
    expect(page.locator('#jfWebLinkDialog')).to_be_in_viewport(ratio=.99)
    page.locator('#jfWebLinkClose').click()
    page.set_viewport_size(dict(width=1440, height=900))
    link.evaluate("a=>a.scrollIntoView({block:'center',behavior:'instant'})")
    # A relay receiver and modifier-clicks retain native external navigation.
    assert link.evaluate("""link=>{
        const relay=window.jfRelayClient;
        function native(ctrlKey){
          let handled;
          document.addEventListener('click',event=>{
            handled=event.defaultPrevented;
            event.preventDefault();
          },{once:true});
          link.dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true,ctrlKey}));
          return handled===false;
        }
        window.jfRelayClient=true;
        const receiver=native(false);
        window.jfRelayClient=relay;
        return receiver&&native(true);
    }""")
    link.click()
    expect(page.locator('#jfWebLinkDialog')).to_be_visible()
    browser = page.locator('#jfWebLinkBrowser')
    expect(browser).to_have_attribute('href', SECOND+'#forest')
    expect(browser).to_have_attribute('target', '_blank')
    assert {'noopener', 'noreferrer'} <= set(browser.get_attribute('rel').split())
    page.keyboard.press('Escape')
    expect(page.locator('#jfWebLinkDialog')).to_be_hidden()
    expect(page.locator('#jfReader')).to_be_visible()
    y = link.bounding_box()['y']
    link.click()
    with page.expect_response('**/api/reading/import-web') as saved:
        page.locator('#jfWebLinkLater').click()
    assert saved.value.json()['book']['webUrl'] == SECOND
    expect(page.locator('#jfWebDialog')).to_be_hidden()
    ready(page, FIRST)
    assert abs(link.bounding_box()['y'] - y) < 3
    expect(page.locator('#jfWebPrevious')).to_be_hidden()
    link.click()
    page.locator('#jfWebLinkRead').click()
    ready(page, SECOND)
    expect(page.locator('#jfWebPrevious')).to_be_visible()
    # A long title must not push the controls outside the narrow glass
    # header. Both the article source and the last scrollable tool work.
    page.set_viewport_size(dict(width=390, height=844))
    page.evaluate("""() => {
        document.documentElement.dataset.jfGlass='on';
        document.getElementById('jfReadTitle').textContent='行走山间'.repeat(25);
    }""")
    assert page.locator('.jfReaderHeader').evaluate('el=>el.scrollWidth<=el.clientWidth')
    expect(page.locator('#jfWebPrevious')).to_be_in_viewport(ratio=.99)
    expect(page.locator('#jfReadFormat a')).to_be_in_viewport(ratio=.99)
    page.locator('#jfReadNotes').scroll_into_view_if_needed()
    expect(page.locator('#jfReadNotes')).to_be_in_viewport(ratio=.99)
    page.evaluate("""() => {
        document.documentElement.removeAttribute('data-jf-glass');
        document.getElementById('jfReadTitle').textContent=jfDeskBook.title;
        document.querySelector('.jfReaderTools').scrollLeft=0;
    }""")
    page.set_viewport_size(dict(width=1440, height=900))
    return y


def paper(page):
    page.locator('#jfReadChapters').select_option('1')
    page.wait_for_function("() => !jfDeskRestoring && jfDeskFlow.some(x=>x.n===1)")
    page.locator('#jfReadPaged').click()
    page.wait_for_function("() => jfDeskPaged && !jfDeskPagedSwitchPromise && !jfDeskRestoring")
    # Place the reader deep into the second section to ensure that a citation
    # jump really restores a leaf and does not just open at the chapter start.
    page.evaluate("""word=>{
        const at=jfDeskFlow.find(x=>x.n===1).el.textContent.indexOf(word);
        jfDeskPageIndex=jfDeskPageForAnchor(jfDeskPages,1,at,jfDeskPagedGeometry().two?2:1);
        jfDeskPagedRender();
    }""", WORDS)
    link = page.locator(TARGET).locator('a').filter(has_text='沿途的鸟')
    expect(link).to_be_visible()
    choose(page, WORDS)
    page.locator('#jfEpubSelectionMenu [data-action=note]').click()
    page.locator('#jfPdfQuoteOptions button[data-note-id=new]').click()
    page.locator('#jfPdfQuoteNewTitle').fill(NOTE)
    page.locator('#jfPdfQuoteCommit').click()
    expect(page.locator('#jfPdfQuoteChooser')).to_be_hidden()
    check_source(page)
    position = page.evaluate('jfDeskCurrentPosition()')
    assert position['chapter'] == 1 and position['offset'] > 0
    link.click()
    page.locator('#jfWebLinkRead').click()
    ready(page, THIRD)
    expect(page.locator('#jfReader.paged')).to_be_visible()
    # The close guard must preserve both the current book and the history
    # entry on a failed save. A retry must still return to the same leaf.
    assert page.evaluate("""async()=>{
        const save=jfDeskSaveEditor;
        let blocked=false;
        try{
            jfDeskSaveEditor=async()=>{blocked=true;return false;};
            document.getElementById('jfWebPrevious').click();
            await new Promise(resolve=>requestAnimationFrame(resolve));
            return blocked;
        }finally{jfDeskSaveEditor=save;}
    }""")
    ready(page, THIRD)
    page.locator('#jfWebPrevious').click()
    ready(page, SECOND)
    assert position == page.evaluate('jfDeskCurrentPosition()')
    expect(link).to_be_visible()
    page.locator('#jfWebPrevious').click()
    ready(page, FIRST)


def check_source(page):
    sources = page.evaluate("""() => [jfDeskWorkspace.notes[0].quotes[0].webSource,
                                        jfDeskWorkspace.marks[0].webSource]""")
    assert sources == [SOURCE, SOURCE], sources


def note(page, archived=False):
    page.locator('#studioRailToggle').click()
    page.locator('[data-media-kind=notes]').click()
    page.locator('#jfBooksSearch').fill('林溪')
    page.locator('.jfDeskNoteItem').filter(has_text=NOTE).click()
    expect(page.locator('.jfDeskQuoteBody')).to_have_text(WORDS)
    expect(page.locator('.jfDeskQuoteMeta')).to_have_text(SOURCE['title'] + ' · 第 2 节')
    expect(page.locator('.jfWebCitation')).to_contain_text(SECTION + ' · example.org · 林溪 · 2026-05-19')
    expect(page.locator('.jfWebCitation a')).to_have_attribute('href', SECOND)
    check_source(page)
    if archived:
        expect(page.locator('.jfDeskQuoteJump')).to_have_count(0)
        return
    page.locator('#jfDeskExcerpt .jfNoteTextChunk').last.click()
    page.keyboard.insert_text('下次还想去。')
    page.locator('.jfDeskQuoteJump').click()
    ready(page, SECOND)
    expect(page.locator('#jfReader.paged')).to_be_visible()
    expect(page.locator(TARGET).locator('p').filter(has_text=WORDS)).to_be_visible()
    assert '下次还想去。' in page.evaluate('jfDeskWorkspace.notes[0].content')
    page.locator('#jfReadPaged').click()
    page.wait_for_function('() => !jfDeskRestoring && !jfDeskPagedSwitchPromise && !jfDeskPaged')
    page.evaluate('jfDeskJumpToQuote(jfDeskWorkspace.notes[0].quotes[0])')
    ready(page, SECOND)
    # Wait through the reader's last 1.2 s correction for lazy image loads.
    # It must not snap a flow-mode citation back to the chapter heading.
    page.wait_for_timeout(1300)
    expect(page.locator('#jfReadText p').filter(has_text=WORDS)).to_be_in_viewport()


def invalid_source(page):
    # Reject malformed links on both transaction paths, even if the browser
    # was bypassed. A rejected update must not mutate either the mark or note.
    revision, mark, note_data = page.evaluate('[jfDeskWorkspace.revision,jfDeskWorkspace.marks[0],jfDeskWorkspace.notes[0]]')
    mark['webSource']['url'] = 'javascript:alert(1)'
    note_data['quotes'][0]['webSource']['url'] = 'http://127.0.0.1/'
    for payload in [dict(action='mark', mark=mark), dict(action='note', note=note_data)]:
        response = page.request.post('/api/reading/workspace', data=dict(**payload, revision=revision))
        assert response.status in (400, 403), (response.status, response.text())


def main():
    with TemporaryDirectory(prefix='jf-architecture-test-web-links-') as td, sync_playwright() as pw:
        root = Path(td)
        lib = root / 'library'
        lib.mkdir()
        script = root / 'douyin.js'
        fixture(script)
        proc, port, log = launch(script, lib, root / 'home')
        errors = []
        try:
            with pw.chromium.launch(executable_path='/usr/bin/chromium', args=['--no-sandbox']) as browser:
                origin = f'http://127.0.0.1:{port}'
                page = browser.new_page(base_url=origin, viewport=dict(width=1440, height=900))
                page.on('pageerror', lambda exc: errors.append(str(exc)))
                page.route(lambda url: url.startswith(('http:', 'https:')) and not url.startswith(origin + '/'),
                           lambda route: (errors.append(route.request.url), route.abort()))
                page.goto('/', wait_until='domcontentloaded')
                page.wait_for_function("!document.body.classList.contains('jfBooting')")
                open_first(page)
                y = open_links(page)
                paper(page)
                expect(page.locator('#jfWebPrevious')).to_be_hidden()
                assert abs(page.locator('#jfReadText a').bounding_box()['y'] - y) < 4
                page.locator('#jfReadBack').click()
                expect(page.locator('#jfReader')).to_be_hidden()
                note(page)
                page.locator('#jfReadBack').click()
                expect(page.locator('#jfReader')).to_be_hidden()
                assert len(list(lib.rglob('*.epub'))) == 3
                archived, = lib.rglob('*行走山间*.epub')
                # The new edition shares the URL but the citation belongs to
                # the original only. Its old offset must not silently jump.
                old_id = page.evaluate('jfDeskWorkspace.notes[0].quotes[0].bookId')
                edition = page.request.post('/api/reading/import-web', data={
                    'url': SECOND, 'refreshId': old_id,
                    'html': '<article><h1>另一条山路</h1><p>这篇文章重写了路线和沿途的风景，和上一版没有相同的章节或段落。</p></article>',
                }).json()
                assert edition['ok'] and edition['book']['id'] != old_id, edition
                archived.rename(archived.with_suffix('.archived'))
                assert len(page.request.get('/api/books?refresh=1').json()['books']) == 3
                page.reload(wait_until='domcontentloaded')
                page.wait_for_function("!document.body.classList.contains('jfBooting')")
                note(page, archived=True)
                invalid_source(page)
                assert not errors, errors
        finally:
            stop(proc, log)
    print('PASS web article links, reading history, paper mode and archived citations')


if __name__ == '__main__':
    main()
