"""Real remote control over private HTTP. Both profiles use synthetic media only."""
from ipaddress import ip_address
import json
from pathlib import Path
import runpy
import subprocess
from tempfile import TemporaryDirectory
from urllib.parse import urlsplit

from PIL import Image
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
    expect(phone.locator('#jfRemotePad')).to_be_focused()
    assert phone.evaluate("document.querySelector('#jfRemotePad').scrollWidth<=innerWidth")


def swipe(phone, dx, dy):
    area = phone.locator('#jfRemoteTouch').bounding_box()
    x, y = area['x']+area['width']/2, area['y']+area['height']/2
    phone.mouse.move(x, y)
    phone.mouse.down()
    phone.mouse.move(x+dx, y+dy, steps=6)
    phone.mouse.up()


def vertical_drag(desktop, phone, dy, *, start='#jfRemoteTouch', paper=None, anchor=None):
    """Use touch input, including movement before releasing the finger."""
    cdp = phone.context.new_cdp_session(phone)
    box = phone.locator(start).bounding_box()
    x, y = box['x'] + box['width']/2, box['y'] + box['height']/2
    # PDF.js replaces earlier pages at the window boundary, so scrollTop
    # can change by several pages while the visible page stays in place.
    position = ('jfReadCenter.scrollTop' if anchor is None else
                f'-jfPdfJsPagePosition(jfPdfJsState.pages.get({anchor}))')
    before = desktop.evaluate(position)
    commands = []

    def record(request):
        if request.url.endswith('/api/relay/command'):
            commands.append(request.post_data_json['action'])

    def touch(kind, offset=0):
        points = [] if kind == 'touchEnd' else [dict(id=1, x=x, y=y+offset)]
        cdp.send('Input.dispatchTouchEvent', {'type': kind, 'touchPoints': points})

    def moved(fraction):
        desktop.wait_for_function(f"""([top, dir, min]) =>
            ({position} - top) * dir > jfReadCenter.clientHeight * min""",
                                  arg=[before, -1 if dy > 0 else 1, fraction], timeout=3000)

    phone.on('request', record)
    try:
        touch('touchStart')
        for n in range(1, 7):
            touch('touchMove', dy*n/6)
        if paper is None:
            moved(.15)
        touch('touchEnd')
        if paper is None:
            # Allow the final coalesced move to arrive. A tap, page jump or
            # duplicate click on release must not replace the partial scroll.
            moved(.24)
            assert desktop.evaluate(f'top=>Math.abs({position}-top)<jfReadCenter.clientHeight*.5', before)
            assert commands and set(commands) == {'scroll'}, commands
        else:
            desktop.wait_for_function('n=>jfDeskPageIndex===n && !jfDeskPaintFrame', arg=paper)
            assert commands == ['prev' if dy > 0 else 'next'], commands
        assert not phone.evaluate("document.activeElement.closest('.jfRemoteSurface') !== null")
    finally:
        phone.remove_listener('request', record)
        cdp.detach()


def switch_video(desktop, phone, key):
    # Observe mute at the actual call boundary. Checking it after metadata or
    # the next remote status event would miss a short burst of sound.
    desktop.evaluate("""()=>{
        const play=HTMLMediaElement.prototype.play;
        window.feedPlays=[];
        HTMLMediaElement.prototype.play=function(...args){
            if(this.matches('.feedVideo'))feedPlays.push([this.dataset.itemKey,this.muted]);
            return play.apply(this,args);
        };
    }""")
    swipe(phone, -90, 0)
    desktop.wait_for_function('k=>currentFeedKey!==k && getCurrentFeedVideo()?.readyState>=2', arg=key)
    second = desktop.evaluate('currentFeedKey')
    desktop.wait_for_function('k=>feedPlays.some(([id])=>id===k)', arg=second)
    plays = desktop.evaluate('feedPlays.filter(([id])=>id===currentFeedKey)')
    assert all(muted for _, muted in plays), plays
    phone.locator('#jfRemoteMute').tap()
    desktop.wait_for_function('!getCurrentFeedVideo().muted')
    desktop.evaluate('feedPlays.length=0')
    swipe(phone, 90, 0)
    desktop.wait_for_function('k=>currentFeedKey===k && getCurrentFeedVideo()?.readyState>=2', arg=key)
    desktop.wait_for_function('k=>feedPlays.some(([id])=>id===k)', arg=key)
    plays = desktop.evaluate('feedPlays.filter(([id])=>id===currentFeedKey)')
    assert all(not muted for _, muted in plays), plays
    print('PASS mute and unmute precede playback in both directions', flush=True)

    desktop.evaluate('getCurrentFeedVideo().requestFullscreen()')
    desktop.wait_for_function('!!fullscreenVideoElement()')
    previous_clip = desktop.evaluate("jfRemote.snapshot('video').clip")
    commands = []
    def record(request):
        if request.url.endswith('/api/relay/command'):
            commands.append(request.post_data_json['action'])
    phone.on('request', record)
    # The first tap is still waiting for a possible double-tap when the
    # user presses Next. It must not pause the newly selected clip.
    touch = phone.locator('#jfRemoteTouch')
    touch.tap()
    phone.locator('#jfRemoteNext').tap()
    desktop.wait_for_function('k=>currentFeedKey!==k && !nativeFullscreenSwitching', arg=key)
    actual = desktop.evaluate("""()=>[nativeFullscreenKey,fullscreenVideoElement().dataset.itemKey]""")
    assert actual == [second, second], actual
    expect(phone.locator('#jfRemoteTitle')).to_have_text(desktop.evaluate("jfRemote.snapshot('video').title"))
    # Deliver a previous clip's favorite after the switch, through the same
    # channel as the next live command. A stale gesture must not mark a new item.
    def delayed(route):
        data = route.request.post_data_json
        assert data['action'] == 'favorite' and data['clip'] != previous_clip
        route.continue_(post_data=json.dumps({**data, 'clip': previous_clip}))
    favorite = desktop.evaluate("jfRemote.snapshot('video').favorite")
    phone.route('**/api/relay/command', delayed, times=1)
    with phone.expect_response('**/api/relay/command') as result:
        phone.locator('#jfRemoteFavorite').tap()
    assert result.value.ok
    phone.locator('#jfRemoteMute').tap()
    desktop.wait_for_function('fullscreenVideoElement().muted')
    expect(phone.locator('#jfRemoteMute')).to_have_attribute('aria-pressed', 'true')
    assert desktop.evaluate("jfRemote.snapshot('video').favorite") == favorite
    print('PASS delayed favorite ignored on new fullscreen clip', flush=True)
    assert 'toggle' not in commands and 'next' in commands, commands
    touch.tap()
    desktop.wait_for_function('fullscreenVideoElement().paused')
    expect(touch).to_have_attribute('aria-label', '播放')
    desktop.evaluate('fullscreenVideoElement().playbackRate=1.75')
    expect(phone.locator('#jfRemoteRate')).to_have_text('1.75×')
    track = phone.locator('#jfRemoteSeek').bounding_box()
    phone.mouse.click(track['x'] + track['width']*.65, track['y'] + track['height']/2)
    desktop.wait_for_function("""()=>{const v=fullscreenVideoElement();
        return !v.seeking && Math.abs(v.currentTime/v.duration-.65)<.05}""")
    assert desktop.evaluate("""()=>{const v=fullscreenVideoElement(),desk=jfDeskItems.current();
        return desk.id===v.dataset.itemKey && desk.position.rate===v.playbackRate &&
            Math.abs(desk.position.time-v.currentTime)<.05}""")
    desktop.evaluate('document.exitFullscreen()')
    desktop.wait_for_function('!fullscreenVideoElement() && !nativeFullscreenKey')
    assert desktop.evaluate('getCurrentFeedVideo().muted')
    print('PASS native fullscreen source, controls, desk capture and no delayed tap', flush=True)

    # A second finger can press Previous during the long press. Keep the
    # first pointer down until the next clip has played past two heartbeats.
    touch.hover()
    phone.mouse.down()
    desktop.wait_for_function('getCurrentFeedVideo().playbackRate===2')
    phone.locator('#jfRemotePrev').evaluate('el=>el.click()')
    desktop.wait_for_function('k=>currentFeedKey===k && !getCurrentFeedVideo().paused', arg=key)
    start = desktop.evaluate('getCurrentFeedVideo().currentTime')
    desktop.wait_for_function('t=>Math.abs(getCurrentFeedVideo().currentTime-t)>.8', arg=start)
    assert desktop.evaluate('getCurrentFeedVideo().playbackRate===1')
    phone.mouse.up()
    phone.remove_listener('request', record)
    print('PASS switching cancels speed hold even before pointer release', flush=True)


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
    switch_video(desktop, phone, key)
    desktop.evaluate('getCurrentFeedVideo().playbackRate=1.5')
    touch.hover()
    phone.mouse.down()
    desktop.wait_for_function('getCurrentFeedVideo().playbackRate===2')
    desktop.locator('#jfRelayDisconnect').click()
    expect(desktop.locator('#feedOverlay')).to_be_focused()
    desktop.wait_for_function('getCurrentFeedVideo().playbackRate===1.5')
    expect(phone.locator('#jfRemotePad')).to_have_count(0)
    phone.mouse.up()
    desktop.keyboard.press('Escape')
    expect(desktop.locator('#feedOverlay.open')).to_have_count(0)
    cards.first.click()
    desktop.wait_for_function('getCurrentFeedVideo()?.readyState>=2')
    assert not desktop.evaluate('getCurrentFeedVideo().muted')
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
    expect(desktop.locator('#jfPdfPages')).to_be_focused()
    desktop.locator('#jfReadImmersive').press('Enter')
    desktop.wait_for_function("jfDeskImmersive && jfReader.classList.contains('immersive-hidden')")
    desktop.evaluate("jfPdfGestureZoom(1.55, 'wheel')")
    desktop.wait_for_function("""jfPdfPinchBaseZoom===null && jfReadCenter.scrollLeft>0 &&
        jfPdfJsState.pages.get(0)?.status==='ready'""")
    top, left, height = desktop.evaluate('[jfReadCenter.scrollTop, jfReadCenter.scrollLeft, jfReadCenter.clientHeight]')
    desktop.mouse.move(540, 360)
    desktop.mouse.wheel(0, 100)
    desktop.wait_for_function('top=>jfReadCenter.scrollTop>top+90', arg=top)

    def stable_viewport():
        # Let the desktop scroll event run before checking the immersive chrome.
        assert desktop.evaluate("""() => new Promise(resolve => requestAnimationFrame(() =>
            resolve([jfReadCenter.scrollLeft, jfReadCenter.clientHeight, jfReader.classList.contains('immersive-hidden')])
        ))""") == [left, height, True]
        expect(desktop.locator('#jfPdfPages')).to_be_focused()

    for dy, start in [(-80, '#jfRemoteTouch'), (80, '#jfRemoteNext')]:
        vertical_drag(desktop, phone, dy, start=start)
        stable_viewport()
        assert desktop.evaluate('jfDeskPdfZoom===1.55 && jfDeskChapter===0')
    print('PASS wheel and handset touch scroll an immersive zoomed PDF without jumping or stealing focus', flush=True)

    # Page nine entering the reading position shifts the ten-page PDF window.
    desktop.evaluate('jfPdfJsPage(7,true)')
    relay['pdf_page'](desktop, 7)
    desktop.evaluate('jfReadCenter.scrollTop+=jfPdfJsPagePosition(jfPdfJsState.pages.get(8))-420')
    desktop.wait_for_function("jfPdfJsState.pages.get(8)?.status==='ready' && !jfPdfJsState.raf")
    assert desktop.evaluate('jfDeskChapter===7 && jfPdfJsState.windowStart===0')
    vertical_drag(desktop, phone, -80, anchor=8)
    desktop.wait_for_function('jfDeskChapter===8 && jfPdfJsState.windowStart>0')
    expect(phone.locator('#jfRemotePage')).to_have_value('9')
    stable_viewport()
    print('PASS touch crossing the PDF window keeps the visible page anchored and syncs page nine', flush=True)
    # Jump away so that the final, shorter pages have to render from scratch.
    # Correcting the heights above the target must not reveal the toolbars.
    page = phone.locator('#jfRemotePage')
    for n in (1, 14):
        page.fill(str(n))
        page.press('Enter')
        relay['pdf_page'](desktop, n-1)
    desktop.wait_for_function("[11,12].every(i=>jfPdfJsState.pages.get(i)?.status==='ready')")
    stable_viewport()
    print('PASS late page-height corrections preserve the immersive viewport', flush=True)
    desktop.keyboard.press('Escape')
    desktop.wait_for_function('!jfDeskImmersive')
    desktop.evaluate('jfPdfJsPage(0,true)')
    relay['pdf_page'](desktop, 0)
    expect(phone.locator('#jfRemotePage')).to_have_value('1')
    phone.locator('#jfRemoteNext').tap()
    relay['pdf_page'](desktop, 1)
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
    expect(desktop.locator('#jfReadText')).to_be_focused()
    phone.locator('#jfRemoteNext').tap()
    desktop.wait_for_function('jfReadCenter.scrollTop>jfReadCenter.clientHeight*.8')
    phone.locator('#jfRemotePrev').tap()
    desktop.wait_for_function('jfReadCenter.scrollTop<2')
    vertical_drag(desktop, phone, -80)
    vertical_drag(desktop, phone, 80)
    desktop.locator('#jfReadPaged').click()
    desktop.wait_for_function('jfDeskPaged && jfDeskPages.length>4 && !jfDeskRestoring')
    phone.locator('#jfRemoteNext').tap()
    desktop.wait_for_function('jfDeskPageIndex>0')
    spread = desktop.evaluate('jfDeskPageIndex')
    phone.locator('#jfRemotePrev').tap()
    desktop.wait_for_function('jfDeskPageIndex===0')
    # Let the handset receive the desktop's change from continuous to paper.
    with desktop.expect_response('**/api/relay/status'):
        desktop.wait_for_function('!jfDeskPaintFrame')
    vertical_drag(desktop, phone, -80, paper=spread)
    vertical_drag(desktop, phone, 80, paper=0)
    print('PASS TXT follows the finger, paper moves by a single spread per vertical gesture', flush=True)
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
        # The shared nine-page fixture fits in one PDF window. Extend our isolated copy.
        scan = lib / 'scan.pdf'
        tail = [Image.new('L', (480, 600), 242) for _ in range(5)]
        tail[0].save(scan, append=True, save_all=True, append_images=tail[1:])
        originals[scan] = sha(scan)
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
