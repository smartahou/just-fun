"""A glass lens must refract the rim without displacing the entire search field."""
from io import BytesIO
import os
from pathlib import Path
from tempfile import TemporaryDirectory

from PIL import Image
from playwright.sync_api import expect, sync_playwright

from isolated import BUILD, launch, stop


def check_optics(page):
    search = page.locator('.studioSearchWrap')
    # The artwork under the search bar should be the sole source of colour.
    page.add_style_tag(content="""
      html[data-jf-glass] body::before {
        background: repeating-linear-gradient(112deg,#fff 0 11px,#000 11px 22px)!important;
      }
      html[data-jf-glass] body>.studioHeader::before { content:none!important }
      html[data-jf-glass] body>.studioHeader .studioSearchWrap {
        background:transparent!important;box-shadow:none!important;
      }
      .studioSearchWrap::after,.studioSearchWrap>* { visibility:hidden!important }
    """)
    for width in [1440, 1220]:
        page.set_viewport_size(dict(width=width, height=820))
        page.wait_for_function(r"""()=>{
          const el=document.querySelector('.studioSearchWrap');
          const id=el.style.getPropertyValue('--jf-lens').match(/#jfLens\d+/);
          const lens=id&&document.querySelector(id[0]);
          return lens && lens.querySelectorAll('feDisplacementMap').length===2 &&
                 +lens.firstElementChild.getAttribute('width')===el.offsetWidth;
        }""")

        def pixels():
            im = Image.open(BytesIO(search.screenshot(animations='disabled'))).convert('RGB')
            return im.crop((60, 0, im.width - 60, im.height))

        lens = pixels()
        no_lens = page.add_style_tag(content='.studioSearchWrap{--jf-lens:brightness(1)!important}')
        plain = pixels()
        no_lens.evaluate('style=>style.remove()')
        w, h = lens.size

        def changes(y):
            count = 0
            for x in range(w):
                a, b = lens.getpixel((x, y)), plain.getpixel((x, y))
                if max(abs(i - j) for i, j in zip(a, b)) > 15:
                    count += 1
            return count

        middle, rim = changes(h // 2), changes(2)
        assert middle < w * .12 and rim > w * .20, (w, middle, rim)
        # The neutral test chart acquires colour only where the rays diverge.
        assert any(abs(lens.getpixel((x, 2))[0] - lens.getpixel((x, 2))[2]) > 12 for x in range(w))
        print('PASS prism edge, neutral centre', width, w, middle, rim)


def main():
    with TemporaryDirectory(prefix='jf-architecture-test-prism-') as td, sync_playwright() as pw:
        root = Path(td)
        library = root / 'library'
        library.mkdir()
        (library / 'fixture.txt').write_text('测试', encoding='utf-8')
        proc, port, log = launch(BUILD, library, root / 'home')
        try:
            with pw.chromium.launch(executable_path=os.getenv('CHROMIUM', '/usr/bin/chromium'),
                                    args=['--no-sandbox']) as browser:
                page = browser.new_page(reduced_motion='reduce')
                page.goto(f'http://127.0.0.1:{port}/', wait_until='domcontentloaded')
                page.wait_for_function("!document.body.classList.contains('jfBooting')")
                page.locator('#jfGlassToggle').click()
                check_optics(page)
                page.locator('#jfGlassToggle').click()
                expect(page.locator('filter[id^=jfLens]')).to_have_count(0)
        finally:
            stop(proc, log)


if __name__ == '__main__':
    main()
