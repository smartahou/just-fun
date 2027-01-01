"""Real MV3 action and local publication, synthetic player, CDN and videos only."""
import json
from pathlib import Path
import runpy
import subprocess
import time
from urllib.parse import parse_qs, urlsplit

base = runpy.run_path(str(Path(__file__).with_name('youtube-clipper-v7260.py')))
action = base['action']
WATCH, ID = base['WATCH'], base['ID']
CDN = 'https://r1-test.googlevideo.com/videoplayback?id=fixture123&demo=PRIVATE&itag='
VIDEO, AUDIO = CDN+'137&mime=video%2Fmp4', CDN+'140&mime=audio%2Fmp4'
PRELUDE = base['PRELUDE'] + r"""
;(()=>{
  const cp=require('node:child_process'),exec=cp.execFile;
  const fs=require('node:fs'),path=require('node:path');
  const {Readable}=require('node:stream'),{EventEmitter}=require('node:events');
  cp.execFile=(cmd,...args)=>/reg\.exe$/i.test(cmd)?args.at(-1)(Error('no proxy')):exec(cmd,...args);
  require('node:https').get=(url,options,callback)=>{
    const req=new EventEmitter(),q=url.searchParams;
    req.setTimeout=()=>{};
    req.destroy=err=>req.emit('error',err);
    setImmediate(()=>{
      if(url.hostname!=='r1-test.googlevideo.com'||q.get('demo')!=='PRIVATE'||
         options.headers.Cookie||options.headers.Authorization||!options.rejectUnauthorized||!options.lookup)
        throw Error('unexpected outbound request');
      const tag=q.get('itag'),file={'137':'video.mp4','248':'picture.webm','140':'audio.m4a','18':'small.mp4','22':'sample.mp4'}[tag];
      fs.appendFileSync(path.join(__dirname,'transfers'),tag+'\n');
      const data=fs.readFileSync(path.join(__dirname,file));
      const stream=Readable.from([data.subarray(0,400),data.subarray(400)]);
      stream.statusCode=200;
      stream.headers={'content-length':String(data.length),'content-type':tag==='140'?'audio/mp4':tag==='248'?'video/webm':'video/mp4'};
      if(q.has('redirect')){
        stream.statusCode=302;
        stream.headers.location='https://127.0.0.1/';
      }
      if(q.has('partial'))stream.statusCode=206;
      stream.complete=true;
      callback(stream);
    });
    return req;
  };
})();
"""
FAKE = r"""
console.error('ERROR: [youtube] '+(process.argv[2]==='format00001'?
  'Requested format is not available':"Sign in to confirm you're not a bot"));
process.exit(1);
"""


def fixtures(root,server):
    base['fixtures'](root,server)
    subprocess.run(['ffmpeg','-nostdin','-v','error','-i','video.mp4','-c:v','libvpx-vp9',
                    '-deadline','realtime','-cpu-used','8','picture.webm'],cwd=root,check=True,timeout=30)


def page(key):
    details = dict(title='本地合成测试', author='演示频道', lengthSeconds='2', videoId=key)
    formats = [dict(url=CDN+'18', itag=18, mimeType='video/mp4', width=320, height=180)]
    adaptive = [
        dict(url=VIDEO, itag=137, mimeType='video/mp4; codecs="avc1"', width=640, height=360),
        dict(url=AUDIO, itag=140, mimeType='audio/mp4', audioTrack=dict(audioIsDefault=True)),
        dict(url=CDN+'141', itag=141, mimeType='audio/mp4', bitrate=500000),
        dict(url=CDN+'315&range=0-33', itag=315, mimeType='video/mp4', width=3840, height=2160),
        dict(url=CDN+'313', itag=313, mimeType='video/mp4', width=3840, height=2160, drmFamilies=['test']),
        dict(url=CDN+'316', itag=316, mimeType='video/mp4', width=3840, height=2160, signatureCipher='ignored'),
    ]
    if key=='missing0001':
        adaptive[0].update(url=CDN+'248&mime=video%2Fwebm',itag=248,mimeType='video/webm; codecs="vp9"')
    if key=='format00001':
        adaptive=[]
    if key=='opaque00001':
        formats,adaptive=[],[]
    if key=='changed0001':
        details['videoId']=ID
    info = dict(playabilityStatus=dict(status='OK'),videoDetails=details,
                streamingData=dict(formats=formats,adaptiveFormats=adaptive))
    return '<div id="movie_player"></div><script>window.ytInitialPlayerResponse='+json.dumps(info)+'</script>'


def exercise(context, root, origin, library):
    worker=context.service_workers[0] if context.service_workers else context.wait_for_event('serviceworker')
    action['configure_shortcut'](context)
    action['observe_actions'](worker)
    posted=[]
    def intercept(route):
        url=route.request.url
        if url.startswith((origin+'/', 'chrome-extension://')):
            if url.endswith('/clip-video'):
                posted.append(route.request.post_data_json)
            route.continue_()
        elif url.startswith(WATCH):
            key=parse_qs(urlsplit(url).query)['v'][0]
            route.fulfill(content_type='text/html; charset=utf-8',body=page(key))
        else:
            route.abort()
    context.route('**/*',intercept)
    app=context.new_page()
    app.goto(origin+'/')
    app.wait_for_function("document.documentElement.dataset.jfQuickClip==='1' && !document.body.classList.contains('jfBooting')")
    library_id=app.request.get(origin+'/api/reading/clip-status').json()['library']
    def click(key, expected='✓', interact=None):
        tab=context.new_page()
        tab.goto(WATCH+key+'&list=private&t=20')
        tab.bring_to_front()
        worker.evaluate('observedClicks.length=activatedTabs.length=0')
        value=action['trigger'](tab,worker,expected,interact=interact)
        tab.close()
        return value
    def transfers():
        return (root/'transfers').read_text().splitlines()

    assert '640×360' in click(ID)
    assert transfers()==['137','140']
    assert len(posted)==2 and posted[0]==dict(id='yt-'+ID,url=WATCH+ID)
    assert posted[1]['youtubePlayer']['video']==VIDEO and posted[1]['youtubePlayer']['audio']==AUDIO
    [movie]=library.glob('*.mp4')
    tracks=json.loads(subprocess.check_output(['ffprobe','-v','error','-show_entries','stream=codec_type,width',
                  '-of','json',str(movie)],timeout=10))['streams']
    assert tracks==[dict(codec_type='video',width=640),dict(codec_type='audio')],tracks
    [item]=app.request.get(origin+'/api/data').json()['items']
    assert item['sourceUrl']==WATCH+ID and item['title']=='本地合成测试' and item['creator']=='演示频道'
    assert 'PRIVATE' not in str(item) and 'PRIVATE' not in str(worker.evaluate('chrome.storage.session.get(null)'))
    assert '已收录' in click(ID) and transfers()==['137','140']
    assert '320×180' in click('format00001') and transfers()==['137','140','18']
    assert '640×360' in click('missing0001') and transfers()[-2:]==['248','140']
    print('PASS toolbar, MP4 and WebM with M4A, highest complete rendition, duplicate and combined file')
    before=len(posted)
    steps=[]
    def interact(value):
        steps.append(value)
        if len(steps)==1:
            assert '复制并打开 iiiLab' in value and 'cookies.txt' not in value and '授权' not in value,value
            # Stub both boundaries: do not change the owner's clipboard or open a real site.
            return """(()=>{
              let copied;
              Object.defineProperty(navigator,'clipboard',{value:{writeText:async text=>{copied=text;}}});
              chrome.tabs.create=async ({url})=>{document.body.innerText=copied+' '+url;};
              document.body.dataset.state='busy';
              document.querySelector('#iiilab').onclick().finally(()=>document.body.dataset.state='error');
            })()"""
    assert click('opaque00001','!',interact)==WATCH+'opaque00001 https://youtube.iiilab.com/', steps
    assert '验证' in click('changed0001','!')
    assert len(posted)==before+2 and transfers()==['137','140','18','248','140']
    print('PASS opaque stream, changed work, compact popup, explicit copy of clean link, no URL sent to external site')

    path=origin+'/api/reading/clip-video'
    def post(data,status=200,bound=True):
        headers={'Origin':origin}
        if bound:
            headers['X-JF-Clip-Library']=library_id if bound is True else bound
        result=app.request.post(path,data=data,headers=headers)
        assert result.status==status,(result.status,result.text())
        return result.json()
    def poll(job):
        for _ in range(100):
            state=app.request.get(path+'?job='+job).json()
            assert 'PRIVATE' not in str(state)
            if state['stage']!='downloading':
                return state
            time.sleep(.08)
        raise AssertionError(state)
    clip=dict(id='yt-guard000001',url=WATCH+'guard000001')
    plan=dict(id='guard000001',duration=2,width=640,height=360,video=VIDEO,audio=AUDIO)
    post(dict(clip,youtubePlayer=plan),400)
    def failed():
        job=post(clip)['job']
        state=poll(job)
        assert state['stage']=='failed' and state['youtubePlayer'],state
        return dict(clip,youtubeRetry=job)
    previous=failed()
    post(dict(previous,youtubePlayer=plan),409,False)
    post(dict(previous,youtubePlayer=plan),409,'another-library')
    post(dict(previous,id='yt-changed0001',url=WATCH+'changed0001',youtubePlayer=plan),409)
    for bad in [dict(id=ID),dict(extra=True),dict(audio=AUDIO.replace('fixture123','other')),
                dict(videoAlternates=VIDEO),dict(videoAlternates=[VIDEO]),dict(audioAlternates=[VIDEO]),
                dict(videoAlternates=[VIDEO.replace('137','138').replace('fixture123','other')]),
                dict(audioAlternates=[AUDIO.replace('140',str(i)) for i in (141,142,143)]),
                dict(video=VIDEO.replace('googlevideo.com','googlevideo.com.example')),
                dict(video=VIDEO+'&range=0-100'),dict(video=VIDEO+'&itag=18'),dict(video=VIDEO+'&expire=5'),
                dict(audio=AUDIO+'&mime=video%2Fmp4'),dict(video=VIDEO+'&dur=40')]:
        post(dict(previous,youtubePlayer={**plan,**bad}),400)
    for override in [dict(video=VIDEO+'&partial=1'),dict(video=VIDEO+'&redirect=1'),dict(video=VIDEO+'&clen=100'),
                     dict(duration=50),dict(width=1920,height=1080),dict(audio=None)]:
        trial={**plan,**override}
        if trial['audio'] is None:
            del trial['audio']
        data=dict(previous,youtubePlayer=trial)
        job=post(data)['job']
        state=poll(job)
        assert state['stage']=='failed',state
        post(data,409)
        previous=failed()
    assert len(list(library.glob('*.mp4')))==3
    assert not list(library.rglob('.youtube-*'))
    assert 'PRIVATE' not in str(app.request.get(origin+'/api/data').json())
    print('PASS one-shot same-library retries, source, redirects, partial, length, resolution and missing audio checks')


if __name__=='__main__':
    base['main'](exercise=exercise,fixtures=fixtures,prelude=PRELUDE,fake=FAKE)
