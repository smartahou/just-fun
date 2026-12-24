"""Real bookshelf, local worker, reload, download and cancellation."""
from pathlib import Path
import runpy
from tempfile import TemporaryDirectory

from playwright.sync_api import sync_playwright, expect

from isolated import BUILD, launch, sha, stop

sample = runpy.run_path(str(Path(__file__).with_name('pdf-optimize-v7222.py')))


def shelf(page):
    page.wait_for_function("!document.body.classList.contains('jfBooting')")
    if not page.locator('#jfBooksWorkspace').is_visible():
        page.locator('#studioRailToggle').click()
        page.locator('[data-media-kind=books]').click()
    tile = page.locator('.jfBookTileWrap').filter(has_text='样书')
    tile.hover()
    return tile.locator('.jfBookExportButton')


def test_ui(page, port, source, output):
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.set_default_timeout(15000)
    page.goto(f'http://127.0.0.1:{port}/', wait_until='domcontentloaded')
    button = shelf(page)
    button.click()
    dialog = page.locator('#jfBookExportDialog')
    expect(dialog).to_be_visible()
    expect(dialog.locator('[value="balanced"]')).to_be_checked()
    start = page.locator('#jfBookExportStart')
    cancel = page.locator('#jfBookExportCancel')
    download = page.locator('#jfBookExportDownload')
    start.click()
    expect(cancel).to_be_visible()
    page.keyboard.press('Escape')
    expect(dialog).to_have_count(0)
    expect(button).to_be_focused()
    button.click()
    expect(download).to_be_visible(timeout=30000)
    page.reload(wait_until='domcontentloaded')
    button = shelf(page)
    expect(button).to_have_attribute('data-status', 'ready')
    button.click()
    expect(download).to_be_visible()
    with page.expect_download() as dl:
        download.click()
    assert dl.value.suggested_filename == '扫描 样书 · 均衡.pdf', dl.value.suggested_filename
    dl.value.save_as(output)
    sample['verify_pdf'](source, output.read_bytes(), 'balanced')

    page.keyboard.press('Escape')
    page.locator('#jfGlassToggle').click()
    page.set_viewport_size(dict(width=360, height=780))
    button.click()
    expect(download).to_be_visible()
    assert dialog.evaluate('el => el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().right <= innerWidth')
    page.locator('#jfBookExportRelease').click()
    status = page.locator('#jfBookExportStatus')
    expect(status).to_contain_text('释放')
    expect(download).to_be_hidden()
    dialog.locator('label').filter(has_text='清晰').click()
    start.click()
    cancel.click()
    expect(status).to_contain_text('取消')
    expect(start).to_be_enabled()
    page.keyboard.press('Escape')
    page.set_viewport_size(dict(width=1280, height=818))

    # Re-open a real compact download in the bundled reader. A non-default
    # Decode range can turn a 232 paper background into 170 in PDF.js even
    # when a second renderer displays it correctly.
    gray_tile = page.locator('.jfBookTileWrap').filter(has_text='gray')
    gray_tile.locator('.jfBookExportButton').click()
    dialog.locator('label').filter(has_text='轻量').click()
    start.click()
    with page.expect_download() as dl:
        download.click()
    dl.value.save_as(source.parent / 'roundtrip.pdf')
    page.keyboard.press('Escape')
    page.locator('#jfBooksRefresh').click()
    page.locator('.jfBookTile').filter(has_text='roundtrip').click()
    page.wait_for_function("jfPdfJsState.pages.get(0)?.status==='ready'")
    paper, ink = page.evaluate("""()=>{
      const canvas=jfPdfJsState.pages.get(0).canvas;
      const ctx=canvas.getContext('2d'), y=Math.floor(canvas.height/2);
      const row=ctx.getImageData(0,y,canvas.width,1).data;
      let darkest=255;
      for(let i=0;i<row.length;i+=4)darkest=Math.min(darkest,row[i]);
      return [row[8],darkest];
    }""")
    assert abs(paper-232) <= 5 and paper-ink > 65, (paper, ink)
    print('PASS compact PDF.js round trip, paper and ink', paper, ink)
    assert not errors, errors


if __name__ == '__main__':
    with TemporaryDirectory(prefix='jf-architecture-test-pdf-ui-') as td, sync_playwright() as pw:
        root = Path(td)
        lib = root / 'lib'
        lib.mkdir()
        sample['fixture'](lib)
        sample['other_scans'](lib)
        source = lib / sample['SCAN']
        original = sha(source)
        proc, port, log = launch(BUILD, lib, root / 'home')
        try:
            browser = pw.chromium.launch(executable_path='/usr/bin/chromium', args=['--no-sandbox'])
            try:
                test_ui(browser.new_page(viewport=dict(width=1280, height=818)), port, source, root / 'balanced.pdf')
            finally:
                browser.close()
            assert sha(source) == original
            print('PASS PDF shelf export, reopen, reload, download, narrow glass UI, release and cancellation')
        finally:
            stop(proc, log)
