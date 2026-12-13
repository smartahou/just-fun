#!/usr/bin/env python3
"""Current bundled paper-stack pixel integrity (legacy filename for CI compatibility).
Historical v7.94 artwork lives in Git history; validate v7.97, not retired assets.
"""
import base64, hashlib, io, json
from pathlib import Path
from PIL import Image

pack=json.loads((Path(__file__).resolve().parents[1]/'assets/paper-stacks/embedded-v797.json').read_text(encoding='utf-8'))
assert pack['version']=='7.97.0'
assert pack['canvas']=={'width':64,'height':1440}
assert len(pack['progress_states'])==11
for stage,row in enumerate(pack['progress_states']):
    assert row['percent']==stage*10
    for side in ('left','right'):
        raw=base64.b64decode(row[side+'_base64'],validate=True)
        assert len(raw)==row[side+'_bytes']
        assert hashlib.sha256(raw).hexdigest()==row[side+'_sha256']
        with Image.open(io.BytesIO(raw)) as im:
            assert im.size==(64,1440) and 'A' in im.getbands()
            alpha=im.getchannel('A')
        name=row[side]
        empty=(stage==0 and side=='left') or (stage==10 and side=='right')
        if empty:
            assert alpha.getbbox() is None,(name,'endpoint not transparent')
            continue
        assert alpha.getbbox() is not None,(name,'missing paper body')
        assert alpha.crop((0,110,64,1330)).getextrema()[1]==255,(name,'paper body not opaque')
print('PASS v7.97: decoded current paper-stack WebPs, authenticated bytes, alpha and endpoints')
