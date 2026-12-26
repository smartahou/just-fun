#!/usr/bin/env python3
"""Pointer geometry in the dock and in a separate document, without OS chrome."""
import pathlib,tempfile
from playwright.sync_api import sync_playwright,expect
from isolated import ROOT,launch,stop


def check_keyboard_focus(page, outside):
    toolbar = page.locator('.jfPipControls')
    mode = toolbar.locator('button[aria-label^="播放方式"]')
    toolbar.get_by_role('button', name='下一个视频').press('Tab')
    expect(mode).to_be_focused()
    for _ in range(2):
        page.mouse.move(*outside)
        page.wait_for_timeout(280)  # Let the 180 ms pointer-only hide timer expire.
        assert mode.evaluate("b=>b.matches(':focus-visible')"), page.evaluate(
            "document.activeElement.outerHTML.slice(0, 120)")
        mode.hover()
    # A click on the already focused button need not fire focusin again.
    mode.click()
    page.mouse.move(*outside)
    expect(toolbar).to_be_hidden()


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
                normal=video.bounding_box()
                print('Hover video geometry',normal,flush=True)
                page.mouse.move(10,100)
                expect(toolbar).to_be_hidden()
                expect(panel.locator('.jfPipTitle')).to_have_count(0)
                assert not video.evaluate('v=>v.controls')
                assert video.bounding_box()==normal,(normal,video.bounding_box())
                assert abs(video.bounding_box()['height']-box['height'])<5
                assert panel.bounding_box()==box
                page.mouse.move(box['x']+box['width']/2,box['y']+box['height']/2)
                expect(toolbar).to_be_visible()
                assert video.evaluate('v=>v.controls')
                assert video.bounding_box()==normal
                assert not any(s.strip() for s in toolbar.locator('button,.jfPipCounter').all_inner_texts())
                expect(toolbar.locator('select')).to_have_css('opacity','0')
                for label in ('上一个视频','下一个视频','播放方式','收藏','音频增强','开启原生画中画','关闭小窗'):
                    expect(toolbar.get_by_role('button',name=label).locator('svg')).to_have_count(1)
                expect(toolbar.get_by_role('combobox',name='评分')).to_have_count(1)
                check_keyboard_focus(page, (10,100))
                for width in (390,320):
                    page.set_viewport_size({'width':width,'height':660})
                    box=panel.bounding_box()
                    page.mouse.move(box['x']+16,box['y']+16)
                    expect(toolbar).to_be_visible()
                    before=video.bounding_box()
                    page.evaluate("jfPipSession.status.textContent='无法播放'")
                    assert video.bounding_box()==before
                    assert toolbar.evaluate('el=>el.scrollWidth<=el.clientWidth+1')
                    page.mouse.move(4,4)
                    expect(toolbar).to_be_hidden()
                    assert video.bounding_box()==before
                page.evaluate("jfPipClose()")
                expect(panel).to_have_count(0)
                # A standalone window does not inherit the application's styles.
                with page.context.expect_page() as opened:
                    page.evaluate("""()=>{
                      const win=window.open('about:blank','_blank');
                      jfPipSession=jfPipBuild([{key:'fixture',title:'test'}],0,win);
                      jfPipPaint(jfPipSession);
                    }""")
                pip=opened.value
                pip.set_viewport_size({'width':420,'height':236})
                frame=pip.locator('#jfPipPlayer video')
                pip.mouse.move(190,100)
                expect(pip.locator('.jfPipTray')).to_be_visible()
                assert frame.bounding_box()=={'x':0,'y':0,'width':420,'height':236}
                check_keyboard_focus(pip, (-5,-5))
                expect(pip.locator('.jfPipTray')).to_be_hidden()
                assert frame.bounding_box()=={'x':0,'y':0,'width':420,'height':236}
                page.evaluate('jfPipClose()')
                browser.close()
                print('PASS PiP hover immersion, controls restored, fixed window geometry',flush=True)
        finally:
            if proc:stop(proc,log)
if __name__=='__main__':main()
