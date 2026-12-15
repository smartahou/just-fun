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
                    allFolders=[];jfPrefSort.video=true;render();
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
