#!/usr/bin/env python3
"""Real media in isolation: Feed and PiP speed, controls, and track changes."""
import re
import pathlib, tempfile, subprocess
from playwright.sync_api import sync_playwright, expect
from isolated import BUILD, launch, stop

def fixture(lib):
    lib.mkdir()
    for name,color in [('Sea','0x245065'),('Dusk','0x68487b')]:
        subprocess.run(['ffmpeg','-nostdin','-loglevel','error','-f','lavfi','-i',
            f'color=c={color}:size=640x360:rate=12:duration=10',
            '-vf',"drawgrid=width=80:height=60:thickness=1:color=white@0.14,drawbox=x=254:y=144:w=132:h=72:t=2:c=white@0.6",
            '-c:v','libvpx','-deadline','realtime','-pix_fmt','yuv420p',str(lib/(name+'.webm'))],check=True,timeout=30)

def main():
    with tempfile.TemporaryDirectory(prefix='jf-architecture-test-rate-') as tmp,sync_playwright() as pw:
        root=pathlib.Path(tmp)
        lib=root/'library'
        fixture(lib)
        proc,port,log=launch(BUILD,lib,root/'home')
        try:
            browser=pw.chromium.launch(executable_path='/usr/bin/chromium',args=['--no-sandbox'])
            page=browser.new_page(viewport={'width':1280,'height':800})
            page.set_default_timeout(8000)
            errors=[]
            page.on('pageerror',lambda exc:errors.append(str(exc)))
            page.goto(f'http://127.0.0.1:{port}',wait_until='domcontentloaded')
            page.wait_for_function("allItems.filter(x=>x.kind==='video').length===2&&!document.body.classList.contains('jfBooting')",timeout=30000)
            page.evaluate("rememberMediaFolder('all');render();openFeed(currentRenderedItems[0].key)")
            page.wait_for_function('feedAudibleVideo()?.currentTime>0')
            timeline=page.locator('#feedScroller .jfTimeline').first
            timeline.hover()
            play=timeline.locator('.jfTimelinePlay')
            expect(play.locator('.jfPauseFace')).to_be_visible()
            play.click()
            expect(play.locator('.jfPlayFace')).to_be_visible()
            expect(play.locator('.jfPauseFace')).to_be_hidden()
            speaker=timeline.locator('.jfTimelineVolumeToggle')
            initial=page.evaluate('feedAudibleVideo().muted')
            for muted in [not initial, initial]:
                speaker.click()
                expect(speaker).to_have_attribute('data-muted',str(muted).lower())
                expect(speaker.locator('.jfSoundMute')).to_have_css('display','inline' if muted else 'none')
                expect(speaker.locator('.jfSoundWave').first).to_have_css('display','none' if muted else 'inline')
                assert page.evaluate('feedAudibleVideo().muted') == muted
            play.click()
            expect(play.locator('.jfPauseFace')).to_be_visible()
            print('PASS playback and speaker symbols follow actual media state',flush=True)
            trigger=timeline.locator('.jfTimelineRate')
            popup=timeline.locator('.jfRatePopup')
            def set_rate(slider,position):
                slider.evaluate("""(el,pos)=>{el.value=pos;el.dispatchEvent(new Event('input',{bubbles:true}));}""",position)

            def actual_rate():
                return page.evaluate("feedAudibleVideo().playbackRate")

            trigger.click()
            slider=popup.get_by_role('slider',name='播放倍速')
            expect(slider).to_be_visible()
            r=slider.bounding_box()
            page.mouse.move(r['x']+r['width']*.8,r['y']+12)
            page.mouse.down()
            page.mouse.move(r['x']+r['width']*.52,r['y']+12,steps=8)
            page.mouse.up()
            assert 0.3<actual_rate()<0.5
            slider.press('Home')
            assert actual_rate()==0.0625
            slider.press('End')
            assert actual_rate()==2
            for pos,rate in [(800,1),(600,0.5),(700,2**-0.5)]:
                set_rate(slider,pos)
                assert abs(actual_rate()-rate)<0.000001
            slider.dblclick()
            assert actual_rate()==1
            page.keyboard.press('Escape')
            expect(popup).to_have_count(0)
            expect(page.locator('#feedOverlay')).to_have_class(re.compile(r'\bopen\b'))
            for rate in ['0.25','0.5','0.75','1','1.25','1.5','2']:
                trigger.click()
                popup.locator('[data-rate="'+rate+'"]').click()
                assert actual_rate()==float(rate)
                expect(popup).to_have_count(0)
            print('PASS Feed slow range, fine control, reset, Escape and seven exact presets',flush=True)
            for width in [1280,390,320]:
                page.set_viewport_size({'width':width,'height':800})
                trigger.click()
                expect(popup).to_be_visible()
                assert timeline.evaluate("""el=>{
                  const r=el.getBoundingClientRect();
                  return [...el.querySelectorAll('.jfTimelineRate,.jfTimelineFullscreen,.jfRatePopup,.jfRatePresets button')].every(b=>{
                    const a=b.getBoundingClientRect();
                    return a.left>=r.left && a.right<=r.right+1 && a.bottom<=innerHeight;
                  });
                }"""),width
                page.mouse.click(width/2,150)
                expect(popup).to_have_count(0)
            page.set_viewport_size({'width':1280,'height':800})
            page.mouse.move(600,750)
            trigger.click()
            popup.locator('[data-rate="1.25"]').click()
            # Exercise the fallback panel via the actual hand-off, including source load.
            page.evaluate("""async()=>{
              Object.defineProperty(window,'documentPictureInPicture',{value:null,configurable:true});
              await jfOpenPip();
            }""")
            panel=page.locator('#jfPipPlayer')
            panel.hover()
            page.wait_for_function('jfPipSession.video.currentTime>0 && !jfPipSession.video.paused')
            rate=panel.locator('.jfPipRateSlider')
            label=panel.locator('.jfPipRateValue')
            expect(label).to_have_text('1.25×')
            for pos,speed,display in [(0,0.0625,'帧'),(800,1,'1.00×'),(1000,2,'2.00×'),(600,0.5,'0.50×')]:
                set_rate(rate,pos)
                expect(label).to_have_text(display)
                assert page.evaluate('jfPipSession.video.playbackRate')==speed
            panel.get_by_role('button',name='下一个视频').click()
            page.wait_for_function('jfPipSession.index===1 && jfPipSession.video.currentTime>0')
            assert page.evaluate('jfPipSession.video.playbackRate')==0.5
            label.click()
            assert page.evaluate('jfPipSession.video.playbackRate')==1
            assert page.evaluate('localStorage.getItem("jfPipRate")')=='1'
            panel.get_by_role('button',name='播放方式').click()
            assert page.evaluate("jfPipSession.mode==='random'")
            # A catalogue poll can replace item objects while the server
            # processes the write. Still send the real requests to the fixture.
            def refresh_items(route):
                page.evaluate("allItems=allItems.map(item=>({...item}))")
                route.continue_()
            page.route('**/api/media-favorite',refresh_items,times=1)
            page.route('**/api/update-rating',refresh_items,times=1)
            panel.get_by_role('button',name='收藏').click()
            expect(panel.get_by_role('button',name='收藏')).to_have_attribute('aria-pressed','true')
            panel.get_by_role('combobox',name='评分').select_option('3.5')
            expect(panel.locator('.jfPipRating')).to_have_class(re.compile(r'\brated\b'))
            expect(panel.get_by_role('combobox',name='评分')).to_have_value('3.5')
            expect(panel.get_by_role('button',name='收藏')).to_have_attribute('aria-pressed','true')
            page.mouse.move(5,5)
            expect(panel.locator('.jfPipRate')).to_be_hidden()
            page.evaluate('jfPipClose()')
            expect(panel).to_have_count(0)
            print('PASS Feed to PiP hand-off, continuous playback rate, queue switch, reset and immersion',flush=True)
            assert not errors,errors
            browser.close()
        finally:
            stop(proc,log)

if __name__=='__main__':
    main()
