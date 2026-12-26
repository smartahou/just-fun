"""Real HTTP permission and delivery checks for the command-only relay."""
from contextlib import closing
from http.client import HTTPConnection
from ipaddress import ip_address
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.parse import parse_qs, urlsplit
import json
import socket
import subprocess
import sys
import time

from isolated import BUILD, api_wait, launch, make_fixture, media_entries, sha, stop


def request(host, path, data=None, cookie=''):
    # Connect directly. Never send a private session to an HTTP proxy.
    conn = HTTPConnection(host, timeout=6)
    headers = {'Origin': 'http://' + host, 'Cookie': cookie}
    if data is not None:
        headers.update({'Content-Type': 'application/json', 'X-JF-Relay': '1'})
        conn.request('POST', path, json.dumps(data).encode(), headers)
    else:
        conn.request('GET', path, headers=headers)
    return conn


def receive(conn, expected=200):
    with closing(conn):
        res = conn.getresponse()
        assert res.status == expected, (res.status, expected)
        body = json.loads(res.read())
        return body, res.getheader('Set-Cookie', '').split(';')[0]


def api(host, path, data=None, cookie='', expected=200):
    return receive(request(host, path, data, cookie), expected)[0]


def pair(desktop, kind, key, summary, mode='remote'):
    data = dict(mode=mode, kind=kind, id=key, position=summary)
    offer = api(desktop, '/api/relay/start', data)
    url = urlsplit(offer['links'][0]['url'])
    ticket, = parse_qs(url.fragment)['relay']
    receiver = url.netloc
    claim, cookie = receive(request(receiver, '/api/relay/claim', {'ticket': ticket}))
    assert claim['kind'] == kind and claim['mode'] == mode and cookie and claim['grant']
    if mode == 'remote':
        for result in (claim, api(receiver, '/api/relay/current', cookie=cookie)):
            assert not {'id', 'book', 'video', 'session'} & result.keys()
            assert 'private' not in json.dumps(result)
        assert 'grant' not in api(receiver, '/api/relay/current', cookie=cookie)
    return receiver, cookie, claim['grant'], {'session': offer['session']}


def exercise(desktop, video, book):
    start = {'title': 'Short film', 'time': 2, 'duration': 60, 'paused': True,
             'extra': {'private': True}, 'mediaUrl': '/private', 'id': video}
    phone, cookie, grant, session = pair(desktop, 'video', video, start)
    cmd = '/api/relay/command'
    poll = '/api/relay/remote-poll'
    for path in ('/api/data', '/api/books', '/api/reading/workspace', '/media/' + video,
                 '/api/reading/pdf?id=' + book, '/api/jf-pdf/pdf.min.mjs'):
        api(phone, path, cookie=cookie, expected=403)
    api(phone, '/api/relay/progress', dict(grant=grant, seq=1, position=start), cookie, 403)
    api(phone, cmd, dict(grant=grant, seq=1, action='toggle'), expected=403)
    api(phone, cmd, dict(grant=grant, seq=1, action='page', value=1), cookie, 403)
    api(phone, cmd, dict(grant=grant, seq=1, action='scroll', value=.5), cookie, 403)
    for name, bad in [('volume', 1.1), ('seek', -1), ('seek', 61), ('boost', 1), ('next', {'id': video})]:
        api(phone, cmd, dict(grant=grant, seq=1, action=name, value=bad), cookie, 400)
    print('PASS limited remote summary, private assets denied and video command bounds')

    with closing(request(phone, '/api/relay/events', cookie=cookie)) as conn:
        stream = conn.getresponse()
        assert stream.status == 200 and stream.readline().startswith(b':') and stream.readline() == b'\n'
        waiting = request(desktop, poll, session)
        status = api(desktop, '/api/relay/status', dict(**session, position={**start, 'time': 12}))
        assert status['mode'] == 'remote' and status['connected']
        payload = json.loads(stream.readline().removeprefix(b'data: '))
        assert payload == {'position': status['position']} and payload['position']['time'] == 12
        assert 'private' not in json.dumps(payload) and stream.readline() == b'\n'
        api(phone, cmd, dict(grant=grant, seq=1, action='boost', value=True), cookie)
        assert receive(waiting)[0]['commands'] == [{'action': 'boost', 'value': True}]
        # Another heartbeat without a pending poll must never run later.
        api(phone, cmd, dict(grant=grant, seq=2, action='boost', value=True), cookie)
        api(phone, cmd, dict(grant=grant, seq=4, action='seek', value=8), cookie)
        for seq in (3, 4):
            api(phone, cmd, dict(grant=grant, seq=seq, action='next'), cookie)
        assert api(desktop, poll, session)['commands'] == [{'action': 'seek', 'value': 8}]
        api(phone, cmd, dict(grant=grant, seq=5, action='favorite'), cookie)
        resume = api(phone, '/api/relay/resume', {}, cookie)
        assert not {'book', 'video', 'id'} & resume.keys() and resume['grant'] != grant
        assert stream.readline() == b'data: ended\n'
    api(phone, cmd, dict(grant=grant, seq=6, action='next'), cookie, 403)
    grant = resume['grant']
    api(phone, cmd, dict(grant=grant, seq=1, action='toggle'), cookie)
    assert api(desktop, poll, session)['commands'] == [{'action': 'toggle'}]
    print('PASS SSE, immediate hold, no stale boost, no duplicate/disordered actions, single writer')

    for seq in range(2, 18):
        api(phone, cmd, dict(grant=grant, seq=seq, action='prev'), cookie)
    api(phone, cmd, dict(grant=grant, seq=18, action='next'), cookie, 429)
    time.sleep(1.6)  # Deliberately outlast the 1.5s delivery window.
    api(phone, cmd, dict(grant=grant, seq=19, action='mute'), cookie)
    assert api(desktop, poll, session)['commands'] == [{'action': 'mute'}]
    # A heartbeat without a listener cannot fill the queue. Its volume
    # still counts against the per-second command limit.
    for seq in range(20, 49):
        api(phone, cmd, dict(grant=grant, seq=seq, action='boost', value=True), cookie)
    api(phone, cmd, dict(grant=grant, seq=49, action='next'), cookie, 429)
    assert api(desktop, poll, session) == {'ok': True, 'state': 'active', 'commands': []}
    waiting = request(desktop, poll, session)
    api(phone, '/api/relay/end', dict(grant=grant, seq=50), cookie)
    assert receive(waiting)[0] == {'ok': True, 'state': 'ended', 'commands': []}
    assert api(desktop, '/api/relay/status', session)['position']['time'] == 12
    print('PASS queue and rate limits, stale actions dropped, empty and ended polls')

    phone, cookie, grant, session = pair(desktop, 'book', book, {'mode': 'pdf', 'page': 3, 'pages': 8, 'title': 'Book'})
    for path in ('/api/reading/outline?id=' + book, '/api/reading/chapter?id=' + book + '&chapter=0',
                 '/api/reading/workspace', '/media/' + video):
        api(phone, path, cookie=cookie, expected=403)
    api(phone, '/api/reading/workspace', {'action': 'progress', 'bookId': book}, cookie, 403)
    api(phone, cmd, dict(grant=grant, seq=1, action='favorite'), cookie, 403)
    for bad in (0, 2.5, 9):
        api(phone, cmd, dict(grant=grant, seq=1, action='page', value=bad), cookie, 400)
    api(phone, cmd, dict(grant=grant, seq=1, action='page', value=8), cookie)
    assert api(desktop, poll, session)['commands'] == [{'action': 'page', 'value': 8}]
    for bad in (None, True, '1', -2.1, 2.1):
        api(phone, cmd, dict(grant=grant, seq=2, action='scroll', value=bad), cookie, 400)
    for seq, value in enumerate((.375, -.125), start=2):
        api(phone, cmd, dict(grant=grant, seq=seq, action='scroll', value=value), cookie)
        assert api(desktop, poll, session)['commands'] == [{'action': 'scroll', 'value': value}]
    api(phone, cmd, dict(grant=grant, seq=4, action='scroll', value=.4), cookie)
    time.sleep(.45)
    api(phone, cmd, dict(grant=grant, seq=5, action='next'), cookie)
    assert api(desktop, poll, session)['commands'] == [{'action': 'next'}]
    print('PASS only fresh, bounded, signed book scroll distances reach the desktop')
    assert api(desktop, '/api/relay/stop', session)['state'] == 'ended'
    phone, cookie, grant, session = pair(desktop, 'book', book, {'chapter': 0}, 'transfer')
    api(desktop, poll, session, expected=403)
    api(phone, cmd, dict(grant=grant, seq=1, action='next'), cookie, 403)
    assert api(phone, '/api/reading/outline?id=' + book, cookie=cookie)['book']['id'] == book
    api(desktop, '/api/relay/stop', session)
    print('PASS book page scope, desktop stop and transfer isolation')


def idle_desktop(desktop, book):
    # Optional real-time check. Only the desktop may renew the 90-second lease.
    phone, cookie, grant, session = pair(desktop, 'book', book, {'page': 1, 'pages': 3})
    with closing(request(phone, '/api/relay/events', cookie=cookie)) as conn:
        conn.sock.settimeout(40)
        stream = conn.getresponse()
        assert stream.status == 200 and stream.readline().startswith(b':')
        time.sleep(5)
        assert api(desktop, '/api/relay/status', session)['connected']
        start = time.monotonic()
        for seq in range(1, 13):
            time.sleep(7)
            data = dict(grant=grant, seq=seq, action='next')
            assert api(phone, '/api/relay/command', data, cookie)['state'] == 'active'
        assert b'data: ended\n' in stream
        elapsed = time.monotonic() - start
        assert 89 <= elapsed < 100, elapsed
        assert api(desktop, '/api/relay/status', session)['state'] == 'ended'
        print('PASS remote desktop lease expired after %.2fs despite phone activity' % elapsed)


def busy_port(desktop, video):
    # Switching the QR mode must not move a saved home-screen application
    # to another origin when another instance holds the default port.
    with socket.socket() as blocker:
        reserved = False
        try:
            if hasattr(socket, 'SO_EXCLUSIVEADDRUSE'):
                blocker.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
            blocker.bind(('0.0.0.0', 3867))
            reserved = True
        except OSError:
            # The test can also run alongside an instance already using 3867.
            pass
        pos = {'time': 1, 'paused': True}
        first, _, _, session = pair(desktop, 'video', video, pos, 'transfer')
        api(desktop, '/api/relay/stop', session)
        second, _, _, session = pair(desktop, 'video', video, pos)
        api(desktop, '/api/relay/stop', session)
        assert first == second, (first, second)
        if reserved:
            assert not first.endswith(':3867'), first
        print('PASS stable pairing address across mode changes with default port occupied')


def main():
    interfaces = subprocess.check_output(['node', '-e', """
        console.log(JSON.stringify(Object.values(require('os').networkInterfaces()).flat()
          .filter(x=>x.family==='IPv4' && !x.internal).map(x=>x.address)))
    """])
    if not any(ip_address(a).is_private for a in json.loads(interfaces)):
        print('SKIP real remote requires a private IPv4 interface')
        return
    with TemporaryDirectory(prefix='jf-architecture-test-remote-') as tmp:
        root = Path(tmp)
        lib = root / 'library'
        before = make_fixture(lib)
        (lib / 'test.txt').write_text('Just Fun test.\n' * 30, encoding='utf-8')
        before['test.txt'] = sha(lib / 'test.txt')
        proc, port, log = launch(BUILD, lib, root / 'home')
        try:
            desktop = '127.0.0.1:' + str(port)
            video = next(v['key'] for v in media_entries(api_wait(port)) if v['kind'] == 'video')
            book = api(desktop, '/api/books')['books'][0]['id']
            busy_port(desktop, video)
            exercise(desktop, video, book)
            if '--idle' in sys.argv:
                idle_desktop(desktop, book)
            assert all(sha(lib / name) == digest for name, digest in before.items())
        finally:
            stop(proc, log)


if __name__ == '__main__':
    main()
