import {describe,expect,it} from 'vitest';
import type {User,Transaction,FinanceRecurring} from '../types';
import {emptyBankState,reconcileBankBatch,type BankImportState} from './bankImportState';
import {parseFinancesExport} from './bankSourceAdapter';
import {validBankClassificationRule,type BankClassificationRule} from './bankClassificationRules';
import {bankSpendingPreview} from './financeBankSpending';
import {financePeriodStatement} from './financePeriodStatement';
import {prepareBankReview} from './bankReview';
import {bankSettlement} from './bankSettlement';

const day='2026-09-05';
const binding={sourceAccountId:'feed',accountId:'card',startDate:'2026-01-01'};
const dining:BankClassificationRule={id:'restaurant',enabled:true,preset:'dining',...binding,
  description:'Known Diner',descriptionField:'merchant_name',category:'meal',projectId:'project:personal'};
const vehiclePlan={id:'plan',userId:'owner',amount:60,type:'expense',category:'service',description:'Vehicle services',
  projectId:'project:work',paymentAccountId:'card',frequency:'monthly',startDate:'2026-08-01',nextDate:'2026-09-01'} as FinanceRecurring;

function profile(rules:BankClassificationRule[]=[dining]){
  const state:BankImportState={...emptyBankState(),enabled:true,bindings:[binding],
    classification:{schemaVersion:1,revision:2,rules}};
  return {id:'owner',currency:'USD',bankImport:state,
    financeAccounts:[{id:'card',name:'Personal',accountType:'credit',active:true,openingDate:'2026-01-01',openingBalanceCents:0}],
    financeProjects:[{id:'project:personal',role:'personal',name:'个人',active:true}],
    financeCategoryDefinitions:[['meal','餐饮'],['wash','洗车'],['service','车辆服务'],['custom','其他']].map(([id,name])=>({id,name,active:true})),
  } as User;
}
function raw(id:string,amount:number,merchant:string,vehicle=false,predecessor?:string){
  return {account_id:'feed',transaction_id:id,amount,iso_currency_code:'USD',date:day,merchant_name:merchant,name:merchant,
    pending:!predecessor,pending_transaction_id:predecessor===id?undefined:predecessor,posted_datetime:predecessor?'2026-09-06':undefined,
    personal_finance_category_primary:vehicle?'transportation':'dining_drinks',
    personal_finance_category_detailed:vehicle?'transportation_auto_services':'dining_drinks_restaurants',
    personal_finance_category_confidence_level:'HIGH'};
}
function batch(rows:unknown[],time=1){
  return parseFinancesExport({export_schema_version:'1.0',source:{name:'Finances',dataset:'transactions',coverage:{is_complete_for_query:true}},
    accounts:[{account_id:'feed',name:'Personal',institution_name:'Bank',type:'credit'}],transactions:rows,
    fetched_at:'2026-09-07T0'+time+':00:00Z',
    scope:{start_date:day,end_date:'2026-09-06',filter_field:'date',inclusive:true,has_more:false,returned_rows:rows.length}});
}
const pendingMeal=raw('hold-1',41.69,'Cafe');
const postedMeal=raw('post-1',41.69,'Cafe',false,'hold-1');
const pendingWash=raw('hold-2',6,'Quick Car Wash',true);
const postedWash=raw('post-2',6,'Quick Services',true,'hold-2');
const pendingService=raw('hold-3',60,'Electric Motors',true);
const postedService=raw('post-3',60,'Electric Motors',true,'hold-3');
function stage(user:User,records:unknown[],time:number,ledger:Transaction[]=[],plans:FinanceRecurring[]=[]){
  const input=batch(records,time);
  const result=reconcileBankBatch(user,ledger,input,undefined,undefined,undefined,undefined,plans);
  const updated={...user,bankImport:result.state,financeAccounts:result.financeAccounts};
  const temporary=bankSpendingPreview(updated,result.rows,plans);
  const statement=financePeriodStatement(result.rows,plans,{userId:user.id,start:'2026-09-01',end:'2026-09-07',today:'2026-09-07'},
    {project:'all',type:'all',income:'all',category:'all',tag:'all',search:''},temporary);
  return {...result,user:updated,temporary,statement,receipt:bankSettlement(user.bankImport,result.state,result.details,true)};
}

describe('bank hold settlement',()=>{
  it('keeps a local purchase once as the bank hold posts, is reviewed and is replayed',()=>{
    const manual={id:'local-only',userId:'owner',type:'expense',sourceType:'manual',assetAccountId:'card',date:day,
      description:'用户备注',amount:41.69,category:'meal',projectId:'project:personal'} as Transaction;
    const a=stage(profile(),[pendingMeal],1,[manual]);
    expect(a.statement.expense).toBe(41.69);
    expect(a.temporary).toHaveLength(0);
    const b=stage(a.user,[postedMeal],2,a.rows);
    expect(b.rows).toHaveLength(1);
    expect(b.statement.expense).toBe(41.69);
    const matched=b.state.records.find(r=>r.source.id==='post-1')!;
    expect(matched.state).toBe('review');
    const link=prepareBankReview(b.user,b.rows,[{key:matched.key,action:'link',transactionId:manual.id,reason:'经本人核实为同一笔消费'}]);
    const after=stage({...b.user,bankImport:link.state},[postedMeal],3,link.rows);
    expect(after.rows).toMatchObject([{id:manual.id,amount:41.69,description:manual.description}]);
    expect(after.statement.expense).toBe(41.69);
  });
  it('retires both holds once, keeps a changed merchant name, and never relinks the historical review or the opposite payment',()=>{
    const initial=stage(profile(),[pendingMeal,pendingWash,pendingService],1,[],[vehiclePlan]);
    expect(initial.statement.expense).toBe(107.69);
    expect(initial.temporary.map(t=>t.category)).toEqual(['meal','wash']);
    const historical=stage(initial.user,[postedService],2,[],[vehiclePlan]);
    expect(historical.rows).toHaveLength(0);
    expect(historical.details[0].reason).toContain('订阅');
    const inbound={...raw('credit',-60,'Other income',false,'other-hold'),personal_finance_category_primary:'income',personal_finance_category_detailed:'income_other'};
    const observations=[postedWash,postedService,postedMeal,inbound];
    const posted=stage(historical.user,observations,3,[],[vehiclePlan]);
    expect(posted.rows.map(r=>[r.amount,r.category])).toEqual([[6,'wash'],[41.69,'meal']]);
    expect(posted.receipt).toMatchObject({actualAdded:2,pendingReplaced:2,after:{pending:0,review:2}});
    expect(posted.temporary).toHaveLength(0);
    expect(posted.statement.expense).toBe(107.69);
    expect(posted.statement.recorded.expense).toBe(47.69);
    expect(posted.statement.subscriptions.remainingCents).toBe(6000);
    expect(historical.state.records[0].state).toBe('pending');
    const replay=stage(posted.user,observations,4,posted.rows,[vehiclePlan]);
    expect(replay.receipt).toMatchObject({actualAdded:0,pendingReplaced:0,updated:0});
    expect(replay.rows).toEqual(posted.rows);
    for (const round of [posted,replay]) {
      const check=round.details.find(d=>d.amountCents===6000&&d.direction==='outflow');
      expect(check).toMatchObject({result:'review',reason:historical.details[0].reason,ledgerEffect:'none'});
    }
    const noPlan=stage(replay.user,observations,5,replay.rows,[]);
    expect(noPlan.details.find(d=>d.amountCents===6000&&d.direction==='outflow')?.reason).not.toContain('订阅');
    expect(noPlan.rows).toEqual(posted.rows);
    expect(replay.statement.expense).toBe(107.69);
  });

  it('uses a verified same-key transition and preserves later manual edits',()=>{
    const a=stage(profile(),[pendingMeal],1);
    const same=raw('hold-1',45,'Cafe',false,'hold-1');
    const b=stage(a.user,[same],2);
    expect(b.rows[0]).toMatchObject({amount:45,category:'meal',assetDate:'2026-09-06'});
    expect(b.temporary).toHaveLength(0);
    const edited={...b.rows[0],category:'custom',description:'Hand written'};
    const c=stage(b.user,[same],3,[edited]);
    expect(c.rows).toEqual([edited]);
    const disputed=stage(c.user,[{...same,amount:51}],4,[edited]);
    expect(disputed.rows).toEqual([edited]);
    expect(disputed.result.review).toBe(1);
    const corrected={...edited,amount:44};
    const d=stage(c.user,[same],4,[corrected]);
    expect(d.rows).toEqual([corrected]);
    expect(d.result.review).toBe(1);
    expect(stage(c.user,[same],5).rows).toHaveLength(0);
  });

  it('does not depend on batch order and an unrelated plan of the same amount does not hide a purchase',()=>{
    for(const pair of [[pendingMeal,postedMeal],[postedMeal,pendingMeal]]){
      const result=stage(profile(),pair,1,[],[{...vehiclePlan,amount:41.69}]);
      expect(result.receipt).toMatchObject({actualAdded:1,pendingReplaced:1});
      expect(result.statement.expense).toBe(83.38);
    }
  });

  it('respects explicitly learned categories over the temporary purchase display',()=>{
    const u=profile();
    u.bankImport!.rules=[{sourceAccountId:'feed',direction:'outflow',sourceCategory:pendingMeal.personal_finance_category_detailed,
      category:'custom',projectId:'project:personal'}];
    const a=stage(u,[pendingMeal],1);
    const b=stage(a.user,[postedMeal],2);
    expect(b.rows[0]?.category).toBe('custom');
    expect(b.temporary).toHaveLength(0);
  });

  it('rechecks delayed posting dates and does not let a later duplicate successor add a second payment',()=>{
    const a=stage(profile(),[pendingMeal],1);
    const missingDate=stage(a.user,[{...postedMeal,posted_datetime:undefined}],2);
    expect(missingDate.rows).toHaveLength(0);
    expect(missingDate.temporary.map(t=>t.amount)).toEqual([41.69]);
    const posted=stage(missingDate.user,[postedMeal],3);
    expect(posted.receipt).toMatchObject({actualAdded:1,pendingReplaced:1});
    expect(posted.statement.expense).toBe(41.69);
    expect(stage(posted.user,[{...postedMeal,transaction_id:'other'}],4,posted.rows).rows).toEqual(posted.rows);
  });

  it('rejects unrelated equal amounts, incomplete coverage, low confidence, conflicting identities, and explicit reversals',()=>{
    const a=stage(profile(),[pendingMeal],1);
    for(const change of [{pending_transaction_id:'different'},{reversal_of_transaction_id:'other'},
        {personal_finance_category_confidence_level:'LOW'},{merchant_name:'Other',amount:43}]){
      expect(stage(a.user,[{...postedMeal,...change}],2).rows).toHaveLength(0);
    }
    const page=batch([postedMeal],2);
    page.coverage.complete=false;
    expect(reconcileBankBatch(a.user,[],page).rows).toHaveLength(0);
    const previous=stage(a.user,[postedMeal],3);
    const contested=stage(previous.user,[{...postedMeal,transaction_id:'competing'}],4,previous.rows);
    expect(contested.result.review).toBe(1);
    expect(contested.rows).toEqual(previous.rows);
    const manual={...previous.rows[0],id:'manual',sourceType:undefined,sourceId:undefined,statementLines:undefined};
    const duplicate=stage(a.user,[postedMeal],3,[manual]);
    expect(duplicate.rows).toEqual([manual]);
    expect(duplicate.result.review).toBe(1);
    expect(duplicate.statement.expense).toBe(41.69);
  });

  it('keeps saved exact dining selectors readable without allowing new unverified rules',()=>{
    expect(validBankClassificationRule(dining)).toBe(false);
    const match=stage(profile(),[raw('new',17,'Known Diner',false,'new')],1);
    expect(match.rows).toHaveLength(1);
    expect(match.details[0].classificationRuleId).toBe('restaurant');
    const miss=stage(profile(),[raw('new',17,'Known Diner 2',false,'new')],1);
    expect(miss.rows).toHaveLength(0);
    const unclassified=stage(profile([]),[raw('new',17,'Known Diner',false,'new')],1);
    expect(stage({...unclassified.user,bankImport:{...unclassified.state,classification:profile().bankImport!.classification}},
      [raw('new',17,'Known Diner',false,'new')],2).receipt.historicalHeld).toBe(1);
  });

  it('quarantines invalid or duplicate selectors without blocking another purchase on the card',()=>{
    for(const rules of [[{...dining,projectId:undefined}],[dining,{...dining,description:'Other Diner'}]]){
      const a=stage(profile(rules),[pendingMeal],1);
      const b=stage(a.user,[postedMeal,raw('new',17,'Known Diner',false,'new')],2);
      expect(b.rows.map(r=>r.amount)).toEqual([41.69]);
      expect(b.details[1]).toMatchObject({result:'review',reviewCause:'conflict'});
      expect(b.details[1].reason).toContain('规则无效');
    }
  });
});

describe('selective hold posting from a complete export',()=>{
 const setup=()=>{
  const before=stage(profile(),[pendingMeal,pendingWash,pendingService],1)
  const input=batch([postedMeal,postedWash,postedService],2)
  const all=input.transactions.map((s,i)=>({action:'settle-pending' as const,key:s.key,pendingKey:before.state.records[i].key,
   reason:'银行凭证已确认',ownerConfirmed:true,expectedAccountId:'card',expectedAmountCents:s.cents}))
  const selected=all.slice(0,2)
  const run=(ds=selected,source=input,plans:FinanceRecurring[]=[])=>prepareBankReview(before.user,[],ds,undefined,undefined,plans,undefined,source)
  return {before,input,all,selected,run}
 }
 it('posts only named replacements, keeps every other source and snapshot, rejects a second posting',()=>{
  const {before,input,selected,run}=setup()
  const saved=JSON.stringify(before.user)
  const p=run()
  expect(p.result.counts.added).toBe(2)
  expect(p.rows.map(r=>r.amount)).toEqual([41.69,6])
  expect(p.state.records.filter(r=>r.state==='pending')).toEqual([before.state.records[2]])
  expect(p.state.records.filter(r=>r.state==='replaced')).toHaveLength(2)
  expect(p.state.accounts).toEqual(before.state.accounts)
  expect(p.state.lastFetchedAt).toBe(before.state.lastFetchedAt)
  expect(p.state.records.some(r=>r.key===input.transactions[2].key)).toBe(false)
  expect(JSON.stringify(before.user)).toBe(saved)
  const user={...before.user,bankImport:p.state}
  expect(()=>prepareBankReview(user,p.rows,selected,undefined,undefined,[],undefined,input)).toThrow()
  const next=stage(user,[postedMeal,postedWash,postedService],3,p.rows)
  expect(next.receipt.actualAdded).toBe(1)
  expect(next.rows).toHaveLength(3)
 })
 it('requires verified evidence and refuses mixed, incomplete or conflicting batches atomically',()=>{
  const {run,input,selected,all}=setup()
  for(const wrong of [{expectedAccountId:'wrong'},{ownerConfirmed:false},{key:'other'},{expectedAmountCents:20},{pendingKey:selected[1].pendingKey}])
    expect(()=>run([{...selected[0],...wrong},selected[1]])).toThrow()
  expect(()=>run([selected[0],selected[0]])).toThrow()
  expect(()=>run(selected,{...input,coverage:{...input.coverage,complete:false}})).toThrow()
  expect(()=>run(all,input,[vehiclePlan])).toThrow()
  expect(()=>run(selected,batch([postedWash, {...postedMeal,posted_datetime:undefined}],2))).toThrow()
 })
})
