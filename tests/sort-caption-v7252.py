#!/usr/bin/env python3
"""Check icon-only sort controls against card order, keyboard input and lens position."""
from pathlib import Path
import runpy
import tempfile

from playwright.sync_api import expect, sync_playwright

library = runpy.run_path(str(Path(__file__).with_name('library-preference-divider-v7209.py')))


def check_lens(group, direction=None):
    # Wait for the actual slide, including its pseudo-element, not a fixed delay.
    result = group.evaluate("""async group => {
        await Promise.allSettled(group.getAnimations({subtree:true}).map(a => a.finished));
        const button = group.querySelector('button.active[aria-pressed=true]');
        const rect = e => e.getBoundingClientRect();
        const lens = getComputedStyle(group, '::before');
        const dx = lens.transform === 'none' ? 0 : new DOMMatrix(lens.transform).m41;
        const x = rect(group).left + parseFloat(lens.left) + dx;
        const targets = [...group.querySelectorAll('button')].filter(b => rect(b).width);
        // Read the bars in their rendered order, even if the mark flips as a unit.
        const steps = button.querySelector('.jfSortSteps');
        const bars = [...button.querySelectorAll('.jfSortSteps > *')].map(rect)
            .sort((a,b) => a.top - b.top);
        return {
            text:group.innerText.trim(),
            boxes:targets.map(b => [rect(b).left, rect(b).top, rect(b).width, rect(b).height]),
            direction:button.dataset.direction || null,
            widths:steps && getComputedStyle(steps).opacity === '1' ? bars.map(r => r.width) : [],
            aligned:Math.abs(x - rect(button).left) < 1 &&
                Math.abs(parseFloat(lens.width) - rect(button).width) < 1
        };
    }""")
    assert not result['text'] and result['aligned'] and result['direction'] == direction, result
    boxes = result['boxes']
    assert all(abs(b[2] - boxes[0][2]) < 1 for b in boxes), result
    if direction:
        assert len(result['widths']) == 3, result
        top, middle, bottom = result['widths']
        assert (top > middle > bottom > 0 if direction == 'desc' else 0 < top < middle < bottom), result
    return boxes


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
            initial = check_lens(group)
            for mode, direction, word, other, order in [
                ('Rating', 'desc', '高分', '低分', [3,2,1,0]), ('Rating', 'asc', '低分', '高分', [0,1,2,3]),
                ('Mtime', 'desc', '最新', '最早', [2,0,3,1]), ('Mtime', 'asc', '最早', '最新', [1,3,0,2])
            ]:
                button = page.locator(f'#sort{mode}Btn')
                if direction == 'desc':
                    button.click()
                else:
                    page.keyboard.press('Space')
                expect(button).to_be_focused()
                expect(button).to_have_attribute('aria-pressed', 'true')
                assert word + '在前' in button.get_attribute('aria-label')
                assert other + '在前' in button.get_attribute('title')
                assert check_lens(group, direction) == initial
                library['expect_order'](cards, [keys[i] for i in order])
            print('PASS icon directions, accessible names, keyboard reversal and actual card order')

            page.locator('#jfGlassToggle').click()
            page.emulate_media(reduced_motion='reduce')
            for w in [1440, 881, 768, 761, 760, 481, 480, 390, 320]:
                page.set_viewport_size({'width':w, 'height':820})
                before = check_lens(group, 'asc')
                page.locator('#sortRatingBtn').click()
                assert check_lens(group, 'desc') == before, w
                page.locator('#sortMtimeBtn').dblclick()
                assert check_lens(group, 'asc') == before, w
                assert page.locator('.studioTools').bounding_box()['x'] >= 0, w
            print('PASS glass, rapid reversal, fixed equal targets, narrow header and reduced motion')

            for kind, word in [('audio', '高分'), ('video', '最早')]:
                page.locator('#studioRailToggle').click()
                page.locator(f'[data-media-kind="{kind}"]').click()
                expect(group.locator('button:visible')).to_have_count(2 if kind == 'audio' else 3)
                assert word + '在前' in group.locator('.active').get_attribute('aria-label')
                before = check_lens(group, 'desc' if kind == 'audio' else 'asc')
                if kind == 'audio':
                    page.locator('#sortMtimeBtn').click()
                    assert check_lens(group, 'desc') == before
            print('PASS independent audio and video order including the two-button lens')
        browser.close()


if __name__ == '__main__':
    main()
