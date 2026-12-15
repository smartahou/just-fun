const assert=require('node:assert/strict');const vm=require('node:vm');const fs=require('node:fs');const c=vm.createContext({});vm.runInContext(fs.readFileSync('src/shared/portrait-motion.js','utf8'),c);
assert.equal(vm.runInContext("(()=>{const p=jfPortraitNormalizeTrack([{t:0,x:.1},{t:2,x:.9}]);return Math.abs(jfPortraitXAt(p,1)-.5)<1e-8&&jfPortraitXAt(p,-1)===.1&&jfPortraitXAt(p,3)===.9})()",c),true,'motion 1');
assert.equal(vm.runInContext("(()=>{try{jfPortraitNormalizeTrack([{t:1,x:0},{t:1,x:1}]);return false}catch{return true}})()",c),true,'motion 2');
assert.equal(vm.runInContext("(()=>{try{jfPortraitNormalizeTrack([{t:0,x:1.1}]);return false}catch{return true}})()",c),true,'motion 3');
assert.equal(vm.runInContext("(()=>{return jfPortraitApproach(.5,.52,.2)===.5&&jfPortraitApproach(0,1,.2)<=.1})()",c),true,'motion 4');
assert.equal(vm.runInContext("(()=>{const w=80,h=50;const a=new Uint8Array(w*h),b=new Uint8Array(w*h);for(let y=0;y<16;y++)for(let x=0;x<18;x++){const v=(x*53+y*31+x*y*7)%256;a[(10+y)*w+12+x]=v;b[(14+y)*w+22+x]=v;}const p=jfPortraitPatch(a,w,h,12,10,18,16),q=jfPortraitTrackPatch(b,w,h,p);return !!q&&q.x===22&&q.y===14})()",c),true,'motion 5');
assert.equal(vm.runInContext("(()=>{const a=new Uint8Array(80*50);return jfPortraitTrackPatch(a,80,50,jfPortraitPatch(a,80,50,12,10,18,16))===null})()",c),true,'motion 6');
assert.equal(vm.runInContext("(()=>{const p=Array.from({length:1500},(_,i)=>({t:i/5,x:(i%100)/100}));return jfPortraitExpression(jfPortraitNormalizeTrack(p)).length>50000})()",c),true,'motion 7');
console.log('PASS 7 motion cases');

assert.equal(vm.runInContext("(()=>{const p=[{t:0,x:0},{t:.2,x:1},{t:.4,x:0}];const q=jfPortraitSmoothManual(p);return q[0].x===0&&q[1].x===.65&&q[2].x===0&&p[1].x===1})()",c),true,'manual smooth 1');
assert.equal(vm.runInContext("(()=>{const p=[{t:0,x:0},{t:.2,x:1,anchor:true},{t:.4,x:0}];return jfPortraitSmoothManual(p)[1].x===1})()",c),true,'manual smooth 2');
assert.equal(vm.runInContext("(()=>{const p=[{t:0,x:0},{t:1,x:.8},{t:1.2,x:0}];return jfPortraitSmoothManual(p)[1].x===.8})()",c),true,'manual smooth 3');
assert.equal(vm.runInContext("(()=>{const p=[{t:0,x:0},{t:.1,x:.1},{t:.3,x:.3}];return jfPortraitSmoothManual(p)[1].x===.1})()",c),true,'manual smooth 4');
console.log('PASS 4 manual smoothing cases');
