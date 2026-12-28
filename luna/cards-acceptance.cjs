'use strict';
// Exercise the packaged CLI, including its on-disk profile, in fresh processes.
const {spawnSync}=require('node:child_process');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const assert=require('node:assert/strict');
const root=fs.mkdtempSync(path.join(os.tmpdir(),'hk-luna-cards-'));
const entry=path.join(__dirname,'luna.cjs');
const env={
  PATH:process.env.PATH,SystemRoot:process.env.SystemRoot,WINDIR:process.env.WINDIR,
  HOME:root,USERPROFILE:root,APPDATA:root,LOCALAPPDATA:root,TMPDIR:root,TMP:root,TEMP:root,
  LUNA_HOME:path.join(root,'data'),TZ:'Pacific/Pago_Pago',
};
let calls=0;
function run(args,input={},reject=false) {
  calls++;
  const child=spawnSync(process.execPath,['--no-warnings',entry,...args],{
    input:JSON.stringify(input),encoding:'utf8',maxBuffer:8*1024*1024,timeout:45000,
    windowsHide:true,cwd:root,env,
  });
  if(child.error)throw child.error;
  if(reject) {
    assert.equal(child.status,1,'Expected a validation error, call '+calls);
    const failure=JSON.parse(child.stderr);
    assert.equal(failure.ok,false);
    return failure.error;
  }
  assert.equal(child.status,0,child.stderr.slice(-300));
  const result=JSON.parse(child.stdout);
  assert.equal(result.ok,true);
  return result;
}
try {
  const user=run(['init']).userId;
  const u=['--user',user];
  const q=module=>run(['query',...u],{query:{module}}).records;
  const add=(source,name,apply=true,type,fail=false)=>run([
    'card','add',...u,'--source',source,'--name',name,...(type?['--type',type]:[]),...(apply?['--apply']:[]),
  ],{},fail);
  const day=run(['status',...u]).localDate;
  const testName='加一张大通蓝宝石 Preferred';
  const preview=add('sample-a',testName,false);
  assert.equal(preview.card.product,'sapphire');
  assert.equal(preview.card.openingDate,day);
  assert.equal(preview.card.openingBalanceKnown,false);
  assert.equal(preview.card.opened,null);
  assert.equal(preview.card.onlineLookup,false);
  assert.equal(q('accounts').length,0);
  assert.equal(q('walletCards').length,0);
  const first=add('sample-a',testName);
  assert.equal(first.applied,1);
  assert.equal(first.backup?.ok,true);
  assert.equal(first.card.id,preview.card.id);
  assert.equal(first.card.verified,'2026-12-14');
  assert.ok(first.card.officialSources.some(s=>s.url.startsWith('https://www.chase.com/')));
  assert.ok(first.card.benefits.length && first.card.rewards.some(r=>r.rate==='3×'&&r.category.includes('餐饮')));
  // A 25-hour change of time zone guarantees that the local date advanced.
  env.TZ='Pacific/Kiritimati';
  assert.ok(run(['status',...u]).localDate>day);
  const replay=add('sample-a','Please add my Chase Sapphire Preferred card');
  assert.equal(replay.applied,0);
  assert.equal(replay.card.openingDate,day);
  assert.equal(replay.card.id,first.card.id);
  assert.equal(add('sample-a','CSP',false).card.id,first.card.id);
  add('sample-a','Amex Gold',true,undefined,true);
  add('sample-b','CSP',true,undefined,true);
  add('sample-b','大通蓝宝石卡',true,undefined,true);
  assert.equal(add('sample-b','再加张蓝宝石',true,undefined,true),'蓝宝石是 Preferred、个人 Reserve 还是商业版？');
  add('sample-b','Chase',true,undefined,true);
  add('sample-b','Example Credit Union',true,undefined,true);
  add('sample-b','Add my Amex Gold card',true,'debit',true);
  add('sample-b','Do not add Amex Gold',true,'credit',true);
  add('sample-b','Add two cards',true,'credit',true);
  add('sample-b','Apple Card ending 9999',true,undefined,true);
  add('sample-b','Apple Card',true,'other',true);
  add('sample-b','请添加大通借记卡和运通金卡',true,undefined,true);
  run(['card','add',...u,'--name','Apple Card','--apply'],{},true);
  run(['card','add','--user','wrong-user','--source','sample-b','--name','Apple Card','--apply'],{},true);
  assert.equal(q('accounts').length,1);
  assert.equal(q('walletCards').length,1);
  const business=add('sample-b','大同商业蓝宝石卡');
  assert.equal(business.card.product,'sapphireBusiness');
  assert.equal(business.card.verified,'2026-12-20');
  assert.ok(business.card.benefits.length&&business.card.rewards.length);
  assert.equal(add('sample-b','Chase Sapphire Reserve for Business').applied,0);
  for(const name of ['Amex','运通','金卡','Gold','Amex 白金卡','Amex 商业金卡','运通 Business Gold','运通 Gold 或运通金卡'])
    add('sample-c',name,true,undefined,true);
  for(const name of ['Amex 商业金卡','运通 Business Gold'])
    assert.equal(add('sample-c',name,false,'credit').card.product,null);
  add('sample-c','Amex 金卡',true,'debit',true);
  assert.equal(q('accounts').length,2);
  const gold=add('sample-c','加一张 Amex 金卡');
  assert.equal(gold.card.product,'amex');
  assert.ok(gold.card.rewards.some(r=>r.rate==='4×'&&r.category.includes('餐厅')));
  for(const name of ['运通 Gold','美国运通金卡','Add my American Express Gold Card']){
    const retry=add('sample-c',name);
    assert.equal(retry.applied,0);
    assert.equal(retry.card.id,gold.card.id);
  }
  add('sample-other','运通 Gold',true,undefined,true);
  const uber=add('sample-d','Add an Uber Pro debit card');
  assert.equal(uber.card.product,'uber');
  assert.equal(uber.card.type,'debit');
  const reserve=add('sample-e','Chase Sapphire Reserve',true,'credit');
  const local=add('sample-f','Example Credit Union debit card');
  for(const {card} of [reserve,local]){
    assert.equal(card.product,null);
    assert.deepEqual(card.benefits,[]);
    assert.deepEqual(card.officialSources,[]);
    assert.deepEqual(card.rewards,[]);
    assert.equal(card.verified,null);
  }
  assert.equal(local.card.name,'Example Credit Union');
  const accounts=q('accounts'),cards=q('walletCards');
  assert.equal(accounts.length,6);
  assert.equal(cards.length,6);
  for(const {card} of [first,business,gold,uber,reserve,local]){
    const account=accounts.find(a=>a.id===card.accountId);
    const wallet=cards.find(c=>c.id===card.id);
    assert.equal(wallet.accountId,account.id);
    assert.equal(wallet.product??null,card.product);
    assert.equal(wallet.cardType,card.type==='debit'?'借记卡':'信用卡');
    assert.equal(account.accountType,card.type);
    assert.equal(account.openingDate,card.openingDate);
    assert.equal(account.openingBalanceKnown,false);
    assert.equal(wallet.opened,undefined);
    assert.equal(wallet.uberTier,undefined);
    assert.equal(account.limitCents??null,null);
    assert.equal(account.balanceCents??null,null);
    assert.deepEqual(wallet.officialSources||[],card.officialSources);
    assert.deepEqual((wallet.benefits||[]).map(b=>b.title),card.benefits);
    assert.equal(wallet.offers.length,0);
  }
  assert.equal(q('transactions').length,0);
  // Reproduce the old --type credit operation without a catalog binding.
  env.LUNA_HOME=path.join(root,'legacy');
  u[1]=run(['init']).userId;
  const old=run(['action','account',...u,'--source','old','--type','credit','--name','Amex 金卡',
    '--date','2025-01-01','--balance','unknown','--apply']);
  const prior=q('walletCards')[0];
  const retry=add('old','Amex 金卡',true,'credit');
  assert.equal(retry.applied,0);
  assert.equal(retry.card.product,null);
  assert.equal(retry.card.accountId,old.targets[0].id);
  add('other','运通 Gold',true,undefined,true);
  assert.deepEqual(q('walletCards'),[prior]);
  run(['action','json',...u,'--source','archive','--operations',JSON.stringify([{
    module:'flowNodes',action:'setLibraryArchived',id:prior.id,data:{archived:true}}]),'--apply']);
  assert.equal(q('walletCards').length,0);
  add('other','Amex 金卡',true,undefined,true);
  assert.equal(q('accounts').length,1);
  console.log(JSON.stringify({ok:true,calls,cards:cards.length,accounts:accounts.length}));
}finally{
  if(path.dirname(root)===path.resolve(os.tmpdir())&&path.basename(root).startsWith('hk-luna-cards-'))
    fs.rmSync(root,{recursive:true,force:true,maxRetries:3});
}
