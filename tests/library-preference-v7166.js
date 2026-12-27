const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const c=vm.createContext({});
vm.runInContext(fs.readFileSync('src/shared/library-preference.js','utf8'),c);
assert.equal(vm.runInContext("(()=>{const [a,b]=jfPreferenceVote(null,null,1,100);return a.score===24&&b.score===-24})()",c),true,'case 1');
assert.equal(vm.runInContext("(()=>{const [a,b]=jfPreferenceVote(null,null,.5,100);return a.score===0&&b.score===0})()",c),true,'case 2');
assert.equal(vm.runInContext("(()=>jfPreferenceScore({score:80,at:0},90*86400000)===80)()",c),true,'permanent scores');
assert.equal(vm.runInContext("(()=>JSON.stringify(jfTagNormalize([\" A \",\"a\",\"两 个\"]))===JSON.stringify([\"A\",\"两 个\"]))()",c),true,'case 4');
assert.equal(vm.runInContext("(()=>jfTagMatches([\"A\",\"B\"],[\"a\",\"b\"])&&!jfTagMatches([\"A\"],[\"a\",\"b\"])&&jfTagMatches([\"A\"],[\"a\",\"b\"],true))()",c),true,'case 5');
assert.equal(vm.runInContext("(()=>JSON.stringify(jfTagTransform([\"A\",\"B\"],\"a\",\"B\"))==='[\"B\"]')()",c),true,'case 6');
assert.equal(vm.runInContext("(()=>JSON.stringify(jfTagTransform([\"A\",\"B\"],\"a\",\"\"))==='[\"B\"]')()",c),true,'case 7');
assert.equal(vm.runInContext("(()=>{const p=jfChoosePair([{key:\"a\"},{key:\"b\"},{key:\"c\"}],[\"a:b\"],100,()=>0);return p.length===2&&p[0].key!==p[1].key&&p.map(x=>x.key).sort().join(\":\")!==\"a:b\"})()",c),true,'case 8');
assert.equal(vm.runInContext("(()=>jfChoosePair([{key:\"a\"}])===null)()",c),true,'case 9');
console.log('PASS 9 preference/tag cases');

assert.equal(vm.runInContext("(()=>{const xs=['a','b','c'].map(key=>({key}));const e=jfPreferenceMove(xs,{},'c','a','before',100);return xs.map(x=>({...x,preference:e[x.key]})).sort((a,b)=>jfPreferenceOrder(a,b,100)).map(x=>x.key).join('')==='cab'&&e.c.count===0})()",c),true,'reorder 1');
assert.equal(vm.runInContext("(()=>{const xs=['a','b','c','d'].map(key=>({key}));const old={a:{score:80,at:100,count:4},b:{score:50,at:100,count:3}};const e=jfPreferenceMove(xs,old,'a','d','after',100);return xs.map(x=>({...x,preference:e[x.key]})).sort((a,b)=>jfPreferenceOrder(a,b,100)).map(x=>x.key).join('')==='bcda'&&e.a.count===4&&e.c.count===0&&e.b===old.b})()",c),true,'reorder 2');
assert.equal(vm.runInContext("(()=>{const xs=['a','b','c','d'].map(key=>({key}));const old=Object.fromEntries(xs.map(x=>[x.key,{score:20,at:100,count:1}]));const e=jfPreferenceMove(xs,old,'d','b','after',100);return xs.map(x=>({...x,preference:e[x.key]})).sort((a,b)=>jfPreferenceOrder(a,b,100)).map(x=>x.key).join('')==='abdc'&&Object.values(e).every(x=>x.count===1)})()",c),true,'reorder 3');
assert.equal(vm.runInContext("(()=>{const xs=['a','b','c'].map(key=>({key}));const old={a:{score:24,at:100,count:1}};return jfPreferenceMove(xs,old,'b','c','before',100)===old})()",c),true,'reorder 4');
assert.equal(vm.runInContext("(()=>{const xs=['a','b','c'].map(key=>({key}));const e=jfPreferenceMove(xs,{},'a','c','after',100);return xs.map(x=>({...x,preference:e[x.key]})).sort((a,b)=>jfPreferenceOrder(a,b,100)).map(x=>x.key).join('')==='bca'})()",c),true,'reorder 5');
assert.equal(vm.runInContext("(()=>{const xs=['a','b','c'].map(key=>({key}));const old={a:{score:80,at:0,count:5},b:{score:30,at:100,count:2},c:{score:-20,at:100,count:1}};const e=jfPreferenceMove(xs,old,'c','b','before',100);const sorted=xs.map(x=>({...x,preference:e[x.key]})).sort((a,b)=>jfPreferenceOrder(a,b,100+90*86400000));return sorted.map(x=>x.key).join('')==='acb'})()",c),true,'reorder 6');
console.log('PASS 6 reorder cases');

assert.equal(vm.runInContext("jfPreferenceEdgeSpeed(0,800)",c),-960);
assert.equal(vm.runInContext("jfPreferenceEdgeSpeed(800,800)",c),960);
assert.equal(vm.runInContext("jfPreferenceEdgeSpeed(400,800)",c),0);
assert.equal(vm.runInContext("jfPreferenceEdgeSpeed(50,800)",c),-240);
assert.equal(vm.runInContext("jfPreferenceEdgeSpeed(750,800)",c),240);
assert.equal(vm.runInContext("jfPreferenceEdgeSpeed(-1,800)",c),0);
console.log('PASS 6 drag edge speed cases');

assert.equal(vm.runInContext("(()=>{const xs=['a','b','c'].map(key=>({key}));const old={};const e=jfPreferenceTop(xs,old,'c',100);return e.c.count===0&&e.c.score===24&&Object.keys(e).length===1&&xs.map(x=>({...x,preference:e[x.key]})).sort((a,b)=>jfPreferenceOrder(a,b,100)).map(x=>x.key).join('')==='cab'})()",c),true,'top 1');
assert.equal(vm.runInContext("(()=>{const xs=['a','b','c'].map(key=>({key}));const old={a:{score:80,at:0,count:4},b:{score:5,at:100,count:3},c:{score:-5,at:100,count:2}};const e=jfPreferenceTop(xs,old,'c',100);return e.a===old.a&&e.b===old.b&&e.c.count===2&&e.c.manualAt===100&&jfPreferenceOrder({...xs[2],preference:e.c},{...xs[0],preference:e.a},100)<0})()",c),true,'top 2');
assert.equal(vm.runInContext("(()=>{const xs=['a','b'].map(id=>({id}));const old={a:{score:3,at:100,count:1}};return jfPreferenceTop(xs,old,'a',100)===old&&jfPreferenceTop([{id:'a'}],old,'a',100)===old})()",c),true,'top 3');
assert.equal(vm.runInContext("(()=>{const xs=['a','b','c'].map(key=>({key}));const old={a:{score:-80,at:100,count:1},b:{score:-90,at:100,count:1}};const e=jfPreferenceTop(xs,old,'c',100);return e.c.score===-56&&e.a===old.a&&jfPreferenceOrder({...xs[2],preference:e.c},{...xs[0],preference:e.a},100+90*86400000)<0})()",c),true,'top 4');
assert.equal(vm.runInContext("(()=>{try{jfPreferenceTop([{key:'a'}],{},'z',100);return false}catch{return true}})()",c),true,'top 5');
console.log('PASS 5 one-click top cases');

assert.equal(vm.runInContext("(()=>{const xs=[...'abcdef'].map(key=>({key}));const e=jfPreferenceMoveGroup(xs,{},['e','c'],'a','before',100);return xs.map(x=>({...x,preference:e[x.key]})).sort((a,b)=>jfPreferenceOrder(a,b,100)).map(x=>x.key).join('')==='ceabdf'})()",c),true,'group reorder 1');
assert.equal(vm.runInContext("(()=>{const xs=[...'abcdef'].map(key=>({key}));const e=jfPreferenceMoveGroup(xs,{},['d','b'],'f','after',100);return xs.map(x=>({...x,preference:e[x.key]})).sort((a,b)=>jfPreferenceOrder(a,b,100)).map(x=>x.key).join('')==='acefbd'})()",c),true,'group reorder 2');
assert.equal(vm.runInContext("(()=>{const xs=[...'abcdef'].map(key=>({key}));const old=Object.fromEntries(xs.map((x,i)=>[x.key,{score:100-i*10,at:100,count:i+1}]));const e=jfPreferenceMoveGroup(xs,old,['e','a'],'c','after',100);return xs.map(x=>({...x,preference:e[x.key]})).sort((a,b)=>jfPreferenceOrder(a,b,100+90*86400000)).map(x=>x.key).join('')==='bcaedf'&&e.a.count===1&&e.e.count===5&&e.b===old.b&&e.f===old.f})()",c),true,'group reorder 3');
assert.equal(vm.runInContext("(()=>{const xs=[...'abcdef'].map(key=>({key}));const old={};return jfPreferenceMoveGroup(xs,old,['b','c'],'a','after',100)===old})()",c),true,'group reorder 4');
assert.equal(vm.runInContext("(()=>{const xs=[...'abcdef'].map(key=>({key}));const old=Object.fromEntries(xs.map(x=>[x.key,{score:20,at:100,count:2}]));const e=jfPreferenceMoveGroup(xs,old,['e','f'],'b','after',100);return xs.map(x=>({...x,preference:e[x.key]})).sort((a,b)=>jfPreferenceOrder(a,b,100)).map(x=>x.key).join('')==='abefcd'&&Object.values(e).every(x=>x.count===2)})()",c),true,'group reorder 5');
assert.equal(vm.runInContext("(()=>{const xs=[...'abc'].map(key=>({key}));return [['a','a'],['a','b'],['a','z'],[]].every(m=>{try{jfPreferenceMoveGroup(xs,{},m,'b','after',100);return false}catch{return true}})})()",c),true,'group reorder 6');
assert.equal(vm.runInContext("(()=>{const xs=[...'abc'].map(key=>({key}));return JSON.stringify(jfPreferenceMoveGroup(xs,{},['c'],'a','before',100))===JSON.stringify(jfPreferenceMove(xs,{},'c','a','before',100))})()",c),true,'group reorder 7');
console.log('PASS 7 group reorder cases');

// Exercise the large-list path without relying on probability or a time budget.
for(const field of ['id','key']){
  const items=Array.from({length:100000},(_,i)=>({
    [field]:String(i),preference:{score:i,count:i===99999?0:2}
  }));
  const pick=recent=>Array.from(c.jfChoosePair(items,recent,100,()=>.4),x=>x[field]);
  assert.deepEqual(pick([]),['99999','99996']);
  assert.deepEqual(pick(['99998:99999','99999:99997']),['99999','99994']);
  assert.ok(items.every((x,i)=>x[field]===String(i)),'candidate order changed');
  assert.equal(c.jfChoosePair(Array(1024).fill(items[0])),null);
}
console.log('PASS 100k book and media pairing, closest scores and recent-pair exclusion');
