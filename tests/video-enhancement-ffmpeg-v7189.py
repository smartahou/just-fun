#!/usr/bin/env python3
"""Real FFmpeg pipeline with a test-only substitute for external AI inference.
Tests timestamp/frame preservation, never claims neural enhancement quality."""
import pathlib,tempfile,subprocess as sp,json,os,sys,re,time
from isolated import ROOT,launch,stop,sha
def run(args):
    sp.run(['ffmpeg','-hide_banner','-loglevel','error','-nostdin','-y',*map(str,args)],check=True,timeout=90)
def probe(p):
    return json.loads(sp.check_output(['ffprobe','-v','error','-select_streams','v:0','-show_frames','-show_entries','frame=best_effort_timestamp_time,duration_time,pkt_duration_time:stream=width,height,avg_frame_rate,duration,start_time:format=start_time,duration','-of','json',str(p)]))
def pts(m):
    return [round(float(f['best_effort_timestamp_time'])*1000000) for f in m['frames']]
def main():
    with tempfile.TemporaryDirectory(prefix='jf-architecture-test-enhance-') as tmp:
        root=pathlib.Path(tmp);lib=root/'library';lib.mkdir()
        for label,vfr in [('CFR',False),('VFR',True)]:
            run(['-f','lavfi','-i','testsrc2=size=160x90:rate=60:duration=1','-f','lavfi','-i','sine=frequency=440:sample_rate=48000:duration=1',*(['-vf',"select='not(eq(mod(n,5),3))'",'-fps_mode','passthrough'] if vfr else []),'-c:v','libx264','-pix_fmt','yuv420p','-c:a','aac','-shortest',lib/(label+'.mp4')])
        # Deliberately fake AI only in isolated CI: validate the actual external
        # process contract, frame preservation and high-quality export orchestration.
        engine=root/'video2x'
        engine.write_text("""#!/usr/bin/env python3
import sys,subprocess
a=sys.argv[1:]
if '--version' in a:
 print('Video2X version 6.4.0');sys.exit(0)
assert a[a.index('-p')+1]=='realesrgan' and a[a.index('--realesrgan-model')+1]=='realesrgan-plus'
assert a[a.index('-s')+1]=='4' and a[a.index('-c')+1]=='ffv1'
subprocess.run(['ffmpeg','-hide_banner','-loglevel','error','-nostdin','-y','-i',a[a.index('-i')+1],'-vf','scale=iw*4:ih*4:flags=lanczos','-an','-c:v','ffv1','-pix_fmt','yuv444p',a[a.index('-o')+1]],check=True)
print('frame=60/60 (100%)',flush=True)
""",encoding='utf8');engine.chmod(0o755)
        old=os.environ.get('JF_VIDEO2X_PATH');os.environ['JF_VIDEO2X_PATH']=str(engine)
        proc=log=None
        try:
            proc,port,log=launch(ROOT/'dist/douyin.js',lib,root/'home')
            from playwright.sync_api import sync_playwright
            with sync_playwright() as pw:
                ctx=pw.request.new_context(base_url=f'http://127.0.0.1:{port}',timeout=120000)
                deadline=time.monotonic()+45
                while time.monotonic()<deadline:
                    items=ctx.get('/api/data').json().get('items',[])
                    if len(items)==2:break
                    time.sleep(.4)
                assert len(items)==2,items
                status=ctx.get('/api/video-enhance/status').json();assert status['available'],status
                for label in ['CFR','VFR']:
                    src=lib/(label+'.mp4');before=sha(src)
                    item=next(x for x in items if label in x['originalName'])
                    result=ctx.post('/api/video-enhance',data={'key':item['key'],'mode':'2x','strength':'natural','jobId':os.urandom(16).hex()})
                    data=result.json();assert result.ok and data.get('ok'),data
                    output=lib/data['item']['originalName'];assert output.is_file(),str(output)
                    check=ctx.get(data['item']['mediaUrl'],headers={'Range':'bytes=0-10'})
                    assert check.status==206 and check.body()==output.read_bytes()[:11]
                    a,b=probe(src),probe(output);pa,pb=pts(a),pts(b)
                    assert pa==pb,(len(pa),len(pb),[(i,x,y) for i,(x,y) in enumerate(zip(pa,pb)) if x!=y][:8])
                    assert (b['streams'][0]['width'],b['streams'][0]['height'])==(320,180)
                    assert abs(float(a['format']['duration'])-float(b['format']['duration']))<.02
                    assert sha(src)==before
                    assert not list((lib/'.douyin-nav-cache').glob('.jf-enhance-*'))
                    print('PASS production FFmpeg pipeline using test-only inference substitute:',label,len(pts(b)),b['format']['duration'],flush=True)
                ctx.dispose()
        finally:
            if proc:stop(proc,log)
            if old is None:os.environ.pop('JF_VIDEO2X_PATH',None)
            else:os.environ['JF_VIDEO2X_PATH']=old
if __name__=='__main__':main()
