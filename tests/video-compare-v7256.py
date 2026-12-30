"""End-to-end comparison of same-size pictures, alternate tracks and encodes."""
import json
import subprocess
import tempfile
from pathlib import Path
from playwright.sync_api import expect, sync_playwright
from isolated import BUILD, launch, sha, stop


def encode(*args):
    subprocess.run(['ffmpeg', '-nostdin', '-v', 'error', *map(str, args)], check=True, timeout=40)


def fixture(root):
    lib = root / 'library'
    lib.mkdir()
    subtitle = root / 'test.srt'
    subtitle.write_text('1\n00:00:00,030 --> 00:00:01,340\nSample\n')
    encode('-f','lavfi','-i','testsrc2=size=640x360:rate=24:duration=4',
           '-f','lavfi','-i','sine=duration=4','-i',subtitle,
           '-c:v','libx264','-crf','19','-c:a','aac','-c:s','srt','-metadata:s:a:0','language=eng',
           '-metadata:s:s:0','language=chi',lib/'原版.mkv')
    encode('-i',lib/'原版.mkv','-f','lavfi','-i','sine=frequency=650:duration=4',
           '-map','0','-map','1:a','-c','copy','-c:a:1','flac','-metadata:s:a:1','language=chi',lib/'双语.mkv')
    encode('-i',lib/'原版.mkv','-map','0','-c','copy','-c:v','libx264','-crf','39',lib/'压缩.mkv')
    encode('-i',lib/'原版.mkv','-an','-c:v','copy',lib/'无声.mp4')
    encode('-f','lavfi','-i','color=c=darkblue:size=3840x2160:rate=4:duration=1',
           '-f','lavfi','-i','sine=duration=1','-c:v','libx264','-threads','2','-preset','ultrafast',
           '-c:a','aac',lib/'4K.mp4')
    encode('-i',lib/'4K.mp4','-map','0','-c','copy','-metadata','comment='+'test'*512,lib/'4K-meta.mp4')
    return lib


def api(page, keys):
    def post(action, expected=200, **extra):
        resp=page.request.post(page.url+'api/video-compare',data={'action':action,**extra})
        assert resp.status==expected,(resp.status,resp.text()[:180])
        return resp
    a,b,c,d = (keys[name] for name in ['原版.mkv','双语.mkv','压缩.mkv','无声.mp4'])
    post('inspect',400,keys=[a,a])
    post('inspect',400,keys=[a,'../../test'])
    post('inspect',404,keys=[a,'0'*16])
    pair=post('inspect',keys=[a,b]).json()['items']
    stamps=[row['revision'] for row in pair]
    assert pair[1]['size']>pair[0]['size'] and len(pair[1]['audio'])==2
    assert pair[0]['subtitles'][0]['language']=='chi' and pair[1]['audio'][1]['language']=='chi'
    assert pair[0]['video']['width']==640 and pair[0]['video']['fps']==24
    post('frame',409,keys=[a],revisions=['outdated'],time=1)
    post('frame',400,keys=[a],revisions=stamps[:1],time=-1)
    image=post('frame',keys=[a],revisions=stamps[:1],time=1).body()
    assert image.startswith(b'\x89PNG')
    rows=[json.loads(line) for line in post('verify',keys=[a,b],revisions=stamps).text().splitlines()]
    tracks=rows[-1]['results']
    assert tracks[0][0]['payload']==tracks[1][0]['payload']
    assert tracks[0][0]['packets']==96 and tracks[0][0]['bytes']>0
    assert tracks[0][1]['payload']==tracks[1][1]['payload']
    assert any(row.get('index')==1 for row in rows)
    info=post('inspect',keys=[c,d]).json()['items']
    assert not info[1]['audio'] and not info[1]['subtitles']
    results=post('verify',keys=[c,d],revisions=[row['revision'] for row in info]).text().splitlines()
    assert json.loads(results[-1])['results'][0][0]['payload']!=tracks[0][0]['payload']
    large=[keys['4K.mp4'],keys['4K-meta.mp4']]
    info=post('inspect',keys=large).json()['items']
    assert info[0]['size']<info[1]['size'] and info[0]['duration']==info[1]['duration']
    assert info[0]['video']==info[1]['video']
    image=post('frame',keys=large[:1],revisions=[info[0]['revision']],time=.3).body()
    assert (int.from_bytes(image[16:20]),int.from_bytes(image[20:24]))==(3840,2160)
    print('PASS same resolution, duration and codec with different container metadata, 4K PNG preview')
    print('PASS packet identity, added audio, subtitles, different encode, no audio, invalid keys and stale file')

def exercise(page, keys):
    compare=page.locator('#jfCompareVideos')
    dialog=page.get_by_role('dialog',name='影片对比')
    page.locator('#unifiedSelectTop').click()
    def select(name):
        tile=page.locator(f'#grid [data-media-key="{keys[name]}"]')
        tile.click(position={'x':60,'y':70})
    select('原版.mkv')
    expect(compare).to_be_disabled()
    select('双语.mkv')
    expect(compare).to_be_enabled()
    select('无声.mp4')
    expect(compare).to_be_disabled()
    select('无声.mp4')
    compare.click()
    expect(dialog).to_be_visible()
    expect(dialog.locator('table')).to_contain_text('中文')
    loading=dialog.locator('.jfCmpLoading')
    expect(loading).to_be_hidden()
    expect(dialog.locator('.jfCmpAdvice')).to_contain_text('B 多 1 条音轨')
    expect(dialog.locator('.jfCmpNames strong')).to_have_text(['原版.mkv','双语.mkv'])
    dialog.locator('#jfCmpVerify').click()
    expect(dialog.locator('#jfCmpVerify')).to_have_text('已核对')
    expect(dialog.locator('.jfCmpAdvice')).to_contain_text('主视频数据相同')
    expect(dialog.locator('table')).to_contain_text('音频数据')
    stage=dialog.locator('.jfCmpStage')
    diff=dialog.get_by_role('button', name='画面差异')
    def different_pixels():
        return stage.locator('canvas').evaluate("""c=>{
            const x=Math.floor(c.width/4), y=Math.floor(c.height/4);
            const rgba=c.getContext('2d').getImageData(x,y,2*x,2*y).data;
            return rgba.filter((n,i)=>i%4!==3 && n>2).length
        }""")
    diff.click()
    assert different_pixels()==0
    diff.click()
    stage.click(position={'x':120,'y':100})
    assert 5<int(dialog.locator('#jfCmpCut').input_value())<40
    dialog.locator('#jfCmpZoom').click()
    expect(dialog.locator('#jfCmpZoom')).to_have_text('2×')
    dialog.locator('#jfCmpLater').click()
    assert float(dialog.locator('#jfCmpOffset').input_value())>0
    expect(loading).to_be_hidden()
    t=float(dialog.locator('#jfCmpTime').input_value())
    dialog.locator('#jfCmpNext').click()
    assert float(dialog.locator('#jfCmpTime').input_value())>t
    expect(loading).to_be_hidden()
    page.keyboard.press('Escape')
    expect(dialog).to_have_count(0)
    expect(compare).to_be_focused()
    expect(page.locator('#unifiedCount')).to_have_text('已选 2 项')
    select('双语.mkv')
    select('压缩.mkv')
    page.locator('#jfGlassToggle').click()
    compare.click()
    expect(dialog.locator('table')).to_contain_text('640 × 360')
    dialog.locator('#jfCmpTime').evaluate('''t=>{
        for(let i=0;i<20;i++){t.value=i/10;t.dispatchEvent(new Event('input'))}
        t.dispatchEvent(new Event('change'))
    }''')
    expect(dialog.locator('output')).to_have_text('00:00:01.900')
    expect(loading).to_be_hidden()
    stage.get_by_role('button',name='单看 A 或恢复对比').click()
    assert dialog.locator('#jfCmpCut').input_value()=='100'
    def pixels():
        return stage.locator('canvas').evaluate('c=>c.toDataURL().slice(-2000)')
    sample=pixels()
    stage.get_by_role('button',name='单看 B 或恢复对比').click()
    assert pixels()!=sample
    stage.get_by_role('button',name='单看 B 或恢复对比').click()
    dialog.locator('#jfCmpVerify').click()
    expect(dialog.locator('#jfCmpVerify')).to_have_text('已核对')
    expect(dialog.locator('.jfCmpAdvice')).to_contain_text('主视频编码数据不同')
    diff.click()
    assert different_pixels()>100
    diff.click()
    for width,height in [(1440,930),(390,844),(320,660)]:
        page.set_viewport_size({'width':width,'height':height})
        page.evaluate("()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))")
        assert dialog.evaluate("d=>d.scrollWidth<=d.clientWidth+1 && d.getBoundingClientRect().width<=innerWidth"),width
    dialog.locator('#jfCmpClose').click()
    expect(dialog).to_have_count(0)
    page.set_viewport_size({'width':1280,'height':800})
    select('原版.mkv')
    select('压缩.mkv')
    select('4K.mp4')
    select('4K-meta.mp4')
    compare.click()
    expect(loading).to_be_hidden()
    dialog.locator('#jfCmpVerify').evaluate('b=>{b.click();b.click();}')
    expect(dialog.locator('#jfCmpVerify')).to_have_text('核对全片')
    expect(dialog.locator('.jfCmpAdvice')).to_contain_text('尚未核对全片')
    dialog.locator('#jfCmpVerify').click()
    expect(dialog.locator('.jfCmpAdvice')).to_contain_text('想省空间可留 A')
    dialog.locator('#jfCmpClose').click()
    page.locator('#unifiedFinish').click()
    expect(compare).to_be_hidden()
    print('PASS two-only selection, same video vs re-encode, swipe, zoom, time and offset, focus, desktop and mobile')


def main():
    with tempfile.TemporaryDirectory(prefix='jf-architecture-test-compare-') as tmp, sync_playwright() as pw:
        root = Path(tmp)
        lib = fixture(root)
        before = {f.name:sha(f) for f in lib.iterdir()}
        proc,port,log = launch(BUILD,lib,root/'home')
        try:
            with pw.chromium.launch(executable_path='/usr/bin/chromium',args=['--no-sandbox']) as browser:
                page=browser.new_page(viewport={'width':1440,'height':930})
                page.set_default_timeout(10000)
                errors=[]
                page.on('pageerror',lambda e:errors.append(str(e)))
                page.goto(f'http://127.0.0.1:{port}/',wait_until='domcontentloaded')
                page.wait_for_function("!document.body.classList.contains('jfBooting') && allItems.length===6")
                page.evaluate("rememberMediaFolder('all');render()")
                keys=page.evaluate("Object.fromEntries(allItems.map(i=>[i.originalName,i.key]))")
                api(page,keys)
                exercise(page,keys)
                assert not errors, errors
        finally:
            stop(proc,log)
        assert all(sha(lib/name)==digest for name,digest in before.items())
        print('PASS no changes to original media')


if __name__=='__main__':
    main()
