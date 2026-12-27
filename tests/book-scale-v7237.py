#!/usr/bin/env python3
"""Isolated large-shelf regression. --large also crosses the old 50,000 entry ceiling."""
import json
import math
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


def check_shelf(page, base, count):
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.goto(base, wait_until='domcontentloaded')
    page.locator('#studioRailToggle').click()
    page.locator('[data-media-kind=books]').click()
    grid = page.locator('#jfBooksGrid .jfBookTile')
    pager = page.locator('#jfBooksPager')
    expect(grid).to_have_count(120, timeout=30000)
    expect(pager).to_be_visible()
    first_id = grid.first.locator('..').get_attribute('data-jf-book-rank')
    page.evaluate('''async id=>{
      const note={id:'test',quotes:[{bookId:id,chapter:0,text:'Example'}]};
      jfDeskWorkspace.notes.push(note);
      await jfShelfLoadReferences();
      jfDeskWorkspace.notes.pop();
    }''',first_id)
    pages = math.ceil(count / 120)
    expect(pager.locator('span')).to_have_text('/ '+str(pages))
    pager.locator('input').fill(str(pages))
    pager.locator('input').press('Enter')
    expect(grid).to_have_count(count % 120 or 120)
    expect(grid.last).to_have_attribute('title', f'Volume-{count:06}.txt')
    assert page.evaluate('id=>!!jfShelfLookup(id)',first_id)
    last_id = grid.last.locator('..').get_attribute('data-jf-book-rank')
    grid.last.click()
    page.wait_for_function("jfDeskBook && !jfReader.hidden && jfDeskOutline && !jfDeskRestoring")
    page.locator('#jfReadBack').click()
    page.wait_for_function("jfReader.hidden")
    expect(pager.locator('input')).to_have_value(str(pages))
    page.wait_for_function('id=>!!jfDeskWorkspace.progress[id]',arg=last_id)
    # One tag on the last page must appear in the global filter on the first.
    page.evaluate("""async id=>{
      await jfPrefPost({action:'tags',kind:'books',tag:'来自末页',ids:[id],add:true});
      await jfBooksLoad(false,true)
    }""", last_id)
    pager.locator('input').fill('1')
    pager.locator('input').press('Enter')
    expect(grid).to_have_count(120)
    page.locator('#jfBooksPreference .jfPrefChips button').filter(has_text='来自末页').click()
    expect(grid).to_have_count(1)
    assert grid.first.locator('..').get_attribute('data-jf-book-rank') == last_id
    expect(pager).to_be_hidden()
    page.locator('#jfBooksPreference [aria-pressed=true]').click()
    expect(grid).to_have_count(120)
    # Rapid filters during an outstanding request must display only the last one.
    search = page.locator('#jfBooksSearch')
    page.evaluate("""()=>{
      const old=window.fetch;
      window.fetch=async (...args)=>{
        if(String(args[0]).includes('q=Volume-000001'))await new Promise(r=>setTimeout(r,400));
        return old(...args);
      }
    }""")
    search.fill('Volume-000001')
    page.wait_for_function('jfBooksLoading')
    search.fill(f'Volume-{count:06}')
    expect(grid).to_have_count(1)
    expect(grid.first).to_have_attribute('title', f'Volume-{count:06}.txt')
    search.fill('')
    expect(grid).to_have_count(120)
    page.evaluate("""async id=>{
      jfPrefSort.books=true;
      await jfPrefCommitOrder({action:'top',kind:'books',moved:id})
    }""", last_id)
    expect(grid.first).to_have_attribute('title', f'Volume-{count:06}.txt')
    pairs, votes = [], []
    def received(response):
        if 'view=pair' in response.url:
            pairs.append(response)
        if response.url.endswith('/api/library-preference'):
            votes.append(response)
    page.on('response', received)
    page.evaluate("jfPrefDuel('books')")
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
    expect(pager).to_be_in_viewport(ratio=.98)
    pager.locator('button').last.click()
    expect(pager.locator('input')).to_have_value('2')
    page.wait_for_function("jfShelfPage.page===2&&!jfBooksLoading")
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
                browser = pw.chromium.launch(executable_path='/usr/bin/chromium',args=['--no-sandbox'])
                try:
                    page = browser.new_page(viewport={'width':390,'height':844},has_touch=True)
                    page.goto(base,wait_until='domcontentloaded')
                    page.locator('#studioRailToggle').click()
                    page.locator('[data-media-kind=books]').click()
                    grid = page.locator('#jfBooksGrid .jfBookTile')
                    expect(grid).to_have_count(120)
                    page.locator('#jfBooksSearch').fill('Manual-')
                    expect(grid).to_have_count(2)
                    page.evaluate("jfPrefDuel('books')")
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
                        browser = pw.chromium.launch(executable_path='/usr/bin/chromium',args=['--no-sandbox'])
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
    print('PASS bounded shelf, paging, global tags, ranking, duel, rapid search, restart and corrupt-cache fallback')


if __name__=='__main__':
    check_ids()
    check_replacement_and_pdf()
    exercise()
