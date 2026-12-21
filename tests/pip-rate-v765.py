#!/usr/bin/env python3
"""v7.65: playback-rate slider in the picture-in-picture continuous player.

Covers the range (frame .. 2x), the exponential mapping, and that the rate
survives a track change in the queue.
"""
import json, tempfile, time, urllib.request
from playwright.sync_api import sync_playwright

checks = 0
def ck(label, ok, detail=''):
    global checks
    if not ok:
        raise AssertionError(f'{label}: {detail}')
    checks += 1
    print('PASS', label, flush=True)

B = 'http://127.0.0.1:3899'

with sync_playwright() as p:
    br = p.chromium.launch(executable_path='/usr/bin/chromium', headless=True, args=['--no-sandbox'])
    pg = br.new_page(viewport={'width': 1386, 'height': 847})
    errs = []
    pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.goto(B, wait_until='domcontentloaded', timeout=30000)
    pg.wait_for_timeout(2500)

    built = pg.evaluate("""()=>{
      const v=(typeof allItems!=='undefined'?allItems:[]).filter(x=>x.kind==='video'&&x.mediaUrl);
      if(!v.length)return null;
      window.__s=jfPipBuild(v,0,null);
      const p=document.getElementById('jfPipPlayer');
      const row=p.querySelector('.jfPipRate');
      const sl=p.querySelector('.jfPipRateSlider');
      return {row:!!row, slider:!!sl, min:sl&&sl.min, max:sl&&sl.max,
              val:sl&&sl.value, label:p.querySelector('.jfPipRateValue')?.textContent,
              tracks:v.length};
    }""")
    ck('PiP panel exposes a rate row and slider', bool(built and built['row'] and built['slider']), str(built))

    def setval(v):
        return pg.evaluate("""(v)=>{
          const sl=document.querySelector('.jfPipRateSlider');
          sl.value=String(v); sl.dispatchEvent(new Event('input',{bubbles:true}));
          return {rate:window.__s.video.playbackRate, label:document.querySelector('.jfPipRateValue').textContent};
        }""", v)

    lo = setval(0)
    ck('Left end is frame-rate', abs(lo['rate'] - 0.0625) < 1e-6 and lo['label'] == '帧', str(lo))
    mid = setval(800)
    ck('1x sits at 800', abs(mid['rate'] - 1) < 1e-3 and mid['label'].startswith('1.00'), str(mid))
    hi = setval(1000)
    ck('Right end is 2x', abs(hi['rate'] - 2) < 1e-6 and hi['label'].startswith('2.00'), str(hi))

    keep = pg.evaluate("""()=>{
      window.__s.video.playbackRate=1.5;
      jfPipStep(window.__s,1);
      return {index:window.__s.index, rate:window.__s.video.playbackRate};
    }""")
    ck('Rate survives a track change', abs(keep['rate'] - 1.5) < 1e-6, str(keep))

    hidden = pg.evaluate("""()=>{
      const p=document.getElementById('jfPipPlayer');
      p.classList.add('jfPipImmersive');
      const d=getComputedStyle(p.querySelector('.jfPipRate')).display;
      p.classList.remove('jfPipImmersive');
      return d;
    }""")
    ck('Immersive mode hides the rate row', hidden == 'none', str(hidden))
    ck('No page errors', not errs, str(errs[:2]))
    br.close()

print('TOTAL', checks)
