import {describe,expect,it} from 'vitest';
import {simulateLunaBankImport as preview} from './lunaBankImport';

const hold={account_id:'a',transaction_id:'hold',date:'2025-06-06',amount:41.69,
  iso_currency_code:'USD',merchant_name:'Sample Cafe',name:'Sample Cafe',pending:true,
  personal_finance_category_primary:'dining_drinks',personal_finance_category_detailed:'dining_drinks_restaurants',
  personal_finance_category_confidence_level:'HIGH',extra:'private-fixture-only'};
const posted={...hold,pending:false,transaction_id:'posted',pending_transaction_id:'hold',posted_datetime:'2025-06-07T12:00:00Z'};
function batch(tx: typeof hold, n=1, type='credit') {
  return {export_schema_version:'1.0',source:{name:'Finances',dataset:'transactions',coverage:{is_complete_for_query:true}},
    accounts:[{account_id:tx.account_id,name:'Fixture card',institution_name:'Fixture bank',type}],
    transactions:[tx],fetched_at:'2025-06-08T0'+n+':00:00Z',
    scope:{start_date:'2025-06-06',end_date:'2025-06-07',inclusive:true,filter_field:'date',has_more:false,returned_rows:1}};
}
describe('Luna in-memory bank preview',()=>{
  it.each(['credit','depository'])('keeps the original hold, replaces it once, and never shares state across calls (%s)',type=>{
    const body={batches:[batch(hold,1,type),batch(posted,2,type),batch(posted,3,type)]};
    const copy=structuredClone(body);
    const result=preview(body);
    expect(body).toEqual(copy);
    expect(result).toMatchObject({simulation:true,persisted:false});
    expect(result.steps[0]).toMatchObject({pending:1,pendingExpenseCents:4169,posted:0,postedExpenseCents:0});
    expect(result.steps[1]).toMatchObject({pending:0,pendingExpenseCents:0,posted:1,postedExpenseCents:4169,
      settlement:{actualAdded:1,pendingReplaced:1}});
    expect(result.steps[1].records).toEqual(expect.arrayContaining([
      expect.objectContaining({sourceId:'hold',state:'replaced',sourcePending:true}),
      expect.objectContaining({sourceId:'posted',pendingId:'hold',sourceAccountId:'a',state:'applied'}),
    ]));
    expect(result.steps[2]).toMatchObject({posted:1,postedExpenseCents:4169,settlement:{actualAdded:0}});
    expect(JSON.stringify(result)).not.toContain(hold.extra);
    expect(preview(body)).toEqual(result);
    expect(preview({batches:[batch(posted)]}).steps[0].posted).toBe(0);
  });

  it('counts a signed, posted credit against the original purchase once, without rewriting gross spend',()=>{
    const refund={...hold,transaction_id:'refund',refund_of_transaction_id:'posted',date:'2025-06-07',pending:false,
      amount:-8.25,name:'Example refund',posted_datetime:'2025-06-07T14:00:00Z'};
    const observe=(row:typeof refund)=>preview({batches:[batch(hold),batch(posted,2),batch(row,3),batch(row,4)]}).steps;
    for(const step of observe(refund).slice(2)){
      expect(step).toMatchObject({posted:1,postedExpenseCents:4169,refundCount:1,confirmedRefundCents:825,netExpenseCents:3344});
    }
    for(const variant of [{account_id:'other'},{amount:-42},{refund_of_transaction_id:'other'},{pending:true}]){
      expect(observe({...refund,...variant})[3]).toMatchObject({refundCount:0,confirmedRefundCents:0,netExpenseCents:4169});
    }
  });

  it('does not settle different cards or a same-amount purchase without a bank predecessor',()=>{
    for (const candidate of [{...posted,account_id:'b'},{...posted,pending_transaction_id:undefined}]) {
      const step=preview({batches:[batch(hold),batch(candidate,2)]}).steps[1];
      expect(step.posted).toBe(0);
      expect(step.settlement.pendingReplaced).toBe(0);
      expect(step.records.find(r=>r.sourceId==='hold')?.state).toBe('pending');
    }
  });

  it('supports an in-place change from pending to posted, including a changed final amount',()=>{
    const update={...posted,pending_transaction_id:undefined,transaction_id:'hold',amount:46.69};
    const step=preview({batches:[batch(hold),batch(update,2)]}).steps[1];
    expect(step).toMatchObject({pending:0,posted:1,postedExpenseCents:4669});
    expect(step.records).toHaveLength(1);
    expect(step.records[0]).toMatchObject({state:'applied',sourceId:'hold',wasPending:true});
  });

  it('leaves incomplete or unverified observations out of the simulated posted total',()=>{
    for (const candidate of [{...posted,posted_datetime:undefined},{...posted,personal_finance_category_confidence_level:'LOW'},
      {...posted,merchant_name:'Another place',amount:50}]) {
      const step=preview({batches:[batch(hold),batch(candidate,2)]}).steps[1];
      expect(step.postedExpenseCents).toBe(0);
      expect(step.posted).toBe(0);
    }
  });

  it('rejects malformed observations, disabled exports, extra policy, identity changes and oversize inputs',()=>{
    const sample=batch(hold);
    for (const body of [{},{batches:[]},{batches:[sample],decision:{action:'apply'}},
      {batches:[{...sample,scope:{...sample.scope,is_sample:true}}]},
      {batches:[{...sample,redacted:true}]},{batches:[batch({...hold,iso_currency_code:'EUR'})]},
      {batches:[batch({...hold,amount:0.001})]},{batches:[batch(posted,2),batch(hold,1)]},
      {batches:[sample,batch(posted,2,'checking')]},{batches:Array(13).fill(sample)},
      {batches:[{...sample,transactions:Array(251).fill(hold)}]}])
      expect(()=>preview(body)).toThrow();
  });
});
