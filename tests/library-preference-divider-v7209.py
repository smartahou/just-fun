#!/usr/bin/env python3
"""Exercise preference controls and automatic placement across real library scans."""
from contextlib import contextmanager
from pathlib import Path
import shutil
import subprocess
import tempfile
from urllib.parse import urljoin

from PIL import Image
from playwright.sync_api import expect, sync_playwright
from isolated import BUILD, launch, stop


def fixture(root, lib):
    lib.mkdir()
    for name, color in [('A', 'red'), ('B', 'blue')]:
        # Keep the stems distinct so the short clips stay videos, not Live Photos.
        Image.new('RGB', (80, 80), color).save(lib / f'photo-{name}.png')
        (lib / f'book-{name}.txt').write_text(name + '\n\n测试内容', encoding='utf-8')
    # Finish encoding outside the watched tree before publishing each clip.
    clip = root / 'fixture.mp4'
    subprocess.run(['ffmpeg', '-nostdin', '-loglevel', 'error', '-f', 'lavfi', '-i',
                    'testsrc2=size=160x120:rate=10:duration=2', '-c:v', 'libx264',
                    '-pix_fmt', 'yuv420p', str(clip)], check=True, timeout=35)
    for name in 'ABCD':
        shutil.copyfile(clip, lib / f'{name}.mp4')
    return clip


@contextmanager
def session(browser, root, lib, count):
    proc, port, log = launch(BUILD, lib, root / 'home')
    try:
        page = browser.new_page(viewport={'width': 1440, 'height': 960})
        errors = []
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.set_default_timeout(15000)
        page.goto(f'http://127.0.0.1:{port}/', wait_until='domcontentloaded')
        page.wait_for_function("""n=>!document.body.classList.contains('jfBooting') &&
            allItems.filter(x=>x.kind==='video' && x.duration>0).length===n &&
            allItems.filter(x=>x.kind==='image').length===2""", arg=count, timeout=45000)
        page.evaluate("rememberMediaFolder('all');render()")
        yield page
        page.close()
        assert not errors, errors
    finally:
        stop(proc, log)


def expect_order(cards, keys, attr='data-media-key'):
    expect(cards).to_have_count(len(keys), timeout=45000)
    for i, key in enumerate(keys):
        expect(cards.nth(i)).to_have_attribute(attr, key, timeout=15000)


def move_first_to_bottom(page, kind, selector, count):
    if kind != 'video':
        page.locator('#studioRailToggle').click()
        page.locator(f'[data-media-kind="{kind}"]').click()
        if kind == 'image':
            page.evaluate("rememberMediaFolder('all');render()")
    cards = page.locator(selector)
    attr = 'data-jf-book-rank' if kind == 'books' else 'data-media-key'
    expect(cards).to_have_count(count, timeout=15000)
    expect(cards.locator('[data-jf-pref-divider]')).to_have_count(count if kind == 'video' else 0)
    keys = cards.evaluate_all('(els,attr)=>els.map(el=>el.getAttribute(attr))', attr)
    cards.first.hover()
    cards.first.locator('[data-jf-pref-bottom]').click()
    expected = keys[1:] + keys[:1]
    expect_order(cards, expected, attr)
    print('PASS move to bottom', kind, flush=True)
    return expected


def check_flag(page, key):
    active = page.locator('#grid [data-jf-pref-divider][aria-pressed="true"]')
    expect(active).to_have_count(1 if key else 0, timeout=15000)
    if key:
        expect(page.locator(f'#grid [data-media-key="{key}"] [data-jf-pref-divider]')).to_have_attribute('aria-pressed', 'true')
    items = page.request.get(urljoin(page.url, '/api/data')).json()['items']
    assert [x['key'] for x in items if x.get('preferenceDivider')] == ([key] if key else [])


def toggle_flag(page, key, order, enabled=True):
    card = page.locator(f'#grid [data-media-key="{key}"]')
    card.hover()
    flag = card.locator('[data-jf-pref-divider]')
    expect(flag).to_have_attribute('aria-pressed', 'false' if enabled else 'true')
    flag.click()
    expect(flag).to_have_attribute('aria-pressed', 'true' if enabled else 'false', timeout=15000)
    check_flag(page, key if enabled else None)
    expect_order(page.locator('#grid [data-media-key]'), order)


def check_insert(page, name, previous, anchor):
    key = page.wait_for_function("""name=>allItems.find(x=>x.kind==='video' &&
        x.originalName===name && x.duration>0)?.key""", arg=name, timeout=45000).json_value()
    expected = previous.copy()
    expected.insert(previous.index(anchor) + 1, key)
    expect_order(page.locator('#grid [data-media-key]'), expected)
    check_flag(page, anchor)
    return expected


def main():
    with tempfile.TemporaryDirectory(prefix='jf-architecture-test-divider-') as tmp, sync_playwright() as pw:
        root = Path(tmp)
        lib = root / 'library'
        clip = fixture(root, lib)
        browser = pw.chromium.launch(executable_path='/usr/bin/chromium', args=['--no-sandbox'])
        with session(browser, root, lib, 4) as page:
            order = move_first_to_bottom(page, 'video', '#grid [data-media-key]', 4)
            first, middle = order[:2]
            toggle_flag(page, middle, order)
            page.locator('#sortMtimeBtn').click()
            expect(page.locator('#grid [data-jf-rank-action]')).to_have_count(0)
            page.locator('#sortPreferenceBtn').click()
            check_flag(page, middle)
            shutil.copyfile(clip, lib / 'Z.mp4')
            order = check_insert(page, 'Z.mp4', order, middle)
            page.locator('#videoViewToggle').click()
            expect(page.locator('#grid .videoTextTile')).to_have_count(5)
            toggle_flag(page, first, order)
            print('PASS live import and moving the unique divider without reordering', flush=True)
            move_first_to_bottom(page, 'image', '#grid .pictureTile', 2)
            move_first_to_bottom(page, 'books', '#jfBooksGrid [data-jf-book-rank]', 2)
        shutil.copyfile(clip, lib / 'Y.mp4')
        with session(browser, root, lib, 6) as page:
            order = check_insert(page, 'Y.mp4', order, first)
            toggle_flag(page, first, order, enabled=False)
            shutil.copyfile(clip, lib / 'W.mp4')
            last = page.wait_for_function("""()=>allItems.find(x=>x.originalName==='W.mp4' &&
                x.duration>0 && !x.preference)?.key""", timeout=45000).json_value()
            order.append(last)
            page.reload(wait_until='domcontentloaded')
            expect_order(page.locator('#grid [data-media-key]'), order)
            check_flag(page, None)
            print('PASS restart, offline import, cancel and reload', flush=True)
        browser.close()


if __name__ == '__main__':
    main()
