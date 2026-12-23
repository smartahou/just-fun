"""Two real Chromium tabs, isolated notebook, synthetic PDF/EPUB/TXT."""
import json, pathlib, tempfile, urllib.request, zipfile
from playwright.sync_api import sync_playwright
from isolated import BUILD, launch, stop


def create_books(lib, ctx):
    scratch = ctx.new_page()
    scratch.set_content('<div style="page-break-after:always">1</div><div style="page-break-after:always">2</div>3')
    scratch.pdf(path=lib/'sample.pdf')
    scratch.close()
    (lib/'plain.txt').write_text('纯文字测试段落，这是另一本文档。　'*2300,encoding='utf8')
    with zipfile.ZipFile(lib/'sample.epub','w') as z:
        z.writestr('mimetype','application/epub+zip')
        z.writestr('META-INF/container.xml','<container><rootfiles><rootfile full-path="content.opf"/></rootfiles></container>')
        z.writestr('content.opf','<package><metadata><dc:title>Fixture</dc:title></metadata>'
                   '<manifest><item id="c" href="chapter.xhtml" media-type="application/xhtml+xml"/></manifest>'
                   '<spine><itemref idref="c"/></spine></package>')
        z.writestr('chapter.xhtml','<html><body><p>Unrelated EPUB chapter</p></body></html>')


with tempfile.TemporaryDirectory(prefix='jf-architecture-test-reading-integrity-') as td, sync_playwright() as pw:
    root=pathlib.Path(td)
    lib=root/'books'
    lib.mkdir()
    browser=pw.chromium.launch(executable_path='/usr/bin/chromium',headless=True,args=['--no-sandbox'])
    ctx=browser.new_context(viewport={'width':1440,'height':900})
    create_books(lib,ctx)
    proc,port,log=launch(BUILD,lib,root/'home')
    origin=f'http://127.0.0.1:{port}'
    errors=[]

    def get(route):
        with urllib.request.urlopen(origin+'/api/'+route,timeout=8) as r:
            return json.load(r)

    def notes():
        return {n['id']:n for n in get('reading/workspace')['notes']}

    def tab():
        p=ctx.new_page()
        p.on('pageerror',lambda exc: errors.append(str(exc)))
        p.goto(origin,wait_until='domcontentloaded')
        p.locator('#studioRailToggle').click()
        p.locator('[data-media-kind=notes]').click()
        p.wait_for_function("document.getElementById('jfDeskSaveState').textContent==='已载入'")
        return p

    def edit(page,selector,value):
        page.locator(selector).fill(value)
        assert page.evaluate('()=>jfDeskSaveEditor()')

    try:
        a=tab()
        a.locator('#jfDeskNewNote').click()
        a.locator('#jfDeskNoteTitle').fill('Original')
        edit(a,'#jfDeskExcerpt','Seed')
        key=next(iter(notes()))
        b=tab()
        b.locator('#jfDeskNoteList button').first.click()
        edit(a,'#jfDeskExcerpt','New body')
        edit(b,'#jfDeskNoteTitle','New title')
        assert len(notes())==1 and notes()[key]['content']=='New body' and notes()[key]['title']=='New title'
        assert 'New body' in b.locator('#jfDeskExcerpt').inner_text()
        # A background progress save can advance the revision while the editor is stale.
        a.evaluate("()=>jfDeskMutate({action:'progress',bookId:'aaaaaaaaaaaaaaaa',chapter:0,ratio:.4,total:1})")
        edit(a,'#jfDeskExcerpt','Body A')
        assert notes()[key]['title']=='New title'
        edit(b,'#jfDeskExcerpt','Body B')
        copy=b.evaluate('()=>jfDeskActiveNote')
        assert copy!=key and notes()[key]['content']=='Body A' and notes()[copy]['content']=='Body B'
        assert '副本' in b.locator('#jfDeskSaveState').inner_text()
        edit(b,'#jfDeskExcerpt','Body B continued')
        assert len(notes())==2 and notes()[copy]['content']=='Body B continued'
        b.evaluate('(id)=>jfDeskMutate({action:"delete-note",id})',key)
        edit(a,'#jfDeskExcerpt','Changed after deletion')
        assert key not in notes() and any(n['content']=='Changed after deletion' for n in notes().values())
        print('PASS concurrent title/body merge, stale editor after progress, conflicts and deletion',flush=True)
        books={x['name']:x['id'] for x in get('books?refresh=1')['books']}
        pdf=books['sample.pdf']
        a.evaluate('id=>jfDeskOpenReader(id)',pdf)
        a.wait_for_function('jfPdfJsState.doc && !jfDeskRestoring')
        a.evaluate('()=>jfDeskShowPdfPage(2)')
        a.wait_for_function("document.getElementById('jfReadProgress').textContent==='3 / 3'")
        assert a.evaluate('()=>jfDeskCloseReader()')
        assert get('reading/workspace')['progress'][pdf]['chapter']==2
        a.evaluate('id=>jfDeskOpenReader(id)',pdf)
        a.wait_for_function('jfDeskChapter===2 && !jfDeskRestoring')
        assert a.evaluate('()=>jfDeskCloseReader()')
        print('PASS immediate PDF close persists final page and reopens there',flush=True)
        a.evaluate('id=>jfDeskOpenReader(id)',books['sample.epub'])
        a.wait_for_function("jfDeskFlow.length && !jfDeskRestoring && jfReadText.innerText.includes('Unrelated')")
        assert a.evaluate('()=>jfDeskCloseReader()')
        txt=books['plain.txt']
        a.evaluate('id=>jfDeskOpenReader(id)',txt)
        a.wait_for_function("!jfDeskRestoring && jfReadText.innerText.includes('纯文字')")
        assert a.evaluate('()=>jfDeskFlow.length')==0
        a.evaluate('()=>{jfReadCenter.scrollTop=(jfReadCenter.scrollHeight-jfReadCenter.clientHeight)*.60}')
        assert a.evaluate('()=>jfDeskCloseReader()')
        assert .58 < get('reading/workspace')['progress'][txt]['ratio'] < .62
        a.evaluate('id=>jfDeskOpenReader(id)',txt)
        a.wait_for_function('!jfDeskRestoring && jfReadCenter.scrollTop>100')
        a.evaluate('()=>jfDeskPagedToggle()')
        a.wait_for_function("document.getElementById('jfSheetLeft').innerText.includes('纯文字')")
        assert 'Unrelated' not in a.locator('#jfSheetLeft').inner_text()
        assert not errors,errors
        print('PASS EPUB to TXT position, reopen and paper content isolation')
    finally:
        browser.close()
        stop(proc,log)
