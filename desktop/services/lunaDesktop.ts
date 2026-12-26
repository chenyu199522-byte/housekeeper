// Only the CLI bundle exports this adapter. Its reader has already checked the
// original desktop envelope and seal. No filesystem, IPC or sync calls here.
import {assertCollection, assertDebtPaymentLinks, ownerOf} from '../electron/backup-constraints.mjs';
import {COLLECTION_KEYS, type BackupPayload} from './db';
import {CURRENT_USER, getCurrentUserValue} from './currentUser';
import {readCollection, storageGetRaw, storageSetBatch} from './storage';
import {validateModuleData} from './recordModules';
import {validateArchiveCatalogs, validateArchiveReferences, validateArchives} from './archives';
import {validateArchivedItems} from './assistantArchive';
import {validateState} from './bank-rewards/logic';
import {validateUBState} from './ub-ledger/migration';
import {workRows} from './workIncome';
import {ambiguousWorkTransactions, validateWorkOwners} from './workIncomeIntegrity';
import {bankLedgerId} from './bankLedgerIndex';
import {sourceKey} from './bankSourceAdapter';

type Data = Required<NonNullable<BackupPayload['data']>>;
const collections = Object.keys(COLLECTION_KEYS) as (keyof Data)[];
const excluded = ['apiKey','password','passcodeHash','passcodeEnabled','authRecoveryHash','securityQuestionId',
  'securityAnswer','lockEnabled','lockPin','lockTimeoutMinutes','backupSettings'] as const;
const invalid = '旧备份记录编号、来源或归属无效或重复，已停止转换。';
function check(value:unknown, message=invalid): asserts value {
  if (!value) throw Error(message);
}
const identifier = (v:unknown): v is string => typeof v==='string' && !!v.trim();

// Nested snapshots (including undo evidence) must not smuggle a different
// profile or a credential into either the live copy or a future sync.
function inspect(value:unknown, owner:string) {
  if (value===null || typeof value!=='object') return;
  if (Array.isArray(value)) {
    for (const row of value) inspect(row,owner);
    return;
  }
  for (const [key,item] of Object.entries(value)) {
    check(!/^(?:__proto__|constructor|prototype|api[_-]?key|password|passcodeHash|authRecoveryHash|lockPin|securityAnswer|access[_-]?token|refresh[_-]?token|client[_-]?secret|authorization|private[_-]?key)$/i.test(key),
      '备份包含不安全的字段或凭据，已停止转换。');
    if (key==='userId') check(item===owner);
    inspect(item,owner);
  }
}

function unique(rows:unknown, field='id') {
  if (rows===undefined) return;
  check(Array.isArray(rows));
  const ids=new Set<string>();
  for (const row of rows) {
    const id=row?.[field];
    check(identifier(id)&&!ids.has(id));
    ids.add(id);
  }
}

function validateLedger({users:[user],transactions}:Data) {
  for (const rows of [user.financeAccounts,user.financeAccountTransfers,user.financeCategoryDefinitions,
    user.financeProjects,user.financeReminders,user.financeStatementImports,user.reminderBoard?.countdowns,
    user.cardFlow?.nodes,user.cardFlow?.records,user.calendarCategories,user.journalMoods]) unique(rows);
  unique(user.cardFlow?.walletProfiles,'nodeId');
  for (const wallet of user.cardFlow?.walletProfiles??[]) unique(wallet.offers);
  unique(user.assistantEntries,'batchId');
  for (const r of user.assistantEntries??[]) {
    check(/^[\w.-]{1,120}$/.test(r.batchId) && typeof r.digest==='string' && /^(?:mixed:)?[0-9a-f]{64}$/.test(r.digest)
      && Number.isSafeInteger(r.applied) && r.applied>=0 && Number.isFinite(Date.parse(r.createdAt)));
  }

  // sourceId and statementLines may describe the SAME source on one row.
  // Reject a second posting, never infer equivalence from amount or date.
  check(!ambiguousWorkTransactions(transactions).size);
  const origins=new Set<string>(), bankKeys=new Set<string>();
  for (const tx of transactions) {
    unique(tx.statementLines,'key');
    for (const line of tx.statementLines??[]) {
      check(Number.isSafeInteger(line.amountCents) && line.amountCents>=0);
      bankKeys.add(line.key);
    }
    if (tx.sourceId && ['statement_import','bank_reward','uber_daily'].includes(tx.sourceType)) {
      check(identifier(tx.sourceId));
      const key=JSON.stringify([tx.sourceType,tx.sourceId]);
      check(!origins.has(key));
      origins.add(key);
      if (tx.sourceType==='statement_import') bankKeys.add(tx.sourceId);
    }
    if (tx.id.startsWith('bank-feed:')) {
      check(tx.sourceType==='statement_import' && identifier(tx.sourceId) && tx.id===bankLedgerId(user.id,tx.sourceId));
    }
  }
  for (const t of user.financeAccountTransfers??[]) {
    check(Number.isSafeInteger(t.amountCents) && t.amountCents>0 && identifier(t.fromAccountId)
      && identifier(t.toAccountId) && t.fromAccountId!==t.toAccountId);
    if (t.sourceKeys!==undefined) check(Array.isArray(t.sourceKeys));
    for (const key of t.sourceKeys??[]) {
      check(identifier(key)&&!bankKeys.has(key));
      bankKeys.add(key);
    }
  }
  const bank=user.bankImport;
  if (bank!==undefined) {
    check(Array.isArray(bank.records)&&Array.isArray(bank.bindings)&&Array.isArray(bank.jobs)&&
      Array.isArray(bank.rules)&&Array.isArray(bank.accounts));
    unique(bank.accounts);
    unique(bank.bindings,'sourceAccountId');
    unique(bank.records,'key');
    unique(bank.jobs,'key');
    unique(bank.controlJobs);
    for (const {key,source,state} of bank.records) {
      check(identifier(source?.accountId) && identifier(source.id) && source.key===key &&
        key===sourceKey(source.accountId,source.id) && Number.isSafeInteger(source.cents) && source.cents>=0 &&
        ['pending','review','applied','ignored','replaced'].includes(state));
    }
  }
}

export function prepareLunaDesktop(payload:BackupPayload, selected?:string) {
  const raw=payload.data;
  check(Array.isArray(raw?.users)&&raw.users.length>0);
  const userId=selected??(raw.users.length===1?raw.users[0].id:undefined);
  check(userId && /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(userId) && !/^(?:constructor|prototype)$/i.test(userId),
    '请使用 --user 明确选择一个可用的原资料编号。');
  check(raw.users.filter(user=>user.id===userId).length===1,'所选资料不存在或编号重复。');
  check(Object.keys(raw).every(name=>Object.hasOwn(COLLECTION_KEYS,name)), '备份含未知集合，已停止转换。');
  const data=Object.fromEntries(collections.map(name=>{
    const source=raw[name]===undefined && name==='assistantArchive'?[]:raw[name];
    check(Array.isArray(source));
    const rows=source.filter(row=>ownerOf(name,row)===userId);
    assertCollection(name,rows,{target:userId});
    return [name,structuredClone(rows)];
  })) as Data;

  const user=data.users[0], omitted:string[]=[];
  // Device permissions never follow a profile. Keep historical evidence,
  // including the encrypted legacy vault, as opaque rows without opening it.
  for (const key of excluded) if (Object.hasOwn(user,key)) {
    delete user[key];
    omitted.push(key);
  }
  if (payload.extras!==undefined) omitted.push('extras');
  if (user.bankImport!==undefined) {
    check(user.bankImport && typeof user.bankImport==='object' && !Array.isArray(user.bankImport));
    for (const key of ['enabled','autoDiscover'] as const) {
      if (!Object.hasOwn(user.bankImport,key)) continue;
      if (user.bankImport[key]!==false) omitted.push('bankImport.'+key);
      user.bankImport[key]=false;
    }
  }
  inspect(data,userId);
  validateModuleData(user.moduleData);
  validateArchiveCatalogs(data.archiveCatalogs);
  validateArchives(data.archives);
  validateArchiveReferences(data.archives,data.archiveCatalogs);
  validateArchivedItems(data.assistantArchive);
  for (const state of data.bankRewards) validateState(state);
  for (const state of data.ubLedger) validateUBState(state);
  if (user.workIncome!==undefined) {
    workRows(user.workIncome);
    // Check links against the unfiltered backup before discarding other owners.
    validateWorkOwners([user],raw.transactions);
  }
  assertDebtPaymentLinks(data.transactions,data.financeDebts);
  validateLedger(data);
  return {userId,data,omitted};
}

// Unlike scoped desktop exports, read every physical row and require every
// collection to exist, so neither missing nor foreign data can be hidden.
export function exportLunaDesktop():Data {
  const current=getCurrentUserValue();
  check(current?.id);
  const data=Object.fromEntries(collections.map(name=>{
    const key=COLLECTION_KEYS[name];
    check(storageGetRaw(key)!==null,'目标资料缺少集合，已停止核对。');
    const rows=readCollection<{userId?:string;id?:string}>(key);
    assertCollection(name,rows,{target:current.id});
    return [name,rows];
  })) as Data;
  check(data.users.length===1 && JSON.stringify(data.users[0])===JSON.stringify(current));
  return data;
}

export async function importLunaDesktop(payload:BackupPayload, selected?:string) {
  const {userId,data,omitted}=prepareLunaDesktop(payload,selected);
  const current=getCurrentUserValue();
  check(current?.id===userId && window.localStorage.length===2 &&
    Object.keys(current).every(key=>['id','username','language','currency','modulesConfig'].includes(key)) &&
    storageGetRaw(COLLECTION_KEYS.users)===JSON.stringify([current]),'只能转换到全新、同编号的隔离资料。');
  // Keep exact saved ledger rows and IDs. Ordinary desktop restore may
  // reclassify income and recreate Uber rows. No such inference is permitted.
  const entries=collections.map((name):[string,string]=>[COLLECTION_KEYS[name],JSON.stringify(data[name])]);
  entries.push([CURRENT_USER,JSON.stringify(data.users[0])]);
  await storageSetBatch(entries);
  for (const [key,value] of entries) check(storageGetRaw(key)===value,'资料写后核对失败。');
  return {userId,data:exportLunaDesktop(),omitted};
}
