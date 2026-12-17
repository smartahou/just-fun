#!/usr/bin/env python3
"""Synthetic FFmpeg export comparison. Read production H264 profile, never user media."""
import json,pathlib,re,subprocess as sp,tempfile
ROOT=pathlib.Path(__file__).resolve().parents[1]
def run(args):
    return sp.run(['ffmpeg','-hide_banner','-loglevel','error','-nostdin','-y',*args],check=True,stdout=sp.PIPE,stderr=sp.PIPE,timeout=90)
def probe(p):
    return json.loads(sp.check_output(['ffprobe','-v','error','-count_frames','-show_entries','stream=codec_type,width,height,avg_frame_rate,nb_read_frames,duration','-of','json',str(p)]))['streams']
def ssim(p,ref):
    r=sp.run(['ffmpeg','-hide_banner','-nostdin','-i',str(p),'-i',str(ref),'-lavfi','[0:v][1:v]ssim','-an','-f','null','-'],capture_output=True,text=True,check=True,timeout=90)
    return float(re.findall(r'All:([0-9.]+)',r.stderr)[-1])
def main():
    core=(ROOT/'src/server/50-processing-core.js').read_text(encoding='utf8')
    portrait=(ROOT/'src/media/20-audio-and-transcoding.js').read_text(encoding='utf8')
    router=(ROOT/'src/server/60-http-router.js').read_text(encoding='utf8')
    helper=re.search(r"function jfVideoExportH264Args\(\)\{\s*return (\[.*?\]);",core).group(1)
    new_args=json.loads(helper.replace("'",'"'))
    assert new_args==['-c:v','libx264','-preset','medium','-crf','16','-fps_mode','passthrough']
    assert '...jfVideoExportH264Args()' in core and '...jfVideoExportH264Args()' in portrait
    assert 'x.portraitExportRevision === JF_VIDEO_EXPORT_REVISION' in router
    assert 'portraitExportRevision: JF_VIDEO_EXPORT_REVISION' in portrait
    assert 'if(!jfVideoExportEncoderUnavailable(firstError))throw firstError;' in core
    with tempfile.TemporaryDirectory(prefix='jf-architecture-test-quality-') as tmp:
        p=pathlib.Path(tmp);src=p/'src.mkv'
        run(['-f','lavfi','-i','testsrc2=size=1280x720:rate=60:duration=3','-f','lavfi','-i','sine=frequency=440:sample_rate=48000:duration=3','-c:v','ffv1','-c:a','pcm_s16le','-shortest',str(src)])
        for mode in ('portrait','clip'):
            common=['-i',str(src)] if mode=='portrait' else ['-ss','0.5','-i',str(src),'-t','2']
            filt=['-vf',"crop=406:720:'round((iw-ow)*(0.5+0.4*sin(t*2)))':0:exact=1"] if mode=='portrait' else []
            ref=p/(mode+'-ref.mkv');run(common+filt+['-map','0:v:0','-an','-c:v','ffv1','-fps_mode','passthrough',str(ref)])
            results=[]
            for label,encoder in [('old',['-c:v','libx264','-preset','veryfast','-crf','21' if mode=='portrait' else '20']),('new',new_args)]:
                out=p/(mode+'-'+label+'.mp4')
                run(common+filt+['-map','0:v:0','-map','0:a:0',*encoder,*(['-g','12','-bf','0'] if mode=='clip' else []),'-pix_fmt','yuv420p','-c:a','aac',*(['-b:a','160k'] if mode=='portrait' else []),'-movflags','+faststart',str(out)])
                results.append({'version':label,'ssim':ssim(out,ref),'size':out.stat().st_size,'streams':probe(out)})
            print(mode,json.dumps(results),flush=True)
            old,new=results;video,audio=new['streams']
            assert new['ssim']>old['ssim']
            assert video['nb_read_frames']==('180' if mode=='portrait' else '120')
            assert video['avg_frame_rate']=='60/1'
            assert (video['width'],video['height'])==((406,720) if mode=='portrait' else (1280,720))
            assert abs(float(video['duration'])-float(audio['duration']))<.05
            assert abs(float(video['duration'])-(3 if mode=='portrait' else 2))<.02
    print('PASS high quality portrait and precise A/B export synthetic FFmpeg regression',flush=True)
if __name__=='__main__':main()
