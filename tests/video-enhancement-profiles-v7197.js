'use strict';
const assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs');
const c=vm.createContext({});vm.runInContext(fs.readFileSync('src/media/25-video-enhancement.js','utf8'),c);
const run=s=>vm.runInContext(s,c);
for(const [profile,cap] of [['fast',720],['balanced',960],['quality',1440]]){
  assert.equal(run("jfEnhancePlan(1920,1080,'native','natural','"+profile+"').aiW"),cap);
  assert.equal(run("jfEnhancePlan(1080,1920,'native','natural','"+profile+"').aiH"),cap);
  assert.equal(run("jfEnhancePlan(1920,1080,'native','natural','"+profile+"').w"),1920);
  assert.equal(run("jfEnhancePlan(640,360,'2x','strong','"+profile+"').aiW"),640);
}
assert.equal(run("jfEnhancePlan(1920,1080).aiW"),1440);
assert.throws(()=>run("jfEnhanceProfile('__proto__')"));
assert.throws(()=>run("jfEnhanceProfile(null)"));
assert.equal(run("(()=>{const result=[];const parse=jfEnhanceFrameParser(120,n=>result.push(n));parse('frame=12/1');parse('20');parse('\\rframe=30/120\\nframe=121/120\\nframe=5/999\\n');return result.join(',')})()"),'12,30,5');
assert.equal(run("jfEnhanceInferenceStats(10,100,5000).fps"),2);
assert.equal(run("jfEnhanceInferenceStats(10,100,5000).etaSeconds"),45);
assert.equal(run("jfEnhanceInferenceStats(0,100,5000).etaSeconds"),null);
assert.equal(run("jfEnhanceInferenceStats(1,100,500).fps"),null);
const ui=fs.readFileSync('src/client/scripts/60a-video-enhancement.js','utf8');
const server=fs.readFileSync('src/server/60-http-router.js','utf8');
assert(ui.includes('value="quality" selected')&&ui.includes('mode,strength,profile,resume,jobId'));
assert(server.includes('jfEnhanceProfile(body.profile)')&&server.includes('inference:job.inference||null'));
console.log('PASS inference profile geometry, backward compatibility, stream parsing, FPS/ETA and API wiring');
