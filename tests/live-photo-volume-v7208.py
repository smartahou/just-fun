#!/usr/bin/env python3
"""Live photo volume in the real photo viewer, using only synthetic media."""
import pathlib, subprocess, tempfile
from playwright.sync_api import expect, sync_playwright
from isolated import BUILD, launch, stop


def fixture(lib):
    lib.mkdir()
    for name, color in [('Sky','0x33586d'),('Rose','0x745268')]:
        picture=f'color=c={color}:size=640x360:rate=15:duration=5'
        for extra, ext in [(['-frames:v','1'],'jpg'),
                (['-f','lavfi','-i','sine=frequency=440:duration=5','-c:a','aac',
                  '-c:v','libx264','-pix_fmt','yuv420p','-shortest'],'mp4')]:
            subprocess.run(['ffmpeg','-nostdin','-loglevel','error','-f','lavfi','-i',
                            picture,*extra,str(lib/(name+'.'+ext))],check=True,timeout=25)


def open_live(page,url):
    page.goto(url,wait_until='domcontentloaded')
    page.wait_for_function("allItems.filter(x=>x.livePhoto).length===2 && !document.body.classList.contains('jfBooting')",timeout=35000)
    page.evaluate("""()=>{
      document.querySelector('[data-media-kind=image]').click();
      rememberMediaFolder('all');render();
    }""")
    page.locator('.pictureTile:has(.jfLivePhotoMark)').first.click()
    page.wait_for_function("document.querySelector('.jfLivePhotoVideo')?.currentTime>0")


def check(page,url):
    open_live(page,url)
    video=page.locator('.jfLivePhotoVideo')
    volume=page.get_by_role('slider',name='实况照片音量')
    speaker=page.locator('.jfLivePhotoMute')
    expect(volume).to_have_count(1)
    expect(speaker.locator('svg')).to_have_count(1)
    assert video.evaluate('v=>!v.muted && v.volume===1')
    page.evaluate("""()=>{
      saveRememberedVolume(.18);localStorage.setItem(BGM_VOLUME_KEY,'0.41');
      syncRememberedVolume(null);setPhotoScale(1.4);
    }""")
    assert video.evaluate('v=>v.volume===1')
    before=video.bounding_box()
    speaker.hover()
    expect(volume).to_be_in_viewport(ratio=.98)
    box=volume.bounding_box()
    page.mouse.move(box['x']+box['width']*.83,box['y']+box['height']/2)
    page.mouse.down()
    page.mouse.move(box['x']+box['width']*.32,box['y']+box['height']/2,steps=7)
    page.mouse.up()
    level=video.evaluate('v=>v.volume')
    assert .23<level<.42 and video.bounding_box()==before,level
    assert page.evaluate('photoViewerScale===1.4 && photoViewerPanX===0 && photoViewerPanY===0')
    key=page.evaluate('photoCurrentItem().key')
    volume.press('ArrowRight')
    assert abs(video.evaluate('v=>v.volume')-level-.01)<.0001
    volume.press('ArrowLeft')
    assert page.evaluate('photoCurrentItem().key')==key
    speaker.click()
    assert video.evaluate('v=>v.muted && !v.paused')
    speaker.click()
    assert video.evaluate('v=>!v.muted && !v.paused && v.volume')==level
    volume.press('Home')
    assert video.evaluate('v=>v.muted && v.volume===0')
    speaker.click()
    assert video.evaluate('v=>!v.muted && v.volume')==level
    assert page.evaluate("readRememberedVolume()===.18 && storedBgmVolume()===.41")
    assert page.evaluate("""async()=>{
      const frame=await jfCropSnapshotLivePhoto(photoCurrentItem());
      URL.revokeObjectURL(frame.objectUrl);
      return frame.width===640 && frame.height===360;
    }""")
    print('PASS drag, zoom stability, keyboard, mute, restore and volume isolation',level,flush=True)

    page.evaluate('showImageViewer(imageViewerList.findIndex(x=>!x.livePhoto))')
    expect(video).to_have_count(0)
    expect(volume).to_have_count(0)
    page.evaluate("key=>showImageViewer(imageViewerList.findIndex(x=>x.livePhoto && x.key!==key))",key)
    assert video.evaluate('v=>v.volume')==level
    speaker.click()
    open_live(page,url)
    assert video.evaluate('v=>v.muted && !v.paused')
    speaker.click()
    assert video.evaluate('v=>!v.muted && v.volume')==level
    # Browser policy must not replace the saved level with a permanent mute.
    page.evaluate("""()=>{
      const play=HTMLMediaElement.prototype.play;
      HTMLMediaElement.prototype.play=function(){
        HTMLMediaElement.prototype.play=play;
        return Promise.reject(new DOMException('Gesture needed','NotAllowedError'));
      };
      showImageViewer(imageViewerIndex);
    }""")
    expect(page.locator('.jfLivePhotoSound')).to_have_count(1)
    assert video.evaluate('v=>v.muted')
    expect(speaker).to_have_count(1)
    speaker.click()
    page.wait_for_function("!document.querySelector('.jfLivePhotoVideo').paused")
    assert video.evaluate('v=>!v.muted && v.volume')==level
    page.keyboard.press('Escape')
    expect(speaker).to_have_count(0)
    expect(video).to_have_count(0)
    print('PASS frame capture, Live to still, second clip, reload, autoplay fallback and teardown',flush=True)


def touch(page,url):
    open_live(page,url)
    slider=page.get_by_role('slider',name='实况照片音量')
    speaker=page.locator('.jfLivePhotoMute')
    expect(slider).to_be_visible()
    box=slider.bounding_box()
    rail=page.locator('.photoDetailRail').bounding_box()
    assert box['x']>=rail['x']+rail['width']
    assert speaker.bounding_box()['x']+speaker.bounding_box()['width']<page.locator('#photoMoreToggle').bounding_box()['x']
    slider.tap(position={'x':box['width']*.45,'y':box['height']/2})
    assert page.locator('.jfLivePhotoVideo').evaluate('v=>!v.muted && v.volume>.3 && v.volume<.6')
    speaker.tap()
    assert page.locator('.jfLivePhotoVideo').evaluate('v=>v.muted && !v.paused')
    print('PASS 320px touch adjustment without covering rail or menu',flush=True)


def main():
    with tempfile.TemporaryDirectory(prefix='jf-architecture-test-live-volume-') as tmp,sync_playwright() as pw:
        root=pathlib.Path(tmp)
        lib=root/'library'
        fixture(lib)
        proc,port,log=launch(BUILD,lib,root/'home')
        try:
            browser=pw.chromium.launch(executable_path='/usr/bin/chromium',args=['--no-sandbox'])
            errors=[]
            for run,width in [(check,1200),(touch,320)]:
                page=browser.new_page(viewport={'width':width,'height':720},has_touch=run==touch)
                page.set_default_timeout(6000)
                page.on('pageerror',lambda exc:errors.append(str(exc)))
                run(page,f'http://127.0.0.1:{port}/')
                page.close()
            browser.close()
            assert not errors,errors
        finally:
            stop(proc,log)


if __name__=='__main__':
    main()
