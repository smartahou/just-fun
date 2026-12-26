"""Exercise real reading items in an isolated library, independently of desk layout."""
from pathlib import Path
from tempfile import TemporaryDirectory

from PIL import Image, ImageDraw
from playwright.sync_api import sync_playwright

from isolated import BUILD, launch, sha, stop


def exercise(page):
    page.wait_for_function("!document.body.classList.contains('jfBooting')")
    page.evaluate("""async()=>{
        const shelf=await (await fetch('/api/books')).json();
        const txt=shelf.books.find(b=>b.ext==='TXT'),pdf=shelf.books.find(b=>b.ext==='PDF');
        window.testBook=txt.id;
        const text='Desktop excerpt target';
        const note={id:'a'.repeat(24),title:'Original',content:'Private prose',
            quotes:[{bookId:txt.id,chapter:0,text,anchorStart:0}]};
        await jfDeskApi('workspace','POST',{revision:0,action:'note',note});
        await jfDeskApi('workspace','POST',{revision:1,action:'mark',mark:{
            bookId:pdf.id,chapter:1,type:'area',area:[.18,.35,.55,.15]}});
        window.rows=await jfDeskItems.collect();
        window.findRow=(kind,part='')=>rows.find(i=>i.kind===kind&&i.text.includes(part));
        window.quote=findRow('clip',text);
        window.crop=rows.find(i=>i.kind==='clip'&&i.preview);
    }""")
    assert page.evaluate("""()=>rows.length<=32 && !!quote && !!crop &&
        crop.preview.startsWith('data:image/jpeg') && findRow('note').text==='Private prose'""")
    assert page.evaluate("jfDeskItems.open(findRow('note'))")
    page.wait_for_function("jfDeskItems.current()?.kind==='note' && !jfNotesPanel.hidden")

    # Failed autosave must leave the actual editor intact and stop navigation.
    def reject_save(route):
        if route.request.method == 'POST':
            route.fulfill(status=503, json={'ok': False, 'error': 'write failure'})
        else:
            route.continue_()

    page.route('**/api/reading/workspace', reject_save)
    page.locator('#jfDeskNoteTitle').fill('Local edit')
    assert not page.evaluate('jfDeskItems.open(quote)')
    assert page.evaluate("jfDeskDirty && !jfNotesPanel.hidden && jfReader.hidden")
    assert page.locator('#jfDeskNoteTitle').input_value() == 'Local edit'
    page.unroute('**/api/reading/workspace', reject_save)

    # A second editor changes the same field. Retain both versions when the
    # local editor retries, then open the original excerpt at its text.
    page.evaluate("""async()=>{
        const ws=await jfDeskApi('workspace');
        await jfDeskApi('workspace','POST',{revision:ws.revision,action:'note',
            note:{...ws.notes[0],title:'Other editor'}});
    }""")
    assert page.evaluate('jfDeskItems.open(quote)')
    assert page.locator('.jfReadCitation').inner_text() == 'Desktop excerpt target'
    titles = page.evaluate("(async()=>(await jfDeskApi('workspace')).notes.map(n=>n.title))()")
    assert sorted(titles) == sorted(['Other editor', '冲突副本 · Local edit']), titles
    assert page.evaluate('jfDeskItems.open(crop)')
    page.wait_for_function("jfDeskChapter===1 && jfPdfJsState.pages.get(1)?.status==='ready'")
    assert page.locator('.jfPdfVirtualPage[data-pdf-index="1"] canvas').first.is_visible()
    print('PASS note save failure, conflict copy, text citation and PDF area', flush=True)

    # Position in another session supersedes a stale card without collecting
    # a progress write. Loading previews must not delay the base collection.
    page.evaluate("""async()=>{
        await jfDeskCloseReader();
        const ws=await jfDeskApi('workspace');
        const saved=await jfDeskApi('workspace','POST',{revision:ws.revision,action:'progress',
            bookId:testBook,chapter:1,total:2,ratio:.4,mode:'flow'});
        window.previewIds=[];
        window.updatedRows=await jfDeskItems.collect([
            {kind:'book',id:testBook,position:{chapter:0,ratio:0,capturedAt:1}},
            {kind:'clip',id:quote.id},{kind:'clip',id:crop.id}
        ],item=>previewIds.push(item.id));
        if(previewIds.length)throw Error('Previews blocked the initial list');
        if((await jfDeskApi('workspace')).revision!==saved.revision)throw Error('Collection wrote progress');
    }""")
    page.wait_for_function("previewIds.includes(testBook) && previewIds.includes(crop.id)")
    assert page.evaluate("updatedRows[0].id===testBook && updatedRows[1].id===quote.id")
    assert page.evaluate("jfDeskItems.open(updatedRows[0])")
    page.wait_for_function("jfDeskChapter===1 && !jfDeskRestoring")
    assert page.evaluate("Math.abs(jfDeskCurrentPosition().ratio-.4)<.02")
    print('PASS asynchronous previews and newer native progress wins', flush=True)


def main():
    with TemporaryDirectory(prefix='jf-architecture-test-surface-') as tmp, sync_playwright() as pw:
        root = Path(tmp)
        lib = root / 'library'
        lib.mkdir()
        (lib / 'text.txt').write_text('Desktop excerpt target\n\n' + 'A line of prose.\n\n' * 1300,
                                      encoding='utf-8')
        sheet = Image.new('L', (480, 680), 240)
        ImageDraw.Draw(sheet).text((110, 262), 'Real crop target', fill=15)
        sheet.save(lib / 'scan.pdf', 'PDF', save_all=True, append_images=[sheet])
        before = {p: sha(p) for p in lib.iterdir()}
        proc, port, log = launch(BUILD, lib, root / 'home')
        try:
            browser = pw.chromium.launch(executable_path='/usr/bin/chromium', args=['--no-sandbox'])
            page = browser.new_page(viewport={'width': 1280, 'height': 820})
            errors = []
            page.on('pageerror', lambda exc: errors.append(str(exc)))
            page.goto(f'http://127.0.0.1:{port}/', wait_until='domcontentloaded')
            exercise(page)
            assert not errors, errors
            browser.close()
        finally:
            stop(proc, log)
        assert all(sha(p) == digest for p, digest in before.items())


if __name__ == '__main__':
    main()
