import {describe,expect,it} from 'vitest';
import type {Transaction,User} from '../types';
import {bankRecordIdentityHold,emptyBankState,reconcileBankBatch,type BankImportState} from './bankImportState';
import {parseFinancesExport,sourceKey} from './bankSourceAdapter';
import {prepareBankReview} from './bankReview';
import {queryBankRecords} from './bankRecordsQuery';
import {bankSettlement} from './bankSettlement';

const key=(id:string)=>sourceKey('again',id);
const account=(account_id:string)=>({account_id,name:'Everyday',institution_name:'Institution',type:'depository',
  persistent_account_id:'stable'});
function batch(rows:unknown[],hour:number,accounts=[account('again')]){
  return parseFinancesExport({export_schema_version:'1.0',source:{name:'Finances',dataset:'transactions',coverage:{is_complete_for_query:true}},
    accounts,transactions:rows,fetched_at:'2026-07-05T0'+hour+':00:00Z',
    scope:{start_date:'2026-07-01',end_date:'2026-07-05',filter_field:'date',inclusive:true,has_more:false,returned_rows:rows.length}});
}
function raw(transaction_id:string,amount:number,pending_transaction_id?:string){
  return {account_id:'again',transaction_id,amount,normalized_amount:-amount,iso_currency_code:'USD',date:'2026-07-02',
    pending:!pending_transaction_id,pending_transaction_id,posted_datetime:pending_transaction_id?'2026-07-04':'2026-07-02',
    name:'Incoming payment',personal_finance_category:{primary:'transfers',detailed:'transfers_in',confidence_level:'HIGH'}};
}
const a=raw('a',-71), b=raw('b',-81.34), unrelated=raw('unrelated',-71);
const postA=raw('post-a',-71,'a'), postB=raw('post-b',-81.34,'b');
const receipt=(id:string)=>({key:key(id),action:'apply' as const,confirmedKind:'income' as const,
  category:'other',projectId:'personal',incomeType:'other_extra' as const,reason:'本人确认本笔作为个人收款'});
function profile(){
  const state:BankImportState={...emptyBankState(),enabled:true,autoDiscover:true,
    classification:{schemaVersion:1,revision:1,rules:[{id:'other',sourceAccountId:'original',accountId:'local',enabled:true,
      preset:'x-interest',description:'Interest',category:'other',projectId:'personal'}]}};
  const owner={id:'owner',currency:'USD',bankImport:state,financeAccounts:[],
    financeProjects:[{id:'personal',name:'个人',role:'personal',active:true}],
    financeCategoryDefinitions:[{id:'other',name:'其他',active:true}]} as User;
  const first=reconcileBankBatch(owner,[],batch([],1,[account('original')]));
  return {...owner,bankImport:first.state,financeAccounts:first.financeAccounts};
}
function stage(user:User,items:unknown[],hour:number,rows:Transaction[]=[]){
  const source=batch(items,hour), result=reconcileBankBatch(user,rows,source);
  const receipt=bankSettlement(user.bankImport,result.state,result.details,true);
  result.state.jobs.push({key:String(hour).repeat(64),at:source.fetchedAt,
    result:{...result.result,details:result.details,coverage:source.coverage,settlement:receipt}});
  return {...result,receipt,user:{...user,bankImport:result.state,financeAccounts:result.financeAccounts}};
}
describe('bank-issued pending links on an already reconnected account',()=>{
  it('retires exactly two quarantined holds, preserves the raw feed and lets the owner post each receipt once',()=>{
    const initial=stage(profile(),[a,b,unrelated],2);
    expect(initial.state.bindings[1]).toMatchObject({sourceAccountId:'again',canonicalSourceAccountId:'original'});
    expect(initial.receipt.after.identityHold).toBe(3);
    // Persisted 1.0.11 representation when only nested categories were returned.
    for(const record of initial.state.records)Object.assign(record.source,{category:'',kind:'unknown'});
    const before=structuredClone(initial.user);
    const settled=stage(initial.user,[postB,unrelated,postA],3);
    expect(initial.user).toEqual(before);
    expect(settled.receipt).toMatchObject({actualAdded:0,pendingReplaced:2,after:{identityHold:1,unclassified:2}});
    expect(settled.state.records.filter(r=>r.state==='replaced').map(r=>r.key)).toEqual([key('a'),key('b')]);
    expect(settled.state.bindings).toEqual(initial.state.bindings);
    expect(settled.state.records.find(r=>r.key===key('a'))!.source.raw).toEqual(a);
    const read=queryBankRecords(settled.user,[],{key:key('post-a'),includeRaw:true});
    expect(read.records[0]).toMatchObject({bankStatus:'posted',state:'review',identityHold:false,raw:postA,
      reviewDiagnostic:{canReview:true,group:'transfer'}});
    expect(queryBankRecords(settled.user,[],{state:'identity_hold'}).records.map(r=>r.key)).toEqual([key('unrelated')]);
    const first=prepareBankReview(settled.user,[],[receipt('post-a')]);
    expect(first.result.counts.added).toBe(1);
    expect(first.rows).toMatchObject([{type:'income',amount:71,sourceId:key('post-a'),userId:'owner',incomeType:'other_extra'}]);
    expect(first.state.records.find(r=>r.key===key('post-b'))!.state).toBe('review');
    const second=prepareBankReview({...settled.user,bankImport:first.state},first.rows,[receipt('post-b')]);
    expect(second.result.counts.added).toBe(1);
    const saved=JSON.parse(JSON.stringify({...settled.user,bankImport:second.state}));
    expect(()=>prepareBankReview(saved,second.rows,[receipt('post-a')])).toThrow();
    const replay=stage(saved,[postB,unrelated,postA],3,second.rows);
    const overlap=stage(replay.user,[a,postA,postB,b,unrelated],4,replay.rows);
    for(const pass of [replay,overlap]){
      expect(pass.receipt).toMatchObject({actualAdded:0,pendingReplaced:0,updated:0,after:{identityHold:1,review:1}});
      expect(pass.rows).toEqual(second.rows);
      expect(queryBankRecords(pass.user,pass.rows,{key:key('post-a')}).records[0]).toMatchObject({
        identityHold:false,state:'applied',transactionId:first.rows[0].id,linked:{amountCents:7100,category:'other'}});
      expect(pass.state.records.find(r=>r.key===key('post-a'))!.source.kind).toBe('transfer');
    }
  });
  it('can recover when an older importer quarantined the posted observation as well',()=>{
    const initial=stage(profile(),[a],2);
    const prior=stage(profile(),[postA],3);
    initial.state.records.push(prior.state.records[0]);
    const posted=stage(initial.user,[postA],4);
    expect(posted.receipt).toMatchObject({pendingReplaced:1,after:{identityHold:0,unclassified:1}});
    expect(prepareBankReview(posted.user,[],[receipt('post-a')]).result.counts.added).toBe(1);
  });
  it('keeps equal, independent bank IDs separate in either batch order',()=>{
    for(const observations of [[a,postA],[postA,a]]){
      const initial=stage(profile(),[a,unrelated],2);
      const posted=stage(initial.user,observations,3);
      expect(posted.receipt).toMatchObject({actualAdded:0,pendingReplaced:1,after:{identityHold:1}});
      expect(posted.state.records.find(r=>r.key===key('unrelated'))!.identityHold).toBeTruthy();
    }
  });
  it('uses direct evidence even on the first combined page and never merges two equal receipts',()=>{
    for(const pair of [[a,postA],[postA,a]]){
      const settled=stage(profile(),[...pair,unrelated,raw('independent',-71,'unrelated')],2);
      expect(settled.receipt).toMatchObject({pendingReplaced:2,actualAdded:0,after:{identityHold:0}});
      const applied=prepareBankReview(settled.user,[],[receipt('post-a'),receipt('independent')]);
      expect(applied.result.counts.added).toBe(2);
      expect(new Set(applied.rows.map(t=>t.id)).size).toBe(2);
      const again=stage({...settled.user,bankImport:applied.state},[postA,raw('independent',-71,'unrelated')],3,applied.rows);
      expect(again.receipt).toMatchObject({pendingReplaced:0,actualAdded:0,after:{review:0,identityHold:0}});
      expect(again.rows).toEqual(applied.rows);
    }
  });
  it('keeps the same IDs under an earlier connection isolated, including on a later return',()=>{
    const initial=stage(profile(),[a],2);
    const alias={...postA,account_id:'original'};
    const mixed=reconcileBankBatch(initial.user,[],batch([postA,alias],3,[account('original'),account('again')]));
    expect(mixed.state.records.find(r=>r.key===key('a'))!.identityHold).toBeTruthy();
    const posted=stage(initial.user,[postA],3);
    const applied=prepareBankReview(posted.user,[],[receipt('post-a')]);
    const again=reconcileBankBatch({...posted.user,bankImport:applied.state},applied.rows,batch([alias],4,[account('original')]));
    expect(again.result.outcomeCounts!.identity_hold).toBe(1);
    expect(again.rows).toEqual(applied.rows);
  });
  it('lets the existing verified-purchase rule post a direct debit exactly once',()=>{
    const user=profile();
    user.financeCategoryDefinitions!.push({id:'meal',name:'餐饮',active:true,order:2});
    const meal=(id:string,pendingId?:string)=>({...raw(id,24.62,pendingId),name:'Counter',merchant_name:'Counter',
      personal_finance_category:{primary:'dining_drinks',detailed:'dining_drinks_restaurants',confidence_level:'HIGH'}});
    const initial=stage(user,[meal('order')],2);
    const posted=stage(initial.user,[meal('settled','order')],3);
    expect(posted.receipt).toMatchObject({pendingReplaced:1,actualAdded:1,after:{review:0,identityHold:0}});
    expect(posted.rows[0]).toMatchObject({type:'expense',sourceId:key('settled'),category:'meal'});
    const repeated=stage(posted.user,[meal('settled','order')],4,posted.rows);
    expect(repeated.receipt).toMatchObject({pendingReplaced:0,actualAdded:0,after:{review:0,identityHold:0}});
    expect(repeated.rows).toEqual(posted.rows);
  });
  it('does not accept arbitrary incoming, stale or disputed evidence',()=>{
    const initial=stage(profile(),[a],2);
    for(const change of [{pending_transaction_id:undefined},{pending_transaction_id:'missing'},{posted_datetime:undefined},
      {amount:71,normalized_amount:-71},{reversal_of_transaction_id:'other'},{refund_of_transaction_id:'other'}]){
      const denied=stage(initial.user,[{...postA,...change}],3);
      expect(denied.receipt.pendingReplaced).toBe(0);
      expect(denied.state.records.every(r=>!!bankRecordIdentityHold(denied.state,r))).toBe(true);
      expect(()=>prepareBankReview(denied.user,[],[receipt('post-a')])).toThrow(/重连/);
    }
    const incomplete=batch([postA],3);
    incomplete.coverage.complete=false;
    expect(reconcileBankBatch(initial.user,[],incomplete).result.outcomeCounts!.identity_hold).toBe(1);
    expect(stage(initial.user,[postA],1).receipt.pendingReplaced).toBe(0);
    const other=batch([postA],3,[{...account('again'),persistent_account_id:'changed'}]);
    expect(reconcileBankBatch(initial.user,[],other).rows).toHaveLength(0);
    expect(reconcileBankBatch(initial.user,[],other).state.records[0].state).toBe('review');
  });
  it('keeps explicit bank risk flags on either side quarantined, including on a subsequent pull',()=>{
    const initial=stage(profile(),[a],2);
    const approvedPair=stage(initial.user,[postA],3);
    for(const flag of ['is_refund','is_reversal','chargeback','risk_hold','is_disputed','is_fraud']){
      const flaggedHold=stage(profile(),[{...a,[flag]:true}],2);
      for(const denied of [stage(flaggedHold.user,[postA],3),stage(initial.user,[{...postA,[flag]:true}],3),
          stage(approvedPair.user,[{...postA,[flag]:true}],4)]){
        expect(denied.receipt.pendingReplaced).toBe(0);
        expect(denied.rows).toHaveLength(0);
        expect(()=>prepareBankReview(denied.user,[],[receipt('post-a')])).toThrow(/重连/);
      }
    }
  });
  it('retains quarantine across binding conflicts, edited holds and historical duplicate successors',()=>{
    const initial=stage(profile(),[a],2);
    for(const mutate of [
      (s:BankImportState)=>{s.bindings[0].accountId='elsewhere';},
      (s:BankImportState)=>{s.bindings.push({...s.bindings[1]});},
      (s:BankImportState)=>{s.records[0].transactionId='claimed';},
      (s:BankImportState)=>{s.records[0].source.raw.account_id='other';},
      (s:BankImportState)=>{s.records[0].source.raw.transaction_id='other';},
      (s:BankImportState)=>{s.records[0].reviewCause='conflict';},
      (s:BankImportState)=>{s.records.push(...stage(profile(),[{...postA,transaction_id:'other'}],2).state.records);},
      (s:BankImportState)=>{s.records[0].source.accountId='original';},
    ]){
      const user=structuredClone(initial.user);
      mutate(user.bankImport);
      const denied=stage(user,[postA],3);
      expect(denied.receipt.pendingReplaced).toBe(0);
      expect(denied.rows).toHaveLength(0);
      expect(()=>prepareBankReview(denied.user,[],[receipt('post-a')])).toThrow();
    }
    const posted=stage(initial.user,[postA],3);
    const contested=stage(posted.user,[{...postA,transaction_id:'other'}],4);
    expect(()=>prepareBankReview(contested.user,[],[receipt('post-a')])).toThrow();
    expect(()=>prepareBankReview(contested.user,[],[receipt('other')])).toThrow();
    posted.state.bindings[0].accountId='elsewhere';
    expect(()=>prepareBankReview(posted.user,[],[receipt('post-a')])).toThrow();
  });
});
