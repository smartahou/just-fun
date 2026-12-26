"""Two isolated browser contexts, a suspended tab and a real relay listener."""
from ipaddress import ip_address
import json
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory

from playwright.sync_api import expect, sync_playwright

from isolated import BUILD, launch, sha, stop


def pair(desktop, phone):
    desktop.locator('#feedToolsToggle').click()
    desktop.locator('#jfVideoRelay').click()
    with desktop.expect_response('**/api/relay/start') as started:
        desktop.locator('#jfRelayModeRemote').click()
    assert started.value.ok
    link = desktop.locator('#jfRelayLink[href]')
    expect(link).to_be_visible()
    phone.goto(link.get_attribute('href'), wait_until='domcontentloaded')
    expect(phone.locator('#jfRemotePad')).to_be_visible()
    expect(desktop.locator('#jfRelayDisconnect')).to_be_visible()


def submit_mute(page, stale=False):
    return page.evaluate("""async stale=>{
        const body={grant:window.jfRelayGrant,seq:100,action:'mute'};
        if(stale)body.sample=Date.now()-5000;
        return (await fetch('/api/relay/command',{method:'POST',body:JSON.stringify(body),
            headers:{'Content-Type':'application/json','X-JF-Relay':'1'}})).status;
    }""", stale)


def exercise(desktop, phone):
    desktop.locator('#grid .jfCoverTile').first.click()
    desktop.wait_for_function('getCurrentFeedVideo()?.readyState>=2')
    desktop.evaluate("""()=>{const v=getCurrentFeedVideo();
        v.pause();v.currentTime=3;v.playbackRate=1.25;v.muted=false}""")
    pair(desktop, phone)
    touch = phone.locator('#jfRemoteTouch')
    touch.hover()
    phone.mouse.down()
    desktop.wait_for_function('getCurrentFeedVideo().playbackRate===2')
    phone.context.set_offline(True)
    desktop.wait_for_function('getCurrentFeedVideo().playbackRate===1.25', timeout=4000)
    phone.context.set_offline(False)
    expect(phone.locator('#jfRelaySync')).to_be_hidden()
    # Leave the pointer down over two heartbeat periods after reconnect.
    phone.wait_for_timeout(900)
    resumed = desktop.evaluate('getCurrentFeedVideo().playbackRate')
    phone.mouse.up()
    assert resumed == 1.25, 'speed hold restarted after reconnect'
    print('PASS original speed preserved after a mid-hold network drop', flush=True)
    desktop.wait_for_function('getCurrentFeedVideo().playbackRate===1.25', timeout=4000)
    phone.locator('#jfRemoteMute').tap()
    desktop.wait_for_function('getCurrentFeedVideo().muted')
    touch.hover()
    phone.mouse.down()
    desktop.wait_for_function('getCurrentFeedVideo().playbackRate===2')
    phone.evaluate("window.dispatchEvent(new PageTransitionEvent('pagehide',{persisted:true}))")
    desktop.wait_for_function('getCurrentFeedVideo().playbackRate===1.25', timeout=4000)
    phone.mouse.up()
    other = phone.context.new_page()
    other.goto(phone.url, wait_until='domcontentloaded')
    expect(other.locator('#jfRemotePad')).to_be_visible()
    phone.evaluate("window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true}))")
    expect(phone.locator('#jfRemotePad')).to_have_count(0)
    # Even a delayed command with the shared cookie cannot use the old grant.
    assert submit_mute(phone) == 403
    print('PASS suspend releases hold, previous tab retires after takeover', flush=True)
    other.locator('#jfRemoteMute').tap()
    desktop.wait_for_function('!getCurrentFeedVideo().muted')
    desktop.context.set_offline(True)
    sync = other.locator('#jfRelaySync')
    expect(sync).to_be_visible(timeout=6500)
    # A request that was already in flight must not outlive its desktop sample.
    assert submit_mute(other, stale=True) == 409
    other.locator('#jfRemoteMute').evaluate('el=>el.click()')
    desktop.context.set_offline(False)
    expect(sync).to_be_hidden(timeout=6500)
    other.wait_for_timeout(1600)  # Outlast the server's pending command window.
    assert not desktop.evaluate('getCurrentFeedVideo().muted'), 'offline mute replayed after reconnect'
    other.locator('#jfRemoteMute').tap()
    desktop.wait_for_function('getCurrentFeedVideo().muted')
    desktop.locator('#jfRelayDisconnect').click()
    expect(other.locator('#jfRemotePad')).to_have_count(0)
    print('PASS desktop offline indication, no stale replay, next live control and clean stop', flush=True)


def main():
    interfaces = subprocess.check_output(['node', '-e', """
        console.log(JSON.stringify(Object.values(require('os').networkInterfaces()).flat()
          .filter(x=>x.family==='IPv4' && !x.internal).map(x=>x.address)))
    """])
    if not any(ip_address(a).is_private for a in json.loads(interfaces)):
        print('SKIP real remote requires a private IPv4 interface')
        return
    with TemporaryDirectory(prefix='jf-architecture-test-remote-reconnect-') as tmp, sync_playwright() as pw:
        root = Path(tmp)
        lib = root / 'library'
        lib.mkdir()
        video = lib / 'movie.webm'
        subprocess.run(['ffmpeg', '-nostdin', '-loglevel', 'error', '-f', 'lavfi', '-i',
                        'testsrc2=size=160x120:rate=8:duration=24', '-an', '-c:v', 'libvpx',
                        '-deadline', 'realtime', str(video)], check=True, timeout=30)
        before = sha(video)
        proc, port, log = launch(BUILD, lib, root / 'home')
        try:
            browser = pw.chromium.launch(executable_path='/usr/bin/chromium',
                                         args=['--no-sandbox', '--no-proxy-server'])
            desktop = browser.new_page(viewport={'width': 1400, 'height': 900})
            phone = browser.new_context(viewport={'width': 390, 'height': 844}, has_touch=True).new_page()
            errors = []
            for page in (desktop, phone):
                page.set_default_timeout(9000)
                page.on('pageerror', lambda e: errors.append(str(e)))
            desktop.goto(f'http://127.0.0.1:{port}/', wait_until='domcontentloaded')
            desktop.wait_for_function("!document.body.classList.contains('jfBooting')")
            exercise(desktop, phone)
            browser.close()
            assert not errors, errors
            assert sha(video) == before
        finally:
            stop(proc, log)


if __name__ == '__main__':
    main()
