#!/usr/bin/env python3
"""Isolated real Chromium: actual media, DSP, WASM, mute, player lifecycle.
Synthetic signals only. This is not a subjective speech-quality or OS PiP test."""
import pathlib, tempfile, subprocess, json, math, time
from playwright.sync_api import sync_playwright, expect
from isolated import ROOT, launch, stop

def fixture(lib):
    for name,src in [('quiet.wav','sine=frequency=440:sample_rate=48000:duration=60'),('noise.wav','anoisesrc=color=white:amplitude=0.035:sample_rate=48000:duration=60')]:
        args=['ffmpeg','-loglevel','error','-nostdin','-y','-f','lavfi','-i',src]
        if name=='quiet.wav': args+=['-af','volume=0.10']
        subprocess.run(args+['-c:a','pcm_s16le',str(lib/name)],check=True,timeout=30)
    subprocess.run(['ffmpeg','-loglevel','error','-nostdin','-y','-f','lavfi','-i','testsrc2=size=160x120:rate=15:duration=35','-f','lavfi','-i','sine=frequency=550:sample_rate=48000:duration=35','-af','volume=0.10','-c:v','libx264','-preset','ultrafast','-pix_fmt','yuv420p','-c:a','aac','-shortest',str(lib/'quiet.mp4')],check=True,timeout=40)

def video_noise_session(page):
    # Simulate an upgrade with an old AI choice for both profiles.
    page.evaluate("""localStorage.setItem(JF_AUDIO_KEY, JSON.stringify({
        video:{noise:'strong'},audio:{gain:1.1,noise:'medium'}
    }))""")
    page.reload(wait_until='domcontentloaded')
    page.wait_for_function("allItems.filter(x=>x.kind==='video').length===2&&!document.body.classList.contains('jfBooting')")
    page.evaluate("""()=>{
        window.graph=m=>jfAudioRecords.get(m)?.graph;
        rememberMediaFolder('all');render();openFeed(currentRenderedItems.find(x=>x.kind==='video').key)
    }""")
    page.wait_for_function("feedAudibleVideo()?.currentTime>.1")
    page.evaluate("document.getElementById('feedSoundEnhance').click()")
    dialog=page.locator('dialog.jfAudioEnhanceDialog[open]')
    noise=dialog.locator('[data-noise]')
    assert noise.input_value()=='off'
    assert page.evaluate("!graph(feedAudibleVideo())&&!jfAudioRnnoiseLoad&&jfAudioProfiles.audio.noise==='medium'")
    noise.select_option('strong')
    page.wait_for_function("graph(feedAudibleVideo())?.aiReady",timeout=20000)
    assert page.evaluate("JSON.parse(localStorage.getItem(JF_AUDIO_KEY)).video.noise==='off'")
    dialog.locator('[data-close]').click()
    page.evaluate("""async()=>{
        const v=feedAudibleVideo(); v.pause(); v.volume=.45; await v.play()
    }""")
    page.wait_for_function("graph(feedAudibleVideo())?.aiReady&&graph(feedAudibleVideo()).settings.noise==='strong'")
    for direction in [1,-1]:
        page.evaluate("d=>{window.old=feedAudibleVideo();stepFeed(d)}",direction)
        page.wait_for_function("feedAudibleVideo()!==old&&feedAudibleVideo()?.currentTime>0&&!feedAudibleVideo().paused")
        assert page.evaluate("!graph(old)&&!graph(feedAudibleVideo())")
    page.evaluate("document.getElementById('feedSoundEnhance').click()")
    noise.select_option('medium')
    page.wait_for_function("graph(feedAudibleVideo())?.aiReady")
    dialog.locator('[data-close]').click()
    page.evaluate("Object.defineProperty(window,'documentPictureInPicture',{value:undefined});void 0")
    page.evaluate("jfOpenPip()")
    page.wait_for_function("graph(jfPipSession.video)?.aiReady")
    page.evaluate("window.keyBefore=jfPipSession.video.dataset.itemKey;jfPipStep(jfPipSession,1)")
    page.wait_for_function("jfPipSession.video.dataset.itemKey!==keyBefore&&jfPipSession.video.currentTime>.1")
    assert page.evaluate("!graph(jfPipSession.video)")
    page.evaluate("jfPipClose()")
    # Reopening a clip after the speech preset keeps EQ and gain, never AI.
    page.evaluate("openFeed(keyBefore)")
    page.wait_for_function("feedAudibleVideo()?.currentTime>0")
    page.evaluate("document.getElementById('feedSoundEnhance').click()")
    dialog.locator('[data-preset=speech]').click()
    page.wait_for_function("graph(feedAudibleVideo())?.aiReady")
    dialog.locator('[data-close]').click()
    page.evaluate("closeFeed();openFeed(keyBefore)")
    page.wait_for_function("feedAudibleVideo()?.currentTime>.1&&graph(feedAudibleVideo())?.dsp")
    assert page.evaluate("""()=>{
        const g=graph(feedAudibleVideo());
        return g.settings.gain===1.25&&g.settings.voice&&g.settings.auto&&g.settings.noise==='off'
            &&!g.rnnoise&&!g.noisePending;
    }""")
    print('PASS legacy video AI ignored, manual activation, resume, Feed switches, PiP transfer, next and reopen',flush=True)

def main():
    with tempfile.TemporaryDirectory(prefix='jf-architecture-test-audio-enhancement-') as tmp:
        root=pathlib.Path(tmp);lib=root/'library';lib.mkdir();fixture(lib)
        subprocess.run(['ffmpeg','-nostdin','-loglevel','error','-i',str(lib/'quiet.mp4'),'-t','25','-c','copy',str(lib/'second.mp4')],check=True,timeout=30)
        proc=log=None
        try:
            proc,port,log=launch(ROOT/'dist/douyin.js',lib,root/'home')
            with sync_playwright() as pw:
                browser=pw.chromium.launch(headless=True,executable_path='/usr/bin/chromium',args=['--no-sandbox','--autoplay-policy=no-user-gesture-required'])
                page=browser.new_page(viewport={'width':1280,'height':850})
                page.goto(f'http://127.0.0.1:{port}/',wait_until='domcontentloaded')
                page.wait_for_function("allItems.filter(x=>x.kind==='audio').length===2&&allItems.some(x=>x.kind==='video')",timeout=45000)
                page.evaluate("""()=>{
                    window.jfTestAudio=()=>document.querySelector('#audioDock audio');
                    window.jfTestGraph=m=>jfAudioRecords.get(m)?.graph;
                    window.jfTestMeasure=async (m,raw=false)=>{
                        const g=jfTestGraph(m);
                        if(!g)throw Error('no audio graph');
                        const a=g.ctx.createAnalyser(),node=raw?g.source:g.output;a.fftSize=2048;node.connect(a);
                        await new Promise(r=>setTimeout(r,500));
                        let sum=0,peak=0,n=0;const data=new Float32Array(a.fftSize);
                        for(let j=0;j<5;j++){
                            a.getFloatTimeDomainData(data);
                            for(const v of data){if(!Number.isFinite(v))throw Error('nonfinite sample');sum+=v*v;peak=Math.max(peak,Math.abs(v));n++;}
                            await new Promise(r=>setTimeout(r,50));
                        }
                        node.disconnect(a);return {rms:Math.sqrt(sum/n),peak};
                    };
                    openAudioDock(allItems.find(x=>x.kind==='audio'&&String(x.originalName||x.title).includes('quiet')).key);
                }""")
                page.wait_for_function("jfTestAudio()&&!jfTestAudio().paused&&jfTestAudio().currentTime>.1")
                page.locator('#audioDock [data-audio-action=enhance]').evaluate('el=>el.click()')
                d=page.locator('dialog.jfAudioEnhanceDialog[open]')
                expect(d).to_be_visible()
                d.locator('[data-gain]').evaluate("(el)=>{el.value='400';el.dispatchEvent(new Event('input',{bubbles:true}))}")
                page.wait_for_function("jfTestGraph(jfTestAudio())?.dsp",timeout=15000)
                boost=page.evaluate("jfTestMeasure(jfTestAudio())")
                assert boost['rms']>.02 and boost['peak']<.895,boost
                d.locator('[data-volume]').evaluate("(el)=>{el.value='25';el.dispatchEvent(new Event('input',{bubbles:true}))}")
                assert page.evaluate("jfTestAudio().volume===.25")
                assert d.locator('.jfAudioEnhanceVolumeValue').inner_text()=='25%'
                low=page.evaluate("jfTestMeasure(jfTestAudio())")
                assert low['rms']<boost['rms']*.40 and low['rms']>boost['rms']*.12,(boost,low)
                page.evaluate("jfTestAudio().muted=true")
                silent=page.evaluate("jfTestMeasure(jfTestAudio())")
                assert silent['rms']<.0001,silent
                page.evaluate("jfTestAudio().muted=false;jfTestAudio().volume=1")
                d.get_by_role('button',name='原声',exact=True).click()
                assert page.evaluate("!jfTestGraph(jfTestAudio())&&jfAudioRecords.get(jfTestAudio()).direct")
                d.locator('[data-close]').click()
                print('PASS real media volume boost, native volume, mute, original bypass',flush=True)
                page.evaluate("""()=>{window.jfOldAudio=jfTestAudio();openAudioDock(allItems.find(x=>x.kind==='audio'&&String(x.originalName||x.title).includes('noise')).key);jfAudioSave('audio',{gain:1.1});jfAudioApply(jfTestAudio(),'audio',true);}""")
                page.wait_for_function("jfTestAudio()!==jfOldAudio&&!jfTestAudio().paused&&jfTestGraph(jfTestAudio())?.dsp")
                dry=page.evaluate("jfTestMeasure(jfTestAudio())")
                page.evaluate("jfAudioSave('audio',{gain:1.1,noise:'medium'});jfAudioApply(jfTestAudio(),'audio',true)")
                page.wait_for_function("jfTestGraph(jfTestAudio())?.aiReady===true",timeout=30000)
                wet=page.evaluate("jfTestMeasure(jfTestAudio())")
                assert dry['rms']>.002 and wet['rms']<dry['rms']*.9,(dry,wet)
                assert page.evaluate("jfTestGraph(jfTestAudio()).rnnoise!==null")
                # The model receives the same signal level at low listening volume.
                page.evaluate("jfTestAudio().volume=.1")
                low_wet=page.evaluate("jfTestMeasure(jfTestAudio())")
                assert low_wet['rms']<wet['rms']*.35,(wet,low_wet)
                assert page.evaluate("Math.abs(jfTestGraph(jfTestAudio()).noiseIn.gain.value-10)<.05")
                page.evaluate("jfTestAudio().currentTime=10")
                page.wait_for_function("!jfTestAudio().seeking&&jfTestGraph(jfTestAudio())?.aiReady===true",timeout=10000)
                page.evaluate("jfTestAudio().volume=1")
                page.evaluate("jfAudioSave('audio',{gain:1.1,noise:'off'});jfAudioApply(jfTestAudio(),'audio',true)")
                assert page.evaluate("jfTestGraph(jfTestAudio()).rnnoise===null")
                dry_again=page.evaluate("jfTestMeasure(jfTestAudio())")
                assert dry_again['rms']>dry['rms']*.7,(dry,dry_again)
                page.evaluate("window.jfNoiseAudio=jfTestAudio();closeAudioDock()")
                assert page.evaluate("!jfAudioRecords.get(jfNoiseAudio).graph&&!jfAudioLive.has(jfNoiseAudio)&&jfNoiseAudio.paused")
                print('PASS actual RNNoise AudioWorklet white-noise suppression, bypass, teardown',flush=True)
                page.evaluate("""()=>{jfAudioSave('video',{gain:3});rememberMediaFolder('all');render();openFeed(allItems.find(x=>x.kind==='video').key);}""")
                page.wait_for_function("feedAudibleVideo()&&!feedAudibleVideo().paused&&jfTestGraph(feedAudibleVideo())?.dsp",timeout=20000)
                page.evaluate("document.getElementById('feedSoundEnhance').click()")
                expect(d).to_be_visible()
                assert d.locator('[data-gain]').input_value()=='300'
                d.locator('[data-close]').click()
                # Feed intentionally defaults to 10% volume. Compare its actual
                # post-volume signal instead of assuming full native volume.
                raw_video=page.evaluate("jfTestMeasure(feedAudibleVideo(),true)")
                video=page.evaluate("jfTestMeasure(feedAudibleVideo())")
                assert raw_video['rms']>.0001 and 2.7<video['rms']/raw_video['rms']<3.3,(raw_video,video)
                print('PASS Feed measured input/output ratio:',raw_video,video,flush=True)
                page.evaluate("window.jfOldVideo=feedAudibleVideo();closeFeed()")
                assert page.evaluate("!jfAudioRecords.get(jfOldVideo).graph&&jfOldVideo.paused")
                page.evaluate("""()=>{const item=allItems.find(x=>x.kind==='video');jfPipSession=jfPipBuild([item],0,null);jfPipLoad(jfPipSession,0);}""")
                page.wait_for_function("jfPipSession&&!jfPipSession.video.paused&&jfTestGraph(jfPipSession.video)?.dsp",timeout=20000)
                raw_pip=page.evaluate("jfTestMeasure(jfPipSession.video,true)")
                pip=page.evaluate("jfTestMeasure(jfPipSession.video)")
                assert raw_pip['rms']>.0001 and 2.7<pip['rms']/raw_pip['rms']<3.3,(raw_pip,pip)
                print('PASS PiP measured input/output ratio:',raw_pip,pip,flush=True)
                page.locator('#jfPipPlayer button[aria-label="音频增强"]').evaluate('el=>el.click()')
                expect(d).to_be_visible()
                assert d.locator('[data-gain]').input_value()=='300'
                d.locator('[data-close]').click()
                page.evaluate("window.jfOldPip=jfPipSession.video;jfPipClose()")
                assert page.evaluate("!jfAudioRecords.get(jfOldPip).graph&&jfOldPip.paused&&jfAudioLive.size===0")
                assert page.evaluate("jfAudioProfiles.audio.gain===1.1&&jfAudioProfiles.video.gain===3")
                page.reload(wait_until='domcontentloaded')
                page.wait_for_function("typeof jfAudioProfiles==='object'&&jfAudioProfiles.video.gain===3&&jfAudioProfiles.audio.gain===1.1")
                print('PASS feed, PiP shared profile, independent audio profile, persistence and player teardown',flush=True)
                video_noise_session(page)
                browser.close()
        finally:
            if proc:stop(proc,log)
if __name__=='__main__':main()
