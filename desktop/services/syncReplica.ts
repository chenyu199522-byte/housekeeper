import { db, COLLECTION_KEYS } from './db';
import { activeProfile } from './assistantProfile';
import type { Transaction, User } from '../types';
import { workRows } from './workIncome';
import { validateWorkOwners } from './workIncomeIntegrity';
import { financeWrite } from './financeWriteQueue';
import { getDefaultFinanceCategories, normalizeFinanceCatalog } from './financeCategories';
import { bankLedgerId } from './bankLedgerIndex';
import { matchesOriginalTransaction, sourceKey, validSourceDate, type SourceTransaction } from './bankSourceAdapter';
import { bankSourceFingerprint } from './bankImportState';
import { financeChanged } from './financeCatalog';
import { flushPendingEdits } from './pendingEdits';
import { storageGetRaw, storageSetBatch, flushStorage, storageGeneration } from './storage';
import { assertCollection, assertDebtPaymentLinks } from '../electron/backup-constraints.mjs';
import { canonical } from '../electron/backup-format.mjs';

type Row = Record<string,any>;
type Invoke = (action:string,payload?:unknown)=>Promise<any>;
type RecordPair = [string,any];
const owner = '@paired';
const perOwner = new Set(['bankRewards','ubLedger','archiveCatalogs']);
const collectionsList = ['events','todos','checklists','habits','journal','books','archives','archiveCatalogs',
  'assistantArchive','bankRewards','ubLedger','transactions','financeDebts','financeRecurring',
  'financeBudgets','financeGoals'] as const;
const profileList = ['financeAccounts','financeAccountTransfers','financeReminders','financeCategoryDefinitions',
  'financeProjects','financeStatementImports','calendarCategories','journalMoods','assistantEntries',
  'reminderBoard.countdowns'] as const;
// Aggregates with internal cross-links travel together. Never copy a whole user
// or mirror the settings that start bank jobs, upload backups or authorize tools.
const fieldsList = ['financeModules.tax','financeModules.points','financeModules.planner','workIncome','rewardAssets',
  'cardFlow','bankImport','financeReminderDismissals','transactionDisplay','financeCategories','moduleData',
  'uberProjectId','uberExchangeRate','reminderBoard.countdownCategories','currency'] as const;
const invalid='同步记录不完整或不安全 / Invalid sync record';
function check(value:unknown,msg=invalid):asserts value { if (!value) throw Error(msg); }
const bankConflict='银行导入编号或回执存在冲突，请核对原始记录 / Incompatible bank identity or receipt. Sync paused.';
const digest=/^[0-9a-f]{64}$/;
// A later observation can put a posted desktop row back in review. Keep both
// snapshots and the unresolved status. Only the posting date and classification
// may differ; account, ID, hold predecessor, transaction date, pending flag,
// cents, direction and description must still match the old exact fingerprint.
function samePosting(state:string,source:SourceTransaction,tx:Row,fingerprint:string) {
  if (state==='applied') return fingerprint===bankSourceFingerprint(source);
  if (state!=='review'||typeof fingerprint!=='string') return false;
  let saved;
  try {saved=JSON.parse(fingerprint);} catch {return false;}
  if (!Array.isArray(saved)||saved.length!==11 || !validSourceDate(saved[4]) ||
      tx.assetDate!==saved[4] || typeof saved[9]!=='string' ||
      !['expense','income','interest','transfer','settlement','unknown'].includes(saved[10])) return false;
  return fingerprint===bankSourceFingerprint({...source,postedDate:saved[4],category:saved[9],kind:saved[10]});
}
// A paired profile has a different local UUID on every device. Use the same
// owner alias as userId, but only for verified, generated bank feed rows.
// Never derive a manual link from an amount, date, or bank account name.
function bankIds(bank:Row|undefined,from:string,to:string) {
  const ids=new Map<string,string>();
  for(const job of bank?.controlJobs??[]) {
    if(!job.id?.startsWith('luna-bank-')||job.result?.portableSources===undefined)continue;
    const {portableSources,request,baseRevision}=job.result;
    check(Array.isArray(portableSources)&&digest.test(request)&&digest.test(baseRevision)&&digest.test(job.digest),bankConflict);
    for(const key of portableSources){
      check(typeof key==='string',bankConflict);
      let source;
      try{source=JSON.parse(key);}catch{throw Error(bankConflict);}
      const before=bankLedgerId(from,key);
      check(Array.isArray(source)&&typeof source[1]==='string'&&source[1]&&typeof source[2]==='string'&&source[2]&&
        key===sourceKey(source[1],source[2])&&!ids.has(before),bankConflict);
      ids.set(before,bankLedgerId(to,key));
    }
  }
  // Desktop bank receipts predate Luna's portableSources marker. An alias
  // requires an exact, posted source, binding and original applied snapshot.
  // No new authorization, bank job or synthetic receipt is persisted.
  const desktop=new Set<string>(), sources=new Set<string>();
  const bindings=new Map<string,string>();
  for(const binding of bank?.bindings??[]) {
    const key=binding.sourceAccountId;
    bindings.set(key,bindings.has(key)?'':binding.accountId);
  }
  for(const r of bank?.records??[]) {
    check(typeof r?.key==='string' && r.key && !sources.has(r.key),bankConflict);
    sources.add(r.key);
    if(!r.transactionId?.startsWith('bank-feed:') || ids.has(r.transactionId))continue;
    const s=r.source, tx=r.applied, line=tx?.statementLines?.[0];
    check(!r.identityHold && !r.ignoredEvidenceConflict && !r.legacyKey &&
      !r.payoutGroup && !r.transferId && !r.ownTransferReceipt && !r.ownTransferDebit &&
      s && s.key===r.key && s.key===sourceKey(s.accountId,s.id) && !s.pending && s.postedDate &&
      matchesOriginalTransaction(s) && r.transactionId===bankLedgerId(from,r.key) &&
      tx?.id===r.transactionId && tx.userId===from && tx.sourceType==='statement_import' && tx.sourceId===r.key &&
      tx.assetAccountId && bindings.get(s.accountId)===tx.assetAccountId && tx.statementLines?.length===1 &&
      line?.key===r.key && line.accountId===tx.assetAccountId && samePosting(r.state,s,tx,line.fingerprint) &&
      line.amountCents===s.cents && Math.round(tx.amount*100)===s.cents &&
      tx.type===(s.direction==='outflow'?'expense':'income'),bankConflict);
    desktop.add(tx.id);
    ids.set(tx.id,bankLedgerId(to,r.key));
  }
  return {ids,desktop};
}
// File hashes already bind the complete export, the source and local account.
// A local preview revision, approval proof and timestamp are device-specific.
// Keep them on their issuing device. Only a zero-write replay marker travels.
function bankReceipts(bank:Row,receiving=false,local?:Row) {
  if(!bank.controlJobs)return bank;
  const previous=new Map<string,Row>((local?.controlJobs??[]).map((job:Row)=>[job.id,job]));
  const seen=new Set<string>();
  const controlJobs=bank.controlJobs.map((job:Row)=>{
    if(!/^luna-bank-[a-f0-9]{64}$/.test(job.id)||job.id!=='luna-bank-'+job.result?.request)return job;
    const {request,portableSources}=job.result;
    check(!seen.has(job.id)&&Array.isArray(portableSources)&&Object.keys(job.result).length===3&&
      Object.keys(job).length===4&&typeof job.at==='string',bankConflict);
    seen.add(job.id);
    const epoch='1970-01-01T00:00:00.000Z';
    if(receiving){
      check(job.digest===request&&job.result.baseRevision===request&&job.at===epoch,bankConflict);
      const prior=previous.get(job.id);
      if(prior){
        check(prior.result?.request===request&&
          JSON.stringify(prior.result.portableSources)===JSON.stringify(portableSources),bankConflict);
        return prior;
      }
      return job;
    }
    return {id:job.id,digest:request,at:epoch,result:{request,baseRevision:request,portableSources}};
  });
  return {...bank,controlJobs};
}
// A local import schedule is only authorized for its original set of bindings.
function bindingKeys(bank?:Row|null) {
  if(!Array.isArray(bank?.bindings))return undefined;
  return JSON.stringify(bank.bindings.map((b:Row)=>JSON.stringify(
    [b.sourceAccountId,b.canonicalSourceAccountId,b.accountId,b.startDate]
  )).sort());
}
function protectReceiverBank(user:Row,pending:Map<string,any>){
  const local=user.bankImport;
  if(!local)return; // A new receiver may bootstrap with both bank switches off.
  const conflict='本机银行绑定或规则不一致，已暂停接收。请核对两端设置。 / Review bank bindings and rules before receiving.';
  if(pending.has('p/bankImport')){
    const source=pending.get('p/bankImport');
    const rules=(bank:Row)=>canonical([bank.rules??[],bank.classification??null,bank.classificationPrevious??null]);
    // An explicitly empty binding list is still a local routing decision.
    const keys=bindingKeys(local);
    check(source&&keys!==undefined&&keys===bindingKeys(source)&&rules(local)===rules(source),conflict);
  }
  // A bound account can change independently of the bankImport aggregate.
  for(const {accountId} of local.bindings??[]){
    const key='u/financeAccounts/'+encodeURIComponent(accountId);
    if(!pending.has(key))continue;
    const before=user.financeAccounts?.find((a:Row)=>a.id===accountId);
    const after=pending.get(key);
    check(before&&after&&!!before.deleted===!!after.deleted&&(before.active!==false)===(after.active!==false)&&
      (before.accountType??'debit')===(after.accountType??'debit'),conflict);
  }
}
function remap(value:any,from:string,to:string,ids?:Map<string,string>):any {
  if (Array.isArray(value)) return value.map(v=>remap(v,from,to,ids));
  if (value===null || typeof value!=='object') return value;
  return Object.fromEntries(Object.entries(value).map(([k,v])=>{
    check(!/^(?:__proto__|constructor|prototype|password|passcodeHash|apiKey|accessToken|refreshToken|clientSecret|authRecoveryHash)$/i.test(k));
    if (k==='userId') { check(v===from); return [k,to]; }
    if (typeof v==='string'&&ids?.has(v)&&(/transactionId$/i.test(k)||
      (k==='id'&&(value.sourceType==='statement_import'||value.module==='transactions'||
        (value.entryId && ['income','expense'].includes(value.type) && Number.isSafeInteger(value.cents))))))return [k,ids.get(v)];
    return [k,remap(v,from,to,k==='raw'?undefined:ids)];
  }));
}
function read(user:Row,name:string) {return name.split('.').reduce((v,k)=>v?.[k],user);}
function assign(user:Row,name:string,value:any) {
  const [key,sub]=name.split('.');
  const row=sub?(user[key]??={}):user;
  if (value===null) delete row[sub||key]; else row[sub||key]=value;
}
function recordKey(name:string,r:Row,ids?:Map<string,string>) {
  const id=perOwner.has(name)?'@':name==='assistantEntries'?r.batchId:
    name==='transactions'?ids?.get(r.id)??r.id:r.id;
  check(typeof id==='string'&&id.trim().length>0);
  return encodeURIComponent(id);
}
type Permission = {mirror?:boolean; role?:string; scope:'finance'|'journal'|'all'; scopeKeys:{
  collections:string[]; profileRows:string[]; fields:string[]; receiptModules:string[];
}};
function portable(name:string,row:Row,permission:Permission) {
  if(name==='financeCategoryDefinitions' && row.system && ['zh','en'].some(lang=>
    getDefaultFinanceCategories(lang).some(c=>c.id===row.id && c.label===row.name))){
    const {name:label,...rest}=row;
    return rest;
  }
  if (name!=='assistantEntries') return row;
  // A remote receipt protects against replay. Local rollback evidence is
  // specific to the originating snapshot and must not authorize remote undo.
  const {batchId,digest,createdAt,applied,undoneAt,targets,moneyDelta}=row;
  if (permission.scope!=='all') {
    const included=(targets as Row[]|undefined)?.filter(t=>permission.scopeKeys.receiptModules.includes(t.module));
    if (!included?.length && !/^mixed:[a-f0-9]{64}$/.test(digest)) return undefined;
    if (!included?.length || included.length!==targets.length) {
      // A partial batch must never report success for operations that weren't
      // shared. Reserve its ID with a nonmatching digest so the entry service
      // rejects replay. No other module's target IDs, labels or deltas travel.
      return {batchId,digest:digest.startsWith('mixed:')?digest:'mixed:'+digest,
        createdAt:'1970-01-01T00:00:00.000Z',applied:0,targets:[],afterRevision:''};
    }
    return {batchId,digest,createdAt,applied,...(undoneAt && {undoneAt}),
      targets:included.map(({module,action,id})=>({module,action,id})),afterRevision:''};
  }
  return JSON.parse(JSON.stringify({batchId,digest,createdAt,applied,undoneAt,targets,moneyDelta,afterRevision:''}));
}
function verifyBankIds(rows:Row[],bank:Row|undefined,userId:string) {
  const {ids,desktop}=bankIds(bank,userId,owner);
  const records=new Map<string,Row>();
  for(const record of bank?.records??[]){
    if(!ids.has(record.transactionId))continue;
    const tx=record.applied;
    check(record.key===record.source?.key&&record.key===sourceKey(record.source.accountId,record.source.id)&&
      record.transactionId===bankLedgerId(userId,record.key)&&!records.has(record.transactionId)&&
      tx?.id===record.transactionId&&tx.userId===userId&&tx.sourceType==='statement_import'&&
      tx.sourceId===record.key,bankConflict);
    records.set(tx.id,record);
  }
  check(records.size===ids.size,bankConflict);
  for(const row of rows){
    if(!ids.has(row.id)){
      // Do not migrate foreign profile IDs or silently accept unmarked aliases.
      check(!row.id?.startsWith('bank-feed:'),bankConflict);
      continue;
    }
    const record=records.get(row.id);
    check(record&&row.sourceType==='statement_import'&&row.sourceId===record.key&&
      row.statementLines?.length===1&&row.statementLines[0].key===record.key&&
      row.assetAccountId===record.applied.assetAccountId&&row.amount===record.applied.amount&&
      row.type===record.applied.type,bankConflict);
    if(desktop.has(row.id)){
      const line=row.statementLines[0],original=record.applied.statementLines[0];
      check(line.accountId===original.accountId && line.amountCents===original.amountCents &&
        line.date===original.date && line.fingerprint===original.fingerprint,bankConflict);
      if(record.state==='review')check(canonical(row)===canonical(record.applied),bankConflict);
    }
    records.delete(row.id);
  }
  check(!records.size,bankConflict);
}
function verifyLedger(rows:Row[],transfers:Row[]) {
  const keys=new Set<string>();
  function unique(k:string) {
    check(!keys.has(k),'银行流水或转账来源重复，合并已暂停 / Duplicate transaction source. Merge paused.');
    keys.add(k);
  }
  for (const row of rows) {
    for (const line of row.statementLines??[]) {check(typeof line.key==='string'&&!!line.key);unique('line/'+line.key);}
    if (row.sourceId && ['bank_reward','statement_import'].includes(row.sourceType))
      unique(JSON.stringify([row.sourceType,row.sourceId]));
  }
  for (const t of transfers) if(t.sourceId) unique('transfer/'+t.sourceId);
}
function load(userId:string,permission:Permission) {
  const {scope,scopeKeys}=permission;
  check(['finance','journal','all'].includes(scope) && scopeKeys);
  const allowed=collectionsList.filter(name=>scopeKeys.collections.includes(name));
  const byId=profileList.filter(name=>scopeKeys.profileRows.includes(name));
  const fields=fieldsList.filter(name=>scopeKeys.fields.includes(name));
  check(allowed.length===scopeKeys.collections.length && byId.length===scopeKeys.profileRows.length &&
    fields.length===scopeKeys.fields.length && Array.isArray(scopeKeys.receiptModules));
  const user:Row=activeProfile(userId);
  const gen=storageGeneration();
  const raw=new Map<string,string|null>();
  const get=(key:string)=>{
    const text=storageGetRaw(key);
    raw.set(key,text);
    return JSON.parse(text??'[]');
  };
  const users:Row[]=get(COLLECTION_KEYS.users);
  get('chronos_current_user');
  const collections:Record<string,Row[]>={};
  const records:RecordPair[]=[];
  const outbound=scope==='journal'?undefined:bankIds(user.bankImport,userId,owner).ids;
  function add(key:string,v:any) {
    if(v!=null)records.push([key,remap(v,userId,owner,outbound)]);
  }
  for (const name of allowed) {
    const rows:Row[]=get(COLLECTION_KEYS[name]);
    assertCollection(name,rows);
    collections[name]=rows;
    for(const row of rows)if(row.userId===userId)add('c/'+name+'/'+recordKey(name,row,outbound),row);
  }
  for(const name of byId) {
    const rows=read(user,name)??[];
    check(Array.isArray(rows));
    for(const r of rows)add('u/'+name+'/'+recordKey(name,r),portable(name,r,permission));
  }
  for(const name of fields) {
    let v=read(user,name);
    if(name==='currency')v??='USD';
    if(name==='bankImport' && v) {
      const {enabled,autoDiscover,...data}=v;
      v=bankReceipts(data);
    }
    add('p/'+name,v);
  }
  function validate(){
    for(const name of allowed)assertCollection(name,collections[name]);
    if(scope==='journal')return;
    assertDebtPaymentLinks(collections.transactions,collections.financeDebts);
    if(user.workIncome){
      workRows(user.workIncome);
      validateWorkOwners([user as User],collections.transactions as Transaction[]);
    }
    const owned=collections.transactions.filter(t=>t.userId===userId);
    verifyLedger(owned,user.financeAccountTransfers??[]);
    verifyBankIds(owned,user.bankImport,userId);
  }
  validate();
  function unchanged(){
    activeProfile(userId);
    check(gen===storageGeneration()&&[...raw].every(([k,v])=>storageGetRaw(k)===v),
      '同步时本机资料有变动，请重试 / Local data changed during sync. Retry.');
  }
  function merge(changes:RecordPair[]) {
    const pending=new Map(changes);
    check(pending.size===changes.length);
    const source=pending.has('p/bankImport')?pending.get('p/bankImport'):user.bankImport;
    // A mirror approval concerns ledger replacement. It cannot authorize
    // replacing the receiver's bank routing or merchant/reward rules.
    if(permission.mirror&&permission.role==='receiver')protectReceiverBank(user,pending);
    if(pending.has('p/bankImport')&&user.bankImport?.enabled){
      const local=bindingKeys(user.bankImport);
      check(local!==undefined && local===bindingKeys(source),
        '银行绑定有变化。请先暂停本机自动导入，核对账户后再同步。 / Bank bindings changed. Pause automatic bank imports on this device and check the accounts before syncing.');
    }
    // An unchanged bank field is already local. Reverse the validated map,
    // instead of interpreting a local receipt as a remote alias.
    const inbound=scope==='journal'?undefined:pending.has('p/bankImport')?
      bankIds(source,owner,userId).ids:new Map([...outbound].map(([id,alias])=>[alias,id]));
    const writes:[string,string][]=[];
    let changed=false;
    for(const name of fields) {
      const key='p/'+name;
      if(!pending.has(key))continue;
      check(name!=='currency','请先核对两端币种 / Currency mismatch');
      let value=remap(pending.get(key),owner,userId,inbound);
      if(name==='bankImport' && value) {
        value=bankReceipts(value,true,user.bankImport);
        value.enabled=user.bankImport?.enabled===true;
        value.autoDiscover=user.bankImport?.autoDiscover===true;
      }
      assign(user,name,value);
      pending.delete(key);
      changed=true;
    }
    function patch(name:string,rows:Row[],collection:boolean) {
      const prefix=(collection?'c/':'u/')+name+'/';
      const items=[...pending].filter(([key])=>key.startsWith(prefix));
      if(!items.length)return;
      const edited=new Map<string,Row|null>();
      for(const [key,remote] of items) {
        const row=remap(remote,owner,userId,inbound);
        if(row!==null){
          check(row && typeof row==='object' && !Array.isArray(row)&&(!collection||row.userId===userId));
          check(prefix+recordKey(name,remote)===key);
          if(name==='financeCategoryDefinitions' && row.system && row.name===undefined){
            row.name=getDefaultFinanceCategories(user.language||'zh').find(c=>c.id===row.id)?.label;
            check(row.name);
          }
          if(name==='assistantEntries')check(typeof row.digest==='string' && row.afterRevision==='' && !row.changes);
        }
        edited.set(key,row);
        pending.delete(key);
      }
      const merged:Row[]=[];
      for(const row of rows){
        if(collection&&row.userId!==userId){merged.push(row);continue;}
        const key=prefix+recordKey(name,row,outbound);
        if(name==='assistantEntries' && edited.has(key) && !portable(name,row,permission))
          throw Error('本机已有其他范围的同名批次 / An unrelated local batch already uses this ID');
        const replacement=edited.has(key)?edited.get(key):row;
        if(replacement)merged.push(replacement);
        edited.delete(key);
      }
      for(const row of edited.values())if(row)merged.push(row);
      check(new Set(merged.filter(r=>!collection||r.userId===userId).map(r=>recordKey(name,r))).size===
        merged.filter(r=>!collection||r.userId===userId).length);
      return merged;
    }
    for(const name of allowed) {
      const rows=patch(name,collections[name],true);
      if(!rows)continue;
      collections[name]=rows;
      writes.push([COLLECTION_KEYS[name],JSON.stringify(rows)]);
    }
    for(const name of byId) {
      const rows=patch(name,read(user,name)??[],false);
      if(!rows)continue;
      assign(user,name,rows);
      changed=true;
    }
    check(!pending.size);
    validate();
    if(changed)writes.push([COLLECTION_KEYS.users,JSON.stringify(users.map(r=>r.id===userId?user:r))],
      ['chronos_current_user',JSON.stringify(user)]);
    return writes;
  }
  return {records,merge,unchanged};
}

// Run the same owner, bank, payroll and link checks as the receiver without
// touching storage. The CLI rechecks inside its SQLite transaction on apply.
export function validateFinanceCutover(userId:string,scopeKeys:Permission['scopeKeys'],changes:RecordPair[]) {
  const replica=load(userId,{scope:'finance',scopeKeys});
  replica.merge(changes);
  replica.unchanged();
}

// Initial profiles may already contain the exact built-in catalog. Treat only
// unmodified defaults as empty. Custom titles, reordering and real entries
// still require a decision before the first one-way replacement.
function mirrorDefaults(records:RecordPair[],permission:Permission) {
  const safe=new Set<string>();
  for(const language of ['zh','en'] as const){
    const clean=normalizeFinanceCatalog({language} as User);
    const defaults=new Map<string,Row>();
    for(const name of ['financeCategoryDefinitions','financeProjects'] as const) {
      for(const row of clean[name]??[])defaults.set('u/'+name+'/'+recordKey(name,row),portable(name,row,permission));
    }
    for(const [key,value] of records){
      if(key==='p/uberProjectId'&&value===clean.uberProjectId)safe.add(key);
      const row=defaults.get(key);
      if(row&&value&&Object.keys(value).length===Object.keys(row).length&&
         Object.keys(row).every(field=>Object.hasOwn(value,field)&&value[field]===row[field]))safe.add(key);
    }
  }
  return [...safe];
}

export async function runSync(userId:string,invoke:Invoke,manual=false,resolveLocal=false,mirrorReviewId?:string) {
  const status=await invoke('status');
  if(mirrorReviewId!==undefined)check(status.mirror===true&&manual&&/^[0-9a-f]{64}$/.test(mirrorReviewId),
    '请先核对这次本地差异 / Review the current local change first.');
  if(!status.enabled || !status.loggedIn || status.needsScope || (!manual && (!status.automatic || (!status.mirror && status.lastSuccess &&
      Date.now()-Date.parse(status.lastSuccess)<86_400_000))))return {...status,skipped:true};
  await flushPendingEdits();
  return financeWrite(async()=>{
    await flushStorage();
    const replica=load(userId,status);
    const mirror=status.mirror?{mirrorDefaults:mirrorDefaults(replica.records,status),
      ...(mirrorReviewId!==undefined?{mirrorReviewId}:{})}:{};
    const {token,changes}=await invoke('exchange',{scope:status.scope,records:replica.records,resolveLocal,...mirror});
    try {
      replica.unchanged();
      if(changes.length){
        const writes=replica.merge(changes);
        const key=Array.from(crypto.getRandomValues(new Uint8Array(32)),n=>n.toString(16).padStart(2,'0')).join('');
        const backup=await window.katanos?.assistantEntryBackup({key,payload:db.createFullBackupPayload()});
        check(backup?.fileName&&backup?.digest,'同步前备份未验证 / Pre-sync backup failed');
        replica.unchanged();
        await storageSetBatch(writes);
        await flushStorage();
        financeChanged();
        for(const name of ['assistant-entry','habits','bank-rewards','ub-ledger'])
          window.dispatchEvent(new Event('katanos:'+name+'-changed'));
        await window.katanos?.saveSnapshot(db.createFullBackupPayload());
      }
    } catch(error) {
      await invoke('finish',{token,error:(error as Error).message||invalid});
      throw error;
    }
    return invoke('finish',{token});
  });
}

