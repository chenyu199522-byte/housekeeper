import {beforeEach,describe,it,expect,vi} from 'vitest';
import {runSync} from './syncReplica';
import {bankLedgerId} from './bankLedgerIndex';
import {sourceKey} from './bankSourceAdapter';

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
function init(rows:unknown[],state?:unknown){
  fixture.profile={id:'local',bankImport:state};
  fixture.data.clear();
  fixture.data.set('users',JSON.stringify([fixture.profile]));
  fixture.data.set('tx',JSON.stringify(rows));
}
async function exchange(changes:unknown[]=[]){
  let sent=new Map<string,any>();
  await runSync('local',async(op,p)=>{
    if(op==='status')return {enabled:true,loggedIn:true,scope:'finance',scopeKeys:{
      collections:['transactions','financeDebts'],profileRows:[],fields:['bankImport'],receiptModules:[]}};
    if(op==='exchange'){
      sent=new Map((p as {records:[string,unknown][]}).records);
      return {token:'test',changes};
    }
    if(op==='finish')return {};
    throw Error(op);
  },true);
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
