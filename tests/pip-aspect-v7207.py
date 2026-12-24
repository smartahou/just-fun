#!/usr/bin/env python3
"""Use real windows, pointer capture and decoded dimensions, not emulated PiP viewports."""
import pathlib, subprocess, tempfile
from playwright.sync_api import sync_playwright, expect
from isolated import BUILD, launch, stop


def fixture(lib):
    lib.mkdir()
    for name, size in [('Wide','640x360'),('Tall','360x640')]:
        subprocess.run(['ffmpeg','-nostdin','-loglevel','error','-f','lavfi','-i',
            f'color=c=teal:size={size}:rate=10:duration=30','-c:v','libvpx',
            '-deadline','realtime',str(lib/(name+'.webm'))],check=True,timeout=30)


def feed(page):
    page.evaluate("""()=>{
      rememberMediaFolder('all');render();
      openFeed(currentRenderedItems.find(x=>x.title==='Wide').key);
    }""")
    page.wait_for_function("feedAudibleVideo()?.videoWidth===640 && feedAudibleVideo().currentTime>0")
    page.mouse.move(120,30)
    page.locator('#feedToolsToggle').click()


def size(panel):
    box=panel.bounding_box()
    return round(box['width']),round(box['height'])


def drag(page,selector,dx,dy):
    box=page.locator(selector).bounding_box()
    x,y=box['x']+box['width']/2,box['y']+box['height']/2
    page.mouse.move(x,y)
    page.mouse.down()
    page.mouse.move(x+dx,y+dy,steps=9)
    page.mouse.up()


def check_window(page):
    feed(page)
    with page.context.expect_page() as opened:
        page.locator('#feedPip').click()
    pip=opened.value
    panel=pip.locator('#jfPipPlayer')
    pip.wait_for_function("document.querySelector('video')?.currentTime>0")
    print('Initial Document PiP size',size(panel),flush=True)
    assert size(panel)==(420,236)
    assert pip.evaluate("document.elementFromPoint(innerWidth-19,innerHeight-22).tagName==='VIDEO'")
    pip.mouse.move(120,90)
    start=pip.locator('video').evaluate('v=>v.currentTime')
    drag(pip,'.jfPipGrip',140,79)
    expect(panel).to_have_css('width','560px')
    assert size(panel)==(560,315),size(panel)
    pip.wait_for_function("start=>document.querySelector('video').currentTime>start",arg=start)
    drag(pip,'.jfPipEdge[data-edge="n"]',0,45)
    expect(panel).to_have_css('width','480px')
    assert size(panel)==(480,270)
    pip.evaluate("""()=>{
      window.attempts=0;window.restoreResize=window.resizeBy;
      window.resizeBy=(...args)=>{attempts++;window.restoreResize(...args)};
    }""")
    pip.mouse.move(60,22)
    panel.get_by_role('button',name='下一个视频').click()
    pip.wait_for_function("document.querySelector('video').videoHeight===640")
    # A viewport notification without a size change is not a drag.
    pip.evaluate("window.dispatchEvent(new Event('resize'))")
    pip.wait_for_timeout(300)
    assert size(panel)==(480,270) and pip.evaluate('attempts')==0,size(panel)
    # Manual movement uses the new 9:16 ratio, not the unchanged window ratio.
    drag(pip,'.jfPipGrip',18,32)
    expect(panel).to_have_css('height','512px')
    assert size(panel)==(288,512),size(panel)
    drag(pip,'.jfPipEdge[data-edge="e"]',-18,0)
    expect(panel).to_have_css('width','270px')
    assert size(panel)==(270,480)
    # Simulate a browser rejecting a resize. No timer should keep requesting it.
    pip.evaluate("""()=>{
      window.attempts=0;
      window.resizeBy=()=>{attempts++;throw new DOMException('denied','NotAllowedError')};
    }""")
    drag(pip,'.jfPipGrip',0,-40)
    pip.wait_for_timeout(320)
    assert pip.evaluate('window.attempts')==1 and size(panel)==(270,480)
    pip.evaluate('()=>{window.resizeBy=window.restoreResize}')
    # An external resize consumes activation, leaving an explicit fit gesture.
    pip.evaluate("""()=>{
      resizeBy(40,0);
    }""")
    expect(panel).to_have_css('width','310px')
    pip.wait_for_timeout(260)
    pip.mouse.move(120,100)
    panel.locator('.jfPipGrip').click()
    expect(panel).to_have_css('width','310px')
    expect(panel).to_have_css('height','551px')
    pip.mouse.move(25,20)
    panel.get_by_role('button',name='上一个视频').click()
    pip.wait_for_function("document.querySelector('video').videoWidth===640")
    pip.wait_for_timeout(300)
    assert size(panel)==(310,551),size(panel)
    panel.locator('.jfPipGrip').click()
    expect(panel).to_have_css('width','551px')
    assert size(panel)==(551,310)
    assert page.evaluate('!jfPipSession.video.paused')
    # Even with a fresh activation, auto-advance may not adjust either axis.
    pip.evaluate("""()=>new Promise((resolve,reject)=>{
      window.attempts=0;
      window.resizeBy=(...args)=>{attempts++;window.restoreResize(...args)};
      const v=document.querySelector('video');
      const timer=setTimeout(()=>reject(new Error('next track timeout')),6000);
      v.addEventListener('loadedmetadata',()=>{clearTimeout(timer);resolve()},{once:true});
      v.currentTime=v.duration-.4;
    })""")
    pip.wait_for_timeout(300)
    assert panel.locator('video').evaluate('v=>v.videoWidth')==360
    assert size(panel)==(551,310) and pip.evaluate('attempts')==0
    pip.mouse.move(120,110)
    panel.locator('.jfPipGrip').click()
    expect(panel).to_have_css('width','310px')
    expect(panel).to_have_css('height','551px')
    assert not panel.locator('video').evaluate('v=>v.paused')
    # A switch while the pointer is still captured must discard the pending fit.
    pip.mouse.move(294,535)
    pip.mouse.down()
    pip.mouse.move(320,595,steps=4)
    expect(panel.locator('.jfPipSizePreview')).to_be_visible()
    assert size(panel)==(310,551)
    page.evaluate("jfPipStep(jfPipSession,1)")
    pip.wait_for_function("document.querySelector('video').videoWidth===640")
    pip.mouse.up()
    expect(panel.locator('.jfPipSizePreview')).to_be_hidden()
    assert size(panel)==(310,551) and pip.evaluate('attempts')==1
    page.evaluate('jfPipClose()')
    print('PASS Document PiP drag, track changes, rejected resize, and refit',flush=True)


def check_scaled_grip(page):
    feed(page)
    with page.context.expect_page() as opened:
        page.locator('#feedPip').click()
    pip=opened.value
    panel=pip.locator('#jfPipPlayer')
    pip.wait_for_function("document.querySelector('video')?.currentTime>0")
    w,h=size(panel)
    pip.mouse.move(w-18,h-18)
    assert pip.evaluate("document.elementFromPoint(innerWidth-18,innerHeight-18).classList.contains('jfPipGrip')")
    assert pip.evaluate("document.elementFromPoint(innerWidth-19,innerHeight-22).tagName==='VIDEO'")
    pip.mouse.down()
    pip.mouse.move(w+46,h+18,steps=6)
    expect(panel.locator('.jfPipSizePreview')).to_be_visible()
    pip.mouse.up()
    pip.wait_for_function('w=>innerWidth>w+50',arg=w)
    width,height=size(panel)
    assert abs(width-height*16/9)<3,(width,height)
    assert panel.locator('video').evaluate('v=>v.currentTime<12')
    page.evaluate('jfPipClose()')
    print('PASS scaled grip drag without seeking',w,h,width,height,flush=True)


def check_dock(page):
    feed(page)
    page.evaluate("Object.defineProperty(window,'documentPictureInPicture',{value:null,configurable:true})")
    page.locator('#feedPip').click()
    panel=page.locator('#jfPipPlayer')
    panel.hover()
    page.wait_for_function('jfPipSession.video.currentTime>0')
    assert size(panel)==(420,236)
    # Crossing the diagonal by two pixels should not cause an axis jump.
    box=panel.locator('.jfPipGrip').bounding_box()
    x,y=box['x']+10,box['y']+10
    page.mouse.move(x,y)
    page.mouse.down()
    page.mouse.move(x-100,y-99)
    before=size(panel)
    page.mouse.move(x-100,y-101)
    after=size(panel)
    assert before[0]>500 and 0<after[0]-before[0]<=4,(before,after)
    page.mouse.move(x,y)
    page.mouse.up()
    assert size(panel)==(420,236)
    drag(page,'.jfPipGrip',-140,-79)
    assert size(panel)==(560,315),size(panel)
    drag(page,'.jfPipEdge[data-edge="w"]',80,0)
    assert size(panel)==(480,270),size(panel)
    panel.hover()
    panel.get_by_role('button',name='下一个视频').click()
    page.wait_for_function('jfPipSession.video.videoWidth===360')
    assert size(panel)==(480,270)
    drag(page,'.jfPipGrip',-18,-32)
    assert size(panel)==(288,512)
    drag(page,'.jfPipEdge[data-edge="w"]',18,0)
    expect(panel).to_have_css('height','480px')
    assert size(panel)==(270,480)
    page.set_viewport_size({'width':320,'height':430})
    expect(panel).to_have_css('height','398px')
    assert size(panel)==(224,398)
    assert panel.evaluate('el=>el.getBoundingClientRect().top>=15')
    page.set_viewport_size({'width':1100,'height':720})
    expect(panel).to_have_css('height','480px')
    panel.hover()
    panel.locator('.jfPipGrip').press('ArrowUp')
    assert size(panel)==(288,512)
    box=panel.locator('.jfPipGrip').bounding_box()
    page.mouse.move(box['x']+12,box['y']+12)
    page.mouse.down()
    page.mouse.move(box['x']-6,box['y']-20,steps=4)
    assert size(panel)==(306,544)
    page.evaluate("jfPipStep(jfPipSession,1)")
    page.wait_for_function('jfPipSession.video.videoWidth===640')
    page.mouse.up()
    assert size(panel)==(306,544)
    page.evaluate('jfPipClose()')
    print('PASS dock resize, portrait, viewport bounds and keyboard',flush=True)


def check_native(page):
    feed(page)
    page.locator('#feedPip').click(button='right')
    page.wait_for_function('jfPipSession && document.pictureInPictureElement===jfPipSession.video')
    assert page.evaluate('!jfPipSession.win')
    expect(page.locator('#jfPipPlayer')).to_be_hidden()
    page.wait_for_function('jfPipSession.video.currentTime>0.5 && !jfPipSession.video.paused')
    page.evaluate('()=>document.exitPictureInPicture()')
    expect(page.locator('#jfPipPlayer')).to_be_visible()
    page.evaluate('jfPipClose()')
    page.wait_for_function('!document.pictureInPictureElement')
    print('PASS native PiP via the same Feed button',flush=True)


def main():
    with tempfile.TemporaryDirectory(prefix='jf-architecture-test-aspect-') as tmp,sync_playwright() as pw:
        root=pathlib.Path(tmp)
        lib=root/'library'
        fixture(lib)
        proc,port,log=launch(BUILD,lib,root/'home')
        try:
            errors=[]
            for scale,screen,checks in [(1,'1920x1080',(check_window,check_native,check_dock)),
                                        (1.5,'2880x1620',(check_scaled_grip,))]:
                browser=pw.chromium.launch(executable_path='/usr/bin/chromium',
                    args=['--no-sandbox','--screen-info={'+screen+'}',f'--force-device-scale-factor={scale}'])
                context=browser.new_context(no_viewport=True)
                context.on('page',lambda p:p.on('pageerror',lambda e:errors.append(str(e))))
                context.set_default_timeout(8000)
                for check in checks:
                    page=context.new_page()
                    page.goto(f'http://127.0.0.1:{port}',wait_until='domcontentloaded')
                    page.wait_for_function("allItems.filter(x=>x.kind==='video').length===2&&!document.body.classList.contains('jfBooting')",timeout=30000)
                    check(page)
                    page.close()
                browser.close()
            assert not errors,errors
        finally:
            stop(proc,log)


if __name__=='__main__':
    main()
