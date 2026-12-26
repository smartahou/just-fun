"""Offline scan restoration against a synthetic, low-contrast PDF in Chromium."""
from io import BytesIO
from pathlib import Path
from random import Random
from statistics import mean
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

    # A stack of thin strokes, faint decimal points and mottled paper.
    # Draw the geometry directly so Linux CI needs no Chinese fonts.
    detail = Image.new('L', scan.size, 232)
    ink = ImageDraw.Draw(detail)
    rng = Random(7218)
    for y in range(48, 224, 16):
        for x in range(64, 256, 24):
            ink.rectangle((x, y, x+18, y+8), outline=110)
            ink.line((x, y+4, x+18, y+4), fill=110)
            ink.rectangle((x+8, y+11, x+9, y+12), fill=155)
    detail = detail.filter(ImageFilter.GaussianBlur(.85))
    ink = ImageDraw.Draw(detail)
    # One untouched pixel separates each pair of one-pixel strokes.
    for y in range(66, 210, 16):
        for dy in (0, 2):
            ink.line((560, y+dy, 735, y+dy), fill=110)
    for y in range(48, 224, 2):
        for x in range(320, 512, 2):
            ink.rectangle((x, y, x+1, y+1), fill=rng.randrange(220, 245))
    scan.save(path, 'PDF', save_all=True, append_images=[scan, color, detail], quality=68)


def detail_metrics(page):
    box = page.locator('.jfPdfVirtualPage[data-pdf-index="3"]').bounding_box()
    clip = dict(x=box['x'], y=box['y'], width=box['width'], height=box['width']*.32)
    image = Image.open(BytesIO(page.screenshot(clip=clip))).convert('L')
    scale = box['width']/800

    def patch(x, y, w, h):
        return image.crop(tuple(round(v*scale) for v in (x, y, x+w, y+h)))

    # Sample the middle of the narrow gap and the darkest ink on either side.
    contrasts, points, close = [], [], []
    for y in range(64, 208, 16):
        fine = patch(564, y+1, 160, 5)
        profile = list(fine.resize((1, fine.height), Image.Resampling.BOX).tobytes())
        mid = len(profile)//2
        close.append(profile[mid] - (min(profile[:mid])+min(profile[mid+1:]))/2)
        strip = patch(68, y+3, 180, 3)
        line = strip.resize((1, strip.height), Image.Resampling.BOX).getextrema()[0]
        space = ImageStat.Stat(patch(68, y+2, 180, 1)).mean[0]
        contrasts.append(space-line)
        for x in range(64, 256, 24):
            paper = ImageStat.Stat(patch(x+14, y+11, 4, 2)).mean[0]
            points.append(paper-patch(x+7, y+10, 4, 4).getextrema()[0])
    noise = ImageStat.Stat(patch(332, 60, 168, 148)).stddev[0]
    return mean(contrasts), mean(points), mean(close), noise


def check_native_pixels(page):
    # Remove browser resampling from the equation for single-pixel features.
    scores = page.evaluate("""async()=>{
        const c=new OffscreenCanvas(160,160), ctx=c.getContext('2d');
        ctx.fillStyle='white';ctx.fillRect(0,0,160,160);
        ctx.fillStyle='black';ctx.fillRect(24,24,8,96);
        ctx.fillStyle='#999';ctx.fillRect(32,24,1,96);
        ctx.fillStyle='#d62030';ctx.fillRect(100,24,24,96);
        for(let x=50;x<80;x++){
            const falloff=center=>Math.exp(-.5*((x-center)/.75)**2);
            const v=Math.round(232-82*(falloff(64)+falloff(66)));
            ctx.fillStyle='rgb('+v+','+v+','+v+')';ctx.fillRect(x,24,1,96);
        }
        function measure(){
            const a=ctx.getImageData(0,60,160,1).data;
            return {gap:a[65*4]-(a[64*4]+a[66*4])/2,edge:a[32*4],
                    stamp:Array.from(a.slice(103*4,103*4+3))};
        }
        const before=measure();
        const source='('+jfPdfScanWorker.toString()+')('+JSON.stringify(jfPdfScanModel)+')';
        const url=URL.createObjectURL(new Blob([source],{type:'text/javascript'}));
        const worker=new Worker(url);
        try{
            const bitmap=c.transferToImageBitmap();
            const result=await new Promise((resolve,reject)=>{
                worker.onmessage=e=>resolve(e.data);
                worker.onerror=e=>reject(new Error(e.message));
                worker.postMessage({bitmap,pixels:160*160},[bitmap]);
            });
            ctx.drawImage(result,0,0);result.close();
            return [before,measure()];
        }finally{worker.terminate();URL.revokeObjectURL(url);}
    }""")
    before, after = scores
    print('Native pixels', before, after)
    assert after['gap'] >= before['gap'] > 0
    assert after['edge'] == before['edge'] and after['stamp'] == before['stamp']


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
    # Record the actual preview at the hand-off to the enhancement worker.
    page.evaluate("""()=>{
        const create=window.createImageBitmap;
        window.createImageBitmap=(src,...args)=>{
            if(src===jfPdfJsState.pages.get(0)?.canvas){
                window.scanPreviewFilter=getComputedStyle(src).filter;
                window.createImageBitmap=create;
            }
            return create(src,...args);
        };
    }""")
    button.click()
    view = first.locator('canvas.jfPdfScanResult')
    expect(view).to_be_visible(timeout=20000)
    assert page.evaluate('window.scanPreviewFilter') == 'none'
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

    page.evaluate('jfPdfJsPage(3)')
    page.wait_for_function('!!jfPdfJsState.pages.get(3)?.scanCanvas')
    enhanced_scores = detail_metrics(page)
    button.click()
    page.wait_for_function("jfPdfJsState.pages.get(3)?.status==='ready'")
    raw_scores = detail_metrics(page)
    print('Strokes, dots, 1px gap, paper noise', raw_scores, enhanced_scores)
    strokes, dots, gap, noise = raw_scores
    assert enhanced_scores[0] >= strokes * 1.35
    assert enhanced_scores[1] >= dots * 1.25
    assert gap > 20 and enhanced_scores[2] >= gap * .95
    assert enhanced_scores[3] <= noise
    print('PASS small print, decimal points, hairline separation and paper noise')
    button.click()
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
    # overflow:hidden still permits scripted scrollLeft changes. Exercise the
    # actual wheel over the zoomed scan and check that both edges are reachable.
    frame = page.locator('#jfReadCenter').bounding_box()
    page.mouse.move(frame['x'] + frame['width']/2, frame['y'] + frame['height']/2)
    width = page.evaluate('jfReadCenter.scrollWidth')
    page.mouse.wheel(width, 0)
    page.wait_for_function('jfReadCenter.scrollLeft + jfReadCenter.clientWidth >= jfReadCenter.scrollWidth - 1')
    page.mouse.wheel(-width, 0)
    page.wait_for_function('jfReadCenter.scrollLeft <= 1')
    touch = first.locator('.jfPdfTextLayer').evaluate('el => getComputedStyle(el).touchAction')
    assert touch in ('auto', 'manipulation') or {'pan-x', 'pan-y'} <= set(touch.split()), touch
    print('PASS zoomed scan horizontal wheel in both directions and touch panning style')
    button.click()
    expect(page.locator('.jfPdfScanResult')).to_have_count(0)
    expect(button).to_have_attribute('aria-pressed', 'false')
    print('PASS page change, color skip, narrow fit, proportional zoom and restore')

    # A browser can allow a Worker but reject its WebAssembly module.
    page.evaluate("""()=>{
        window.savedScanKernel=jfPdfScanModel.kernel;
        jfPdfScanModel.kernel='AA==';
    }""")
    page.wait_for_function("jfDeskChapter===0 && jfPdfJsState.pages.get(0)?.status==='ready'")
    button.click()
    page.wait_for_function("""()=>{const r=jfPdfJsState.pages.get(0);
        return r.scanPixels===0 && !r.scanCanvas && r.canvas.isConnected &&
               getComputedStyle(r.canvas).filter.includes('jfPdfSharpenStrong')}""")
    button.click()
    page.evaluate("""()=>{
        jfPdfScanModel.kernel=window.savedScanKernel;
        delete window.savedScanKernel;
    }""")
    page.wait_for_function("jfDeskChapter===0 && jfPdfJsState.pages.get(0)?.status==='ready'")
    print('PASS fallback when the scan kernel cannot compile')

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
    check_native_pixels(page)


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
