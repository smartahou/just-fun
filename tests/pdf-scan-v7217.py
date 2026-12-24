"""Offline scan restoration against a synthetic, low-contrast PDF in Chromium."""
from io import BytesIO
from pathlib import Path
import tempfile

from PIL import Image, ImageDraw, ImageFilter, ImageFont, ImageStat
from playwright.sync_api import expect, sync_playwright
from isolated import BUILD, launch, sha, stop


def fixture(path):
    paper = Image.new('L', (800, 1120), 232)
    draw = ImageDraw.Draw(paper)
    font = ImageFont.load_default(size=23)
    for y in range(56, 1080, 44):
        draw.text((48, y), 'Page 128    3.14159    Fine print    Aa Bb    12.85%', fill=85, font=font)
        draw.line((625, y+6, 735, y+6), fill=90, width=2)
    scan = paper.filter(ImageFilter.GaussianBlur(1.1))
    color = Image.new('RGB', scan.size, '#1979db')
    scan.save(path, 'PDF', save_all=True, append_images=[scan, color], quality=68)


def exercise(page):
    button = page.locator('#jfPdfSharpen')
    first = page.locator('.jfPdfVirtualPage[data-pdf-index="0"]')
    page.wait_for_function("jfPdfJsState.pages.get(0)?.status==='ready'")
    expect(button).to_have_attribute('aria-pressed', 'false')
    assert page.evaluate('jfReadCenter.scrollTop') < 32
    bounds = first.bounding_box()
    clip = dict(x=bounds['x']+24, y=bounds['y']+42, width=530, height=320)

    def displayed():
        return Image.open(BytesIO(page.screenshot(clip=clip))).convert('L')

    original = displayed()
    # Compare source-based area exports with and without a displayed overlay.
    page.evaluate("""()=>{window.scanCrop=()=>jfPdfJsAreaToJpeg(
        jfPdfJsState.pages.get(0),{x:.05,y:.04,w:.36,h:.1})}""")
    button.click()
    view = first.locator('canvas.jfPdfScanResult')
    expect(view).to_be_visible(timeout=20000)
    assert first.bounding_box() == bounds
    assert page.evaluate("""()=>{
        const r=jfPdfJsState.pages.get(0);
        return r.canvas!==r.scanCanvas && r.scanCanvas.width===1120 &&
               r.canvas.width>r.scanCanvas.width && !r.canvas.isConnected;
    }""")
    processed = displayed()
    raw, enhanced = [ImageStat.Stat(image).stddev[0] for image in (original, processed)]
    print('Displayed luminance stddev', round(raw, 2), round(enhanced, 2))
    assert enhanced > raw * 1.12
    assert page.evaluate("""()=>{
        const r=jfPdfJsState.pages.get(0), area=scanCrop();
        r.scanCanvas.replaceWith(r.canvas);
        const same=area===scanCrop();
        r.canvas.replaceWith(r.scanCanvas);
        return same && area.startsWith('data:image/jpeg');
    }""")
    page.locator('#jfPdfNight').click()
    expect(view).to_have_css('filter', 'invert(1)')
    page.locator('#jfPdfNight').click()
    expect(view).to_have_css('filter', 'none')
    print('PASS actual worker output, contrast, original capture and night mode')

    page.evaluate('jfPdfJsPage(1)')
    page.wait_for_function('!!jfPdfJsState.pages.get(1)?.scanCanvas')
    page.wait_for_function('!jfPdfJsState.pages.get(0)?.scanCanvas')
    page.evaluate('jfPdfJsPage(2)')
    page.wait_for_function("""()=>{const r=jfPdfJsState.pages.get(2);
        return jfDeskChapter===2 && r?.sourcePixels>0 && r.scanPixels===0 && !r.scanCanvas}""")
    page.evaluate('jfPdfJsPage(0)')
    expect(view).to_be_visible(timeout=15000)
    page.set_viewport_size({'width': 390, 'height': 800})
    page.wait_for_function("""()=>{const r=jfPdfJsState.pages.get(0);
        return r.scanCanvas && r.el.offsetWidth<=390}""")
    assert page.locator('.jfPdfScanResult').count() <= 2
    page.evaluate('jfDeskPdfScale(1.7)')
    page.wait_for_function('!!jfPdfJsState.pages.get(0)?.scanCanvas')
    assert view.evaluate("""e=>Math.abs(e.offsetHeight/e.offsetWidth-1.4)<.01 &&
        jfReadCenter.scrollWidth>jfReadCenter.clientWidth""")
    button.click()
    expect(page.locator('.jfPdfScanResult')).to_have_count(0)
    expect(button).to_have_attribute('aria-pressed', 'false')
    print('PASS page change, color skip, narrow fit, proportional zoom and restore')

    page.evaluate("""()=>{
        const create=window.createImageBitmap;
        window.createImageBitmap=(src,...args)=>{
            if(src===jfPdfJsState.pages.get(0)?.canvas)throw Error('simulated unavailable bitmap');
            return create(src,...args);
        };
    }""")
    button.click()
    page.wait_for_function("""()=>{const r=jfPdfJsState.pages.get(0);
        return r.status==='ready' && r.scanPixels===0 && r.canvas.isConnected &&
               getComputedStyle(r.canvas).filter.includes('jfPdfSharpenStrong')}""")
    button.click()
    page.locator('#jfReadBack').click()
    expect(page.locator('#jfReader')).to_be_hidden()
    print('PASS fallback to regular sharpening and close')


def main():
    with tempfile.TemporaryDirectory(prefix='jf-architecture-test-pdf-scan-') as tmp, sync_playwright() as pw:
        root = Path(tmp)
        lib = root / 'library'
        lib.mkdir()
        pdf = lib / 'scan.pdf'
        fixture(pdf)
        before = sha(pdf)
        proc, port, log = launch(BUILD, lib, root / 'home')
        try:
            browser = pw.chromium.launch(executable_path='/usr/bin/chromium', args=['--no-sandbox'])
            page = browser.new_page(viewport={'width': 1100, 'height': 800})
            origin = f'http://127.0.0.1:{port}/'
            errors = []
            page.on('pageerror', lambda exc: errors.append(str(exc)))
            page.on('request', lambda r: errors.append(r.url) if r.url.startswith('http') and
                    not r.url.startswith(origin) else None)
            page.set_default_timeout(20000)
            page.goto(origin, wait_until='domcontentloaded')
            page.wait_for_function("!document.body.classList.contains('jfBooting')")
            page.locator('#studioRailToggle').click()
            page.locator('[data-media-kind=books]').click()
            page.locator('.jfBookTile').first.click()
            exercise(page)
            browser.close()
            assert not errors, errors
        finally:
            stop(proc, log)
        assert before == sha(pdf)
        print('PASS local only, source PDF unchanged')


if __name__ == '__main__':
    main()
