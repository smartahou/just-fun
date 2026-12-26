"""Real remote control over private HTTP. Both profiles use synthetic media only."""
from ipaddress import ip_address
import json
from pathlib import Path
import runpy
import subprocess
from tempfile import TemporaryDirectory
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

from isolated import BUILD, launch, sha, stop


relay = runpy.run_path(str(Path(__file__).with_name('relay-v7228.py')))


def pair(desktop, phone, kind):
    if kind == 'Video':
        desktop.locator('#feedToolsToggle').click()
    desktop.locator('#jf' + kind + 'Relay').click()
    link = desktop.locator('#jfRelayLink[href]')
    expect(link).to_be_visible()
    transfer = link.get_attribute('href')
    with desktop.expect_response('**/api/relay/start') as response:
        desktop.locator('#jfRelayModeRemote').click()
    assert response.value.ok
    expect(desktop.locator('#jfRelayModeRemote')).to_have_attribute('aria-pressed', 'true')
    expect(link).to_be_visible()
    url = link.evaluate('a=>a.href')
    assert transfer != url
    assert url in [item['url'] for item in response.value.json()['links']]
    assert ip_address(urlsplit(url).hostname).is_private
    phone.goto(url, wait_until='domcontentloaded')
    expect(phone.locator('#jfRemotePad')).to_be_visible(timeout=12000)
    expect(phone.locator('#jfSurface, #jfSurfaceToggle')).to_have_count(0)
    expect(desktop.locator('#jfRelayDisconnect')).to_be_visible()
    expect(desktop.locator('#jfRelayDialog')).to_be_hidden()
    assert phone.evaluate("document.querySelector('#jfRemotePad').scrollWidth<=innerWidth")


def swipe(phone, dx, dy):
    area = phone.locator('#jfRemoteTouch').bounding_box()
    x, y = area['x']+area['width']/2, area['y']+area['height']/2
    phone.mouse.move(x, y)
    phone.mouse.down()
    phone.mouse.move(x+dx, y+dy, steps=6)
    phone.mouse.up()


def video(desktop, phone):
    cards = desktop.locator('#grid .jfCoverTile')
    expect(cards).to_have_count(2, timeout=15000)
    cards.first.click()
    desktop.wait_for_function('getCurrentFeedVideo()?.readyState>=2')
    desktop.evaluate("""()=>{const v=getCurrentFeedVideo();
        v.pause();v.currentTime=3;v.playbackRate=1.25;v.volume=.4;v.muted=false}""")
    key = desktop.evaluate('currentFeedKey')
    pair(desktop, phone, 'Video')
    touch = phone.locator('#jfRemoteTouch')
    touch.tap()
    desktop.wait_for_function('!getCurrentFeedVideo().paused')
    expect(touch).to_have_attribute('aria-label', '暂停')
    touch.tap()
    desktop.wait_for_function('getCurrentFeedVideo().paused')
    touch.dblclick()
    desktop.wait_for_function('getCurrentFeedItem().favorite===true')
    expect(phone.locator('#jfRemoteFavorite')).to_have_attribute('aria-pressed', 'true')
    assert desktop.evaluate('getCurrentFeedVideo().paused')
    swipe(phone, 0, -86)
    desktop.wait_for_function('getCurrentFeedVideo().volume>.5')
    phone.locator('#jfRemoteMute').tap()
    desktop.wait_for_function('getCurrentFeedVideo().muted')
    box = phone.locator('#jfRemoteSeek').bounding_box()
    phone.mouse.move(box['x']+40, box['y']+box['height']/2)
    phone.mouse.down()
    phone.mouse.move(box['x']+box['width']*.65, box['y']+box['height']/2, steps=4)
    phone.mouse.up()
    desktop.wait_for_function("""()=>{const v=getCurrentFeedVideo();
        return !v.seeking && Math.abs(v.currentTime/v.duration-.65)<.05}""")
    touch.hover()
    phone.mouse.down()
    desktop.wait_for_function('getCurrentFeedVideo().playbackRate===2')
    phone.mouse.up()
    desktop.wait_for_function('getCurrentFeedVideo().playbackRate===1.25')
    # Simulate a radio drop mid-hold: no release command reaches the desktop.
    phone.mouse.down()
    desktop.wait_for_function('getCurrentFeedVideo().playbackRate===2')
    phone.context.set_offline(True)
    try:
        desktop.wait_for_function('getCurrentFeedVideo().playbackRate===1.25', timeout=4000)
        phone.mouse.up()
    finally:
        phone.context.set_offline(False)
    print('PASS remote play, pause, double-tap favorite, volume, mute, seek and temporary speed', flush=True)
    swipe(phone, -90, 0)
    desktop.wait_for_function('k=>currentFeedKey!==k && getCurrentFeedVideo()?.readyState>=2', arg=key)
    swipe(phone, 90, 0)
    desktop.wait_for_function('k=>currentFeedKey===k && getCurrentFeedVideo()?.readyState>=2', arg=key)
    desktop.evaluate('getCurrentFeedVideo().playbackRate=1.5')
    touch.hover()
    phone.mouse.down()
    desktop.wait_for_function('getCurrentFeedVideo().playbackRate===2')
    desktop.locator('#jfRelayDisconnect').click()
    desktop.wait_for_function('getCurrentFeedVideo().playbackRate===1.5')
    expect(phone.locator('#jfRemotePad')).to_have_count(0)
    phone.mouse.up()
    desktop.keyboard.press('Escape')
    expect(desktop.locator('#feedOverlay.open')).to_have_count(0)
    print('PASS bidirectional swipe and disconnect during hold restores original speed', flush=True)


def book(desktop, phone):
    desktop.locator('#studioRailToggle').click()
    desktop.locator('[data-media-kind=books]').click()
    desktop.locator('.jfBookTile[title="scan.pdf"]').click()
    relay['pdf_page'](desktop, 0)
    phone.set_viewport_size({'width': 320, 'height': 568})
    pair(desktop, phone, 'Book')
    phone.locator('#jfRemoteNext').tap()
    relay['pdf_page'](desktop, 1)
    page = phone.locator('#jfRemotePage')
    expect(page).to_have_value('2')
    page.fill('6')
    page.press('Enter')
    relay['pdf_page'](desktop, 5)
    swipe(phone, 85, 0)
    relay['pdf_page'](desktop, 4)
    desktop.evaluate('jfPdfJsPage(2,true)')
    expect(page).to_have_value('3')
    phone.locator('#jfRemoteStop').tap()
    expect(desktop.locator('#jfRelayDisconnect')).to_be_hidden()
    relay['pdf_page'](desktop, 2)
    print('PASS PDF turns, numeric jump, desktop sync and handset disconnect', flush=True)

    desktop.locator('#jfReadBack').click()
    desktop.locator('.jfBookTile[title="prose.txt"]').click()
    desktop.wait_for_function("""()=>!!jfRelayBookPosition() &&
        jfReadCenter.scrollHeight>jfReadCenter.clientHeight*2""")
    pair(desktop, phone, 'Book')
    phone.locator('#jfRemoteNext').tap()
    desktop.wait_for_function('jfReadCenter.scrollTop>jfReadCenter.clientHeight*.8')
    phone.locator('#jfRemotePrev').tap()
    desktop.wait_for_function('jfReadCenter.scrollTop<2')
    desktop.locator('#jfReadPaged').click()
    desktop.wait_for_function('jfDeskPaged && jfDeskPages.length>4 && !jfDeskRestoring')
    phone.locator('#jfRemoteNext').tap()
    desktop.wait_for_function('jfDeskPageIndex>0')
    phone.locator('#jfRemotePrev').tap()
    desktop.wait_for_function('jfDeskPageIndex===0')
    desktop.locator('#jfBookSurface').click()
    expect(desktop.locator('#jfSurface')).to_be_visible()
    expect(phone.locator('#jfRemotePad')).to_have_count(0)
    expect(desktop.locator('#jfRelayDisconnect')).to_be_hidden()
    desktop.locator('#jfSurfaceClose').click()
    print('PASS TXT viewport, paper spread forward/back and disconnect on opening desk', flush=True)


def main():
    interfaces = subprocess.check_output(['node', '-e', """
        console.log(JSON.stringify(Object.values(require('os').networkInterfaces()).flat()
          .filter(x=>x.family==='IPv4' && !x.internal).map(x=>x.address)))
    """])
    if not any(ip_address(a).is_private for a in json.loads(interfaces)):
        print('SKIP real remote requires a private IPv4 interface')
        return
    with TemporaryDirectory(prefix='jf-architecture-test-remote-') as tmp, sync_playwright() as pw:
        root = Path(tmp)
        lib = root / 'library'
        originals = relay['fixture'](lib)
        other = lib / 'second.webm'
        subprocess.run(['ffmpeg', '-nostdin', '-loglevel', 'error', '-f', 'lavfi', '-i',
                        'color=c=teal:size=160x120:rate=8:duration=22', '-c:v', 'libvpx',
                        '-deadline', 'realtime', str(other)], check=True, timeout=30)
        originals[other] = sha(other)
        proc, port, log = launch(BUILD, lib, root / 'home')
        try:
            browser = pw.chromium.launch(executable_path='/usr/bin/chromium',
                                         args=['--no-sandbox', '--no-proxy-server'])
            desktop = browser.new_page(viewport={'width': 1400, 'height': 900})
            phone = browser.new_page(viewport={'width': 390, 'height': 844}, has_touch=True)
            errors = []
            for page in (desktop, phone):
                page.set_default_timeout(9000)
                page.on('pageerror', lambda e: errors.append(str(e)))
            desktop.goto(f'http://127.0.0.1:{port}/', wait_until='domcontentloaded')
            desktop.wait_for_function("!document.body.classList.contains('jfBooting')")
            video(desktop, phone)
            book(desktop, phone)
            browser.close()
            assert not errors, errors
            assert all(sha(p) == digest for p, digest in originals.items())
        finally:
            stop(proc, log)


if __name__ == '__main__':
    main()
