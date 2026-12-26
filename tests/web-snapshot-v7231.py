"""Exercise web import through the built server without outbound connections."""
import json
import re
import shutil
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.error import HTTPError
from urllib.request import Request, urlopen

from isolated import BUILD, launch, sha, stop


IMPORT = '/api/reading/import-web'
PATH = '/blog/2026/12/weekly-issue-425.html'
SOURCE = 'https://www.ruanyifeng.com' + PATH + '?edition=reader&from=library'
ARCHIVE = 'https://raw.githubusercontent.com/ruanyf/weekly/master/docs/issue-425.md'
IMAGE = 'https://example.org/illustration.png'
TITLE = '科技爱好者周刊（第 425 期）：测试样刊'
SECTION = '本周观察'
ALT = '前往书房的小径'
MARKDOWN = f"""# {TITLE}

这是一篇专为测试网页导入制作的样文，图片无法下载时，读者仍能继续阅读。

## {SECTION}

清晨的树林里，沿着小径走到尽头就能看到一间书房。

![{ALT}]({IMAGE})
"""


def fixture(script):
    # The network stub records every call, including failed retries, outside the library.
    shutil.copyfile(BUILD, script)
    with script.open('a', encoding='utf-8') as out:
        out.write(f"""
            ;jfWebFetch=async(request, {{image=false}}={{}})=>{{
              const url=String(request);
              require('node:fs').appendFileSync('fetch.jsonl',JSON.stringify([url,image])+'\\n');
              if(url!=={json.dumps(ARCHIVE)} || image)throw jfReaderError(502,'fixture unavailable');
              const text={json.dumps(MARKDOWN, ensure_ascii=False)};
              return {{url,type:'text/plain',text,data:Buffer.from(text)}};
            }};
        """)


def api(port, path=IMPORT, *, url=None, token=None, expected=200, **headers):
    body = None if url is None else json.dumps(dict(url=url, token=token)).encode()
    req = Request(f'http://127.0.0.1:{port}{path}', data=body,
                  headers={'Content-Type': 'application/json', **headers})
    try:
        response = urlopen(req, timeout=12)
    except HTTPError as error:
        response = error
    with response:
        result = json.load(response)
        assert response.status == expected and result['ok'] == (expected == 200), (response.status, result)
        return result


def main():
    with TemporaryDirectory(prefix='jf-architecture-test-web-snapshot-') as td:
        root = Path(td)
        script, lib, home = root / 'douyin.js', root / 'library', root / 'home'
        lib.mkdir()
        fixture(script)
        calls = home / 'fetch.jsonl'
        proc, port, log = launch(script, lib, home, flags=('--hash',))
        try:
            api(port, url=SOURCE, expected=403, Origin='https://example.org')
            api(port, url=SOURCE, expected=403, **{'Sec-Fetch-Site': 'cross-site'})
            api(port, url=SOURCE, expected=415, **{'Content-Type': 'text/plain'})
            for url, code in [('file:///tmp/example.html', 400), ('http://127.0.0.1/private', 403),
                              ('https://name:pass@example.org/', 400), ('', 400)]:
                api(port, url=url, expected=code)
            assert not calls.exists(), 'Invalid requests reached the network layer'

            # A lookalike host must not activate the official weekly fallback.
            unrelated = 'https://www.ruanyifeng.com.example.org' + PATH
            api(port, url=unrelated, expected=502)
            assert api(port, '/api/books?refresh=1')['books'] == []
            assert not list((lib / '网页收藏').glob('*'))

            draft = api(port, '/api/reading/web-preview', url=SOURCE)
            assert draft['preview']['archive'] and draft['preview']['author'] == '阮一峰'
            assert not draft['preview']['date']
            saved = api(port, url=SOURCE + '#comments', token=draft['token'])
            assert not saved['existing'] and saved['missingImages'] == 1, saved
            book = saved['book']
            assert book['webUrl'] == SOURCE and book['title'] == TITLE and book['ext'] == 'EPUB', book
            assert book['webArchive'] and book['webAuthor'] == '阮一峰' and not book['webDate']
            assert re.fullmatch('[a-f0-9]{32}', book['managedName']), book
            physical = lib / '网页收藏' / book['managedName']
            digest = sha(physical)
            # Only the original site receives its query string. Neither the fragment
            # nor the query may leak to the Markdown archive or illustration host.
            history = calls.read_text(encoding='utf-8')
            assert [json.loads(line) for line in history.splitlines()] == [
                [unrelated, False], [SOURCE, False], [ARCHIVE, False], [IMAGE, True]]
        finally:
            stop(proc, log)

        proc, port, log = launch(script, lib, home)
        try:
            duplicate = api(port, url=SOURCE + '#different')
            assert duplicate['book']['webArchive']
            assert duplicate['existing'] and duplicate['book']['id'] == book['id'], duplicate
            shelf = api(port, '/api/books?refresh=1')['books']
            assert [(b['id'], b['webUrl']) for b in shelf] == [(book['id'], SOURCE)], shelf
            outline = api(port, '/api/reading/outline?id=' + book['id'])
            assert [c['title'] for c in outline['chapters']] == [TITLE, SECTION], outline
            section = api(port, '/api/reading/chapter?chapter=1&id=' + book['id'])
            assert ALT in section['text'] and '<img' not in section['html'] and IMAGE not in section['html']
            assert list(physical.parent.iterdir()) == [physical] and sha(physical) == digest
            assert calls.read_text(encoding='utf-8') == history, 'Reopening contacted the network'
        finally:
            stop(proc, log)
    print('PASS web API guards, weekly fallback, query isolation, alt text, hash names and offline reuse')


if __name__ == '__main__':
    main()
