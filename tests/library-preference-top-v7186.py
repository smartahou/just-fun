#!/usr/bin/env python3
"""Real Chromium: promote video, photo, book to category top, persist after reload."""
import pathlib,tempfile,subprocess
from PIL import Image
from playwright.sync_api import sync_playwright,expect
from isolated import ROOT,launch,stop
def main():
    with tempfile.TemporaryDirectory(prefix='jf-architecture-test-top-') as tmp:
        root=pathlib.Path(tmp);lib=root/'library';lib.mkdir()
        for name in ['A','B']:
            # A short video and photo with a shared stem form a Live Photo.
            Image.new('RGB',(80,80),'red' if name=='A' else 'blue').save(lib/(name+'-photo.png'))
            (lib/(name+'.txt')).write_text(name+'\n\n测试内容',encoding='utf-8')
            subprocess.run(['ffmpeg','-loglevel','error','-nostdin','-y','-f','lavfi','-i','testsrc2=size=160x120:rate=10:duration=2','-c:v','libx264','-pix_fmt','yuv420p',str(lib/(name+'.mp4'))],check=True,timeout=35)
        proc=log=None
        try:
            proc,port,log=launch(ROOT/'dist/douyin.js',lib,root/'home')
            url=f'http://127.0.0.1:{port}'
            with sync_playwright() as pw:
                browser=pw.chromium.launch(headless=True,executable_path='/usr/bin/chromium',args=['--no-sandbox'])
                page=browser.new_page(viewport={'width':1280,'height':850})
                page.goto(url,wait_until='domcontentloaded')
                page.wait_for_function("allItems.filter(x=>x.kind==='video').length===2&&allItems.filter(x=>x.kind==='image').length===2",timeout=45000)
                page.evaluate("rememberMediaFolder('all');render()")
                pref=page.locator('.studioSort').get_by_role('button',name='偏好排序')
                for kind,selector,attr in [('video','#grid [data-media-key]','data-media-key'),('image','#grid .pictureTile','data-media-key'),('books','#jfBooksGrid [data-jf-book-rank]','data-jf-book-rank')]:
                    if kind!='video':
                        page.evaluate("(k)=>document.querySelector('[data-media-kind='+k+']').click()",kind)
                        if kind=='image':page.evaluate("rememberMediaFolder('all');render()")
                    cards=page.locator(selector)
                    expect(cards).to_have_count(2,timeout=15000)
                    expect(pref).to_have_attribute('aria-pressed','true')
                    expect(cards.locator('[data-jf-pref-top]')).to_have_count(2)
                    (page.locator('#sortRatingBtn') if kind=='video' else pref).click()
                    expect(cards.locator('[data-jf-pref-top]')).to_have_count(0)
                    pref.click()
                    assert page.evaluate('kind=>jfPrefSort[kind]',kind)
                    expect(cards.locator('[data-jf-pref-top]')).to_have_count(2)
                    key=cards.nth(1).get_attribute(attr)
                    original=page.request.get(url+('/api/books' if kind=='books' else '/api/data')).json()
                    cards.nth(1).locator('[data-jf-pref-top]').click()
                    expect(cards.first).to_have_attribute(attr,key,timeout=15000)
                    data=page.request.get(url+('/api/books' if kind=='books' else '/api/data')).json()
                    field='books' if kind=='books' else 'items'
                    id_field='id' if kind=='books' else 'key'
                    before=next(x for x in original[field] if x[id_field]==key)
                    after=next(x for x in data[field] if x[id_field]==key)
                    assert after['preference']['count']==(before.get('preference') or {}).get('count',0)
                    assert after.get('rating')==before.get('rating') and after.get('favorite')==before.get('favorite')
                    page.reload(wait_until='domcontentloaded')
                    page.wait_for_function("allItems.filter(x=>x.kind==='video').length===2",timeout=45000)
                    if kind!='video':
                        page.evaluate("(k)=>document.querySelector('[data-media-kind='+k+']').click()",kind)
                    if kind!='books':page.evaluate("rememberMediaFolder('all');render()")
                    expect(pref).to_have_attribute('aria-pressed','true')
                    expect(cards.first).to_have_attribute(attr,key,timeout=15000)
                    print('PASS one-click top and reload:',kind,flush=True)
                browser.close()
        finally:
            if proc:stop(proc,log)
if __name__=='__main__':main()
