'use strict';
// Exercise the shipped plugin code and CLI together. Never seed the wallet directly.
const fs = require('node:fs');
const path = require('node:path');
const {randomUUID} = require('node:crypto');
const {spawnSync} = require('node:child_process');
const assert = require('node:assert/strict');
const plugin = require('./card-offers-core.mjs');
const dir=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'hk-plugin-'));
let calls=0;
function run(args,body={},reject=false) {
  const env={LUNA_HOME:path.join(dir,'home'),HOME:dir,USERPROFILE:dir,TZ:'America/Los_Angeles',TMPDIR:dir,TEMP:dir,TMP:dir};
  for(const k of ['PATH','WINDIR','SystemRoot','LANG'])if(process.env[k])env[k]=process.env[k];
  const out=spawnSync(process.execPath,['--no-warnings',path.join(__dirname,'luna.cjs'),...args],{
    input:JSON.stringify(body),encoding:'utf8',env,cwd:dir,windowsHide:true,timeout:30000,
  });
  if(out.error)throw out.error;
  assert.equal(out.signal,null);
  assert.equal(out.status,reject?1:0,'command '+ ++calls+' '+args[0]+' '+out.stderr.slice(0,300));
  return JSON.parse(reject?out.stderr:out.stdout);
}
try {
  const user=['--user',run(['init']).userId];
  const query=(module,filters={})=>run(['query',...user],{query:{module,...filters}}).records;
  const cards=(filters)=>query('walletCards',filters);
  for(const name of ['Chase Sapphire Preferred','American Express Gold Card'])
    run(['action','account',...user,'--source',name,'--type','credit','--balance','unknown','--name',name,'--date','2024-01-01','--apply']);
  const nodes=cards(),a=nodes.find(n=>n.product==='sapphire').id,b=nodes.find(n=>n.product==='amex').id;
  const exportPacket=(product,offers,receipts=[])=>JSON.parse(plugin.serializePacket({
    ...plugin.makeCard({product,label:product+' fixture'}),offers,
  },receipts));
  const shop='Demo Market', date='2026-12-01';
  const reward=(channel,kind,amount,extra={})=>plugin.makeOffer({
    merchant:shop,channel,kind,reward:String(amount),min:'50',status:'enrolled',end:'2026-12-31',...extra,
  });
  const missing=plugin.receiptOffer({confirmed:true,pending:false,exportId:randomUUID(),
    raw:'Demo Market. Spend $50, earn $20 back.'},{needsChannelOnly:true,fields:{merchant:shop,kind:'fixed',min:'50',reward:'20',end:'2026-12-31'}});
  assert.equal(missing.channel,undefined);
  assert.equal(missing.rewardCents,2000);
  const first=exportPacket('sapphire',[reward('store','fixed',15),
    reward('both','fixed',17,{merchant:'Both Counters',min:'0'}),
    reward('both','fixed',19,{merchant:'No Threshold',min:''}),
    reward('online','fixed',20,{merchant:'Channel Test'}),
    reward(undefined,'fixed',10,{merchant:'Uber'}),
    reward(undefined,'fixed',6,{merchant:'Uber'}),
    reward(undefined,'fixed',20,{merchant:'No Channel'}),
    reward('store','rate',10,{merchant:'Channel Test',cap:'2'}),
    reward('both','fixed',100,{min:'150'}),
    reward('online','fixed',80,{status:'available'}),
    reward('both','fixed',90,{end:'2025-12-31'}),
  ],[missing]);
  const second=exportPacket('amex',[reward('online','rate',20,{cap:'12'}),
    reward('store','fixed',5,{merchant:'Channel Test'}),reward('online','fixed',10,{merchant:'Uber'})]);
  const preview=(card,packet,fail=false)=>run(['offers','preview',...user,'--card',card],packet,fail);
  const commit=(card,packet,p,fail=false)=>run(['offers','commit',...user,'--card',card,
    '--revision',p.baseRevision,'--digest',p.planDigest],packet,fail);
  preview(b,first,true);
  preview(a,{...first,offers:[...first.offers,first.offers[0]]},true);
  preview(a,{...first,version:2},true);
  const p=preview(a,first);
  assert.equal(p.operations[0].after.added,first.offers.length);
  assert(!JSON.stringify(p).includes(first.card.ref));
  assert.equal(cards({id:a})[0].offers.length,0);
  commit(a,first,{...p,planDigest:'0'.repeat(64)},true);
  const stale=preview(b,second);
  assert.equal(commit(a,first,p).applied,1);
  commit(b,second,stale,true);
  assert.equal(commit(a,first,p).applied,0);
  assert.equal(preview(a,first).alreadyApplied,true);
  assert.equal(commit(b,second,preview(b,second)).applied,1);
  assert.equal(cards({id:a})[0].offers.length,first.offers.length);
  const older={...first,generatedAt:new Date(Date.parse(first.generatedAt)-5000).toISOString()};
  preview(a,older,true);
  preview(a,{...first,card:{...first.card,ref:randomUUID()}},true);
  const compare=(merchant,amountCents,channel)=>cards({merchant,amountCents,channel,date})
    .map(row=>({id:row.id,...row.offerMatches[0]}));
  const winners=(...args)=>compare(...args).filter(v=>v.eligible).map(v=>[v.id,v.savingsCents]);
  assert.deepEqual(winners(shop,7000,'store'),[[a,1500]]);
  assert.deepEqual(winners(shop,7000,'online'),[[b,1200]]);
  assert.deepEqual(winners('Both Counters',7000,'online'),[[a,1700]]);
  assert.deepEqual(winners('Both Counters',7000,'store'),[[a,1700]]);
  assert.deepEqual(winners('No Threshold',7000,'store'),[]);
  assert.deepEqual(winners('Channel Test',10000,'store'),[[b,500],[a,200]]);
  assert.deepEqual(winners('Channel Test',10000,'online'),[[a,2000]]);
  assert.deepEqual(winners(shop,3000,'online'),[]);
  // “用了” is an observation. No spend, category, channel or reward is inferred.
  const use=(source,flags,apply=true,fail=false)=>run(['offers','use',...user,'--source',source,...flags,...(apply?['--apply']:[])],{},fail);
  const simple=cards({merchant:shop,date}).flatMap(r=>r.offerMatches);
  assert(simple.some(m=>m.channel==='online')&&simple.some(m=>m.channel==='store'));
  assert(simple.every(m=>!m.eligible&&m.savingsCents===undefined));
  const unspecified=cards({merchant:'No Channel',date}).flatMap(r=>r.offerMatches).filter(m=>m.cardOfferId);
  assert.equal(unspecified.length,1);
  assert(!['store','online','both'].includes(unspecified[0].channel));
  const useId=['--offer',unspecified[0].cardOfferId];
  assert.equal(use('unknown',useId).usage.factOnly,true);
  assert.equal(use('unknown',useId).applied,0);
  // “Uber 减 10 的那张券用了” → “运通”。Never choose by default card or order.
  const request=['--merchant','Uber','--discount','10'];
  const ask=use('rides',request,true,true);
  assert.equal(ask.needsClarification,true);
  assert.equal(ask.applied,0);
  assert.equal(ask.choices.length,2);
  assert.deepEqual(new Set(ask.choices.map(x=>x.cardId)),new Set([a,b]));
  assert(ask.choices.every(x=>x.rewardCents===1000));
  assert.match(ask.question,/Chase/);
  assert.match(ask.question,/American Express/);
  assert(!/渠道|线上|门店/.test(ask.question));
  const uses=id=>query('walletOfferUsage',{nodeId:id,query:'Uber'}).map(x=>x.progress.unverified);
  assert.deepEqual(uses(a),[0,0]);assert.deepEqual(uses(b),[0]);
  const picked=ask.choices.find(x=>x.cardId===b);
  const reply=[...request,'--offer',picked.cardOfferId,'--date',ask.usedOn];
  const saved=use('rides',reply);
  assert.equal(saved.usage.cardOfferId,picked.cardOfferId);
  assert.equal(saved.usage.spendCents,undefined);
  assert.equal(use('rides',request).applied,0);
  use('rides',[...request,'--card',a],true,true);
  assert.deepEqual(uses(a),[0,0]);assert.deepEqual(uses(b),[1]);
  const sameCard=use('two-on-chase',['--merchant','Uber','--card',a],true,true);
  assert.equal(sameCard.choices.length,2);
  assert.match(sameCard.question,/10/);
  assert.match(sameCard.question,/6/);
  const only=use('only-six',['--merchant','Uber','--discount','6']);
  assert.equal(only.applied,1);
  assert.equal(only.targets[0].id,a);
  const one=['--merchant','Both Counters'];
  use('ambiguous',['--merchant',shop],true,true);
  use('wrong',['--card',b,...one],true,true);
  assert.equal(use('used',one,false).operations[0].after.factOnly,true);
  const marked=use('used',one);
  assert.equal(marked.applied,1);
  assert.equal(marked.usage.spendCents,undefined);
  assert.equal(marked.usage.progress.unverified,1);
  assert.equal(marked.usage.factOnly,true);
  assert.equal(marked.usage.confirmedPayout,false);
  assert.equal(use('used',one).applied,0);
  use('used',[...one,'--amount','100'],true,true);
  use('used-again',one,true,true);
  const ref=query('walletOfferUsage',{nodeId:a,query:'Both Counters'})[0];
  assert.equal(ref.progress.unverified,1);
  assert.equal(ref.id,marked.usage.cardOfferId);
  assert.equal(query('transactions').length,0);
  console.log(JSON.stringify({ok:true,calls,exporter:'extension/core.mjs',tested:['target','duplicate','outdated','unknown channel','both','threshold','online vs store','cap','expired','unclaimed','no cash entry','use without amount','use retry','ambiguous offer','two Uber $10 offers','one clarification','reply replay']}));
} finally {fs.rmSync(dir,{recursive:true,force:true});}
