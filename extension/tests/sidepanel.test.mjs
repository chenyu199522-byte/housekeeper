import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {currentTab,onPage,captureRows,runSelection} from '../capture.mjs';
import {emptyState,key,putCard} from '../store.mjs';
import {libraryRows} from '../library.mjs';

function event() {
  const listeners=new Set();
  return {
    addListener:f=>listeners.add(f),
    removeListener:f=>listeners.delete(f),
    emit:(...args)=>[...listeners].forEach(f=>f(...args)),
    size:()=>listeners.size
  };
}

test('rules are a local, optional-to-open link in the shared panel header',()=>{
  const read=name=>readFileSync(new URL('../'+name,import.meta.url),'utf8');
  const app=read('app.mjs');
  const header=app.slice(app.indexOf('function render()'),app.indexOf('if (demo) return renderDemo()'));
  assert.match(header,/<a [^>]*href="rules\.html"[^>]*rel="noopener noreferrer"[^>]*>使用守则<\/a>/);
  assert.equal(app.match(/rules\.html/g)?.length,1);
  const page=read('rules.html');
  assert.match(page,/使用本插件即表示你接受本守则/);
  assert.match(page,/id="en" lang="en"/);
  assert.match(page,/without a separate declaration or permission/);
  assert.doesNotMatch(page,/<(?:script|form|iframe|img)\b|https?:\/\//i);
  assert.match(page,/href="LICENSE"/);
  for (const terms of [page, read('LICENSE')]) {
    assert.match(terms, /可使用任意 AI 工具，无需另行声明用途或申请许可/);
    assert.match(terms, /may use any AI tool/);
  }
  assert.match(page,/href="rules\.css"/);
  assert.doesNotMatch(read('rules.css'),/@import|url\s*\(/i);
});

test('panel opens in the clicked tab only, no global fallback',async t=>{
  const m=JSON.parse(readFileSync(new URL('../manifest.json',import.meta.url)));
  assert.equal(m.version,'1.2.8');
  assert.equal(m.minimum_chrome_version,'116');
  assert.equal(m.side_panel,undefined);
  assert.equal(m.action.default_popup,undefined);
  assert.deepEqual(m.permissions,['storage','activeTab','scripting','sidePanel']);
  assert.ok(!m.host_permissions&&!m.content_scripts);
  assert.deepEqual(m.optional_host_permissions,['https://*/*']);
  const opened=[],onClicked=event();
  const configured=[];
  globalThis.chrome={action:{onClicked},runtime:{onMessage:event()},permissions:{onRemoved:event()},tabs:{onUpdated:event(),onRemoved:event()},sidePanel:{setOptions:opts=>configured.push(opts),open:opts=>{opened.push(opts);return Promise.resolve()}}};
  t.after(()=>{delete globalThis.chrome});
  await import('../background.mjs');
  for(const id of [3,3,4,-1,undefined])onClicked.emit({id,windowId:5});
  assert.deepEqual(opened,[{tabId:3},{tabId:3},{tabId:4}]);
  assert.deepEqual(configured,opened.map(({tabId})=>({tabId,path:'popup.html?tab='+tabId,enabled:true})));
});

function fixture(t,issuer='amex'){
  const page={id:42,windowId:7,url:issuer==='amex'?'https://global.americanexpress.com/offers':'https://secure.chase.com/offers'};
  const tabs={onActivated:event(),onUpdated:event(),onDetached:event(),onRemoved:event(),
    query:async options=>{assert.deepEqual(options,{active:true,currentWindow:true});return [page]}};
  const initial=emptyState();
  putCard(initial,{label:'Demo card',product:issuer});
  const calls=[];
  const f={tabs,page,calls,storage:{[key]:structuredClone(initial)},
    saved:()=>f.storage[key].cards[0].inbox||[],
    leave:()=>tabs.onActivated.emit({tabId:77,windowId:7})};
  const items=['Maple Cafe','Ocean Books'].map((merchant,i)=>({
    raw:merchant+'\nSpend $30, get $5 back\nExpires 1/18/27',key:'item-'+i,status:'available'
  }));
  globalThis.chrome={tabs,storage:{local:{
    get:async()=>structuredClone(f.storage),
    set:async change=>{f.storage=structuredClone(change);f.onSave?.()}
  }},scripting:{executeScript:async({world,target,args:[request]})=>{
    assert.equal(world,'ISOLATED');
    assert.equal(request.issuer,issuer);
    if(request.action==='scan'){
      assert.deepEqual(target,{tabId:42});
      f.onScan?.();
      return [{frameId:0,documentId:'doc',result:{ok:true,session:'session',items}}];
    }
    assert.deepEqual(target,{tabId:42,documentIds:['doc']});
    assert.equal(request.session,'session');
    calls.push(request.key);
    f.onClick?.();
    return [{frameId:0,documentId:'doc',result:{ok:true,status:'enrolled'},...f.receipt}];
  }}};
  const old=Object.getOwnPropertyDescriptor(globalThis,'navigator');
  Object.defineProperty(globalThis,'navigator',{configurable:true,value:{locks:{
    request:async(...args)=>args.at(-1)(f.lock===false?null:{})
  }}});
  t.after(()=>{
    tabs.onRemoved.emit(42);
    delete globalThis.chrome;
    if(old)Object.defineProperty(globalThis,'navigator',old);
    else delete globalThis.navigator;
  });
  f.scan=async()=>{
    const id=await currentTab(issuer);
    const scan={...await onPage(id,{action:'scan',issuer}),id};
    const card=initial.cards[0];
    const {rows}=captureRows(card,scan.items);
    assert.equal(rows.length,2);
    return ()=>runSelection({state:initial,card,scan,rows,mode:'add',stop:()=>false,
      updated:()=>{},progress:()=>{}});
  };
  return f;
}

test('a new tab must grant activeTab, and only the exact HTTPS issuer is accepted',async t=>{
  const f=fixture(t);
  for(const url of [undefined,'https://global.americanexpress.com.demo.invalid/offers',
    'http://global.americanexpress.com/offers','https://global.americanexpress.com:8080/offers',
    'https://secure.chase.com/offers']){
    f.page.url=url;
    await assert.rejects(f.scan(),/图标/);
  }
  assert.deepEqual(f.calls,[]);
});

for(const product of ['amex','sapphire'])test(product+' ignores unrelated windows and saves both receipts',async t=>{
  const f=fixture(t,product);
  const run=await f.scan();
  f.tabs.onActivated.emit({tabId:9,windowId:91});
  f.tabs.onUpdated.emit(43,{status:'loading'});
  f.tabs.onUpdated.emit(42,{title:'Offers'});
  assert.equal((await run()).confirmed,2);
  assert.deepEqual(f.calls,['item-0','item-1']);
  assert.deepEqual(f.saved().map(x=>x.confirmed),[true,true]);
  assert.equal(f.tabs.onUpdated.size(),0);
});

for(const [why,switchPage] of [
  ['switch away and back',f=>{f.leave();f.tabs.onActivated.emit({tabId:42,windowId:7})}],
  ['reload',f=>f.tabs.onUpdated.emit(42,{status:'loading'})],
  ['SPA navigation',f=>f.tabs.onUpdated.emit(42,{url:'https://global.americanexpress.com/home'})],
  ['move window',f=>f.tabs.onDetached.emit(42)],
  ['close tab',f=>f.tabs.onRemoved.emit(42)]
])test(why+' invalidates an old preview before any click',async t=>{
  const f=fixture(t),run=await f.scan();
  switchPage(f);
  assert.match((await run()).stopReason,/切换/);
  assert.equal(f.tabs.onUpdated.size(),0);
  assert.deepEqual(f.calls,[]);
  assert.equal(f.storage[key].revision,0);
});

test('switch during scan refuses its stale response',async t=>{
  const f=fixture(t);
  f.onScan=f.leave;
  await assert.rejects(f.scan(),/切换/);
  assert.deepEqual(f.calls,[]);
});

test('switch during pending write leaves no new unsubmitted entry',async t=>{
  const f=fixture(t),run=await f.scan();
  f.onSave=f.leave;
  assert.match((await run()).stopReason,/切换/);
  assert.deepEqual(f.calls,[]);
  assert.deepEqual(f.saved(),[]);
});

test('loss of the tab grant before dispatch restores a prior record',async t=>{
  const f=fixture(t);
  const prior={raw:'Maple Cafe\nSpend $30, get $5 back\nExpires 1/18/27',confirmed:false,pending:false,exportId:'demo'};
  f.storage[key].cards[0].inbox=[prior];
  const run=await f.scan();
  f.onSave=()=>{f.page.url=undefined};
  assert.match((await run()).stopReason,/图标/);
  assert.deepEqual(f.calls,[]);
  assert.deepEqual(f.saved(),[prior]);
});

test('lock contention blocks a duplicate start without invalidating the active scan',async t=>{
  const f=fixture(t),run=await f.scan();
  f.lock=false;
  await assert.rejects(run(),/请勿重复领取/);
  assert.equal(f.calls.length,0);
  f.lock=true;
  assert.equal((await run()).confirmed,2);
});

test('switch after dispatch keeps its same-document confirmation and stops before the next',async t=>{
  const f=fixture(t),run=await f.scan();
  f.onClick=f.leave;
  const out=await run();
  assert.match(out.stopReason,/切换/);
  assert.equal(out.confirmed,1);
  assert.deepEqual(f.calls,['item-0']);
  assert.deepEqual(f.saved().map(x=>[x.confirmed,x.pending]),[[true,false]]);
});

for(const receipt of [{documentId:'other'},{frameId:1}])test('ignore mismatched receipt '+JSON.stringify(receipt),async t=>{
  const f=fixture(t),run=await f.scan();
  f.receipt=receipt;
  const out=await run();
  assert.equal(out.confirmed,0);
  assert.equal(out.unknown,1);
  assert.deepEqual(f.calls,['item-0']);
  assert.deepEqual(f.saved().map(x=>[x.confirmed,x.pending]),[[false,true]]);
});

test('concurrent changes in a second window block stale writes and clicks',async t=>{
  const f=fixture(t),run=await f.scan();
  f.storage[key].revision++;
  await assert.rejects(run(),/另一个窗口/);
  assert.deepEqual(f.calls,[]);
  assert.deepEqual(f.saved(),[]);
});

test('card change does not write a receipt for the wrong card',async t=>{
  const f=fixture(t),run=await f.scan();
  putCard(f.storage[key],{label:'Other card',product:'amex'});
  await assert.rejects(run(),/所选卡片/);
  assert.deepEqual(f.calls,[]);
  assert.deepEqual(f.saved(),[]);
});

test('all offers retains separate saved merchants sharing terms, and suppresses inbox and discovery copies',()=>{
  const terms='Spend $20 or more, earn $10 back';
  const offers=['Coffee','Flowers'].map((merchant,i)=>({id:'id-'+i,merchant,terms,status:'enrolled',rewardCents:1000}));
  const inbox=[{raw:terms,confirmed:true},{raw:'Books\nGet $10 back',confirmed:true}];
  const card={ref:'one',label:'Night',product:'sapphire',offers,inbox,discovered:[...inbox]};
  const rows=libraryRows({cards:[card]});
  assert.deepEqual(rows.map(row=>row.label),['Coffee','Flowers','Books']);
  assert.ok(rows.every(row=>row.status==='enrolled'));
  assert.equal(libraryRows({cards:[card,{...card,ref:'two'}]}).length,6);
});
