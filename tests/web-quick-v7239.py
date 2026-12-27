"""One-click web saves against isolated local libraries, without public network access."""
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from tempfile import TemporaryDirectory
import json
import shutil
from urllib.error import HTTPError
from urllib.request import Request, urlopen

from isolated import BUILD, launch, sha, stop


SOURCE = 'https://example.org/essay?edition=1'
FIRST = '一场大雨过后，山脚下的旧书房里，墙上挂着新画好的行路地图。'
SECOND = '傍晚溪流涨了水，旅人们正在河畔的小木屋里等待最后一班船。'
FULL = FIRST + SECOND


def api(port, endpoint, expected=200, **body):
    url = f'http://127.0.0.1:{port}/api/reading/{endpoint}'
    request = Request(url, data=json.dumps(body).encode() if body else None,
                      headers={'Content-Type': 'application/json'})
    try:
        response = urlopen(request, timeout=35)
    except HTTPError as error:
        response = error
    with response:
        result = json.load(response)
        assert response.status == expected and result['ok'] == (expected == 200), result
        return result


def capture(text, title='河畔'):
    return f'<html><head><title>{title}</title></head><body><article><p>{text}</p></article></body></html>'


def quick(port, text, selection=False, expected=200):
    return api(port, 'import-web', expected, url=SOURCE + '#part', html=capture(text),
               title='河畔', quick=True, selection=selection)


def lookup(port, text=None, **fields):
    if text is not None:
        fields.update(selection=True, html=capture(text, '更新后的标题'))
    result = api(port, 'clip-lookup', url=SOURCE, **fields)
    assert result['existing'] == bool(result['id'])
    return result['id']


def exercise(root, script, hashed):
    library, home = root / 'library', root / 'home'
    library.mkdir(parents=True)
    if not hashed:
        # Exercise the old 10,000-book cutoff without allocating large PDFs.
        for i in range(10001):
            (library / f'{i}.txt').touch()
    proc, port, log = launch(script, library, home, flags=['--hash'] if hashed else [])
    folder = library / '网页收藏'
    try:
        assert lookup(port) is None
        assert not (home / 'shelf-read').exists()
        api(port, 'import-web', 400, url=SOURCE, quick=True)
        quick(port, '太短', expected=422)
        assert lookup(port) is None
        first = quick(port, FIRST, True)
        excerpt = first['book']
        assert not first['existing'] and excerpt['webSelection'] and excerpt['webUrl'] == SOURCE
        assert lookup(port) is None and lookup(port, FIRST) == excerpt['id']
        assert lookup(port, SECOND) is None
        assert lookup(port, f'<a href="https://example.org/map">{FIRST}</a>') is None
        assert quick(port, f'<strong>{FIRST}</strong>', True)['existing']
        with ThreadPoolExecutor(max_workers=3) as pool:
            receipts = list(pool.map(lambda _: quick(port, FULL), range(3)))
        assert sorted(x['existing'] for x in receipts) == [False, True, True], receipts
        only = receipts[0]['book']
        assert all(x['book']['id'] == only['id'] != excerpt['id'] for x in receipts)
        assert not only.get('webSelection')
        other = quick(port, SECOND, True)['book']
        assert other['id'] not in (only['id'], excerpt['id'])
        assert lookup(port, selection=True) == other['id']
        assert lookup(port) == only['id'] == quick(port, FULL)['book']['id']
        assert lookup(port, FIRST) == excerpt['id'] and lookup(port, SECOND) == other['id']
        assert not api(port, 'clip-lookup', url=SOURCE + '&view=alt')['existing']

        note = {'id': 'a' * 24, 'title': '原版摘录', 'content': '保留旧书和原来的阅读笔记',
                'quotes': [{'text': FIRST, 'bookId': only['id'], 'chapter': 0, 'anchorStart': 0}]}
        saved = api(port, 'workspace', action='note', revision=0, note=note)
        original = {p.name: sha(p) for p in folder.iterdir()}
        assert len(original) == 3
        changed = capture(FULL + '天色已晚。')
        draft = api(port, 'web-preview', url=SOURCE, html=changed)
        assert draft['existing']['id'] == only['id']
        api(port, 'import-web', 409, url=SOURCE, token=draft['token'])
        latest = api(port, 'import-web', url=SOURCE, refreshId=only['id'], token=draft['token'])['book']
        assert latest['id'] != only['id'] and quick(port, FULL)['book']['id'] == latest['id']
        selection = api(port, 'web-preview', url=SOURCE, html=capture(FIRST), selection=True)
        assert selection['existing']['id'] == excerpt['id']
        copy = api(port, 'import-web', url=SOURCE, refreshId=excerpt['id'], token=selection['token'])['book']
        assert copy['webSelection'] and copy['id'] != excerpt['id']
        assert lookup(port, FIRST) == copy['id'] and lookup(port) == latest['id']
        assert api(port, 'workspace')['notes'] == saved['notes']
        assert len(list(folder.iterdir())) == 5
        assert all(sha(folder / name) == value for name, value in original.items())
        assert not (home / 'forced-scan').exists()
    finally:
        stop(proc, log)

    proc, port, log = launch(script, library, home)
    try:
        assert lookup(port, FIRST) == copy['id'] and lookup(port) == latest['id']
        assert lookup(port, SECOND) == other['id']
        assert api(port, 'workspace')['notes'] == saved['notes']
        assert not (home / 'forced-scan').exists()
        # A now-missing current edition must not keep returning a dead link.
        (folder / latest['managedName']).rename(home / 'moved.epub')
        assert lookup(port) == only['id']
        assert not (home / 'network').exists()
    finally:
        stop(proc, log)
    print('PASS', 'Hash' if hashed else '10,001 books', 'selections, full text, retry, versions, notes, restart')


def main():
    with TemporaryDirectory(prefix='jf-architecture-test-web-quick-') as tmp:
        root = Path(tmp)
        script = root / 'test.js'
        shutil.copyfile(BUILD, script)
        with script.open('a', encoding='utf-8') as app:
            app.write("""
              ;jfWebFetch=async()=>{fs.writeFileSync('network','unexpected');throw jfReaderError(502,'offline');};
              const originalList=jfListBooks;
              jfListBooks=function(force){
                fs.writeFileSync('shelf-read','read');
                if(force)fs.writeFileSync('forced-scan','unexpected');
                return originalList(force);
              };
            """)
        exercise(root / 'private', script, True)
        exercise(root / 'large', script, False)


if __name__ == '__main__':
    main()
