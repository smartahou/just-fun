#!/usr/bin/env python3
"""Real HTTP + Chromium acceptance for preference controls; isolated synthetic resources."""
import pathlib, tempfile, subprocess
from PIL import Image
from playwright.sync_api import sync_playwright, expect
from isolated import ROOT, launch, stop

def main():
    with tempfile.TemporaryDirectory(prefix='jf-architecture-test-preference-') as tmp:
        root=pathlib.Path(tmp); lib=root/'library'; lib.mkdir()
        for name,color in [('甲.png','red'),('乙.png','blue')]:
            Image.new('RGB',(80,80),color).save(lib/name)
        for name in ['甲书.txt','乙书.txt']:
            (lib/name).write_text(name+'\n\n测试内容',encoding='utf-8')
        for name,freq in [('A.mp4',440),('B.mp4',660)]:
            subprocess.run(['ffmpeg','-loglevel','error','-nostdin','-y','-f','lavfi','-i','testsrc2=size=160x120:rate=10:duration=12','-f','lavfi','-i',f'sine=frequency={freq}:duration=12','-c:v','libx264','-pix_fmt','yuv420p','-c:a','aac','-shortest',str(lib/name)],check=True,timeout=35)
        proc=log=None
        try:
            proc,port,log=launch(ROOT/'dist/douyin.js',lib,root/'home')
            url=f'http://127.0.0.1:{port}'
            with sync_playwright() as pw:
                browser=pw.chromium.launch(headless=True,executable_path='/usr/bin/chromium',args=['--no-sandbox'])
                page=browser.new_page(viewport={'width':1280,'height':850})
                errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
                page.goto(url,wait_until='domcontentloaded')
                page.wait_for_function("allItems.filter(x=>x.kind==='image').length===2",timeout=40000)
                expect(page.locator('#jfMediaPreference').get_by_role('button',name='开始对决')).to_be_visible()
                expect(page.locator('#jfMediaPreference').get_by_role('button',name='管理标签')).to_be_visible()
                assert page.locator('#jfMediaPreference').bounding_box()['y']<page.locator('#assetFolders').bounding_box()['y']
                page.wait_for_function("allItems.filter(x=>x.kind==='video').length===2",timeout=40000)
                page.evaluate("rememberMediaFolder('all');render()")
                page.locator('#jfMediaPreference').get_by_role('button',name='开始对决').click()
                duel=page.locator('dialog.jfDuelDialog[open]')
                expect(duel.locator('video')).to_have_count(2)
                expect(duel.locator('.jfDuelRounds')).to_have_text('本次 0 场')
                expect(duel.locator('.jfDuelCoverageText')).to_have_text('已参与 0 / 2')
                page.wait_for_function("Array.from(document.querySelectorAll('dialog.jfDuelDialog video')).length===2 && Array.from(document.querySelectorAll('dialog.jfDuelDialog video')).every(v=>!v.paused && !v.muted && v.volume>0 && v.currentTime>0)",timeout=20000)
                duel.get_by_role('button',name='跳过').click()
                expect(duel.locator('.jfDuelRounds')).to_have_text('本次 0 场')
                page.wait_for_function("Array.from(document.querySelectorAll('dialog.jfDuelDialog video')).length===2 && Array.from(document.querySelectorAll('dialog.jfDuelDialog video')).every(v=>!v.paused && !v.muted && v.volume>0 && v.currentTime>0)",timeout=20000)
                duel.get_by_role('button',name='关闭').click()
                print('PASS both audible videos play on entry and next round',flush=True)
                page.locator('#jfMediaPreference').get_by_role('button',name='偏好排序').click()
                cards=page.locator('#grid [data-media-key]')
                expect(cards).to_have_count(2)
                old=cards.evaluate_all("(els)=>els.map(x=>x.dataset.mediaKey)")
                first=cards.nth(0);second=cards.nth(1)
                box=first.bounding_box()
                second.drag_to(first,target_position={'x':3,'y':box['height']/2})
                expect(cards.nth(0)).to_have_attribute('data-media-key',old[1],timeout=15000)
                page.reload(wait_until='domcontentloaded')
                page.wait_for_function("allItems.filter(x=>x.kind==='video').length===2",timeout=40000)
                page.evaluate("rememberMediaFolder('all');render()")
                page.locator('#jfMediaPreference').get_by_role('button',name='偏好排序').click()
                expect(page.locator('#grid [data-media-key]').first).to_have_attribute('data-media-key',old[1],timeout=15000)
                print('PASS drag reorder survives reload',flush=True)
                page.evaluate("document.querySelector('[data-media-kind=image]').click()")
                page.evaluate("rememberMediaFolder('all');render()")
                expect(page.locator('#grid .pictureTile')).to_have_count(2)
                page.locator('#grid [data-jf-edit-tags]').first.click()
                dialog=page.locator('dialog.jfPrefDialog[open]')
                expect(dialog).to_be_visible()
                dialog.get_by_placeholder('新标签（支持空格）').fill('共同 标签')
                dialog.get_by_role('button',name='添加',exact=True).click()
                expect(dialog.get_by_role('button',name='共同 标签',exact=True)).to_have_attribute('aria-pressed','true',timeout=15000)
                dialog.get_by_role('button',name='关闭').click()
                bar=page.locator('#jfMediaPreference')
                bar.get_by_role('button',name='共同 标签 1',exact=True).click()
                expect(page.locator('#grid .pictureTile')).to_have_count(1)
                bar.get_by_role('button',name='清除筛选').click()
                expect(page.locator('#grid .pictureTile')).to_have_count(2)
                bar.get_by_role('button',name='开始对决').click()
                expect(dialog.locator('.jfDuelItem')).to_have_count(2)
                dialog.get_by_role('button',name='选 A').click()
                expect(dialog.get_by_role('button',name='撤销')).to_be_enabled(timeout=15000)
                expect(dialog.locator('.jfDuelRounds')).to_have_text('本次 1 场')
                expect(dialog.locator('.jfDuelCoverageText')).to_have_text('已参与 2 / 2')
                dialog.get_by_role('button',name='撤销').click()
                expect(dialog.locator('.jfDuelRounds')).to_have_text('本次 0 场')
                expect(dialog.locator('.jfDuelCoverageText')).to_have_text('已参与 0 / 2')
                dialog.get_by_role('button',name='选 A').click()
                expect(dialog.locator('.jfDuelRounds')).to_have_text('本次 1 场')
                dialog.get_by_role('button',name='关闭').click()
                data=page.request.get(url+'/api/data').json()
                assert len([x for x in data['items'] if x['kind']=='image' and x.get('preference')])==2
                assert sum(1 for x in data['items'] if '共同 标签' in x.get('tags',[]))==1
                page.evaluate("document.querySelector('[data-media-kind=books]').click()")
                expect(page.locator('#jfBooksGrid .jfBookTile')).to_have_count(2,timeout=15000)
                expect(page.locator('#jfBooksPreference').get_by_role('button',name='开始对决')).to_be_visible()
                page.locator('#jfBooksGrid .jfBookTagButton').first.click()
                expect(dialog).to_be_visible()
                dialog.get_by_placeholder('新标签（支持空格）').fill('书籍标签')
                dialog.get_by_role('button',name='添加',exact=True).click()
                expect(dialog.get_by_role('button',name='书籍标签',exact=True)).to_have_attribute('aria-pressed','true',timeout=15000)
                dialog.get_by_role('button',name='关闭').click()
                assert any('书籍标签' in b.get('tags',[]) for b in page.request.get(url+'/api/books').json()['books'])
                assert not errors,errors
                browser.close()
                print('PASS v7.168 real UI: video entry, photo tags/filter/duel, book entry and tags',flush=True)
        finally:
            if proc: stop(proc,log)
if __name__=='__main__':main()
