"""Check the unified room behind the sticky toolbar and adjacent active controls."""
from io import BytesIO
import os
from pathlib import Path
from tempfile import TemporaryDirectory

from PIL import Image
from playwright.sync_api import sync_playwright

from isolated import BUILD, launch, stop


def check_keys(page):
    # These are the last two controls in the main group. Check the visual
    # gutter separately from the two outermost pixels of each hit target.
    result=page.evaluate("""()=>{
      const keys=['unifiedSelectTop','creatorToggle'].map(id=>document.getElementById(id));
      const boxes=keys.map(key=>key.getBoundingClientRect());
      const styles=keys.map(key=>getComputedStyle(key));
      const hit=keys.every((key,i)=>{
        const b=boxes[i];
        return [b.left+1,b.right-1].every(x=>key.contains(document.elementFromPoint(x,b.top+b.height/2)));
      });
      const gap=boxes[1].left-boxes[0].right+parseFloat(styles[0].borderRightWidth)+parseFloat(styles[1].borderLeftWidth);
      const sort=getComputedStyle(document.querySelector('.studioSort'),'::before');
      const inset=s=>s.backgroundClip.split(', ').every(clip=>clip==='padding-box');
      return {hit,gap,clips:styles.map(s=>s.backgroundClip),sortClip:sort.backgroundClip,sorted:inset(sort)&&parseFloat(sort.borderLeftWidth)>=2,
        clipped:styles.every(inset),
        inside:boxes[1].right<=innerWidth&&document.documentElement.scrollWidth<=innerWidth};
    }""")
    assert result['hit'] and result['inside'] and result['sorted'] and result['clipped'],result
    assert result['gap']>=3.9,result


def check_theme(page, name):
    if name!='Default':
        page.locator('#jf'+name+'Toggle').click()
    page.evaluate("""()=>{
      document.getElementById('unifiedSelectTop').setAttribute('aria-pressed','true');
      document.getElementById('creatorToggle').classList.add('open');
    }""")
    for width in [320,390,790,1440]:
        page.set_viewport_size(dict(width=width,height=860))
        page.wait_for_timeout(110)
        check_keys(page)
    page.evaluate("""()=>{
      document.getElementById('unifiedSelectTop').setAttribute('aria-pressed','false');
      document.getElementById('creatorToggle').classList.remove('open');
    }""")
    page.locator('#jfSpaceToggle').focus()
    page.keyboard.press('Enter')
    page.wait_for_function("jfSpaceHost.style.getPropertyValue('--space-a')==='transparent'")
    for width in [1440,390]:
        page.set_viewport_size(dict(width=width,height=860))
        page.mouse.move(2,2)
        page.wait_for_timeout(220)
        y=round(page.locator('.studioHeader').bounding_box()['height'])
        pixels=Image.open(BytesIO(page.screenshot(clip=dict(x=width//2-2,y=y-5,width=5,height=11)))).convert('RGB')
        rows=[pixels.getpixel((2,i)) for i in range(11)]
        # Tool shadows form a smooth gradient on phones. Check adjacent
        # scanlines for a discontinuity, rather than requiring a flat colour.
        jump=max(abs(a-b) for row,other in zip(rows,rows[1:]) for a,b in zip(row,other))
        assert jump<=8,(name,width,rows)
        # A white poster should leave the theme's lighting intact.
        shade=rows[5]
        if name=='Clay':
            assert min(shade)>=195,shade
        else:
            assert max(shade)<165 and shade[2]>shade[0],shade
    page.keyboard.press('Escape')
    assert page.evaluate("!document.body.classList.contains('jfSpaceActive')")
    print('PASS',name,'header continuity, neutral cover, keyboard, adjacent targets and active insets')


def main():
    with TemporaryDirectory(prefix='jf-architecture-test-light-') as temp,sync_playwright() as pw:
        root=Path(temp)
        lib=root/'library'
        lib.mkdir()
        (lib/'fixture.txt').write_text('Synthetic')
        proc,port,log=launch(BUILD,lib,root/'home')
        try:
            with pw.chromium.launch(executable_path=os.getenv('CHROMIUM','/usr/bin/chromium'),args=['--no-sandbox']) as browser:
                p=browser.new_page(reduced_motion='reduce')
                p.goto(f'http://127.0.0.1:{port}/',wait_until='domcontentloaded')
                p.wait_for_function("!document.body.classList.contains('jfBooting')&&!catalogRequestInFlight")
                p.evaluate("""()=>{
                  catalogRequestInFlight=true;
                  const c=document.createElement('canvas');
                  c.width=360;c.height=640;
                  const ctx=c.getContext('2d');
                  ctx.fillStyle='white';ctx.fillRect(0,0,c.width,c.height);
                  const cover=c.toDataURL();
                  allItems=Array.from({length:5},(_,i)=>({kind:'video',key:'item'+i,
                    title:'Sample '+i,relativeDir:'root',cover,resolution:'360x640',tags:[]}));
                  render();
                }""")
                for theme in ['Default','Glass','Clay']:
                    check_theme(p,theme)
        finally:
            stop(proc,log)


if __name__=='__main__':
    main()
