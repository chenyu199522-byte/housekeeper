'use strict';
// Synthetic observations only. Exercise the built CLI using a temporary
// Luna home and verify the database bytes before and after all previews.
const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const {randomUUID}=require('node:crypto');
const assert=require('node:assert/strict');
const {spawnSync}=require('node:child_process');

function test(home) {
  const env={...process.env,LUNA_HOME:home,TZ:'UTC'};
  delete env.NODE_OPTIONS;
  let calls=0;
  function run(args,body,reject=false) {
    const result=spawnSync(process.execPath,['--no-warnings','luna.cjs',...args],{
      env,cwd:__dirname,input:body ? JSON.stringify(body) : '',encoding:'utf8',timeout:30000,windowsHide:true,
    });
    if(result.error) throw result.error;
    assert.equal(result.status,reject ? 1 : 0,'Call '+ ++calls+' '+result.stderr.slice(0,250));
    const reply=JSON.parse(reject ? result.stderr : result.stdout);
    assert.equal(reply.ok,!reject);
    return reply;
  }
  const {userId}=run(['init']);
  const user=['--user',userId];
  run(['account','register',...user],{account:'simulation-only',password:randomUUID()});
  const args=['bank-preview',...user];
  const ledger=path.join(home,'ledger.sqlite');
  const before=fs.readFileSync(ledger);
  const pending={account_id:'offline-card',transaction_id:'hold-1',date:'2025-03-05',amount:41.69,
    iso_currency_code:'USD',name:'Example Cafe',merchant_name:'Example Cafe',pending:true,
    personal_finance_category_primary:'dining_drinks',personal_finance_category_detailed:'dining_drinks_restaurants',
    personal_finance_category_confidence_level:'HIGH',private_data:'DO_NOT_RETURN'};
  const posted={...pending,pending:false,transaction_id:'settled-1',pending_transaction_id:'hold-1',
    posted_datetime:'2025-03-06T13:00:00Z'};
  const batch=(row,n)=>({
    export_schema_version:'1.0',source:{name:'Finances',dataset:'transactions',coverage:{is_complete_for_query:true}},
    accounts:[{account_id:'offline-card',name:'Example card',institution_name:'Offline only',type:'credit'}],
    transactions:[row],fetched_at:'2025-03-07T0'+n+':00:00Z',
    scope:{start_date:'2025-03-05',end_date:'2025-03-06',inclusive:true,filter_field:'date',has_more:false,returned_rows:1},
  });
  const payload={batches:[batch(pending,1),batch(posted,2),batch(posted,3)]};
  const response=run(args,payload);
  assert.equal(response.userId,userId);
  assert.equal(response.simulation,true);
  assert.equal(response.persisted,false);
  assert(!JSON.stringify(response).includes('DO_NOT_RETURN'));
  const [a,b,c]=response.steps;
  assert.deepEqual([a.pending,a.pendingExpenseCents,a.posted,a.postedExpenseCents],[1,4169,0,0]);
  assert.deepEqual([b.pending,b.pendingExpenseCents,b.posted,b.postedExpenseCents],[0,0,1,4169]);
  assert.equal(b.settlement.pendingReplaced,1);
  assert(b.records.some(r=>r.state==='replaced' && r.sourceId==='hold-1' && r.sourcePending));
  assert(b.records.some(r=>r.state==='applied' && r.sourceAccountId==='offline-card' && r.pendingId==='hold-1'));
  assert.deepEqual([c.posted,c.settlement.actualAdded,c.postedExpenseCents],[1,0,4169]);
  // Finances exports encode a credit as a negative amount. Explicitly link
  // it to the settled transaction, not to its pending predecessor.
  const refund={...pending,transaction_id:'refund-1',refund_of_transaction_id:'settled-1',date:'2025-03-06',
    name:'Example Cafe refund',pending:false,amount:-8.25,posted_datetime:'2025-03-06T14:00:00Z'};
  const refundSteps=run(args,{batches:[...payload.batches,batch(refund,4),batch(refund,5)]}).steps;
  for(const step of refundSteps.slice(3)){
    assert.deepEqual([step.posted,step.postedExpenseCents,step.refundCount,step.confirmedRefundCents,step.netExpenseCents],[1,4169,1,825,3344]);
    assert.equal(step.records.filter(r=>r.sourceId==='refund-1' && r.direction==='inflow' && r.amountCents===825).length,1);
  }
  assert.equal(run(args,{batches:[...payload.batches,batch({...refund,refund_of_transaction_id:'unrelated'},4)]}).steps[3].refundCount,0);
  assert.deepEqual(run(args,payload).steps,response.steps);
  assert.equal(run(args,{batches:[batch(posted,1)]}).steps[0].posted,0);
  run(['bank-preview','--user',randomUUID()],payload,true);
  run([...args,'--apply'],payload,true);
  run(args,{...payload,apply:true},true);
  run(args,{batches:[{...batch(pending,1),testOnly:true}]},true);
  run(args,{batches:[batch({...pending,pending:'false'},1)]},true);
  run(args,{batches:[batch({...pending,iso_currency_code:'EUR'},1)]},true);
  run(args,{batches:[batch(posted,2),batch(pending,1)]},true);
  assert(before.equals(fs.readFileSync(ledger)),'Offline preview changed the database');
  run(['account','logout',...user]);
  run(args,payload,true);
  console.log(JSON.stringify({ok:true,calls,ledgerChanged:false,simulatedPosted:1,pendingReplaced:1,refundCount:1,netExpenseCents:3344}));
}

const parent=fs.realpathSync.native(os.tmpdir());
const home=fs.mkdtempSync(path.join(parent,'luna-bank-'));
try {test(home);}
finally {
  assert.equal(path.dirname(home),parent);
  assert(/^luna-bank-[a-zA-Z0-9]{6}$/.test(path.basename(home)));
  fs.rmSync(home,{recursive:true,force:true});
}
