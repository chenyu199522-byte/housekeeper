'use strict';
// Run beside a built luna.cjs. Every command uses a fresh process and a disposable profile.
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const assert=require('node:assert/strict');
const {spawnSync}=require('node:child_process');
const {randomUUID}=require('node:crypto');

function test(home) {
  const env={LUNA_HOME:home,USERPROFILE:home,HOME:home,TEMP:home,TMP:home,TMPDIR:home,TZ:'UTC'};
  for(const k of ['PATH','SystemRoot','WINDIR','LANG'])if(process.env[k])env[k]=process.env[k];
  const db=()=>fs.readFileSync(path.join(home,'ledger.sqlite'));
  let calls=0;
  function run(args,data,fail=false) {
    const before=(fail||args[1]?.endsWith('preview'))&&db();
    const r=spawnSync(process.execPath,['--no-warnings','luna.cjs',...args],{
      cwd:__dirname,env,encoding:'utf8',input:data?JSON.stringify(data):'',windowsHide:true,timeout:30000,
    });
    if(r.error)throw r.error;
    calls++;
    assert(!(r.stderr+r.stdout).includes('DO_NOT_ECHO'),'Unexpected credential in response');
    assert.equal(r.status,fail?1:0,'Call '+calls+' '+args.slice(0,2).join(' ')+' '+r.stderr.slice(0,300));
    const result=JSON.parse(fail?r.stderr:r.stdout);
    assert.equal(result.ok,!fail);
    if(before)assert(before.equals(db()),'Preview or rejection changed the ledger');
    return result;
  }
  const user=['--user',run(['init']).userId];
  run(['account','register',...user],{account:'plaid-qa',password:randomUUID()});
  const local=run(['action','account','--name','Demo card','--type','credit','--limit','1000',
    '--balance','1000','--date','2024-01-01','--source','card',...user,'--apply']).targets[0].id;
  const account_id='card-01';
  const target=[...user,'--account',local];
  const bank=op=>['bank',op,...target,'--source-account',account_id];
  const status=()=>run(['bank','status',...target]);
  const ledger=()=>run(['query',...user],{query:{module:'transactions'}}).records;
  const proof=plan=>[...bank('commit'),'--revision',plan.baseRevision,'--digest',plan.planDigest];
  function submit(data) {
    const plan=run(bank('preview'),data);
    assert.equal(plan.applied,0);
    const done=run(proof(plan),data);
    assert.equal(done.applied,1);
    assert.equal(done.backup?.ok,true);
    assert.deepEqual(done.summary,plan.summary);
    const replay=run(proof(plan),data);
    assert.equal(replay.alreadyApplied,true);
    assert.equal(replay.applied,0);
    assert.equal(replay.ledgerAdded,0);
    return done;
  }

  // Plaid response bodies, without Finances-specific aliases, scope or timestamps.
  const accounts=[
    {account_id,name:'Demo card',type:'credit',subtype:'credit card',mask:'0007',
      balances:{available:1000,current:0,limit:1000,iso_currency_code:'USD'}},
    {account_id:'other-02',name:'Checking',type:'depository',subtype:'checking',mask:'0008',
      balances:{available:700,current:700,limit:null,iso_currency_code:'USD'}},
  ];
  const hold={account_id,transaction_id:'hold-1',pending_transaction_id:null,pending:true,date:'2025-03-04',
    amount:8.25,iso_currency_code:'USD',name:'Demo Cafe',merchant_name:'Demo Cafe',
    personal_finance_category:{primary:'FOOD_AND_DRINK',detailed:'FOOD_AND_DRINK_RESTAURANTS',confidence_level:'HIGH'}};
  const holds=[hold,{...hold,transaction_id:'hold-2'}];
  const transactions=[...holds,{...hold,transaction_id:'unselected',account_id:'other-02',amount:100}];
  const get={accounts,transactions,total_transactions:transactions.length,request_id:'req-1',
    item:{item_id:'item-1',institution_id:'ins_1',institution_name:'Example Bank'}};
  const sync=(n,changes)=>({accounts,added:[],modified:[],removed:[],next_cursor:'cursor-'+n,
    request_id:'req-'+n,transactions_update_status:'HISTORICAL_UPDATE_COMPLETE',has_more:false,...changes});
  const posted=holds.map((row,i)=>({...row,transaction_id:'posted-'+(i+1),pending_transaction_id:row.transaction_id,
    pending:false,date:'2025-03-05',authorized_date:row.date}));
  const removal=({account_id,transaction_id})=>({account_id,transaction_id});
  const settle=sync(2,{added:posted,removed:holds.map(removal)});
  for(const invalid of [
    {...get,total_transactions:4},
    {...get,transactions:[...holds,{...transactions[2],iso_currency_code:'EUR'}]},
    {...get,transactions:[hold,hold,transactions[2]]},
    {...get,item:{...get.item,access_token:'DO_NOT_ECHO'}},
    {...get,secret:'DO_NOT_ECHO'},
    {...get,source:{name:'Finances'}},
    {...get,transactions:[{...hold,amount:2.345}],total_transactions:1},
    {...settle,has_more:true},
    {...settle,modified:[posted[0]]},
  ])run(bank('preview'),invalid,true);
  const check=run(bank('preview'),get);
  run(proof(check),{...get,transactions:[{...hold,amount:9},...transactions.slice(1)]},true);
  assert.equal(status().records.length,0);
  const pending=submit(get);
  assert.equal(pending.ledgerAdded,0);
  assert.equal(pending.changes.source.excluded,1);
  assert.equal(pending.summary.pending,2);
  assert.equal(pending.summary.pendingExpenseCents,1650);
  assert.equal(ledger().length,0);
  assert.equal(run(bank('preview'),sync('empty',{accounts:[]})).noChanges,true);
  run(bank('preview'),{...get,item:{item_id:'other-item'}},true);

  const done=submit(settle);
  assert.equal(done.ledgerAdded,2);
  assert.equal(done.summary.pending,0);
  assert.equal(done.summary.replaced,2);
  assert.equal(done.summary.linkedExpenseCents,1650);
  const ids=ledger().map(t=>t.id).sort();
  assert.equal(ids.length,2);
  assert.notEqual(ids[0],ids[1]);
  const read=()=>Object.fromEntries(status().records.map(r=>[r.sourceId,r]));
  const saved=read();
  assert.equal(Object.keys(saved).length,4);
  for(const p of posted) {
    assert.equal(saved[p.pending_transaction_id].state,'replaced');
    assert.equal(saved[p.transaction_id].ledgerAmountCents,825);
    assert.equal(saved[p.transaction_id].pendingId,p.pending_transaction_id);
  }
  // A fresh GET has a different receipt but carries the same two bank identities.
  assert.equal(submit({...get,request_id:'req-3',transactions:posted,total_transactions:2}).ledgerAdded,0);
  assert.deepEqual(ledger().map(t=>t.id).sort(),ids);
  assert.equal(submit(sync(4,{modified:[{...posted[0],amount:9}]})).ledgerAdded,0);
  assert.equal(read()['posted-1'].state,'review');
  assert.equal(read()['posted-1'].proposedCents,900);
  assert.equal(submit(sync(5,{removed:[removal(posted[1])]})).ledgerAdded,0);
  const reviewed=read();
  for(const p of posted) {
    const r=reviewed[p.transaction_id];
    assert.equal(r.state,'review');
    assert.equal(r.ledgerId,saved[p.transaction_id].ledgerId);
    assert.equal(r.ledgerAmountCents,825);
  }
  assert.deepEqual(ledger().map(t=>t.id).sort(),ids);
  const overlap=submit({...get,request_id:'repeat',transactions:posted,total_transactions:2});
  assert.equal(overlap.ledgerAdded,0);
  assert.equal(read()['posted-1'].proposedCents,900);
  assert.equal(read()['posted-2'].plaidChange,'removed');
  run(bank('review-preview'),{requestId:'no-relink',action:'apply',sourceId:'posted-2',
    reason:'stale evidence',category:'food',projectId:'project:personal'},true);
  const direct={...posted[0],transaction_id:'new-posting',pending_transaction_id:null,date:'2025-04-02',amount:2.17};
  const directGet={...get,transactions:[direct],total_transactions:1,request_id:'req-6'};
  const imported=submit(directGet);
  assert.equal(imported.changes.source.format,'plaid-get');
  assert.equal(imported.changes.source.balancesImported,false);
  assert.equal(read()['new-posting'].reviewCause,'unclassified');
  const rule={requestId:'choose-rule',sourceCategory:'food_and_drink_restaurants',direction:'outflow',
    category:'food',projectId:'project:personal'};
  const rulePlan=run(bank('rules-preview'),rule);
  run([...bank('rules-commit'),'--revision',rulePlan.baseRevision,'--digest',rulePlan.planDigest],rule);
  const later={...direct,transaction_id:'later',amount:4.38};
  assert.equal(submit({...directGet,transactions:[later],request_id:'req-7'}).ledgerAdded,1);
  assert.equal(read().later.ledgerAmountCents,438);
  const credit={...direct,transaction_id:'inflow',amount:-12.05,personal_finance_category:{
    primary:'TRANSFER_IN',detailed:'TRANSFER_IN_ACCOUNT_TRANSFER',confidence_level:'HIGH'}};
  assert.equal(submit(sync(8,{added:[credit]})).ledgerAdded,0);
  assert.equal(read().inflow.direction,'inflow');
  assert.equal(read().inflow.kind,'transfer');
  assert.equal(submit(sync(9,{accounts:[],removed:[{transaction_id:'later'}]})).ledgerAdded,0);
  assert.equal(read().later.plaidChange,'removed');
  assert.equal(ledger().length,3);
  assert.equal(status().fetchPlan.lastCompleteDate??null,null);
  console.log(JSON.stringify({ok:true,isolated:true,calls,distinctPostings:2,replayAdded:0,reviewed:2,directGetCents:438}));
}

const parent=fs.realpathSync.native(os.tmpdir());
const directory=fs.mkdtempSync(path.join(parent,'luna-plaid-'));
try{test(directory);}
finally{
  assert.equal(path.dirname(directory),parent);
  assert(/^luna-plaid-[a-zA-Z0-9]{6}$/.test(path.basename(directory)));
  fs.rmSync(directory,{recursive:true,force:true});
}
