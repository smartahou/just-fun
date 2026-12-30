#!/usr/bin/env python3
"""Isolated large-shelf regression. --large also crosses the old 50,000 entry ceiling."""
import json
import os
import pathlib
import sqlite3
import sys
import tempfile
import time
import urllib.parse
import urllib.request
import urllib.error
from playwright.sync_api import sync_playwright, expect
from isolated import BUILD, launch, stop, urlopen


CHROMIUM = os.getenv('CHROMIUM', '/usr/bin/chromium')


def check_window(page, grid):
    page.wait_for_function('!jfBooksLoading')
    ids = grid.evaluate_all('tiles=>tiles.map(t=>t.parentElement.dataset.jfBookRank)')
    print('mounted',len(ids),'tiles at width',page.viewport_size['width'],flush=True)
    assert 0 < len(ids) <= 120 and all(ids) and len(set(ids)) == len(ids), len(ids)
    expect(page.locator('#jfBooksPager:visible, #jfBooksMore:visible, [aria-label="书架页码"]:visible')).to_have_count(0)


def cross_batch(page, grid, ranked=False):
    # Measure the first two rows after reflow. The target tiles need not be
    # mounted until the scrollbar reaches them. Both sides of the initial
    # 120-book response must appear together without having to click a pager.
    page.evaluate("""async()=>{
      await new Promise(requestAnimationFrame);
      await new Promise(requestAnimationFrame);
      const tiles=[...document.querySelectorAll('#jfBooksGrid .jfBookTileWrap')];
      const first=tiles[0].getBoundingClientRect();
      const cols=tiles.findIndex(t=>t.getBoundingClientRect().top>first.top+1);
      if(cols<1)throw Error('Bookshelf did not render two rows');
      const stride=tiles[cols].getBoundingClientRect().top-first.top;
      const row=(Math.floor(119/cols)+Math.floor(120/cols))/2;
      const top=scrollY+first.top+stride*row+(first.height-innerHeight)/2;
      window.scrollTo({top,behavior:'instant'});
    }""")
    # Pinning the last volume at the top shifts all earlier volumes by one.
    for number in (119, 120) if ranked else (120, 121):
        tile = page.locator(f'#jfBooksGrid .jfBookTile[title="Volume-{number:06}.txt"]')
        expect(tile).to_be_in_viewport(timeout=15000)
    check_window(page, grid)


def check_shelf(page, base, count):
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.goto(base, wait_until='domcontentloaded')
    page.locator('#studioRailToggle').click()
    page.locator('[data-media-kind=books]').click()
    grid = page.locator('#jfBooksGrid .jfBookTile')
    first = page.locator('#jfBooksGrid .jfBookTile[title="Volume-000001.txt"]')
    last = page.locator(f'#jfBooksGrid .jfBookTile[title="Volume-{count:06}.txt"]')
    expect(first).to_be_in_viewport(timeout=30000)
    check_window(page, grid)
    first_id = first.locator('..').get_attribute('data-jf-book-rank')
    page.evaluate('''async id=>{
      const note={id:'test',quotes:[{bookId:id,chapter:0,text:'Example'}]};
      jfDeskWorkspace.notes.push(note);
      try { await jfShelfLoadReferences(); }
      finally { jfDeskWorkspace.notes.pop(); }
    }''',first_id)
    cross_batch(page, grid)

    # A single scrollbar jump should reach the last book, including --large.
    reads = []
    def track(request):
        if '/api/books?view=shelf' in request.url:
            reads.append(request.url)
    page.on('request', track)
    page.evaluate("window.scrollTo({top:document.documentElement.scrollHeight,behavior:'instant'})")
    expect(last).to_be_in_viewport(timeout=15000)
    expect(first).to_have_count(0)
    check_window(page, grid)
    page.remove_listener('request', track)
    assert len(reads)==1 and 'start='+str(count-120) in reads[0], reads
    print('PASS direct end, one read',flush=True)
    assert page.evaluate('id=>!!jfShelfLookup(id)',first_id)
    last_id = last.locator('..').get_attribute('data-jf-book-rank')
    last.click()
    expect(page.locator('#jfReadCenter:not(.jf-reading-opening) #jfReadText')).to_contain_text(
        f'Test chapter {count}', timeout=15000)
    page.locator('#jfReadBack').click()
    expect(page.locator('#jfReader')).to_be_hidden()
    expect(last).to_be_in_viewport()
    expect(last.locator('.jfBookReadingLabel')).to_have_count(1)
    # One tag on the final book must be available even after it leaves the DOM.
    last.locator('..').locator('.jfBookTagButton').click()
    dialog = page.locator('dialog.jfPrefDialog[open]')
    dialog.locator('form input').fill('来自末页')
    dialog.locator('form input').press('Enter')
    tag = page.locator('#jfBooksPreference .jfPrefChips button').filter(has_text='来自末页')
    expect(tag).to_have_count(1, timeout=15000)
    dialog.locator('header button').click()
    page.evaluate("window.scrollTo({top:0,behavior:'instant'})")
    expect(first).to_be_in_viewport(timeout=15000)
    expect(last).to_have_count(0)
    tag.click()
    expect(grid).to_have_count(1)
    assert grid.first.locator('..').get_attribute('data-jf-book-rank') == last_id
    check_window(page, grid)
    page.locator('#jfBooksPreference [aria-pressed=true]').click()
    expect(first).to_be_in_viewport()
    # Narrow a deep shelf to another long list. Measuring the new grid at
    # the previous scroll offset would request its tail before returning home.
    page.evaluate("window.scrollTo({top:document.documentElement.scrollHeight,behavior:'instant'})")
    expect(last).to_be_in_viewport(timeout=15000)
    reads.clear()
    page.on('request', track)
    page.evaluate("""()=>{
      const input=document.getElementById('jfBooksSearch');
      input.value='Volume-000';
      input.dispatchEvent(new Event('input',{bubbles:true}));
    }""")
    expect(first).to_be_in_viewport(timeout=15000)
    page.wait_for_function('!jfBooksLoading')
    page.remove_listener('request', track)
    assert len([u for u in reads if 'q=Volume-000' in u])==1, reads
    print('PASS deep shelf search, one read',flush=True)
    page.locator('#jfBooksSearch').fill('')
    page.wait_for_function("!jfBooksLoading && jfShelfPage.matches===jfShelfPage.total")
    # Changing folders must discard cached neighbours from the old result set.
    page.locator('#jfBooksFolders [title="Group 02"]').click()
    expect(grid.first).to_have_attribute('title', 'Volume-000002.txt')
    check_window(page, grid)
    assert grid.evaluate_all("tiles=>tiles.every(t=>Number(t.title.slice(7,13))%84===2)")
    page.locator('#jfBooksFolders [title="全部目录"]').click()
    expect(first).to_be_in_viewport()
    # Rapid filters during an outstanding request must display only the last one.
    search = page.locator('#jfBooksSearch')
    page.evaluate("""()=>{
      const old=window.fetch;
      window.fetch=async (...args)=>{
        if(String(args[0]).includes('q=Volume-000001')){
          window.fetch=old;
          await new Promise(resolve=>{window.releaseTestSearch=resolve});
        }
        return old(...args);
      }
    }""")
    search.fill('Volume-000001')
    page.wait_for_function('!!window.releaseTestSearch')
    search.fill(f'Volume-{count:06}')
    page.evaluate('window.releaseTestSearch();delete window.releaseTestSearch')
    expect(grid).to_have_count(1)
    expect(grid.first).to_have_attribute('title', f'Volume-{count:06}.txt')
    # Rank a result that would normally be far outside the mounted range.
    with page.expect_response('**/api/library-preference'):
        last.locator('..').locator('[data-jf-pref-top]').click()
    search.fill('')
    expect(first).to_be_in_viewport(timeout=15000)
    expect(grid.first).to_have_attribute('title', f'Volume-{count:06}.txt')
    pairs, votes = [], []
    def received(response):
        if 'view=pair' in response.url:
            pairs.append(response)
        if response.url.endswith('/api/library-preference'):
            votes.append(response)
    page.on('response', received)
    page.locator('#jfStartDuel').click()
    duel = page.locator('.jfDuelDialog')
    progress = duel.locator('.jfDuelCoverageText')
    expected = ' / '+str(count)
    expect(progress).to_have_text('已参与 0'+expected)
    titles = duel.locator('.jfDuelItem span')
    initial = titles.all_text_contents()
    duel.get_by_role('button', name='选 A').click()
    expect(progress).to_have_text('已参与 2'+expected)
    assert sorted(initial)!=sorted(titles.all_text_contents())
    duel.get_by_role('button', name='撤销').click()
    expect(progress).to_have_text('已参与 0'+expected)
    assert titles.all_text_contents()==initial
    duel.get_by_role('button', name='跳过').click()
    page.wait_for_function("old=>Array.from(document.querySelectorAll('.jfDuelItem span'),x=>x.textContent).sort().join()!==old.sort().join()",arg=initial)
    assert len(pairs)==3 and all(len(r.json()['books'])==2 and len(r.body())<4096 for r in pairs)
    assert len(votes)==2 and all(r.json()=={'ok':True} for r in votes)
    print('pair response bytes', [len(r.body()) for r in pairs], flush=True)
    page.remove_listener('response', received)
    duel.locator('header button').click()
    expect(duel).to_have_count(0)
    page.wait_for_function('!jfBooksLoading')
    page.set_viewport_size({'width':390,'height':844})
    expect(grid.first).to_be_in_viewport()
    cross_batch(page, grid, ranked=True)
    assert page.evaluate("document.documentElement.scrollWidth<=innerWidth")
    assert not errors, errors
    return last_id


def check_replacement_and_pdf():
    from PIL import Image
    with tempfile.TemporaryDirectory(prefix='jf-architecture-test-shelf-change-') as tmp:
        root = pathlib.Path(tmp)
        lib = root/'library'
        lib.mkdir()
        source = lib/'Replace.txt'
        source.write_bytes(b'First book')
        for i in range(121):
            (lib/f'Extra-{i}.txt').write_bytes(b'Extra')
        for color in ('red','blue'):
            Image.new('RGB',(300,410),color).save(lib/f'Manual-{color}.pdf')
        proc,port,log = launch(BUILD,lib,root/'home')
        try:
            base = f'http://127.0.0.1:{port}'
            def refresh():
                return json.loads(urlopen(base+'/api/books?view=shelf&q=Replace&refresh=1')[2])['books'][0]
            prior = refresh()
            source.write_bytes(b'Replacement from a different window')
            assert refresh()['id']==prior['id']
            body = {k:prior[k] for k in ('id','size','modified')}
            req = urllib.request.Request(base+'/api/books/delete',data=json.dumps(body).encode(),
                                         headers={'Content-Type':'application/json','Origin':base})
            try:
                urllib.request.urlopen(req,timeout=10)
                raise AssertionError('Stale deletion succeeded')
            except urllib.error.HTTPError as err:
                assert err.code==409,err
            assert source.read_bytes()==b'Replacement from a different window'
            with sync_playwright() as pw:
                browser = pw.chromium.launch(executable_path=CHROMIUM,args=['--no-sandbox'])
                try:
                    page = browser.new_page(viewport={'width':390,'height':844},has_touch=True)
                    page.goto(base,wait_until='domcontentloaded')
                    page.locator('#studioRailToggle').click()
                    page.locator('[data-media-kind=books]').click()
                    grid = page.locator('#jfBooksGrid .jfBookTile')
                    expect(grid.first).to_be_visible()
                    check_window(page, grid)
                    page.locator('#jfBooksSearch').fill('Manual-')
                    expect(grid).to_have_count(2)
                    page.locator('#jfStartDuel').click()
                    expect(page.locator('.jfDuelCoverageText')).to_have_text('已参与 0 / 2')
                    expect(page.locator('.jfDuelItem .jfBookCoverImage')).to_have_count(2, timeout=15000)
                    page.locator('.jfDuelDialog header button').click()
                    page.wait_for_function("![...jfPdfJsObservedCovers].some(c=>c.matches('.jfDuelItem'))")
                finally:
                    browser.close()
        finally:
            stop(proc,log)
    print('PASS same-path replacement protected and filtered PDF pair covers rendered')


def check_ids():
    with tempfile.TemporaryDirectory(prefix='jf-architecture-test-book-identity-') as tmp:
        root = pathlib.Path(tmp)
        lib = root/'library'
        lib.mkdir()
        source = lib/'Repeat.txt'
        source.write_bytes(b'First book')
        proc, port, log = launch(BUILD, lib, root/'home', flags=('--hash',))
        base = f'http://127.0.0.1:{port}'
        try:
            initial = json.loads(urlopen(base+'/api/books?refresh=1')[2])
            assert not initial.get('pdfCoverCacheId')
            first, = initial['books']
            source.write_bytes(b'New book!!')
            both = json.loads(urlopen(base+'/api/books?refresh=1')[2])['books']
            assert len(both)==2 and len({b['id'] for b in both})==2
            for b in both:
                expected = b'First book' if b['id']==first['id'] else b'New book!!'
                url = base+'/api/reading/chapter?chapter=0&id='+b['id']
                assert expected.decode() in json.loads(urlopen(url)[2])['text']
                assert (lib/b['managedName']).read_bytes()==expected
        finally:
            stop(proc,log)
        # Simulate an older library in which two books shared an ID.
        index = lib/'.douyin-nav-cache'/'reading'/'book-names.json'
        old = json.loads(index.read_bytes())
        for v in old['names'].values():
            v['id'] = first['id']
        index.write_text(json.dumps(old),encoding='utf8')
        proc, port, log = launch(BUILD, lib, root/'home')
        try:
            base = f'http://127.0.0.1:{port}'
            req = urllib.request.Request(base+'/api/books/delete', data=json.dumps({'id':first['id']}).encode(),
                                         headers={'Content-Type':'application/json','Origin':base})
            try:
                urllib.request.urlopen(req,timeout=10)
                raise AssertionError('Ambiguous delete succeeded')
            except urllib.error.HTTPError as err:
                assert err.code==409,err
            assert all((lib/b['managedName']).is_file() for b in both)
        finally:
            stop(proc,log)
    print('PASS same-name Hash imports stay distinct and ambiguous deletes fail closed')


def exercise():
    count = 50021 if '--large' in sys.argv else 1037
    with tempfile.TemporaryDirectory(prefix='jf-architecture-test-shelf-') as tmp:
        root = pathlib.Path(tmp)
        lib = root/'library'
        lib.mkdir()
        for i in range(1, count+1):
            folder = lib/('Group %02d' % (i % 84))
            folder.mkdir(exist_ok=True)
            (folder/f'Volume-{i:06}.txt').write_text(f'Test chapter {i}\n'*100, encoding='utf8')
        path = lib/('Group %02d' % (count % 84))/f'Volume-{count:06}.txt'
        cache = lib/'.douyin-nav-cache'/'book-stats-v1.sqlite'
        saved = path.read_bytes()
        for attempt in range(3):
            proc, port, log = launch(BUILD,lib,root/'home')
            try:
                base = f'http://127.0.0.1:{port}'
                def query(**params):
                    t = time.monotonic()
                    code, _, raw = urlopen(base+'/api/books?'+urllib.parse.urlencode({'view':'shelf',**params}), timeout=60)
                    assert code==200 and len(raw)<150000, (code,len(raw))
                    result = json.loads(raw)
                    assert result['ok'] and not result.get('truncated')
                    return result, round(1000*(time.monotonic()-t))
                result, elapsed = query()
                print('pass',attempt,'shelf ms',elapsed,'total',result['total'],flush=True)
                assert result['total']==count and len(result['books'])==120 and result['folderCount']==84
                assert len(result['folders'])==80 and len(query(dirs=2)[0]['folders'])==4
                if not attempt:
                    with sync_playwright() as pw:
                        browser = pw.chromium.launch(executable_path=CHROMIUM,args=['--no-sandbox'])
                        try:
                            last_id = check_shelf(browser.new_page(viewport={'width':1360,'height':800}),base,count)
                        finally:
                            browser.close()
                    assert path.read_bytes()==saved
                    assert query(folder='Group 02')[0]['matches']==len(list((lib/'Group 02').glob('*.txt')))
                    pair = query(view='pair',folder='Group 02')[0]
                    assert pair['total']==len(list((lib/'Group 02').glob('*.txt')))
                    assert len(pair['books'])==2 and all(b['relativeDir']=='Group 02' for b in pair['books'])
                    assert query(view='pair',tag='来自末页')[0]['books']==[]
                    assert query(view='desk',id=last_id)[0]['books'][0]['id']==last_id
                    assert query(view='tags')[0]['tagCounts']==[dict(tag='来自末页',count=1)]
                else:
                    last = query(tag='来自末页')[0]['books'][0]
                    assert last['id']==last_id and last['size']==len(saved)+9 and last['preference']
                    assert query(sort='pref')[0]['books'][0]['id']==last_id
                    assert query(refresh=1)[0]['total']==count
            finally:
                stop(proc,log)
            if attempt==0:
                if cache.exists():
                    with sqlite3.connect(cache) as db:
                        assert db.execute('select count(*) from stats').fetchone()[0]==count
                    db.close()
                    assert b'Volume-' not in cache.read_bytes()
                path.write_bytes(saved+b'new bytes')
            if attempt==1:
                cache.write_bytes(b'corrupt derived index')
    print('PASS continuous shelf, direct jump, folders, global tags, ranking, duel, rapid search, restart and corrupt-cache fallback')


if __name__=='__main__':
    check_ids()
    check_replacement_and_pdf()
    exercise()
