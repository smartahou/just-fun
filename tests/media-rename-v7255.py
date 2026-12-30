"""Legacy file flags, physical names and display-only rename in isolated libraries."""
from contextlib import contextmanager
import json
from pathlib import Path
import shutil
from tempfile import TemporaryDirectory
import time

from playwright.sync_api import expect, sync_playwright
from isolated import BUILD, launch, make_fixture, sha, stop


@contextmanager
def server(browser, base, hashed):
    proc, port, log = launch(base / 'app.js', base / 'lib', base / 'home', ['--hash'] if hashed else [])
    page = browser.new_page(base_url=f'http://127.0.0.1:{port}', viewport={'width': 1240, 'height': 800})
    page.set_default_timeout(12000)
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    try:
        yield page
        assert not errors, errors
    finally:
        page.close()
        stop(proc, log)


def ready(page, count):
    for _ in range(120):
        data = page.request.get('/api/data').json()
        if data['scanStatus']=='ready' and len(data['items'])==count:
            return {item['key']: item for item in data['items']}
        time.sleep(.1)
    raise AssertionError('Scan did not finish')


def rename(page, key, name, audio=False):
    response = page.request.post('/api/rename-audio' if audio else '/api/media-rename',
                                 data={'key': key, 'name': name})
    assert response.ok, (response.status, response.text())
    assert response.json()['displayName']==name


def run(browser, base, hashed):
    base.mkdir()
    shutil.copyfile(BUILD, base / 'app.js')
    lib = base / 'lib'
    make_fixture(lib)
    (lib / 'data').mkdir()
    nested = lib / '中文 素材'
    (lib / '测试音频 2.mp3').rename(lib / 'data' / '配乐.mp3')
    (lib / '测试图片 3.png').rename(nested / '图片.png')
    document = nested / '笔记.docx'
    document.write_bytes(b'untouched')
    # Exercise the large-library path, which serves the cached index before
    # the initial scan, without relying on a sleep to hit the rename window.
    if not hashed:
        shutil.copyfile(nested / '图片.png', nested / '已有.png')
        for i in range(509):
            shutil.copyfile(nested / '图片.png', lib / f'photo-{i}.png')
    count = 3 if hashed else 513
    with server(browser, base, hashed) as page:
        ready(page, count)
    cache = lib / '.douyin-nav-cache' / 'data.json'
    data = json.loads(cache.read_text(encoding='utf8'))
    files = {'测试视频 1.mp4': lib, '图片.png': nested, '配乐.mp3': lib / 'data'}
    keys, paths, digests = {}, {}, {}
    for row in data['items']:
        name = row['originalName']
        if name not in files:
            continue
        row.update(readOnly=True, favorite=True, rating=4, creator='张三、李四')
        keys[name] = row['key']
        paths[name] = files[name] / row['managedName']
        digests[name] = sha(paths[name])
    cache.write_text(json.dumps(data), encoding='utf8')
    video, audio, image = keys['测试视频 1.mp4'], keys['配乐.mp3'], keys['图片.png']
    with server(browser, base, hashed) as page:
        rename(page, audio, '声音.mp3', audio=True)
        for _ in range(100):
            items = ready(page, count)
            if all(not items[key]['readOnly'] for key in keys.values()):
                break
            time.sleep(.1)
        assert all(not items[key]['readOnly'] for key in keys.values()), 'Unchanged legacy rows still blocked'
        data = page.request.get('/api/data').json()
        assert any(f['relativeDir']=='source/中文 素材' and f['readOnly'] for f in data['folders'])
        page.goto('/', wait_until='domcontentloaded')
        page.wait_for_function("!document.body.classList.contains('jfBooting') && allItems.length>0")
        # A tab opened before the scan can still have the old flag in memory.
        page.evaluate("""key=>{
            allItems.find(item=>item.key===key).readOnly=true;
            rememberMediaFolder('all');render();
        }""", video)
        card = page.locator(f'#grid [data-media-key="{video}"]')
        card.click(button='right')
        page.locator('#unifiedContext [data-context-action=rename]').click()
        field = page.locator('#unifiedRenameInput')
        expect(field).to_be_focused()
        field.fill('新名字')
        with page.expect_response('**/api/media-rename') as res:
            field.press('Enter')
        assert res.value.ok, res.value.text()
        expect(page.locator('#unifiedRenameBack')).to_be_hidden()
        expect(card.locator('.titleText')).to_have_text('新名字.mp4')
        rename(page, image, '照片')
        if not hashed:
            conflict = page.request.post('/api/media-rename', data={'key':image,'name':'已有.png'})
            assert not conflict.ok and '已存在' in conflict.json()['error']
            assert (nested / '已有.png').is_file() and (nested / '照片.png').is_file()
        print('PASS legacy flags, UI and audio', 'Hash' if hashed else 'original')

    with server(browser, base, hashed) as page:
        items = ready(page, count)
        expected = {'测试视频 1.mp4':'新名字.mp4', '配乐.mp3':'声音.mp3', '图片.png':'照片.png'}
        for name, new_name in expected.items():
            row = items[keys[name]]
            assert not row['readOnly'] and row['favorite'] and row['rating']==4 and row['creator']=='张三、李四'
            assert row['originalName']==(name if hashed else new_name), row
            current = paths[name] if hashed else files[name] / new_name
            assert current.is_file() and sha(current)==digests[name], current
            if not hashed:
                assert not paths[name].exists()
        assert items[video]['displayName']=='新名字.mp4'
        assert items[audio]['displayName']=='声音.mp3'
        assert document.read_bytes()==b'untouched'
        print('PASS restart, identity, bytes, single suffix and folder protection', hashed)


def main():
    with TemporaryDirectory(prefix='jf-architecture-test-rename-') as tmp, sync_playwright() as pw:
        with pw.chromium.launch(executable_path='/usr/bin/chromium', args=['--no-sandbox']) as browser:
            for hashed in (False, True):
                run(browser, Path(tmp) / ('hash' if hashed else 'original'), hashed)


if __name__=='__main__':
    main()
