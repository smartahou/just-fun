"""Compact video captions, direct actions and ratings in an isolated library."""
from pathlib import Path
import runpy
from tempfile import TemporaryDirectory

from playwright.sync_api import expect, sync_playwright


library = runpy.run_path(str(Path(__file__).with_name('library-preference-divider-v7209.py')))


def exercise(page):
    page.locator('#search').fill('B')
    card = page.locator('#grid .jfCoverTile')
    expect(card).to_have_count(1)
    info = card.locator('.jfCoverInfo')
    tag = info.locator('.jfCardTagEdit')
    stars = info.locator('.ratingStar')
    value = info.locator('.ratingValue')
    expect(info).to_be_hidden()  # No name, rating or empty frame on a fresh profile.
    page.locator('#studioNameToggle').click()
    page.locator('#jfGlassToggle').click()
    expect(info.locator('.titleText')).to_be_visible()
    expect(info).not_to_contain_text('未设置创作者')
    expect(tag).to_be_hidden()
    expect(value).to_be_hidden()
    expect(stars.first).to_be_hidden()
    before = card.bounding_box()
    caption = info.bounding_box()
    assert caption['width'] < before['width'] / 2 and caption['height'] <= 36, caption

    card.hover()
    expect(tag).to_be_visible()
    expect(info.locator('.creatorEditBtn')).to_be_visible()
    expect(info.locator('.ratingStar:visible')).to_have_count(5)
    assert card.bounding_box() == before
    tag_box = tag.bounding_box()
    tag.hover()
    assert tag.bounding_box() == tag_box
    tag.click()
    dialog = page.locator('dialog.jfPrefDialog[open]')
    expect(dialog.get_by_placeholder('新标签（支持空格）')).to_be_visible()
    dialog.get_by_role('button', name='关闭').click()
    expect(dialog).to_have_count(0)
    print('PASS compact caption, stable hover and direct tag editor')

    card.hover()
    stars.nth(2).click(position={'x': 4, 'y': 12})  # Left half of the third star.
    expect(info.locator('.stars')).to_have_attribute('data-rating', '2.5')
    page.mouse.move(2, 2)
    expect(stars.first).to_be_hidden()
    expect(value).to_have_count(1)
    expect(value).to_have_text('2.5')
    expect(value).to_be_visible()
    assert '★' in value.evaluate("el => getComputedStyle(el, '::before').content")
    expect(tag).to_be_hidden()
    expect(page.locator('#feedOverlay.open')).to_have_count(0)
    print('PASS half-star edit and collapsed score without opening the player')

    page.set_viewport_size({'width': 320, 'height': 720})
    # Consume the rating update before substituting portrait metadata. A
    # scheduled catalog refresh must not revert the fixture during focus.
    page.evaluate("""async () => {
        await load();
        Object.assign(currentRenderedItems[0], {resolution:'720×1280',
            displayName:'B 长标题 '.repeat(10), creator:'测试作者', tags:['示例']});
        render();
    }""")
    expect(card).to_have_attribute('data-orientation', 'portrait')
    card.focus()
    page.keyboard.press('Tab')
    expect(card.locator(':focus')).to_have_count(1)
    expect(tag).to_be_visible()
    expect(info.locator('.creatorEditBtn')).to_be_visible()
    expect(info.locator('.jfTagChip')).to_be_visible()
    assert card.bounding_box()['width'] < 180
    clipped = card.evaluate("""tile => {
        const box = tile.getBoundingClientRect();
        return [...tile.querySelectorAll('.jfCoverInfo button, .ratingValue, .titleText')]
            .filter(el => el.offsetWidth).filter(el => {
                const r = el.getBoundingClientRect();
                return r.left < box.left || r.right > box.right ||
                       r.top < box.top || r.bottom > box.bottom;
            }).map(el => el.className);
    }""")
    assert not clipped, clipped
    print('PASS keyboard access and unclipped narrow portrait controls')

    page.emulate_media(reduced_motion='reduce')
    page.evaluate("""() => {
        currentRenderedItems[0].resolution = '2800×1200';
        render();
    }""")
    expect(card).to_have_attribute('data-orientation', 'landscape')
    card.hover()
    expect(info).to_have_css('animation-name', 'none')
    expect(tag).to_be_visible()
    assert card.evaluate("""tile => {
        const r = tile.getBoundingClientRect();
        const target = document.elementFromPoint(r.left + r.width/2, r.top + r.height/2);
        return target.closest('.coverWrap') && !target.closest('.jfCoverInfo');
    }"""), 'Actions mask the centre of a short landscape cover'
    info.locator('.creatorEditBtn').click()
    expect(info.locator('.inlineInput')).to_be_focused()
    page.keyboard.press('Escape')
    expect(page.locator('#feedOverlay.open')).to_have_count(0)
    print('PASS clear playback target, reduced motion and author editing')


def main():
    with TemporaryDirectory(prefix='jf-architecture-test-video-cover-') as tmp, sync_playwright() as pw:
        root = Path(tmp)
        lib = root / 'library'
        library['fixture'](root, lib)
        with pw.chromium.launch(executable_path='/usr/bin/chromium', args=['--no-sandbox']) as browser:
            with library['session'](browser, root, lib, 4) as page:
                exercise(page)


if __name__ == '__main__':
    main()
