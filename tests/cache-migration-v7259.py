"""Atomic cache upgrade on real Node startup. All libraries and backups are temporary."""
from contextlib import contextmanager
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
from urllib.request import Request, urlopen

from isolated import BUILD, launch, stop

OLD = '.douyin-nav-cache'
NEW = '.just-fun-cache'


@contextmanager
def serving(app, lib, flags=(), password=None):
    proc, port, log = launch(app, lib, lib.parent/'home', flags, password)
    try:
        yield proc, 'http://127.0.0.1:'+str(port)
    finally:
        stop(proc, log)


def invoke(app, lib, *args, preload=None):
    cmd = ['node']
    if preload:
        cmd.extend(['--require', str(preload)])
    cmd += [str(app), '--no-screenshot', *args]
    home = str(lib.parent/'home')
    result = subprocess.run(cmd, input=(str(lib)+'\n').encode(), cwd=lib, timeout=25,
                            env=dict(os.environ, HOME=home, USERPROFILE=home, JUSTFUN_NO_OPEN='1'),
                            stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
    return result.returncode, result.stdout.decode('utf8', 'replace')


def api(base, path, payload=None):
    req = Request(base+path, headers={'Content-Type':'application/json', 'Origin':base},
                  data=json.dumps(payload).encode() if payload else None)
    with urlopen(req, timeout=10) as response:
        return json.load(response)


def credentials(cache):
    record = json.loads((cache/'security.json').read_bytes())
    del record['lastSuccessAt']  # Updated on successful authentication.
    return record


def upgrade(app, previous, lib, protected):
    lib.mkdir()
    old, new = lib/OLD, lib/NEW
    (lib/'书.txt').write_text('Fixture book', encoding='utf8')
    flags, password = (['--hash','--pwd'], 'fixture-passphrase') if protected else ([], None)
    with serving(previous or app, lib, flags, password) as (_, base):
        book = api(base, '/api/books?view=shelf')['books'][0]
        saved = api(base, '/api/reading/workspace', dict(action='progress', revision=0,
                    bookId=book['id'], chapter=0, ratio=0.75))
    # CI without a prior binary uses the same on-disk data, with the old root name.
    if not previous:
        assert new.is_dir() and not old.exists()
        new.rename(old)
    assert old.is_dir() and not new.exists()
    marker = Path('reading/keep/private.txt')
    (old/marker).parent.mkdir(parents=True)
    (old/marker).write_bytes(b'fixture')
    names = [marker, Path('library-settings.json'), Path('reading/workspace.json')]
    if protected:
        security = credentials(old)
        names += [Path('vault.json'), Path('reading/book-names.json')]
        assert json.loads((old/names[2]).read_bytes())['format']=='justfun-metadata-vault'
    else:
        library = json.loads((old/'data.json').read_bytes())['libraryId']
    preserved = {name:(old/name).read_bytes() for name in names}
    for _ in range(2):
        with serving(app, lib, password=password) as (proc, base):
            assert not old.exists() and new.is_dir()
            assert json.loads((new/'instance.lock').read_bytes())['pid'] == proc.pid
            shelf = api(base, '/api/books?view=shelf')
            assert [item['id'] for item in shelf['books']] == [book['id']]
            assert api(base, '/api/reading/workspace')['progress'] == saved['progress']
            if protected:
                assert credentials(new) == security
            else:
                assert json.loads((new/'data.json').read_bytes())['libraryId'] == library
            for name, data in preserved.items():
                assert (new/name).read_bytes() == data, name
    print('PASS upgrade and restart', 'Hash + password' if protected else 'ordinary', flush=True)


def guards(app, lib):
    lib.mkdir()
    old, new = lib/OLD, lib/NEW
    old.mkdir()
    (old/'keep').write_bytes(b'original')
    for command in ('--doctor', '--backups'):
        status, output = invoke(app, lib, command)
        assert status==0 and old.is_dir() and not new.exists(), output
    new.mkdir()
    (new/'keep').write_bytes(b'other')
    status, output = invoke(app, lib)
    assert status and '同时检测到' in output and (new/'keep').read_bytes()==b'other'
    (new/'keep').unlink()
    new.rmdir()
    lock = old/'instance.lock'
    lock.write_text(json.dumps(dict(pid=os.getpid())))
    status, output = invoke(app, lib)
    assert status and '另一个' in output and lock.is_file() and not new.exists(), output
    lock.unlink()
    hook = lib.parent/'rename-failure.cjs'
    hook.write_text("""
const fs=require('fs'),path=require('path'),rename=fs.renameSync;
fs.renameSync=(a,b)=>{
  if(path.basename(a)==='.douyin-nav-cache')throw Object.assign(Error('fixture'),{code:'EBUSY'});
  return rename(a,b);
};
""", encoding='utf8')
    status, output = invoke(app, lib, preload=hook)
    assert status and 'EBUSY' in output and not new.exists() and not lock.exists(), output
    assert (old/'keep').read_bytes()==b'original'
    print('PASS read-only commands, directory collision, live writer and failed rename', flush=True)
    target=lib.parent/'outside'
    target.mkdir()
    try:
        new.symlink_to(target, target_is_directory=True)
    except OSError as error:
        if os.name!='nt':
            raise
        print('SKIP Windows symlink creation unavailable', error)
        return
    for link in [new, old]:
        status, output = invoke(app, lib)
        assert status and '链接或文件' in output and link.is_symlink() and not list(target.iterdir())
        if link==new:
            new.unlink()
            old.rename(lib/'original')
            old.symlink_to(target,target_is_directory=True)
    print('PASS symlink rejection on both names', flush=True)


if __name__=='__main__':
    with tempfile.TemporaryDirectory(prefix='jf-architecture-test-cache-') as directory:
        root=Path(directory)
        app=Path(shutil.copyfile(BUILD,root/'app.js'))
        previous=os.environ.get('JF_TEST_V7258_BUILD')
        if previous:
            previous=Path(shutil.copyfile(previous,root/'previous.js'))
        upgrade(app, previous, root/'普通库', False)
        upgrade(app, previous, root/'加密库', True)
        guards(app, root/'conflicts')
