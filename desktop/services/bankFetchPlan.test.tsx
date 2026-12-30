import React from 'react';
import {webcrypto} from 'node:crypto';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {bankFetchCheckpoint,bankFetchPlan,validBankFetchSettings} from './bankFetchPlan';
import {bankImportState,commitBankBatch,handleBankControl} from './bankImport';
import {emptyBankState,type BankImportState,type BankResult} from './bankImportState';
import {parseFinancesExport} from './bankSourceAdapter';
import {lunaBankFile} from './lunaBankFile';
import {englishText} from './langlib/display';
import BankAutoImport from '../components/BankAutoImport';
import {db} from './db';
import type {User} from '../types';

const now=new Date('2026-03-10T07:00:00Z'),owner='local-test-owner';
const binding={sourceAccountId:'feed',accountId:'card',startDate:'2025-11-01'};
const account={account_id:'feed',institution_name:'Local Bank',name:'Local Card',type:'credit'};
const source={id:'feed',institution:account.institution_name,name:account.name,type:'credit',raw:account};
const base=():BankImportState=>({...emptyBankState(),enabled:true,bindings:[binding],accounts:[source]});
function receipt(from:string,to:string,complete=true):BankResult {
  return {coverage:{from,to,complete,freshness:'unknown'},status:'needs_review',pending:1,review:0,failed:0,added:0,skipped:0,updated:0};
}
function job(from:string,to:string,complete=true) {
  return {key:'a'.repeat(64),at:to+'T09:00:00Z',result:receipt(from,to,complete)};
}
function exportFile(from:string,to:string,complete=true) {
  return {export_schema_version:'1.0',source:{name:'Finances',dataset:'transactions',coverage:{is_complete_for_query:complete}},
    fetched_at:to+'T09:00:00Z',accounts:[account],transactions:[{transaction_id:'auth',account_id:account.account_id,
      amount:13.4,iso_currency_code:'USD',name:'Cafe',pending:true,date:from}],
    scope:{start_date:from,end_date:to,filter_field:'date',inclusive:true,has_more:!complete,returned_rows:1}};
}
const user=():User=>({id:owner,username:'Sample',currency:'USD',bankImport:base(),financeAccounts:[
  {id:'card',name:'Local Card',active:true,accountType:'credit',openingBalanceCents:0,openingDate:binding.startDate},
]} as User);
function install(profile:User) {
  localStorage.setItem('chronos_users',JSON.stringify([profile]));
  localStorage.setItem('chronos_current_user',JSON.stringify(profile));
}
const status=()=>handleBankControl(owner,{action:'status'},'') as Promise<{revision:string;fetchPlan:ReturnType<typeof bankFetchPlan>}>;
beforeEach(()=>{
  vi.useFakeTimers({toFake:['Date']});vi.setSystemTime(now);
  vi.stubGlobal('crypto',webcrypto);
  const backup=vi.fn(async()=>({fileName:'local',digest:'b'.repeat(64)}));
  vi.stubGlobal('katanos',{bankImportBackup:backup,bankImportVerifyBackup:vi.fn(),bankImportScan:vi.fn(),
    assistantEntryBackup:backup,saveSnapshot:vi.fn(async()=>true)});
  vi.spyOn(db,'saveBeforeClose').mockResolvedValue(undefined);
  install(user());
});
afterEach(()=>{cleanup();localStorage.clear();vi.useRealTimers();vi.restoreAllMocks();vi.unstubAllGlobals()});

it('never invents a first date, even after an incomplete preview or a fresh account snapshot',()=>{
  expect(bankFetchPlan(emptyBankState())).toMatchObject({startDate:null,reason:'initial',windowDays:7,monthlyReconciliation:true});
  expect(bankFetchPlan({...base(),jobs:[job('2026-03-01','2026-03-09',false)],lastFetchedAt:now.toISOString()}))
    .toMatchObject({startDate:binding.startDate,lastCompleteDate:null,reason:'initial'});
});
it('rolls seven inclusive Pacific dates across DST and checks the month at local midnight',()=>{
  const state={...base(),jobs:[job(binding.startDate,'2026-03-09')]};
  expect(bankFetchPlan(state)).toMatchObject({startDate:'2026-03-04',endDate:'2026-03-10',reason:'rolling'});
  expect(bankFetchPlan(state,new Date('2026-03-10T06:59:59Z'))).toMatchObject({startDate:'2026-03-03',endDate:'2026-03-09'});
  const winter={...base(),jobs:[job(binding.startDate,'2026-11-30')]};
  expect(bankFetchPlan(winter,new Date('2026-12-01T07:59:59Z')).reason).toBe('rolling');
  expect(bankFetchPlan(winter,new Date('2026-12-01T08:00:00Z'))).toMatchObject({reason:'monthly',startDate:binding.startDate});
});
it('keeps the original boundary beyond the job list and retries incomplete month coverage once complete',()=>{
  const state={...base(),bindings:[{...binding,startDate:'2026-03-10'}],
    jobs:[job('2025-07-10','2026-02-27'),...Array.from({length:25},()=>job('2026-02-23','2026-03-09'))]};
  const before=structuredClone(state);
  expect(bankFetchPlan(state)).toMatchObject({startDate:'2025-07-10',reason:'monthly'});
  expect(state).toEqual(before);
  const next={...state,fetchProgress:bankFetchCheckpoint(state),jobs:[]};
  const partial=parseFinancesExport(exportFile('2025-07-10','2026-03-10',false));
  next.fetchProgress=bankFetchCheckpoint(next,partial,receipt('2025-07-10','2026-03-10',false));
  expect(bankFetchPlan(next)).toMatchObject({reason:'monthly',historyStartDate:'2025-07-10'});
  const complete=parseFinancesExport(exportFile('2025-07-10','2026-03-10'));
  next.fetchProgress=bankFetchCheckpoint(next,complete,receipt('2025-07-10','2026-03-10'));
  expect(bankFetchPlan(next)).toMatchObject({reason:'rolling',startDate:'2026-03-04',historyStartDate:'2025-07-10'});
});
it('keeps catch-up overlap and does not jump over missed days after a narrow export or a manual decision',()=>{
  const manual=job('2026-03-09','2026-03-09');
  manual.result.details=[{key:'old',result:'added'}];
  const state={...base(),jobs:[job(binding.startDate,'2026-03-03'),job('2026-03-08','2026-03-09'),manual],
    fetchSettings:{windowDays:3,monthlyReconciliation:false}};
  expect(bankFetchPlan(state)).toMatchObject({reason:'catch_up',startDate:'2026-03-01',lastCompleteDate:'2026-03-03'});
  expect(bankFetchPlan({...state,jobs:[job(binding.startDate,'2026-02-28'),manual]}))
    .toMatchObject({reason:'catch_up',startDate:'2026-02-26',lastCompleteDate:'2026-02-28'});
});
it('scopes progress by canonical binding and isolates the slower account and blocked files',()=>{
  const state=base();
  state.bindings.push({...binding,sourceAccountId:'reconnected',canonicalSourceAccountId:'feed'},
    {...binding,sourceAccountId:'second',accountId:'other'});
  const batch=parseFinancesExport(exportFile(binding.startDate,'2026-03-09'));
  const result=receipt(binding.startDate,'2026-03-09');
  state.fetchProgress=bankFetchCheckpoint(state,batch,{...result,failed:1});
  expect(bankFetchPlan(state).lastCompleteDate).toBeNull();
  state.fetchProgress=bankFetchCheckpoint(state,batch,result,true);
  expect(bankFetchPlan(state).reason).toBe('initial');
  expect(bankFetchPlan(state,now,'card').reason).toBe('rolling');
  expect(bankFetchPlan(state,now,'other').reason).toBe('initial');
});
it('keeps archived bindings in monthly history without forcing every full desktop export back to their last activity',()=>{
  const state=base();
  state.bindings.push({...binding,sourceAccountId:'reconnected',canonicalSourceAccountId:'feed'},
    {...binding,sourceAccountId:'closed',accountId:'archive'},{...binding,sourceAccountId:'empty',accountId:'quiet'});
  state.accounts.push({...source,id:'empty',observedAt:'2026-03-09T10:00:00Z'});
  const early=job('2025-10-01','2026-03-01'),recent=job('2025-10-01','2026-03-09');
  early.result.details=[{key:'old',result:'skipped',sourceAccountId:'closed'}];
  recent.result.details=[{key:'latest',result:'skipped',sourceAccountId:'reconnected'}];
  state.jobs=[early,recent];
  expect(bankFetchPlan(state)).toMatchObject({reason:'rolling',startDate:'2026-03-04',lastCompleteDate:'2026-03-09'});
  expect(bankFetchPlan(state,now,'archive').lastCompleteDate).toBe('2026-03-01');
  expect(bankFetchPlan(state,now,'quiet').lastCompleteDate).toBe('2026-03-09');
  state.fetchProgress=bankFetchCheckpoint(state,parseFinancesExport(exportFile('2026-03-04','2026-03-10')),receipt('2026-03-04','2026-03-10'));
  state.jobs=[];
  expect(bankFetchPlan(state)).toMatchObject({reason:'rolling',startDate:'2026-03-04',lastCompleteDate:'2026-03-10'});
  expect(bankFetchPlan(state,new Date('2026-04-01T09:00:00Z'))).toMatchObject({reason:'monthly',startDate:'2025-10-01'});
});
it('a short export in a fresh month cannot discharge an earlier binding and an old hold keeps its actual connection ID',()=>{
  const state=base();
  state.jobs=[job('2026-03-03','2026-03-09')];
  expect(bankFetchPlan(state)).toMatchObject({reason:'monthly',startDate:binding.startDate});
  state.bindings.push({...binding,sourceAccountId:'reconnected',canonicalSourceAccountId:'feed'});
  const [hold]=parseFinancesExport(exportFile('2026-02-27','2026-03-09')).transactions;
  hold.raw.account_id='reconnected';
  state.records=[{key:hold.key,state:'pending',source:hold,observedAt:now.toISOString()}];
  state.fetchSettings={windowDays:7,monthlyReconciliation:false};
  expect(bankFetchPlan(state)).toMatchObject({reason:'rolling',startDate:'2026-03-04',
    olderPending:[{sourceAccountId:'reconnected',transactionId:hold.id,date:hold.date}]});
});
it('leaves stale holds out of the normal window and returns only open exact lookups',()=>{
  const state=base();state.jobs=[job(binding.startDate,'2026-03-09')];
  const [old]=parseFinancesExport(exportFile('2025-11-04','2026-03-09')).transactions;
  state.records=[{key:old.key,state:'pending',source:old,observedAt:now.toISOString()},
    {key:'new',state:'pending',source:{...old,date:'2026-03-04'},observedAt:now.toISOString()},
    {key:'done',state:'replaced',source:old,observedAt:now.toISOString()},
    {key:'other',state:'pending',source:{...old,accountId:'unbound'},observedAt:now.toISOString()}];
  const plan=bankFetchPlan(state);
  expect(plan).toMatchObject({reason:'rolling',startDate:'2026-03-04',olderPendingCount:1,oldestPendingDate:'2025-11-04'});
  expect(plan.olderPending).toEqual([{sourceAccountId:'feed',transactionId:'auth',date:'2025-11-04'}]);
});
it('deduplicates older lookups by the raw account and leaves a stored successor in local review',()=>{
  const state=base();state.jobs=[job(binding.startDate,'2026-03-09')];
  state.bindings.push({...binding,sourceAccountId:'new-feed',canonicalSourceAccountId:'feed'});
  const [old]=parseFinancesExport(exportFile('2025-11-04','2026-03-09')).transactions;
  const local={...old,pending:false,postedDate:'2025-11-05',id:'posted',pendingId:old.id,
    raw:{...old.raw,pending:false,transaction_id:'posted',pending_transaction_id:old.id,posted_datetime:'2025-11-05'}};
  const record={key:old.key,state:'pending' as const,source:old,observedAt:now.toISOString()};
  state.records=[record,{...record,key:'retry',state:'review'},
    {...record,key:'other',state:'review',source:{...old,raw:{...old.raw,account_id:'new-feed'}}},
    {...record,key:'posted',state:'review',source:local}];
  const before=structuredClone(state);
  expect(bankFetchPlan(state).olderPending).toEqual([{sourceAccountId:'new-feed',transactionId:'auth',date:'2025-11-04'}]);
  expect(state).toEqual(before);
  state.records.pop();
  expect(bankFetchPlan(state).olderPendingCount).toBe(2);
});
it('returns the same read-only plan through desktop and Luna, and keeps full local record queries after a replay',async()=>{
  const batch=parseFinancesExport(exportFile(binding.startDate,'2026-03-09')),key='c'.repeat(64);
  await commitBankBatch(owner,key,batch);
  const before=localStorage.getItem('chronos_users');
  const desktop=await status();
  expect(desktop.fetchPlan).toMatchObject({reason:'rolling',olderPendingCount:1});
  await expect(lunaBankFile(owner,{op:'status'})).resolves.toMatchObject({fetchPlan:desktop.fetchPlan});
  const result=await handleBankControl(owner,{action:'records-query',payload:{userId:owner,filter:{date:binding.startDate}}},'');
  expect(JSON.stringify(result)).toContain('auth');
  expect(localStorage.getItem('chronos_users')).toBe(before);
  await commitBankBatch(owner,key,batch);
  expect(bankImportState(owner).jobs).toHaveLength(1);
  expect((await status()).fetchPlan).toEqual(desktop.fetchPlan);
});
it('advances Luna coverage only on a successful file commit',async()=>{
  const request={accountId:'card',sourceAccountId:'feed',raw:exportFile(binding.startDate,'2026-03-09')};
  const preview=await lunaBankFile(owner,{op:'preview',...request}) as {baseRevision:string;planDigest:string};
  expect((await status()).fetchPlan.reason).toBe('initial');
  const args={...request,op:'commit',baseRevision:preview.baseRevision,planDigest:preview.planDigest};
  await expect(lunaBankFile(owner,args)).resolves.toMatchObject({applied:1});
  await expect(lunaBankFile(owner,args)).resolves.toMatchObject({applied:0});
  expect((await status()).fetchPlan).toMatchObject({reason:'rolling',lastCompleteDate:'2026-03-09'});
});
it('saves both controls through the existing settings form and updates the revision and status',async()=>{
  const before=await status();
  render(<BankAutoImport user={user()}/>);
  fireEvent.click(screen.getByRole('button',{name:/自动导入/}));
  const input=await screen.findByRole('spinbutton',{name:'日常回看天数'}) as HTMLInputElement;
  const save=screen.getByRole('button',{name:'保存设置'}) as HTMLButtonElement;
  expect(input.value).toBe('7');
  await waitFor(()=>expect(save.disabled).toBe(false));
  for(const value of ['','0','1.5','366']){
    fireEvent.change(input,{target:{value}});
    expect(save.disabled).toBe(true);
  }
  fireEvent.change(input,{target:{value:'14'}});
  fireEvent.click(screen.getByRole('checkbox',{name:'每月从最早记录开始对账'}));
  fireEvent.click(save);
  await waitFor(()=>expect(bankImportState(owner).fetchSettings).toEqual({windowDays:14,monthlyReconciliation:false}));
  const saved=await status();
  expect(saved.revision).not.toBe(before.revision);
  expect(saved.fetchPlan).toMatchObject({windowDays:14,monthlyReconciliation:false});
  expect(validBankFetchSettings({windowDays:365,monthlyReconciliation:true})).toBe(true);
  expect(englishText('日常回看天数')).toBe('Daily lookback (days)');
  expect(englishText('每月从最早记录开始对账')).toBe('Reconcile all available history monthly');
});
