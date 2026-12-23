#!/usr/bin/env python3
"""Real Chromium: preserve viewport across list mutations and virtual-window rebuilds.
Synthetic client records only; no user files and no dependency on FFmpeg."""
import pathlib,tempfile
from playwright.sync_api import sync_playwright
from isolated import ROOT,launch,stop

def main():
    with tempfile.TemporaryDirectory(prefix='jf-architecture-test-scroll-') as tmp:
        root=pathlib.Path(tmp);lib=root/'library';lib.mkdir()
        (lib/'sample.txt').write_text('isolated scroll fixture',encoding='utf-8')
        proc=log=None
        try:
            proc,port,log=launch(ROOT/'dist/douyin.js',lib,root/'home')
            with sync_playwright() as pw:
                browser=pw.chromium.launch(headless=True,executable_path='/usr/bin/chromium',args=['--no-sandbox'])
                page=browser.new_page(viewport={'width':1280,'height':800})
                page.goto(f'http://127.0.0.1:{port}/',wait_until='domcontentloaded')
                page.wait_for_function("typeof jfWithLibraryScroll==='function' && typeof jfBooksRender==='function'")
                page.route('**/api/data',lambda route:route.fulfill(status=304))
                page.evaluate("""()=>{
                    document.getElementById('jfAppSplash')?.remove();
                    document.body.classList.remove('jfBooting','jfBooksMode','jfNotesMode');
                    libraryMode='video';activeFolder='all';selectedCreator='';unifiedFavoriteOnly=false;
                    document.getElementById('search').value='';
                    allItems=Array.from({length:546},(_,i)=>({key:i.toString(16).padStart(16,'0'),kind:'video',relativeDir:'root',title:'视频 '+i,originalName:'video'+i+'.mp4',resolution:i%3?'720x1280':'1280x720',rating:4,modifiedTimeMs:i,mediaUrl:'/media/fixture'}));
                    allFolders=[];render();
                    if(!jfPrefSort.video)throw Error('new video library must start in preference order');
                }""")
                page.evaluate("window.scrollTo(0,3600)")
                page.wait_for_timeout(180)
                y=page.evaluate('window.scrollY');assert y>3000,y
                page.evaluate("""()=>{const item=currentRenderedItems[30];item.preference={score:500,at:Date.now(),count:1};jfRenderKeepScroll()}""")
                page.wait_for_timeout(150)
                assert abs(page.evaluate('window.scrollY')-y)<=2,'rank change must preserve scroll'
                page.evaluate("allItems.splice(12,1);render()")
                page.wait_for_timeout(150)
                assert abs(page.evaluate('window.scrollY')-y)<=2,'delete must preserve scroll'
                page.evaluate("allItems[40].relativeDir='data';activeFolder='root';render()")
                page.wait_for_timeout(150)
                assert abs(page.evaluate('window.scrollY')-y)<=2,'move must preserve scroll'
                # Drive native drag events through the actual capture handlers.
                # The source node must survive crossing the virtualized viewport.
                page.evaluate("""()=>{
                    const source=[...document.querySelectorAll('#grid [data-media-key]')].find(el=>{const r=el.getBoundingClientRect();return r.top>100&&r.bottom<innerHeight;});
                    if(!source)throw Error('no visible drag source');
                    window.jfTestDragSource=source;
                    source.dispatchEvent(new DragEvent('dragstart',{bubbles:true,cancelable:true,dataTransfer:new DataTransfer()}));
                    if(unifiedDragKeys.length!==1||unifiedDragKeys[0]!==source.dataset.mediaKey)throw Error('single ranked video lost folder drag');
                    document.body.dispatchEvent(new DragEvent('dragover',{bubbles:true,cancelable:true,clientX:640,clientY:innerHeight-2,dataTransfer:new DataTransfer()}));
                }""")
                page.wait_for_timeout(1300)
                assert page.evaluate('window.scrollY')>y+500,'bottom edge must scroll'
                assert page.evaluate('jfTestDragSource.isConnected'),'virtual source row must survive'
                page.evaluate("""()=>document.body.dispatchEvent(new DragEvent('dragover',{bubbles:true,cancelable:true,clientX:640,clientY:2,dataTransfer:new DataTransfer()}))""")
                lower=page.evaluate('window.scrollY')
                page.wait_for_timeout(800)
                assert page.evaluate('window.scrollY')<lower-300,'top edge must scroll'
                page.evaluate("""()=>document.body.dispatchEvent(new DragEvent('dragover',{bubbles:true,cancelable:true,clientX:640,clientY:innerHeight/2,dataTransfer:new DataTransfer()}))""")
                stopped=page.evaluate('window.scrollY')
                page.wait_for_timeout(180)
                assert abs(page.evaluate('window.scrollY')-stopped)<=2,'center stops scrolling'
                page.evaluate("jfTestDragSource.dispatchEvent(new DragEvent('dragend',{bubbles:true}))")
                assert page.evaluate("jfPrefDrag===null && jfPrefDragFrame===0")
                print('PASS edge scrolling and pinned virtual source',flush=True)
                # Exercise actual selection and capture handlers with a synthetic catalog.
                # The HTTP response uses the shared production ranking function; real persistence
                # is tested separately by the server-side API regression.
                page.route('**/api/library-preference',lambda route:route.fulfill(status=200,json=page.evaluate('b=>({ok:true,entries:jfPreferenceMoveGroup(allItems.filter(x=>x.kind===b.kind),Object.fromEntries(allItems.filter(x=>x.preference).map(x=>[x.key,x.preference])),b.moved,b.target,b.side)})',route.request.post_data_json)))
                group=page.evaluate("""()=>{
                    const cards=[...document.querySelectorAll('#grid [data-media-key]')].filter(el=>{const r=el.getBoundingClientRect();return r.top>80&&r.bottom<innerHeight;});
                    if(cards.length<3)throw Error('not enough visible cards');
                    const [target,source,other]=cards;
                    setUnifiedSelectMode(true);toggleUnifiedSelection(other.dataset.mediaKey);toggleUnifiedSelection(source.dataset.mediaKey);
                    const transfer=new DataTransfer();source.dispatchEvent(new DragEvent('dragstart',{bubbles:true,cancelable:true,dataTransfer:transfer}));
                    const keys=jfPrefDrag.keys.slice(),r=target.getBoundingClientRect(),x=r.left+2,y=r.top+2;
                    if(keys.length!==2||!source.classList.contains('jfPrefDragging')||!other.classList.contains('jfPrefDragging'))throw Error('group selection not captured');
                    if(jfPrefDestination(jfPrefDrag,other,x,y)!==null)throw Error('selected target accepted');
                    const expected=currentRenderedItems.filter(i=>keys.includes(i.key)).map(i=>i.key);
                    target.dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:transfer,clientX:x,clientY:y}));
                    return {expected,target:target.dataset.mediaKey,y:window.scrollY};
                }""")
                page.wait_for_function('!jfPrefReordering&&jfPrefDrag===null')
                assert page.evaluate('g=>{const keys=currentRenderedItems.map(x=>x.key),i=keys.indexOf(g.target);return keys.slice(i-2,i).join()===g.expected.join()&&g.expected.every(k=>mediaSelectedKeys.has(k))}',group)
                assert abs(page.evaluate('window.scrollY')-group['y'])<=2
                assert page.evaluate('unifiedDragKeys.length===0&&!document.querySelector(".jfPrefDragCount")')
                setmode=page.evaluate('setUnifiedSelectMode(false)')
                print('PASS group drag, order, selection and scroll',flush=True)
                page.evaluate("allItems=allItems.slice(0,2);render()")
                assert page.evaluate("Math.abs(window.scrollY-Math.max(0,document.documentElement.scrollHeight-innerHeight))")<=2,'shortened list clamps to bottom'
                page.evaluate("""()=>{
                    libraryMode='image';activeFolder='all';
                    allItems=Array.from({length:300},(_,i)=>({key:i.toString(16).padStart(16,'0'),kind:'image',relativeDir:'root',title:'图片 '+i,originalName:'pic'+i+'.png'}));
                    render();
                    window.scrollTo(0,document.documentElement.scrollHeight);
                }""")
                page.wait_for_function("document.querySelectorAll('#grid .pictureTile').length>120",timeout=15000)
                page.evaluate("window.scrollTo(0,2400)")
                page.wait_for_timeout(100)
                y=page.evaluate('window.scrollY');assert y>1500,y
                page.evaluate("allItems.splice(0,1);render()")
                page.wait_for_timeout(150)
                assert abs(page.evaluate('window.scrollY')-y)<=2,'deep photo refresh preserves scroll'
                assert page.locator('#grid .pictureTile').count()>120
                browser.close()
                print('PASS virtual video reorder/delete/move, bottom clamp, deep photo refresh',flush=True)
        finally:
            if proc:stop(proc,log)
if __name__=='__main__':main()
