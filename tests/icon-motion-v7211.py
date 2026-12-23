#!/usr/bin/env python3
"""Exercise icon motion without moving targets, using disposable media."""
from pathlib import Path
import runpy
import tempfile

from playwright.sync_api import expect, sync_playwright


library = runpy.run_path(str(Path(__file__).with_name('library-preference-divider-v7209.py')))


def check_hover(page, selector, reduced):
    button = page.locator(selector).first
    # Capture in the first hover frame, even if the CI runner is busy.
    button.evaluate("""el => {
        const targets = [el, el.closest('[data-media-key]')].filter(Boolean);
        const boxes = () => targets.flatMap(t => {
            const {x,y,width,height} = t.getBoundingClientRect();
            return [x,y,width,height];
        });
        const before = boxes();
        el.addEventListener('pointerenter', () => {
            el.hoverProbe = new Promise(resolve => requestAnimationFrame(() => {
                const moves = [...el.querySelectorAll('svg')].flatMap(svg => svg.getAnimations({subtree:true}))
                    .filter(a => !a.transitionProperty || /transform|rotate|translate|scale/.test(a.transitionProperty))
                    .map(a => a.effect.getComputedTiming());
                const short = moves.map(m => m.duration > 0 && m.endTime <= 1000 && m.iterations === 1);
                const during = boxes();
                requestAnimationFrame(() => resolve({before, during, next:boxes(), short}));
            }));
        }, {once:true});
    }""")
    button.hover()
    result = button.evaluate('el => el.hoverProbe')
    assert result and result['before'] == result['during'] == result['next'], (selector, result)
    if reduced:
        assert not result['short'], (selector, 'unexpected motion')
    else:
        assert result['short'] and all(result['short']), (selector, 'missing or looping motion', result)


def check_narrow(page):
    page.set_viewport_size({'width': 360, 'height': 780})
    buttons = page.locator('header.studioHeader button:visible')
    rects = buttons.evaluate_all("""buttons => buttons.map(b => {
        const {left, top, right, bottom} = b.getBoundingClientRect();
        return {id:b.id, left, top, right, bottom};
    })""")
    assert {'jfStartDuel', 'sortMtimeBtn', 'sortPreferenceBtn'} <= {r['id'] for r in rects}, rects
    for i, a in enumerate(rects):
        assert 0 <= a['left'] < a['right'] <= 360, a
        for b in rects[:i]:
            assert (a['left'] >= b['right'] or a['right'] <= b['left'] or
                    a['top'] >= b['bottom'] or a['bottom'] <= b['top']), (a, b)


def main():
    with tempfile.TemporaryDirectory(prefix='jf-architecture-test-icons-') as tmp, sync_playwright() as pw:
        root = Path(tmp)
        lib = root / 'library'
        library['fixture'](root, lib)
        browser = pw.chromium.launch(executable_path='/usr/bin/chromium', args=['--no-sandbox'])
        with library['session'](browser, root, lib, 4) as page:
            for reduced in [False, True]:
                page.emulate_media(reduced_motion='reduce' if reduced else 'no-preference')
                for selector in ['#jfStartDuel', '#sortMtimeBtn', '#grid [data-jf-pref-top]']:
                    check_hover(page, selector, reduced)
            print('PASS short SVG motion, stable button and card bounds, reduced motion')

            check_narrow(page)
            for selector in ['#sortMtimeBtn', '#sortRatingBtn', '#sortPreferenceBtn']:
                button = page.locator(selector)
                button.click()
                expect(button).to_have_attribute('aria-pressed', 'true')
                if selector != '#sortPreferenceBtn':
                    expect(button).to_have_attribute('data-direction', 'desc')
                    button.click()
                    expect(button).to_have_attribute('data-direction', 'asc')
            view = page.locator('#videoViewToggle')
            for state in ['true', 'false']:
                view.click()
                expect(view).to_have_attribute('aria-pressed', state)
                expect(view.locator('.jfViewList')).to_have_css('opacity', '1' if state == 'true' else '0')
            page.locator('#studioRailToggle').click()
            photos = page.locator('[data-media-kind="image"]')
            photos.click()
            expect(photos).to_have_attribute('aria-selected', 'true')
            ratio = page.locator('#photoRatio')
            for state in ['true', 'false']:
                ratio.click()
                expect(ratio).to_have_attribute('aria-pressed', state)
                assert page.locator('#grid').evaluate("e=>e.classList.contains('photoOriginalRatio')") == (state == 'true')
            print('PASS narrow header, sort direction, view switch, rail and photo layout')
            page.locator('#studioRailToggle').click()
            page.locator('[data-media-kind="notes"]').click()
            notes = page.locator('#jfDeskNotes')
            expect(notes).to_be_visible()
            assert not page.evaluate("""async () => {
                const save = jfDeskSaveEditor;
                try {
                    jfDeskSaveEditor = async () => false;
                    return await jfCloseBooks();
                } finally {
                    jfDeskSaveEditor = save;
                }
            }""")
            expect(notes).to_be_visible()
            page.locator('#studioRailToggle').click()
            page.locator('[data-media-kind="video"]').click()
            expect(notes).to_be_hidden()
            page.locator('#studioRailToggle').click()
            expect(photos).to_be_visible()
            print('PASS notes stay on failed save and release navigation after successful exit')
        browser.close()


if __name__ == '__main__':
    main()
