#!/usr/bin/env python3
"""Exercise the hidden logo gesture against a disposable photo library."""
from pathlib import Path
import tempfile

from PIL import Image
from playwright.sync_api import expect, sync_playwright
from isolated import BUILD, launch, stop


def main():
    with tempfile.TemporaryDirectory(prefix='jf-architecture-test-night-') as tmp, sync_playwright() as pw:
        root = Path(tmp)
        lib = root / 'library'
        lib.mkdir()
        for name in ('comet', 'moon'):
            Image.new('RGB', (80, 60), 'navy').save(lib / f'{name}.png')
        proc, port, log = launch(BUILD, lib, root / 'home')
        try:
            browser = pw.chromium.launch(executable_path='/usr/bin/chromium', args=['--no-sandbox'])
            page = browser.new_page(viewport={'width': 1280, 'height': 800})
            errors = []
            page.on('pageerror', lambda error: errors.append(str(error)))
            page.goto(f'http://127.0.0.1:{port}/', wait_until='domcontentloaded')
            page.wait_for_selector('body:not(.jfBooting)')
            logo = page.locator('.studioBrandLogoOnly')
            photos = page.locator('[data-media-kind="image"]')
            search = page.locator('#search')
            results = page.locator('#grid .pictureTile')
            night = page.locator('dialog#jfStarryNight')
            canvas = night.locator('canvas')
            page.locator('#studioRailToggle').click()
            photos.click()
            expect(results).to_have_count(2, timeout=20000)
            search.fill('comet')
            expect(results).to_have_count(1)

            logo.hover()
            page.mouse.down()
            page.wait_for_timeout(1350)  # User gesture duration, not a page readiness wait.
            page.mouse.up()
            expect(night).to_be_visible()
            expect(canvas).to_have_css('width', '1280px')
            expect(canvas).to_have_css('height', '800px')
            canvas.click()
            page.keyboard.press('Alt+1')
            expect(photos).to_have_attribute('aria-selected', 'true')
            page.keyboard.press('Escape')
            expect(night).to_have_count(0)
            expect(logo).to_be_focused()
            expect(search).to_have_value('comet')
            expect(results).to_have_count(1)
            print('PASS long press, modal keyboard isolation and filtered photo return')

            page.emulate_media(reduced_motion='reduce')
            page.keyboard.press('Shift+Enter')
            expect(night).to_be_visible()
            page.set_viewport_size({'width': 360, 'height': 760})
            expect(canvas).to_have_css('width', '360px')
            expect(canvas).to_have_css('height', '760px')
            expect(canvas).to_have_attribute('width', '360')

            # Reduced motion gives us a still frame. Compare rendered pixels
            # within this visit so changes of date, DPI and GPU are harmless.
            def picture():
                return canvas.evaluate('element => element.toDataURL()')

            sky = picture()
            for x, y in [(50, 80), (90, 120), (130, 80)]:
                canvas.click(position={'x': x, 'y': y})
            assert picture() != sky, 'drawing a constellation had no effect'
            canvas.click(position={'x': 50, 'y': 80})
            assert picture() == sky, 'tapping a star should clear the constellation'
            moon = night.locator('button[aria-label="轻触月亮"]')
            moon.click()
            assert picture() != sky, 'missing moon interaction'
            moon.click()
            assert picture() == sky, 'reduced-motion scene should return to the same sky'
            print('PASS constellation, clear and static moon interaction')
            night.locator('button[aria-label="关闭"]').click()
            expect(night).to_have_count(0)
            expect(photos).to_have_attribute('aria-selected', 'true')
            page.set_viewport_size({'width': 1280, 'height': 800})
            logo.click()
            expect(page.locator('[data-media-kind="video"]')).to_have_attribute('aria-selected', 'true')
            expect(night).to_have_count(0)
            assert not errors, errors
            print('PASS keyboard entry, reduced motion, narrow viewport, close button and normal home click')
            browser.close()
        finally:
            stop(proc, log)


if __name__ == '__main__':
    main()
