"""Real shelf controls, import feedback and manual fallback in a detached library."""
import runpy
from pathlib import Path
from tempfile import TemporaryDirectory

from playwright.sync_api import expect, sync_playwright

from isolated import ROOT, launch, stop


versions = runpy.run_path(str(ROOT / 'tests/web-versions-v7233.py'))
URL = versions['SOURCE']
MANUAL = 'https://reader.example.net/articles/2'
TEXT = ('清晨的老街还没有游客。晚归的小猫跳上了木窗台，等着店主推开门。'
        '\n<script>window.leaked=true</script>')


def check_shelf(page, lib, home):
    click = page.click
    locate = page.locator
    click('#jfWebImport')
    click('#jfWebClipHelp')
    expect(locate('#jfWebHelp a')).to_have_attribute('href', '/api/reading/web-clipper.zip')
    click('#jfWebClipHelp')
    page.fill('#jfWebUrl', URL)
    click('#jfWebPreview')
    expect(locate('#jfWebSummary')).to_contain_text('林青')
    expect(locate('#jfWebSummary')).to_contain_text('2 张配图')
    assert not list(lib.rglob('*.epub'))
    click('#jfWebLater')
    expect(locate('#jfWebProgress')).to_be_visible()
    expect(locate('#jfWebStatus')).to_contain_text('配图 1 / 2')
    expect(locate('#jfWebDialog')).to_be_hidden()
    expect(locate('#jfReader')).to_be_hidden()
    locate('.jfBooksFolder').filter(has_text='网页收藏').click()
    page.select_option('#jfWebState', 'later')
    tiles = locate('.jfBookTile')
    expect(tiles).to_have_count(1)
    expect(locate('.jfWebEdit')).to_contain_text('缺 1 图')
    page.fill('#jfBooksSearch', '林青')
    expect(tiles).to_have_count(1)
    page.fill('#jfBooksSearch', '')
    click('.jfWebEdit')
    expect(locate('#jfWebOriginal')).to_have_attribute('href', URL)
    click('#jfWebTag')
    expect(tiles).to_have_count(0)
    page.select_option('#jfWebState', 'missing')
    click('.jfWebEdit')
    click('#jfWebRepair')
    expect(locate('#jfWebStatus.error')).to_contain_text('原版已保留')
    assert len(list(lib.rglob('*.epub'))) == 1
    (home / 'available').touch()
    click('#jfWebSubmit')
    expect(locate('#jfReader')).to_be_visible()
    expect(locate('#jfReadText img').first).to_be_visible()
    click('#jfReadBack')
    expect(tiles).to_have_count(1)
    page.select_option('#jfWebState', '')
    expect(tiles).to_have_count(2)
    # Preference sorting can place either card first. The missing picture
    # belongs to the original, and the repaired copy must be edition two.
    old = locate('.jfBookTileWrap').filter(has_text='第 1 版')
    repaired = locate('.jfBookTileWrap').filter(has_text='第 2 版')
    expect(old.locator('.jfWebEdit')).to_have_text('缺 1 图')
    expect(repaired.locator('.jfWebEdit')).to_have_text('管理')
    (home / 'updated').touch()
    repaired.locator('.jfWebEdit').click()
    click('#jfWebPreview')
    expect(locate('#jfWebSummary')).to_contain_text(versions['NEW'])
    expect(locate('#jfWebSubmit')).to_have_text('另存新版')
    click('#jfWebSubmit')
    expect(locate('#jfReadText')).to_contain_text(versions['NEW'])
    click('#jfReadBack')
    expect(tiles).to_have_count(3)
    page.set_viewport_size({'width': 390, 'height': 740})
    click('#jfWebImport')
    page.fill('#jfWebUrl', MANUAL)
    click('#jfWebSubmit')
    expect(locate('#jfWebStatus.error')).to_be_visible()
    expect(locate('#jfWebUrl')).to_have_value(MANUAL)
    click('#jfWebPaste')
    page.fill('#jfWebName', '手动导入的文章')
    page.fill('#jfWebText', TEXT)
    click('#jfWebPreview')
    expect(locate('#jfWebSummary')).to_contain_text('手动导入的文章')
    expect(locate('#jfWebSummary')).to_contain_text('<script>')
    assert locate('#jfWebDialog').evaluate('(d)=>d.scrollWidth===d.clientWidth')
    click('#jfWebLater')
    expect(tiles).to_have_count(4)
    assert not page.evaluate('window.leaked')
    page.select_option('#jfWebHost', 'reader.example.net')
    expect(tiles).to_have_count(1)
    expect(tiles).to_contain_text('手动导入')
    page.select_option('#jfWebState', 'unread')
    expect(tiles).to_have_count(1)
    page.select_option('#jfWebState', 'later')
    expect(tiles).to_have_count(1)
    locate('.jfBooksFolder').filter(has_text='全部书籍').click()
    expect(locate('#jfWebFilters')).to_be_hidden()
    expect(tiles).to_have_count(4)
    assert len(list(lib.rglob('*.epub'))) == 4


def main():
    with TemporaryDirectory(prefix='jf-architecture-test-web-shelf-') as td, sync_playwright() as pw:
        root = Path(td)
        lib, home, script = root / 'library', root / 'home', root / 'douyin.js'
        lib.mkdir()
        versions['fixture'](script)
        with script.open('a', encoding='utf-8') as out:
            out.write("""
            ;const originalFixture=jfWebFetch;
            jfWebFetch=async(url,opts)=>{
              if(String(url).endsWith('bridge.png'))await new Promise(done=>setTimeout(done,1100));
              return originalFixture(url,opts);
            };
            """)
        proc, port, log = launch(script, lib, home)
        errors = []
        try:
            with pw.chromium.launch(executable_path='/usr/bin/chromium', args=['--no-sandbox']) as browser:
                page = browser.new_page(base_url=f'http://127.0.0.1:{port}', viewport=dict(width=1366, height=860))
                page.set_default_timeout(12000)
                page.on('pageerror', lambda exc: errors.append(str(exc)))
                page.goto('/', wait_until='domcontentloaded')
                page.wait_for_function("!document.body.classList.contains('jfBooting')")
                page.click('#studioRailToggle')
                page.click('[data-media-kind=books]')
                check_shelf(page, lib, home)
                assert not errors, errors
        finally:
            stop(proc, log)
    print('PASS previews, image progress, repair retry, retained editions, paste, tag and source filters')


if __name__ == '__main__':
    main()
