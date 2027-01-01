"""Run the packaged MV3 popup against controlled YouTube and CDN responses."""
import json
from pathlib import Path
import runpy
import struct
import subprocess
from urllib.parse import parse_qs, urlsplit

prev = runpy.run_path(str(Path(__file__).with_name('youtube-player-v7263.py')))
base, action, WATCH = prev['base'], prev['action'], prev['WATCH']
FAKE = prev['FAKE']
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
      if(url.hostname!=='r1-test.googlevideo.com'||options.headers.Cookie||options.headers.Authorization||
         !options.rejectUnauthorized||!options.lookup)throw Error('unexpected outbound request');
      const id=q.get('id'),tag=q.get('itag');
      const file=['140','141'].includes(tag)?'audio.m4a':tag==='137'?'video.mp4':'long.mp4';
      let data=fs.readFileSync(path.join(__dirname,file)),status=200;
      const headers={'content-type':['140','141'].includes(tag)?'audio/mp4':'video/mp4'};
      const range=options.headers.Range||'';
      if(['ranges00001','broken00001','newtag00001'].includes(id)){
        const from=Number(/^bytes=(\d+)-/.exec(range)?.[1]||0);
        const to=Math.min(from+349999,data.length-1);
        headers.etag=from&&id==='newtag00001'?'"other"':'"part"';
        if(from&&options.headers['If-Range']!=='"part"')throw Error('missing validator');
        headers['content-range']='bytes '+(from&&id==='broken00001'?from-1:from)+'-'+to+'/'+data.length;
        data=data.subarray(from,to+1);
        status=206;
      }else if(id==='rate0000001')status=429;
      else if(id==='sameq000001'&&tag==='23')status=200;
      else if(id==='gone0000001')status=410;
      else if(tag!=='137')status=403;
      fs.appendFileSync(path.join(__dirname,'delivery'),[id,tag,status,range].join(' ')+'\n');
      if(status>=400)data=Buffer.from('synthetic failure');
      const stream=Readable.from([data]);
      stream.statusCode=status;
      stream.headers={...headers,'content-length':String(data.length)};
      stream.complete=true;
      callback(stream);
    });
    return req;
  };
})();
"""


def fixtures(root,server):
    base['fixtures'](root,server)
    # Force multiple reads while preserving a valid MP4 and identical media.
    (root/'long.mp4').write_bytes((root/'sample.mp4').read_bytes()+
                                  struct.pack('>I4s',920008,b'free')+bytes(920000))


def exercise(context,root,origin,library):
    worker=context.service_workers[0] if context.service_workers else context.wait_for_event('serviceworker')
    action['configure_shortcut'](context)
    action['observe_actions'](worker)
    requests,uploads=[],[]
    files={'22':'long.mp4','137':'video.mp4','140':'audio.m4a'}

    def page(key):
        def stream(tag):
            size=(root/files[tag]).stat().st_size
            url=f'https://r1-test.googlevideo.com/videoplayback?id={key}&itag={tag}&clen={size}&demo=PRIVATE'
            if tag=='140':
                return dict(itag=140,url=url,mimeType='audio/mp4',bitrate=128000)
            return dict(itag=int(tag),url=url,mimeType='video/mp4',width=640,height=360)
        streams={'adaptiveFormats':[stream('137'),stream('140')]} if key=='audioweb001' else {'formats':[stream('22')]}
        if key=='audalt00001':
            audio=stream('140')
            other={**audio,'itag':141,'url':audio['url'].replace('itag=140','itag=141'),'bitrate':96000}
            streams={'adaptiveFormats':[stream('137'),audio,other]}
        if key in ['sameq000001','mirror00001','rate0000001','denied00001','short000001','cutoff00001']:
            original=streams['formats'][0]
            def variant(tag,**changes):
                return {**original,'itag':tag,'url':original['url'].replace('itag=22','itag='+str(tag)),**changes}
            original.update(bitrate=2000000,fps=30)
            streams['formats']=[variant(18,width=320,height=180),variant(20,fps=24),original,original,
                                variant(21,drmTrackType='protected')]
            if key!='denied00001':
                streams['formats'].append(variant(23,bitrate=1800000))
        if key=='denied00001':
            streams.update(serverAbrStreamingUrl='PRIVATE',adaptiveFormats=[
                dict(itag=137,width=1920,height=1080,mimeType='video/mp4')])
        data=dict(playabilityStatus=dict(status='OK'),streamingData=streams,
                  videoDetails=dict(videoId=key,lengthSeconds='2',title='隔离测试 '+key,author='本地样例'))
        return '<div id="movie_player"></div><script>window.ytInitialPlayerResponse='+json.dumps(data)+'</script>'

    def intercept(route):
        url=route.request.url
        if url.startswith((origin+'/', 'chrome-extension://')):
            if url.endswith('/clip-video-chunk'):
                row=route.request.post_data_json
                uploads.append((row['job'],row['track'],row.get('offset'),len(row.get('data',''))))
            route.continue_()
        elif url.startswith(WATCH):
            route.fulfill(content_type='text/html',body=page(parse_qs(urlsplit(url).query)['v'][0]))
        elif url.startswith('https://r1-test.googlevideo.com/videoplayback?'):
            query=parse_qs(urlsplit(url).query)
            key,tag=query['id'][0],query['itag'][0]
            requests.append((key,tag))
            headers=route.request.all_headers()
            assert headers.get('origin')=='https://www.youtube.com' and 'cookie' not in headers
            assert 'authorization' not in headers and query['demo']==['PRIVATE']
            data=(root/files[{'23':'22','141':'140'}.get(tag,tag)]).read_bytes()
            if key=='short000001':
                data=data[:10000]
            if key=='cutoff00001':
                # Failure before the first chunk: missing data must not be
                # interpreted as a second explicit HTTP 403.
                route.abort()
                return
            route.fulfill(status=403 if key=='denied00001' or key=='audalt00001' and tag=='140' or key in ['sameq000001','mirror00001'] and tag=='22' else 200,body=data,
                          headers={'access-control-allow-origin':'https://www.youtube.com',
                                   'content-length':str(len(data)),
                                   'content-type':'audio/mp4' if tag in ['140','141'] else 'video/mp4'})
        else:
            route.abort()
    context.route('**/*',intercept)
    context.add_cookies([dict(name='synthetic',value='omit',url='https://r1-test.googlevideo.com/',sameSite='None',secure=True)])
    app=context.new_page()
    app.goto(origin+'/')
    app.wait_for_function("document.documentElement.dataset.jfQuickClip==='1' && !document.body.classList.contains('jfBooting')")

    def click(key,ok):
        tab=context.new_page()
        tab.goto(WATCH+key)
        tab.bring_to_front()
        worker.evaluate('observedClicks.length=activatedTabs.length=0')
        try:
            result=action['trigger'](tab,worker,'✓' if ok else '!')
            if key=='denied00001':
                assert '1080p 仅播放流' in result and '360p' in result and 'iiiLab' not in result,result
                worker.evaluate('async()=>checkYouTubeSource((await chrome.tabs.query({active:true,lastFocusedWindow:true}))[0])')
                message=tab.locator('body > div[role=status]').get_attribute('aria-label',timeout=3000)
                assert message and '1080p 仅播放流' in message and '640×360' in message and 'HTTP 403' in message,message
                assert 'PRIVATE' not in message and 'googlevideo.com' not in message,message
        finally:
            print((root/'delivery').read_text().strip().splitlines()[-1],flush=True)
            tab.close()
        assert 'PRIVATE' not in result and 'googlevideo.com' not in result
        assert 'PRIVATE' not in str(worker.evaluate('chrome.storage.session.get(null)'))
        return result

    api=origin+'/api/reading/clip-video-chunk'
    library_id=app.request.get(origin+'/api/reading/clip-status').json()['library']
    for name,code in [(None,403),('wrong-library',409),(library_id,409)]:
        headers={'Origin':origin}
        if name:
            headers['X-JF-Clip-Library']=name
        r=app.request.post(api,headers=headers,data=dict(job='0'*24,track='video',offset=0,data='abc='))
        assert r.status==code,(r.status,r.text())
    failures=[]
    for key,expected in [('denied00001','403'),('rate0000001','429'),('gone0000001','410'),
                         ('sameq000001',True),('mirror00001',True),('ranges00001',True),('websrc00001',True),('audioweb001',True),('audalt00001',True),
                         ('broken00001',False),('newtag00001',False),('short000001',False),('cutoff00001',False)]:
        try:
            result=click(key,expected is True)
            if key=='denied00001':
                assert '原页' in result and '验证' in result,result
            if isinstance(expected,str):
                assert expected in result,result
        except AssertionError as err:
            failures.append((key,str(err)[:210]))
    assert not failures,failures
    items={item['sourceUrl']:item for item in app.request.get(origin+'/api/data').json()['items']}
    saved=['sameq000001','mirror00001','ranges00001','websrc00001','audioweb001','audalt00001']
    assert set(items)=={WATCH+key for key in saved},items.keys()
    assert 'PRIVATE' not in str(items)
    transfers=[line.split()[:2] for line in (root/'delivery').read_text().splitlines()]
    for key in ['sameq000001','mirror00001','denied00001','short000001','cutoff00001','rate0000001']:
        assert [tag for name,tag in transfers if name==key]==(['22','23'] if key in saved else ['22']),transfers
    assert [tag for name,tag in transfers if name=='audalt00001']==['137','140','141'],transfers
    for key in saved:
        [movie]=library.glob('*yt-'+key+'*.mp4')
        if key not in ['audioweb001','audalt00001']:
            assert movie.read_bytes()==(root/'long.mp4').read_bytes()
        subprocess.run(['ffmpeg','-nostdin','-v','error','-xerror','-i',str(movie),'-map','0:v:0',
                        '-map','0:a:0','-f','null','-'],check=True,timeout=15)
    assert requests==[('denied00001','22'),('denied00001','22'),('sameq000001','22'),('mirror00001','22'),
                      ('mirror00001','23'),('websrc00001','22'),('audioweb001','140'),
                      ('audalt00001','140'),('audalt00001','141'),('short000001','22'),('cutoff00001','22')],requests
    chunks=[r for r in uploads if r[3]]
    assert len(chunks)>=3 and max(r[3] for r in chunks)<1024*1024
    assert any(r[2]>0 for r in chunks)
    job,track,_,_=chunks[0]
    result=app.request.post(api,headers={'Origin':origin,'X-JF-Clip-Library':library_id},
                            data=dict(job=job,track=track,offset=0,data='abc='))
    assert result.status==409
    assert not list(library.rglob('.youtube-*'))
    print('PASS source check and popup distinguish streaming quality from an HTTP 403 file, without leaking URLs')
    print('PASS same-quality alternative on server and original page, no lower fps, resolution or protected tracks')
    print('PASS contiguous ranges, bounded browser transfer with no cookies, audio-only recovery, exact files and A/V decode')
    print('PASS separate HTTP failures, no retries on rate limits, invalid ranges, changed version and short body rejected')


if __name__=='__main__':
    base['main'](exercise=exercise,fixtures=fixtures,prelude=PRELUDE,fake=FAKE)
