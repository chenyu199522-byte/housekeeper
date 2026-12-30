import {it,expect} from 'vitest';
import type {FinanceRecurring,Transaction,User} from '../types';
import {classificationAnchor} from './bankClassificationRules';
import {restoreProjections} from './bankProjectionRepair';
import {bankSourceFingerprint,emptyBankState,reconcileBankBatch,type BankRecord} from './bankImportState';
import {parseFinancesExport} from './bankSourceAdapter';
import {prepareBankReview,type BankReviewDecision} from './bankReview';

const category='meal',projectId='personal',binding={sourceAccountId:'feed',accountId:'card',startDate:'2026-01-01'};
const nested={primary:'dining_drinks',detailed:'dining_drinks_restaurants',confidence_level:'HIGH'};
const raw=(transaction_id:string,flat=false)=>({transaction_id,amount:15,account_id:'feed',pending:false,date:'2026-07-02',
 posted_datetime:'2026-07-03',name:'City Cafe',merchant_name:'City Cafe',iso_currency_code:'USD',personal_finance_category:nested,
 ...(flat?{personal_finance_category_primary:nested.primary,personal_finance_category_detailed:nested.detailed,
 personal_finance_category_confidence_level:nested.confidence_level}:{})});
function batch(rows:unknown[],step=1){
 return parseFinancesExport({export_schema_version:'1.0',source:{name:'Finances',dataset:'transactions',coverage:{is_complete_for_query:true}},
 accounts:[{account_id:'feed',type:'credit',name:'Card',institution_name:'Bank'}],transactions:rows,
 fetched_at:'2026-07-05T0'+step+':00:00Z',scope:{filter_field:'date',start_date:'2026-07-01',end_date:'2026-07-05',inclusive:true,has_more:false,returned_rows:rows.length}});
}
function setup(){
 const user={id:'owner',currency:'USD',bankImport:{...emptyBankState(),enabled:true,bindings:[binding]},
 financeAccounts:[{id:'card',name:'Personal',accountType:'credit',active:true,openingDate:binding.startDate,openingBalanceCents:0}],
 financeProjects:[{id:projectId,role:'personal',name:'Personal',active:true}],financeCategoryDefinitions:[{id:category,name:'Food',active:true}]} as User;
 let rows:Transaction[]=[];
 function load(input= [raw('one'),raw('two')],step=1){
  const a=reconcileBankBatch(user,rows,batch(input,step));user.bankImport=a.state;user.financeAccounts=a.financeAccounts;rows=a.rows;return a;
 }
 load();
 const r=(i:number)=>user.bankImport!.records[i];
 function change(i:number,d:Partial<BankReviewDecision>,plans:FinanceRecurring[]=[]){
   const s=r(i).source;
   const a=prepareBankReview(user,rows,[{key:s.key,reason:'verified example',action:'confirm-distinct',
     expectedAccountId:'card',expectedAmountCents:1500,expectedFingerprint:classificationAnchor(s).fingerprint,...d}],undefined,undefined,plans);
   rows=a.rows;user.bankImport=a.state;return a;
 }
 const post=(i:number)=>change(i,{category,projectId,confirmedKind:'expense'});
 const duplicate=()=>change(1,{action:'mark-duplicate',counterpartKey:r(0).key,counterpartFingerprint:classificationAnchor(r(0).source).fingerprint,
   ...(r(1).transactionId?{transactionId:r(1).transactionId}:{})});
 return {r,user,load,post,change,duplicate,rows:()=>rows};
}
it('keeps equal purchases independent, can exclude one posted duplicate, then undo without changing the other',()=>{
 const f=setup(); f.post(0);f.post(1);const two=structuredClone(f.rows());
 expect(two).toHaveLength(2);expect(f.duplicate().rows).toHaveLength(1);
 expect(f.load([raw('two',true),raw('one',true)],2).result.added).toBe(0);
 expect(f.rows()).toEqual([two[0]]);expect(f.r(1).source.raw.personal_finance_category).toEqual(nested);
 expect(f.change(1,{action:'undo-duplicate'}).rows).toEqual(two);
 expect(f.load(undefined,3).result.added).toBe(0);expect(f.r(1).duplicateHistory).toHaveLength(3);
});
it('refuses a duplicate undo when another profile has occupied the original ID or the ticket points elsewhere',()=>{
 const f=setup();f.post(0);f.post(1);const two=structuredClone(f.rows());f.duplicate();
 const undo=()=>f.change(1,{action:'undo-duplicate'});
 f.rows().push({...two[1],userId:'another-profile'});
 expect(undo).toThrow(/编号已被占用/);
 expect(f.rows()).toHaveLength(2);expect(f.r(1).state).toBe('ignored');
 f.rows().pop();
 const previous=f.r(1).recheckTicket!.previous;
 for(const patch of [{userId:'another-profile'},{id:'wrong-id'},{sourceId:'wrong-source'},{statementLines:[]}]){
   previous.applied={...two[1],...patch};
   expect(undo).toThrow(/不匹配/);
   expect(f.rows()).toEqual([two[0]]);
 }
 previous.applied=two[1];
 expect(undo().rows).toEqual(two);
});
it('restores an unlinked manual row only in place, preserving other profiles',()=>{
 const f=setup();f.post(0);
 const row=f.rows()[0];row.sourceType='manual';delete row.sourceId;
 f.r(0).applied=structuredClone(row);
 const other={...row,id:'other-id',userId:'other'};
 f.rows().push(other);
 const before=structuredClone(f.rows());
 const result=f.change(0,{action:'return-to-review',transactionId:row.id});
 expect(result.rows[0].statementLines).toEqual([]);
 expect(f.change(0,{action:'undo-return-to-review',transactionId:row.id}).rows).toEqual(before);
});
it.each([{ledgerCents:800},{ledgerType:'income' as const,category,projectId}])('rechecks new subscription allocations on undo of %j',patch=>{
 const f=setup();f.post(0);const before=structuredClone(f.rows()),id=before[0].id;
 f.change(0,{action:'edit-bank-entry',...patch});
 const edited=structuredClone(f.rows());
 const plan={userId:f.user.id,expenseLinks:[{transactionId:id,dueDate:'2026-07-02'}]} as FinanceRecurring;
 expect(()=>f.change(0,{action:'undo-bank-edit'},[plan])).toThrow(/订阅分摊/);
 expect(f.rows()).toEqual(edited);expect(f.r(0).receiptChanges).toHaveLength(1);
 expect(f.change(0,{action:'undo-bank-edit'},[{...plan,userId:'other'}]).rows).toEqual(before);
});
it('rejects an edit undo with a foreign owner, changed ID or changed source but allows a linked label undo',()=>{
 const f=setup();f.post(0);const before=structuredClone(f.rows());
 f.change(0,{action:'edit-bank-entry',description:'Lunch'});
 const restore=f.r(0).receiptChanges![0];
 for(const patch of [{userId:'other'},{id:'wrong'},{sourceId:'wrong'},{statementLines:[]}]) {
   restore.before={...before[0],...patch};
   expect(()=>f.change(0,{action:'undo-bank-edit'})).toThrow(/不匹配/);
   expect(f.rows()[0].description).toBe('Lunch');
 }
 restore.before=before[0];
 const plan={userId:f.user.id,expenseLinks:[{transactionId:before[0].id,dueDate:'2026-07-02'}]} as FinanceRecurring;
 expect(f.change(0,{action:'undo-bank-edit'},[plan]).rows).toEqual(before);
});
it('keeps a distinct decision scoped and rejects stale evidence and same-source guesses',()=>{
 const f=setup();f.post(0);
 for(const bad of [{expectedFingerprint:'changed'},{expectedAccountId:'wrong'},{expectedAmountCents:1000},{confirmedKind:'income'}])
   expect(()=>f.change(1,{category,projectId,confirmedKind:'expense',...bad} as BankReviewDecision)).toThrow();
 expect(()=>f.change(0,{action:'mark-duplicate',counterpartKey:f.r(0).key})).toThrow();
 f.duplicate();expect(f.r(1).state).toBe('ignored');
 f.change(1,{action:'undo-duplicate'});expect(f.r(1).state).toBe('review');f.post(1);
 expect(f.rows()).toHaveLength(2);
});
it('edits business date, label, local amount and direction without touching provider evidence, then reverses',()=>{
 const f=setup();f.post(0);const before=structuredClone(f.rows()),original=structuredClone(f.r(0).source);
 expect(()=>f.change(0,{action:'edit-bank-entry',businessDate:'2026-02-31'})).toThrow();
 f.change(0,{action:'edit-bank-entry',businessDate:'2026-07-01',description:'My lunch',ledgerType:'income',ledgerCents:800,category,projectId});
 expect(f.r(0).source).toEqual(original);expect(f.rows()[0]).toMatchObject({id:before[0].id,amount:8,type:'income',date:'2026-07-01',assetDate:'2026-07-03'});
 f.load([{...raw('one'),posted_datetime:'2026-07-04'}],2);
 f.load([{...raw('one',true),posted_datetime:'2026-07-04'}],3);
 expect(f.r(0).state).toBe('applied');expect(f.rows()[0].amount).toBe(8);
 expect(f.change(0,{action:'undo-bank-edit'}).rows).toEqual(before);
});
it('normalizes both projections; rejects contradictions; a posting timestamp alone cannot reset a decision',()=>{
 const f=setup();f.post(0);
 const a=batch([raw('one',true)]).transactions[0],b=batch([raw('one')]).transactions[0];
 expect(classificationAnchor(a)).toEqual(classificationAnchor(b));expect(b.raw).not.toHaveProperty('personal_finance_category_primary');
 expect(()=>batch([{...raw('one',true),personal_finance_category_primary:'other'}])).toThrow();
 f.load([{...raw('one',true),posted_datetime:'2026-07-04'}],2);
 expect(f.r(0).state).toBe('applied');expect(f.rows()[0].date).toBe('2026-07-02');
 f.load([{...raw('one',true),amount:16}],3);expect(f.r(0).state).toBe('review');expect(f.rows()[0].amount).toBe(15);
});
it('does not migrate a different source during a single decision',()=>{
 const f=setup();f.load([raw('one',true),raw('two',true)],2);f.post(1);
 const prev=structuredClone({...f.user.bankImport!,rows:f.rows()});
 const r=f.r(1);r.state='review';r.source.kind='unknown';r.source.category='';r.source.raw=raw('two');
 const before=structuredClone(r);
 f.post(0);
 expect(f.r(1)).toEqual(before);
 expect(restoreProjections(f.user.bankImport!,f.rows(),prev)).toEqual([r.key]);
});
it('restores only a prior proven disposition with the same ledger and provider evidence',()=>{
 const f=setup();f.load([raw('one',true),raw('two',true)],2);f.post(0);
 const state=f.user.bankImport!,prev=structuredClone({...state,rows:f.rows()});
 const legacy=(r:BankRecord)=>{r.state='review';r.source.kind='unknown';r.source.category='';r.source.raw=raw(r.source.id);};
 legacy(f.r(0));legacy(f.r(1));
 expect(restoreProjections(state,[],prev)).toEqual([]);
 expect(restoreProjections(state,f.rows(),prev)).toEqual([f.r(0).key]);
 expect(f.r(1).state).toBe('review');expect(restoreProjections(state,f.rows(),prev)).toEqual([]);
 expect(bankSourceFingerprint(f.r(0).source)).toBe(f.r(0).classificationOverride?.fingerprint);
});
