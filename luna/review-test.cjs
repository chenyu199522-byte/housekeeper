'use strict';
// Synthetic ledger only. All operations go through the same packaged CLI as the user.
const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const {randomUUID}=require('node:crypto');
const assert=require('node:assert/strict');
const {spawnSync}=require('node:child_process');
const {DatabaseSync}=require('node:sqlite');

function test(home){
  const env={TZ:'UTC',LUNA_HOME:home,USERPROFILE:home,HOME:home,TEMP:home,TMP:home,TMPDIR:home};
  for(const k of ['PATH','SystemRoot','WINDIR','LANG'])if(process.env[k])env[k]=process.env[k];
  let calls=0;
  const file=path.join(home,'ledger.sqlite');
  const run=(args,body,fail=false,profile=home)=>{
    const dbPath=path.join(profile,'ledger.sqlite');
    const before=fail&&fs.readFileSync(dbPath);
    const r=spawnSync(process.execPath,['--no-warnings','luna.cjs',...args],{
      cwd:__dirname,encoding:'utf8',input:body?JSON.stringify(body):'',env:{...env,LUNA_HOME:profile},windowsHide:true,timeout:30000,
    });
    if(r.error)throw r.error;
    assert.equal(r.status,fail?1:0,'Call '+ ++calls+' '+args.slice(0,2).join(' ')+' '+r.stderr.slice(0,300));
    assert(!(r.stderr+r.stdout).includes('DO_NOT_ECHO'));
    const result=JSON.parse(fail?r.stderr:r.stdout);
    assert.equal(result.ok,!fail);
    if(fail)assert(before.equals(fs.readFileSync(dbPath)),'Rejected action changed primary ledger');
    return result;
  };
  const user=['--user',run(['init']).userId];
  run(['account','register',...user],{account:'sample-user',password:randomUUID()});
  const add=(src,args)=>run(['action',...args,'--source',src,...user,'--apply']).targets[0].id;
  const account=add('credit',['account','--name','Demo Card','--type','credit','--limit','1000','--balance','1000','--date','2024-01-01']);
  const other=add('other',['account','--name','Other Card','--type','credit','--limit','1000','--balance','1000','--date','2024-01-01']);
  const profile=()=>{
    const db=new DatabaseSync(file,{readOnly:true});
    try{return JSON.parse(db.prepare("SELECT v FROM kv WHERE k='chronos_users'").get().v).find(u=>u.id===user[1]);}
    finally{db.close();}
  };
  const transactions=()=>run(['query',...user],{query:{module:'transactions'}}).records;
  const feed='feed-1';
  const source={account_id:feed,type:'credit',institution_name:'Example Bank',name:'Credit',mask:'0007'};
  const args=(op,id=account,sid=feed)=>['bank',op,...user,'--account',id,'--source-account',sid];
  const status=(...extra)=>run(['bank','status',...user,'--account',account,...extra]);
  const proof=p=>['--revision',p.baseRevision,'--digest',p.planDigest];
  const batch=(hour,rows,accounts=[source])=>({
    export_schema_version:'1.0',fetched_at:'2025-04-01T'+String(hour).padStart(2,'0')+':00:00Z',
    source:{name:'Finances',dataset:'transactions',coverage:{is_complete_for_query:true}},
    scope:{start_date:'2025-03-01',end_date:'2025-03-31',filter_field:'date',inclusive:true,returned_rows:rows.length,has_more:false},
    accounts,transactions:rows,
  });
  const preview=(data,mode='',id=account,sid=feed)=>{
    const before=fs.readFileSync(file);
    const plan=run(args(mode+'preview',id,sid),data);
    assert.equal(plan.applied,0);
    assert(before.equals(fs.readFileSync(file)));
    return plan;
  };
  const commit=(data,mode='',id=account,sid=feed)=>{
    const plan=preview(data,mode,id,sid);
    const argv=[...args(mode+'commit',id,sid),...proof(plan)];
    const done=run(argv,data);
    assert.equal(done.applied,1);
    assert.equal(done.persisted,true);
    assert.equal(done.backup?.ok,true);
    assert.deepEqual(done.summary,plan.summary);
    assert.deepEqual(done.changes,plan.changes);
    const replayed=run(argv,data);
    assert.equal(replayed.applied,0);
    assert.equal(replayed.ledgerAdded,0);
    assert.equal(replayed.ledgerUpdated,0);
    assert.equal(replayed.alreadyApplied,true);
    assert.deepEqual(replayed.summary,done.summary);
    return done;
  };
  const hold={account_id:feed,transaction_id:'hold',date:'2025-03-05',amount:41.69,iso_currency_code:'USD',
    pending:true,merchant_name:'Example Cafe',name:'Example Cafe',personal_finance_category_primary:'dining_drinks',
    personal_finance_category_detailed:'dining_drinks_restaurants',personal_finance_category_confidence_level:'HIGH',
    private_data:'DO_NOT_ECHO'};
  const settled={...hold,transaction_id:'posted',pending_transaction_id:'hold',pending:false,posted_datetime:'2025-03-06T10:00:00Z'};

  const raw={...settled,pending_transaction_id:undefined,personal_finance_category_primary:'other',
    personal_finance_category_detailed:'other',transaction_id:'buy',amount:12};
  const rows=[raw,...['cycle','credit','blank','repay','duplicate','next','same'].map((transaction_id,i)=>({...raw,transaction_id,amount:[14,-15,16,17,12,18,18][i],
    ...(i===0?{personal_finance_category_primary:'transfers'}:i===2?{name:'',merchant_name:''}:i===3?{name:'Card repayment'}:{})})),hold];
  const imported=commit(batch(1,rows));
  const find=(id,p=status())=>p.records.find(x=>x.sourceId===id);
  const buy={action:'apply',sourceId:'buy',confirmedKind:'expense',category:'food',projectId:'project:personal',
    reason:'Owner confirmed cafe receipt',evidenceDigest:find('buy').evidenceDigest};
  const cycle={action:'ignore',sourceId:'cycle',confirmedCycle:true,reason:'Owner confirmed funds cycle, other end unknown',evidenceDigest:find('cycle').evidenceDigest};
  const data={requestId:'review-1',decisions:[buy,cycle]};
  assert.equal(imported.summary.pendingExpenseCents,4169);
  const reject=(...decisions)=>run(args('review-preview'),{...data,decisions},true);
  const at=sourceId=>({...buy,sourceId,evidenceDigest:find(sourceId,imported).evidenceDigest});
  const old=preview(data,'review-');
  run(args('review-preview',other),data,true);
  for(const id of ['blank','credit','hold','repay'])reject(cycle,at(id));
  reject({...buy,confirmedKind:'income'});
  reject({...buy,evidenceDigest:'wrong'});
  reject({...cycle,confirmedCycle:false});
  reject(buy,buy);
  reject(at('next'),at('same'));
  const posted=commit(batch(2,[settled]));
  assert.equal(posted.summary.pendingExpenseCents,0);
  assert.equal(posted.changes.settlement.pendingReplaced,1);
  assert.equal(posted.summary.linkedExpenseCents,4169);
  assert.equal(find('hold',posted).state,'replaced');
  assert.equal(find('posted',posted).pendingId,'hold');
  run([...args('review-commit'),...proof(old)],data,true);
  const result=commit(data,'review-');
  assert.equal(result.ledgerAdded,1);
  const read=status();
  assert.equal(find('cycle',read).state,'ignored');
  assert.equal(find('cycle',read).resolution.reason,cycle.reason);
  assert.equal(find('cycle',read).ledgerId,undefined);
  assert.equal(find('buy',read).kind,'unknown');
  assert.equal(find('buy',read).confirmedKind,'expense');
  assert.equal(find('buy',read).resolution.reason,buy.reason);
  assert.equal(read.summary.linkedExpenseCents,5369);
  assert.equal(transactions().length,2);
  run(args('review-preview'),{...data,decisions:[cycle]},true);
  run(args('review-preview'),{...at('duplicate'),requestId:'dup'},true);
  const again=commit(batch(3,[raw,rows[1],settled]));
  assert.equal(again.ledgerAdded,0);
  assert.equal(find('cycle',again).state,'ignored');
  assert.equal(find('buy',again).state,'applied');
  assert.equal(again.changes.settlement.pendingReplaced,0);
  assert.equal(transactions().length,2);

  // R2. Five posted high-value purchases at one merchant, with a sixth
  // unconfirmed item that must not inherit any of their decisions.
  const stores=Array.from({length:6},(_,i)=>({...raw,transaction_id:'store-'+i,amount:5000+Math.floor(i/2),
    name:'Example Superstore #9',merchant_name:'Example Superstore',
    personal_finance_category_primary:'shopping',personal_finance_category_detailed:'shopping_superstores'}));
  const flags=[{risk_hold:true},{refund_of_transaction_id:'other-purchase'},{reversal_of_transaction_id:'other-purchase'},
    {name:'Refund at Store'},{is_disputed:true},{},{amount:-9,refund_of_transaction_id:'risk-5'},
    {amount:41.69},{pending:true,posted_datetime:undefined},{is_fraud:true}];
  const evidence=commit(batch(4,[...stores,...flags.map((extra,i)=>({...stores[0],
    transaction_id:'risk-'+i,amount:6000+i,...extra}))]));
  const before=profile();
  const rowsBefore=transactions();
  const exclude=sourceId=>({action:'ignore',confirmedCycle:true,sourceId,
    evidenceDigest:find(sourceId,evidence).evidenceDigest,reason:'Owner confirmed funds cycle '+sourceId});
  const decisions=stores.slice(0,5).map(t=>{
    const row=find(t.transaction_id,evidence);
    assert.equal(row.kind,'expense');
    assert.equal(row.direction,'outflow');
    assert.equal(row.state,'review');
    assert.equal(row.reviewCause,'unclassified');
    assert.equal(row.sourceCategory,'shopping_superstores');
    assert.equal(row.amountCents,t.amount*100);
    return exclude(t.transaction_id);
  });
  const r2={requestId:'review-2',decisions};
  assert.notEqual(decisions[0].evidenceDigest,decisions[1].evidenceDigest);
  const deny=item=>run(args('review-preview'),{...r2,decisions:[decisions[0],item]},true);
  for(const id of ['posted','buy','cycle',...flags.map((_,i)=>'risk-'+i)])deny(exclude(id));
  deny({...decisions[1],confirmedCycle:false});
  deny({...decisions[1],evidenceDigest:decisions[0].evidenceDigest});
  deny({...decisions[1],counterpartKey:'other'});
  run(args('review-preview',other),r2,true);
  const done=commit(r2,'review-');
  assert.equal(done.ledgerAdded,0);
  assert.equal(done.ledgerUpdated,0);
  assert.equal(done.changes.counts.ignored,5);
  assert.equal(done.changes.counts.transferred,0);
  const verified=status();
  assert.equal(verified.summary.review,evidence.summary.review-5);
  assert.equal(verified.summary.netExpenseCents,5369);
  assert.equal(find('store-5',verified).state,'review');
  for(const d of decisions){
    const row=find(d.sourceId,verified);
    assert.equal(row.kind,'expense');
    assert.equal(row.state,'ignored');
    assert.equal(row.ledgerId,undefined);
    assert.equal(row.confirmedKind,undefined);
    assert.equal(row.evidenceDigest,d.evidenceDigest);
    assert.deepEqual(row.resolution,{action:'ignore',reason:d.reason});
  }
  const after=profile();
  assert.deepEqual(after.financeAccountTransfers,before.financeAccountTransfers);
  assert.deepEqual(after.bankImport.rules,before.bankImport.rules);
  const originals=after.bankImport.records.map(r=>r.source.raw);
  for(const t of [hold,settled,...stores])assert.deepEqual(originals.find(v=>v.transaction_id===t.transaction_id),
    JSON.parse(JSON.stringify(t)));
  const replay=commit(batch(5,stores));
  assert.equal(replay.ledgerAdded,0);
  for(const d of decisions)assert.equal(find(d.sourceId,replay).state,'ignored');
  assert.equal(find('store-5',replay).state,'review');
  run(args('review-preview'),{...r2,decisions:decisions.slice(0,4)},true);
  assert.deepEqual(transactions(),rowsBefore);
  // Individually authorized corrections. Every commit above and below is a
  // separate CLI process with a real backup, readback and a zero-write replay.
  const correction=(action,sourceId,requestId,extra={})=>({
    action,sourceId,requestId,evidenceDigest:find(sourceId,replay).evidenceDigest,
    reason:'Verified owner correction '+requestId,...extra,
  });
  const keep=find('buy',replay);
  const mark=correction('mark-duplicate','duplicate','exclude-open',{
    counterpartSourceId:'buy',counterpartEvidenceDigest:keep.evidenceDigest});
  const undo=correction('undo-duplicate','duplicate','restore-open');
  const distinct=correction('confirm-distinct','duplicate','independent',{
    confirmedKind:'expense',category:'food',projectId:'project:personal'});
  const fail=data=>run(args('review-preview'),data,true);
  fail({...mark,counterpartEvidenceDigest:mark.evidenceDigest});
  fail({...mark,transactionId:keep.ledgerId});
  fail({...mark,counterpartSourceId:'posted',counterpartEvidenceDigest:find('posted',replay).evidenceDigest});
  fail({...distinct,confirmedKind:'income'});
  fail({...distinct,evidenceDigest:keep.evidenceDigest});
  fail({...distinct,amountCents:1200});
  for(const sourceId of ['risk-0','risk-5','risk-8','blank','repay','cycle'])
    fail({...distinct,sourceId,evidenceDigest:find(sourceId,replay).evidenceDigest});
  const {requestId,...item}=distinct;
  fail({requestId,decisions:[item]});
  run(args('review-preview',other),distinct,true);
  assert.equal(find('duplicate',commit(mark,'review-')).state,'ignored');
  assert.equal(find('duplicate',commit(undo,'review-')).state,'review');
  const independent=commit(distinct,'review-'),second=find('duplicate',independent);
  assert.equal(independent.ledgerAdded,1);
  assert.equal(independent.summary.linkedExpenseCents,6569);
  assert(second.ledgerId&&second.ledgerId!==keep.ledgerId);
  const excluded=commit({...mark,requestId:'exclude-applied'},'review-');
  assert.equal(excluded.summary.linkedExpenseCents,5369);
  assert.equal(find('duplicate',excluded).ledgerId,undefined);
  assert.equal(find('buy',excluded).ledgerId,keep.ledgerId);
  const restored=commit({...undo,requestId:'restore-applied'},'review-');
  assert.equal(find('duplicate',restored).ledgerId,second.ledgerId);
  assert.equal(restored.summary.linkedExpenseCents,6569);
  const edit=correction('edit-bank-entry','buy','correct-date',{
    businessDate:'2025-03-04',description:'Owner label',category:'other',projectId:'project:personal'});
  for(const invalid of [{businessDate:'2025-02-29'},{description:'x'.repeat(121)},{postedDate:'2025-03-04'},
    {transactionId:second.ledgerId},{evidenceDigest:second.evidenceDigest}])fail({...edit,...invalid});
  const edited=commit(edit,'review-');
  assert.equal(edited.ledgerAdded,0);
  assert.equal(edited.ledgerUpdated,1);
  const final=status(),corrected=find('buy',final);
  assert.equal(corrected.ledgerId,keep.ledgerId);
  assert.equal(corrected.ledgerDate,edit.businessDate);
  assert.equal(corrected.ledgerDescription,edit.description);
  assert.equal(corrected.category,edit.category);
  for(const key of ['amountCents','date','postedDate','description','ledgerPostedDate','evidenceDigest'])
    assert.equal(corrected[key],keep[key]);
  assert.equal(final.fetchPlan.windowDays,7);
  assert.equal(final.fetchPlan.timeZone,'America/Los_Angeles');
  assert.equal(final.fetchPlan.lastCompleteDate,'2025-03-31');
  const overlap=commit(batch(6,[raw,rows[5]]));
  assert.equal(overlap.ledgerAdded,0);
  assert.equal(find('buy',overlap).ledgerDate,edit.businessDate);
  assert.equal(find('duplicate',overlap).ledgerId,second.ledgerId);
  assert.equal(transactions().length,3);
  const saved=profile().bankImport.records;
  assert.equal(saved.find(r=>r.source.id==='buy').receiptChanges.at(-1).requestId,edited.receiptId);
  assert.equal(saved.find(r=>r.source.id==='duplicate').duplicateHistory.at(-1).requestId,restored.receiptId);
  const adjust=correction('edit-bank-entry','buy','personal-adjustment',{
    ledgerType:'income',ledgerCents:1305,category:'other',projectId:'project:personal'});
  const undoAdjustment=correction('undo-bank-edit','buy','undo-adjustment');
  for(const invalid of [{ledgerCents:0},{ledgerCents:-990},{ledgerCents:1.5},{ledgerCents:'125'},
    {ledgerType:'other'},{category:undefined},{projectId:undefined}])fail({...adjust,...invalid});
  fail({...undoAdjustment,transactionId:keep.ledgerId});
  const adjusted=find('buy',commit(adjust,'review-'));
  assert.equal(adjusted.ledgerId,keep.ledgerId);
  assert.equal(adjusted.ledgerType,'income');
  assert.equal(adjusted.ledgerAmountCents,1305);
  for(const key of ['amountCents','direction','date','postedDate','description','ledgerPostedDate','evidenceDigest'])
    assert.equal(adjusted[key],keep[key]);
  const reimport=commit(batch(7,[raw,rows[5]]));
  assert.equal(reimport.ledgerAdded,0);
  assert.equal(find('buy',reimport).ledgerAmountCents,1305);
  assert.equal(find('buy',reimport).ledgerType,'income');
  const original=find('buy',commit(undoAdjustment,'review-'));
  for(const key of ['ledgerId','ledgerDate','ledgerType','ledgerAmountCents','category','ledgerDescription','evidenceDigest'])
    assert.equal(original[key],corrected[key]);
  assert.equal(profile().bankImport.records.find(r=>r.source.id==='buy').receiptChanges.at(-1).action,'undo-bank-edit');
  assert.equal(transactions().length,3);
  console.log({ok:true,calls,added:2,ignored:6,expenseCycles:5,replay:0,posted:4169,corrections:8});
}
const parent=fs.realpathSync.native(os.tmpdir());
const directory=fs.mkdtempSync(path.join(parent,'luna-file-'));
try{test(directory);}
finally{
  assert.equal(path.dirname(directory),parent);
  assert(/^luna-file-[a-zA-Z0-9]{6}$/.test(path.basename(directory)));
  fs.rmSync(directory,{recursive:true,force:true});
}
