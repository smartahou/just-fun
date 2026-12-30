"""Library thumbnails survive a port and browser change without reading PDFs."""
from contextlib import contextmanager
from pathlib import Path
from tempfile import TemporaryDirectory
from io import BytesIO
import os
import json
import sqlite3
import time
import zipfile

from PIL import Image
from playwright.sync_api import sync_playwright
from isolated import BUILD, launch, stop, urlopen


def fixtures(lib):
    lib.mkdir()
    for i in range(8):
        image = Image.new('RGB', (380, 620), (i*28, 90, 100))
        image.save(lib/f'Book-{i}.pdf', 'PDF')
    blob = BytesIO()
    image.save(blob, 'JPEG')
    with zipfile.ZipFile(lib/'Book-8.epub', 'w') as z:
        z.writestr('META-INF/container.xml', '<container><rootfiles><rootfile full-path="OPS/package.opf"/></rootfiles></container>')
        z.writestr('OPS/package.opf','<package><manifest><item id="cover" href="cover.jpg" media-type="image/jpeg" properties="cover-image"/></manifest></package>')
        z.writestr('OPS/cover.jpg', blob.getvalue())
    for i in range(130):
        (lib/f'Volume-{i}.txt').write_text('Synthetic')


@contextmanager
def server(lib, flags=()):
    proc, port, log = launch(BUILD, lib, lib.parent/'home',flags=flags)
    try:
        yield f'http://127.0.0.1:{port}'
    finally:
        stop(proc,log)


def shelf(browser, base, hold=False):
    # A new nonpersistent context also rules out HTTP and IndexedDB hits.
    page = browser.new_page(viewport={'width':1360,'height':880},reduced_motion='reduce')
    page.on('pageerror', lambda e: print('page error:', e))
    page.goto(base,wait_until='domcontentloaded')
    page.wait_for_function("!document.body.classList.contains('jfBooting')")
    page.evaluate("""hold=>{
      const original=window.fetch;
      window.ranges=[];
      window.batches=[];
      const gate=new Promise(resolve=>window.unblock=resolve);
      window.fetch=async (url,opts)=>{
        if(String(url).includes('/api/reading/pdf?')){
          ranges.push(new URL(url,location.href).searchParams.get('id'));
          if(hold)await gate;
        }
        if(String(url).includes('/api/books/previews'))batches.push(JSON.parse(opts.body).op);
        return original(url,opts);
      };
    }""", hold)
    page.locator('#studioRailToggle').click()
    page.locator('[data-media-kind=books]').click()
    page.wait_for_function("jfBooks.length>=9 && !jfBooksLoading")
    return page


def ready(page, count=8):
    page.wait_for_function("""n=>document.querySelectorAll('#jfBooksGrid img[src^="data:image/jpeg"]').length===n""",
                           arg=count, timeout=30000)


def saved(db, expected):
    until=time.monotonic()+10
    while time.monotonic()<until:
        if db.is_file():
            try:
                con=sqlite3.connect(db.as_uri()+'?mode=ro',uri=True)
                try:
                    if con.execute('select count(*) from covers').fetchone()[0]==expected:
                        return
                finally:
                    con.close()
            except sqlite3.Error:
                pass
        time.sleep(.05)
    raise AssertionError('expected stored previews: '+str(expected))


def run(browser, root):
    lib=root/'library'
    fixtures(lib)
    db=lib/'.just-fun-cache'/'book-covers-v1.sqlite'
    with server(lib) as first:
        p=shelf(browser,first)
        ready(p)
        saved(db,9)
        assert p.evaluate('ranges[0]===jfBooks[0].id && new Set(ranges).size===8')
        assert p.evaluate('batches.filter(b=>b==="read").length<8')
        scope=p.evaluate('jfPdfJsCacheId')
        p.close()
    with server(lib) as second:
        assert first!=second
        p=shelf(browser,second)
        ready(p)
        assert p.evaluate('jfPdfJsCacheId')==scope
        assert not p.evaluate('ranges') and p.evaluate('batches.includes("read")')
        assert p.evaluate("""async()=>{
          const b=jfBooks[0], key=jfPdfJsCoverKey(b);
          const send=(library,items)=>fetch('/api/books/previews',{method:'POST',
            headers:{'Content-Type':'application/json'},body:JSON.stringify({library,items,op:'read'})});
          const stale=await send(jfPdfJsCacheId,[{id:b.id,key:key+'0'}]);
          return !(await stale.json()).images[b.id] && (await send('different',[{id:b.id,key}])).status===409;
        }""")
        p.close()
        print('PASS changed port and clean browser, eight PDF hits, zero PDF reads, stale keys rejected')
    # Both renderer slots are blocked. All six warm thumbnails must still appear.
    for i in (0,1):
        Image.new('RGB',(900,720),(248,85,20)).save(lib/f'Book-{i}.pdf','PDF')
    with server(lib) as third:
        p=shelf(browser,third,True)
        ready(p,6)
        p.wait_for_function("ranges.length>0")
        assert p.evaluate('ranges.every(id=>jfBooks.slice(0,2).some(b=>b.id===id))')
        p.evaluate('unblock()')
        ready(p)
        assert p.evaluate('new Set(ranges).size===2')
        p.close()
        print('PASS six hits bypass blocked renders, only two modified books reread')
    protected=root/'private'
    protected.mkdir()
    Image.new('RGB',(420,630),'blue').save(protected/'example.pdf','PDF')
    with server(protected,('--hash',)) as url:
        body=json.loads(urlopen(url+'/api/books?view=shelf')[2])
        assert 'pdfCoverCacheId' not in body
        assert urlopen(url+'/api/books/previews',headers={'Content-Type':'application/json','Origin':url},
                       method='POST')[0]==403
        assert not (protected/'.just-fun-cache'/db.name).exists()
        print('PASS Hash library declines disk previews')


if __name__=='__main__':
    with TemporaryDirectory(prefix='jf-architecture-test-previews-') as tmp,sync_playwright() as pw:
        with pw.chromium.launch(executable_path=os.getenv('CHROMIUM','/usr/bin/chromium'),args=['--no-sandbox']) as browser:
            run(browser,Path(tmp))
