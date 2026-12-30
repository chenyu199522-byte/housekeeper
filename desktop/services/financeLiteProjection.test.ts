// @vitest-environment node
import {it, expect, vi} from 'vitest';
import type {User, Transaction} from '../types';
import {projectLite,optionalLite} from './financeLiteProjection';
import {liteId, validateData} from './financeLiteSchema';
import {emptyBankState, reconcileBankBatch} from './bankImportState';
import {parseFinancesExport} from './bankSourceAdapter';

vi.mock('./storage',()=>({readCollection:(key:string)=>key==='chronos_finance_recurring'?[
  {userId:'owner-private',amount:8.95,type:'expense',frequency:'monthly',description:'Magazine'},
  {userId:'second',amount:79.34,type:'expense',description:'private-other'}
]:[]}));

const day='2025-07-05',published='2025-07-07T03:00:00Z';
const owner='owner-private';
const profile=()=>({
  id:owner,username:'private-name',apiKey:'private-key',currency:'USD',avatar:'private-cover',
  financeAccounts:[
    {id:'private-debit',name:'Pocket',accountType:'debit',openingDate:'2025-01-01',openingBalanceCents:12345,active:true},
    {id:'private-card',name:'Blue',accountType:'credit',openingDate:'2025-01-01',openingBalanceCents:90000,creditLimitCents:100000,
      manualCardValues:{dueDate:'2025-07-25'},manualStatement:{dueDate:'2025-07-25',remainingDueCents:1416},active:true},
  ],
  financeCategoryDefinitions:[{id:'food',name:'Dining',active:true,order:0},{id:'common',name:'Unused system',active:true,order:1,system:true}],
} as User);
function row(id:string,fields:Partial<Transaction>={}):Transaction{
  return {id,userId:owner,type:'expense',amount:9.25,description:'Green Cafe',category:'food',date:day,assetAccountId:'private-debit',...fields};
}
it('exports current cash and debt only, counting each split and transfer leg once and keeping unknowns',async()=>{
  const u=profile();
  u.financeAccounts!.push({id:'missing',name:'Missing',active:true,openingDate:day,openingBalanceCents:0,openingBalanceKnown:false});
  u.financeAccountTransfers=[{id:'private-transfer',amountCents:1234,fromAccountId:'private-debit',toAccountId:'private-card',
    date:day,fromDate:day,toDate:day,liteManual:true}];
  const rows=[row('one',{statementLines:[{key:'private-evidence',accountId:'private-card',amountCents:500,
    merchant:'private-bank',fingerprint:'private-digest',date:day}]}),row('two'),row('hidden',{userId:'second',amount:17})];
  const asset=await projectLite(u,rows,'assets');
  expect(asset.map(r=>r.kind)).toEqual(['account','account','account']);
  expect(asset.map(r=>r.data)).toMatchObject([
    {balance:12345-425-925-1234,debt:null,currency:'USD',asOf:null},
    {balance:null,limit:100000,debt:10000+500-1234,due:1416,dueDate:'2025-07-25'},
    {balance:null,debt:null,limit:null,due:null,asOf:null}
  ]);
  const result=await projectLite(u,rows,'ledger');
  expect(result.filter(r=>r.kind==='account')).toEqual(asset);
  expect(result.filter(r=>r.kind==='transfer')).toMatchObject([{data:{cents:1234,fromId:asset[0].id,toId:asset[1].id,source:'manual',sourceId:null}}]);
  const txs=result.filter(r=>r.kind==='transaction');
  expect(txs).toHaveLength(2);
  expect(txs[0].id).not.toEqual(txs[1].id);
  expect(txs[0].data.splits).toMatchObject([{accountId:asset[1].id,cents:500,date:day}]);
  expect(result.filter(r=>r.kind==='category')).toHaveLength(1);
  expect(JSON.stringify(result)).not.toMatch(/private|second|common|Unused system/);
  for(const r of result)validateData(r.kind,r.data);
});
it('keeps reliable bank amounts authoritative and never guesses missing amounts from available credit',async()=>{
  const u=profile(),card=u.financeAccounts![1];
  card.bankSynced=true;
  card.bankSnapshots=[{provider:'finances',institution:'private-issuer',accountType:'credit',currency:'USD',sourceAccountId:'private-feed',
    observedAt:published,currentCents:2071,availableCents:88770,limitCents:100000,statement:{remainingDueCents:120,dueDate:'2025-07-25'}}];
  const read=async()=>(await projectLite(u,[row('purchase',{assetAccountId:card.id})],'assets'))[1].data;
  expect(await read()).toMatchObject({debt:2071,due:120,balance:null,asOf:published});
  card.bankSnapshots[0].currentCents=null;
  expect(await read()).toMatchObject({debt:null,balance:null});
});
it('keeps work references opaque, paid receipts unique and unposted wages read-only',async()=>{
  const u=profile();
  u.workIncome={version:1,revision:2,jobs:[{kind:'salary',id:'private-job',name:'private-job',config:{salary:'9000',basis:'年薪',cycle:'每月',payday:'月末'}}],
    entries:[{id:'private-period',jobId:'private-job',date:day,title:'private-title',values:{gross:'340',paid:'已到账'}}],
    links:[{id:'private-linked',type:'income',entryId:'private-period',cents:12750}]};
  const tx=row('private-linked',{type:'income',sourceType:'manual',sourceId:'work:private-period:income:12750',description:'private-job · private-title',
    amount:127.5,sourceDetails:{keys:'private-detail'}});
  const projected=await projectLite(u,[tx],'ledger');
  expect(projected.filter(r=>r.kind==='transaction').map(t=>t.data)).toMatchObject([
    {type:'income',source:'work',sourceId:await liteId('source',tx.sourceId!),cents:12750,previewOnly:false},
    {type:'income',source:'work',cents:21250,previewOnly:true}
  ]);
  expect(JSON.stringify(projected)).not.toContain('private');
  u.workIncome.links[0].cents=34000;tx.amount=340;
  expect((await projectLite(u,[tx],'ledger')).filter(r=>r.kind==='transaction')).toHaveLength(1);
});
it('exports the existing read-only pending and matched refund views without any bank payload',async()=>{
  const u=profile();
  const binding={sourceAccountId:'private-feed',accountId:'private-card',startDate:'2025-01-01'};
  u.financeProjects=[{id:'project:personal',role:'personal',name:'Personal',order:0,active:true}];
  u.bankImport={...emptyBankState(),enabled:true,bindings:[binding],classification:{schemaVersion:1,revision:1,rules:[
    {id:'dining',enabled:true,preset:'dining',...binding,description:'Cafe',descriptionField:'merchant_name',category:'food',projectId:'project:personal'}
  ]}};
  const bank=(id:string,amount:number,pending=false)=>({
    account_id:'private-feed',transaction_id:id,amount,iso_currency_code:'USD',date:day,name:'Cafe',merchant_name:'Cafe',pending,
    posted_datetime:pending?undefined:'2025-07-06',personal_finance_category_primary:'dining_drinks',
    personal_finance_category_detailed:'dining_drinks_restaurants',personal_finance_category_confidence_level:'HIGH',
  });
  const transactions=[bank('private-sale',45),{...bank('private-hold',11,true),name:'Diner',merchant_name:'Diner'},
    {...bank('private-credit',-10),refund_of_transaction_id:'private-sale'}];
  const batch=parseFinancesExport({export_schema_version:'1.0',source:{name:'Finances',dataset:'transactions',coverage:{is_complete_for_query:true}},
    accounts:[{account_id:'private-feed',name:'Personal',institution_name:'Bank',type:'credit'}],transactions,
    fetched_at:published,scope:{start_date:day,end_date:'2025-07-06',filter_field:'date',inclusive:true,has_more:false,returned_rows:3}});
  const out=reconcileBankBatch(u,[],batch);
  const projected=await projectLite({...u,bankImport:out.state,financeAccounts:out.financeAccounts},out.rows,'ledger');
  const posted=projected.find(r=>r.data.type==='expense'&&r.data.status==='posted')!;
  expect(posted).toBeDefined();
  expect(projected.find(r=>r.data.status==='pending')?.data).toMatchObject({cents:1100,status:'pending',previewOnly:true});
  expect(projected.find(r=>r.data.type==='refund')?.data).toMatchObject({cents:1000,refundForId:posted.id,previewOnly:true});
  expect(JSON.stringify(projected)).not.toContain('private-');
});
it('round-trips imported aliases without hashing twice or appending a second bank posting',async()=>{
  const u=profile(),saved=await liteId('transaction','synthetic'),source=await liteId('source','synthetic');
  const m=row(saved,{liteNote:'Own note',liteOrigin:{source:'work',status:'posted',sourceId:source,refund:false}});
  const tx=(await projectLite(u,[m],'ledger')).find(r=>r.kind==='transaction')!;
  expect(tx).toMatchObject({id:saved,data:{source:'work',sourceId:source,note:'Own note'}});
  expect(await projectLite(u,[m],'ledger')).toEqual(await projectLite(u,[m],'ledger'));
});
it('rejects malformed amounts and non-existent account links, redacts payment numbers and credentials',async()=>{
  const u=profile();
  await expect(projectLite(u,[row('one',{amount:1.234})],'ledger')).rejects.toThrow();
  await expect(projectLite(u,[row('one',{assetAccountId:'unknown'})],'ledger')).rejects.toThrow();
  const raw='0000 0000 0000 0000';
  const projected=await projectLite(u,[row('one',{description:'Sample '+raw,liteNote:'token=private-test private-tail'}),
    row('two',{description:'1111–1111–1111–1111',liteNote:'口令：private-label private-suffix'})],'ledger');
  expect(JSON.stringify(projected)).not.toContain(raw);
  expect(JSON.stringify(projected)).not.toMatch(/private-|1111–/);
});
it('measures optional summaries in isolation, excluding other profiles and raw attachments',()=>{
  const u=profile();
  u.cardFlow={walletProfiles:[{nodeId:'private-card',revision:1,memo:'private-memo',usage:[{id:'private-id',period:'year',date:day,origin:'manual',amountCents:150}],
    offers:[{id:'private-offer',title:'Cafe',terms:'private-terms',rewardCents:100}]}]} as User['cardFlow'];
  u.rewardAssets={accounts:[{accountId:'private-card',unit:'MR'}],changes:[],vouchers:[]};
  const modules=optionalLite(u,[]);
  expect(modules.map(m=>[m.id,m.records.length])).toEqual([['benefits',1],['offers',1],['points',1],['subscriptions',1]]);
  expect(JSON.stringify(modules)).not.toContain('private');
});
