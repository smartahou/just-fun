"""Offline split A/V receiver. Only disposable media and a loopback server."""
import base64
import json
from pathlib import Path
import re
import subprocess
import sys
from tempfile import TemporaryDirectory
import time
from urllib.error import HTTPError
from urllib.request import Request, urlopen

from isolated import BUILD, launch, sha, stop

WATCH = 'https://www.youtube.com/watch?v='
LIMIT = 512 * 1024
# No downloader or HTTP client is needed to ingest already supplied fragments.
PRELUDE = r"""
;(()=>{
  const cp=require('node:child_process'),spawn=cp.spawn;
  function unexpected(){
    require('node:fs').writeFileSync(require('node:path').join(__dirname,'outbound'),'unexpected');
    throw Error('unexpected outbound request');
  }
  cp.spawn=(cmd,...args)=>cmd==='yt-dlp'?unexpected():spawn(cmd,...args);
  for(const name of ['node:http','node:https']){
    const module=require(name);
    module.get=module.request=unexpected;
  }
  globalThis.fetch=unexpected;
  // Exercise both idle deadlines without waiting several minutes in CI.
  const later=setTimeout;
  const marked=name=>require('node:fs').existsSync(require('node:path').join(__dirname,name));
  globalThis.setTimeout=(fn,ms,...args)=>later(fn,
    ms===180000&&marked('idle')?500:ms===360000&&marked('hold-limit')?500:ms,...args);
})();
"""


def ffmpeg(*args):
    subprocess.run(['ffmpeg','-nostdin','-v','error','-xerror',*args],check=True,timeout=35)


def make_track(root, name, fmt, source, *codec):
    """Make actual init + media fragments. Never pass a manifest to the server."""
    ext='webm' if fmt=='webm' else 'mp4'
    init=f'{name}-init.{ext}'
    subprocess.run(['ffmpeg','-nostdin','-v','error','-f','lavfi','-i',source,*codec,
                    '-f','dash','-dash_segment_type',fmt,'-seg_duration','1','-init_seg_name',init,
                    '-media_seg_name',name+'-$Number%03d$.'+ext,name+'.mpd'],
                   cwd=root,check=True,timeout=35)
    segments=sorted(root.glob(name+'-[0-9]*.'+ext))
    assert len(segments)>=5
    parts=[(root/init).read_bytes()]+[part.read_bytes() for part in segments]
    if fmt=='webm':
        assert parts[0].startswith(bytes.fromhex('1a45dfa3'))
        assert all(chunk.startswith(bytes.fromhex('1f43b675')) for chunk in parts[1:])
    else:
        assert b'ftyp' in parts[0] and b'moov' in parts[0]
        assert all(b'moof' in chunk and b'mdat' in chunk for chunk in parts[1:])
    track=root/(name+'.'+ext)
    track.write_bytes(b''.join(parts))
    return track, b''.join(parts[:3]+parts[4:])


def indexed_webm(root, sound):
    """A seekable WebM has finite Segment length and a Cues entry in SeekHead."""
    path=root/'indexed.webm'
    ffmpeg('-f','lavfi','-i',sound,'-c:a','libopus','-cluster_time_limit','1000',path)
    data=path.read_bytes()
    size_at=data.index(bytes.fromhex('18538067'))+4
    start=size_at+8
    assert data[size_at]==1 and int.from_bytes(data[size_at+1:start],'big')==len(data)-start
    assert data.startswith(bytes.fromhex('114d9b74'),start)
    cues=bytes.fromhex('1c53bb6b')
    ref=data.index(bytes.fromhex('53ab84')+cues+bytes.fromhex('53ac'),start)+3
    size=data[ref+6]&0x7f
    assert 1<=size<=8
    end=start+int.from_bytes(data[ref+7:ref+7+size],'big')
    assert data[end:end+4]==cues
    offsets=[]
    pos=data.index(bytes.fromhex('1f43b675'),start)
    while pos<end:
        offsets.append(pos)
        assert data[pos:pos+4]==bytes.fromhex('1f43b675')
        n=9-data[pos+4].bit_length()
        length=int.from_bytes(data[pos+4:pos+4+n],'big') & ((1<<(7*n))-1)
        pos+=4+n+length
    assert pos==end and len(offsets)>=5
    # Simulate the larger omitted seek table of a long work without
    # changing its SeekPosition or any compressed samples.
    raw=data[:size_at+1]+(end-start+4705).to_bytes(7,'big')+data[start:end]
    assert len(raw)==end
    return path,raw,ref,offsets


def packets(file, kind):
    data=subprocess.check_output(['ffprobe','-v','error','-protocol_whitelist','file',
        '-select_streams',kind+':0','-show_packets','-show_data_hash','sha256','-show_entries',
        'packet=data_hash:stream=codec_name,duration','-of','json',file],timeout=20)
    info=json.loads(data)
    stream,=info['streams']
    hashes=[p['data_hash'] for p in info['packets']]
    assert hashes
    return stream,hashes


def check_media(movie, video, audio):
    for kind,track in [('v',video),('a',audio)]:
        source,original=packets(track,kind)
        stream,actual=packets(movie,kind)
        assert stream['codec_name']==source['codec_name']
        assert abs(float(stream['duration'])-5)<.12,stream
        assert actual==original,(kind,len(actual),len(original))
    # Decode both tracks through EOF. A successful remux alone proves little.
    ffmpeg('-protocol_whitelist','file','-i',movie,'-map','0:v:0','-map','0:a:0','-f','null','-')


def clip(key, **meta):
    assert len(key)==11
    plan=dict(id=key,width=320,height=180,duration=5,title='离线分段 '+key,author='合成样例')
    return dict(id='yt-'+key,url=WATCH+key,youtubeFragments={**plan,**meta})


def chunk(track, offset, data):
    return dict(track=track,offset=offset,data=base64.b64encode(data).decode('ascii'))


def exercise(root, library, origin):
    api=origin+'/api/reading/clip-video'

    def get(url):
        with urlopen(url,timeout=10) as result:
            return json.load(result)
    info=get(origin+'/api/reading/clip-status')
    assert info.get('youtubeFragments') is True,info
    assert info.get('youtubeFragmentHold') is True,info

    def post(data, status=200, *, upload=False, lib=info['library'], source=origin):
        headers={'Content-Type':'application/json','Origin':source}
        if lib:
            headers['X-JF-Clip-Library']=lib
        request=Request(api+('-chunk' if upload else ''),json.dumps(data).encode(),headers)
        try:
            response=urlopen(request,timeout=12)
        except HTTPError as error:
            response=error
        with response:
            body=json.load(response)
            assert response.status==status and body['ok']==(status==200),(response.status,body)
            return body

    def put(job, row, status=200, **options):
        return post(dict(job=job,**row),status,upload=True,**options)

    def wait(job, expected):
        deadline=time.monotonic()+20
        while time.monotonic()<deadline:
            state=get(api+'?job='+job)
            if expected=='fragments' and state.get('phase')=='fragments' and state['stage']=='downloading':
                return state
            if state['stage']!='downloading':
                assert state['stage']==expected,state
                assert not list(library.rglob('.youtube-*'))
                return state
            time.sleep(.05)
        raise AssertionError(state)

    def start(work):
        job=post(work)['job']
        wait(job,'fragments')
        return job

    def movies():
        return {p.name:sha(p) for p in library.iterdir()
                if p.suffix=='.mp4' or re.fullmatch(r'[0-9a-f]{32}',p.name)}

    def transfer(work, video, audio, expected='done'):
        before=movies()
        job=start(work)
        # Interleave track chunks across container boundaries with independent offsets.
        for pos in range(0,max(len(video),len(audio)),48973):
            for kind,data in [('audio',audio),('video',video)]:
                block=data[pos:pos+48973]
                if block:
                    assert put(job,chunk(kind,pos,block))['written']==pos+len(block)
            if pos==0 and expected=='done':
                assert put(job,dict(hold=True,video=min(len(video),48973),audio=min(len(audio),48973)))==dict(ok=True,held=True)
        assert movies()==before
        put(job,dict(end=True,video=len(video),audio=len(audio)))
        state=wait(job,expected)
        put(job,dict(abort=True),409)
        after=movies()
        if expected=='failed':
            assert before==after and state['error']
            return state['error']
        assert (state['width'],state['height'])==(320,180)
        assert all(after[name]==digest for name,digest in before.items())
        name,=after.keys()-before.keys()
        item,=[row for row in get(origin+'/api/data')['items'] if row.get('sourceUrl')==work['url']]
        assert item['creator']=='合成样例' and item['title']==work['youtubeFragments']['title']
        assert item['mediaUrl'].startswith('/media/')
        served=root/(work['id']+'.mp4')
        with urlopen(origin+item['mediaUrl'],timeout=10) as response:
            served.write_bytes(response.read())
        assert sha(served)==after[name]
        return served

    work=clip('guard000001')
    denied=[(403,dict(lib=None)),(409,dict(lib='wrong')),(403,dict(source='https://example.invalid'))]
    for status,options in denied:
        post(work,status,**options)
    for bad in [dict(url=work['url']+'&list=oops'),dict(youtubeRetry='bad'),dict(youtubePlayer={})]:
        post({**work,**bad},400)
    for bad in [dict(id='other000001'),dict(width=0),dict(height=20000),dict(duration=-1),dict(url='forbidden')]:
        post(clip('guard000001',**bad),400)
    job=start(work)
    post(work,409)
    for status,options in denied:
        put(job,dict(abort=True),status,**options)
    first=chunk('video',0,b'123')
    hold=dict(hold=True,video=0,audio=0)
    for status,options in denied:
        put(job,hold,status,**options)
    for malformed in [dict(hold=True,audio=0),dict(hold,video='0'),dict(hold,hold=False),
                      dict(hold,extra=True),dict(hold,end=True),dict(hold,data='QQ==')]:
        put(job,malformed,400)
    assert put(job,hold)==dict(ok=True,held=True)
    put(job,chunk('video',7,b'bad'),409)
    put(job,chunk('audio',8*1024**3+1,b'bad'),409)
    assert put(job,first)['written']==3
    put(job,first,409)
    assert put(job,chunk('audio',0,b'4567'))['written']==4
    before=get(api+'?job='+job)
    for bad in [hold,dict(hold,video=3),dict(hold,audio=4)]:
        put(job,bad,409)
    assert put(job,dict(hold,video=3,audio=4))==dict(ok=True,held=True)
    assert before==get(api+'?job='+job)
    assert put(job,chunk('video',3,b'89'))['written']==5
    put(job,dict(abort=True))
    wait(job,'failed')
    put(job,first,409)
    for bad in [dict(first,data='AB=='),chunk('video',0,bytes(LIMIT+1)),dict(first,extra='bad')]:
        job=start(work)
        put(job,bad,400)
        wait(job,'failed')
    job=start(work)
    assert put(job,chunk('audio',0,bytes(LIMIT)))['written']==LIMIT
    put(job,first)
    put(job,dict(end=True,audio=LIMIT,video=4),400)
    wait(job,'failed')
    (root/'idle').touch()
    job=post(work)['job']
    assert '超时' in wait(job,'failed')['error']
    put(job,first,409)
    (root/'idle').unlink()
    assert not movies()
    print('PASS same-library and origin checks, offsets, chunk limits, invalid end, idle timeout, abort and cleanup')

    # Only an accepted hold renews the idle timer. Actual bytes, unlike a
    # hold, also reset the absolute deadline for a continuous interruption.
    for marker,renew in [('idle',True),('hold-limit',False)]:
        (root/marker).touch()
        job=start(work)
        (root/marker).unlink()
        assert put(job,hold)==dict(ok=True,held=True)
        if renew:
            time.sleep(.7)
            assert put(job,first)['written']==3
            put(job,dict(abort=True))
            wait(job,'failed')
        else:
            assert '超时' in wait(job,'failed')['error']
        put(job,hold,409)
    (root/'hold-limit').touch()
    job=start(work)
    (root/'hold-limit').unlink()
    assert put(job,first)['written']==3
    time.sleep(.7)
    assert put(job,dict(hold,video=3))==dict(ok=True,held=True)
    put(job,dict(abort=True))
    wait(job,'failed')
    print('PASS bounded holds, exact offsets, unchanged progress and renewed deadlines on media writes')

    picture='testsrc2=s=320x180:r=30:d=5'
    sound='sine=f=231:sample_rate=48000:duration=5'
    vp9,lost_vp9=make_track(root,'vp9','webm',picture,'-c:v','libvpx-vp9','-speed','8','-deadline','realtime','-g','30')
    opus,lost_opus=make_track(root,'opus','webm',sound,'-c:a','libopus')
    h264,lost_h264=make_track(root,'avc','mp4',picture,'-c:v','libx264','-g','30','-sc_threshold','0')
    aac,lost_aac=make_track(root,'aac','mp4',sound,'-c:a','aac')
    saved=set()
    for i,(video,audio) in enumerate([(h264,aac),(vp9,opus),(vp9,aac)]):
        item=clip(f'movie{i:06d}')
        movie=transfer(item,video.read_bytes(),audio.read_bytes())
        check_media(movie,video,audio)
        saved.add(item['url'])
        before=movies()
        assert wait(post(item)['job'],'done')['existing']
        assert movies()==before
    print('PASS fMP4 and WebM, interleaved chunks, packet hashes, decode, durations, dedup and atomic publication')

    indexed,raw,ref,clusters=indexed_webm(root,sound)
    item=clip('nocues00001')
    movie=transfer(item,vp9.read_bytes(),raw)
    check_media(movie,vp9,indexed)
    saved.add(item['url'])
    # A missing seek table must not excuse a truncated cluster, a missing
    # middle cluster, extraneous bytes or an unrelated oversized Segment.
    for broken in [raw[:-1],raw[:clusters[1]]+raw[clusters[2]:],raw+b'\0',
                   raw[:ref]+bytes.fromhex('1549a966')+raw[ref+4:]]:
        transfer(work,vp9.read_bytes(),broken,'failed')
    print('PASS finite WebM missing only trailing Cues, exact packet hashes, damaged clusters rejected')

    # Omit a whole middle segment. Byte counts remain self-consistent and
    # ffprobe may still report the expected duration for a discontinuous MP4.
    for video,audio in [(lost_vp9,opus.read_bytes()),(vp9.read_bytes(),lost_opus),
                        (lost_h264,aac.read_bytes()),(h264.read_bytes(),lost_aac),
                        (aac.read_bytes(),h264.read_bytes()),(b'not a video',aac.read_bytes())]:
        transfer(work,video,audio,'failed')
    for bad in [dict(width=1920,height=1080),dict(duration=90)]:
        transfer(clip('guard000001',**bad),h264.read_bytes(),aac.read_bytes(),'failed')
    # Simulate protection labels only. Neither fixture contains encrypted media.
    for track,old,new in [(h264,b'avc1',b'encv'),(vp9,bytes.fromhex('73c5'),bytes.fromhex('6d80'))]:
        init=(root/(track.stem+'-init'+track.suffix)).read_bytes()
        offset=init.index(old,init.index(b'stsd')) if track==h264 else init.index(old)
        marked=track.read_bytes()
        marked=marked[:offset]+new+marked[offset+len(old):]
        assert '初始化' in transfer(work,marked,aac.read_bytes(),'failed')
    assert {item.get('sourceUrl') for item in get(origin+'/api/data')['items']}==saved
    assert not (root/'outbound').exists()
    print('PASS middle gaps, swapped tracks, invalid or protected headers, resolution and duration mismatch rejected')


if __name__ == '__main__':
    with TemporaryDirectory(prefix='jf-architecture-test-yt-fragments-') as tmp:
        root=Path(tmp)
        library=root/'library'
        library.mkdir()
        script=root/'douyin.js'
        script.write_bytes(b"'use strict';\n"+PRELUDE.encode()+BUILD.read_bytes())
        proc,port,log=launch(script,library,root/'home',['--hash'] if '--hash' in sys.argv else [])
        try:
            exercise(root,library,f'http://127.0.0.1:{port}')
        finally:
            stop(proc,log)
