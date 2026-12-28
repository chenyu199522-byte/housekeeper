import {beforeEach,describe,it,expect,vi} from 'vitest';
import {runSync} from './syncReplica';
import {bankLedgerId} from './bankLedgerIndex';
import {sourceKey} from './bankSourceAdapter';
import {bankSourceFingerprint} from './bankImportState';

const fixture=vi.hoisted(()=>({
  profile:{id:'local'} as Record<string,any>, data:new Map<string,string>(), store:vi.fn()
}));
vi.mock('./db',()=>({db:{createFullBackupPayload:()=>({})},COLLECTION_KEYS:{users:'users',transactions:'tx',financeDebts:'debts'}}));
vi.mock('./assistantProfile',()=>({activeProfile:()=>fixture.profile}));
vi.mock('./financeWriteQueue',()=>({financeWrite:(f:()=>Promise<unknown>)=>f()}));
vi.mock('./financeCatalog',()=>({financeChanged:vi.fn()}));
vi.mock('./pendingEdits',()=>({flushPendingEdits:vi.fn()}));
vi.mock('./storage',()=>({flushStorage:vi.fn(),storageGetRaw:(k:string)=>fixture.data.get(k)??null,
  storageSetBatch:fixture.store,storageGeneration:()=>1}));
vi.mock('./workIncome',()=>({workRows:vi.fn()}));
vi.mock('./workIncomeIntegrity',()=>({validateWorkOwners:vi.fn()}));

const key=sourceKey('acct','tx');
const id=bankLedgerId('local',key);
const imported={id,userId:'local',type:'expense',sourceType:'statement_import',sourceId:key,amount:42,
  assetAccountId:'paid-by',statementLines:[{key}],description:id};
const request='a'.repeat(64);
const control={id:'luna-bank-'+request,digest:'b'.repeat(64),at:'2025-01-01T01:00:00Z',
  result:{request,baseRevision:'c'.repeat(64),portableSources:[key]}};
const bank={records:[{source:{accountId:'acct',id:'tx',key,raw:{transactionId:id}},key,
  transactionId:id,applied:imported}],controlJobs:[control]};
function nativeDesktop() {
  const date='2026-11-11';
  const source={key,accountId:'acct',id:'tx',date,postedDate:date,pending:false,cents:4200,
    direction:'outflow' as const,description:'mock',category:'other',kind:'expense' as const,
    raw:{transaction_id:'tx',account_id:'acct',date,posted_datetime:date,pending:false,amount:42,iso_currency_code:'USD',
      merchant_name:'mock',personal_finance_category_detailed:'other',personal_finance_category_primary:'dining_drinks'}};
  const line={key,fingerprint:bankSourceFingerprint(source),date,amountCents:4200,accountId:'paid-by',merchant:'mock'};
  const tx={...imported,assetDate:date,statementLines:[line]};
  const state={bindings:[{sourceAccountId:'acct',accountId:'paid-by',startDate:'2026-01-01'}],
    records:[{key,transactionId:id,state:'applied',source,applied:structuredClone(tx)}]};
  return {tx,state};
}
function init(rows:unknown[],state?:unknown){
  fixture.profile={id:'local',bankImport:state};
  fixture.data.clear();
  fixture.data.set('users',JSON.stringify([fixture.profile]));
  fixture.data.set('tx',JSON.stringify(rows));
}
async function exchange(changes:unknown[]=[],mirror=false,reviewId?:string,finish?:(payload:unknown)=>void){
  let sent=new Map<string,any>();
  await runSync('local',async(op,p)=>{
    if(op==='status')return {mirror,role:'receiver',enabled:true,loggedIn:true,scope:'finance',scopeKeys:{
      collections:['transactions','financeDebts'],profileRows:['financeAccounts'],fields:['bankImport'],receiptModules:[]}};
    if(op==='exchange'){
      sent=new Map((p as {records:[string,unknown][]}).records);
      return {token:'test',changes};
    }
    if(op==='finish'){finish?.(p);return {};}
    throw Error(op);
  },true,false,reviewId);
  return sent;
}
describe('paired bank identity',()=>{
  beforeEach(()=>{fixture.store.mockClear();});
  const binding={sourceAccountId:'bank-a',accountId:'card-a',startDate:'2026-01-01'};
  it.each([null,{bindings:[]},{bindings:[{...binding,accountId:'card-b'}]},
    {bindings:[{...binding,sourceAccountId:'bank-b'}]},{bindings:[{...binding,startDate:'2025-01-01'}]},
    {bindings:[{...binding,canonicalSourceAccountId:'bank-b'}]}])(
    'never reuses a running local import for a deleted or changed binding %#',async remote=>{
      const source={enabled:true,autoDiscover:true,bindings:[binding]};
      init([],source);
      await expect(exchange([['p/bankImport',remote]])).rejects.toThrow(/pause automatic bank imports/i);
      expect(fixture.store).not.toHaveBeenCalled();
      expect(fixture.profile.bankImport).toBe(source);
    });
  it.each([true,false])('keeps local job settings for an unchanged pairing (enabled=%s)',async enabled=>{
    const second={...binding,sourceAccountId:'bank-b',accountId:'card-b'};
    init([],{enabled,autoDiscover:false,bindings:[binding,second]});
    const original=window.katanos;
    const backup=vi.fn(async()=>({fileName:'copy',digest:'test'}));
    Object.defineProperty(window,'katanos',{configurable:true,value:{assistantEntryBackup:backup,saveSnapshot:vi.fn()}});
    try{
      const sent=await exchange([['p/bankImport',{bindings:[second,binding],enabled:!enabled,autoDiscover:true,records:[]}]]);
      expect(sent.get('p/bankImport')).not.toHaveProperty('enabled');
      expect(sent.get('p/bankImport')).not.toHaveProperty('autoDiscover');
      expect(backup).toHaveBeenCalledOnce();
      expect(fixture.store).toHaveBeenCalledOnce();
      expect(fixture.profile.bankImport).toMatchObject({enabled,autoDiscover:false,records:[]});
    }finally{
      Object.defineProperty(window,'katanos',{configurable:true,value:original});
    }
  });
  it('protects nine enabled local merchant and reward rules even with bank jobs paused',async()=>{
    const rules=Array.from({length:9},(_,i)=>({id:'sample-'+i,enabled:true,preset:i<7?'merchant-expense':'uber-reward'}));
    const local={enabled:false,autoDiscover:true,bindings:[binding],rules:[],classification:{schemaVersion:1,revision:1,rules}};
    init([],local);
    for(const remote of [null,{...local,bindings:[]},{...local,classification:undefined},
      {...local,rules:[{sourceAccountId:'bank-a'}]},
      {...local,classificationPrevious:local.classification},
      {...local,classification:{...local.classification,rules:rules.map((r,i)=>i?r:{...r,enabled:false})}},
      {...local,classification:{...local.classification,rules:rules.slice(1)}}]){
      await expect(exchange([['p/bankImport',remote]],true)).rejects.toThrow(/bank bindings and rules/);
      expect(fixture.store).not.toHaveBeenCalled();
      expect(fixture.profile.bankImport).toEqual(local);
    }
    const original=window.katanos;
    Object.defineProperty(window,'katanos',{configurable:true,value:{assistantEntryBackup:vi.fn(async()=>({fileName:'copy',digest:'test'})),saveSnapshot:vi.fn()}});
    try{
      await exchange([['p/bankImport',{...structuredClone(local),enabled:true,autoDiscover:false,records:[]}]],true);
      expect(fixture.profile.bankImport).toMatchObject(local);
      expect(fixture.store).toHaveBeenCalledOnce();
    }finally{Object.defineProperty(window,'katanos',{configurable:true,value:original});}
  });
  it('keeps explicit empty bindings and local discovery even with a valid mirror review ID',async()=>{
    const local={enabled:false,autoDiscover:true,bindings:[],rules:[]};
    init([],local);
    for(const remote of [null,{...local,bindings:[binding]}]){
      const finish=vi.fn();
      await expect(exchange([['p/bankImport',remote]],true,request,finish)).rejects.toThrow(/bank bindings and rules/);
      expect(finish).toHaveBeenCalledWith({token:'test',error:expect.stringMatching(/bank bindings and rules/)});
      expect(fixture.profile.bankImport).toEqual(local);
    }
    expect(fixture.store).not.toHaveBeenCalled();
  });
  it('cannot invalidate a local binding through a separate account update',async()=>{
    const account={id:binding.accountId,active:true,accountType:'credit'};
    init([],{enabled:false,bindings:[binding]});
    fixture.profile.financeAccounts=[account];
    for(const remote of [null,{...account,deleted:true},{...account,active:false},{...account,accountType:'debit'}]){
      await expect(exchange([['u/financeAccounts/'+binding.accountId,remote]],true)).rejects.toThrow(/bank bindings and rules/);
      expect(fixture.profile.financeAccounts).toEqual([account]);
    }
    expect(fixture.store).not.toHaveBeenCalled();
  });
  it('starts a new receiver with both bank switches off and never writes over a change made during backup',async()=>{
    const original=window.katanos;
    const incoming={enabled:true,autoDiscover:true,bindings:[binding],rules:[]};
    const backup=vi.fn(async()=>({fileName:'copy',digest:'test'}));
    Object.defineProperty(window,'katanos',{configurable:true,value:{assistantEntryBackup:backup,saveSnapshot:vi.fn()}});
    try{
      init([]);
      await exchange([['p/bankImport',incoming]],true);
      expect(fixture.profile.bankImport).toEqual({...incoming,enabled:false,autoDiscover:false});
      fixture.store.mockClear();
      init([],fixture.profile.bankImport);
      backup.mockImplementationOnce(async()=>{
        fixture.data.set('tx','[{"id":"local-change"}]');
        return {fileName:'copy',digest:'test'};
      });
      await expect(exchange([['p/bankImport',incoming]],true)).rejects.toThrow(/Local data changed/);
      expect(fixture.store).not.toHaveBeenCalled();
      expect(fixture.data.get('tx')).toContain('local-change');
    }finally{Object.defineProperty(window,'katanos',{configurable:true,value:original});}
  });
  it('projects only new verified bank IDs and keeps text, raw evidence and local proof unchanged',async()=>{
    init([imported],bank);
    const records=await exchange();
    const alias=bankLedgerId('@paired',key);
    expect(records.get('c/transactions/'+encodeURIComponent(alias))).toMatchObject({id:alias,userId:'@paired',description:id});
    const projected=records.get('p/bankImport');
    expect(projected.records[0]).toMatchObject({transactionId:alias,applied:{id:alias},source:{raw:{transactionId:id}}});
    expect(projected.controlJobs[0].digest).toBe(request);
    expect(control.digest).toBe('b'.repeat(64));
    expect(fixture.store).not.toHaveBeenCalled();
  });
  it('projects a verified desktop posting in both directions without inventing a control job',async()=>{
    const {tx,state}=nativeDesktop();
    init([tx],state);
    const sent=await exchange(), alias=bankLedgerId('@paired',key);
    const receipt=sent.get('p/bankImport');
    expect(receipt).not.toHaveProperty('controlJobs');
    expect(receipt.records[0]).toMatchObject({transactionId:alias,applied:{id:alias},source:{key}});
    expect(sent.get('c/transactions/'+encodeURIComponent(alias))).toMatchObject({id:alias,description:id});
    expect(state.records[0].transactionId).toBe(id);
    init([]);
    const original=window.katanos;
    Object.defineProperty(window,'katanos',{configurable:true,value:{
      assistantEntryBackup:async()=>({fileName:'copy',digest:'test'}),saveSnapshot:vi.fn()}});
    try{
      await exchange([...sent.entries()]);
      const stored=new Map(fixture.store.mock.calls[0][0] as [string,string][]);
      expect(JSON.parse(stored.get('tx')!)).toEqual([tx]);
      expect(JSON.parse(stored.get('users')!)[0].bankImport).toEqual({...state,enabled:false,autoDiscover:false});
    }finally{
      Object.defineProperty(window,'katanos',{configurable:true,value:original});
    }
  });
  it('pauses native projection for changed, unbound, pending, duplicate or foreign evidence',async()=>{
    type Native=ReturnType<typeof nativeDesktop>;
    for (const alter of [
      ({state}:Native)=>{state.records[0].source.raw.amount=42.01},
      ({state}:Native)=>{state.bindings[0].accountId='wrong'},
      ({state}:Native)=>{state.records[0].state='pending'},
      ({state}:Native)=>{state.records.push(state.records[0])},
      ({state}:Native)=>{state.records[0].applied.userId='other'},
      ({state}:Native)=>{state.records[0].transactionId=bankLedgerId('other',key)},
      ({state}:Native)=>{state.records=[]},
      ({tx}:Native)=>{tx.statementLines[0].fingerprint='changed'},
      ({tx}:Native)=>{tx.statementLines[0].amountCents=1},
    ]) {
      const sample=nativeDesktop();
      alter(sample);
      init([sample.tx],sample.state);
      await expect(exchange()).rejects.toThrow(/bank identity/i);
    }
    init([]);
    const {tx,state}=nativeDesktop();
    await expect(exchange([['p/bankImport',state],['c/transactions/'+encodeURIComponent(id),tx]])).rejects.toThrow(/bank identity/i);
    expect(fixture.store).not.toHaveBeenCalled();
  });
  it.each(['posting date','classification'])('retains unresolved review after a %s change without reposting',async change=>{
    const {tx,state}=nativeDesktop(), record=state.records[0], source=record.source;
    record.state='review';
    if(change==='posting date') {
      source.raw.posted_datetime=source.postedDate='2026-11-12';
    } else {
      source.raw.personal_finance_category_detailed=source.category='updated';
      source.raw.personal_finance_category_primary='other';
      Object.assign(source,{kind:'unknown'});
    }
    init([tx],state);
    const sent=await exchange(), alias=bankLedgerId('@paired',key);
    expect(sent.get('p/bankImport').records[0]).toMatchObject({
      state:'review',source,transactionId:alias,applied:{id:alias,assetDate:'2026-11-11',statementLines:tx.statementLines}
    });
    expect(sent.get('c/transactions/'+encodeURIComponent(alias))).toMatchObject({
      id:alias,amount:42,assetDate:'2026-11-11',statementLines:tx.statementLines});
    init([]);
    const original=window.katanos;
    Object.defineProperty(window,'katanos',{configurable:true,value:{
      assistantEntryBackup:async()=>({fileName:'copy',digest:'test'}),saveSnapshot:vi.fn()}});
    try{
      await exchange([...sent.entries()]);
      const stored=new Map(fixture.store.mock.calls[0][0] as [string,string][]);
      expect(JSON.parse(stored.get('tx')!)).toEqual([tx]);
      expect(JSON.parse(stored.get('users')!)[0].bankImport.records).toEqual([record]);
    }finally{
      Object.defineProperty(window,'katanos',{configurable:true,value:original});
    }
  });
  it('never treats changed economic facts, disputed IDs or an unverifiable previous posting as the same review',async()=>{
    type Native=ReturnType<typeof nativeDesktop>;
    for(const alter of [
      ({state}:Native)=>{const s=state.records[0].source;s.cents=4300;s.raw.amount=43},
      ({state}:Native)=>{const s=state.records[0].source;s.raw.amount=-42;Object.assign(s,{kind:'unknown',direction:'inflow'})},
      ({state}:Native)=>{const s=state.records[0].source;s.raw.merchant_name=s.description='different'},
      ({state}:Native)=>{const s=state.records[0].source;s.raw.date=s.date='2026-11-10'},
      ({state}:Native)=>{Object.assign(state.records[0],{identityHold:{reason:'reconnected_source'}})},
      ({state}:Native)=>{Object.assign(state.records[0].source,{postedDate:undefined});delete state.records[0].source.raw.posted_datetime},
      ({state}:Native)=>{state.records[0].applied.statementLines[0].fingerprint='invalid'},
      ({state}:Native)=>{state.records[0].applied.statementLines[0].fingerprint='[]'},
      ({tx}:Native)=>{tx.description='manually edited'},
      ({state}:Native)=>{state.records[0].applied.assetDate='2026-11-12'},
    ]) {
      const sample=nativeDesktop();
      sample.state.records[0].state='review';
      alter(sample);
      init([sample.tx],sample.state);
      await expect(exchange()).rejects.toThrow(/bank identity/i);
    }
    expect(fixture.store).not.toHaveBeenCalled();
  });
  it('keeps manual linked IDs unchanged',async()=>{
    const manual={id:'personal',userId:'local',sourceType:'manual',type:'expense',amount:42,statementLines:[{key}]};
    init([manual],{records:[{key,transactionId:manual.id,applied:manual}]});
    const records=await exchange();
    expect(records.get('c/transactions/personal')).toMatchObject({id:'personal',amount:42});
    expect(records.get('p/bankImport').records[0].transactionId).toBe('personal');
  });
  it('rejects a foreign legacy bank UUID in an incoming packet',async()=>{
    init([]);
    const foreign=bankLedgerId('old-peer',key);
    await expect(exchange([['c/transactions/'+encodeURIComponent(foreign),
      {...imported,id:foreign,userId:'@paired'}]])).rejects.toThrow(/bank identity/i);
    expect(fixture.store).not.toHaveBeenCalled();
  });
  it('does not merge an old and a portable bank source or lose a missing posting',async()=>{
    const legacyKey=sourceKey('acct','legacy');
    init([imported,{...imported,id:bankLedgerId('local',legacyKey),sourceId:legacyKey,statementLines:[{key:legacyKey}]}],bank);
    await expect(exchange()).rejects.toThrow(/bank identity/i);
    init([],bank);
    await expect(exchange()).rejects.toThrow(/bank identity/i);
    init([{...imported,amount:43}],bank);
    await expect(exchange()).rejects.toThrow(/bank identity/i);
    expect(fixture.store).not.toHaveBeenCalled();
  });
  it('refuses a legacy authorization or an altered remote proof',async()=>{
    init([],{controlJobs:[{...control,result:{request,baseRevision:control.result.baseRevision}}]});
    await expect(exchange()).rejects.toThrow(/bank identity/i);
    init([]);
    await expect(exchange([['p/bankImport',{controlJobs:[control]}]])).rejects.toThrow(/bank identity/i);
    expect(fixture.store).not.toHaveBeenCalled();
  });
});
