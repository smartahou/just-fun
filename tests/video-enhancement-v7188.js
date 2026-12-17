const assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs');
const c=vm.createContext({});vm.runInContext(fs.readFileSync('src/media/25-video-enhancement.js','utf8'),c);
assert.equal(vm.runInContext("(()=>{const p=jfEnhancePlan(640,360);return p.w===1280&&p.h===720&&p.aiW===640&&p.mix===.65})()",c),true,'enhancement 1');
assert.equal(vm.runInContext("(()=>{const p=jfEnhancePlan(1216,2160,'auto');return p.w===1216&&p.h===2160&&p.aiH===1440&&p.aiW%2===0})()",c),true,'enhancement 2');
assert.equal(vm.runInContext("(()=>{const p=jfEnhancePlan(1920,1080,'4x','strong');return p.w===4096&&p.h===2304&&p.mix===.9})()",c),true,'enhancement 3');
assert.equal(vm.runInContext("(()=>{const m={streams:[{codec_type:'video',avg_frame_rate:'60000/1001'}],format:{start_time:'0'},frames:[{best_effort_timestamp_time:'0.000000'},{best_effort_timestamp_time:'0.016683'},{best_effort_timestamp_time:'0.033367'}]};const c=jfEnhanceClock(m);return c.rate.num===60000&&c.pts[2]===33367&&jfEnhancePtsExpression(c.pts).includes('if(lte(N,')})()",c),true,'enhancement 4');
assert.equal(vm.runInContext("(()=>jfEnhancePtsExpression([0,17000,40000,60000]).includes('if(lte(N,'))()",c),true,'enhancement 5');
assert.equal(vm.runInContext("(()=>{try{jfEnhanceClock({streams:[{codec_type:'video',avg_frame_rate:'60/1'}],frames:[{best_effort_timestamp_time:'0'},{best_effort_timestamp_time:'0'}]});return false}catch{return true}})()",c),true,'enhancement 6');
assert.equal(vm.runInContext("(()=>{const f=jfEnhanceBlendFilter(jfEnhancePlan(640,360),{rate:{num:60,den:1},pts:[0,17000,40000]},'transpose=clock');return f.includes('transpose=clock,scale=1280:720')&&f.includes('A*0.35+B*0.65')&&f.includes('if(lte(N,')})()",c),true,'enhancement 7');
assert.equal(vm.runInContext("(()=>{try{jfEnhancePlan(5000,1000);return false}catch{return true}})()",c),true,'enhancement 8');
console.log('PASS 8 enhancement plan and timestamp cases');

assert.equal(vm.runInContext("jfEnhanceRate('60000000/1000000').num",c),60);
assert.equal(vm.runInContext("jfEnhanceClock({streams:[{codec_type:'video',avg_frame_rate:'60/1'}],frames:[{best_effort_timestamp_time:'0'},{best_effort_timestamp_time:'.016667',duration_time:'.020000'}]}).lastDuration",c),20000);
console.log('PASS rational rate and final-frame duration');

assert.equal(vm.runInContext("jfEnhancePtsExpression([0,20000,40000])",c),'0+N*20000');

assert.equal(vm.runInContext("jfEnhancePackageValid(196989277,'0337b6dcae2bad2fd13e43fbdb73ef728d2f6289f37cc3617e87ac3a1a5cf793')",c),true);
assert.equal(vm.runInContext("jfEnhancePackageValid(196989276,'0337b6dcae2bad2fd13e43fbdb73ef728d2f6289f37cc3617e87ac3a1a5cf793')",c),false);
assert.equal(vm.runInContext("jfEnhancePackageValid(196989277,'invalid')",c),false);
assert.equal(vm.runInContext("jfEnhanceLocalRequest({socket:{remoteAddress:'192.168.1.1'}})",c),false);
assert.equal(vm.runInContext("jfEnhanceLocalRequest({socket:{remoteAddress:'::ffff:127.0.0.1'}})",c),true);
console.log('PASS package hash and local installation guards');

assert.equal(vm.runInContext("(()=>{const d=jfEnhanceLaunchDiagnostic({\"status\":0,\"stdout\":\"Video2X version 6.4.0\"});return d.ok===true&&(d.version||d.message).includes(\"6.4.0\")})()",c),true,'startup diagnostic 1');
assert.equal(vm.runInContext("(()=>{const d=jfEnhanceLaunchDiagnostic({\"status\":-1073741515});return d.ok===false&&(d.version||d.message).includes(\"C0000135\")})()",c),true,'startup diagnostic 2');
assert.equal(vm.runInContext("(()=>{const d=jfEnhanceLaunchDiagnostic({\"status\":3221225477});return d.ok===false&&(d.version||d.message).includes(\"C0000005\")})()",c),true,'startup diagnostic 3');
assert.equal(vm.runInContext("(()=>{const d=jfEnhanceLaunchDiagnostic({\"status\":null,\"error\":{\"code\":\"ETIMEDOUT\"}});return d.ok===false&&(d.version||d.message).includes(\"ETIMEDOUT\")})()",c),true,'startup diagnostic 4');
assert.equal(vm.runInContext("(()=>{const d=jfEnhanceLaunchDiagnostic({\"status\":0,\"stdout\":\"unexpected\"});return d.ok===false&&(d.version||d.message).includes(\"未返回\")})()",c),true,'startup diagnostic 5');
assert.equal(vm.runInContext("(()=>{const d=jfEnhanceLaunchDiagnostic({\"status\":1,\"stderr\":\"vulkan-1.dll missing\"});return d.ok===false&&(d.version||d.message).includes(\"vulkan-1.dll missing\")})()",c),true,'startup diagnostic 6');
console.log('PASS 6 startup diagnostic cases');
