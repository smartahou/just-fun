"""Reuse one tablet tab across handoffs, including a temporary loss of Wi-Fi."""
from ipaddress import ip_address
import json
from pathlib import Path
import runpy
import subprocess
from tempfile import TemporaryDirectory
from urllib.parse import parse_qs, urlsplit

from playwright.sync_api import expect, sync_playwright

from isolated import BUILD, launch, sha, stop


relay = runpy.run_path(str(Path(__file__).with_name('relay-v7228.py')))
pdf_page = relay['pdf_page']


def share(desktop, title):
    desktop.locator(f'.jfBookTile[title="{title}"]').click()
    desktop.wait_for_function("()=>jfRelayBookPosition()!==null")
    desktop.locator('#jfBookRelay').click()
    link = desktop.locator('#jfRelayLink[href]')
    expect(link).to_be_visible()
    return link.evaluate('a=>a.href')


def receive(tablet, *, link=None, code=None):
    with tablet.expect_response('**/api/relay/claim', timeout=6000) as claim:
        if link:
            # A second QR scan only changes the fragment of this same URL.
            tablet.goto(link, wait_until='domcontentloaded')
        else:
            tablet.locator('#jfRelayAction').click()
            tablet.locator('#jfRelayPin').fill(code)
            tablet.locator('#jfRelayJoin button[type=submit]').click()
    assert claim.value.ok, claim.value.status
    expect(tablet.locator('#jfRelayDialog')).to_be_hidden(timeout=10000)
    expect(tablet.locator('#jfRelayReturn')).to_be_visible()
    # A fresh claim may be followed by an internal resume. Remember the
    # active page's grant rather than relying on the first response body.
    return tablet.evaluate('window.jfRelayGrant')


def give_back(desktop, tablet):
    tablet.locator('#jfRelayReturn').click()
    expect(tablet.locator('#jfRelayDialog')).to_have_attribute('data-step', 'done')
    expect(desktop.locator('#jfRelayDialog')).to_be_hidden()
    desktop.locator('#jfReadBack').click()
    expect(desktop.locator('#jfReader')).to_be_hidden()


def exercise(desktop, tablet, addresses):
    desktop.locator('#studioRailToggle').click()
    desktop.locator('[data-media-kind=books]').click()
    first = share(desktop, 'scan.pdf')
    parts = urlsplit(first)
    assert parts.hostname in addresses and parts.port
    origin = 'http://' + parts.netloc
    previous = receive(tablet, link=first)
    pdf_page(tablet, 0)
    give_back(desktop, tablet)

    second = share(desktop, 'prose.txt')
    assert second != first and second.startswith(origin + '/#relay=')
    headers = {'Origin': origin, 'X-JF-Relay': '1'}
    old_ticket, = parse_qs(parts.fragment)['relay']
    relay['denied'](desktop.request.post(origin + '/api/relay/claim', headers=headers,
                                         data={'ticket': old_ticket}))
    # Hold the first workspace read of the new document. A QR scan while
    # opening a book must not reload it, discard its grant or leave it stuck.
    tablet.evaluate("sessionStorage.setItem('hold-next-workspace','1')")
    tablet.add_init_script("""{
        if(sessionStorage.getItem('hold-next-workspace')){
            sessionStorage.removeItem('hold-next-workspace');
            const original=window.fetch;
            window.fetch=async (...args)=>{
                if(args[0]==='/api/reading/workspace'){
                    window.fetch=original;
                    await new Promise(resolve=>{window.releaseWorkspace=resolve;});
                }
                return original(...args);
            };
        }
    }""")
    with tablet.expect_response('**/api/relay/claim', timeout=6000) as opening:
        tablet.goto(second, wait_until='domcontentloaded')
    assert opening.value.ok
    tablet.wait_for_function("typeof window.releaseWorkspace==='function'")
    current = tablet.evaluate('window.jfRelayGrant')
    assert current
    with tablet.expect_response('**/api/relay/claim', timeout=6000) as early:
        tablet.goto(first, wait_until='domcontentloaded')
        tablet.wait_for_function("!location.hash")
        assert tablet.evaluate("typeof window.releaseWorkspace==='function'"), 'scan reloaded the opening reader'
        tablet.evaluate('window.releaseWorkspace()')
    relay['denied'](early.value)
    expect(tablet.locator('#jfRelayDialog')).to_be_hidden()
    expect(tablet.locator('#jfRelayReturn')).to_be_visible()
    assert tablet.evaluate('window.jfRelayGrant') == current
    assert current != previous
    expect(tablet.locator('#jfReadText')).to_contain_text('合成的测试段落')
    # Reopening a stale scan while reading must leave the current book alone.
    with tablet.expect_response('**/api/relay/claim', timeout=6000) as stale:
        tablet.goto(first, wait_until='domcontentloaded')
    relay['denied'](stale.value)
    assert tablet.evaluate('window.jfRelayGrant') == current
    expect(tablet.locator('#jfRelayDialog')).to_be_hidden()
    expect(tablet.locator('#jfReadText')).to_be_visible()
    relay['denied'](tablet.request.post(origin + '/api/relay/end', headers=headers,
                                        data={'grant': previous}))
    give_back(desktop, tablet)
    print('PASS same-tab PDF to TXT, old QR and previous session refused', flush=True)

    third = share(desktop, 'scan.pdf')
    assert third.startswith(origin + '/#relay=')
    code = ''.join(desktop.locator('#jfRelayCode').inner_text().split())
    receive(tablet, code=code)
    pdf_page(tablet, 0)
    tablet.wait_for_function("jfPdfJsState.pages.get(1)?.status==='ready'")
    expect(desktop.locator('#jfRelayDialog')).to_have_attribute('data-step', 'active')
    tablet.context.set_offline(True)
    try:
        tablet.evaluate('jfPdfJsPage(1,true)')
        pdf_page(tablet, 1)
        expect(tablet.locator('#jfRelayReturn.jfRelayOffline')).to_be_visible()
        expect(tablet.locator('#jfRelaySync')).to_be_visible()
        # Wait until the persistent bookmark write itself has failed.
        # Reconnecting earlier only exercises the in-memory relay snapshot.
        tablet.wait_for_function("""()=>jfPdfJsState.pendingProgress?.payload.chapter===1 &&
            document.querySelector('#jfDeskStatus').textContent.includes('PDF 进度未保存')""")
        tablet.locator('#jfRelayReturn').tap()
        expect(tablet.locator('#jfRelayDialog')).to_have_attribute('data-step', 'retry')
        tablet.locator('#jfRelayCancel').tap()
        pdf_page(tablet, 1)
    finally:
        tablet.context.set_offline(False)
    relay['position_sent'](tablet, 'chapter', 1)
    expect(tablet.locator('#jfRelayReturn.jfRelayOffline')).to_have_count(0)
    expect(tablet.locator('#jfRelaySync')).to_be_hidden()
    tablet.wait_for_function("jfPdfJsState.lastSaved===1 && !jfPdfJsState.pendingProgress")
    saved = tablet.request.get(origin + '/api/reading/workspace').json()
    assert saved['progress'][tablet.evaluate('jfDeskBook.id')]['chapter'] == 1
    desktop.locator('#jfRelayAction').click()
    expect(desktop.locator('#jfRelayDialog')).to_be_hidden()
    pdf_page(desktop, 1)
    expect(tablet.locator('#jfRelayDialog')).to_have_attribute('data-step', 'done')
    print('PASS same-tab numeric pairing, offline page turn, reconnect and desktop reclaim', flush=True)

    # Opening the same saved address in another tab transfers ownership,
    # even if the old tab still has a loaded book and shares its cookie.
    desktop.locator('#jfReadBack').click()
    fourth = share(desktop, 'scan.pdf')
    displaced = receive(tablet, link=fourth)
    pdf_page(tablet, 1)
    assert tablet.evaluate("""async()=>{
        for(let n=0;n<40;n++){
            if((await (await fetch('/api/relay/current')).json()).connected)return true;
            await new Promise(resolve=>setTimeout(resolve,100));
        }
        return false;
    }""")
    other = tablet.context.new_page()
    try:
        other.goto(origin, wait_until='domcontentloaded')
        expect(other.locator('#jfRelayReturn')).to_be_visible(timeout=10000)
        pdf_page(other, 1)
        expect(tablet.locator('#jfRelayDialog')).to_have_attribute('data-step', 'done')
        assert other.evaluate('window.jfRelayGrant') != displaced
        relay['denied'](tablet.request.post(origin + '/api/relay/progress', headers=headers,
                                            data={'grant': displaced, 'seq': 99, 'position': {'chapter': 0}}))
        other.evaluate('jfPdfJsPage(2,true)')
        pdf_page(other, 2)
        other.locator('#jfRelayReturn').click()
        expect(desktop.locator('#jfRelayDialog')).to_be_hidden()
        pdf_page(desktop, 2)
    finally:
        other.close()
    print('PASS second tab takes over, displaced tab cannot rewind the active reader', flush=True)


def main():
    interfaces = subprocess.check_output(['node', '-e', """
        console.log(JSON.stringify(Object.values(require('os').networkInterfaces()).flat()
          .filter(x=>x.family==='IPv4' && !x.internal).map(x=>x.address)))
    """])
    addresses = [a for a in json.loads(interfaces) if ip_address(a).is_private]
    if not addresses:
        print('SKIP real relay requires a private IPv4 interface')
        return
    with TemporaryDirectory(prefix='jf-architecture-test-repeat-') as tmp, sync_playwright() as pw:
        root = Path(tmp)
        lib = root / 'library'
        originals = relay['fixture'](lib)
        proc, port, log = launch(BUILD, lib, root / 'home')
        try:
            browser = pw.chromium.launch(executable_path='/usr/bin/chromium',
                                         args=['--no-sandbox', '--no-proxy-server'])
            desktop = browser.new_page(viewport={'width': 1400, 'height': 900})
            context = browser.new_context(viewport={'width': 820, 'height': 1080}, has_touch=True)
            tablet = context.new_page()
            errors = []
            for page in (desktop, tablet):
                page.set_default_timeout(10000)
                page.on('pageerror', lambda error: errors.append(str(error)))
            desktop.goto(f'http://127.0.0.1:{port}/', wait_until='domcontentloaded')
            desktop.wait_for_function("!document.body.classList.contains('jfBooting')")
            exercise(desktop, tablet, addresses)
            context.close()
            browser.close()
            assert not errors, errors
            assert all(sha(path) == digest for path, digest in originals.items())
        finally:
            stop(proc, log)


if __name__ == '__main__':
    main()
