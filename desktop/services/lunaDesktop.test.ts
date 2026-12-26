import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {webcrypto} from 'node:crypto';
import {db,COLLECTION_KEYS} from './db';
import {CURRENT_USER} from './currentUser';
import {emptyBankState} from './bankImportState';
import {sourceKey} from './bankSourceAdapter';
import {bankLedgerId} from './bankLedgerIndex';
import {getAssistantBatchResult} from './assistantEntry';
import {exportLunaDesktop,importLunaDesktop,prepareLunaDesktop} from './lunaDesktop';

const owner='fixture-selected', foreign='fixture-other', now='2026-11-01T00:00:00Z';
const key=sourceKey('mock','posted-1'), id=bankLedgerId(owner,key);
const blank={id:owner,username:'Luna',currency:'USD',language:'zh'};
beforeEach(()=>{
  vi.stubGlobal('crypto',webcrypto);
  localStorage.clear();
  localStorage.setItem(CURRENT_USER,JSON.stringify(blank));
  localStorage.setItem(COLLECTION_KEYS.users,JSON.stringify([blank]));
});
afterEach(()=>{localStorage.clear();vi.unstubAllGlobals()});

function source() {
  const backup=db.createFullBackupPayload();
  const {data}=backup;
  const second={id:foreign,username:'other-profile'};
  backup.currentUser=second;
  data.users.unshift(second);
  const user=data.users[1];
  user.password='sample-legacy-field';
  user.avatar='data:image/png;base64,iVBORw0KGgo=';
  user.assistantEntries=[{batchId:'batch-1',digest:'d'.repeat(64),createdAt:now,applied:1,afterRevision:'b'.repeat(64)}];
  user.bankImport={...emptyBankState(),enabled:true,autoDiscover:true,records:[{
    key,observedAt:now,state:'applied',transactionId:id,
    source:{key,id:'posted-1',accountId:'mock',date:'2026-11-01',pending:false,cents:721,
      kind:'expense',direction:'outflow',category:'other',description:'mock',raw:{}},
  }]};
  const tx={userId:owner,type:'expense' as const,amount:7.21,date:'2026-11-01',category:'other',description:'mock',createdAt:now};
  data.transactions.push({...tx,id,sourceType:'statement_import',sourceId:key,
    statementLines:[{key,fingerprint:'sample',amountCents:721,accountId:'local',date:tx.date,merchant:'mock'}]},
    {...tx,id:'second',sourceType:'manual'},{...tx,id:'third',userId:foreign});
  data.journal.push({id:'journal',userId:owner,date:tx.date,content:'原文\n不变'},
    {id:'other',userId:foreign,date:tx.date,content:'other-only'});
  data.vault.push({userId:owner,data:'opaque',dataIV:'i',wrappedKeySalt:'s',wrappedKeyIV:'i',
    wrappedKey:'w',recoveryKey:'r',recoveryIV:'i',recoverySalt:'s'});
  backup.extras.appLocalStorage.luna_local_zone_v1='UTC';
  return backup;
}

it('keeps only the selected owner, embedded values, opaque legacy rows and receipts without enabling automation',async()=>{
  const backup=source(), original=structuredClone(backup);
  expect(()=>prepareLunaDesktop(backup)).toThrow(/--user/);
  expect(()=>prepareLunaDesktop(backup,'unknown')).toThrow();
  const plan=prepareLunaDesktop(backup,owner);
  expect(plan.omitted).toEqual(['password','extras','bankImport.enabled','bankImport.autoDiscover']);
  expect(localStorage.length).toBe(2);
  const result=await importLunaDesktop(backup,owner);
  expect(result).toEqual(plan);
  expect(backup).toEqual(original);
  const data=exportLunaDesktop();
  expect(Object.keys(data)).toEqual(Object.keys(COLLECTION_KEYS));
  expect(data.transactions).toEqual(original.data.transactions.slice(0,2));
  expect(data.users[0].bankImport).toEqual({...original.data.users[1].bankImport,enabled:false,autoDiscover:false});
  expect(data.users[0].avatar).toBe(original.data.users[1].avatar);
  expect(data.vault).toEqual(original.data.vault);
  expect(data.journal).toEqual(original.data.journal.slice(0,1));
  expect(JSON.stringify(data)).not.toMatch(/other-only|other-profile|sample-legacy-field/);
  expect(localStorage.getItem('luna_local_zone_v1')).toBeNull();
  expect(getAssistantBatchResult(owner,'batch-1').applied).toBe(1);
  await expect(importLunaDesktop(backup,owner)).rejects.toThrow(/全新/);
  expect(exportLunaDesktop()).toEqual(data);
});

it('rejects duplicate or cross-owner source evidence and nested secrets before writing',async()=>{
  const transfer={id:'move',date:'2026-11-01',fromAccountId:'from',toAccountId:'to',amountCents:721};
  for (const alter of [
    (b:ReturnType<typeof source>)=>{b.data.transactions[1].statementLines=b.data.transactions[0].statementLines},
    (b:ReturnType<typeof source>)=>{b.data.users[1].financeAccountTransfers=[{...transfer,sourceKeys:[key]}]},
    (b:ReturnType<typeof source>)=>{b.data.users[1].financeAccountTransfers=[
      {...transfer,sourceKeys:['bank-a','bank-b']},{...transfer,id:'next',sourceKeys:['bank-a','bank-c']}]},
    (b:ReturnType<typeof source>)=>{b.data.transactions[0].id=bankLedgerId(foreign,key)},
    (b:ReturnType<typeof source>)=>{b.data.users[1].bankImport.records[0].source.id='changed'},
    (b:ReturnType<typeof source>)=>{b.data.users[1].bankImport.records[0].source.raw.access_token='synthetic'},
    (b:ReturnType<typeof source>)=>{b.data.users[1].bankImport.records[0].applied=b.data.transactions[2]},
    (b:ReturnType<typeof source>)=>{b.data.users[1].assistantEntries.push(b.data.users[1].assistantEntries[0])},
  ]) {
    const backup=source();
    alter(backup);
    await expect(importLunaDesktop(backup,owner)).rejects.toThrow();
    expect(localStorage.length).toBe(2);
    expect(JSON.parse(localStorage.getItem(CURRENT_USER))).toEqual(blank);
  }
});

it('rejects a missing or foreign collection on readback',async()=>{
  const backup=source();
  await importLunaDesktop(backup,owner);
  localStorage.removeItem(COLLECTION_KEYS.journal);
  expect(()=>exportLunaDesktop()).toThrow(/缺少集合/);
  localStorage.setItem(COLLECTION_KEYS.journal,JSON.stringify(backup.data.journal));
  expect(()=>exportLunaDesktop()).toThrow(/归属/);
});
