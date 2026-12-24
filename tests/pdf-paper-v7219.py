"""Check book gutter shading and annotations in real PDF.js scan output."""
from base64 import b64decode
from io import BytesIO
from math import exp
from pathlib import Path
from statistics import mean
import tempfile

from PIL import Image, ImageDraw, ImageStat
from playwright.sync_api import sync_playwright

from isolated import BUILD, launch, sha, stop


ROWS = range(42, 850, 36)


def sheet(aged):
    image = Image.new('RGB', (640, 896), 'white')
    draw = ImageDraw.Draw(image)
    if aged:
        for x in range(image.width):
            light = 1 - .42 * exp(-x / 132)
            paper = tuple(round(light * v) for v in (246, 233, 203))
            draw.line((x, 0, x, image.height), fill=paper)
    # Repeat the same print on the white control and the shaded sheet.
    for y in ROWS:
        for x in range(32, 595, 22):
            draw.rectangle((x, y, x+13, y+14), outline='#34312c', width=2)
            draw.line((x, y+7, x+13, y+7), fill='#45423e')
    if aged:
        draw.rectangle((480, 116, 558, 164), fill='#c53025')
        draw.rectangle((384, 188, 560, 211), fill='#afdff4')
        # A faint pencil annotation extending across the curved gutter.
        for x in range(36, 215):
            pencil = tuple(v - 28 for v in image.getpixel((x, 278)))
            draw.line((x, 277, x, 279), fill=pencil)
    return image


def yellowed():
    # Deliberately above the old 54-level RGB spread cut-off. A thin black
    # scanner border and gray diagram must not throw off the paper estimate.
    image = Image.new('RGB', (640, 896), (239, 220, 171))
    draw = ImageDraw.Draw(image)
    draw.rectangle((0, 0, 17, 895), fill='#111111')
    for y in ROWS:
        for x in range(56, 580, 22):
            draw.rectangle((x, y, x+12, y+14), outline='#433d35', width=2)
    for i, v in enumerate((65, 130, 180)):
        draw.rectangle((388+i*52, 396, 438+i*52, 488), fill=(v, v, v))
    draw.rectangle((68, 584, 246, 616), fill=(225, 212, 96))
    for x in range(90, 230, 12):
        draw.rectangle((x, 590, x+1, 608), fill=(154, 145, 59))
    # Broad faint reverse-side print with a soft edge on an empty band.
    for dy, depth in enumerate((1, 4, 7, 10, 12, 12, 10, 7, 4, 1)):
        draw.line((80, 355+dy, 248, 355+dy),
                  fill=tuple(c-depth for c in (239, 220, 171)))
    return image


def canvases(page, index):
    page.evaluate('i=>jfPdfJsPage(i)', index)
    page.wait_for_function('i=>!!jfPdfJsState.pages.get(i)?.scanCanvas', arg=index, timeout=30000)
    # Measure both at source resolution. Viewport scale and screenshot
    # antialiasing should not influence the shadow and ink measurements.
    images = page.evaluate("""i=>{
        const r=jfPdfJsState.pages.get(i);
        return [r.canvas,r.scanCanvas].map(src=>{
            const c=document.createElement('canvas');
            c.width=640;c.height=896;
            c.getContext('2d').drawImage(src,0,0,c.width,c.height);
            return c.toDataURL().split(',')[1];
        });
    }""", index)
    return [Image.open(BytesIO(b64decode(data))).convert('RGB') for data in images]


def metrics(image):
    gray = image.convert('L')

    def level(box):
        return ImageStat.Stat(gray.crop(box)).mean[0]

    def background(x):
        # Inspect clear bands between lines of print throughout the page.
        return mean(level((x, y+22, x+20, y+28)) for y in ROWS if y >= 294)

    left, right = background(35), background(556)
    r, _, b = ImageStat.Stat(image.crop((556, 458, 576, 464))).mean
    ink = mean(level((32, y+2, 34, y+13)) for y in ROWS if y >= 294)
    return dict(gutter=left, outer=right, gap=abs(right-left), warmth=r-b,
                print_contrast=left-ink,
                pencil=level((65, 284, 140, 288))-level((65, 277, 140, 280)))


def exercise(page):
    page.wait_for_function("jfPdfJsState.pages.get(0)?.status==='ready'")
    page.locator('#jfPdfSharpen').click()
    original, restored = canvases(page, 0)
    before, after = map(metrics, (original, restored))
    print('Gutter before/after', before, after)
    white, control = map(metrics, canvases(page, 1))
    print('White paper before/after', white['outer'], control['outer'])
    assert control['outer'] >= white['outer']-2 and control['gap'] < 3
    assert before['gap'] > 50 and after['gap'] < before['gap'] * .8
    assert after['gutter'] > before['gutter'] + 12 and after['outer'] >= before['outer']-3
    assert 4 <= after['warmth'] <= before['warmth']+2
    assert after['print_contrast'] >= before['print_contrast'] * .9
    assert after['pencil'] >= before['pencil'] * .7 > 12
    for point in [(514, 143), (442, 201)]:
        a, b = original.getpixel(point), restored.getpixel(point)
        assert max(abs(x-y) for x, y in zip(a, b)) <= 8, (point, a, b)
    print('PASS gutter, warm paper, pencil, print, red seal, pastel annotation and white control')
    amber, corrected = canvases(page, 2)

    def bleed(image):
        gray = image.convert('L')
        return (ImageStat.Stat(gray.crop((88, 351, 240, 353))).mean[0] -
                ImageStat.Stat(gray.crop((88, 359, 240, 361))).mean[0])

    print('Diffuse reverse-side contrast', bleed(amber), bleed(corrected))
    assert bleed(amber) > 8 and 0 < bleed(corrected) < bleed(amber)*.8
    r, _, b = corrected.getpixel((524, 352))
    assert 5 < r-b < 53
    for point in [(8, 346), (410, 430), (460, 430), (510, 430), (78, 600)]:
        a, b = amber.getpixel(point), corrected.getpixel(point)
        assert max(abs(x-y) for x, y in zip(a, b)) <= 6, (point, a, b)

    def highlighted_ink(image):
        gray = image.convert('L')
        return mean(gray.getpixel((x+6, 600))-gray.getpixel((x, 600)) for x in range(90, 230, 12))

    print('Ink under highlight', highlighted_ink(amber), highlighted_ink(corrected))
    assert highlighted_ink(corrected) > highlighted_ink(amber)*1.15
    print('PASS amber paper, reverse-side print, black border, gray diagram and yellow highlight')


def main():
    with tempfile.TemporaryDirectory(prefix='jf-architecture-test-paper-') as tmp, sync_playwright() as pw:
        root = Path(tmp)
        library = root / 'library'
        library.mkdir()
        pdf = library / 'paper.pdf'
        sheet(True).save(pdf, 'PDF', save_all=True, append_images=[sheet(False), yellowed()], quality=95)
        digest = sha(pdf)
        proc, port, log = launch(BUILD, library, root / 'home')
        try:
            browser = pw.chromium.launch(executable_path='/usr/bin/chromium', args=['--no-sandbox'])
            page = browser.new_page(viewport={'width': 1100, 'height': 800})
            page.goto(f'http://127.0.0.1:{port}/', wait_until='domcontentloaded')
            page.wait_for_function("!document.body.classList.contains('jfBooting')")
            page.locator('#studioRailToggle').click()
            page.locator('[data-media-kind=books]').click()
            page.locator('.jfBookTile').first.click()
            exercise(page)
            browser.close()
        finally:
            stop(proc, log)
        assert sha(pdf) == digest


if __name__ == '__main__':
    main()
