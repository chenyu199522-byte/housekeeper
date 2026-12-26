'use strict';
// Additional black-box acceptance outside the package. Always use synthetic data.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const {spawnSync}=require('node:child_process');
const assert=require('node:assert/strict');
const folder=fs.mkdtempSync(path.join(os.tmpdir(),'hk-full-'));
const share=path.join(folder,'exchange');
fs.mkdirSync(share);
const cli=path.resolve(process.argv[2],'luna.cjs');
const credentials={account:'luna-test',password:require('node:crypto').randomUUID()};
const date='2025-10-01';
let count=0;
function device(label){
  const home=path.join(folder,label);
  const run=(args,body={},clock)=>{
    count++;
    // One throwaway process per check. Never change the computer's clock.
    const options=clock?['-e','Date.now=()=>'+Number(clock)+';require("./sync-client.cjs").sync(process.argv.slice(1)).then(s=>console.log(JSON.stringify(s)))','--',...args.slice(1)]:[cli,...args];
    const result=spawnSync(process.execPath,['--no-warnings',...options],{env:{...process.env,LUNA_HOME:home,TZ:'America/Los_Angeles',NODE_OPTIONS:''},cwd:clock?path.dirname(cli):folder,windowsHide:true,encoding:'utf8',input:JSON.stringify(body),timeout:45000});
    if(result.status!==0)throw Error(args.slice(0,2).join(' ')+' failed '+result.stderr.slice(0,200));
    return JSON.parse(result.stdout);
  };
  const uid=run(['init']).userId;
  const arg=['--user',uid];
  const sync=()=>{const r=run(['sync','run',...arg]);assert.equal(r.conflicts,0,JSON.stringify(r.details));return r};
  const query=(module,filters={})=>run(['query',...arg],{query:{module,...filters}}).records;
  const post=(batchId,module,data)=>{
    const preview=run(['preview',...arg],{raw:{version:1,batchId,operations:[{module,action:'create',data}]}});
    const {raw,baseRevision,planDigest}=preview;
    const reply=run(['commit',...arg],{raw,baseRevision,planDigest});
    assert.equal(reply.applied,1);
    assert.equal(reply.backup.ok,true);
    return reply.targets[0].id;
  };
  return {run,post,query,sync,arg,home};
}
try{
  const a=device('one'),b=device('two'),c=device('three');
  const {key}=a.run(['sync','create',...a.arg,'--folder',share,'--scope','all'],credentials);
  for(const d of [b,c]) d.run(['sync','join',...d.arg,'--folder',share,'--scope','all'],{...credentials,key});
  const bank=a.post('source-account','accounts',{name:'Synthetic Checking',accountType:'debit',openingBalanceCents:100000,openingDate:date});
  const wallet=a.post('destination-account','accounts',{name:'Demo PayPal',accountType:'debit',openingBalanceCents:0,openingDate:date});
  const cat=a.post('cat','categories',{name:'Demo services'});
  const transfer=a.post('transfer','transfers',{fromAccountId:bank,toAccountId:wallet,amountCents:20000,date});
  a.post('sub','subscriptions',{description:'Demo Music',type:'expense',amount:9.99,category:cat,frequency:'monthly',startDate:date,nextDate:'2027-01-01',paymentAccountId:wallet});
  const today=a.run(['status']).localDate;
  const membership=a.post('hyatt','pointAccounts',{code:'hyatt',points:1200,date:today});
  a.post('activity','rewardOffers',{bankName:'Demo Bank',productName:'Checking',bonusCents:15000,currency:'USD'});
  a.sync();b.sync();c.sync();
  b.post('reward-spend','pointRedemptions',{date:today,accountId:membership,points:250,expectedPoints:1200,ownerConfirmed:true});
  c.post('deadline','reminders',{date:'2027-01-01',text:'Test renewals'});
  b.sync();c.sync();a.sync();b.sync();
  for(const d of [a,b,c]){
    const accounts=d.query('accounts');
    assert.equal(accounts.find(r=>r.id===bank).balanceCents,80000);
    assert.equal(accounts.find(r=>r.id===wallet).balanceCents,20000);
    assert.equal(d.query('transfers')[0].id,transfer);
    assert.equal(d.query('transactions').length,0);
    assert.equal(d.query('pointAccounts',{id:membership})[0].points,950);
    assert.equal(d.query('pointRedemptions',{accountId:membership})[0].delta,-250);
    assert.equal(d.query('subscriptions').length,1);
    assert.equal(d.query('reminders').length,1);
    assert.equal(d.query('rewardOffers').length,1);
    const reply=d.sync();
    assert.equal(reply.sent+reply.received,0);
  }
  const auto=b.run(['sync','auto','on',...b.arg]);
  const due=Date.parse(auto.nextDue);
  a.post('next-day','todos',{text:'New overnight task'});
  a.sync();
  assert.equal(b.run(['sync','due',...b.arg],{},due-1).skipped,true);
  assert.equal(b.query('todos').length,0);
  const received=b.run(['sync','due',...b.arg],{},due);
  assert.equal(received.received,2);
  assert.equal(b.query('todos').length,1);
  assert.equal(b.run(['sync','due',...b.arg],{},due+1).skipped,true);
  b.run(['sync','auto','off',...b.arg]);
  assert.equal(b.run(['sync','due',...b.arg],{},due+86400001).skipped,true);
  // A preference must stay local even when an actual use travels to other profiles.
  const plugin=require(path.resolve(path.dirname(cli),'card-offers-core.mjs'));
  const product='sapphire';
  const card=a.run(['card','add',...a.arg,'--name','Chase Sapphire Preferred','--source','new-credit','--apply']).card;
  const offer=plugin.makeOffer({merchant:'Uber',kind:'fixed',reward:'10',status:'enrolled',min:'0',end:'2029-12-31'});
  const packet=JSON.parse(plugin.serializePacket({...plugin.makeCard({product,label:'Demo'}),offers:[offer]},[]));
  const p=a.run(['offers','preview',...a.arg,'--card',card.id],packet);
  a.run(['offers','commit',...a.arg,'--card',card.id,'--revision',p.baseRevision,'--digest',p.planDigest],packet);
  a.run(['preferences','set',...a.arg],{expectedRevision:0,rules:{answers:'Keep my replies short.'}});
  a.sync();b.sync();c.sync();
  const coupon=(d)=>d.query('walletOfferUsage',{nodeId:card.id})[0];
  assert.equal(coupon(b).progress.used,0);
  const use=['offers','use',...b.arg,'--merchant','Uber','--discount','10','--source','ride-used','--apply'];
  const recorded=b.run(use);
  assert.equal(recorded.applied,1);
  assert.equal(recorded.usage.factOnly,true);
  assert.equal(b.run(use).applied,0);
  b.sync();a.sync();c.sync();
  for(const d of [a,b,c]){
    assert.equal(coupon(d).progress.used,1);
    assert.equal(coupon(d).progress.unverified,1);
    assert.equal(d.query('transactions').length,0);
    assert.equal(d.run(['result',...d.arg],{batchId:recorded.batchId}).batch.targets[0].id,card.id);
    const prefs=d.run(['preferences','show',...d.arg]).preferences;
    assert.equal(prefs.revision,d===a?1:0);
    if(d!==a)assert.deepEqual(prefs.rules,{});
  }
  console.log(JSON.stringify({ok:true,count,checks:['profile-private preferences','shared offer use','24h simulated boundary','transfers','subscription','bank offer','reminder','points and redemption','no cash double-counting']}));
}finally{fs.rmSync(folder,{recursive:true,force:true})}
