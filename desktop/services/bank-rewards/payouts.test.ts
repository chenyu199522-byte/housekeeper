import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {webcrypto} from 'node:crypto';
import type {User,Transaction} from '../../types';
import {emptyOffer,emptyState,type RewardTask,type RewardState} from './types';
import {rewardRepository} from './repository';
import {reconcileTasks,taskView,taskStageDate} from './tasks';
import {validateState} from './logic';
import {emptyBankState,reconcileBankBatch} from '../bankImportState';
import {commitBankBatch,handleBankControl} from '../bankImport';
import {rewardEvidence} from '../bankRewardReceipts';
import {parseFinancesExport} from '../bankSourceAdapter';
import {lunaBankFile} from '../lunaBankFile';
import {stageImportedRewards} from './payouts';
import {db} from '../db';
import {buildAssetFlow} from '../assetFlow';
import {projectIncome} from '../taxIncome';
import {yearRows} from '../taxAnnual';

const day='2025-05-20',at=day+'T17:00:00Z',owner='owner';
const acct={account_id:'feed',institution_name:'Local Bank',name:'Local Card',type:'credit'};
const binding={sourceAccountId:'feed',accountId:'card',startDate:'2025-01-01'};
const account={id:'card',name:'Local Card',active:true,accountType:'credit',openingBalanceCents:0,openingDate:binding.startDate} as const;
function profile():User{
  return {id:owner,username:'Demo',currency:'USD',bankImport:{...emptyBankState(),enabled:true,bindings:[binding],
    accounts:[{id:'feed',institution:'Local Bank',name:'Local Card',type:'credit',raw:acct}]},financeAccounts:[account],
    financeProjects:[{id:'project:personal',role:'personal',name:'个人',active:true,order:0}],
    financeCategoryDefinitions:[{id:'meal',name:'餐饮',active:true,order:0}]} as User;
}
function task(props:Partial<RewardTask>={}):RewardTask{
  return {id:'t1',userId:owner,offerId:'store',title:'Metro Pass',kind:'resale',startedOn:'2025-05-10',
    status:'active',payoutDate:day,expectedCents:6400,costCents:5500,feeCents:100,stages:[],createdAt:at,updatedAt:at,...props};
}
function rewards(tasks:RewardTask[]=[task()]):RewardState{
  return {...emptyState(owner),offers:[{...emptyOffer(owner),id:'store',bankName:'City Sales',activityType:'long_term',
    activityGroup:'jobs',payoutAccountId:'card',productName:'Store',createdAt:at,updatedAt:at}],tasks};
}
const row=(id='one',amount=-64,merchant='City Sales Payout')=>({account_id:'feed',transaction_id:id,amount,
  iso_currency_code:'USD',date:day,name:merchant,posted_datetime:day,pending:false,
  personal_finance_category_primary:amount>0?'dining_drinks':'income',
  personal_finance_category_detailed:amount>0?'dining_drinks_restaurants':'income_other'});
function file(transactions:unknown[],complete=true){
  return {export_schema_version:'1.0',source:{name:'Finances',dataset:'transactions',coverage:{is_complete_for_query:complete}},
    fetched_at:at,accounts:[acct],transactions,scope:{start_date:day,end_date:day,filter_field:'date',inclusive:true,
    has_more:!complete,returned_rows:transactions.length}};
}
function stage(state:RewardState,items:unknown[],user=profile(),complete=true,ledger:Transaction[]=[]){
  const batch=parseFinancesExport(file(items,complete));
  const prepared=reconcileBankBatch(user,ledger,batch,undefined,undefined,state);
  const next=stageImportedRewards(user,prepared,batch,state);
  return {next,prepared,updated:{...user,bankImport:prepared.state,financeAccounts:prepared.financeAccounts}};
}
function install(state:RewardState){
  const p=profile();
  localStorage.setItem('chronos_users',JSON.stringify([p]));
  localStorage.setItem('chronos_current_user',JSON.stringify(p));
  localStorage.setItem('chronos_bank_rewards',JSON.stringify([state,{...emptyState('other')}]));
}
beforeEach(()=>{
  vi.useFakeTimers({toFake:['Date']});vi.setSystemTime(new Date('2025-05-21T16:00:00Z'));
  vi.stubGlobal('crypto',webcrypto);
  const backup=vi.fn(async()=>({fileName:'local',digest:'b'.repeat(64)}));
  vi.stubGlobal('katanos',{bankImportBackup:backup,bankImportVerifyBackup:vi.fn(),bankImportScan:vi.fn(),
    assistantEntryBackup:backup,saveSnapshot:vi.fn(async()=>true)});
  vi.spyOn(db,'saveBeforeClose').mockResolvedValue(undefined);
});
afterEach(()=>{localStorage.clear();vi.useRealTimers();vi.restoreAllMocks();vi.unstubAllGlobals()});

describe('extra income',()=>{
  it('does not turn a rebate purchase, free trial or unscheduled reminder into a posted gain',()=>{
    expect(taskView(task({kind:'cashback',purchaseCents:60000,costCents:null,feeCents:null}),day)).toMatchObject({netCents:6400,awaitingPayment:false,received:false});
    expect(taskView(task({kind:'subscription',costCents:2100,periods:2}),day)).toMatchObject({netCents:2100,awaitingPayment:false});
    const s=task({stages:[{title:'trial',timing:'unknown'},{title:'check',timing:'relative',afterDays:5,remindDays:1}]});
    expect(taskStageDate(s,1).date).toBeUndefined();
    s.stages[0].completedOn='2025-05-11';
    expect(taskStageDate(s,1)).toMatchObject({date:'2025-05-16',remindOn:'2025-05-15'});
    expect(taskView(task({costCents:null}),day).netCents).toBeNull();
  });
  it('updates one derived earning, allows zero and negative results, protects old activity evidence',async()=>{
    const a=rewards();a.entries=[{kind:'deposit',id:'old',offerId:'store',userId:owner,amountCents:5500,date:day,title:'old',notes:'kept',createdAt:at,updatedAt:at}];
    install(a);
    const saved=await rewardRepository.confirmTask(owner,'t1',day);
    expect(saved.entries?.map(e=>e.amountCents)).toEqual([5500,800]);
    await expect(rewardRepository.confirmTask(owner,'t1',day)).rejects.toThrow();
    await expect(rewardRepository.deleteEntry(owner,'reward-task:t1')).rejects.toThrow();
    const changed=await rewardRepository.saveTask(owner,{...saved.tasks![0],costCents:6500});
    expect(changed.entries?.map(e=>e.amountCents)).toEqual([5500,-200]);
    const zero=await rewardRepository.saveTask(owner,{...changed.tasks![0],costCents:6300});
    expect(zero.entries).toEqual(a.entries);
    const revoked=await rewardRepository.revokeTask(owner,'t1');
    expect(revoked.entries).toEqual(a.entries);expect(revoked.tasks![0].receivedOn).toBeUndefined();
    expect(db.bankRewards.read('other')).toEqual(emptyState('other'));
  });
  it('does not count a second earning when a manual receipt is later posted',async()=>{
    install(rewards());
    await rewardRepository.confirmTask(owner,'t1',day);
    const batch=parseFinancesExport(file([row()]));
    const p=await handleBankControl(owner,{action:'preview',payload:{userId:owner,raw:file([row()]),enabled:true,bindings:[binding]}},'') as any;
    expect(p.details[0].rewardLink).toEqual({target:'task',role:'payout',count:1});
    expect(rewardEvidence(owner)?.tasks?.[0].links).toBeUndefined();
    await commitBankBatch(owner,'a'.repeat(64),batch);
    const stored=rewardEvidence(owner)!;
    expect(stored.tasks![0].links).toHaveLength(1);
    expect(stored.entries?.map(e=>e.amountCents)).toEqual([800]);
    const again=await commitBankBatch(owner,'b'.repeat(64),batch);
    expect(again).toMatchObject({added:0,updated:0,review:0,skipped:1});
    expect(rewardEvidence(owner)).toEqual(stored);
    await expect(rewardRepository.revokeTask(owner,'t1')).rejects.toThrow();
  });
  it.each([false,true])('matches a manual receipt four days late without counting its gross amount twice (quarterly=%s)',quarterly=>{
    const u=profile(),cost=quarterly?49:80,gross=quarterly?288.40:82,net=quarterly?23940:200;
    u.bankImport!.rules=[{sourceAccountId:'feed',sourceCategory:'dining_drinks_restaurants',direction:'outflow',category:'meal',projectId:'project:personal'},
      {sourceAccountId:'feed',sourceCategory:'income_other',direction:'inflow',category:'meal',projectId:'project:personal'}];
    const dates={payoutDate:'2025-05-16',receivedOn:day,qualified:true,feeCents:0};
    const s=rewards([task({...dates,kind:quarterly?'subscription':'resale',expectedCents:quarterly?25000:8200,
      costDate:day,costKeyword:'Metro Store',costAccountId:'card',costCents:cost*100})]);
    if(quarterly){
      s.offers[0].settlementMode='quarterly';
      s.tasks!.push(task({...dates,id:'t2',kind:'cashback',expectedCents:3840,purchaseCents:128000,costCents:null}));
    }
    reconcileTasks(s,u,[]);
    expect(stage(s,[row('wrong',-gross,'Unrelated Merchant')],u).next).toBeUndefined();
    expect(stage(s,[row('wrong',-gross+1)],u).next).toBeUndefined();
    expect(stage(s,[row('a',-gross),row('b',-gross)],u).next).toBeUndefined();
    const items=[row('purchase',cost,'Metro Store'),row('payment',-gross)];
    const first=stage(s,items,u),saved=first.next!;
    expect(saved.tasks!.map(t=>t.links!.find(l=>l.role==='payout')?.cents)).toEqual(quarterly?[25000,3840]:[8200]);
    expect(saved.entries).toEqual(s.entries);
    const again=stage(saved,items,first.updated,true,first.prepared.rows);
    expect(again.next).toBeUndefined();
    expect(again.prepared.result).toMatchObject({added:0,updated:0,skipped:2});
    for(const {prepared,updated} of [first,again]){
      const start='2025-01-01';
      expect(buildAssetFlow(updated,prepared.rows,[],saved,start,day,day,'year',[])).toMatchObject({incomeTotal:net,expenseTotal:0,net});
      const {income}=projectIncome(updated,prepared.rows,saved,start,day);
      expect(yearRows(income,[],'2025').reduce((n,r)=>n+r.value,0)).toBe(net);
    }
  });
  it('keeps quarterly batches distinct and does not guess conflicting actual dates',()=>{
    const state=(secondPlan:string,secondDate?:string)=>{
      const s=rewards([task({payoutDate:'2025-05-16',receivedOn:day}),
        task({id:'t2',payoutDate:secondPlan,receivedOn:secondDate,expectedCents:1200,costCents:0,feeCents:0})]);
      s.offers[0].settlementMode='quarterly';
      reconcileTasks(s,profile(),[]);
      return s;
    };
    const payment=[row('quarter',-76)];
    expect(stage(state('2025-05-15',day),payment).next).toBeUndefined();
    expect(stage(state('2025-05-16','2025-05-19'),payment).next).toBeUndefined();
    expect(stage(state('2025-05-16'),[row()]).next).toBeUndefined();
    expect(stage(state('2025-05-16'),payment).next?.tasks?.map(t=>t.receivedOn)).toEqual([day,day]);
  });
  it('stages one batch, confirms a quarterly group and does not invent a second ledger payment',async()=>{
    const s=rewards([task(),task({id:'t2',kind:'cashback',qualified:true,expectedCents:1200,costCents:null,feeCents:0})]);
    s.offers[0].settlementMode='quarterly';
    expect(stage(s,[row()]).next).toBeUndefined();
    install(s);
    const request={accountId:'card',sourceAccountId:'feed',raw:file([row('all',-76)])};
    const p=await lunaBankFile(owner,{op:'preview',...request}) as any;
    expect(rewardEvidence(owner)).toEqual(s);
    const args={...request,op:'commit',baseRevision:p.baseRevision,planDigest:p.planDigest};
    await expect(lunaBankFile(owner,args)).resolves.toMatchObject({applied:1,ledgerAdded:0,ledgerUpdated:1});
    await expect(lunaBankFile(owner,args)).resolves.toMatchObject({applied:0});
    expect(rewardEvidence(owner)?.entries?.map(e=>e.amountCents)).toEqual([800,1200]);
    expect(new Set(rewardEvidence(owner)?.tasks?.map(t=>t.links![0].transactionId)).size).toBe(1);
  });
  it('links verified ordinary ledger expense and payout IDs without adding either transaction again',()=>{
    const u=profile(),s=rewards([task({costDate:day,costKeyword:'Metro Store',costAccountId:'card'})]);
    u.bankImport!.rules=[{sourceAccountId:'feed',sourceCategory:'dining_drinks_restaurants',direction:'outflow',category:'meal',projectId:'project:personal'},
      {sourceAccountId:'feed',sourceCategory:'income_other',direction:'inflow',category:'meal',projectId:'project:personal'}];
    const first=stage(s,[row('purchase',55,'Metro Store'),row()],u);
    expect(first.prepared.rows).toHaveLength(2);
    expect(first.next?.tasks?.[0].links?.map(x=>x.transactionId).sort()).toEqual(first.prepared.rows.map(r=>r.id).sort());
    expect(first.next?.entries?.[0].amountCents).toBe(800);
    const bad=structuredClone(first.next!);
    bad.tasks![0].links![0].cents++;
    expect(()=>reconcileTasks(bad,first.updated,first.prepared.rows,first.next)).toThrow();
    expect(stage(first.next!,[row('purchase',55,'Metro Store'),row()],first.updated,true,first.prepared.rows).next).toBeUndefined();
  });
  it('retains ambiguity, identity, date, source, account, refund and user boundaries',()=>{
    const s=rewards();
    const rows=[{...row(),pending:true,posted_datetime:undefined},row('wrong',-64,'Other Store'),
      {...row(),refund_of_transaction_id:'original'},row('reversal',-64,'City Sales Refund'),row('off',-63.5),
      {...row(),personal_finance_category_primary:'transfers'}];
    for(const r of rows)expect(stage(s,[r]).next).toBeUndefined();
    expect(stage(s,[row('x'),row('y')]).next).toBeUndefined();
    expect(stage(rewards([task(),task({id:'t2'})]),[row()]).next).toBeUndefined();
    expect(stage(rewards([task({payoutDate:'2025-05-14'})]),[row()]).next).toBeUndefined();
    expect(stage(s,[row()],profile(),false).next).toBeUndefined();
    expect(stage({...s,userId:'other'},[row()]).next).toBeUndefined();
    expect(stage(rewards([task({payoutAccountId:'another'})]),[row()]).next).toBeUndefined();
    expect(stage(rewards([task({kind:'cashback'})]),[row()]).next).toBeUndefined();
    expect(()=>validateState(rewards([task({reference:'abc'}),task({id:'t2',reference:'ABC'})]))).toThrow(/订单号/);
    expect(()=>validateState(rewards([task({userId:'other'})]))).toThrow();
    expect(s.entries).toBeUndefined();
  });
  it('links one existing same-account earning and one qualified bank bonus independently',()=>{
    const s=rewards([]);s.offers[0].activityGroup='long_term';
    s.entries=[{kind:'earning',id:'manual',userId:owner,offerId:'store',date:day,amountCents:6400,title:'',notes:'',createdAt:at,updatedAt:at}];
    const mixed=stage(s,[row()]);
    expect(mixed.next?.entries?.[0].payoutTransactionId).toBeTruthy();
    expect(mixed.next?.entries).toHaveLength(1);
    const bank=rewards([]);bank.offers[0]={...emptyOffer(owner),id:'bonus',bankName:'Local Bank',productName:'Card',
      payoutAccountId:'card',bonusCents:6400,ddAmountCents:50000,applicationStatus:'opened',createdAt:at,updatedAt:at};
    bank.accounts.push({id:'account',offerId:'bonus',userId:owner,name:'one',openedOn:'2025-05-01',closedOn:null,bonusReceivedOn:null,
      bonusReceivedCents:null,historyOnly:false,notes:'',closureMethod:'',minHoldDays:null,syncIncome:false,exchangeRate:null,
      incomeCurrency:'USD',createdAt:at,updatedAt:at});
    expect(stage(bank,[row('bank',-64,'Local Bank Bonus')]).next).toBeUndefined();
    bank.ddEvents=[{id:'dd',accountId:'account',userId:owner,date:'2025-05-04',amountCents:50000,sourceNote:'salary'}];
    expect(stage(bank,[row('bank',-64,'Local Bank Bonus')]).next?.accounts[0].bonusReceivedCents).toBe(6400);
    expect(stage(bank,[row('bank',-64,'Local Bank Purchase')]).next).toBeUndefined();
  });
});
