// Dedicated regression for transient-probe retry: one failed ffprobe must not
// permanently lock an item out of duration probing and automatic cover capture.
const assert=require('assert/strict');
const fs=require('fs'),path=require('path'),vm=require('vm');
const root=path.resolve(__dirname,'..');
const source=fs.readFileSync(path.join(root,'src/server/30-media-library.js'),'utf8');
const start=source.indexOf('// 探测一次失败');
const end=source.indexOf('async function enrichCatalog');
assert(start>=0&&end>start,'probeDue helper block should exist above enrichCatalog');
const code=source.slice(start,end);
function load(refresh){
  const context={REFRESH:refresh,Date};
  vm.createContext(context);
  vm.runInContext(code+'\nthis.probeDue=probeDue;this.cooldown=PROBE_RETRY_COOLDOWN_MS;',context);
  return context;
}
const ctx=load(false);
const base={fingerprint:'fp1'};
// 已有有效元数据且成功指纹一致 → 不重复探测。
assert.equal(ctx.probeDue({...base,duration:100,resolution:'1920×1080',probeAttemptFingerprint:'fp1'}),false);
// 从未探测 → 探测。
assert.equal(ctx.probeDue({...base}),true);
// 旧版本把失败的尝试也写成成功指纹且毫无元数据 → 必须给一次补救重试。
assert.equal(ctx.probeDue({...base,probeAttemptFingerprint:'fp1'}),true);
// 新逻辑登记的瞬时失败 → 冷却期内不重试。
assert.equal(ctx.probeDue({...base,probeFailedFingerprint:'fp1',probeFailedAt:Date.now()}),false);
// 冷却结束后自动重试。
assert.equal(ctx.probeDue({...base,probeFailedFingerprint:'fp1',probeFailedAt:Date.now()-ctx.cooldown-1}),true);
// 文件签名变化（重新导入）→ 立即重试。
assert.equal(ctx.probeDue({...base,fingerprint:'fp2',probeFailedFingerprint:'fp1',probeFailedAt:Date.now()}),true);
// --refresh 强制重新探测。
assert.equal(load(true).probeDue({...base,duration:100,resolution:'1920×1080',probeAttemptFingerprint:'fp1'}),true);
// 成功指纹只在拿到有效元数据后写入；失败登记冷却字段。
assert.match(source,/if\(meta\.duration\|\|meta\.resolution\)\{[\s\S]*?item\.probeAttemptFingerprint=item\.fingerprint;[\s\S]*?\} else \{[\s\S]*?item\.probeFailedFingerprint=item\.fingerprint\|\|'';[\s\S]*?item\.probeFailedAt=Date\.now\(\);/);
console.log('PROBE RETRY V7159 PASS: 瞬时探测失败不再永久跳过时长与封面生成');
