import {createHash, randomUUID, webcrypto} from 'node:crypto';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {cleanup, fireEvent, render, screen} from '@testing-library/react';
import {FinanceAccountBalances} from '../components/FinanceAccountBalances';
import type {FinanceAssetAccount, User} from '../types';
import {executeAssistantCommand} from './assistantEntryBridge';
import {commitBankBatch, handleBankControl} from './bankImport';
import {emptyBankState} from './bankImportState';
import {parseFinancesExport} from './bankSourceAdapter';
import {accountBankState, accountReport, creditBillState, creditStatementSummary} from './financeAccountModel';
import {parseBankSnapshot, syncBankAccounts} from './financeBankSync';

const owner = 'statement-owner';
const today = '2026-04-05';
const dates = {statement_date:'2026-04-02',due_date:'2026-04-25'};
const signedMinimum = {...dates,statement_balance:68.45,minimum_due:-1.27};
const balances = {iso_currency_code:'USD',limit:1200,current:38,available:1162};
const feed = {account_id:'primary',institution_name:'Example Bank',name:'Card',type:'credit',balances};
const card:FinanceAssetAccount = {id:'card',name:'Card',accountType:'credit',openingDate:'2025-03-01',active:true,openingBalanceCents:0};
const binding = {sourceAccountId:feed.account_id,accountId:card.id,startDate:card.openingDate};
const user = {id:owner,username:'Synthetic',currency:'USD',financeAccounts:[card],
  bankImport:{...emptyBankState(),enabled:true,bindings:[binding]}} as User;
const other = {id:'other',username:'Other'};
const backup = vi.fn(async()=>({fileName:'simulated',digest:'b'.repeat(64)}));
const verify = vi.fn(async()=>true);

function raw(statement:object|null, hour=1) {
  return {export_schema_version:'1.0',source:{name:'Finances',dataset:'transactions',
    coverage:{is_complete_for_query:true,freshness:'fresh'}},
    fetched_at:today+'T0'+hour+':00:00Z',scope:{start_date:'2026-04-01',end_date:today,filter_field:'date',
      inclusive:true,has_more:false,returned_rows:0},
    accounts:[{...feed,credit_statement:statement}],transactions:[]};
}
function snapshot(statement:object|null, overrides={}) {
  const input = raw(statement);
  const batch = parseFinancesExport({...input,accounts:[{...input.accounts[0],...overrides}]});
  return parseBankSnapshot(batch.accounts[0],batch.fetchedAt);
}
const digest = (data:object) => createHash('sha256').update(JSON.stringify(data)).digest('hex');
const control = (action:string,payload:object={}) =>
  handleBankControl(owner,{id:randomUUID(),action,payload:{userId:owner,...payload}},digest(payload));

beforeEach(()=>{
  vi.stubGlobal('crypto',webcrypto);
  vi.stubGlobal('katanos',{bankImportBackup:backup,bankImportVerifyBackup:verify,saveSnapshot:vi.fn(async()=>true)});
  localStorage.setItem('chronos_users',JSON.stringify([user,other]));
  localStorage.setItem('chronos_current_user',JSON.stringify(user));
});
afterEach(()=>{
  cleanup();
  localStorage.clear();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('signed credit statement observations',()=>{
  it('previews, commits, reads and replays a negative minimum without inventing a payment or a transaction',async()=>{
    const input=raw(signedMinimum);
    const before=localStorage.getItem('chronos_current_user');
    const summary={accountsCreated:0,accountsUpdated:1,issues:[]};
    const statement={statementBalanceCents:6845,minimumDueCents:-127,dueDate:dates.due_date};
    expect(await control('accounts-preview',{raw:input})).toMatchObject({
      ...summary,ledgerChanged:false,financeAccounts:[{bankSnapshots:[{statement}]}]});
    expect(await control('preview',{raw:input,enabled:true,bindings:[binding]})).toMatchObject({
      counts:{accountSync:summary,status:'completed'},ledgerChanged:false,projectedSettlement:{actualAdded:0}});
    expect(localStorage.getItem('chronos_current_user')).toBe(before);
    expect(backup).not.toHaveBeenCalled();
    for(const file of [input,raw(signedMinimum,2)]) {
      const key=digest(file),batch=parseFinancesExport(file);
      expect(await commitBankBatch(owner,key,batch)).toMatchObject({
        accountSync:summary,status:'completed',settlement:{actualAdded:0}});
      const saved=localStorage.getItem('chronos_current_user');
      expect(await commitBankBatch(owner,key,batch)).toMatchObject({replayed:true,settlement:{actualAdded:0,updated:0}});
      expect(localStorage.getItem('chronos_current_user')).toBe(saved);
    }
    expect(backup).toHaveBeenCalledTimes(2);
    expect(verify).toHaveBeenCalledTimes(4);
    expect(await control('status')).toMatchObject({
      accountSync:summary,localAccounts:[{bankSyncStatus:'success',bankSnapshots:[{currentCents:3800,statement}]}],
      sourceAccounts:[{raw:{credit_statement:signedMinimum}}]});
    const saved=JSON.parse(localStorage.getItem('chronos_current_user')!);
    expect(saved.financeAccounts[0].bankSnapshots[0].statement).not.toHaveProperty('remainingDueCents');
    expect(saved.financeAccounts[0].bankSnapshots[0].statement).not.toHaveProperty('status');
    expect(saved.bankImport.jobs).toHaveLength(2);
    expect(JSON.parse(localStorage.getItem('chronos_transactions')!)).toEqual([]);
    expect(JSON.parse(localStorage.getItem('chronos_users')!)).toContainEqual(other);
    expect(await executeAssistantCommand(owner,{id:randomUUID(),version:1,action:'query',
      payload:{expectedUserId:owner,query:{module:'accounts',id:card.id}},
      expiresAt:new Date(Date.now()+60_000).toISOString()},undefined,'external')).toMatchObject({
        records:[{id:card.id,billSource:'unknown',remainingDueCents:null,dueDate:dates.due_date,debtCents:3800}]});
  });

  it('retains absent fields within one period, clears explicit null, preserves zero and resets on change of period',()=>{
    const state=structuredClone(user.bankImport!);
    let profile=user;
    function sync(statement:object|null,hour:number) {
      const result=syncBankAccounts(profile,state,parseFinancesExport(raw(statement,hour)));
      expect(result.result.issues).toEqual([]);
      profile={...profile,financeAccounts:result.financeAccounts};
      return result.financeAccounts[0].bankSnapshots![0].statement;
    }
    expect(sync(signedMinimum,1)).toMatchObject({minimumDueCents:-127});
    expect(sync(dates,2)).toMatchObject({minimumDueCents:-127});
    expect(sync({...dates,minimum_due:null,status:null},3)).toMatchObject({minimumDueCents:null,status:'unknown'});
    expect(sync({...dates,minimum_due:0,remaining_due:0},4)).toMatchObject({minimumDueCents:0,remainingDueCents:0});
    expect(sync({due_date:'2026-05-25',minimum_due:-3},5)).not.toHaveProperty('remainingDueCents');
    expect(sync(null,6)).toBeNull();
  });

  it('keeps the last good snapshot on an invalid report and recovers the same card on the next valid observation',()=>{
    const state=structuredClone(user.bankImport!);
    const good=syncBankAccounts(user,state,parseFinancesExport(raw({...dates,minimum_due:7},1)));
    const bad=syncBankAccounts({...user,financeAccounts:good.financeAccounts},state,parseFinancesExport(raw({minimum_due:-3.333},2)));
    expect(bad.result.issues).toHaveLength(1);
    expect(bad.financeAccounts[0].bankSyncStatus).toBe('partial');
    expect(bad.financeAccounts[0].bankSnapshots).toEqual(good.financeAccounts[0].bankSnapshots);
    const recovered=syncBankAccounts({...user,financeAccounts:bad.financeAccounts},state,parseFinancesExport(raw(signedMinimum,3)));
    expect(recovered.result).toMatchObject({issues:[],accountsCreated:0,accountsUpdated:1});
    expect(recovered.financeAccounts).toMatchObject([{id:card.id,bankSyncStatus:'success',bankSnapshots:[{statement:{minimumDueCents:-127}}]}]);
    expect(recovered.financeAccounts[0]).not.toHaveProperty('bankSyncError');
    expect(state.bindings).toEqual([binding]);
  });

  it('never nets a signed remaining credit against a different source or restores a stale manual due',()=>{
    const credit=snapshot({...dates,remaining_due:-12.34,status:'paid'});
    const charge={...snapshot({...dates,remaining_due:36}),sourceAccountId:'second'};
    const only={...card,bankSynced:true,bankSnapshots:[credit],manualStatement:{dueDate:dates.due_date,remainingDueCents:8888}};
    const pair={...only,bankSnapshots:[credit,charge]};
    expect(creditBillState(credit,today)).toMatchObject({remaining:-1234,hasCredit:true,tone:'normal'});
    expect(creditBillState(snapshot({...dates,remaining_due:-1}),today)).toMatchObject({remaining:-100,paid:false});
    expect(creditStatementSummary(only,accountBankState(only),today)).toMatchObject({due:null,billSource:'bank',date:undefined});
    expect(creditStatementSummary(pair,accountBankState(pair),today)).toMatchObject({due:3600,billSource:'bank',date:dates.due_date});
  });

  it('labels signed source values in account details without turning a negative current balance into debt',()=>{
    const bank=snapshot(signedMinimum,{balances:{...balances,current:-6.58}});
    const {cards}=accountReport({...user,financeAccounts:[{...card,bankSynced:true,bankSnapshots:[bank]}]},[],[],today);
    expect(cards[0].amounts).toMatchObject({debtCents:0,balanceCents:-658});
    render(<FinanceAccountBalances cards={cards} debts={[]} nodes={[]} format={n=>n.toFixed(2)} onClose={()=>{}}/>);
    fireEvent.click(screen.getByRole('button',{name:/展开.*明细/}));
    expect(screen.getByText('最低还款额').nextElementSibling?.textContent).toBe('-1.27银行原值');
    expect(screen.getByText('银行当前余额').nextElementSibling?.textContent).toBe('-6.58');
    expect(screen.getByText('剩余应还',{selector:'dt'}).nextElementSibling?.textContent).toBe('未提供');
  });

  it.each([
    [{minimum_due:'-4'},/数字/],[{minimum_due:-1.234},/精确到分/],[{remaining_due:Infinity},/数字/],
    [{minimum_due:-Number.MAX_SAFE_INTEGER},/安全范围/],[{remaining_due:1,status:'paid'},/矛盾/],
    [{remaining_due:-1,status:'unpaid'},/矛盾/],[{remaining_due:-1,status:'partial'},/矛盾/],
    [{status:['paid']},/状态无效/],
  ] as const)('still rejects invalid evidence %j',(statement,message)=>{
    expect(()=>snapshot(statement)).toThrow(message);
  });
  it('retains account type, currency and credit limit checks',()=>{
    expect(()=>snapshot(signedMinimum,{type:'depository'})).toThrow(/类型不符/);
    expect(()=>snapshot(signedMinimum,{balances:{...balances,limit:-1}})).toThrow(/信用额度不能为负/);
    expect(()=>snapshot(signedMinimum,{balances:{...balances,iso_currency_code:'EUR'}})).toThrow(/币种/);
  });
});
