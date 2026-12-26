"""Exercise real keyboard events in an isolated library, with no screen reader dependency."""
from pathlib import Path
from tempfile import TemporaryDirectory
import runpy
import wave

from PIL import Image
from playwright.sync_api import expect, sync_playwright

from isolated import ROOT, BUILD, launch, stop


def exercise(p):
    key, find = p.keyboard.press, p.locator
    toggle = find('#studioRailToggle')
    rail = find('#studioMediaRail')
    grid = find('#grid')

    def choose(kind):
        toggle.click()
        rail.locator('[data-media-kind=' + kind + ']').click()
        expect(toggle).to_have_attribute('aria-expanded', 'false')

    expect(grid.locator('.jfMediaOpen').first).to_be_visible()
    viewport = find('meta[name=viewport]').get_attribute('content')
    assert 'maximum-scale' not in viewport and 'user-scalable=no' not in viewport
    key('Tab')
    expect(find('#jfSkipContent')).to_be_focused()
    key('Enter')
    expect(grid.locator('.jfMediaOpen').first).to_be_focused()
    key('Control+k')
    expect(find('#search')).to_be_focused()
    key('/')
    expect(find('#search')).to_have_value('/')
    find('#search').fill('')
    toggle.focus()
    key('Enter')
    video = rail.get_by_role('tab', name='视频')
    expect(video).to_be_focused()
    key('End')
    expect(rail.locator('[data-media-kind=notes]')).to_be_focused()
    key('ArrowUp')
    expect(rail.locator('[data-media-kind=books]')).to_be_focused()
    expect(video).to_have_attribute('aria-selected', 'true')
    key('Enter')
    expect(find('#jfBooksWorkspace')).to_be_visible()
    expect(toggle).to_be_focused()
    key('Control+k')
    expect(find('#jfBooksSearch')).to_be_focused()
    print('PASS skip link, search while typing, manual rail activation and book search')

    choose('video')
    toggle.press('ArrowUp')
    expect(video).to_be_focused()
    find('#clipShelfTop').press('Enter')
    expect(find('#clipShelfClose')).to_be_focused()
    assert grid.evaluate('el => el.inert') and find('body>.studioHeader').evaluate('el => el.inert')
    for k in ('Shift+Tab', 'Tab'):
        key(k)
        assert find('#clipShelfBack').evaluate('el => el.contains(document.activeElement)')
    key('Escape')
    expect(find('#clipShelfTop')).to_be_focused()
    assert not grid.evaluate('el => el.inert')
    key('Escape')
    expect(toggle).to_be_focused()
    find('#jfManageTags').press('Enter')
    expect(find('dialog:modal')).to_be_visible()
    key('Escape')
    expect(find('#jfManageTags')).to_be_focused()
    print('PASS custom and native dialog containment and focus return')

    choose('image')
    name = grid.locator('.photoTileName').first
    expect(name).to_have_css('text-align', 'center')
    assert name.evaluate("el=>parseFloat(getComputedStyle(el).paddingLeft)>=38")
    grid.locator('img').first.click()
    expect(find('#assetView')).to_be_focused()
    expect(find('#photoFilmstrip [tabindex="0"]')).to_have_count(1)
    key('Equal')
    assert p.evaluate('photoViewerScale > 1')
    key('Shift+ArrowLeft')
    assert p.evaluate('photoViewerPanX !== 0')
    key('0')
    assert p.evaluate('photoViewerScale === 1')
    key('ArrowRight')
    expect(find('#photoFilmstrip [aria-current=true]')).to_have_attribute('data-film-index', '1')
    find('#photoMoreToggle').press('Enter')
    speed = find('#photoZoomSpeedRange')
    before = speed.input_value()
    speed.press('ArrowRight')
    assert speed.input_value() != before and p.evaluate('imageViewerIndex === 1')
    key('Escape')
    expect(find('#photoMoreToggle')).to_be_focused()
    key('Enter')
    find('#photoCropOpen').press('Enter')
    p.wait_for_function('document.getElementById("jfPhotoCropImage").naturalWidth > 0')
    expect(find('#jfPhotoCropCancelTop')).to_be_focused()
    key('Tab')
    expect(find('#jfPhotoCropBox')).to_be_focused()
    key('ArrowRight')
    key('Shift+ArrowUp')
    assert p.evaluate('jfCropRect.x>.1 && jfCropRect.h<.8 && imageViewerIndex===1')
    find('#jfPhotoCropLevel').press('ArrowRight')
    expect(find('#jfPhotoCropLevel')).to_have_attribute('aria-valuetext', '0.1 度')
    key('Escape')
    expect(find('#photoMoreToggle')).to_be_focused()
    key('Escape')
    expect(grid.locator('.pictureTile').first).to_be_focused()
    print('PASS photo name, keyboard pan, restore, thumbnail, ranges, crop and nested Escape')

    choose('audio')
    grid.locator('.audioFileTile').first.dblclick()
    dock = find('#audioDock')
    for button, menu in [('.audioSpeed', '.audioSpeedChoice.on'), ('.audioMute', '.audioVolume')]:
        trigger = dock.locator(button)
        trigger.press('Enter')
        expect(dock.locator(menu)).to_be_focused()
        expect(trigger).to_have_attribute('aria-expanded', 'true')
        if button == '.audioMute':
            key('ArrowLeft')
            expect(dock.locator(menu)).to_have_attribute('aria-valuetext', '99%')
        key('Escape')
        expect(trigger).to_be_focused()
        expect(trigger).to_have_attribute('aria-expanded', 'false')
    print('PASS audio speed and volume popup navigation')

    p.set_viewport_size({'width': 390, 'height': 780})
    p.emulate_media(forced_colors='active', reduced_motion='reduce')
    toggle.press('Enter')
    selected = rail.locator('[aria-selected=true]')
    expect(selected).to_be_focused()
    assert selected.evaluate("""el => {
        const s=getComputedStyle(el), bounds=el.getBoundingClientRect();
        return s.outlineStyle==='solid' && parseFloat(s.outlineWidth)>=2 &&
          parseFloat(s.transitionDuration)<.001 && bounds.left>=0 && bounds.right<=innerWidth;
    }""")
    key('Escape')
    expect(toggle).to_be_focused()
    print('PASS narrow window, forced color focus and reduced motion')


with TemporaryDirectory(prefix='jf-architecture-test-accessibility-') as tmp, sync_playwright() as pw:
    root = Path(tmp)
    lib = root / 'lib'
    runpy.run_path(str(ROOT / 'tests/relay-v7228.py'))['fixture'](lib)
    for name, color in [('晨光', '#876455'), ('海岸', '#176580')]:
        Image.new('RGB', (1600, 1200), color).save(lib / (name + '.jpg'))
    with wave.open(str(lib / '海浪.wav'), 'wb') as wav:
        wav.setparams((1, 2, 44100, 0, 'NONE', 'none'))
        wav.writeframes(b'\0' * (44100 * 2 * 30))
    proc, port, log = launch(BUILD, lib, root / 'home')
    try:
        browser = pw.chromium.launch(executable_path='/usr/bin/chromium', args=['--no-sandbox'])
        page = browser.new_page(viewport={'width': 1280, 'height': 800})
        page.set_default_timeout(8000)
        errors = []
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.goto('http://127.0.0.1:' + str(port) + '/')
        page.wait_for_function("!document.body.classList.contains('jfBooting')")
        exercise(page)
        assert not errors, errors
        browser.close()
    finally:
        stop(proc, log)
