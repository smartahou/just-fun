#!/usr/bin/env python3
"""Exercise the appearance switch, media cards and player in an isolated Chromium library."""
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


def check_search_focus(page):
    wrap = page.locator('.studioSearchWrap')
    field = wrap.locator('input:visible')
    bounds = wrap.bounding_box()
    idle = wrap.evaluate("e=>getComputedStyle(e).boxShadow")
    for method in ('click', 'keyboard'):
        if method == 'click':
            field.click()
            page.mouse.move(10, 790)
        else:
            page.keyboard.press('Shift+Tab')
        expect(field).to_be_focused()
        expect(field).to_have_css('outline-style', 'none')
        expect(wrap).not_to_have_css('box-shadow', idle)
        assert wrap.bounding_box() == bounds
        page.keyboard.press('Tab')
        expect(wrap).to_have_css('box-shadow', idle)


def check_tool_hover(page):
    tools = page.locator('.studioTools')
    tags = page.locator('#jfManageTags')
    name = page.locator('#studioNameToggle')
    highlighted = """button => {
        const s = getComputedStyle(button.parentElement, '::before');
        return s.opacity === '1' && new DOMMatrix(s.transform).m41 === button.offsetLeft;
    }"""
    page.locator('#jfStartDuel').press('Tab')
    expect(tags).to_be_focused()
    tags.hover()
    page.wait_for_function(highlighted, arg=tags.element_handle())
    # Sample the actual exit transition before it disappears, even on a slow runner.
    tools.evaluate("""bar => bar.addEventListener('pointerleave', () => {
        const fade = bar.getAnimations({subtree:true}).find(a =>
            a.effect.target === bar && a.transitionProperty === 'opacity');
        if (!fade) return;
        fade.pause();
        fade.currentTime = fade.effect.getTiming().duration / 2;
        const s = getComputedStyle(bar, '::before');
        bar.exitSample = [Number(s.opacity), new DOMMatrix(s.transform).m41];
        fade.finish();
    }, {once:true})""")
    box = tags.bounding_box()
    page.mouse.move(box['x'] + box['width']/2, box['y'] + box['height'] + 16)
    sample = tools.evaluate('bar => bar.exitSample')
    assert sample and 0 < sample[0] < 1 and sample[1] == tags.evaluate('b => b.offsetLeft'), sample
    assert tools.evaluate("bar => getComputedStyle(bar, '::before').opacity === '0'")
    expect(tags).to_be_focused()
    expect(tags).to_have_css('outline-style', 'solid')
    expect(name).to_have_attribute('aria-pressed', 'true')
    name.click()
    page.wait_for_function(highlighted, arg=name.element_handle())
    name.click()
    expect(name).to_have_attribute('aria-pressed', 'true')
    print('PASS toolbar highlight fades on Tags without moving keyboard focus or selection')


def check_reflection_exit(page, surface, child=None):
    # Inspect the rendered gradient, including the delegated card / timeline cases.
    box = surface.bounding_box()
    page.mouse.move(box['x'] + box['width'] * .78, box['y'] + box['height'] / 2)
    surface.evaluate("""(el, child) => {
        const target = child ? el.querySelector(child) : el;
        const image = () => getComputedStyle(target).backgroundImage;
        const x = el.style.getPropertyValue('--jf-shine-x');
        const start = image();
        el.addEventListener('pointerleave', () => {
            const fade = el.getAnimations().find(a => a.effect.getKeyframes().some(k => '--jf-shine-x' in k));
            if (!fade) return;
            fade.pause();
            fade.currentTime = fade.effect.getTiming().duration / 2;
            const mid = image();
            fade.finish();
            el.reflection = {x, start, mid, end:image()};
        }, {once:true});
    }""", child)
    page.mouse.move(5, 5)
    sample = surface.evaluate('el => el.reflection')
    assert sample and sample['x'] and sample['x'] in sample['start'] and sample['x'] in sample['mid'], sample
    assert sample['mid'] != sample['start'] and sample['x'] not in sample['end'], sample


def check_surface_buttons(page):
    page.locator('#jfSurfaceToggle').click()
    page.mouse.move(5, 5)
    for selector in ('.jfSurfaceTools button:enabled', '.jfSurfaceDock button:enabled', '#jfSurfaceClose'):
        button = page.locator(selector).first
        button.hover()
        button.evaluate("""b => {
            for (const a of b.getAnimations()) if (a.transitionProperty) a.finish();
            b.addEventListener('pointerleave', () => {
                b.fading = b.getAnimations().some(a => a.transitionProperty === 'background-color');
            }, {once:true});
        }""")
        page.mouse.move(5, 5)
        assert button.evaluate('b=>b.fading'), selector
    page.keyboard.press('Escape')
    expect(page.locator('#jfSurface')).to_be_hidden()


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


def check_media(page):
    page.set_viewport_size({'width': 1340, 'height': 900})
    page.locator('#search').fill('B')
    card = page.locator('#grid .jfCoverTile')
    expect(card).to_have_count(1)
    info = card.locator('.jfCoverInfo')
    classic = info.evaluate('e=>getComputedStyle(e).backgroundImage')
    before = card.bounding_box()
    toggle = page.locator('#jfGlassToggle')
    toggle.click()
    card.hover()
    expect(info).not_to_have_css('backdrop-filter', 'none')
    assert card.evaluate("e=>e.style.getPropertyValue('--jf-shine-x')")
    check_reflection_exit(page, card, '.jfCoverInfo')
    card.hover()
    assert info.evaluate("""e=>{
        const bar=e.getBoundingClientRect(), cover=e.parentNode.getBoundingClientRect();
        return bar.left>cover.left && bar.right<cover.right && bar.bottom<cover.bottom &&
               parseFloat(getComputedStyle(e).borderRadius)>8;
    }""")
    assert card.bounding_box() == before
    # With one result, the lower right corner should still have visible light bands.
    sky = Image.open(BytesIO(page.screenshot(clip=dict(x=810, y=635, width=500, height=235)))).convert('L')
    low, high = sky.getextrema()
    assert high-low > 24, (low, high)
    card.click()
    page.wait_for_function("feedAudibleVideo()?.currentTime>0")
    overlay = page.locator('#feedOverlay')
    panel = overlay.locator('#feedToolPanel')
    timeline = overlay.locator('.jfTimeline').first
    geometry = """()=>{const v=feedAudibleVideo(), r=v.getBoundingClientRect();
        return [v.currentSrc, r.x, r.y, r.width, r.height, getComputedStyle(v).filter]}"""
    page.mouse.move(100, 40)
    original = page.evaluate(geometry)
    overlay.locator('#feedToolsToggle').click()
    expect(panel).to_be_visible()
    page.wait_for_function("""()=>[...document.querySelectorAll('#feedToolPanel,.feedHeader>button')]
        .every(el=>getComputedStyle(el).backdropFilter.includes('jfLens'))""")
    panel.locator('#feedSetA').hover()
    assert panel.evaluate("e=>e.style.getPropertyValue('--jf-shine-x')")
    check_reflection_exit(page, panel)
    check_reflection_exit(page, timeline)
    panel.locator('#feedSetA').hover()
    expect(panel.locator('#feedSetA')).not_to_have_css('background-image', 'none')
    assert panel.locator('.feedTool').evaluate_all(
        "els=>els.every(e=>getComputedStyle(e).backdropFilter==='none')")
    assert page.evaluate(geometry) == original
    for width in [1340, 390]:
        page.set_viewport_size({'width': width, 'height': 800})
        panel.locator('#feedBookmark').hover()
        assert panel.evaluate("""e=>[...e.querySelectorAll('button:not([hidden])')].every(b=>{
            const r=b.getBoundingClientRect();
            return b.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
        })""")
        assert timeline.evaluate("e=>parseFloat(getComputedStyle(e).borderRadius)>=20")
    overlay.locator('#feedRatingToggle').click()
    expect(overlay.locator('#studioRatingDock')).to_be_visible()
    page.wait_for_function("getComputedStyle(document.querySelector('#studioRatingDock')).backdropFilter.includes('jfLens')")
    overlay.locator('#feedRatingToggle').click()
    timeline.locator('.jfTimelineRate').click()
    expect(timeline.locator('.jfRatePopup')).to_be_visible()
    expect(timeline.locator('.jfRatePopup')).not_to_have_css('backdrop-filter', 'none')
    timeline.locator('.jfTimelineRate').click()
    overlay.locator('#feedToolsToggle').click()
    page.emulate_media(forced_colors='active')
    expect(panel).to_have_css('backdrop-filter', 'none')
    expect(info).to_have_css('backdrop-filter', 'none')
    page.emulate_media(forced_colors='none')
    overlay.locator('#feedClose').click()
    toggle.click()
    expect(info).to_have_css('background-image', classic)
    expect(page.locator('filter[id^=jfLens]')).to_have_count(0)
    print('PASS lower light bands, inset card, player lenses, stable video, desktop and narrow tool targets')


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
                if width in (1440, 390):
                    check_search_focus(page)
                before = header_boxes(page)
                classic = surfaces(page)
                toggle.click()
                page.mouse.move(10, 790)
                check_state(page, True)
                assert header_boxes(page) == before, width
                assert all(a != b for a, b in zip(classic, surfaces(page))), width
                if width in (1440, 390):
                    check_search_focus(page)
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
            check_tool_hover(page)
            check_reflection_exit(page, page.locator('.studioSearchWrap'))
            check_reflection_exit(page, page.locator('.studioSort'))
            expect(sort).to_have_attribute('aria-pressed', 'true')
            check_surface_buttons(page)
            print('PASS search and sort reflection fade, stable sort selection and desktop button exits')
            page.emulate_media(forced_colors='active')
            expect(page.locator('filter[id^=jfLens]')).to_have_count(0)
            page.locator('#search').click()
            expect(page.locator('.studioSearchWrap')).to_have_css('outline-style', 'solid')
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
            check_media(page)
        browser.close()


if __name__ == '__main__':
    main()
