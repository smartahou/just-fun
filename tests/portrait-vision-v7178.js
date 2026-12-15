const assert=require('node:assert/strict');const vm=require('node:vm');const fs=require('node:fs');const c=vm.createContext({});vm.runInContext(fs.readFileSync('src/shared/portrait-vision.js','utf8'),c);
assert.equal(vm.runInContext("(()=>jfVisionChoose([{x:.2,y:.1,w:.15,h:.2,kind:'face'},{x:.7,y:.1,w:.15,h:.2,kind:'face'}],null,{x:.18,y:.08,w:.3,h:.5})?.x===.2)()",c),true,'association 1');
assert.equal(vm.runInContext("(()=>jfVisionChoose([{x:.3,y:.15,w:.1,h:.2,kind:'face'}],{x:.28,y:.15,w:.1,h:.2})?.x===.3)()",c),true,'association 2');
assert.equal(vm.runInContext("(()=>jfVisionChoose([{x:.8,y:.15,w:.1,h:.2,kind:'face'}],{x:.2,y:.15,w:.1,h:.2})===null)()",c),true,'association 3');
assert.equal(vm.runInContext("(()=>jfVisionChoose([{x:.29,y:.14,w:.12,h:.22,kind:'pose'}],{x:.28,y:.15,w:.1,h:.2})?.kind==='pose')()",c),true,'association 4');
assert.equal(vm.runInContext("(()=>jfVisionChoose([{x:.8,y:.1,w:.1,h:.1}],null,{x:.1,y:.1,w:.2,h:.2})===null)()",c),true,'association 5');
assert.equal(vm.runInContext("(()=>jfVisionChoose([], {x:.2,y:.1,w:.1,h:.2})===null)()",c),true,'association 6');
assert.equal(vm.runInContext("(()=>jfVisionChoose([{x:.13,y:.1,w:.08,h:.1},{x:.31,y:.1,w:.08,h:.1}],{x:.22,y:.1,w:.08,h:.1})===null)()",c),true,'association 7');
console.log('PASS 7 vision association cases');
