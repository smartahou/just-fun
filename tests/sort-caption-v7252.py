#!/usr/bin/env python3
"""Check sort captions against the real card order and the selected glass segment."""
from pathlib import Path
import runpy
import tempfile

from playwright.sync_api import expect, sync_playwright

library = runpy.run_path(str(Path(__file__).with_name('library-preference-divider-v7209.py')))


def check_lens(page, word, compact=False):
    # Wait for the actual slide, including its pseudo-element, not a fixed delay.
    result = page.locator('.studioSort').evaluate("""async group => {
        const button = group.querySelector('.active');
        const caption = button.querySelector('.jfSortCaption');
        const pair = caption.firstElementChild;
        await Promise.allSettled(group.getAnimations({subtree:true}).map(a => a.finished));
        const rect = e => e.getBoundingClientRect();
        const lens = getComputedStyle(group, '::before');
        const x = rect(group).left + parseFloat(lens.left) + new DOMMatrix(lens.transform).m41;
        const first = Math.abs(rect(pair).top - rect(caption).top) < 1;
        return {
            word:getComputedStyle(pair, first ? '::before' : '::after').content,
            compact:!caption.lastElementChild.getClientRects().length,
            fitted:rect(button.querySelector('svg')).right < rect(caption).left &&
                rect(caption).right < rect(button).right && getComputedStyle(caption).opacity === '1',
            aligned:Math.abs(x - rect(button).left) < 1 &&
                Math.abs(parseFloat(lens.width) - rect(button).width) < 1
        };
    }""")
    assert result == dict(word=f'"{word}"', compact=compact, fitted=True, aligned=True), result


def main():
    with tempfile.TemporaryDirectory(prefix='jf-architecture-test-sort-') as tmp, sync_playwright() as pw:
        root = Path(tmp)
        lib = root / 'library'
        library['fixture'](root, lib)
        browser = pw.chromium.launch(executable_path='/usr/bin/chromium', args=['--no-sandbox'])
        with library['session'](browser, root, lib, 4) as page:
            keys = page.evaluate("""() => {
                const videos = allItems.filter(item => item.kind === 'video');
                videos.forEach((item, i) => {
                    item.rating = i + 1;
                    item.modifiedTimeMs = [3,1,4,2][i] * 1000;
                });
                return videos.map(item => item.key);
            }""")
            group = page.locator('.studioSort')
            cards = page.locator('#grid [data-media-key]')
            initial = group.bounding_box()
            previous = None
            for mode, word, other, order in [
                ('Rating', '高分', '低分', [3,2,1,0]), ('Rating', '低分', '高分', [0,1,2,3]),
                ('Mtime', '最新', '最早', [2,0,3,1]), ('Mtime', '最早', '最新', [1,3,0,2])
            ]:
                button = page.locator(f'#sort{mode}Btn')
                if mode != previous:
                    button.click()
                else:
                    page.keyboard.press('Space')
                previous = mode
                expect(button).to_be_focused()
                expect(button).to_have_attribute('aria-pressed', 'true')
                assert word + '在前' in button.get_attribute('aria-label')
                assert other + '在前' in button.get_attribute('title')
                check_lens(page, word)
                assert group.bounding_box() == initial
                library['expect_order'](cards, [keys[i] for i in order])
            print('PASS captions, keyboard reversal, actual ratings and modification dates')

            page.locator('#jfGlassToggle').click()
            page.emulate_media(reduced_motion='reduce')
            for w in [1440, 881, 768, 761, 760, 481, 480, 390, 320]:
                page.set_viewport_size({'width':w, 'height':820})
                compact = w <= 480 or 761 <= w <= 880
                before = group.bounding_box()
                check_lens(page, '最早', compact)
                page.locator('#sortRatingBtn').click()
                check_lens(page, '高分', compact)
                page.locator('#sortMtimeBtn').dblclick()
                check_lens(page, '最早', compact)
                assert group.bounding_box() == before, w
                assert page.locator('.studioTools').bounding_box()['x'] >= 0, w
            print('PASS glass, rapid reversal, stable header, compact captions and reduced motion')

            for kind, word in [('audio', '高分'), ('video', '最早')]:
                page.locator('#studioRailToggle').click()
                page.locator(f'[data-media-kind="{kind}"]').click()
                expect(group.locator('button:visible')).to_have_count(2 if kind == 'audio' else 3)
                check_lens(page, word, True)
                if kind == 'audio':
                    page.locator('#sortMtimeBtn').click()
                    check_lens(page, '最新', True)
            print('PASS independent audio and video order including the two-button lens')
        browser.close()


if __name__ == '__main__':
    main()
