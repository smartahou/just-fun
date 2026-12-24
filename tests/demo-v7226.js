'use strict';

const assert = require('node:assert/strict');
const {createHash} = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {createDemo} = require('../scripts/demo');

const root = path.resolve(__dirname, '..');
const master = 'just-fun-trailer.mp4';
const preview = 'just-fun-preview.mp4';
const oid = '5e84d5cd4c2ead4e797069e8fe77d4e54af093792aa69bf90e987354fe72b34c';
const pointer = `version https://git-lfs.github.com/spec/v1\noid sha256:${oid}\nsize 117832822\n`;
const digest = data => createHash('sha256').update(data).digest('hex');
const original = fs.readFileSync(path.join(root, 'assets/demo', master));
if (original.length < 1024) assert.equal(original.toString(), pointer);
else assert.equal(digest(original), oid);

const web = fs.readFileSync(path.join(root, 'assets/demo', preview));
assert.equal(digest(web), '513338e3763078a51a22e461ff919912e495fab595f59fac2ba0e1da3a8a002e');
assert.ok(web.indexOf('moov') > 0 && web.indexOf('moov') < web.indexOf('mdat'));
const readme = fs.readFileSync(path.join(root, 'README.md'), 'utf8');
assert.match(readme, /^https:\/\/github\.com\/user-attachments\/assets\/[0-9a-f-]{36}\r?$/m);
for (const name of [master, preview]) assert.ok(readme.includes(`(assets/demo/${name})`));
console.log('PASS trailer originals or LFS pointer, fast-start preview and README links');

// Only the disposable stand-ins are edited. A hard link would corrupt the source.
const fixtures = fs.mkdtempSync(path.join(os.tmpdir(), 'jf-architecture-test-trailer-'));
try {
  fs.writeFileSync(path.join(fixtures, preview), 'demo preview');
  for (const [data, expected] of [[pointer, preview], [Buffer.alloc(2048), master]]) {
    fs.writeFileSync(path.join(fixtures, master), data);
    const demo = createDemo(fixtures);
    try {
      assert.equal(demo.source, path.join(fixtures, expected));
      assert.equal(path.dirname(demo.library), demo.home);
      assert.deepEqual(fs.readdirSync(demo.library), [path.basename(demo.copy)]);
      const before = fs.readFileSync(demo.source);
      assert.deepEqual(fs.readFileSync(demo.copy), before);
      fs.writeFileSync(demo.copy, 'modified copy');
      assert.deepEqual(fs.readFileSync(demo.source), before);
    } finally {
      demo.cleanup();
    }
    assert.ok(!fs.existsSync(demo.home));
  }
} finally {
  fs.rmSync(fixtures, {recursive:true, force:true});
}
console.log('PASS isolated demo copy, LFS fallback and cleanup');
