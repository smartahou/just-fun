"""Offline, byte-exact resume of a pair of interrupted MediaSource tracks."""
import json
from contextlib import contextmanager
from itertools import pairwise
from pathlib import Path
import runpy
import sys
from tempfile import TemporaryDirectory
import time
from urllib.error import HTTPError
from urllib.request import Request, urlopen

from isolated import BUILD, launch, stop

fixtures = runpy.run_path(str(Path(__file__).with_name('youtube-fragments-v7266.py')))
SECONDS = 64
# Advance the cache clock only after all in-flight tasks have terminated.
CLOCK = """
;(()=>{
  const now=Date.now;
  Date.now=()=>now()+(require('node:fs').existsSync(require('node:path').join(__dirname,'tomorrow'))?90000000:0);
})();
"""


def tracks(root):
    def make(name, fmt, source, *codec):
        path, _ = fixtures['make_track'](root, name, fmt, source, *codec)
        init = (root / (name + '-init' + path.suffix)).read_bytes()
        parts = [p.read_bytes() for p in sorted(root.glob(name + '-[0-9]*' + path.suffix))]
        assert len(parts) >= SECONDS
        return path, init, parts

    picture = make('avc', 'mp4', f'testsrc2=s=320x180:r=15:d={SECONDS}',
                   '-c:v', 'libx264', '-g', '15', '-sc_threshold', '0', '-preset', 'veryfast')
    sound = f'anoisesrc=sample_rate=48000:d={SECONDS}:seed=2026'
    for name, fmt, codec in [('aac', 'mp4', 'aac'), ('opus', 'webm', 'libopus')]:
        yield dict(video=picture, audio=make(name, fmt, sound, '-c:a', codec))


@contextmanager
def server(root):
    proc, port, log = launch(root / 'douyin.js', root / 'library', root / 'home',
                             ['--hash'] if '--hash' in sys.argv else [])
    try:
        yield f'http://127.0.0.1:{port}'
    finally:
        stop(proc, log)


def exercise(root):
    def request(suffix, body=None, expected=200):
        req = Request(origin + '/api/reading/clip-' + suffix)
        if body is not None:
            req.data = json.dumps(body).encode()
            req.add_header('Content-Type', 'application/json')
            req.add_header('Origin', origin)
            req.add_header('X-JF-Clip-Library', info['library'])
        try:
            response = urlopen(req, timeout=12)
        except HTTPError as error:
            response = error
        with response:
            data = json.load(response)
            assert response.status == expected and data['ok'] == (expected == 200), (response.status, data)
            return data

    def wait(job, stage):
        until = time.monotonic() + 20
        while time.monotonic() < until:
            state = request('video?job=' + job)
            if state['stage'] == 'downloading':
                if stage == 'fragments' and state.get('phase') == stage:
                    return state
                time.sleep(.05)
            else:
                assert state['stage'] == stage, state
                return state
        raise AssertionError(state)

    def start(key, saved=0, **meta):
        work = fixtures['clip'](key, duration=SECONDS, **meta)
        job = request('video', work)['job']
        resume = wait(job, 'fragments').get('resume')
        if not saved:
            assert not resume, resume
            return job, 0
        assert resume and resume['through'] == saved and resume['bytes'] > 0, resume
        seek = resume['from']
        assert 0 < seek < saved and int(seek) == seek, resume
        return job, int(seek)

    def put(job, status=200, **row):
        return request('video-chunk', dict(job=job, **row), status)

    def payload(kind, start_at, end_at):
        # Fresh init, then only the range requested after seeking. Simulate a
        # lost connection inside a fragment rather than a clean segment edge.
        _, init, parts = source[kind]
        if end_at == SECONDS:
            return init + b''.join(parts[start_at:])
        return init + b''.join(parts[start_at:end_at]) + parts[end_at][:811]

    def transfer(job, seek, end_at, *, corrupt=False):
        lengths = {}
        for kind in ['video', 'audio']:
            data = payload(kind, seek, end_at)
            if seek:
                assert len(data) < len(payload(kind, 0, end_at))
            if corrupt and kind == 'audio':
                # Damage only the overlap. The init and timestamps still agree.
                idx = len(payload(kind, seek, 38)) - 900
                data = data[:idx] + bytes([data[idx] ^ 1]) + data[idx+1:]
            lengths[kind] = len(data)
            # Split init and anchor across requests; all offsets refer to this
            # session, even when the server has a much larger retained prefix.
            cuts = [0, 9, *range(100003, len(data), 100003)]
            cuts += [len(payload(kind, seek, n)) - 6500 for n in (38, 60) if seek < n < end_at]
            cuts += [len(data)-73, len(data)]
            for pos, end in pairwise(sorted(set(cuts))):
                row = fixtures['chunk'](kind, pos, data[pos:end])
                if kind == 'audio' and end == len(data):
                    row['through'] = end_at
                ack = put(job, **row)
                assert ack['written'] == end
                if seek:
                    assert ack['stored'] > 0 and isinstance(ack['joined'], bool)
                    if kind == 'video' or corrupt:
                        assert not ack['joined']
                    elif end == len(data):
                        assert ack['joined']
        return lengths

    def pause(key, seek_after=0, end=38, idle=False):
        job, seek = start(key, seek_after, resume=True)
        sizes = transfer(job, seek, end)
        if idle:
            (root / 'idle').touch()
        assert put(job, hold=True, **sizes)['held']
        if idle:
            (root / 'idle').unlink()
            assert '超时' in wait(job, 'failed')['error']
        else:
            assert put(job, abort=True, keep=True)['kept']
            wait(job, 'failed')
        assert not published(key)

    def published(key):
        with urlopen(origin + '/api/data', timeout=10) as result:
            return [row for row in json.load(result)['items'] if row.get('sourceUrl') == fixtures['WATCH'] + key]

    def discard(key, saved=0, **meta):
        job, _ = start(key, saved, **meta)
        put(job, abort=True)
        wait(job, 'failed')
        assert not published(key)

    def finish(key):
        job, seek = start(key, 60, resume=True)
        sizes = transfer(job, seek, SECONDS)
        fraction = sum(sizes.values()) / sum(src[0].stat().st_size for src in source.values())
        assert fraction < .5, fraction
        put(job, end=True, **sizes)
        wait(job, 'done')
        row, = published(key)
        movie = root / (key + '.mp4')
        with urlopen(origin + row['mediaUrl'], timeout=10) as result:
            movie.write_bytes(result.read())
        for kind, (path, _, _) in source.items():
            original, hashes = fixtures['packets'](path, kind[0])
            stream, saved = fixtures['packets'](movie, kind[0])
            assert stream['codec_name'] == original['codec_name']
            assert abs(float(stream['duration']) - SECONDS) < .12, stream
            assert hashes == saved, (kind, len(hashes), len(saved))
        fixtures['ffmpeg']('-protocol_whitelist', 'file', '-i', movie, '-map', '0:v:0', '-map', '0:a:0', '-f', 'null', '-')
        print(f'  {key}: seek={seek}s, resumed upload={fraction:.1%} of original bytes')

    cache = root / 'library' / '.just-fun-cache' / '.yt-resume'
    inputs = tracks(root)
    with server(root) as origin:
        info = request('status')
        assert info.get('youtubeResume') is True, info
        source = next(inputs)
        job, _ = start('restart0001', resume=True)
        sizes = transfer(job, 0, 38)
        state, = cache.glob('*/state.json')
        assert not any(s in state.read_text(encoding='utf8') for s in ['restart0001', 'youtube.com', 'https://'])
        # Simulate process loss without an abort, after receiving additional
        # bytes on just one track. These bytes must not survive checkpoint rollback.
        put(job, **fixtures['chunk']('video', sizes['video'], b'uncommitted' * 100))
        assert not published('restart0001')
    state.with_name('state.tmp').write_bytes(b'partial manifest')
    with server(root) as origin:
        info = request('status')
        # Reconnect but lose the network again before either overlap is found.
        # This must never replace the larger, already verified prefix.
        job, seek = start('restart0001', 38, resume=True)
        put(job, **fixtures['chunk']('video', 0, payload('video', seek, 60)[:4000]))
        assert put(job, abort=True, keep=True)['kept']
        wait(job, 'failed')
        pause('restart0001', 38, 60)
        finish('restart0001')
        assert not list(cache.glob('*/state.json'))
        print('PASS MP4 restart after process loss and repeated interruptions, final 60/64 s, packet hashes and full decode')

        source = next(inputs)
        pause('timeout0001', end=60, idle=True)
        finish('timeout0001')
        print('PASS disconnected WebM audio and MP4 video, matching hashes after timeout and near-end resume')

        key = 'invalid0001'
        for meta, row in [({}, dict(abort=True, keep=True)), ({}, dict(through=1)),
                          ({'resume': True}, dict(through=-1)), ({'resume': True}, dict(through=9999))]:
            job, _ = start(key, **meta)
            if 'through' in row:
                row.update(fixtures['chunk']('video', 0, b'test'))
            put(job, 400, **row)
            wait(job, 'failed')
        pause(key)
        discard(key)  # A non-opted-in attempt must not expose the saved position.
        discard(key, 38, resume=True)
        discard(key, resume=True)
        print('PASS opt-in isolation, invalid progress, explicit abort discards the previous checkpoint')

        pause(key)
        job, seek = start(key, 38, resume=True)
        damaged = bytearray(payload('video', seek, SECONDS))
        damaged[21] ^= 1
        put(job, 400, **fixtures['chunk']('video', 0, damaged[:65536]))
        wait(job, 'failed')
        pause(key)
        job, seek = start(key, 38, resume=True)
        prefix = payload('video', seek, 38)
        put(job, **fixtures['chunk']('video', 0, prefix))
        put(job, 400, **fixtures['chunk']('video', len(prefix), prefix[-32768:]))
        wait(job, 'failed')
        pause(key)
        job, seek = start(key, 38, resume=True)
        sizes = transfer(job, seek, SECONDS, corrupt=True)
        put(job, 400, end=True, **sizes)
        wait(job, 'failed')
        discard(key, resume=True)
        pause(key)
        picture, = cache.glob('*/picture')
        with picture.open('r+b') as file:
            file.seek(30000)
            flipped = file.read(1)[0] ^ 1
            file.seek(30000)
            file.write(bytes([flipped]))
        discard(key, resume=True)
        print('PASS changed init, ambiguous or mismatched overlaps and corrupt saved media cannot publish')

        for n in range(3):
            pause(f'bounded000{n}')
        assert len(list(cache.glob('*/state.json'))) == 2
        discard('bounded0000', resume=True)
        (root / 'tomorrow').touch()
        discard('bounded0002', resume=True)
        assert not list(cache.glob('*/state.json'))
        assert not (root / 'outbound').exists()
        print('PASS bounded retention, expiry after 25 hours on next use and no outbound requests')


if __name__ == '__main__':
    with TemporaryDirectory(prefix='jf-architecture-test-yt-resume-') as tmp:
        root = Path(tmp)
        library = root / 'library'
        library.mkdir()
        script = root / 'douyin.js'
        script.write_bytes(b"'use strict';\n" + (fixtures['PRELUDE'] + CLOCK).encode() + BUILD.read_bytes())
        exercise(root)
