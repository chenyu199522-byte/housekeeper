import {webcrypto,randomUUID} from 'node:crypto';
import {beforeEach,afterEach,vi,it,expect} from 'vitest';
import {db} from './db';
import {emptyBankState} from './bankImportState';
import {bankSpendingPreview} from './financeBankSpending';
import {sourceKey} from './bankSourceAdapter';
import {normalizeFinanceCatalog,PERSONAL_PROJECT} from './financeCategories';
import {executeAssistantCommand} from './assistantEntryBridge';
import {queryAssistantRecords} from './assistantQuery';
import {localDateKey} from './localDate';

const owner='local-test';
const sample={id:owner,username:'card',currency:'USD'};
const read=()=>JSON.parse(localStorage.getItem('chronos_current_user')!);
const write=(user:object)=>{
  localStorage.setItem('chronos_current_user',JSON.stringify(user));
  localStorage.setItem('chronos_users',JSON.stringify([user]));
};
beforeEach(()=>{
  vi.stubGlobal('crypto',webcrypto);
  vi.stubGlobal('katanos',{assistantEntryBackup:vi.fn(async()=>({fileName:'test-only',digest:'synthetic'})),saveSnapshot:vi.fn(async()=>true)});
  vi.spyOn(db,'autosave').mockImplementation(()=>{});
  write(sample);
});
afterEach(()=>{localStorage.clear();vi.restoreAllMocks();vi.unstubAllGlobals()});

const api=(action:string,payload={}):Promise<any>=>executeAssistantCommand(owner,{action,id:randomUUID(),version:1,
  expiresAt:new Date(Date.now()+60000).toISOString(),payload:{expectedUserId:owner,...payload}},undefined,'external');
const query=(module:string,args={})=>queryAssistantRecords(read(),{module,...args}).records;
const add=(module:string,data:any,id?:string)=>({module,action:'create',data,id});
const inspect=(...operations:any[])=>api('preview',{raw:{version:1,batchId:randomUUID(),operations}});
async function post(...operations:any[]) {
  const {raw,baseRevision,planDigest,batchId}=await inspect(...operations);
  expect((await api('commit',{raw,baseRevision,planDigest})).applied).toBe(operations.length);
  expect((await api('commit',{raw,baseRevision,planDigest})).applied).toBe(0);
  return (await api('result',{batchId})).batch;
}
const card=(cardType='信用卡',name='大通蓝宝石商业卡',id='business')=>add('flowNodes',{name,cardType,stage:'off',inLibrary:true},id);
const payment=(walletCardId='business',date=localDateKey(),amount=12.75)=>add('transactions',{
  type:'expense',category:'food',amount,description:'Test Diner',date,walletCardId,
});

it.each([['Credit Card','信用卡','credit'],['debit card','借记卡','debit'],['储蓄卡','借记卡','debit']])(
  '%s uses a single wallet card and manual ledger from the first charge',async(kind,cardType,accountType)=>{
    await post(card(kind,accountType==='credit'?'大通蓝宝石商业卡':'Test Debit'));
    expect(query('walletCards')).toMatchObject([{id:'business',cardType}]);
    expect(query('walletCards')[0].product).toBe(accountType==='credit'?'sapphireBusiness':undefined);
    expect(query('accounts')).toHaveLength(0);
    const p=await inspect(payment());
    expect(p.moneyDelta).toEqual({incomeCents:0,expenseCents:1275});
    expect(p.warnings.join('')).toContain('期初金额待补');
    expect(query('accounts')).toHaveLength(0);
    const batch=await post(payment());
    const [a]=query('accounts');
    expect(a).toMatchObject({accountType,originalWalletCardId:'business',openingBalanceKnown:false,availableCents:null,balanceCents:null,debtCents:null});
    const linked='account:'+a.id;
    expect(batch.targets).toMatchObject([{module:'transactions',linkedNodeId:linked}]);
    expect(query('walletCards',{id:'business'})).toMatchObject([{id:linked,accountId:a.id,cardType,originalWalletCardId:'business'}]);
    expect(query('walletCards',{id:linked})).toHaveLength(1);
    expect(query('transactions',{accountId:a.id})).toMatchObject([{type:'expense',amount:12.75}]);
    expect(read().cardFlow.nodes).toHaveLength(1);
    await expect(inspect(payment(linked))).rejects.toThrow(/相同/);
    await expect(inspect(payment())).rejects.toThrow(/相同/);
    await expect(inspect(card(kind,'Another'))).rejects.toThrow(/原卡 ID/);
    await post(payment('business','2024-02-03'),payment(linked,'2024-02-02'));
    expect(query('accounts')).toMatchObject([{id:a.id,openingDate:'2024-02-02'}]);
    expect(query('walletCards')).toHaveLength(1);
    expect(query('transactions',{accountId:a.id})).toHaveLength(3);
  },
);
it('retains card data and planner history, handles profiles and graph without leaking sensitive fields and supports full undo',async()=>{
  await post(card(),card('debit','Other card','other'));
  const user=read();
  const flow=user.cardFlow;
  flow.walletProfiles=[{nodeId:'business',revision:1,last4:'0019',bill:3,due:23,limitCents:90000,
    offers:[{id:'o1',merchant:'Someplace',title:'example',end:'2040-01-01'}],memo:'Private note'}];
  flow.records=[{id:'tx',from:'business',to:'other',amountCents:250,date:'2024-04-09',source:'manual',
    fromName:'Example',toName:'Other'}];
  user.financeModules={planner:{revision:2,data:{profiles:[{nodeId:'business',id:'node:business',name:'Business',
    originalProduct:'Example',history:[{id:'e1',kind:'apply',note:'',date:'2024-01-03'}],rules:[]}],
    skip524:['node:business'],plans:[],inquiries:[]}}};
  write(user);
  // A random UUID or digest can contain the four test digits by coincidence.
  // Validate those fields separately and inspect the entire remaining preview.
  const preview=await inspect(payment());
  expect(preview.batchId).toMatch(/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i);
  for(const hash of [preview.baseRevision,preview.planDigest])expect(hash).toMatch(/^[a-f0-9]{64}$/i);
  const visible=JSON.stringify(preview)
    .replace(/\b[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}\b/gi,'')
    .replace(/\b[a-f0-9]{64}\b/gi,'');
  expect(visible).not.toMatch(/Private note|0019|last4/);
  const b=await post(payment());
  const [account]=query('accounts'),id='account:'+account.id;
  expect(account).toMatchObject({creditLimitCents:90000,repaymentDay:23});
  expect(read().cardFlow.walletProfiles).toEqual([{...flow.walletProfiles[0],nodeId:id,revision:2}]);
  expect(read().cardFlow.records).toEqual([{...flow.records[0],from:id}]);
  expect(read().financeModules.planner).toMatchObject({revision:3,data:{profiles:[{nodeId:id,id:account.id,history:[{kind:'apply'}]}],skip524:[account.id]}});
  const undo={batchId:b.batchId,reason:'本次验证撤销'};
  const {baseRevision,planDigest}=await api('undo-preview',{undo});
  await api('undo-commit',{undo,baseRevision,planDigest});
  expect(query('transactions')).toHaveLength(0);
  expect(query('accounts')).toHaveLength(0);
  expect(read().cardFlow).toEqual(flow);
  expect(read().financeModules.planner).toEqual(user.financeModules.planner);
});
it('rejects ambiguous identity, archived cards, invalid operations and explicit contradictory accounts',async()=>{
  await post(card());
  const p=payment();
  for(const data of [{assetAccountId:'other'},{amount:0},{type:'income'},{walletCardId:'missing'},{walletCardId:'大通蓝宝石商业卡'}])
    await expect(inspect({...p,data:{...p.data,...data}})).rejects.toThrow();
  const u=read();
  write({...u,financeAccounts:[{id:'other',active:true,name:'大通蓝宝石商业卡',accountType:'credit',openingDate:'2024-01-01',openingBalanceCents:0}]});
  await expect(inspect(p)).rejects.toThrow(/同名/);
  write({...u,cardFlow:{...u.cardFlow,libraryArchivedIds:['business']}});
  await expect(inspect(p)).rejects.toThrow(/可用/);
  expect(query('transactions')).toHaveLength(0);
  expect(query('accounts')).toHaveLength(0);
});
it('uses exact existing account without another manual ledger and preserves real balances',async()=>{
  const open={openingDate:'2024-01-01',active:true};
  await post(add('accounts',{...open,name:'Debit One',accountType:'debit',openingBalanceCents:10000},'d1'),
    add('accounts',{...open,name:'Credit One',accountType:'credit',openingBalanceCents:100000,creditLimitCents:100000},'c1'));
  await post(payment('account:d1'),payment('account:c1'));
  expect(query('accounts')).toHaveLength(2);
  expect(query('accounts',{id:'d1'})[0]).toMatchObject({balanceCents:8725});
  expect(query('accounts',{id:'c1'})[0]).toMatchObject({debtCents:1275,availableCents:98725});
});

it('infers a card from an explicit name without changing merchant nodes and refuses mismatches or duplicate translations',async()=>{
  await post(add('flowNodes',{name:'大通银行蓝宝石商业卡',stage:'off'},'c'),
    add('flowNodes',{name:'Northern Debit Card',stage:'off'},'d'),
    add('flowNodes',{name:'Acme Debit Card',stage:'merchant',inLibrary:false},'vendor'));
  expect(query('walletCards',{id:'c'})).toMatchObject([{cardType:'信用卡'}]);
  expect(query('walletCards',{id:'d'})).toMatchObject([{cardType:'借记卡'}]);
  expect(query('flowNodes',{id:'vendor'})[0].cardType).toBe('');
  await expect(inspect(card('credit','Chase Sapphire Reserve for Business','dupe'))).rejects.toThrow(/同名/);
  await expect(inspect(card('debit card','大通蓝宝石商业卡'))).rejects.toThrow(/不一致/);
  await expect(inspect(card('Credit Card','Northern Debit Card'))).rejects.toThrow(/不一致/);
  await expect(inspect(add('flowNodes',{name:'大通蓝宝石商业卡',stage:'off',walletProduct:'sapphire'}))).rejects.toThrow(/个人蓝宝石/);
  await post(add('accounts',{name:'My Credit Card',openingDate:'2024-01-01',openingBalanceCents:0}));
  expect(query('accounts')).toMatchObject([{accountType:'credit'}]);
});
it('supports legacy english names and an explicit card-plus-charge batch, with stale preview and failed writes leaving no orphan account',async()=>{
  const legacy={name:'Legacy',cardType:'DEBIT CARD',stage:'off',active:true,id:'legacy'};
  write({...sample,cardFlow:{nodes:[legacy],edges:[],records:[],hiddenAccountIds:[]}});
  expect(query('walletCards')).toMatchObject([{id:'legacy',cardType:'借记卡'}]);
  const {baseRevision,planDigest,raw}=await inspect(payment('legacy'));
  await post(card('借记卡','New card','new'),payment('new'));
  await expect(api('commit',{baseRevision,planDigest,raw})).rejects.toThrow(/变化|过期/);
  expect(query('accounts')).toHaveLength(1);
  expect(query('walletCards',{id:'legacy'})[0].accountId).toBeUndefined();
  await expect(inspect(payment('legacy'),payment('legacy'))).rejects.toThrow(/相同/);
  expect(query('accounts')).toHaveLength(1);
  await post(payment('legacy'));
  expect(query('walletCards')).toHaveLength(2);
  expect(query('accounts',{query:'Legacy'})).toMatchObject([{accountType:'debit',openingBalanceKnown:false}]);
});

const bankAccount=(name:string)=>add('accounts',{name,accountType:'debit',openingBalanceCents:10000,
  openingDate:'2024-01-01',active:true},name);
const bankDate='2024-03-01';
const source={accountId:'feed',id:'charge',key:sourceKey('feed','charge'),direction:'outflow',kind:'expense',
  category:'dining',cents:1275,date:bankDate,description:'Cafe',raw:{account_id:'feed',transaction_id:'charge',merchant_name:'Cafe'}};
const original={id:'prior',userId:owner,type:'expense',date:bankDate,amount:12.75,category:'food',
  description:'Original',assetAccountId:'d1',assetDate:'2024-03-02'};
const seedLedger=(row:object)=>localStorage.setItem('chronos_transactions',JSON.stringify([{...original,...row}]));
it('guards imported expenses on both charge and posting dates via either ID, allowing a different card',async()=>{
  await post(bankAccount('d1'),bankAccount('d2'));
  seedLedger({sourceType:'statement_import'});
  await expect(inspect(payment('account:d1',bankDate))).rejects.toThrow(/同日同额.*银行/);
  await expect(inspect(add('transactions',{type:'expense',date:'2024-03-02',amount:12.75,category:'food',
    description:'Another',assetAccountId:'d1'}))).rejects.toThrow(/同日同额.*银行/);
  await post(payment('account:d2',bankDate));
  expect(query('transactions')).toHaveLength(2);
});
it('guards linked receipt amounts, individual statement lines, and leaves unrelated manual entries available',async()=>{
  await post(bankAccount('d1'));
  const u=read();
  seedLedger({sourceType:'manual',amount:38.25,statementLines:[
    {accountId:'d1',key:'a',date:bankDate,amountCents:1275},{accountId:'d1',key:'b',date:bankDate,amountCents:2550}]});
  await expect(inspect(payment('account:d1',bankDate))).rejects.toThrow(/同日同额.*银行/);
  seedLedger({sourceType:'manual'});
  write({...u,bankImport:{...emptyBankState(),records:[{state:'applied',source,key:source.key,transactionId:'prior'}]}});
  await expect(inspect(payment('account:d1',bankDate))).rejects.toThrow(/同日同额.*银行/);
  write(u);
  await post(payment('account:d1',bankDate));
  expect(query('transactions')).toHaveLength(2);
});
it('warns about an unposted charge and the finance statement counts only the manual payment',async()=>{
  await post(bankAccount('d1'));
  const u=read(),binding={sourceAccountId:'feed',accountId:'d1',startDate:'2024-01-01'};
  const projectId=PERSONAL_PROJECT;
  write({...normalizeFinanceCatalog(u),bankImport:{...emptyBankState(),accounts:[{id:'feed',type:'depository'}],bindings:[binding],
    rules:[{sourceAccountId:'feed',sourceCategory:'dining',direction:'outflow',category:'food',projectId}],
    records:[{state:'pending',key:source.key,source:{...source,pending:true}}]}});
  expect(bankSpendingPreview(read(),[])).toHaveLength(1);
  const charge=payment('account:d1',bankDate);
  expect((await inspect(charge)).warnings.join('')).toContain('银行暂记');
  await post(charge);
  const ledger=JSON.parse(localStorage.getItem('chronos_transactions')!);
  expect(ledger).toHaveLength(1);
  expect(bankSpendingPreview(read(),ledger)).toHaveLength(0);
});


