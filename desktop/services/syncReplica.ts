import { db, COLLECTION_KEYS } from './db';
import { activeProfile } from './assistantProfile';
import type { Transaction, User } from '../types';
import { workRows } from './workIncome';
import { validateWorkOwners } from './workIncomeIntegrity';
import { financeWrite } from './financeWriteQueue';
import { getDefaultFinanceCategories } from './financeCategories';
import { financeChanged } from './financeCatalog';
import { flushPendingEdits } from './pendingEdits';
import { storageGetRaw, storageSetBatch, flushStorage, storageGeneration } from './storage';
import { assertCollection, assertDebtPaymentLinks } from '../electron/backup-constraints.mjs';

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
function remap(value:any,from:string,to:string):any {
  if (Array.isArray(value)) return value.map(v=>remap(v,from,to));
  if (value===null || typeof value!=='object') return value;
  return Object.fromEntries(Object.entries(value).map(([k,v])=>{
    check(!/^(?:__proto__|constructor|prototype|password|passcodeHash|apiKey|accessToken|refreshToken|clientSecret|authRecoveryHash)$/i.test(k));
    if (k==='userId') { check(v===from); return [k,to]; }
    return [k,remap(v,from,to)];
  }));
}
function read(user:Row,name:string) {return name.split('.').reduce((v,k)=>v?.[k],user);}
function assign(user:Row,name:string,value:any) {
  const [key,sub]=name.split('.');
  const row=sub?(user[key]??={}):user;
  if (value===null) delete row[sub||key]; else row[sub||key]=value;
}
function recordKey(name:string,r:Row) {
  const id=perOwner.has(name)?'@':name==='assistantEntries'?r.batchId:r.id;
  check(typeof id==='string'&&id.trim().length>0);
  return encodeURIComponent(id);
}
type Permission = {scope:'finance'|'journal'|'all'; scopeKeys:{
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
  function add(key:string,v:any) {
    if(v!=null)records.push([key,remap(v,userId,owner)]);
  }
  for (const name of allowed) {
    const rows:Row[]=get(COLLECTION_KEYS[name]);
    assertCollection(name,rows);
    collections[name]=rows;
    for(const row of rows)if(row.userId===userId)add('c/'+name+'/'+recordKey(name,row),row);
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
      v=data;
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
    verifyLedger(collections.transactions.filter(t=>t.userId===userId),user.financeAccountTransfers??[]);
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
    const writes:[string,string][]=[];
    let changed=false;
    for(const name of fields) {
      const key='p/'+name;
      if(!pending.has(key))continue;
      check(name!=='currency','请先核对两端币种 / Currency mismatch');
      let value=remap(pending.get(key),owner,userId);
      if(name==='bankImport' && value) {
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
        const row=remap(remote,owner,userId);
        if(row!==null){
          check(row && typeof row==='object' && !Array.isArray(row)&&(!collection||row.userId===userId));
          check(prefix+recordKey(name,row)===key);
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
        const key=prefix+recordKey(name,row);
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

export async function runSync(userId:string,invoke:Invoke,manual=false,resolveLocal=false) {
  const status=await invoke('status');
  if(!status.enabled || !status.loggedIn || status.needsScope || (!manual && (!status.automatic || (status.lastSuccess &&
      Date.now()-Date.parse(status.lastSuccess)<86_400_000))))return {...status,skipped:true};
  await flushPendingEdits();
  return financeWrite(async()=>{
    await flushStorage();
    const replica=load(userId,status);
    const {token,changes}=await invoke('exchange',{scope:status.scope,records:replica.records,resolveLocal});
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

