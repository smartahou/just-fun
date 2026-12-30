"""Real reading surfaces must follow the glass switch without changing PDF pixels."""
from io import BytesIO
from pathlib import Path
import re
from tempfile import TemporaryDirectory

import pymupdf
from PIL import Image
from playwright.sync_api import expect, sync_playwright

from isolated import BUILD, launch, sha, stop


def make_books(lib):
    lib.mkdir()
    pdf = lib / '合成扫描书与长标题测试 · 目录与正文.pdf'
    with pymupdf.open() as doc:
        for i in range(1, 5):
            page = doc.new_page(width=500, height=700)
            page.draw_rect((40, 60, 450, 300), color=(.2, .5, .8))
            page.insert_text((72, 120), f'Reading page {i}', fontsize=28)
        doc.save(pdf)
    (lib / '文字排版.txt').write_text('第一章  春日\n' + '试读正文。' * 500, encoding='utf-8')
    return pdf


def open_pdf(page):
    page.locator('.jfBookTile').filter(has_text='合成扫描书').click()
    wait_for_page(page, 1)


def wait_for_page(page, number):
    # The field updates before the smooth scroll starts. Check that the
    # requested page really reached the top inset before interacting again.
    page.wait_for_function("""index => {
        const record = jfPdfJsState.pages.get(index);
        if (record?.status !== 'ready' || jfDeskChapter !== index) return false;
        const top = parseFloat(getComputedStyle(jfPdfPages).paddingTop);
        return Math.abs(jfPdfJsPagePosition(record) - top) <= 1 &&
               record.el.offsetWidth === Math.round(jfPdfJsPageWidth());
    }""", arg=number-1)
    expect(page.locator('#jfPdfGoPage')).to_have_value(str(number))


def switch_glass(page, enabled):
    page.locator('#jfReadBack').click()
    expect(page.locator('#jfReader')).to_be_hidden()
    button = page.locator('#jfGlassToggle')
    button.click()
    expect(button).to_have_attribute('aria-pressed', str(enabled).lower())


def chrome(page):
    # A blur hidden under the legacy solid paper header is insufficient.
    # Check the button groups or their ancestors, including generated lenses.
    return page.evaluate("""() => ['#jfPdfNight', '#jfPdfGoPage'].map(selector => {
        const layers = [];
        let el = document.querySelector(selector);
        for (; el && el.id !== 'jfReader'; el = el.parentElement) {
            for (const pseudo of [null, '::before', '::after']) {
                const style = getComputedStyle(el, pseudo);
                if (pseudo && style.content === 'none') continue;
                layers.push([style.backgroundColor, style.backgroundImage, style.backdropFilter]);
            }
        }
        return layers;
    })""")


def paper(page):
    return page.locator('.jfPdfVirtualPage[data-pdf-index="0"] canvas').evaluate("""canvas => {
        const rect=canvas.getBoundingClientRect();
        const pixel=canvas.getContext('2d').getImageData(0,0,1,1).data;
        return [canvas.width, canvas.height, rect.width, rect.height, ...pixel];
    }""")


def check_gutter(page):
    # Sample inside the actual PDF gutter, clear of the white page and its
    # shadow. An opaque scroller could otherwise cover the whole gradient.
    clip = dict(x=65, y=150, width=16, height=580)
    with Image.open(BytesIO(page.screenshot(clip=clip))) as image:
        spread = max(hi-lo for lo, hi in image.convert('RGB').getextrema())
        assert spread > 5, ('PDF gutter has no visible shading', spread)


def check_scrollbar(page):
    # Page 1 of 4 leaves the lower track clear of the thumb. Compare the
    # painted track with the adjoining margin, including in the paper theme.
    center = page.locator('#jfReadCenter')
    right, y, width, overflow = center.evaluate("""el => {
        const r = el.getBoundingClientRect();
        return [r.right, r.top + el.clientHeight * .75,
                el.offsetWidth - el.clientWidth, el.scrollHeight > el.clientHeight];
    }""")
    assert overflow
    if not width:  # Overlay scrollbars have no permanent gutter.
        return
    clip = dict(x=int(right)-width-2, y=int(y), width=width+2, height=1)
    with Image.open(BytesIO(page.screenshot(clip=clip))) as image:
        margin = image.getpixel((0, 0))[:3]
        track = image.getpixel((2+width//2, 0))[:3]
        assert max(track) < 100 and max(abs(a-b) for a, b in zip(track, margin)) < 12, (track, margin)
        print('PASS PDF scrollbar track and margin', track, margin)


def check_night(page):
    night = page.locator('#jfPdfNight')
    first = page.locator('.jfPdfVirtualPage[data-pdf-index="0"] canvas')
    night.click()
    expect(night).to_have_attribute('aria-pressed', 'true')
    assert 'invert(' in first.evaluate('el=>getComputedStyle(el).filter')
    page.locator('#jfReadImmersive').click()
    expect(page.locator('#jfReader.immersive-hidden')).to_have_count(1)
    check_scrollbar(page)
    page.keyboard.press('Escape')
    expect(page.locator('#jfReader.immersive-hidden')).to_have_count(0)
    night.click()
    expect(night).to_have_attribute('aria-pressed', 'false')


def check_page_number(page):
    # Use the composite pixels. CSS colours alone miss translucent layers.
    # The old paper toolbar spanned only 26 grey levels in the page field.
    for selector in ('#jfPdfGoPage', '#jfPdfGoTotal'):
        with Image.open(BytesIO(page.locator(selector).screenshot())) as image:
            w, h = image.size
            lo, hi = image.crop((2, 2, w-2, h-2)).convert('L').getextrema()
            assert hi-lo > 70, ('Low contrast page number', selector, lo, hi)


def check_refraction(page):
    tools = page.locator('.jfReaderTools')
    surfaces = (page.locator('.jfReaderBook'), tools, page.locator('#jfReadFooter'))
    for el in surfaces:
        expect(el).to_have_css('backdrop-filter', re.compile('jfLens'))
    box = tools.bounding_box()
    mouse_y = box['y'] + box['height']/2
    for offset in (28, 140):
        page.mouse.move(box['x'] + offset, mouse_y)
        light = tools.evaluate("el=>parseFloat(el.style.getPropertyValue('--jf-shine-x'))")
        assert abs(light - offset) <= 2, light
    page.mouse.move(5, 100)
    assert not tools.evaluate("el=>el.style.getPropertyValue('--jf-shine-x')")

    # Compare stripe pixels with and without displacement. Keep the blur,
    # glass tint, controls and their dimensions identical.
    def pixels():
        return Image.open(BytesIO(tools.screenshot(animations='disabled'))).convert('L').tobytes()

    stripes = page.add_style_tag(content="""html[data-jf-glass] #jfReader {
      background: repeating-linear-gradient(125deg,#0a1632 0 20px,#e7ecfc 20px 40px)!important;
    }""")
    refracted = pixels()
    plain = page.add_style_tag(content=".jfReaderTools { --jf-lens:brightness(1)!important }")
    straight = pixels()
    for tag in [plain, stripes]:
        tag.evaluate("el=>el.remove()")
    assert tools.bounding_box() == box
    changed = sum(abs(a-b)>8 for a, b in zip(refracted, straight))
    assert changed > 100, ('No visible reader refraction', changed)
    print('PASS glass lens displacement and pointer tracking', changed)

    page.emulate_media(reduced_motion='reduce')
    page.mouse.move(box['x'] + 55, mouse_y)
    assert not tools.evaluate("el=>el.style.getPropertyValue('--jf-shine-x')")
    page.mouse.move(5, 100)
    for _ in range(3):
        page.emulate_media(forced_colors='active')
        for el in surfaces:
            expect(el).to_have_css('backdrop-filter', 'none')
        # The stylesheet takes effect before the matchMedia change event.
        # Wait for stopRefraction to run, then check its inline cleanup too.
        expect(page.locator('filter[id^=jfLens]')).to_have_count(0, timeout=1500)
        for el in surfaces:
            assert not el.evaluate("el=>el.style.getPropertyValue('--jf-lens')")
        page.emulate_media(forced_colors='none', reduced_motion='no-preference')
        for el in surfaces:
            expect(el).to_have_css('backdrop-filter', re.compile('jfLens'))
    print('PASS reduced motion and forced-colors fallback')


def check_width(page):
    for selector in ('.jfReaderHeader', '#jfReadFooter'):
        box = page.locator(selector).evaluate("""el => {
            const r = el.getBoundingClientRect();
            return [r.left, r.right, innerWidth, el.scrollWidth - el.clientWidth];
        }""")
        left, right, width, overflow = box
        assert left >= -1 and right <= width+1 and overflow <= 1, (selector, box)
    expect(page.locator('#jfReadBack')).to_be_in_viewport(ratio=.99)


def check_excerpt(page):
    # Measure the actual glyph. A centred button can still have its quote
    # pushed to one side if the PDF toolbar overrides its layout.
    button = page.locator('#jfReadExcerpt')
    expect(button).to_be_in_viewport(ratio=.99)
    glyph = button.locator('svg:visible path, .jfClassicGlyph:visible').bounding_box()
    box = button.bounding_box()
    for axis, size in [('x', 'width'), ('y', 'height')]:
        delta = glyph[axis] - box[axis] + (glyph[size] - box[size]) / 2
        assert abs(delta) <= 1, ('Off-centre excerpt icon', axis, delta, box, glyph)


def exercise(page):
    # Reproduce a paper reading preference carried over from another book.
    text = page.locator('.jfBookTile').filter(has_text='文字排版')
    text.click()
    expect(page.locator('#jfReadText')).to_contain_text('试读正文')
    page.locator('#jfReadTheme').click()
    expect(page.locator('#jfReader.paper')).to_be_visible()
    page.locator('#jfReadBack').click()
    open_pdf(page)
    expect(page.locator('#jfReader.paper')).to_be_visible()
    check_excerpt(page)
    plain = chrome(page)
    canvas = paper(page)
    check_night(page)
    expect(page.locator('#jfReadCenter')).to_have_css('background-color', 'rgb(21, 26, 29)')
    check_scrollbar(page)

    switch_glass(page, True)
    open_pdf(page)
    check_excerpt(page)
    for name, layers, before in zip(('toolbar', 'page navigation'), chrome(page), plain):
        assert layers != before and any(layer[2] != 'none' for layer in layers), (name, layers)
    check_width(page)
    check_gutter(page)
    check_page_number(page)
    assert paper(page) == canvas, 'Glass changed the paper colour or rendered page dimensions'
    print('PASS paper theme, glass toolbar and page navigation, shaded PDF gutter, identical canvas size and paper')
    check_refraction(page)

    check_night(page)
    number = page.locator('#jfPdfGoPage')
    page.locator('#jfReadNext').click()
    wait_for_page(page, 2)
    number.fill('1')
    number.press('Enter')
    wait_for_page(page, 1)
    print('PASS PDF night filter, immersive mode, next and jump')

    for width in (390, 320):
        page.set_viewport_size(dict(width=width, height=780))
        wait_for_page(page, 1)
        check_width(page)
        check_excerpt(page)
        expect(number).to_be_in_viewport(ratio=.99)
    page.locator('#jfReadBack').click()
    text.click()
    expect(page.locator('#jfReadText')).to_contain_text('试读正文')
    check_width(page)
    check_excerpt(page)
    page.locator('#jfReadTypographyToggle').click()
    panel = page.locator('#jfReadTypographyPanel')
    expect(panel).to_be_in_viewport(ratio=.99)
    expect(page.locator('#jfReadSide')).to_be_in_viewport(ratio=.99)
    expect(panel).not_to_have_css('backdrop-filter', 'none')
    page.locator('#jfReadTypographyToggle').click()
    expect(panel).to_be_hidden()
    page.set_viewport_size(dict(width=1440, height=900))
    switch_glass(page, False)
    open_pdf(page)
    assert chrome(page) == plain
    assert paper(page) == canvas
    print('PASS narrow PDF and TXT surfaces, font panel, glass off restores original reader')


def main():
    with TemporaryDirectory(prefix='jf-architecture-test-reader-glass-') as td, sync_playwright() as pw:
        root = Path(td)
        lib = root / 'library'
        pdf = make_books(lib)
        original = sha(pdf)
        proc, port, log = launch(BUILD, lib, root / 'home')
        try:
            with pw.chromium.launch(executable_path='/usr/bin/chromium', args=['--no-sandbox'],
                                    ignore_default_args=['--hide-scrollbars']) as browser:
                page = browser.new_page(viewport=dict(width=1440, height=900))
                page.set_default_timeout(20000)
                errors = []
                page.on('pageerror', lambda exc: errors.append(str(exc)))
                page.goto(f'http://127.0.0.1:{port}/', wait_until='domcontentloaded')
                page.wait_for_function("!document.body.classList.contains('jfBooting')")
                page.locator('#studioRailToggle').click()
                page.locator('[data-media-kind=books]').click()
                exercise(page)
                assert not errors, errors
        finally:
            stop(proc, log)
        assert sha(pdf) == original


if __name__ == '__main__':
    main()
