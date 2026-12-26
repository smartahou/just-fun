"""Exercise the shelf, reflow, paper faces, PDF text and notes in isolated Chromium."""
import runpy
from pathlib import Path
from tempfile import TemporaryDirectory

from playwright.sync_api import expect, sync_playwright

from isolated import BUILD, ROOT, launch, stop


fixture = runpy.run_path(str(ROOT / 'tests/relay-v7228.py'))['fixture']


def open_book(page, name):
    tile = page.locator(f'.jfBookTile[title="{name}"]')
    tile.press('Enter')
    page.wait_for_function("!jfReader.hidden && !jfDeskRestoring && jfDeskBook")
    expect(page.locator('#jfPdfPages' if name.endswith('.pdf') else '#jfReadText')).to_be_focused()
    return tile


def expect_spread(paper, first=None):
    # The index advances on keydown. The visible and accessible leaves are
    # swapped together in the next animation frame, even with reduced motion.
    # TXT can expose left/right labels until physical page numbers are known.
    if first is not None:
        for number in (first, first + 1):
            expect(paper.get_by_role('group', name=f'第 {number} 页', exact=True)).to_be_visible()
    expect(paper.get_by_role('group')).to_have_count(2)


def exercise(page):
    page.wait_for_function("!document.body.classList.contains('jfBooting')")
    page.evaluate("jfOpenBooks('books')")
    tile = open_book(page, 'pages.epub')
    expect(page.locator('#jfReadNext')).to_have_accessible_name('下一章节')
    page.keyboard.press('Space')
    page.wait_for_function('jfReadCenter.scrollTop>220')
    page.keyboard.press('Home')
    page.locator('#jfReadNotes').press('Space')
    expect(page.locator('#jfDeskNewNote')).to_be_focused()
    expect(page.locator('#jfReader')).to_have_attribute('aria-modal', 'false')
    page.keyboard.press('Escape')
    expect(page.locator('#jfReadNotes')).to_be_focused()
    expect(page.locator('#jfReader')).to_have_attribute('aria-modal', 'true')
    page.locator('#jfReadImmersive').press('Enter')
    expect(page.locator('#jfReadText')).to_be_focused()
    page.keyboard.press('Tab')
    page.wait_for_function("!jfReader.classList.contains('immersive-hidden')")
    page.keyboard.press('Escape')
    page.locator('#jfReadPaged').press('Space')
    page.wait_for_function('jfDeskPaged && !jfDeskRestoring && jfDeskPages.length>3')
    paper = page.locator('#jfPageView')
    expect(paper).to_have_attribute('tabindex', '0')
    assert page.locator('#jfReadCenter').evaluate("el=>getComputedStyle(el).touchAction.includes('pinch-zoom')")
    assert page.evaluate("""() => {
        const gesture = (name, distance) => {
            const e=new Event(name,{bubbles:true,cancelable:true});
            e.touches=[{clientX:40,clientY:55},{clientX:40+distance,clientY:55}];
            return document.getElementById('jfReadCenter').dispatchEvent(e);
        };
        gesture('touchstart',200);
        const allowed=gesture('touchmove',204);
        gesture('touchend',0);
        return allowed;
    }"""), 'outward pinch must reach browser zoom'
    expect(page.locator('#jfReadNext')).to_have_accessible_name('下一页')
    expect_spread(paper, 1)
    paper.press('Space')
    page.wait_for_function('jfDeskPageIndex===2')
    expect_spread(paper, 3)
    labels = paper.aria_snapshot()
    assert '第 3 页' in labels and '第 4 页' in labels, labels[:400]
    assert 'Chapter 0 · line 0 ·' not in labels, 'cached faces must remain hidden from screen readers'
    paper.press('Shift+Space')
    page.wait_for_function('jfDeskPageIndex===0')
    expect_spread(paper, 1)
    expect(page.locator('.jfReadLocation')).to_contain_text('第 1 至 2 页')
    page.keyboard.press('Escape')
    expect(tile).to_be_focused()
    expect(tile).to_have_accessible_name('pages，EPUB，0% · 继续阅读')

    tile = open_book(page, 'prose.txt')
    page.locator('#jfReadPaged').press('Space')
    page.wait_for_function('jfDeskPaged && !jfDeskRestoring && jfDeskPages.length>3')
    expect_spread(paper)
    assert '合成的测试段落' in paper.aria_snapshot()
    expect(page.locator('#jfReadNext')).to_be_enabled()
    page.locator('#jfReadNext').press('Space')
    page.wait_for_function('jfDeskPageIndex===2')
    expect(page.locator('#jfReadPrev')).to_be_enabled()
    expect_spread(paper)
    page.locator('#jfReadPrev').press('Space')
    expect(paper).to_be_focused()
    expect_spread(paper)
    page.locator('#jfReadBack').press('Space')
    expect(tile).to_be_focused()
    print('PASS shelf trigger restoration, keyboard activation and active EPUB/TXT leaves')

    page.set_viewport_size({'width': 430, 'height': 810})
    tile = open_book(page, 'scan.pdf')
    pdf = page.locator('#jfPdfPages')
    expect(pdf.locator('canvas[role=img]').first).to_have_accessible_name('图像页，无可提取文字')
    entry = page.locator('#jfPdfGoPage')
    entry.fill('5')
    entry.press('Escape')
    expect(pdf).to_be_focused()
    expect(entry).to_have_value('1')
    entry.fill('5')
    entry.press('Enter')
    expect(pdf).to_be_focused()
    expect(page.locator('.jfReadLocation')).to_have_text('第 5 页，共 9 页')
    page.keyboard.press('Escape')
    expect(tile).to_be_focused()
    tile = open_book(page, 'text.pdf')
    expect(pdf.locator('.jfPdfTextLayer')).to_contain_text('Readable PDF line')
    assert pdf.aria_snapshot().count('Readable PDF line') == 1, pdf.aria_snapshot()[:400]
    page.keyboard.press('Escape')
    expect(tile).to_be_focused()
    print('PASS scanned and text PDFs, page cancellation, jump and accessible body')

    page.set_viewport_size({'width': 1400, 'height': 900})
    page.evaluate("jfOpenBooks('notes')")
    divider = page.locator('#jfDeskNotesDivider')
    divider.press('End')
    assert divider.get_attribute('aria-valuenow') == divider.get_attribute('aria-valuemax')
    divider.press('ArrowLeft')
    assert int(divider.get_attribute('aria-valuenow')) < int(divider.get_attribute('aria-valuemax'))
    page.locator('#jfDeskNewNote').press('Enter')
    page.locator('#jfDeskNoteTitle').fill('Keyboard reading')
    page.locator('#jfDeskExcerpt').press_sequentially('Synthetic note')
    page.evaluate('jfDeskSaveEditor()')
    note = page.locator('.jfDeskNoteItem').filter(has_text='Keyboard reading')
    note.press('Enter')
    expect(note).to_have_attribute('aria-current', 'true')
    expect(note).to_be_focused()
    print('PASS adjustable notes separator and retained note list focus')


def main():
    with TemporaryDirectory(prefix='jf-architecture-test-read-a11y-') as temp, sync_playwright() as pw:
        root = Path(temp)
        lib = root / 'lib'
        fixture(lib)
        browser = pw.chromium.launch(executable_path='/usr/bin/chromium', args=['--no-sandbox'])
        page = browser.new_page(viewport={'width': 1400, 'height': 900}, reduced_motion='reduce')
        page.set_content('<p>Readable PDF line</p>')
        page.pdf(path=str(lib / 'text.pdf'))
        proc, port, log = launch(BUILD, lib, root / 'home')
        try:
            page.goto(f'http://127.0.0.1:{port}/', wait_until='domcontentloaded')
            page.set_default_timeout(10000)
            exercise(page)
        finally:
            browser.close()
            stop(proc, log)


if __name__ == '__main__':
    main()
