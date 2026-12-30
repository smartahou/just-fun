"""Manual video posters control tile geometry, including previously uploaded covers."""
import base64
import json
from contextlib import contextmanager
from pathlib import Path
import runpy
import shutil
from tempfile import TemporaryDirectory

from PIL import Image
from playwright.sync_api import sync_playwright, expect
from isolated import BUILD, launch, stop

fixture = runpy.run_path(str(Path(__file__).with_name('library-preference-divider-v7209.py')))['fixture']


@contextmanager
def session(browser, root, lib):
    proc, port, log = launch(root / 'app.js', lib, root / 'home', screenshots=True)
    try:
        page = browser.new_page(viewport={'width': 1440, 'height': 960})
        errors = []
        page.on('pageerror', lambda error: errors.append(str(error)))
        page.set_default_timeout(12000)
        page.goto(f'http://127.0.0.1:{port}/', wait_until='domcontentloaded')
        page.wait_for_function("""() => !document.body.classList.contains('jfBooting') &&
            allItems.filter(x => x.kind==='video' && x.duration && x.cover).length===4""", timeout=45000)
        page.evaluate("rememberMediaFolder('all');render()")
        yield page
        page.close()
        assert not errors, errors
    finally:
        stop(proc, log)


def check(page, key, ratio):
    tile = page.locator(f'#grid .jfCoverTile[data-key="{key}"]')
    expect(tile).to_have_count(1)
    expect(tile.locator('.badges')).to_contain_text('160×120')
    values = tile.evaluate("""async el=>{
        const img=el.querySelector('img.cover');
        await img.decode();
        const rect=img.getBoundingClientRect();
        return [img.naturalWidth/img.naturalHeight, rect.width/rect.height, el.dataset.orientation,
            el.offsetWidth, parseFloat(el.style.getPropertyValue('--jf-slot-w')), rect.height];
    }""")
    natural, shown, orientation, width, slot, height = values
    assert abs(natural-ratio) < .002 and abs(shown-ratio) < .002, (ratio, values)
    assert orientation == ('landscape' if ratio >= 1 else 'portrait'), values
    assert abs(slot-width) <= 1 and abs(slot-height*ratio) < 7, values
    return width


def upload(page, key, file):
    tile = page.locator(f'#grid .jfCoverTile[data-key="{key}"]')
    old = tile.locator('img.cover').get_attribute('src')
    tile.click(button='right')
    with page.expect_file_chooser() as choosing:
        page.locator('#unifiedContext [data-context-action=cover]').click()
    with page.expect_response('**/api/set-cover-image') as sent:
        choosing.value.set_files(file)
    assert sent.value.ok, sent.value.text()
    expect(tile.locator('img.cover')).not_to_have_attribute('src', old)


def main():
    with TemporaryDirectory(prefix='jf-architecture-test-cover-ratio-') as tmp, sync_playwright() as pw:
        root = Path(tmp)
        lib = root / 'library'
        fixture(root, lib)
        shutil.copyfile(BUILD, root / 'app.js')
        portrait, wide = root / 'portrait.png', root / 'wide.webp'
        Image.new('RGB', (900, 1600), 'teal').save(portrait)
        Image.new('RGB', (640, 320), 'orange').save(wide)
        rotated = Image.new('RGB', (720, 405), 'navy')
        exif = rotated.getexif()
        exif[274] = 6
        rotated.save(root / 'rotated.jpg', exif=exif)
        browser = pw.chromium.launch(headless=True, executable_path='/usr/bin/chromium', args=['--no-sandbox'])
        with session(browser, root, lib) as page:
            key, other, *rest = page.evaluate('currentRenderedItems.map(x=>x.key)')
            initial = check(page, key, 4/3)
            upload(page, key, portrait)
            narrow = check(page, key, 9/16)
            assert narrow < initial
            check(page, other, 4/3)
            upload(page, key, root / 'rotated.jpg')
            assert check(page, key, 9/16) == narrow
            upload(page, key, wide)
            assert check(page, key, 2) > narrow
            print('PASS default frame, portrait, EXIF, landscape replacement, original badges', initial, narrow)
            page.evaluate("() => load()")
            page.reload()
            page.wait_for_function("currentRenderedItems.length===4")
            check(page, key, 2)
            page.locator('#jfGlassToggle').click()
            page.set_viewport_size({'width': 390, 'height': 844})
            check(page, key, 2)
            page.set_viewport_size({'width': 1440, 'height': 960})
            page.evaluate("""key=>{
                const target=allItems.find(x=>x.key===key);
                const others=Array.from({length:2000},(_,i)=>({...target,key:'test'+i,cover:'',coverRatio:undefined}));
                currentRenderedItems=[{...target,rotation:90}, ...others];
                jfMountVideoWindow(currentRenderedItems);
            }""", key)
            check(page, key, 2)
            width, height = page.evaluate('''() => {
                const row=jfCoverVirtualState.rows[0];
                return [Number(row.entries[0].width), row.height-2];
            }''')
            print('Virtual slot', width, height)
            assert abs(width-2*height) < .01, (width, height)
            print('PASS reload, narrow glass, 2001 virtual items with independent video rotation')
            # Direct API uploads do not pass through the browser's JPEG canvas.
            for entry, file, mime in [(other, portrait, 'png'), (rest[0], wide, 'webp')]:
                url = 'data:image/'+mime+';base64,'+base64.b64encode(file.read_bytes()).decode()
                assert page.request.post(page.url+'api/set-cover-image', data={'key': entry, 'dataUrl': url}).ok

        # Model the previous on-disk format, where only coverManual and cover were saved.
        data_file = lib / '.douyin-nav-cache' / 'data.json'
        catalog = json.loads(data_file.read_text(encoding='utf-8'))
        for item in catalog['items']:
            if item['key'] in (key, other):
                assert item.pop('coverRatio') > 0
        data_file.write_text(json.dumps(catalog), encoding='utf-8')
        with session(browser, root, lib) as page:
            page.wait_for_function("allItems.filter(x=>x.coverRatio>0).length===3")
            check(page, key, 2)
            check(page, other, 9/16)
            check(page, rest[0], 2)
            result = page.request.post(page.url+'api/set-cover', data={'key': key, 'time': 1})
            assert result.ok, result.text()
            page.evaluate('() => load()')
            check(page, key, 4/3)
            print('PASS legacy JPEG/PNG, direct WebP, recaptured frame')
        records = {x['key']: x for x in json.loads(data_file.read_text(encoding='utf-8'))['items']}
        assert not records[key].get('coverManual') and not records[key].get('coverRatio')
        assert records[other]['coverRatio'] == 9/16
        missing = data_file.parent / 'assets' / records[other]['cover']
        assert missing.resolve().is_relative_to(lib.resolve())
        missing.unlink()
        with session(browser, root, lib) as page:
            page.wait_for_function('key=>allItems.some(x=>x.key===key && x.cover && !x.coverRatio)', arg=other)
            check(page, other, 4/3)
            check(page, rest[0], 2)
            print('PASS lost manual cover recovers automatically, remaining poster unchanged')
        browser.close()


if __name__ == '__main__':
    main()
