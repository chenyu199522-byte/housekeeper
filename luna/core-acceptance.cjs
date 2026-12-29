'use strict';
// Exercise the built CLI through its public transport. No account or service is contacted.
const fs = require('node:fs');
const path = require('node:path');
const {createHash} = require('node:crypto');
const {DatabaseSync} = require('node:sqlite');
const {spawnSync,execFile} = require('node:child_process');
const assert = require('node:assert/strict');
const cli = path.join(__dirname,'luna.cjs');
const sha = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex');

async function test(temp) {
  const home = path.join(temp,'Luna QA');
  const env = {LUNA_HOME:home,HOME:temp,USERPROFILE:temp,APPDATA:temp,LOCALAPPDATA:temp,
    TMPDIR:temp,TEMP:temp,TMP:temp,TZ:'America/Los_Angeles'};
  for(const k of ['PATH','SystemRoot','WINDIR','LANG']) if(process.env[k]) env[k]=process.env[k];
  const options = {env,cwd:temp,windowsHide:true,timeout:30000,maxBuffer:8*1024*1024,encoding:'utf8'};
  const ledger = path.join(home,'ledger.sqlite');
  let calls=0;
  function run(args,payload={},reject=false) {
    calls++;
    const out=spawnSync(process.execPath,['--no-warnings',cli,...args],{...options,input:JSON.stringify(payload)});
    if (out.error) throw out.error;
    assert.equal(out.signal,null);
    const result=JSON.parse((out.status===0 ? out.stdout : out.stderr).trim().split(/\r?\n/).at(-1));
    assert.equal(reject,out.status!==0,args[0]+' #'+calls+': '+(result.error || 'expected failure'));
    assert.equal(result.ok,!reject);
    return result;
  }
  function concurrent(payload) {
    calls++;
    return new Promise((resolve,reject)=>{
      const child=execFile(process.execPath,['--no-warnings',cli,'commit'],options,(err,out)=>{
        if(err) return reject(err);
        try {resolve(JSON.parse(out));} catch (error) {reject(error);}
      });
      child.stdin.end(JSON.stringify(payload));
    });
  }
  run(['status'],{},true);
  assert(!fs.existsSync(home),'A status query must not create a database.');
  const initial=run(['init']);
  const {userId,localDate}=initial;
  const existing=run(['init']);
  assert.equal(existing.userId,userId);
  const auth={expectedUserId:userId};
  const query=(module,filters={},args=[])=>run(['query',...args],{...auth,query:{module,...filters}});
  function prepare(batchId,operations) {
    const preview=run(['preview'],{...auth,raw:{version:1,batchId,operations}});
    const {raw,baseRevision,planDigest}=preview;
    return {...auth,raw,baseRevision,planDigest};
  }
  const capabilities=run(['capabilities']);
  const expected=['capabilities','commit','preview','query','read','result','status','undo-commit','undo-preview'];
  for (const reply of [capabilities,initial,existing,run(['status'])]) {
    assert.deepEqual(reply.actions.slice().sort(),expected);
    assert(reply.entrypoints.some(line=>line.startsWith('sync primary ')));
  }
  run(['primary'],auth,true);
  const before=sha(ledger);
  const cards=['credit','debit'].map(accountType=>({
    module:'accounts',action:'create',id:'fixture-'+accountType,data:{
      name:accountType==='credit'?'Chase Sapphire Preferred':'Demo Debit',accountType,
      openingDate:'2024-01-01',openingBalanceKnown:true,
      ...(accountType==='credit'?{openingBalanceCents:300000,creditLimitCents:300000}:{openingBalanceCents:100000}),
    },
  }));
  const create=prepare('luna-cards',cards);
  assert.equal(query('accounts').total,0);
  run(['commit'],{...create,baseRevision:'2'.repeat(64)},true);
  run(['commit'],{...create,planDigest:'4'.repeat(64)},true);
  run(['commit'],{...create,expectedUserId:'wrong-profile'},true);
  run(['commit','--user',userId],{...create,expectedUserId:'wrong-profile'},true);
  run(['query'],{query:{module:'accounts'}},true);
  assert.equal(sha(ledger),before,'Preview, reads or rejected writes changed the ledger.');
  assert.equal(run(['commit'],create).applied,2);
  const wallet=query('walletCards').records;
  const chase=wallet.find(x=>x.accountId==='fixture-credit');
  assert.equal(chase.product,'sapphire');
  assert(chase.benefits.length && /Ultimate Rewards/.test(chase.rewardPlan));
  assert.equal(wallet.find(x=>x.accountId==='fixture-debit').cardType,'借记卡');
  const modules=Object.keys(capabilities.queryModules);
  assert(modules.length>=60);
  const unchanged=sha(ledger);
  for (const module of modules) {
    const extra=['walletOfferUsage','walletOfferReview'].includes(module)?{nodeId:chase.id}:{};
    const result=query(module,{...extra,limit:1});
    assert(Array.isArray(result.records) && result.records.length<=1,module);
    assert.equal(result.userId,userId);
  }
  assert(run(['read'],auth).reading);
  assert.equal(sha(ledger),unchanged);
  console.log('PASS credit and debit cards, product benefits and all advertised queries:',modules.length);

  const meal={module:'transactions',action:'create',id:'luna-meal',data:{
    type:'expense',amount:41.69,category:'food',date:'2026-03-09',assetAccountId:'fixture-credit',description:'Example Cafe',
  }};
  const spend=prepare('meal-retry',[meal]);
  const replies=await Promise.all(Array.from({length:8},()=>concurrent(spend)));
  assert.deepEqual(replies.map(r=>r.applied).sort(),[0,0,0,0,0,0,0,1]);
  const receipt=run(['result'],{...auth,batchId:'meal-retry'});
  assert.equal(receipt.batch.targets[0].id,meal.id);
  const conflict={version:1,batchId:'meal-retry',operations:[{...meal,data:{...meal.data,amount:50}}]};
  run(['commit'],{...spend,raw:conflict},true);
  assert.equal(query('transactions').total,1);
  assert.equal(query('accounts',{id:'fixture-credit'}).records[0].debtCents,4169);
  assert.equal(query('accounts',{id:'fixture-debit'}).records[0].balanceCents,100000);
  const snapshot=run(['backup','before']);
  run(['backup','before'],{},true);
  for (const bad of ['../outside','..\\outside','con','NUL',path.join(temp,'outside')]) {
    run(['backup',bad],{},true);
    run(['restore','before',bad],{},true);
    run(['status','--copy',bad],{},true);
  }
  const undo={batchId:'meal-retry',reason:'Synthetic test'};
  const {baseRevision,planDigest}=run(['undo-preview'],{...auth,undo});
  const approval={...auth,undo,baseRevision,planDigest};
  assert.equal(run(['undo-commit'],approval).undone,true);
  assert.equal(run(['undo-commit'],approval).skipped,1);
  run(['commit'],spend,true);
  assert.equal(query('transactions').total,0);
  assert.equal(run(['restore','before','copy']).sha256,snapshot.sha256);
  run(['restore','before','copy'],{},true);
  run(['commit','--copy','copy'],spend,true);
  assert.equal(query('transactions',{},['--copy','copy']).total,1);
  assert.equal(query('transactions').total,0);
  console.log('PASS eight concurrent writers, duplicate and conflict handling, undo replay and isolated recovery');

  const points=prepare('hotel-account',[{module:'pointAccounts',action:'create',data:{code:'hyatt',points:1200,date:localDate}}]);
  const membership=run(['commit'],points).targets[0].id;
  const redeem={module:'pointRedemptions',action:'create',data:{
    date:localDate,accountId:membership,points:250,expectedPoints:1200,ownerConfirmed:true,
  }};
  const deduction=prepare('hotel-redemption',[redeem]);
  assert.equal(run(['commit'],deduction).applied,1);
  assert.equal(run(['commit'],deduction).applied,0);
  assert.equal(query('pointAccounts',{id:membership}).records[0].points,950);
  assert.equal(query('pointRedemptions',{accountId:membership}).records[0].delta,-250);
  assert.equal(query('transactions').total,0);
  console.log('PASS hotel points debit, retry and independent cash ledger');

  // Only corrupt our disposable fixture. Both operations must fail without self-resetting.
  fs.appendFileSync(path.join(home,'snapshots','before.sqlite'),'tampered');
  run(['restore','before','tampered'],{},true);
  assert(!fs.existsSync(path.join(home,'restored','tampered.sqlite')));
  const db=new DatabaseSync(ledger);
  try { db.exec("UPDATE kv SET v='[]' WHERE k='chronos_users'"); } finally { db.close(); }
  const damaged=sha(ledger);
  run(['status'],{},true);
  run(['init'],{},true);
  assert.equal(sha(ledger),damaged);
  console.log('PASS checksums, damaged ledger preservation. CLI invocations:',calls);
}
const temp=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'luna-core-'));
test(temp).catch(error=>{console.error(error);process.exitCode=1;})
  .finally(()=>fs.rmSync(temp,{recursive:true,force:true,maxRetries:3}));
