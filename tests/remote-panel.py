"""Isolated phone layout and press/drag boundaries. No LAN interface required."""
from pathlib import Path
from tempfile import TemporaryDirectory

from playwright.sync_api import expect, sync_playwright

from isolated import BUILD, launch, stop


def mount(page, mode):
    page.evaluate("""mode=>{
        document.documentElement.classList.add('jfRelayReceiver');
        window.commands=[];
        window.sample={mode,title:'很长的标题和封面 VeryLongClipName0'.repeat(7),clip:1,
            time:121,duration:321,progress:.38,rate:1.75,muted:false,volume:.46,
            paused:false,favorite:false,page:12,pages:1340};
        jfRemote.mount(mode==='video'?'video':'book',sample,
            (action,value,clip)=>{commands.push([action,value,clip]);return window.pendingCommand;},()=>{});
    }""", mode)


def exercise(page):
    for mode in ('flow', 'pdf', 'video'):
        mount(page, mode)
        expect(page.locator('#jfRemotePad')).to_have_role('main')
        expect(page.locator('#jfRemotePad')).to_be_focused()
        if mode == 'pdf':
            expect(page.locator('#jfRemoteSeek')).to_have_attribute('aria-valuetext', '第 12 页，共 1340 页')
        elif mode == 'video':
            expect(page.locator('#jfRemoteSeek')).to_have_attribute('aria-valuetext', '2:01，共 5:21')
            expect(page.locator('#jfRemoteVolume')).to_have_attribute('aria-valuetext', '46%')
        for w, h in [(390, 844), (320, 480), (568, 260), (844, 390), (820, 1180), (1024, 768)]:
            page.set_viewport_size({'width': w, 'height': h})
            page.wait_for_function('w=>window.innerWidth===w', arg=w)
            overflow = page.locator('#jfRemotePad').evaluate("""pad=>{
                const outside=[...pad.querySelectorAll('button,input,.jfRemoteOrb')].filter(el=>{
                    const r=el.getBoundingClientRect();
                    return r.width&&(r.left<0||r.right>innerWidth+.5||r.bottom>innerHeight+.5||r.top<0);
                }).map(el=>el.id||el.className);
                if(pad.scrollWidth>innerWidth||pad.scrollHeight>innerHeight)outside.push('panel');
                return outside;
            }""")
            assert not overflow, (mode, w, h, overflow)
    print('PASS long titles fit three control layouts in six phone and tablet sizes', flush=True)
    page.set_viewport_size({'width': 390, 'height': 844})
    touch = page.locator('#jfRemoteTouch')
    touch.hover()
    page.mouse.click(195, 340)
    page.mouse.down()
    page.wait_for_function("commands.some(([name])=>name==='boost')")
    page.mouse.up()
    actions = page.evaluate('commands.splice(0)')
    assert actions[0] == ['boost', True, 1] and actions[-1] == ['boost', False, 1], actions
    assert all(c[0] == 'boost' for c in actions), actions
    # The second press starts inside the double-tap window, but ends after it.
    page.mouse.click(195, 340)
    page.mouse.down()
    page.wait_for_timeout(290)
    page.mouse.up()
    page.wait_for_timeout(310)
    assert page.evaluate('commands.splice(0)') == [['favorite', None, 1]]
    print('PASS tap followed by hold or slower second release never toggles playback', flush=True)

    track = page.locator('#jfRemoteSeek')
    box = track.bounding_box()
    y = box['y'] + box['height']/2
    page.mouse.move(box['x'] + box['width']*.38, y)
    page.mouse.down()
    page.mouse.move(box['x'] + box['width']*.9, y)
    # Same display name, different video. Continue dragging after the switch.
    page.evaluate("jfRemote.update({...sample,clip:2,time:5,duration:125,progress:.04})")
    page.mouse.move(box['x'] + box['width']*.85, y)
    page.mouse.up()
    expect(page.locator('#jfRemoteCurrent')).to_have_text('0:05')
    assert page.evaluate('commands.length') == 0
    page.mouse.click(box['x'] + box['width']/2, y)
    actions = page.evaluate('commands.splice(0)')
    assert len(actions) == 1 and actions[0][0] == 'seek' and actions[0][2] == 2, actions
    assert abs(actions[0][1] - 62.5) < 1
    print('PASS old seek discarded, new seek scoped to the current clip even for equal titles', flush=True)

    page.evaluate("()=>{jfRemote.cancel();document.getElementById('jfRelaySync').hidden=false}")
    # A late system cancellation repaints the slider. Only a fresh state
    # from the desktop can make this pad responsive again.
    track.dispatch_event('pointercancel')
    assert page.locator('.jfRemoteSurface').evaluate('el=>el.inert')
    retry = page.locator('#jfRelaySync')
    expect(retry).to_be_visible()
    assert retry.evaluate("""el=>{
        const r=el.getBoundingClientRect(),head=el.closest('.jfRemoteHead');
        return r.right<=head.querySelector('strong').getBoundingClientRect().left&&
            el.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2))&&
            getComputedStyle(el.parentElement,'::after').visibility==='hidden';
    }""")
    page.mouse.move(195, 340)
    page.mouse.down()
    page.evaluate("()=>{document.getElementById('jfRelaySync').hidden=true;jfRemote.update(sample)}")
    page.wait_for_timeout(500)
    page.mouse.up()
    assert page.evaluate('commands.length') == 0
    mount(page, 'pdf')
    track.press('ArrowRight')
    assert page.evaluate('commands.splice(0)') == [['page', 13, None]]
    # Deliberately collect several fast pointer events in one network sample.
    area = page.locator('#jfRemoteTouch')
    box = area.bounding_box()
    x, y = box['x'] + box['width']/2, box['y'] + box['height']/2
    page.mouse.move(x, y)
    page.mouse.down()
    page.mouse.move(x + 4, y - 90, steps=16)
    page.wait_for_function("commands.some(([name])=>name==='scroll')")
    assert not area.evaluate("el=>el===document.activeElement")
    assert area.locator('.jfRemoteOrb').evaluate("el=>['none','1'].includes(getComputedStyle(el).scale)")
    page.mouse.up()
    page.wait_for_timeout(110)
    motion = page.evaluate('commands.splice(0)')
    assert all(name == 'scroll' and distance > 0 for name, distance, _ in motion), motion
    assert abs(sum(c[1] for c in motion) * box['height'] * .75 - 90) < 2, motion
    page.mouse.click(x, y)
    assert page.evaluate('commands.splice(0)') == [['next', None, None]]
    area.press('Enter')
    assert page.evaluate('commands.splice(0)') == [['next', None, None]]
    # The previous-page arrow is disabled on page one. A tap stays inert,
    # but starting a vertical drag here must still work on a narrow phone.
    page.evaluate('jfRemote.update({...sample,page:1})')
    arrow = page.locator('#jfRemotePrev').bounding_box()
    ax = arrow['x'] + arrow['width']/2
    page.mouse.click(ax, y)
    assert not page.evaluate('commands.length')
    page.evaluate('()=>{window.pendingCommand=new Promise(resolve=>window.completeCommand=resolve)}')
    page.mouse.down()
    page.mouse.move(ax, y - 85, steps=6)
    assert page.evaluate('commands.map(c=>c[0])') == ['scroll']
    page.evaluate('()=>{jfRemote.cancel();jfRemote.update(sample);completeCommand();delete window.pendingCommand}')
    page.mouse.up()
    page.wait_for_timeout(100)
    assert page.evaluate('commands.map(c=>c[0])') == ['scroll']
    print('PASS disabled arrow permits scrolling and reconnect drops buffered motion', flush=True)
    mount(page, 'paged')
    page.mouse.move(x, y)
    page.mouse.down()
    page.mouse.move(x, y + 85, steps=6)
    page.mouse.up()
    assert page.evaluate('commands.splice(0)') == [['prev', None, None]]
    print('PASS continuous drag, fixed orb, click, keyboard and single paper turn', flush=True)
    page.evaluate('jfRemote.unmount()')
    expect(page.locator('#jfRelaySync')).to_have_count(1)
    print('PASS retry replaces the indicator, offline hold stays cancelled, PDF steps one page', flush=True)


def main():
    with TemporaryDirectory(prefix='jf-architecture-test-panel-') as tmp, sync_playwright() as pw:
        root = Path(tmp)
        lib = root / 'library'
        lib.mkdir()
        proc, port, log = launch(BUILD, lib, root / 'home')
        try:
            browser = pw.chromium.launch(executable_path='/usr/bin/chromium', args=['--no-sandbox'])
            page = browser.new_page(viewport={'width': 390, 'height': 844}, has_touch=True, is_mobile=True)
            page.set_default_timeout(6000)
            errors = []
            page.on('pageerror', lambda error: errors.append(str(error)))
            page.goto(f'http://127.0.0.1:{port}/', wait_until='domcontentloaded')
            page.wait_for_function("!document.body.classList.contains('jfBooting')")
            exercise(page)
            browser.close()
            assert not errors, errors
        finally:
            stop(proc, log)


if __name__ == '__main__':
    main()
