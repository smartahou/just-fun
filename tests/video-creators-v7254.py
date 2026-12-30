"""Co-authored videos in an isolated mixed media library, using the real browser UI."""
from pathlib import Path
import runpy
from tempfile import TemporaryDirectory

from playwright.sync_api import expect, sync_playwright

library = runpy.run_path(str(Path(__file__).with_name('library-preference-divider-v7209.py')))


def tag(page, name):
    return page.locator(f'#creatorTags .creatorTag[data-creator="{name}"]')


def prompted(page, button, answer, api, default=''):
    seen = []
    def accept(dialog):
        seen.append((dialog.type, dialog.default_value))
        dialog.accept(answer)
    page.once('dialog', accept)
    with page.expect_response('**/api/update-creator-'+api) as result:
        button.click()
    assert seen == [('prompt', default)], seen
    assert result.value.ok, result.value.text()
    return result.value.json()


def edit(page, card, text, canonical):
    card.hover()
    card.locator('.creatorEditBtn').click()
    field = card.locator('.inlineInput')
    expect(field).to_be_focused()
    expect(field).to_have_attribute('placeholder', '张三、李四')
    field.fill(text)
    with page.expect_response('**/api/update-text') as saved:
        field.press('Enter')
    assert saved.value.json()['value'] == canonical
    expect(card.locator('.creatorText')).to_have_text(canonical)


def exercise(page):
    ids = page.evaluate("Object.fromEntries(currentRenderedItems.map(x=>[x.originalName,x.key]))")
    key = ids['A.mp4']
    tile = page.locator(f'#grid .jfCoverTile[data-key="{key}"]')
    edit(page, tile, ' 张三、 李四、、王五、张三、 ', '张三、李四、王五')
    page.locator('#creatorToggle').click()
    for name, count in [('', 4), ('张三', 2), ('李四', 1), ('王五', 2), ('张三丰', 1), ('Lee, Alex', 1)]:
        expect(tag(page, name)).to_have_text((name or '全部')+' '+str(count))
    expect(page.locator('.creatorTagGroup')).to_have_count(5)
    tag(page, '张三').click()
    expect(page.locator('#grid .jfCoverTile')).to_have_count(2)
    expect(tag(page, '张三')).to_have_attribute('aria-pressed', 'true')
    tag(page, '李四').click()
    expect(page.locator('#grid .jfCoverTile')).to_have_count(1)
    expect(tile).to_be_visible()
    page.locator('#search').fill('王五')
    expect(tile).to_be_visible()
    page.locator('#search').fill('张三丰')
    expect(page.locator('#grid .jfCoverTile')).to_have_count(0)
    page.locator('#search').fill('')
    print('PASS old credits, input normalization, duplicate-free statistics, exact filters and search')

    first, second = 'https://example.org/zhang', 'https://example.org/li'
    prompted(page, page.locator('[data-creator-link-edit="张三"]'), first, 'link')
    tile.hover()
    tile.locator('.creatorLinkCardEdit').click()
    dialog = page.get_by_role('dialog', name='作者主页')
    expect(dialog.locator('a')).to_have_attribute('href', first)
    prompted(page, dialog.get_by_role('button', name='编辑 李四 的主页'), second, 'link')
    expect(dialog.locator('a')).to_have_count(2)
    expect(dialog.locator('a').last).to_have_attribute('href', second)
    page.mouse.move(1, 1)
    page.keyboard.press('Escape')
    expect(dialog).to_have_count(0)
    expect(tile.locator('.creatorLinkCardEdit')).to_be_focused()
    expect(page.locator('#feedOverlay.open')).to_have_count(0)
    page.locator('#videoViewToggle').click()
    text = page.locator('#grid .videoTextTile')
    expect(text.locator('.creatorText')).to_have_text('张三、李四、王五')
    page.set_viewport_size({'width':390,'height':844})
    page.locator('#jfGlassToggle').click()
    assert page.evaluate("""() => document.querySelector('#creatorPanel').getBoundingClientRect().top >=
        document.querySelector('#creatorToggle').getBoundingClientRect().bottom""")
    text.locator('.creatorLinkCardEdit').press('Enter')
    expect(dialog.locator('a')).to_have_count(2)
    assert dialog.evaluate('d=>d.scrollWidth<=d.clientWidth')
    dialog.get_by_role('button', name='关闭').click()
    page.locator('#videoViewToggle').click()
    print('PASS independent links in creator panel, poster and text views')
    return key, first, second


def restart(page, key, first, second):
    page.locator('#creatorToggle').click()
    panel = page.locator('#creatorTags')
    expect(panel.locator('a')).to_have_count(2)
    expect(panel.get_by_role('link', name='访问 李四 的主页')).to_have_attribute('href', second)
    tag(page, '张三').click()
    result = prompted(page, panel.locator('[data-creator="张三"].creatorRename'), '阿三', 'bulk', '张三')
    assert result['changed']==2
    expect(tag(page, '阿三')).to_have_attribute('aria-pressed', 'true')
    expect(tag(page, '张三丰')).to_have_text('张三丰 1')
    expect(panel.get_by_role('link', name='访问 阿三 的主页')).to_have_attribute('href', first)
    tile = page.locator(f'#grid .jfCoverTile[data-key="{key}"]')
    expect(tile.locator('.creatorText')).to_have_text('阿三、李四、王五')
    prompted(page, panel.locator('[data-creator="李四"].creatorRename'), '阿三', 'bulk', '李四')
    expect(tile.locator('.creatorText')).to_have_text('阿三、王五')
    expect(tag(page, '阿三')).to_have_text('阿三 2')
    expect(tag(page, '李四')).to_have_count(0)
    expect(panel.locator('a')).to_have_attribute('href', first)
    prompted(page, panel.locator('[data-creator-link-edit="阿三"]'), '', 'link', first)
    expect(panel.locator('a')).to_have_count(0)
    data = page.request.get(page.url+'api/data').json()
    assert not data['creatorLinks']
    assert next(x for x in data['items'] if x['key']==key)['creator']=='阿三、王五'
    print('PASS restart, whole-name rename, merge, homepage precedence and deletion')


def main():
    with TemporaryDirectory(prefix='jf-architecture-test-creators-') as tmp, sync_playwright() as pw:
        root = Path(tmp)
        lib = root / 'library'
        library['fixture'](root, lib)
        for letter, name in [('B','张三、王五'), ('C','张三丰'), ('D','Lee, Alex')]:
            (lib / (letter+'.mp4')).rename(lib / (name+' - '+letter+'.mp4'))
        with pw.chromium.launch(executable_path='/usr/bin/chromium', args=['--no-sandbox']) as browser:
            with library['session'](browser, root, lib, 4) as page:
                saved = exercise(page)
            with library['session'](browser, root, lib, 4) as page:
                restart(page, *saved)


if __name__ == '__main__':
    main()
