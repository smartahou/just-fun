#!/usr/bin/env python3
"""Chromium DOM and pointer regression for PiP immersion, using the shared page dock.
This does not verify the OS-level always-on-top window or its titlebar."""
import pathlib,tempfile
from playwright.sync_api import sync_playwright,expect
from isolated import ROOT,launch,stop
def main():
    with tempfile.TemporaryDirectory(prefix='jf-architecture-test-pip-') as tmp:
        root=pathlib.Path(tmp);lib=root/'library';lib.mkdir()
        (lib/'sample.txt').write_text('isolated PiP fixture',encoding='utf-8')
        proc=log=None
        try:
            proc,port,log=launch(ROOT/'dist/douyin.js',lib,root/'home')
            with sync_playwright() as pw:
                browser=pw.chromium.launch(headless=True,executable_path='/usr/bin/chromium',args=['--no-sandbox'])
                page=browser.new_page(viewport={'width':1280,'height':800})
                page.goto(f'http://127.0.0.1:{port}/',wait_until='domcontentloaded')
                page.wait_for_function("typeof jfPipBuild==='function' && typeof jfPipInstallImmersion==='function'")
                page.evaluate("""()=>{document.getElementById('jfAppSplash')?.remove();document.body.classList.remove('jfBooting');jfPipSession=jfPipBuild([{key:'fixture',title:'test'}],0,null)}""")
                panel=page.locator('#jfPipPlayer')
                video=panel.locator('video')
                toolbar=panel.locator('.jfPipControls')
                box=panel.bounding_box()
                page.mouse.move(box['x']+box['width']/2,box['y']+box['height']/2)
                expect(toolbar).to_be_visible()
                assert video.evaluate('v=>v.controls')
                normal=video.bounding_box()['height']
                page.mouse.move(10,100)
                expect(toolbar).to_be_hidden()
                expect(panel.locator('.jfPipTitle')).to_be_hidden()
                assert not video.evaluate('v=>v.controls')
                assert video.bounding_box()['height']>normal
                assert abs(video.bounding_box()['height']-box['height'])<5
                assert panel.bounding_box()==box
                page.mouse.move(box['x']+box['width']/2,box['y']+box['height']/2)
                expect(toolbar).to_be_visible()
                assert video.evaluate('v=>v.controls')
                assert abs(video.bounding_box()['height']-normal)<3
                page.evaluate("jfPipClose()")
                expect(panel).to_have_count(0)
                browser.close()
                print('PASS PiP hover immersion, controls restored, fixed window geometry',flush=True)
        finally:
            if proc:stop(proc,log)
if __name__=='__main__':main()
