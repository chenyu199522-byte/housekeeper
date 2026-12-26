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
  const debit=add('cash',['account','--name','Checking','--type','debit','--balance','1000','--date','2024-01-01']);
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
    const replayed=run(argv,data);
    assert.equal(replayed.applied,0);
    assert.equal(replayed.alreadyApplied,true);
    return done;
  };
  const hold={account_id:feed,transaction_id:'hold',date:'2025-03-05',amount:41.69,iso_currency_code:'USD',
    pending:true,merchant_name:'Example Cafe',name:'Example Cafe',personal_finance_category_primary:'dining_drinks',
    personal_finance_category_detailed:'dining_drinks_restaurants',personal_finance_category_confidence_level:'HIGH',
    private_data:'DO_NOT_ECHO'};
  const settled={...hold,transaction_id:'posted',pending_transaction_id:'hold',pending:false,posted_datetime:'2025-03-06T10:00:00Z'};
  const first=batch(1,[hold]);
  const plan=preview(first);
  assert.equal(plan.summary.pending,1);
  run(['bank','preview','--user',randomUUID(),'--account',account,'--source-account',feed],first,true);
  run(args('preview',debit),first,true);
  run(args('preview',account,'wrong-feed'),first,true);
  run([...args('preview'),'--apply'],first,true);
  run(args('commit'),first,true);
  run(args('preview'),{...first,testOnly:true},true);
  run(args('preview'),{...first,apiKey:'DO_NOT_ECHO'},true);
  run(args('preview'),batch(1,[hold,{...settled,amount:0.001}]),true);
  run(args('preview'),batch(1,[hold,hold]),true);
  run(args('preview'),batch(1,[{...hold,transaction_id:'hold '}]),true);
  run(args('preview',debit),batch(1,[hold],[{...source,type:'cash'}]),true);
  run([...args('commit',other),...proof(plan)],first,true);
  run([...args('commit'),...proof(plan)],batch(1,[{...hold,amount:35}]),true);
  add('cash-2',['account','--name','Second checking','--type','debit','--balance','10','--date','2024-01-01']);
  run([...args('commit'),...proof(plan)],first,true);
  assert.equal(status().records.length,0);
  // Inject a failure during the final readback snapshot of this synthetic DB.
  // The attempted account binding and evidence write must both roll back.
  const faultPlan=preview(first);
  const exec=sql=>{
    const db=new DatabaseSync(file);
    try{db.exec(sql);}finally{db.close();}
  };
  exec("CREATE TRIGGER bank_fault BEFORE INSERT ON audit WHEN NEW.name='latest' BEGIN SELECT RAISE(ABORT,'simulated snapshot failure'); END");
  const failed=run([...args('commit'),...proof(faultPlan)],first,true);
  assert.match(failed.error,/simulated snapshot failure/);
  exec('DROP TRIGGER bank_fault');
  assert.equal(status().bindings.length,0);
  assert.equal(status().records.length,0);
  assert.equal(commit(first).ledgerAdded,0);
  assert.equal(status().summary.pendingExpenseCents,4169);
  assert.equal(transactions().length,0);
  run(args('preview',other),batch(2,[settled]),true);
  run(args('preview'),batch(2,[settled],[{...source,mask:'9000'}]),true);
  const posted=commit(batch(2,[settled]));
  assert.equal(posted.changes.settlement.pendingReplaced,1);
  assert.equal(posted.ledgerAdded,1);
  assert.deepEqual([posted.summary.pending,posted.summary.replaced,posted.summary.linkedExpenseCents],[0,1,4169]);
  assert.equal(transactions().length,1);
  assert.equal(commit(batch(3,[settled])).ledgerAdded,0);
  run(args('preview'),batch(1,[{...hold,amount:42}]),true);
  const refund={...settled,amount:-8.25,transaction_id:'refund',pending_transaction_id:undefined,refund_of_transaction_id:'posted',name:'Example Cafe refund'};
  const refunded=commit(batch(4,[refund]));
  assert.deepEqual([refunded.summary.refundCount,refunded.summary.confirmedRefundCents,refunded.summary.netExpenseCents],[1,825,3344]);
  assert.equal(commit(batch(5,[refund])).summary.netExpenseCents,3344);
  assert.equal(transactions().length,1);
  run(['backup','bank',...user]);
  run(['restore','bank','check',...user]);
  assert.deepEqual(status('--copy','check').summary,refunded.summary);
  run([...args('preview'),'--copy','check'],first,true);
  const correct={requestId:'fix-1',action:'correct-expense-category',sourceId:'posted',category:'other',
    projectId:'project:personal',reason:'Owner confirmed a different category'};
  commit(correct,'review-');
  assert.equal(transactions()[0].category,'other');
  run(args('review-preview'),{...correct,category:'food'},true);
  commit({requestId:'undo-1',action:'undo-expense-correction',sourceId:'posted',reason:'Return to original category'},'review-');
  assert.equal(transactions()[0].category,'food');
  const local=add('local-spend',['expense','--account',account,'--date','2025-03-05','--description','午饭','--amount','18.20']);
  const h2={...hold,transaction_id:'hold2',amount:18.20};
  const p2={...settled,transaction_id:'posted2',pending_transaction_id:'hold2',amount:18.20};
  commit(batch(6,[h2]));
  assert.equal(commit(batch(7,[p2])).ledgerAdded,0);
  assert.equal(transactions().length,2);
  const link={requestId:'manual-1',sourceId:'posted2',action:'link',transactionId:local,reason:'Matched original receipt'};
  run(args('review-preview'),{...link,transactionId:'wrong'},true);
  const linked=commit(link,'review-');
  assert.equal(linked.records.find(r=>r.sourceId==='posted2').ledgerId,local);
  assert.equal(commit(batch(8,[p2])).ledgerAdded,0);
  assert.equal(transactions().length,2);
  const rule={requestId:'choose-rule',sourceCategory:hold.personal_finance_category_detailed,direction:'outflow',category:'food',projectId:'project:personal'};
  assert.equal(commit(rule,'rules-').rules.length,1);
  const p3={...settled,transaction_id:'posted3',amount:24,pending_transaction_id:undefined};
  const multiple=batch(9,[p3,{...p3,account_id:'second-source',amount:12}],[source,{...source,account_id:'second-source',type:'depository',mask:'6801'}]);
  const chosen=commit(multiple);
  assert.equal(chosen.changes.source.excluded,1);
  assert.equal(chosen.ledgerAdded,1);
  assert.equal(transactions().length,3);
  assert.equal(commit({...rule,category:undefined,projectId:undefined,remove:true,requestId:'unset-rule'},'rules-').rules.length,0);
  assert.equal(commit(multiple,'',debit,'second-source').ledgerAdded,0);
  const specify={requestId:'classify',action:'apply',sourceId:'posted3',category:'food',projectId:'project:personal',reason:'Original cafe receipt verified'};
  const classified=commit(specify,'review-',debit,'second-source');
  assert.equal(classified.ledgerAdded,1);
  assert.equal(transactions().length,4);
  const conflicted=commit(batch(10,[{...settled,amount:42.21}]));
  const conflict=conflicted.records.find(r=>r.sourceId==='posted');
  assert.equal(conflict.state,'review');
  assert.equal(conflict.ledgerAmountCents,4169);
  assert.equal(transactions().length,4);
  const sameId={...hold,transaction_id:'stable-id',amount:16.35,date:'2025-03-11'};
  commit(batch(11,[sameId]));
  const reused=commit(batch(12,[{...sameId,pending:false,posted_datetime:'2025-03-12T07:00:00Z'}]));
  assert.equal(reused.ledgerAdded,1);
  assert.equal(reused.records.filter(r=>r.sourceId==='stable-id').length,1);
  assert.equal(transactions().length,5);
  const incomeRule={...rule,requestId:'choose-inflow',direction:'inflow'};
  commit(incomeRule,'rules-');
  const ambiguousRefund={...refund,transaction_id:'conflict-refund',amount:-2.31,personal_finance_category_primary:'income'};
  run(args('preview'),batch(13,[ambiguousRefund]),true);
  assert.equal(transactions().length,5);
  commit({...incomeRule,requestId:'remove-inflow',category:undefined,projectId:undefined,remove:true},'rules-');
  for(const [index,type] of ['Checking','debit','savings'].entries()){
    const bank={...source,account_id:'feed-'+type,type,mask:'100'+index};
    const localId=add('local-'+type,['account','--name','Local '+type,'--type','debit','--balance','150','--date','2024-01-01']);
    const h={...hold,account_id:bank.account_id,amount:(723+index*100)/100,date:'2025-03-20'};
    const accepted=commit(batch(14,[h],[bank]),'',localId,bank.account_id);
    assert.equal(accepted.changes.source.type,'depository');
    assert.equal(accepted.changes.source.originalType,type);
    assert.equal(accepted.summary.pendingExpenseCents,723+index*100);
    if(type==='Checking'){
      run(args('preview',localId,bank.account_id),batch(15,[h],[{...bank,type:'savings'}]),true);
    }
    const p={...h,transaction_id:'new-posted',pending_transaction_id:h.transaction_id,
      pending:false,posted_datetime:'2025-03-21T10:00:00Z'};
    const final=commit(batch(16,[p],[bank]),'',localId,bank.account_id);
    assert.equal(final.summary.linkedExpenseCents,723+index*100);
    assert.equal(final.ledgerAdded,1);
  }
  run(['account','logout',...user]);
  run(['bank','status',...user],undefined,true);
  run(args('preview'),first,true);
  const singleCalls=calls;

  // Three new local profiles share an isolated finance replica. Each scenario
  // starts with a different empty directory, account, key and sync history.
  function paired(label){
    const group=path.join(home,label),folder=path.join(group,'share');
    fs.mkdirSync(folder,{recursive:true});
    const auth={account:'bank-qa-'+label,password:randomUUID()};
    let card;
    function replica(name){
      const dir=path.join(group,name);
      const command=(args,body,fail)=>run(args,body,fail,dir);
      const id=command(['init']).userId;
      const who=['--user',id];
      const sync=(op='run',data)=>command(['sync',op,...who,...(data?['--folder',folder,'--scope','finance']:[])],data);
      const exchange=()=>{
        const out=sync();
        assert.equal(out.conflicts,0,JSON.stringify(out.details));
      };
      const list=()=>command(['query',...who],{query:{module:'transactions'}}).records;
      const status=()=>command(['bank','status',...who,'--account',card]);
      const options=op=>['bank',op,...who,'--account',card,'--source-account',feed];
      const submit=(data,mode='')=>{
        const plan=command(options(mode+'preview'),data);
        const repeat=()=>command([...options(mode+'commit'),...proof(plan)],data);
        return {...repeat(),repeat};
      };
      const verify=(amount=4169,net=amount)=>{
        const out=status(),record=out.records.find(r=>r.sourceId==='posted'),rows=list();
        const expected='bank-feed:'+id+':'+JSON.stringify(['finances',feed,'posted']);
        assert.equal(record.ledgerId,expected);
        assert.equal(record.ledgerAmountCents,amount);
        assert.deepEqual(rows.map(t=>t.id),[expected]);
        assert.equal(out.summary.netExpenseCents,net);
      };
      return {command,who,sync,exchange,status,submit,verify};
    }
    const devices=['a','b','c'].map(replica),[a,b,c]=devices;
    const {key}=a.sync('create',auth);
    for(const peer of [b,c])peer.sync('join',{...auth,key});
    card=a.command(['action','account','--name','Paired Card','--type','credit','--limit','1000',
      '--balance','1000','--date','2024-01-01','--source','paired-card',...a.who,'--apply']).targets[0].id;
    assert.equal(a.submit(first).summary.pending,1);
    for(const device of [a,b,c,a])device.exchange();
    for(const peer of [b,c])assert.equal(peer.status().summary.pending,1);
    assert.equal(b.submit(first).applied,0);
    return devices;
  }
  const second=batch(2,[settled]),third=batch(3,[refund]);
  {
    const [a,b,c]=paired('sequential');
    const payment=b.submit(second);
    assert.equal(payment.ledgerAdded,1);
    for(const device of [b,c,a,b])device.exchange();
    for(const device of [a,b,c]){
      device.verify();
      assert.equal(device.submit(second).applied,0);
    }
    assert.equal(c.submit(third).summary.netExpenseCents,3344);
    for(const device of [c,a,b,c])device.exchange();
    for(const device of [a,b,c]){
      device.verify(4169,3344);
      assert.equal(device.submit(third).applied,0);
    }
    assert.equal(payment.repeat().applied,0);
    assert.equal(a.submit(correct,'review-').ledgerUpdated,1);
    for(const device of [a,c,b,a])device.exchange();
    assert.equal(b.status().records.find(r=>r.sourceId==='posted').category,'other');
  }
  const sequentialCalls=calls-singleCalls;
  {
    const devices=paired('concurrent'),[a,b,c]=devices;
    const receipts=devices.map(d=>d.submit(second));
    for(const receipt of receipts)assert.equal(receipt.ledgerAdded,1);
    for(const device of [b,c,a,b,c,a])device.exchange();
    assert.equal(c.submit(third).summary.netExpenseCents,3344);
    for(const device of [c,a,b,c])device.exchange();
    for(const device of devices)device.verify(4169,3344);
    for(const receipt of receipts)assert.equal(receipt.repeat().applied,0);
  }
  const concurrentCalls=calls-singleCalls-sequentialCalls;
  {
    const devices=paired('different'),[a,b,c]=devices;
    const amounts=[4169,4210,4325];
    devices.forEach((device,index)=>{
      const row={...settled,amount:amounts[index]/100};
      assert.equal(device.submit(batch(2,[row])).ledgerAdded,1);
    });
    a.exchange();
    for(const device of [c,b,a]){
      const out=device.sync();
      assert(out.conflicts>0);
      assert.equal(out.received,0);
      assert(out.details.includes('p/bankImport'));
      assert(out.details.some(k=>k.startsWith('c/transactions/')));
    }
    devices.forEach((device,index)=>device.verify(amounts[index]));
  }
  console.log(JSON.stringify({ok:true,calls,isolated:true,postedOnce:true,refundNetCents:3344,
    singleCalls,sequentialCalls,concurrentCalls,conflictCalls:calls-singleCalls-sequentialCalls-concurrentCalls,
    checks:['original file','account binding','replay','reject stale or changed','atomic rollback','restore','correction','manual link','editable rules','multi-account selection','conflict','same-ID settlement','refund guard','checking/debit/savings','logout']}));
}

const parent=fs.realpathSync.native(os.tmpdir());
const directory=fs.mkdtempSync(path.join(parent,'luna-file-'));
try{test(directory);}
finally{
  assert.equal(path.dirname(directory),parent);
  assert(/^luna-file-[a-zA-Z0-9]{6}$/.test(path.basename(directory)));
  fs.rmSync(directory,{recursive:true,force:true});
}
