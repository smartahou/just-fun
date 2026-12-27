"""Exercise real PDF.js range traffic, cover cancellation and reader bitmap budgets."""
from pathlib import Path
import argparse
import tempfile

from PIL import Image
from playwright.sync_api import sync_playwright

from isolated import BUILD, launch, sha, stop


def shelf(page, port):
    page.goto(f'http://127.0.0.1:{port}/', wait_until='domcontentloaded')
    page.wait_for_function("!document.body.classList.contains('jfBooting')")
    page.locator('#studioRailToggle').click()
    page.locator('[data-media-kind=books]').click()
    page.locator('.jfBookTile .jfBookCoverImage').first.wait_for()
    page.wait_for_function('jfPdfJsCoverWorking===0')


def traffic(page):
    session = page.context.new_cdp_session(page)
    rows = {}

    def response(event):
        if '/api/reading/pdf?' in event['response']['url']:
            rows[event['requestId']] = [event['response']['status'], 0]

    def received(event):
        if event['requestId'] in rows:
            rows[event['requestId']][1] += event['dataLength']

    session.on('Network.responseReceived', response)
    session.on('Network.dataReceived', received)
    session.send('Network.enable')
    session.send('Network.setCacheDisabled', {'cacheDisabled': True})
    return rows


def partial(rows, size, label):
    count = sum(row[1] for row in rows.values())
    assert any(status == 206 for status, _ in rows.values()), rows
    assert 0 < count < size // 2, rows
    print(f'PASS {label} received {count:,} of {size:,} PDF bytes')
    rows.clear()


def check_reader(page, limit):
    page.locator('.jfBookTile').first.click()
    page.wait_for_function("jfPdfJsState.pages.get(jfDeskChapter)?.status==='ready' && !jfPdfJsState.active")
    page.evaluate('jfPdfJsPage(21,true)')
    page.wait_for_function("jfPdfJsState.pages.get(21)?.status==='ready'")
    page.evaluate('jfDeskPdfScale(2)')
    page.locator('#jfPdfSharpen').click()
    page.wait_for_function("""()=>jfPdfJsState.sharp && !jfPdfJsState.active &&
        jfPdfJsState.pages.get(21)?.status==='ready'""")
    for index in [22, 23, 24, 23, 22]:
        page.evaluate('i=>jfPdfJsPage(i,true)', index)
        page.wait_for_function("""i=>jfDeskChapter===i && !jfPdfJsState.raf &&
            !jfPdfJsState.active && jfPdfJsState.pages.get(i)?.status==='ready'""", arg=index)
        result = page.evaluate("""()=>{const s=jfPdfJsState,r=s.pages.get(jfDeskChapter);
            const pixels=c=>c?c.width*c.height:0;
            return [s.pages.size,pixels(r.canvas),
              [...s.pages.values()].reduce((n,p)=>n+pixels(p.canvas),0),jfPdfJsPagePosition(r)]}""")
        assert result[0] == 10 and limit * .95 < result[1] <= limit, result
        assert result[2] <= limit * 3 and abs(result[3] - 18) <= 2, result
    print('PASS 200% zoom, scan sharpening, backtracking and retained pixel budget', result)
    assert page.evaluate('jfDeskCloseReader()')
    page.locator('.jfBookTile .jfBookCoverImage').first.wait_for()
    assert page.evaluate('!jfPdfJsState.pages.size && !jfPdfJsState.active')


def late_cancel(page):
    # Reproduce an image Range still in flight after the document has opened.
    # A tablet has one slot, so a lost completion stalls every remaining book.
    result = page.evaluate("""async()=>{
      jfPdfJsCoverScope();jfPdfJsResetCovers();jfPdfJsCovers.clear();
      const original=jfPdfJsRenderCover,fetch=window.fetch,order=[],blocked=[];
      const host=document.createElement('div');host.style.cssText='position:fixed;left:0;top:0';
      document.body.append(host);
      function add(id){
        const el=document.createElement('section');el.id=id;
        el.style.cssText='width:32px;height:32px;overflow:hidden';
        if(id==='duel')el.className='jfDuelItem';
        if(id==='offscreen')el.style.transform='translateY(5000px)';
        host.append(el);
        jfPdfJsObserveCover(jfBooks[0],el);
        return el;
      }
      const wait=async check=>{
        for(let i=0;i<600&&!check();i++)await new Promise(r=>setTimeout(r,20));
      };
      jfPdfJsRenderCover=job=>{order.push(job.cover.id);return original(job);};
      const first=add('first');
      window.fetch=(url,options)=>{
        if(!jfPdfJsCoverJobs.get(first)?.render||!options?.headers?.has('Range'))return fetch(url,options);
        const signal=options.signal;
        blocked.push(signal);
        return new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(signal.reason),{once:true}));
      };
      try{
        await wait(()=>blocked.length);
        const shelf=add('shelf'),removed=add('removed'),offscreen=add('offscreen'),duel=add('duel');
        await wait(()=>jfPdfJsCoverJobs.has(duel));
        jfPdfJsResetCovers(removed);jfPdfJsResetCovers(offscreen);
        offscreen.style.transform='';
        jfPdfJsResetCovers(first);
        await wait(()=>!jfPdfJsCoverWorking&&!jfPdfJsCoverJobs.size);
        return {order,aborted:blocked.length>0&&blocked.every(s=>s.aborted),
          loaded:[duel,shelf].every(el=>!!el.querySelector('.jfBookCoverImage')),
          idle:!jfPdfJsCoverWorking&&!jfPdfJsCoverJobs.size&&!jfPdfJsObservedCovers.size};
      }finally{
        window.fetch=fetch;jfPdfJsRenderCover=original;
        jfPdfJsResetCovers(host);host.remove();
      }
    }""")
    assert result == {'order': ['first', 'duel', 'shelf'], 'aborted': True,
                      'loaded': True, 'idle': True}, result
    print('PASS in-flight image cancellation, scoped cleanup and duel priority on one slot')


def early_cancel(page):
    # A click on a new book can dispose of the thumbnail during its first
    # fetch, before PDF.js has issued the corresponding read on the worker.
    result = page.evaluate("""async()=>{
      jfPdfJsCoverScope();jfPdfJsResetCovers();jfPdfJsCovers.clear();
      const original=window.fetch,host=document.createElement('div');
      document.body.append(host);
      const calls=[],signals=[];
      const book=jfBooks[0];
      const wait=async check=>{
        for(let i=0;i<300&&!check();i++)await new Promise(resolve=>setTimeout(resolve,20));
        if(!check())throw Error('cover queue stalled');
      };
      try{
        for(const mode of ['cancel','stale','normal']){
          const cover=document.createElement('span');host.append(cover);
          cover.__jfCoverBook=book;
          window.fetch=(url,options)=>{
            if(!String(url).includes('/api/reading/pdf?'))return original(url,options);
            calls.push(options.headers.get('Range'));
            if(mode==='normal')return original(url,options);
            signals.push(options.signal);
            if(mode==='stale')return Promise.resolve(new Response(null,{status:409}));
            const response=original(url,options);
            queueMicrotask(()=>jfPdfJsResetCovers(cover));
            return response;
          };
          jfPdfJsQueueCover(cover);
          await wait(()=>!jfPdfJsCoverWorking&&!jfPdfJsCoverJobs.size);
          if(!!cover.querySelector('img')!==(mode==='normal'))throw Error('unexpected preview');
        }
        return [calls.length>=3&&calls.every(Boolean),signals.length>=2&&signals.every(s=>s.aborted)];
      }finally{window.fetch=original;jfPdfJsResetCovers(host);host.remove();}
    }""")
    assert result == [True, True], result
    print('PASS early range cancellation, stale preview rejected and next cover rendered')


def run(browser, root, lib, size, protected=False, large=False):
    flags = ['--pwd'] if protected else []
    proc, port, log = launch(BUILD, lib, root / ('locked' if protected else 'home'),
                             flags=flags, password='test-pdf-budget' if protected else None)
    try:
        page = browser.new_page(viewport={'width': 1160, 'height': 800})
        page.add_init_script("Object.defineProperty(navigator,'deviceMemory',{value:8})")
        errors = []
        page.on('pageerror', lambda e: errors.append(str(e)))
        rows = traffic(page)
        shelf(page, port)
        if protected:
            assert page.evaluate("!jfPdfJsCacheId && !jfPdfJsCoverDb")
            assert page.evaluate("async()=>!(await indexedDB.databases()).some(d=>d.name==='jf-pdf-covers')")
            print('PASS password library never opens a persistent cover cache')
            return
        partial(rows, size, 'cold shelf')
        assert page.evaluate('!!jfPdfJsCacheId')
        assert page.evaluate("""async()=>{const b=jfBooks[0],key=jfPdfJsCoverKey(b);
            return !!await jfPdfJsStoredCover(key) &&
              !await jfPdfJsStoredCover(jfPdfJsCoverKey({...b,modified:b.modified+1})) &&
              !await jfPdfJsStoredCover(jfPdfJsCoverKey({...b,size:b.size+1}))}""")
        shelf(page, port)
        assert not rows, rows
        print('PASS reload hits local JPEG cache, changed file metadata misses')
        page.locator('.jfBookTile').first.click()
        page.wait_for_function("jfPdfJsState.pages.get(0)?.status==='ready' && !jfPdfJsState.active")
        page.wait_for_timeout(600)
        partial(rows, size, 'first visible pages')
        if large:
            page.evaluate('jfPdfJsPage(95,true)')
            page.wait_for_function("jfPdfJsState.pages.get(95)?.status==='ready' && !jfPdfJsState.active")
            partial(rows, size, 'jump to page 96')
        assert page.evaluate('jfDeskCloseReader()')
        page.locator('.jfBookTile .jfBookCoverImage').first.wait_for()
        # Pause both workers at a Range request. PDF.js can leave its loading
        # promise unresolved if destroyed here, permanently stealing a slot.
        assert page.evaluate("""async()=>{
          await jfPdfJsGetModule();
          jfPdfJsCoverScope();
          const fetch=window.fetch,blocked=[];
          window.fetch=(url,options)=>{
            if(!String(url).includes('/api/reading/pdf?')||!options?.headers?.has('Range'))
              return fetch(url,options);
            const signal=options.signal;
            blocked.push(signal);
            return new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(signal.reason),{once:true}));
          };
          const host=document.createElement('div');document.body.append(host);
          for(let i=0;i<30;i++){
            const el=document.createElement('span');host.append(el);
            el.__jfCoverBook=jfBooks[0];jfPdfJsQueueCover(el);
          }
          for(let i=0;i<250&&blocked.length<2;i++)await new Promise(r=>setTimeout(r,20));
          const jobs=[...jfPdfJsCoverJobs.values()];
          const ok=jobs.length===30&&jobs.filter(j=>j.task).length===2&&jfPdfJsCoverWorking===2&&blocked.length===2;
          jfPdfJsResetCovers();host.remove();
          window.fetch=fetch;
          for(let i=0;i<250&&jfPdfJsCoverWorking;i++)await new Promise(r=>setTimeout(r,20));
          return ok&&!jfPdfJsCoverJobs.size&&!jfPdfJsCoverWorking&&blocked.every(s=>s.aborted);
        }""")
        page.wait_for_function('!jfPdfJsCoverWorking')
        assert page.evaluate('!jfPdfJsCovers.size')
        page.evaluate('jfBooksRender()')
        page.locator('.jfBookTile .jfBookCoverImage').first.wait_for()
        print('PASS cancelled running and queued covers release all slots')
        early_cancel(page)
        page.close()
        for low in [False, True]:
            page = browser.new_page(viewport={'width': 1160, 'height': 800}, has_touch=low)
            page.add_init_script("Object.defineProperty(navigator,'deviceMemory',{value:%d})" % (4 if low else 8))
            page.on('pageerror', lambda e: errors.append(str(e)))
            shelf(page, port)
            assert page.evaluate('jfPdfJsConcurrency') == (1 if low else 2)
            if low:
                late_cancel(page)
            check_reader(page, 8000000 if low else 14000000)
            page.close()
        assert not errors, errors
    finally:
        page.close()
        stop(proc, log)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--large', action='store_true', help='use a synthetic ~310 MB, 108-page scan')
    large = parser.parse_args().large
    with tempfile.TemporaryDirectory(prefix='jf-architecture-test-pdf-budget-') as tmp, sync_playwright() as pw:
        root = Path(tmp)
        lib = root / 'media'
        lib.mkdir()
        pdf = lib / 'large.pdf'
        scan = Image.effect_noise((2100, 2970) if large else (920, 1310), 45)
        scan.save(pdf, 'PDF', save_all=True, append_images=[scan] * (107 if large else 43))
        size = pdf.stat().st_size
        assert size > 20_000_000
        before = sha(pdf)
        browser = pw.chromium.launch(executable_path='/usr/bin/chromium', args=['--no-sandbox'])
        run(browser, root, lib, size, large=large)
        assert before == sha(pdf)
        locked = root / 'private-library'
        locked.mkdir()
        scan.save(locked / 'private.pdf', 'PDF')
        run(browser, root, locked, size, True)
        browser.close()


if __name__ == '__main__':
    main()
