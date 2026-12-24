"""Pixel-aligned ground truth for PDF scan restoration, independent of system fonts."""
from base64 import b64encode, b64decode
from io import BytesIO
from itertools import groupby
from pathlib import Path
from random import Random
from statistics import median, mean
import tempfile

from PIL import Image, ImageDraw, ImageFilter, ImageFont
from playwright.sync_api import sync_playwright

from isolated import BUILD, launch, stop

ROWS = range(145, 290, 26)


def sheet():
    # Keep the actual antialiased raster as truth. Font versions may differ
    # between CI and Windows, so no hard-coded font outlines are assumed.
    mask = Image.new('L', (512, 320))
    draw = ImageDraw.Draw(mask)
    font = ImageFont.load_default(size=23)
    for y in (24, 80):
        draw.text((28, y), '128.08   182.80   3.14   0.01   128.08',
                  font=font, fill=255)
    for y in ROWS:
        # Faint hairline, decimal point and a darker close pair.
        draw.line((32, y, 220, y), fill=255)
        draw.rectangle((242, y, 243, y+1), fill=255)
        draw.line((280, y, 413, y), fill=255)
        draw.line((280, y+4, 413, y+4), fill=255)
    ink = mask.filter(ImageFilter.GaussianBlur(.88)).load()
    rng = Random(7220)
    page = Image.new('RGB', mask.size)
    pixels = []
    for y in range(mask.height):
        for x in range(mask.width):
            contrast = 26 if y < 70 else (32 if y >= 118 and x < 280 else 135)
            shade = round(ink[x, y] * contrast / 255 + rng.gauss(0, 2.3))
            pixels.append((228-shade, 216-shade, 185-shade))
    page.putdata(pixels)
    buf = BytesIO()
    page.save(buf, 'JPEG', quality=76)
    buf.seek(0)
    return mask, Image.open(buf).convert('RGB')


def restore(page, image):
    buf = BytesIO()
    image.save(buf, 'PNG')
    encoded = page.evaluate("""async data => {
        const image = new Image();
        image.src = 'data:image/png;base64,' + data;
        await image.decode();
        const bitmap = await createImageBitmap(image);
        const pixels = bitmap.width * bitmap.height;
        const source = '('+jfPdfScanWorker.toString()+')('+JSON.stringify(jfPdfScanModel)+')';
        const url = URL.createObjectURL(new Blob([source], {type:'text/javascript'}));
        const worker = new Worker(url);
        try {
            const result = await new Promise((resolve,reject) => {
                const fail = setTimeout(() => reject(new Error('Scan worker timeout')),30000);
                worker.onmessage = e => {clearTimeout(fail); resolve(e.data);};
                worker.onerror = e => reject(new Error(e.message));
                worker.postMessage({bitmap,pixels}, [bitmap]);
            });
            const c = document.createElement('canvas');
            c.width = result.width;
            c.height = result.height;
            c.getContext('2d').drawImage(result,0,0);
            result.close();
            return c.toDataURL().split(',')[1];
        } finally {
            worker.terminate();
            URL.revokeObjectURL(url);
        }
    }""", b64encode(buf.getvalue()).decode('ascii'))
    return Image.open(BytesIO(b64decode(encoded))).convert('RGB')


def check_pale_page(page):
    # On a sparse page without dark text, these weak marks are the only
    # foreground. No reverse-side print is present to justify erasing them.
    positions = ((32, 31), (269, 87), (145, 162), (45, 249), (282, 280))
    mask = Image.new('L', (448, 318))
    draw = ImageDraw.Draw(mask)
    for x, y in positions:
        draw.rectangle((x, y, x+10, y+12), outline=255)
        draw.line((x, y+6, x+10, y+6), fill=255)
        draw.line((x+18, y+5, x+30, y+5), fill=255)
        draw.line((x+24, y, x+24, y+12), fill=255)
        draw.line((x+18, y+12, x+30, y+12), fill=255)
        draw.rectangle((x+38, y+1, x+49, y+12), outline=255)
        draw.line((x+44, y, x+44, y+12), fill=255)
        draw.line((x+38, y+6, x+49, y+6), fill=255)
        for offset in (58, 63, 68):
            draw.line((x+offset, y, x+offset, y+12), fill=255)

    # The one-pixel glyphs approximate 70% ink coverage at a contrast of 50.
    samples = [('Thin glyphs', mask, 35)]
    fang = Path('C:/Windows/Fonts/simfang.ttf')
    if fang.exists():
        text = Image.new('L', mask.size)
        font = ImageFont.truetype(str(fang), 16)
        for xy in positions:
            ImageDraw.Draw(text).text(xy, '旧书小字 128 页', font=font, fill=255)
        samples.append(('FangSong 16px', text, 50))

    for label, truth, contrast in samples:
        rng = Random(7221)
        blurred = truth.filter(ImageFilter.GaussianBlur(1.12))
        levels = [round(contrast*v/255 + rng.gauss(0, 2)) for v in blurred.tobytes()]
        sheet = Image.new('RGB', truth.size)
        sheet.putdata([(234-d, 222-d, 199-d) for d in levels])
        buf = BytesIO()
        sheet.save(buf, 'JPEG', quality=69)
        buf.seek(0)
        source = Image.open(buf).convert('RGB')
        result = restore(page, source)

        def visibility(image):
            gray = image.convert('L')
            paper = median(gray.crop((410, 14, 440, 303)).tobytes())
            cores = [paper-v for v, ink in zip(gray.tobytes(), truth.tobytes()) if ink >= 120]
            return median(cores), mean(v >= 8 for v in cores)

        before, after = visibility(source), visibility(result)
        print(label, 'pale page ink, visible cores', before, after, flush=True)
        assert before[1] >= .80, 'The input must contain visible strokes'
        assert after[1] >= before[1] - .05, f'{label}: too many pale strokes disappeared'
        assert after[0] >= before[0] * .9, f'{label}: pale strokes became weaker'


def check_folio(page):
    # Keep an executable version of the pale folio from the reading preview.
    # SimSun is separate from both training fonts. Also run a portable control.
    fonts = [('Page 128', ImageFont.load_default(size=25))]
    song = Path('C:/Windows/Fonts/simsun.ttc')
    if song.exists():
        fonts.append(('第 128 页', ImageFont.truetype(str(song), 25)))
    for text, font in fonts:
        mask = Image.new('L', (512, 172))
        ImageDraw.Draw(mask).text((314, 49), text, font=font, fill=255)
        verso = Image.new('L', mask.size)
        for y in range(15, 150, 45):
            ImageDraw.Draw(verso).text((20, y), (text+'  ')*4, font=font, fill=255)
        recto = mask.filter(ImageFilter.GaussianBlur(.88))
        back = verso.transpose(Image.Transpose.FLIP_LEFT_RIGHT).filter(ImageFilter.GaussianBlur(1.65))
        random = Random(7220)
        sheet = Image.new('RGB', mask.size)
        levels = [round(random.gauss(0, 2.3) - (.17*a + .14*b))
                  for a, b in zip(recto.tobytes(), back.tobytes())]
        sheet.putdata([(235+d, 223+d, 192+d) for d in levels])
        buf = BytesIO()
        sheet.save(buf, 'JPEG', quality=76)
        source = Image.open(BytesIO(buf.getvalue())).convert('RGB')
        result = restore(page, source)

        def contrasts(image):
            gray = image.convert('L')
            bg = median(gray.crop((10, 5, 500, 15)).tobytes())
            fg = [bg-v for v, a in zip(gray.tobytes(), mask.tobytes()) if a >= 160]
            ghost = [bg-v for v, a in zip(gray.crop((20, 18, 270, 155)).tobytes(),
                                          back.crop((20, 18, 270, 155)).tobytes()) if a >= 45]
            return median(fg), mean(v >= 12 for v in fg), mean(ghost)

        before, after = contrasts(source), contrasts(result)
        print(text, 'ink, visible cores, reverse print', before, after)
        assert after[0] >= before[0]*1.5 and after[1] >= .95
        assert after[2] <= before[2], 'The reverse side was amplified'


def check_tile_seams(page):
    # The 160px shifts preserve the sampling phase. Only the distance to
    # the 256px tile boundary changes, including the four-tile intersection.
    target = Image.new('L', (112, 112), 255)
    draw = ImageDraw.Draw(target)
    draw.text((19, 10), '128.08', font=ImageFont.load_default(size=22), fill=86)
    draw.ellipse((23, 36, 89, 91), outline=117, width=2)
    draw.line((14, 56, 97, 56), fill=88)
    draw.line((56, 36, 56, 97), fill=139)
    draw.line((21, 85, 88, 40), fill=166)
    target = target.filter(ImageFilter.GaussianBlur(.75))
    sheet = Image.new('L', (391, 377), 255)
    locations = [(96, 96), (256, 96), (96, 256), (256, 256)]
    for x, y in locations:
        sheet.paste(target, (x-56, y-56))
    result = restore(page, sheet)
    assert result.size == sheet.size

    def region(x, y):
        return result.crop((x-48, y-48, x+48, y+48)).tobytes()

    reference = region(*locations[0])
    for x, y in locations[1:]:
        assert region(x, y) == reference, f'Inconsistent output across tile edge at {(x, y)}'
    print('PASS odd page size, identical strokes inside a tile and across both seams')


def measure(mask, image):
    assert mask.size == image.size
    tone = image.convert('L').load()
    truth = mask.load()
    paper = median(tone[x, y] for x in range(442, 495) for y in range(16, 302))

    # Only sample known foreground cores. A few very dark dots must not
    # compensate for erased stems in a glyph's mean contrast.
    def coverage(y0, cutoff):
        return mean(paper-tone[x, y] >= cutoff for y in range(y0, y0+34)
                    for x in range(24, 434) if truth[x, y] >= 150)

    lines = [[paper-tone[x, y] >= 10 for x in range(37, 215)] for y in ROWS]
    longest = max((len(list(run)) for line in lines for visible, run in groupby(line)
                   if not visible), default=0)
    dots = [paper-min(tone[x, j] for x in (242, 243) for j in (y, y+1)) for y in ROWS]
    # Both strokes must be present and the space must be clearly lighter
    # than either one, even if the brighter stroke is somewhat faded.
    gaps = [tone[x, y+2]-max(tone[x, y], tone[x, y+4])
            for x in range(285, 409) for y in ROWS]
    # Far enough from the true outline to exclude normal antialiasing.
    nearby = mask.filter(ImageFilter.MaxFilter(3)).load()
    filled = mean(paper-tone[x, y] >= 30 for y0 in (24, 80)
                  for y in range(y0+8, y0+22) for x in range(29, 390) if not nearby[x, y])
    specks = mean(paper-tone[x, y] >= 10 for x in range(442, 495) for y in range(16, 302))
    return dict(digits=coverage(24, 12), stronger=coverage(24, 20), body=coverage(80, 40),
                lines=mean(map(mean, lines)), longest=longest, dots=sum(d >= 10 for d in dots),
                gaps=mean(d >= 30 for d in gaps), filled=filled, specks=specks)


def check(mask, original, result):
    before, after = measure(mask, original), measure(mask, result)
    for label, scores in [('Scan', before), ('Restored', after)]:
        print(label, {k: round(v, 4) for k, v in scores.items()}, flush=True)
    # These visibility floors apply to this controlled stimulus, not to OCR.
    assert before['digits'] > .85 and before['lines'] > .95
    assert after['digits'] >= before['digits'] - .03, 'Faded numeral cores were lost'
    assert after['stronger'] >= before['stronger'] + .10, 'Faint numerals did not gain visibility'
    assert after['filled'] < .01, 'White space in and around the digits filled in'
    assert after['body'] > .98, 'Ordinary text was damaged'
    assert after['lines'] > .97 and after['longest'] <= 5, 'Hairline strokes were broken'
    assert after['dots'] >= len(ROWS)-1, 'Faint punctuation vanished'
    assert after['gaps'] > .98, 'Parallel strokes merged'
    assert after['specks'] < .001, 'Blank paper gained spurious marks'
    print('PASS pale numerals, ordinary text, stroke continuity, isolated dots, gaps and blank paper')


def main():
    mask, original = sheet()
    with tempfile.TemporaryDirectory(prefix='jf-architecture-test-pdf-ink-') as tmp, sync_playwright() as pw:
        root = Path(tmp)
        lib = root/'library'
        lib.mkdir()
        proc, port, log = launch(BUILD, lib, root/'home')
        try:
            browser = pw.chromium.launch(executable_path='/usr/bin/chromium', args=['--no-sandbox'])
            page = browser.new_page()
            page.goto(f'http://127.0.0.1:{port}/', wait_until='domcontentloaded')
            page.wait_for_function("!document.body.classList.contains('jfBooting')")
            check_tile_seams(page)
            check_folio(page)
            check_pale_page(page)
            result = restore(page, original)
            browser.close()
        finally:
            stop(proc, log)
    check(mask, original, result)


if __name__ == '__main__':
    main()
