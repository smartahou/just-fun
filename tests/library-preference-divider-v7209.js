const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm');
const day=86400000,now=20000*day;
const key=n=>n.toString(16).padStart(16,'0');
const item=(n,title=String(n))=>({key:key(n),title,kind:'video',state:'ready'});
const [a,b,c,d]=[1,2,3,4].map(n=>item(n));
let writes=0,fail=false;
const catalog={items:[a,b,c,d]};
const ctx=vm.createContext({catalog,jfHlsChildKeys:new Set(),itemMediaKind:x=>x.kind,
  saveCatalog:()=>{if(fail)throw Error('disk full');writes++;}});
for(const path of ['src/shared/library-preference.js','src/server/59-library-preference.js'])
  vm.runInContext(fs.readFileSync(path,'utf8'),ctx);
const group=()=>ctx.jfPrefGroup('video');
const order=(list=catalog.items,entries=group().entries)=>list.map(x=>({...x,preference:entries[x.key||x.id]}))
  .sort((x,y)=>ctx.jfPreferenceOrder(x,y)).map(x=>x.key||x.id);
const action=(name,moved,extra={})=>ctx.jfPrefMutate({kind:'video',action:name,moved,...extra});
const setDivider=x=>action('divider',x.key,{enabled:true});
const ids=(...xs)=>xs.map(x=>x.key);
async function main(){
  assert.equal(ctx.jfPreferenceScore({score:80,at:0},100*365*day),80);
  assert.equal(ctx.jfPreferenceScore({score:-40,at:0},90*day),-40);
  const oldA={score:80,at:now-180*day,count:8,manualAt:5},oldB={score:50,at:now,count:7};
  const original={entries:{[a.key]:oldA,[b.key]:oldB},last:{token:'t',ids:[a.key,b.key],before:[oldA,null]}};
  catalog.libraryPreference={video:original,image:original,books:original,bookTags:{one:['a']}};
  fail=true;
  assert.throws(()=>ctx.jfPrefMigrateScores(now),/disk full/);
  assert.equal(group(),original);
  fail=false;
  ctx.jfPrefMigrateScores(now);
  for(const kind of ['video','image','books']){
    const saved=ctx.jfPrefGroup(kind);
    assert.equal(saved.entries[a.key].score,20);
    assert.equal(saved.entries[a.key].manualAt,5);
    assert.equal(saved.last.before[0].score,20);
  }
  assert.deepEqual(order(),ids(b,a,c,d));
  ctx.jfPrefMigrateScores(now+900*day);
  assert.equal(writes,1);
  assert.equal(group().entries[a.key].score,20);
  assert.deepEqual(catalog.libraryPreference.bookTags,{one:['a']});
  console.log('PASS permanent scores, one-time migration of effective order, undo snapshot and rollback');

  await action('bottom',b.key);
  assert.deepEqual(order(),ids(a,c,d,b));
  assert.equal(group().entries[b.key].count,7);
  assert.equal(ctx.jfPreferenceBottom(catalog.items,group().entries,b.key),group().entries);
  assert.throws(()=>ctx.jfPreferenceBottom(catalog.items,{},key(42)),/不存在/);
  const books=[{id:'one'},{id:'two'},{id:'three'}];
  const moved=ctx.jfPreferenceBottom(books,{},'one');
  assert.deepEqual(order(books,moved),['three','two','one']);
  console.log('PASS bottom past unranked items, no-op, missing media, and book IDs');

  catalog.libraryPreference={};
  await assert.rejects(()=>action('divider',a.key,{kind:'image',enabled:true}));
  await assert.rejects(()=>action('divider',a.key,{enabled:'true'}));
  await assert.rejects(()=>setDivider(item(41)));
  await setDivider(b);
  assert.deepEqual(order(),ids(a,b,c,d));
  const fresh=item(5,'2a');
  catalog.items.push(fresh);
  const snapshot=group();
  fail=true;
  assert.throws(()=>ctx.jfPrefSyncDivider(),/disk full/);
  assert.equal(group(),snapshot);
  fail=false;
  ctx.jfPrefSyncDivider();
  assert.deepEqual(order(),ids(a,b,fresh,c,d));
  fresh.title='zz-last';
  assert.deepEqual(order(),ids(a,b,fresh,c,d));
  assert.equal(group().entries[fresh.key].count,0);
  const token='c'.repeat(32);
  await action('vote',null,{a:c.key,b:d.key,result:1,token});
  await action('undo',null,{token});
  assert.equal(group().divider.key,b.key);
  await action('top',fresh.key);
  const before=writes;
  ctx.jfPrefSyncDivider();
  assert.equal(writes,before);
  assert.deepEqual(order(),ids(fresh,a,b,c,d));
  const next=item(6),newest=item(7),hidden=item(8),still={...item(9),kind:'image'},pending={...item(10),state:'pending'};
  ctx.jfHlsChildKeys.add(hidden.key);
  catalog.items.push(next,newest,hidden,still,pending);
  ctx.jfPrefSyncDivider();
  assert.deepEqual(order(catalog.items.slice(0,7)),ids(fresh,a,b,newest,next,c,d));
  for(const x of [hidden,still,pending])assert(!group().entries[x.key]);
  console.log('PASS exact insertion, no re-insertion, vote/undo, same batch, HLS, Live and pending exclusion');

  catalog.items=catalog.items.slice(0,7);
  await action('bottom',b.key);
  const many=Array.from({length:530},(_,i)=>item(i+100));
  catalog.items.push(...many);
  ctx.jfPrefSyncDivider();
  assert.deepEqual(order().slice(-531),ids(b,...many.reverse()));
  await setDivider(a);
  await assert.rejects(()=>action('divider',b.key,{enabled:false}));
  assert.equal(group().divider.key,a.key);
  for(let i=0;i<60;i++){
    const current=item(1000+i);
    catalog.items.push(current);
    const prior=order(catalog.items.slice(0,-1));
    ctx.jfPrefSyncDivider();
    const expected=prior.slice();
    expected.splice(prior.indexOf(a.key)+1,0,current.key);
    assert.deepEqual(order(),expected);
  }
  catalog.items=catalog.items.filter(x=>x!==a);
  const replacement=item(3000,a.title);catalog.items.push(replacement);
  ctx.jfPrefSyncDivider();
  assert(!group().divider);
  assert(!group().entries[replacement.key]);
  console.log('PASS moved divider, 530 arrivals, 60 follow-up batches, stale cancellation and same-name replacement');
}
main().catch(e=>{console.error(e);process.exitCode=1;});
