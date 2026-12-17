"""One-time materialization of the exact user-supplied Qiji release."""
import hashlib, json, pathlib, urllib.request
folder=pathlib.Path(__file__).resolve().parents[1]/'assets/fonts/qiji'
m=json.loads((folder/'manifest.json').read_text('utf-8'))
target=folder/'qiji.woff2'
assert m['source']=='https://github.com/LingDong-/qiji-font/releases/download/0.0.4/qiji.woff2'
assert m['sha256']=='46acdf7646e19ced2317f90fc2941bf628323917b4e261fa55798fd351788b7b'
if target.exists():
    raw=target.read_bytes()
else:
    req=urllib.request.Request(m['source'],headers={'User-Agent':'JustFun-font-materialization/7.196'})
    with urllib.request.urlopen(req,timeout=60) as response:
        raw=response.read(m['bytes']+1)
assert raw[:4]==b'wOF2' and len(raw)==m['bytes']==5070552 and hashlib.sha256(raw).hexdigest()==m['sha256'], 'font differs from user-supplied bytes'
target.write_bytes(raw)
print('Verified original Qiji WOFF2 against user-supplied SHA-256')
