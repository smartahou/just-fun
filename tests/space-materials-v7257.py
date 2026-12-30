"""Space, material exclusivity and window bounds, using only synthetic local media."""
import json
import os
import subprocess
import tempfile
from pathlib import Path
from playwright.sync_api import expect, sync_playwright

from isolated import BUILD, launch, stop


def wait_for_covers(p):
    p.wait_for_function("""() => {
      const cards=document.querySelectorAll('.jfSpaceCard img');
      return document.querySelector('.jfSpaceCard[data-hop="0"]')?.dataset.key===jfSpaceCurrentKey() &&
        cards.length===5 && [...cards].every(img=>img.naturalWidth>0);
    }""")


def heap(cdp):
    cdp.send('HeapProfiler.collectGarbage')
    return round(cdp.send('Runtime.getHeapUsage')['usedSize']/1048576, 2)


def speed(p, count):
    # Script and frame costs are reported separately. Never use wall-clock or
    # graphics timing as a binary pass/fail threshold for headless CI.
    wait_for_covers(p)
    cdp = p.context.new_cdp_session(p)
    first = p.evaluate('Number(document.getElementById("jfSpaceRange").value)')
    before = heap(cdp)
    result = p.evaluate("""async count=>{
      const elapsed=[],frames=[],button=document.querySelector('.jfSpaceNext');
      const center=()=>document.querySelector('.jfSpaceCard[data-hop="0"]').dataset.key;
      let old=center(),windows=0;
      const start=performance.now();
      let prev=start, peak=0;
      for(let i=0;i<count;i++){
        const t=performance.now();
        button.click();
        elapsed.push(performance.now()-t);
        peak=Math.max(peak,document.querySelectorAll('.jfSpaceCard').length);
        await new Promise(requestAnimationFrame);
        const now=performance.now();
        const key=center();
        if(old!==key){windows++;old=key}
        frames.push(now-prev);
        prev=now;
      }
      const stats=s=>{
        s.sort((a,b)=>a-b);
        return [s[Math.floor(s.length*.5)],s[Math.floor(s.length*.95)]].map(n=>Number(n.toFixed(2)));
      };
      return {steps:count,peak,windowsDuringBurst:windows,scriptMs:stats(elapsed),frameGapMs:stats(frames.slice(1))};
    }""", count)
    wait_for_covers(p)
    p.wait_for_timeout(500)
    assert p.evaluate("""pos=>jfSpaceCurrentKey()===currentRenderedItems[pos].key &&
        !document.body.classList.contains('jfSpaceRush')""", (first-1+count)%10000)
    result['heapMiB'] = [before, heap(cdp)]
    print('space', json.dumps(result), flush=True)
    assert result['peak'] == 5
    cdp.detach()


def exercise(p, url):
    errors = []
    loads = []
    p.on('pageerror', lambda e: errors.append(str(e)))
    p.on('request', lambda req: loads.append(req.url))
    p.set_default_timeout(17000)
    p.goto(url, wait_until='domcontentloaded')
    p.wait_for_function('!catalogRequestInFlight && !document.body.classList.contains("jfBooting")')
    e = p.evaluate
    e("""()=>{
      catalogRequestInFlight=true;
      libraryMode='video';videoViewMode='cover';activeFolder='all';allFolders=[];
      allItems=Array.from({length:10000},(_,i)=>({
        kind:'video',key:'clip-'+i,relativeDir:'root',modifiedTimeMs:10000-i,
        title:'sample '+i,displayName:'sample '+i,durationText:'0:30',rating:i%5,
        tags:[i%2?'odd':'even'],resolution:i%3?'360x640':'640x360',
        mediaUrl:'/no-media-'+i,
        cover:'/asset/covers%2F'+(i%3?'portrait':'wide')+'.jpg?v='+i
      }));
      render();scrollTo(0,2600);
    }""")
    p.wait_for_timeout(350)
    origin = e('window.scrollY')
    assert origin > 0
    e("jfSpaceButton.click()")
    wait_for_covers(p)
    assert e('jfSpaceReady() && grid.hidden && !grid.children.length && grid.offsetHeight===0')
    assert e('currentRenderedItems.length===10000 && document.activeElement===jfSpaceHost')
    assert e('document.documentElement.scrollHeight<=innerHeight+1')
    before = e('jfSpaceCurrentKey()')
    p.keyboard.press('ArrowRight')
    assert before != e('jfSpaceCurrentKey()')
    p.keyboard.press('ArrowLeft')
    assert before == e('jfSpaceCurrentKey()')
    wait_for_covers(p)
    loads.clear()
    e("window.oldCards=[...document.querySelectorAll('.jfSpaceCard')];document.querySelector('.jfSpaceNext').click()")
    wait_for_covers(p)
    assert e("oldCards.filter(node=>node.isConnected).length===4")
    e("delete window.oldCards")
    assert len([url for url in loads if '?v=' in url and '/asset/' in url]) <= 1, loads
    print('PASS one step reuses four cards, <=1 new cover request', flush=True)
    for toggle,theme in [('jfGlassToggle','glass'),('jfClayToggle','clay')]:
        now = e('jfSpaceCurrentKey()')
        p.locator('#'+toggle).click()
        expect(p.locator('html')).to_have_attribute('data-jf-'+theme, 'on')
        assert e('!document.querySelector("html[data-jf-clay][data-jf-glass]")')
        assert e('jfSpaceCurrentKey()') == now
        print('material',theme, flush=True)
        speed(p, 72)
    assert not any('/no-media-' in url for url in loads)
    assert e('!jfSpaceHost.querySelector("video,audio")')
    # While dragging, intermediate titles are cheap. Only the chosen
    # destination may request posters when the entire burst fits in one task.
    loads.clear()
    e("""()=>{
      const range=document.querySelector('#jfSpaceRange');
      for(let i=1;i<=50;i++){
        range.value=100*i;
        range.dispatchEvent(new Event('input'));
      }
      range.dispatchEvent(new Event('change'));
    }""")
    wait_for_covers(p)
    assert e('jfSpaceCurrentKey()===currentRenderedItems[4999].key')
    assert len([url for url in loads if '?v=' in url and '/asset/' in url]) <= 5
    print('PASS 50 scrub updates, only the destination window requested',flush=True)
    p.locator('#jfSpaceFilters').click()
    expect(p.locator('#jfMediaPreference')).to_be_visible()
    p.locator('#jfSpaceFilters').click()
    expect(p.locator('#jfMediaPreference')).to_be_hidden()
    e('jfSpaceHost.focus()')
    p.keyboard.press('End')
    assert e('jfSpaceCurrentKey()===currentRenderedItems.at(-1).key')
    p.keyboard.press('ArrowRight')
    assert e('jfSpaceCurrentKey()===currentRenderedItems[0].key')
    p.locator('#jfSpaceRange').focus()
    p.keyboard.press('ArrowRight')
    assert e('jfSpaceCurrentKey()===currentRenderedItems[1].key')
    p.locator('.jfSpaceCard[data-hop="0"]').click(modifiers=['Control'])
    assert e('mediaSelectMode && mediaSelectedKeys.has(jfSpaceCurrentKey())')
    p.keyboard.press('Escape')
    assert e('!mediaSelectMode && jfSpaceReady()')
    e('jfSpaceHost.focus()')
    p.keyboard.press('Escape')
    assert e('!jfSpaceSession && !jfSpaceHost.querySelector("img") && grid.children.length>0')
    assert abs(e('scrollY')-origin)<2
    print('PASS filters, shortcuts, selection, zero retained cards and grid scroll',origin,flush=True)
    p.locator('#jfSpaceToggle').click()
    e("""()=>{allItems=allItems.slice(0,3);render()}""")
    p.fill('#search','not present')
    expect(p.locator('.jfSpaceCard')).to_have_count(0)
    p.fill('#search','sample 0')
    expect(p.locator('.jfSpaceCard')).to_have_count(1)
    expect(p.locator('.jfSpaceNext')).to_be_hidden()
    p.fill('#search','')
    expect(p.locator('.jfSpaceCard')).to_have_count(3)
    for mode in ['image','audio','books']:
        e('mode=>document.querySelector("[data-media-kind="+mode+"]").click()', mode)
        expect(p.locator('#jfSpaceView')).to_be_hidden()
        expect(p.locator('#jfSpaceToggle')).to_be_hidden()
        e('document.querySelector("[data-media-kind=video]").click()')
        expect(p.locator('.jfSpaceCard')).to_have_count(3)
    # An unavailable movie can still enter/leave the feed. No actual movie
    # should be fetched before the explicit action.
    p.locator('.jfSpaceCard[data-hop="0"]').click()
    expect(p.locator('#feedOverlay.open')).to_be_visible()
    expect(p.locator('.jfSpaceCard')).to_have_count(0)
    e('stepFeed(1)')
    p.wait_for_timeout(480)
    k = e('currentFeedKey')
    p.keyboard.press('Escape')
    p.wait_for_function('k=>jfSpaceReady() && jfSpaceCurrentKey()===k',arg=k)
    assert not errors, errors
    print('PASS search empty/single, tab round-trip, playback return',k)
    p.reload(wait_until='domcontentloaded')
    p.wait_for_function('!document.body.classList.contains("jfBooting")')
    assert e("document.documentElement.dataset.jfClay==='on' && !jfSpaceSession")
    for w in (320,390,760,761,870,1024,1440):
        p.set_viewport_size({'width':w,'height':780})
        p.wait_for_timeout(150)
        assert e("""()=>[...document.querySelectorAll('header.studioHeader button')].every(b=>{
          const r=b.getBoundingClientRect();
          return !r.width||r.x>=0&&r.right<=innerWidth&&b.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
        })"""), w
    p.locator('#jfGlassToggle').click()
    assert e("document.documentElement.dataset.jfGlass==='on' && !document.documentElement.dataset.jfClay")
    p.locator('#jfGlassToggle').click()
    assert e("!document.querySelector('html[data-jf-glass],html[data-jf-clay]')")
    e('jfApplyRelayMaterial({clay:true})')
    assert e("document.documentElement.dataset.jfClay==='on' && localStorage.getItem('jf-clay')==='off'")
    e('jfApplyRelayMaterial({glass:true})')
    assert e("!document.documentElement.dataset.jfClay && document.documentElement.dataset.jfGlass==='on' && localStorage.getItem('jf-liquid-glass')==='off'")
    assert not errors, errors
    print('PASS Clay persistence, responsive controls, material reset')


def main():
    with tempfile.TemporaryDirectory(prefix='jf-architecture-test-space-') as tmp:
        root=Path(tmp)
        lib=root/'library'
        lib.mkdir()
        (lib/'fixture.txt').write_text('isolated fixture', encoding='utf-8')
        proc,port,log=launch(BUILD,lib,root/'home')
        try:
            assets=lib/'.douyin-nav-cache'/'assets'/'covers'
            assets.mkdir(parents=True, exist_ok=True)
            for name,size in [('wide','640x360'),('portrait','360x640')]:
                subprocess.run(['ffmpeg','-loglevel','error','-nostdin','-f','lavfi','-i',
                                'testsrc2=size='+size,'-frames:v','1',str(assets/(name+'.jpg'))],
                               timeout=15,check=True)
            with sync_playwright() as pw:
                browser=pw.chromium.launch(executable_path=os.getenv('CHROMIUM','/usr/bin/chromium'),
                                           args=['--no-sandbox'])
                exercise(browser.new_page(viewport=dict(width=1440,height=900)),f'http://127.0.0.1:{port}/')
                browser.close()
        finally:
            stop(proc,log)


if __name__=='__main__':
    main()
