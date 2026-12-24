'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {spawn, execFileSync} = require('node:child_process');

const root = path.resolve(__dirname, '..');
const media = path.join(root, 'assets', 'demo');

// A normal Git checkout can contain a small LFS pointer instead of the master.
function createDemo(assets = media) {
  const master = path.join(assets, 'just-fun-trailer.mp4');
  const preview = path.join(assets, 'just-fun-preview.mp4');
  const source = fs.statSync(master, {throwIfNoEntry:false})?.size > 1024 ? master : preview;
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'just-fun-demo-'));
  const library = path.join(home, 'media');
  const copy = path.join(library, 'Just Fun - 碎片重组.mp4');
  const cleanup = () => fs.rmSync(home, {recursive:true, force:true, maxRetries:4});
  try {
    fs.mkdirSync(library);
    fs.copyFileSync(source, copy, fs.constants.COPYFILE_EXCL);
    return {home, library, copy, source, cleanup};
  } catch (error) {
    cleanup();
    throw error;
  }
}

function startDemo() {
  const build = path.join(root, 'dist', 'douyin.js');
  if (!fs.existsSync(build)) {
    execFileSync(process.execPath, [path.join(root, 'scripts', 'build.js')], {cwd:root, stdio:'inherit'});
  }
  const demo = createDemo();
  console.log('演示素材', path.basename(demo.source));
  console.log('临时演示库退出后会清理，请勿放入个人文件。按 Ctrl+C 结束演示。');
  const app = spawn(process.execPath, [build], {
    cwd:demo.home,
    env:{...process.env, HOME:demo.home, USERPROFILE:demo.home},
    stdio:['pipe', 'inherit', 'inherit']
  });
  app.once('error', error => { console.error(error.message); process.exitCode = 1; });
  app.once('close', code => {
    demo.cleanup();
    if (code) process.exitCode = code;
  });
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => app.kill(signal));
  app.stdin.end(demo.library + '\n');
}

if (require.main === module) startDemo();
module.exports = {createDemo};
