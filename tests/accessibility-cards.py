"""Keyboard and accessible-name regression for isolated media-library cards."""
from tempfile import TemporaryDirectory
from pathlib import Path
from playwright.sync_api import expect, sync_playwright
from isolated import BUILD, launch, make_fixture, sha, stop


def card(page, label):
    tile = page.locator('#grid .mediaTile').first
    tile.wait_for()
    action = tile.locator('.jfMediaOpen')
    action.focus()
    assert action.get_attribute('aria-label').startswith(label + ' 测试')
    assert not tile.locator(':is(button,[role=button]) :is(button,[role=button])').count()
    return tile, action


def menu(page, tile):
    trigger = tile.locator('.unifiedMore')
    trigger.focus()
    page.keyboard.press('Enter')
    options = page.locator('#unifiedContext').get_by_role('menuitem')
    expect(options.first).to_be_focused()
    expect(trigger).to_have_attribute('aria-expanded', 'true')
    page.keyboard.press('ArrowDown')
    expect(options.nth(1)).to_be_focused()
    page.keyboard.press('Escape')
    expect(trigger).to_be_focused()
    expect(trigger).to_have_attribute('aria-expanded', 'false')


def rating(page, tile):
    scores = tile.get_by_role('slider')
    expect(scores).to_have_count(1)
    scores.focus()
    for key in ('Home', '3', 'ArrowUp', 'ArrowLeft', 'End', 'ArrowDown'):
        page.keyboard.press(key)
    expect(scores).to_have_attribute('aria-valuenow', '4.5')
    expect(scores).to_have_attribute('aria-valuetext', '4.5 星，满分 5 星')
    assert scores.locator('.ratingStarFill').last.evaluate('node => node.style.width') == '50%'
    page.wait_for_function('key=>allItems.find(x=>x.key===key)?.rating===4.5', arg=tile.get_attribute('data-media-key'))
    assert not page.locator('#feedOverlay.open').count()


def virtual_rows(page):
    # Populate only the rendered list with synthetic entries. Moving focus past
    # the first screen should keep the current button alive as rows recycle.
    page.evaluate("""()=>{
        const seed=currentRenderedItems[0];
        jfMountVideoWindow(Array.from({length:180},(_,i)=>({...seed,key:'virtual-'+i})));
    }""")
    actions = page.locator('#grid .jfMediaOpen')
    actions.first.focus()
    page.keyboard.press('ArrowRight')
    expect(actions.nth(1)).to_be_focused()
    page.keyboard.press('ArrowLeft')
    expect(actions.first).to_be_focused()
    before = page.evaluate('jfCoverVirtualState.last')
    actions.last.focus()
    key = page.evaluate('document.activeElement.parentElement.dataset.mediaKey')
    page.wait_for_function('last=>jfCoverVirtualState.last>last', arg=before)
    assert page.evaluate('document.activeElement.parentElement.dataset.mediaKey') == key
    page.evaluate('render()')
    print('PASS adjacent-card navigation and virtual row focus retention', flush=True)


def exercise(page):
    page.wait_for_function("!document.body.classList.contains('jfBooting')")
    tile, action = card(page, '播放视频')
    page.keyboard.press('Tab')
    expect(tile.locator('[data-jf-rank-action]').first).to_be_focused()
    rating(page, tile)
    menu(page, tile)
    action.press('Enter')
    expect(page.locator('#feedOverlay')).to_be_visible()
    page.keyboard.press('Escape')
    expect(page.locator('#feedOverlay')).to_be_hidden()
    expect(action).to_be_focused()
    page.locator('#videoViewToggle').click()
    tile, action = card(page, '播放视频')
    expect(tile.get_by_role('slider')).to_have_attribute('aria-valuenow', '4.5')
    action.press('Space')
    expect(page.locator('#feedOverlay')).to_be_visible()
    page.keyboard.press('Escape')
    expect(page.locator('#feedOverlay')).to_be_hidden()
    expect(action).to_be_focused()
    print('PASS cover and text actions, rating and menu focus', flush=True)

    virtual_rows(page)
    page.keyboard.press('Alt+2')
    tile, action = card(page, '查看图片')
    expect(tile.locator('img')).to_have_attribute('alt', '')
    menu(page, tile)
    action.press('Enter')
    expect(page.locator('#assetView.open')).to_be_visible()
    page.keyboard.press('Escape')
    expect(page.locator('#assetView.open')).to_have_count(0)
    expect(action).to_be_focused()
    page.locator('#unifiedSelectTop').click()
    action.press('Space')
    expect(action).to_have_attribute('aria-pressed', 'true')
    assert not page.locator('#assetView.open').count()
    page.keyboard.press('Escape')
    assert action.get_attribute('aria-pressed') is None
    print('PASS picture open, menu, selection state and exit', flush=True)

    page.keyboard.press('Alt+3')
    tile, action = card(page, '播放音频')
    rating(page, tile)
    menu(page, tile)
    action.press('Enter')
    expect(page.locator('#audioDock')).to_be_visible()
    expect(action).to_have_attribute('aria-current', 'true')
    print('PASS audio open, rating, menu and active track', flush=True)


def main():
    with TemporaryDirectory(prefix='jf-architecture-test-accessible-cards-') as tmp, sync_playwright() as pw:
        root = Path(tmp)
        lib = root / 'library'
        original = make_fixture(lib)
        for f in (lib / '中文 素材').iterdir():
            f.rename(lib / f.name)
        proc, port, log = launch(BUILD, lib, root / 'home')
        try:
            browser = pw.chromium.launch(executable_path='/usr/bin/chromium', args=['--no-sandbox'])
            page = browser.new_page(viewport={'width': 1360, 'height': 860})
            page.set_default_timeout(4800)
            errors = []
            page.on('pageerror', lambda e: errors.append(str(e)))
            page.goto(f'http://127.0.0.1:{port}/', wait_until='domcontentloaded')
            exercise(page)
            browser.close()
            assert not errors, errors
            assert all(sha(lib / Path(p).name) == digest for p, digest in original.items())
        finally:
            stop(proc, log)


if __name__ == '__main__':
    main()
