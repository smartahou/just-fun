"""Drag across a large video grid, using distinct HTTP cover URLs and no user media."""
from pathlib import Path
import subprocess
import tempfile
import time
import urllib.request

from playwright.sync_api import sync_playwright
from isolated import BUILD, launch, stop


def fast_landing(page):
    # The application receives scroll before its animation frame. Record the
    # frame boundary independently, then check real HTTP resource start times.
    sample = page.evaluate("""async()=>{
        performance.clearResourceTimings();
        performance.setResourceTimingBufferSize(2000);
        let boundary;
        addEventListener('scroll',()=>requestAnimationFrame(()=>{boundary=performance.now()}),
                         {capture:true,once:true});
        await jump(extent*.63);
        window.landing=visible();
        const tile=landing[0].closest('.mediaTile');
        const active=getComputedStyle(tile.querySelector('.badge')).backdropFilter;
        const action=tile.querySelector('.jfMediaOpen');
        action.focus({preventScroll:true});
        return {boundary,active,count:landing.length,
            controls:!!tile.querySelector('[data-media-more]')&&tile.querySelectorAll('.ratingStar').length===5};
    }""")
    page.wait_for_function("ready() && getComputedStyle(landing[0].parentElement.querySelector('.badge')).backdropFilter!=='none'")
    result = page.evaluate("""boundary=>{
        const starts=landing.map(img=>performance.getEntriesByName(img.src,'resource'));
        return {early:starts.filter(entries=>entries.length&&entries[0].startTime<=boundary).length,
                duplicate:starts.some(entries=>entries.length>1),
                stable:landing.every(img=>img.isConnected)&&landing[0].closest('.mediaTile').contains(document.activeElement)};
    }""", sample['boundary'])
    print('landing', sample, result, flush=True)
    assert sample['active']=='none' and sample['controls'], sample
    assert result['stable'] and not result['duplicate'], result
    assert result['early'] == sample['count'], result
    page.evaluate("document.activeElement.blur()")


def steady_drag(page):
    # Hold only the idle timer between steps. On slow runners a frame can
    # exceed 90ms, which correctly ends a real drag before the next jump.
    # fast_landing separately checks that idle recovery runs on its own.
    warmed, reused, copies = page.evaluate("""async()=>{
        performance.clearResourceTimings();
        await jump(extent*.68);
        clearTimeout(jfCoverVirtualState.settle);
        await Promise.all(covers().map(img=>img.decode()));
        await jump(extent*.73);
        clearTimeout(jfCoverVirtualState.settle);
        const ahead=[...jfCoverVirtualState.started.values()];
        await Promise.all(ahead.map(img=>img.decode()));
        const before=new Set(performance.getEntriesByType('resource').map(e=>e.name));
        await jump(extent*.78);
        const landed=visible();
        await Promise.all(landed.map(img=>img.decode()));
        return [landed.filter(img=>before.has(img.src)).length,
                ahead.length>0&&ahead.every(img=>landed.includes(img)),
                landed.some(img=>performance.getEntriesByName(img.src,'resource').length>1)];
    }""")
    print('steady drag, already started', warmed, 'nodes reused', reused, flush=True)
    assert 0 < warmed <= 6 and reused and not copies


def exercise(page, origin):
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.goto(origin, wait_until='domcontentloaded')
    page.wait_for_function("!document.body.classList.contains('jfBooting') && !catalogRequestInFlight")
    page.evaluate("""()=>{
        catalogRequestInFlight=true;
        libraryMode='video';videoViewMode='cover';activeFolder='all';allFolders=[];
        allItems=Array.from({length:10000},(_,i)=>({
            kind:'video',key:'clip-'+i,relativeDir:'root',modifiedTimeMs:10000-i,
            title:'视频 '+i,displayName:'视频 '+i,durationText:'0:30',rating:i%5,
            resolution:i%3?'360x640':'640x360',
            cover:'/asset/covers%2F'+(i%3?'portrait':'wide')+'.jpg?v='+i
        }));
        render();
        window.covers=()=>[...document.querySelectorAll('#grid .jfCoverTile img.cover')];
        window.visible=()=>covers().filter(img=>{
            const r=img.getBoundingClientRect();return r.bottom>0&&r.top<innerHeight;
        });
        window.ready=()=>visible().length>0&&visible().every(img=>img.complete&&img.naturalWidth);
        // Sample the first render opportunity after each scrollbar jump.
        window.jump=y=>new Promise(resolve=>{
            addEventListener('scroll',()=>requestAnimationFrame(()=>resolve()),{once:true});
            scrollTo({top:y,behavior:'instant'});
        });
        window.extent=document.documentElement.scrollHeight;
    }""")
    page.wait_for_function('ready()')
    assert page.evaluate('currentRenderedItems.length===10000 && covers().length<110')
    overlap = page.evaluate("""async()=>{
        const before=new Map(visible().map(img=>[img.src,img]));
        await jump(520);
        const common=visible().filter(img=>before.has(img.src));
        return [common.length,common.filter(img=>img===before.get(img.src)&&img.naturalWidth).length];
    }""")
    jumps = page.evaluate("""async()=>{
        const samples=[];
        for(const ratio of [.36,.66,.97,.72,.28,.54]){
            await jump(extent*ratio);
            const shown=visible();
            const outside=covers().filter(img=>!shown.includes(img)&&img.hasAttribute('src'));
            samples.push({
                visible:shown.length,missing:shown.filter(img=>!img.getAttribute('src')).length,
                outside:outside.length,
                // A jump can land in the margin of the first or last row.
                distant:outside.some(img=>{
                    const r=img.getBoundingClientRect();return r.bottom < -24||r.top > innerHeight+24;
                }),
                mounted:covers().length,drift:Math.abs(document.documentElement.scrollHeight-extent)
            });
        }
        return samples;
    }""")
    page.wait_for_function('ready()')
    print(page.viewport_size, 'kept', overlap, 'visible / offscreen sources',
          [(s['visible'], s['outside']) for s in jumps], flush=True)
    assert overlap[0] and overlap[0] == overlap[1], overlap
    for s in jumps:
        assert s['visible'] and not s['missing'] and not s['distant'], s
        assert s['mounted'] < 110 and s['drift'] < 2, s
    # Nearby rows must warm once we stop, even without a further scroll event.
    page.wait_for_function("""()=>{
        const below=covers().filter(img=>img.getBoundingClientRect().top>=innerHeight);
        return below.length&&below[0].naturalWidth>0;
    }""")
    # A page-sized step must keep the focus in the nearby buffer, even
    # during the first frame before idle preloading resumes.
    assert page.evaluate("""async()=>{
        const action=visible()[0].closest('.mediaTile').querySelector('.jfMediaOpen');
        action.focus({preventScroll:true});
        await jump(scrollY+innerHeight);
        const kept=document.activeElement===action;
        action.blur();
        return kept;
    }"""), 'a page step discarded keyboard focus'
    fast_landing(page)
    steady_drag(page)
    # Hold a cold landing open. The user should see a poster surface until
    # delivery, and a second jump must drop these now-obsolete image loads.
    cdp = page.context.new_cdp_session(page)
    cdp.send('Network.enable')
    # Three scrolls can exceed 700 ms on a software compositor. Keep the
    # response pending until the old rows are gone, even on a slow runner.
    cdp.send('Network.emulateNetworkConditions', dict(offline=False, latency=5000,
                                                      downloadThroughput=-1, uploadThroughput=-1))
    pending, no_prediction, cancelled = page.evaluate("""async()=>{
        await jump(extent*.81);
        const cold=visible();
        const pending=cold.length>0&&cold.every(img=>!img.complete&&getComputedStyle(img).backgroundImage!=='none');
        await jump(extent*.84);
        cold.push(...visible());
        const noPrediction=jfCoverVirtualState.started.size===0;
        await jump(extent*.17);
        return [pending,noPrediction,cold.every(img=>!img.isConnected&&!img.hasAttribute('src'))];
    }""")
    cdp.detach()
    assert pending, 'bare tiles while waiting for cold covers'
    assert no_prediction, 'speculative requests despite cold covers'
    assert cancelled, 'orphaned cold covers still loading'
    page.wait_for_function("ready() && visible().every(img=>getComputedStyle(img).backgroundImage==='none')")
    page.evaluate("""async()=>{
        setUnifiedSelectMode(true);
        mediaSelectedKeys.add(currentRenderedItems.at(-1).key);
        await jump(extent);
    }""")
    page.wait_for_function('ready()')
    assert page.evaluate("""()=>{
        const last=visible().at(-1).closest('.mediaTile');
        return last.dataset.key===currentRenderedItems.at(-1).key&&last.classList.contains('unifiedSelected')
            &&last.querySelector('.jfMediaOpen').getAttribute('aria-pressed')==='true';
    }""")
    page.evaluate("()=>{setUnifiedSelectMode(false);videoViewMode='text';render()}")
    page.wait_for_timeout(250)
    assert page.evaluate("!covers().length && !document.querySelector('#grid.jfVideoJump') && document.querySelectorAll('#grid .videoTextTile').length>0")
    assert not errors, errors


def probe_server(root):
    # Observe the real file stream without changing its timing or implementation.
    runner = root / 'probe.cjs'
    runner.write_text("""
        const fs=require('fs'),read=fs.createReadStream;
        fs.createReadStream=function(file,...args){
            const stream=read.call(this,file,...args);
            if(String(file).endsWith('abandoned.jpg')){
                stream.once('close',()=>fs.writeFileSync(__dirname+'/closed',''));
            }
            return stream;
        };
        require(""" + repr(BUILD.as_posix()) + """);
    """, encoding='utf-8')
    return runner


def check_abort(root, assets, port):
    # Exceed the socket buffer to make the disconnect happen mid-stream.
    with (assets / 'abandoned.jpg').open('wb') as f:
        f.truncate(16*1024*1024)
    with urllib.request.urlopen(f'http://127.0.0.1:{port}/asset/covers%2Fabandoned.jpg', timeout=5) as r:
        assert len(r.read(1024)) == 1024
    for _ in range(100):
        if (root / 'closed').exists():
            return
        time.sleep(.02)
    raise AssertionError('abandoned cover still holds an open file')


def main():
    with tempfile.TemporaryDirectory(prefix='jf-architecture-test-video-window-') as tmp:
        root = Path(tmp)
        lib = root / 'library'
        lib.mkdir()
        (lib / 'fixture.txt').write_text('isolated fixture', encoding='utf-8')
        proc, port, log = launch(probe_server(root), lib, root / 'home')
        try:
            assets = lib / '.douyin-nav-cache' / 'assets' / 'covers'
            assets.mkdir(parents=True, exist_ok=True)
            check_abort(root, assets, port)
            for name, size in [('wide', '640x360'), ('portrait', '360x640')]:
                subprocess.run(['ffmpeg', '-loglevel', 'error', '-nostdin', '-f', 'lavfi', '-i',
                                'testsrc2=size='+size, '-frames:v', '1', str(assets / (name+'.jpg'))],
                               timeout=15, check=True)
            with sync_playwright() as pw:
                browser = pw.chromium.launch(executable_path='/usr/bin/chromium', args=['--no-sandbox'])
                for width, height in [(1440, 900), (700, 850), (390, 844)]:
                    page = browser.new_page(viewport={'width': width, 'height': height})
                    page.set_default_timeout(12000)
                    exercise(page, f'http://127.0.0.1:{port}/')
                    page.close()
                browser.close()
        finally:
            stop(proc, log)


if __name__ == '__main__':
    main()
