#!/usr/bin/env python3
"""Exercise the header appearance switch in an isolated Chromium library."""
from pathlib import Path
from io import BytesIO
import runpy
import tempfile

from playwright.sync_api import expect, sync_playwright
from PIL import Image


library = runpy.run_path(str(Path(__file__).with_name('library-preference-divider-v7209.py')))


def header_boxes(page):
    buttons = page.locator('header.studioHeader button:visible')
    boxes = buttons.evaluate_all("""buttons => buttons.map(b => {
        const {x,y,width,height,right} = b.getBoundingClientRect();
        const hit = document.elementFromPoint(x+width/2,y+height/2);
        return [b.id, x, y, width, height, x>=0 && right<=innerWidth && b.contains(hit)];
    })""")
    assert {'jfGlassToggle', 'jfStartDuel', 'sortMtimeBtn'} <= {b[0] for b in boxes}, boxes
    assert all(b[-1] for b in boxes), boxes
    return boxes


def surfaces(page):
    return page.evaluate("""() => ['.studioSearchWrap','.studioTools','.studioSort'].map(selector => {
        const el = document.querySelector('header.studioHeader '+selector);
        return [null,'::before','::after'].map(pseudo => {
            const s = getComputedStyle(el,pseudo);
            return [s.backgroundColor,s.backgroundImage,s.boxShadow,s.backdropFilter,s.borderColor];
        });
    })""")


def check_state(page, enabled):
    expect(page.locator('#jfGlassToggle')).to_have_attribute('aria-pressed', str(enabled).lower())
    assert page.locator('html').get_attribute('data-jf-glass') == ('on' if enabled else None)


def check_refraction(page):
    # Stripes behind the empty end of the search pill must bend. Compare with
    # the same material and blur, disabling only the displacement filter.
    search = page.locator('.studioSearchWrap')
    page.wait_for_function("getComputedStyle(document.querySelector('.studioSearchWrap')).backdropFilter.includes('jfLens')")
    bg = page.add_style_tag(content="""html[data-jf-glass] body::before {
        background: repeating-linear-gradient(125deg,#0a1632 0 20px,#e7ecfc 20px 40px) !important;
    }""")
    box = search.bounding_box()
    clip = dict(x=box['x']+box['width']-220, y=box['y']+2, width=180, height=38)

    def sample():
        return Image.open(BytesIO(page.screenshot(clip=clip))).convert('L').tobytes()

    lens = sample()
    plain = page.add_style_tag(content=".studioSearchWrap { --jf-lens: brightness(1) !important }")
    baseline = sample()
    assert sum(abs(a-b)>8 for a,b in zip(lens,baseline))>100
    for style in [plain,bg]:
        style.evaluate("el=>el.remove()")


def main():
    with tempfile.TemporaryDirectory(prefix='jf-architecture-test-glass-') as tmp, sync_playwright() as pw:
        root = Path(tmp)
        lib = root / 'library'
        library['fixture'](root, lib)
        browser = pw.chromium.launch(executable_path='/usr/bin/chromium', args=['--no-sandbox'])
        with library['session'](browser, root, lib, 4) as page:
            page.emulate_media(reduced_motion='reduce')
            toggle = page.locator('header.studioHeader #jfGlassToggle')
            expect(toggle).to_have_attribute('aria-label', '液态玻璃')
            expect(toggle.locator('svg').first).to_be_visible()
            check_state(page, False)
            page.locator('#search').fill('B')
            sort = page.locator('#sortMtimeBtn')
            sort.click()
            cards = page.locator('#grid [data-media-key]')
            expect(cards).to_have_count(1)
            key = cards.first.get_attribute('data-media-key')
            for width in [1440, 768, 390, 320]:
                page.set_viewport_size({'width': width, 'height': 820})
                page.mouse.move(10, 790)
                before = header_boxes(page)
                classic = surfaces(page)
                toggle.click()
                page.mouse.move(10, 790)
                check_state(page, True)
                assert header_boxes(page) == before, width
                assert all(a != b for a, b in zip(classic, surfaces(page))), width
                if width == 1440:
                    check_refraction(page)
                if width == 768:
                    box = page.locator('.studioSort').bounding_box()
                    assert toggle.bounding_box()['x'] - box['x'] - box['width'] >= 6
                expect(page.locator('#search')).to_have_value('B')
                expect(sort).to_have_attribute('aria-pressed', 'true')
                expect(cards).to_have_count(1)
                expect(cards.first).to_have_attribute('data-media-key', key)
                toggle.press('Space')
                check_state(page, False)
                assert header_boxes(page) == before and surfaces(page) == classic, width
                assert page.locator('filter[id^=jfLens]').count() == 0
            print('PASS glass refraction, stable header controls, search and sort at 1440/768/390/320')

            toggle.press('Enter')
            check_state(page, True)
            page.locator('#jfManageTags').hover()
            tools = page.locator('.studioTools')
            assert not tools.evaluate("el=>el.style.getPropertyValue('--jf-shine-x')")
            page.emulate_media(reduced_motion='no-preference')
            page.locator('#jfStartDuel').hover()
            assert tools.evaluate("el=>el.style.getPropertyValue('--jf-shine-x')")
            page.emulate_media(forced_colors='active')
            expect(page.locator('filter[id^=jfLens]')).to_have_count(0)
            check_state(page, True)
            page.emulate_media(forced_colors='none')
            expect(page.locator('filter[id^=jfLens]').first).to_be_attached()
            print('PASS pointer highlight, reduced motion and forced-colors fallback')
            for enabled in [True, False]:
                page.reload(wait_until='domcontentloaded')
                page.wait_for_function("!document.body.classList.contains('jfBooting')")
                check_state(page, enabled)
                if enabled:
                    toggle.click()
                    check_state(page, False)
            print('PASS keyboard and pointer activation, persisted on and off')
        browser.close()


if __name__ == '__main__':
    main()
