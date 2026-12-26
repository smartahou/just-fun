"""Isolated HTTP regression for webpage previews, retained editions and missing pictures."""
import json
import shutil
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.error import HTTPError
from urllib.request import Request, urlopen
from zipfile import ZipFile

from isolated import BUILD, launch, sha, stop


PREVIEW = '/api/reading/web-preview'
IMPORT = '/api/reading/import-web'
SOURCE = 'https://example.org/issues/425.html'
OTHER = 'https://example.org/issues/426.html'
FIRST = 'https://example.org/issues/river.png'
SECOND = 'https://example.org/issues/bridge.png'
TITLE = '晚舟与石桥'
OLD = '窗外的云朵倒映在河面上，桥边的树上停着一只白鹭。'
NEW = '雨后的长桥上架起了一座小书亭，门外摆着几把椅子。'
ALT = '桥 &amp; 河岸'
HTML = ('<meta name="author" content="林青"><meta property="article:published_time" content="2026-12-25">'
        f'<article><h1>{TITLE}</h1><p>第一天来到镇上。{OLD}</p>'
        '<img src="river.png" alt="河流"><h2>过桥</h2>'
        f'<p>沿着河岸走到石桥边。</p><img src="bridge.png" alt="{ALT}">'
        '<p>从另一头望回去。</p><img src="bridge.png" alt="回望"></article>')


def fixture(script):
    # Record every request. The publisher and the missing image can change
    # independently after a preview, while the real server and workers run.
    png = ('iVBORw0KGgoAAAANSUhEUgAAAPAAAAB4AQAAAADkzUKKAAAAJUlEQVR42u3JIQEAAAwC'
           'MPpHISUNri43u/QUrbXWWmuttdb6swdq+1coziPTUQAAAABJRU5ErkJggg==')
    shutil.copyfile(BUILD, script)
    with script.open('a', encoding='utf-8') as out:
        out.write(f"""
            ;jfWebFetch=async(request, {{image=false}}={{}})=>{{
              const fs=require('node:fs'),url=String(request);
              fs.appendFileSync('requests.jsonl',JSON.stringify([url,image])+'\\n');
              if(!image && url==={json.dumps(SOURCE)}){{
                const text=fs.existsSync('updated') ?
                  {json.dumps(HTML.replace(OLD, NEW))} : {json.dumps(HTML)};
                return {{url,type:'text/html',text,data:Buffer.from(text)}};
              }}
              if(image && (url==={json.dumps(FIRST)} ||
                 (url==={json.dumps(SECOND)} && fs.existsSync('available'))))
                return {{url,type:'image/png',data:Buffer.from('{png}','base64')}};
              throw jfReaderError(502,'fixture unavailable');
            }};
        """)


def api(port, path=IMPORT, *, expected=200, **data):
    request = Request(f'http://127.0.0.1:{port}{path}', data=json.dumps(data).encode() if data else None,
                      headers={'Content-Type': 'application/json'})
    try:
        response = urlopen(request, timeout=15)
    except HTTPError as error:
        response = error
    with response:
        result = json.load(response)
        assert response.status == expected and result['ok'] == (expected == 200), (path, response.status, result)
        return result


def main():
    with TemporaryDirectory(prefix='jf-architecture-test-web-versions-') as td:
        root = Path(td)
        script, lib, home = root / 'douyin.js', root / 'library', root / 'home'
        lib.mkdir()
        folder = lib / '网页收藏'
        fixture(script)

        def calls():
            return [json.loads(line) for line in (home / 'requests.jsonl').read_text(encoding='utf-8').splitlines()]

        def files():
            return {p.name: sha(p) for p in folder.iterdir()}

        proc, port, log = launch(script, lib, home, flags=('--hash',))
        try:
            # Evict an actual preview from the four-entry cache without waiting three minutes.
            token = api(port, PREVIEW, url=OTHER, html=HTML)['token']
            for i in range(4):
                api(port, PREVIEW, url=f'{OTHER}?clip={i}', html=HTML)
            api(port, url=OTHER, token=token, expected=409)

            draft = api(port, PREVIEW, url=SOURCE + '#start')
            info = draft['preview']
            assert draft['existing'] is None and draft['token']
            assert (info['title'], info['author'], info['date']) == (TITLE, '林青', '2026-12-25'), info
            assert info['imageCount'] == 2 and info['sections'] == [TITLE, '过桥'], info
            assert OLD in info['preview'] and 'images' not in info, info
            api(port, url=OTHER, token=draft['token'], expected=409)
            assert api(port, '/api/books?refresh=1')['books'] == []
            assert not list(folder.glob('*'))
            history = [[SOURCE, False]]
            assert calls() == history

            # The page changes between preview and save. Only pictures may be fetched.
            (home / 'updated').touch()
            saved = api(port, url=SOURCE, token=draft['token'])
            history += [[FIRST, True], [SECOND, True]]
            assert calls() == history
            old = saved['book']
            assert not saved['existing'] and saved['missingImages'] == old['webMissing'] == 1
            assert old['webUrl'] == SOURCE and old['webAuthor'] == '林青' and old['webDate'] == '2026-12-25'
            assert old['webRepairable']
            initial = files()
            assert set(initial) == {old['managedName']}
            with ZipFile(folder / old['managedName']) as book:
                assert OLD in book.read('ch0.xhtml').decode() and NEW not in book.read('ch0.xhtml').decode()
                first = book.read('images/0.png')
                assert 'images/1.png' not in book.namelist()
                assert json.loads(book.read('META-INF/jf-missing.json')) == [{'index': 1, 'url': SECOND}]
                assert book.read('ch1.xhtml').decode().count('<!--jf-missing:1-->') == 2

            # Existing books must not bypass rejection of a consumed or foreign token.
            api(port, url=SOURCE, token=draft['token'], expected=409)
            api(port, url=SOURCE, refreshId=old['id'], token=draft['token'], expected=409)
            wrong = api(port, PREVIEW, url=OTHER, html=HTML)
            api(port, url=SOURCE, token=wrong['token'], expected=409)
            api(port, url=SOURCE, html=HTML, expected=409)
            copy = api(port, PREVIEW, url=SOURCE, html=HTML)
            assert copy['existing']['id'] == old['id']
            api(port, url=SOURCE, token=copy['token'], expected=409)
            api(port, url=SOURCE, repairId=old['id'], token=copy['token'], expected=409)
            api(port, url=SOURCE, refreshId='0' * 16, expected=404)
            api(port, url=SOURCE, repairId=old['id'], refreshId=old['id'], expected=400)
            assert calls() == history

            api(port, url=SOURCE, repairId=old['id'], expected=502)
            history.append([SECOND, True])
            assert calls() == history and files() == initial

            (home / 'available').touch()
            patched = api(port, url=SOURCE, repairId=old['id'])
            history.append([SECOND, True])
            assert calls() == history
            repaired = patched['book']
            assert patched['restored'] == 1 and patched['missingImages'] == repaired['webMissing'] == 0
            assert repaired['id'] != old['id'] and not repaired['webRepairable']
            with ZipFile(folder / repaired['managedName']) as book:
                assert book.read('images/0.png') == first and book.read('images/1.png').startswith(b'\x89PNG')
                assert OLD in book.read('ch0.xhtml').decode()
                assert 'META-INF/jf-missing.json' not in book.namelist()
                chapter = book.read('ch1.xhtml').decode()
                assert chapter.count('src="images/1.png"') == 2 and f'alt="{ALT}"' in chapter
                assert 'jf-missing' not in chapter
            pair = files()
            assert len(pair) == 2 and initial.items() <= pair.items()
            api(port, url=SOURCE, repairId=repaired['id'], expected=422)
            assert api(port, url=SOURCE)['book']['id'] == repaired['id']
            assert calls() == history

            updated = api(port, url=SOURCE, refreshId=repaired['id'])
            history += [[SOURCE, False], [FIRST, True], [SECOND, True]]
            latest = updated['book']
            assert not updated['existing'] and latest['id'] not in (old['id'], repaired['id'])
            assert updated['missingImages'] == 0 and calls() == history
            chapter = api(port, '/api/reading/chapter?chapter=0&id=' + latest['id'])
            assert NEW in chapter['text'] and OLD not in chapter['text']
            assert OLD in api(port, '/api/reading/chapter?chapter=0&id=' + old['id'])['text']

            other = api(port, url=OTHER, html=f'<article><h1>另一期</h1><p>{OLD}{NEW}</p></article>')['book']
            for field in ('refreshId', 'repairId'):
                api(port, url=OTHER, expected=409, **{field: old['id']})
                api(port, url=SOURCE, expected=409, **{field: other['id']})
            all_files = files()
            assert len(all_files) == 4 and pair.items() <= all_files.items() and calls() == history
            # A valid token is transient. Restarting must not restore any preview.
            pending = api(port, PREVIEW, url=SOURCE, html=HTML)
            assert pending['existing']['id'] == latest['id']
        finally:
            stop(proc, log)

        proc, port, log = launch(script, lib, home)
        try:
            # Reuse the most recent edition after a cold scan, without a network request.
            api(port, url=SOURCE, refreshId=latest['id'], token=pending['token'], expected=409)
            reused = api(port, url=SOURCE + '#other-section')
            assert reused['existing'] and reused['book']['id'] == latest['id'], reused
            assert calls() == history and files() == all_files
            # A deleted snapshot must never be rebound to the wrong text when
            # re-imported with the same source and headline.
            (folder / other['managedName']).rename(home / 'archived.epub')
            fresh = api(port, url=OTHER, html=f'<article><h1>另一期</h1><p>{NEW}{OLD}</p></article>')['book']
            assert fresh['id'] != other['id'] and fresh['webSavedAt'] >= other['webSavedAt']
        finally:
            stop(proc, log)
    print('PASS web preview and token reuse, missing-image retry, separate editions and offline restart')


if __name__ == '__main__':
    main()
