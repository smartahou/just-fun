#!/usr/bin/env python3
"""Bounded photo wall and filmstrip. Synthetic catalog and images, no personal files."""
import pathlib
import tempfile
from playwright.sync_api import sync_playwright
from isolated import BUILD, launch, stop


def exercise(page):
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.wait_for_function("typeof jfWithLibraryScroll==='function' && typeof jfBooksRender==='function'")
    page.route('**/api/data', lambda r: r.fulfill(status=304))
    svg = '<svg xmlns="http://www.w3.org/2000/svg" width="160" height="100"><rect width="160" height="100" fill="#446f9d"/></svg>'
    def thumb(route):
        i = int(route.request.url.rsplit('/', 1)[-1], 16)
        body = svg.replace('height="100"', 'height="300"') if 20000 < i < 40000 and i % 2 else svg
        route.fulfill(content_type='image/svg+xml', body=body)
    page.route('**/api/image-thumb/*', thumb)
    page.evaluate("""()=>{
        document.getElementById('jfAppSplash')?.remove();
        document.body.classList.remove('jfBooting','jfBooksMode','jfNotesMode');
        libraryMode='image';activeFolder='all';unifiedFavoriteOnly=false;allFolders=[];
        document.getElementById('search').value='';
        jfPrefSort.image=true;
        allItems=Array.from({length:50000},(_,i)=>({
            key:i.toString(16).padStart(16,'0'),kind:'image',relativeDir:'root',
            title:'pic'+String(i).padStart(5,'0'),originalName:'image'+i+'.png',
            mediaUrl:'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw=='
        }));
        window.wall=()=>[...document.querySelectorAll('#grid .pictureTile')];
        window.shown=()=>wall().filter(n=>{const r=n.getBoundingClientRect();return r.top>100&&r.bottom<innerHeight});
        window.strip=document.getElementById('photoFilmstrip');
        window.film=()=>[...strip.querySelectorAll('button[data-film-index]')];
        render();
    }""")
    page.wait_for_function('imageViewerList.length===50000&&shown().length>0')
    assert 1 < page.evaluate('wall().length') < 200
    assert page.evaluate("""()=>{
        setUnifiedSelectMode(true);
        document.querySelector('#unifiedSelectAll').click();
        const selected=mediaSelectedKeys.size;
        openUnifiedMove([...mediaSelectedKeys]);
        setUnifiedSelectMode(false);
        const keys=[allItems[40000].key,'missing',allItems[17].key,allItems[40000].key];
        return selected===50000&&document.querySelector('#unifiedMoveBack').hidden&&
            jfMediaItemsForKeys(keys).map(x=>x.key).join()===keys[0]+','+keys[2];
    }""")
    # A keyboard-focused row and a drag source must survive an arbitrary jump.
    page.evaluate("""()=>{
        window.originTile=shown()[0];
        originTile.querySelector('.jfMediaOpen').focus({preventScroll:true});
        window.sourceTile=shown().at(-1);
        sourceTile.dispatchEvent(new DragEvent('dragstart',{bubbles:true,cancelable:true,dataTransfer:new DataTransfer()}));
        if(!jfPrefDrag)throw Error('missing preference drag');
        scrollTo(0,document.documentElement.scrollHeight*.75);
    }""")
    page.wait_for_function('shown().some(n=>Number(n.dataset.pictureIndex)>37000)')
    assert page.evaluate('sourceTile.isConnected&&originTile.contains(document.activeElement)&&wall().length<200')
    page.evaluate("""()=>{
        sourceTile.dispatchEvent(new DragEvent('dragend',{bubbles:true}));
        document.activeElement.blur();
        setUnifiedSelectMode(true);
        window.selectedIndex=Number(shown()[0].dataset.pictureIndex);
        shown()[0].querySelector('.jfMediaOpen').click();
        scrollTo(0,document.documentElement.scrollHeight);
    }""")
    page.wait_for_function('wall().at(-1).dataset.pictureIndex==="49999"')
    assert page.evaluate('wall().at(-1).getBoundingClientRect().bottom<=innerHeight+2')
    assert page.evaluate('!sourceTile.isConnected&&!originTile.isConnected&&wall().length<200')
    page.evaluate('scrollTo(0,document.documentElement.scrollHeight*.75)')
    page.wait_for_function('shown().some(n=>Number(n.dataset.pictureIndex)===selectedIndex)')
    assert page.evaluate("""()=>{const n=shown().find(el=>Number(el.dataset.pictureIndex)===selectedIndex);
        return n.classList.contains('selected')&&n.querySelector('.jfMediaOpen').getAttribute('aria-pressed')==='true'&&n.querySelector('.jfPrefActions').inert;
    }""")
    y = page.evaluate('window.scrollY')
    page.evaluate('setUnifiedSelectMode(false);allItems.splice(0,1);render()')
    page.wait_for_function('shown().some(n=>Number(n.dataset.pictureIndex)>37000)')
    assert abs(page.evaluate('window.scrollY') - y) < 2
    assert page.evaluate('shown().every(n=>imageViewerList[n.dataset.pictureIndex].key===n.dataset.mediaKey)')
    page.evaluate("""()=>{
        const last=wall().at(-1);
        window.nextPhotoIndex=Number(last.dataset.pictureIndex)+1;
        last.querySelector('.jfMediaOpen').focus({preventScroll:true});
    }""")
    page.keyboard.press('ArrowRight')
    page.wait_for_function("Number(document.activeElement.closest('[data-picture-index]')?.dataset.pictureIndex)===nextPhotoIndex")
    assert page.evaluate('document.activeElement.getBoundingClientRect().top<innerHeight')
    print('PASS 50k photos, jump / selection / focus / preference drag / refresh', flush=True)

    page.evaluate('showImageViewer(47500)')
    page.wait_for_function('strip.querySelector(".isCurrent")?.dataset.filmIndex==="47500"')
    assert page.evaluate('film().length<40&&strip.scrollTop>3000000')
    page.evaluate("""()=>{
        strip.querySelector('.isCurrent').focus({preventScroll:true});
        strip.scrollTo({top:0,behavior:'instant'});
    }""")
    page.wait_for_function('film()[0].dataset.filmIndex==="0"')
    assert page.evaluate('strip.querySelector(".isCurrent")===document.activeElement&&film().length<40')
    page.keyboard.press('ArrowRight')
    page.wait_for_function('document.activeElement?.dataset.filmIndex==="47501"')
    assert page.evaluate('film().filter(n=>n.tabIndex===0).length===1')
    page.evaluate("strip.scrollTo({top:strip.scrollHeight,behavior:'instant'})")
    page.wait_for_function('film().at(-1).dataset.filmIndex==="49998"')
    page.locator('#photoFilmstrip [data-film-index="49998"]').click()
    page.wait_for_function('imageViewerIndex===49998&&film().length<40')
    page.keyboard.press('ArrowRight')
    page.wait_for_function('imageViewerIndex===0&&strip.scrollTop<10')
    page.evaluate('hideImageViewer()')
    assert page.evaluate('!film().length&&jfPhotoRailWindow===null')
    print('PASS bounded filmstrip, manual scroll / end / keyboard / wrap / cleanup', flush=True)

    page.set_viewport_size({'width': 390, 'height': 844})
    page.evaluate("""()=>{
        const slider=document.querySelector('#photoCellSize');
        slider.value='110';slider.dispatchEvent(new Event('input'));
        document.querySelector('#photoRatio').click();
        document.documentElement.toggleAttribute('data-jf-glass',true);
    }""")
    page.wait_for_function('photoOriginalRatio&&shown().some(n=>n.querySelector("img").naturalWidth===160)')
    page.evaluate('scrollTo(0,document.documentElement.scrollHeight)')
    page.wait_for_function("""()=>{
        const tile=wall().at(-1);
        return tile.dataset.pictureIndex==='49998'&&tile.querySelector('img').naturalWidth===160&&
            tile.getBoundingClientRect().bottom<=innerHeight+2;
    }""")
    assert page.evaluate("""()=>{
        const img=wall().at(-1).querySelector('img'),r=img.getBoundingClientRect();
        return r.top>=0&&r.bottom<=innerHeight+2&&Math.abs(r.width/r.height-1.6)<.02&&wall().length<100;
    }""")
    page.evaluate('showImageViewer(42000)')
    page.wait_for_function('film().length>1&&strip.querySelector(".isCurrent")?.dataset.filmIndex==="42000"')
    assert page.evaluate("""()=>{
        const a=strip.getBoundingClientRect(),b=strip.querySelector('.isCurrent').getBoundingClientRect();
        return b.top>a.top&&b.bottom<a.bottom&&film().length<40;
    }""")
    assert page.evaluate("""()=>{
        const key=photoCurrentItem().key,title=document.querySelector('#assetViewImg').alt;
        allItems.shift();render();
        return imageViewerIndex===41999&&photoCurrentItem().key===key&&
            document.querySelector('#assetViewImg').alt===title&&strip.querySelector('.isCurrent').dataset.filmIndex==='41999';
    }""")
    page.evaluate("allItems.splice(imageViewerIndex,1);render()")
    assert page.evaluate("!document.getElementById('assetView').classList.contains('open')")
    page.evaluate("scrollTo(0,document.documentElement.scrollHeight*.62)")
    page.wait_for_function('shown().some(n=>n.querySelector("img").naturalHeight===300)')
    for _ in range(5):
        page.evaluate('scrollBy(0,480)')
        page.wait_for_timeout(100)
    page.wait_for_function('shown().some(n=>n.querySelector("img").naturalHeight===300)')
    page.evaluate("""()=>{
        setUnifiedSelectMode(true);
        document.getElementById('unifiedSelectAll').click();
        const tile=shown()[0];
        window.beforeKey=tile.dataset.mediaKey;
        tile.querySelector('.jfMediaOpen').focus({preventScroll:true});
        allItems.shift();render();
    }""")
    page.wait_for_function('shown().some(n=>n.querySelector("img").naturalHeight===300)')
    assert page.evaluate("""()=>{
        const tile=document.activeElement.closest('.pictureTile');
        return tile?.dataset.mediaKey===beforeKey&&photoSelectedKeys.size===allItems.length&&
            Math.abs(tile.getBoundingClientRect().top)<innerHeight;
    }""")
    page.evaluate("setUnifiedSelectMode(false); document.getElementById('search').value='pic002';render()")
    assert page.evaluate('wall().length===100&&wall().every(n=>n.dataset.mediaKey===imageViewerList[n.dataset.pictureIndex].key)')
    print('PASS mixed aspect refresh / open viewer identity / external deletion / search', flush=True)
    page.evaluate("document.getElementById('search').value='';allItems=allItems.slice(0,5);render();showImageViewer(2)")
    assert page.evaluate('photoObserver===null&&wall().length===5&&film().length===5')
    page.evaluate("""()=>{
        hideImageViewer();
        allFolders=[{relativeDir:'source',parentDir:'all',originalName:'source',readOnly:true}];
        allItems.forEach((item,i)=>{item.relativeDir='source/album/'+i;item.favorite=i===3;});
        unifiedFavoriteOnly=true;render();
    }""")
    assert page.locator('#folderTiles .photoAlbumCount').inner_text() == '1 张照片'
    assert page.locator('#folderTiles .photoAlbumMosaic img').count() == 1
    page.evaluate("libraryMode='video';render()")
    assert page.evaluate('!wall().length')
    assert not errors, errors
    print('PASS narrow glass layout / original ratio / small albums', flush=True)


def main():
    with tempfile.TemporaryDirectory(prefix='jf-architecture-test-photo-window-') as tmp:
        root = pathlib.Path(tmp)
        lib = root / 'library'
        lib.mkdir()
        (lib / 'fixture.txt').write_text('isolated fixture', encoding='utf-8')
        proc, port, log = launch(BUILD, lib, root / 'home')
        try:
            with sync_playwright() as pw:
                browser = pw.chromium.launch(headless=True, executable_path='/usr/bin/chromium', args=['--no-sandbox'])
                page = browser.new_page(viewport={'width': 1280, 'height': 800})
                page.set_default_timeout(8000)
                page.goto(f'http://127.0.0.1:{port}/', wait_until='domcontentloaded')
                exercise(page)
                browser.close()
        finally:
            stop(proc, log)


if __name__ == '__main__':
    main()
