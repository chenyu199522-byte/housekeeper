import type {User,Transaction,FinanceAssetAccount,FinanceAccountTransfer,FinanceRecurring} from '../types';
import {assertCollection} from '../electron/backup-constraints.mjs';
import {normalizeFinanceCatalog} from './financeCategories';
import {accountTotals,validateAccountLink,bankOwnsTransfer} from './financeAccountModel';
import {classifyIncome} from './financeIncome';
import {localDateKey} from './localDate';
import {projectLite} from './financeLiteProjection';
import {canonicalLite,decodeFile,liteHash,liteId,validateData,type LiteScope,type LiteRecord,type LiteFile,type LiteItem,type LiteData} from './financeLiteSchema';

export type LiteStats={scope:LiteScope;count:number;rawSize:number;compressedSize:number;fileSize:number;at:string;mode:'full'|'delta';direction:'export'|'import'};
export type BalanceView={name:string;currency:string;balance:number|null;debt:number|null;due:number|null;limit:number|null;dueDate:string|null;asOf:string|null};
export type Counts={added:number;modified:number;deleted:number;duplicates:number;conflicts:number;skipped:number;issues:string[];balances:BalanceView[];first:boolean};
type Pin={version:string;hash:string|null;at:string;present?:string[]};
const mutable=['accountId','postedDate','merchant','note','fromDate','toDate'];
function populated(d:LiteData){return mutable.filter(k=>d[k]!=null&&d[k]!=='');}
type Cursor={head:number;pins:Record<string,Pin>};
export type LiteState={
  ledgerId:string;streamId:string;assets?:Cursor;ledger?:Cursor;last?:LiteStats;
  snapshots:LiteItem[];receipts:Record<string,string>;
};
const key=(r:Pick<LiteItem,'kind'|'id'>)=>r.kind+':'+r.id;
const hash=(d:LiteData)=>liteHash(canonicalLite(d));
const own=(user:User,rows:Transaction[])=>rows.filter(t=>t.userId===user.id);
const cloneState=async (user:User):Promise<LiteState>=>user.financeLite?structuredClone(user.financeLite):{
  ledgerId:await liteId('book',user.id),streamId:crypto.randomUUID(),snapshots:[],receipts:{}
};
async function current(user:User,rows:Transaction[],scope:LiteScope){
  const items=await projectLite(user,own(user,rows),scope);
  if(scope==='ledger')items.push(...(user.financeLite?.snapshots??[]));
  const map=new Map<string,{row:LiteItem;hash:string}>();
  for(const item of items){
    if(map.has(key(item)))throw Error('同一账户内的记录标识重复，无法安全导出');
    validateData(item.kind,item.data);
    map.set(key(item),{row:item,hash:await hash(item.data)});
  }
  return map;
}
export async function planExport(user:User,rows:Transaction[],scope:LiteScope,full=false){
  const state=await cloneState(user),previous=state[scope];
  const complete=full||!previous,now=new Date().toISOString();
  const cursor:Cursor={head:(previous?.head||0)+1,pins:{...previous?.pins}};
  const items=await current(user,rows,scope);
  const file:LiteFile={format:'housekeeper.finance',version:1,scope,ledgerId:state.ledgerId,streamId:state.streamId,batchId:crypto.randomUUID(),
    mode:complete?'full':'delta',baseVersion:complete?0:previous.head,targetVersion:cursor.head,exportedAt:now,records:[]};
  for(const [k,{row,hash:digest}] of items){
    const pin=previous?.pins[k];
    const same=pin?.hash===digest;
    if(!complete&&same)continue;
    const version=same?pin.version:crypto.randomUUID(),changedAt=same?pin.at:now;
    const present=populated(row.data);
    const clear=pin&&row.data.source==='manual'?(pin.present||[]).filter(name=>!present.includes(name)):[];
    const data={...row.data};
    for(const field of clear)delete data[field];
    file.records.push({...row,data,...(clear.length?{clear}:{}),version,changedAt,op:'put',baseVersion:same?null:pin?.version??null});
    cursor.pins[k]={version,hash:digest,at:changedAt,present};
  }
  for(const [k,pin] of Object.entries(previous?.pins||{})){
    if(items.has(k)||pin.hash===null)continue;
    const [kind,id]=k.split(':') as [LiteItem['kind'],string];
    const version=crypto.randomUUID();
    file.records.push({kind,id,op:'delete',baseVersion:pin.version,version,changedAt:now});
    cursor.pins[k]={version,hash:null,at:now};
  }
  if(!complete&&!file.records.length)return null;
  if(complete&&previous&&file.records.every(r=>previous.pins[key(r)]?.version===r.version))
    cursor.head=file.targetVersion=previous.head;
  decodeFile(file);
  state[scope]=cursor;
  state.receipts[file.batchId]=await liteHash(canonicalLite(file));
  return {file,state};
}
function patchData(r:LiteRecord,local?:LiteData){
  const d={...local};
  for(const [name,value] of Object.entries(r.data||{})){
    // A null observation has no authority to erase an existing value.
    if(!local||value!==null&&(value!==''||!local[name]))d[name]=value;
  }
  for(const name of r.clear||[])d[name]=name==='splits'?[]:name==='merchant'||name==='note'?'':null;
  validateData(r.kind,d);
  return d;
}
async function localIds(user:User,rows:Transaction[]){
  const ids=new Map<string,string>();
  const index=async(kind:LiteItem['kind'],list:{id:string}[])=>{
    for(const t of list){
      const id=kind+':'+await liteId(kind,t.id);
      if(ids.has(id))throw Error('本地标识不唯一，已停止合并');
      ids.set(id,t.id);
    }
  };
  await index('transaction',own(user,rows));
  await index('account',user.financeAccounts||[]);
  await index('transfer',user.financeAccountTransfers||[]);
  await index('category',user.financeCategoryDefinitions||[]);
  return (kind:LiteItem['kind'],id:string)=>ids.get(kind+':'+id)??id;
}
function requireLink(ok:unknown):asserts ok{if(!ok)throw Error('记录缺少必要的账户、分类或来源，已停止合并');}
function locked(user:User,t:Transaction,plans:FinanceRecurring[]){
  return t.userId!==user.id||t.sourceType&&t.sourceType!=='manual'||!!t.sourceId||!!t.repaymentDebtId||!!t.ubDailyExpense||
    !!t.statementLines?.length||!!t.migratedExpenseCorrection||!!t.liteOrigin&&t.liteOrigin.source!=='manual'||
    user.workIncome?.links.some(l=>l.id===t.id)||user.bankImport?.records.some(r=>r.transactionId===t.id)||plans.some(p=>p.userId===user.id&&p.expenseLinks?.some(l=>l.transactionId===t.id));
}
function snapshot(d:LiteData){return d.previewOnly===true||d.status==='pending'||d.type==='refund';}
type Change={record:LiteRecord;data?:LiteData;prior?:LiteData};
type Lookup=Awaited<ReturnType<typeof localIds>>;
const same=(a:unknown,b:unknown)=>canonicalLite(a)===canonicalLite(b);
function linkedData(user:User,d:LiteData,get:Lookup){
  const account=(id:unknown)=>get('account',id as string);
  const category=(id:unknown)=>get('category',id as string);
  if(d.accountId)requireLink(user.financeAccounts?.some(a=>a.id===account(d.accountId)));
  if(d.categoryId)requireLink(user.financeCategoryDefinitions?.some(c=>c.id===category(d.categoryId)));
  for(const l of (d.splits||[]) as Array<{accountId:string}>)requireLink(user.financeAccounts?.some(a=>a.id===account(l.accountId)));
}
function makeTransaction(user:User,id:string,d:LiteData,get:Lookup,old?:Transaction):Transaction{
  linkedData(user,d,get);
  const acct=d.accountId?get('account',d.accountId as string):undefined;
  const category=d.categoryId?get('category',d.categoryId as string):old?.category||'other';
  const splits=d.splits as Array<{id:string;accountId:string;cents:number;date:string}>;
  const row:Transaction={
    ...(old??{projectId:user.financeProjects?.find(p=>p.role==='personal')?.id}),
    id,userId:user.id,amount:Number(d.cents)/100,type:d.type==='income'?'income':'expense',category,
    date:String(d.date),description:String(d.merchant),liteNote:String(d.note),
    assetAccountId:acct,assetDate:acct&&d.postedDate?String(d.postedDate):undefined,
    sourceType:old?.sourceType??(d.source==='manual'?'manual':'other'),
    sourceId:old?.sourceId??(d.sourceId?String(d.sourceId):undefined),
    liteOrigin:{source:d.source as NonNullable<Transaction['liteOrigin']>['source'],sourceId:d.sourceId as string|null,
      status:d.status as NonNullable<Transaction['liteOrigin']>['status'],refund:false},
    statementLines:splits.length?splits.map(l=>({key:l.id,fingerprint:l.id,accountId:get('account',l.accountId),date:l.date,merchant:String(d.merchant),amountCents:l.cents})):undefined
  };
  validateAccountLink(row,user);
  return classifyIncome(row);
}
function makeAccount(id:string,d:LiteData):FinanceAssetAccount{
  const credit=d.kind==='credit';
  const account:FinanceAssetAccount={id,name:String(d.name),accountType:credit?'credit':'debit',active:d.active===true,
    openingBalanceCents:0,openingBalanceKnown:credit?d.debt!==null&&d.limit!==null:d.balance!==null,
    openingDate:'0001-01-01',liteAsOf:d.asOf as string|null};
  if(credit){
    if(d.limit!==null)account.creditLimitCents=Number(d.limit);
    if(d.dueDate)account.manualCardValues={dueDate:String(d.dueDate)};
    if(d.dueDate&&d.due!==null&&Number(d.due)>=0)account.manualStatement={dueDate:String(d.dueDate),remainingDueCents:Number(d.due)};
    account.liteDue={due:d.due as number|null,dueDate:d.dueDate as string|null};
  }
  return account;
}
// Only new accounts are seeded. Remove the ledger movements already included in
// the snapshot exactly once. Existing accounts continue to use native arithmetic.
function reconcileOpening(a:FinanceAssetAccount,d:LiteData,user:User,rows:Transaction[]){
  const today=localDateKey();
  a.openingDate=[today,...rows.filter(t=>t.userId===user.id).flatMap(t=>[
    ...(t.assetAccountId===a.id?[t.assetDate||t.date.slice(0,10)]:[]),
    ...(t.statementLines||[]).filter(l=>l.accountId===a.id).map(l=>l.date)]),
    ...(user.financeAccountTransfers||[]).flatMap(t=>t.fromAccountId===a.id?[t.fromDate||t.date]:t.toAccountId===a.id?[t.toDate||t.date]:[])
  ].reduce((a,b)=>a<b?a:b);
  const movement=Math.round(accountTotals(a,rows,user.id,a.openingDate,today,today,user.financeAccountTransfers).balance*100);
  if(a.accountType==='debit'&&d.balance!==null)a.openingBalanceCents=Number(d.balance)-movement;
  if(a.accountType==='credit'&&d.debt!==null){
    if(d.limit!==null)a.openingBalanceCents=Number(d.limit)-Number(d.debt)-movement;
    else{
      a.manualCardValues={...a.manualCardValues,debtCents:Number(d.debt)};
      a.manualDebtLedgerCents=movement;
    }
  }
  requireLink(Number.isSafeInteger(a.openingBalanceCents));
}
function applyChanges(user:User,all:Transaction[],changes:Change[],get:Lookup,state:LiteState){
  const accounts=user.financeAccounts??=[],categories=user.financeCategoryDefinitions??=[],transfers=user.financeAccountTransfers??=[];
  const incoming=new Map<string,LiteData>();
  for(const {record:r,data:d} of changes){
    const id=get(r.kind,r.id);
    if(r.kind==='account'){
      const a=accounts.find(t=>t.id===id);
      if(a){if(!d)a.active=false;else{a.name=String(d.name);a.active=d.active===true;}}
      else if(d){accounts.push(makeAccount(id,d));incoming.set(id,d);}
    }
    if(r.kind==='category'){
      const c=categories.find(t=>t.id===id);
      if(c){if(!d)c.active=false;else{c.name=String(d.name);c.active=d.active===true;}}
      else if(d)categories.push({id,name:String(d.name),active:d.active===true,order:categories.length});
    }
  }
  assertCollection('transactions',all);
  const txMap=new Map(all.map(t=>[t.id,t]));
  const other=new Set(all.filter(t=>t.userId!==user.id).map(t=>t.id));
  for(const {record:r,data:d} of changes){
    const id=get(r.kind,r.id);
    if(r.kind==='transaction'){
      requireLink(!other.has(id));
      const old=txMap.get(id);
      state.snapshots=state.snapshots.filter(t=>t.id!==r.id);
      if(d&&snapshot(d)){
        requireLink(!old);linkedData(user,d,get);
        state.snapshots.push({kind:r.kind,id:r.id,data:d});
      }else if(d){
        if(old&&r.data&&Object.keys(r.data).every(k=>k==='note')&&(r.clear||[]).every(k=>k==='note'))
          txMap.set(id,{...old,liteNote:String(d.note)});
        else txMap.set(id,makeTransaction(user,id,d,get,old));
      }
      else txMap.delete(id);
    }
    if(r.kind==='transfer'){
      const i=transfers.findIndex(t=>t.id===id);
      if(!d){if(i>=0)transfers.splice(i,1);continue;}
      const t:FinanceAccountTransfer={...(i>=0?transfers[i]:{}),id,amountCents:Number(d.cents),date:String(d.date),note:String(d.note),
        fromAccountId:get('account',String(d.fromId)),toAccountId:get('account',String(d.toId)),
        fromDate:d.fromDate?String(d.fromDate):undefined,toDate:d.toDate?String(d.toDate):undefined,
        liteSourceId:d.sourceId?String(d.sourceId):undefined,liteManual:d.source==='manual'};
      requireLink(t.fromAccountId!==t.toAccountId&&[t.fromAccountId,t.toAccountId].every(k=>accounts.some(a=>a.id===k)));
      if(i>=0)transfers[i]=t;else transfers.push(t);
    }
  }
  const rows=[...txMap.values()];
  const refunded=new Map<string,number>();
  for(const item of state.snapshots)if(item.data.refundForId){
    const targetId=String(item.data.refundForId);
    const target=txMap.get(get('transaction',targetId));
    const readonly=state.snapshots.find(s=>s.id===targetId&&s.data.type==='expense');
    const max=target?.userId===user.id&&target.type==='expense'?Math.round(target.amount*100):Number(readonly?.data.cents);
    const total=(refunded.get(targetId)||0)+Number(item.data.cents);
    requireLink(item.data.type==='refund'&&total<=max);
    refunded.set(targetId,total);
  }
  assertCollection('transactions',rows);
  for(const a of accounts)if(incoming.has(a.id))reconcileOpening(a,incoming.get(a.id)!,user,rows);
  return rows;
}

export async function planMerge(user:User,rows:Transaction[],file:LiteFile,plans:FinanceRecurring[]=[]){
  decodeFile(file);
  const state=await cloneState(user),digest=await liteHash(canonicalLite(file));
  const first=!user.financeLite&&!own(user,rows).length&&!user.financeAccounts?.length&&
    !user.financeAccountTransfers?.length&&!user.workIncome?.entries.length&&!user.bankImport?.records.length;
  if(state.ledgerId!==file.ledgerId){
    if(!first||file.mode!=='full')throw Error('账本不匹配，请在独立空账本中首次导入完整包');
    state.ledgerId=file.ledgerId;
  }
  const counts:Counts={first,added:0,modified:0,deleted:0,duplicates:0,skipped:0,conflicts:0,issues:[],balances:[]};
  const note=(message:string)=>{if(!counts.issues.includes(message))counts.issues.push(message);};
  const replay=state.receipts[file.batchId];
  if(replay&&replay!==digest)throw Error('同一批次的内容发生变化，未写入');
  for(const r of file.records){
    if(r.kind==='account'&&r.data&&typeof r.data.name==='string'&&r.data.currency){
      const d=r.data;
      counts.balances.push({name:String(d.name),currency:String(d.currency),balance:d.balance as number??null,
        debt:d.debt as number??null,due:d.due as number??null,limit:d.limit as number??null,
        dueDate:d.dueDate as string??null,asOf:d.asOf as string??null});
    }
  }
  const noop={counts,user,rows,state};
  if(file.scope==='assets'){
    counts.skipped=file.records.length;
    note('余额快照仅供核对，不生成交易，也不修改账户。');
    return noop;
  }
  if(replay){counts.duplicates=file.records.length;return noop;}
  const cursor:Cursor=state.ledger??{head:0,pins:{}};
  if(file.mode==='delta'&&file.baseVersion!==cursor.head){
    counts.conflicts=file.records.length||1;note('增量包基准与本机不符，请先补齐缺失的批次或核对两端修改。');return noop;
  }
  const profile=normalizeFinanceCatalog(structuredClone(user));
  const map=await current(profile,rows,'ledger'),get=await localIds(profile,rows);
  const changes:Change[]=[];
  const comparable=new Map<string,{record:LiteRecord;data:LiteData}>();
  const sources=new Map<string,string>();
  const trackSource=(d:LiteData,k:string)=>{
    if(d.sourceId){
      const link=d.source+':'+d.sourceId;
      if(sources.has(link)&&sources.get(link)!==k)return false;
      sources.set(link,k);
    }
    return true;
  };
  for(const [k,{row}] of map)trackSource(row.data,k);
  function conflict(message:string){counts.conflicts++;note(message);}
  const currency=user.currency||'USD';
  for(const r of file.records){
    const k=key(r),pin=cursor.pins[k],stored=map.get(k),local=stored?.row.data;
    const id=get(r.kind,r.id);
    if(r.data?.currency&&r.data.currency!==currency)throw Error('币种不匹配，不会自动换算或合并');
    if(pin?.version===r.version){
      if(pin.hash!==(stored?.hash??null)){conflict('本机记录已有修改，请核对两端版本。');continue;}
      if(r.op==='delete'?!local:local&&same(patchData(r,local),local)){counts.duplicates++;continue;}
      conflict('同一版本的内容不同，保留本机原值。');continue;
    }
    if(pin&&pin.hash!==(stored?.hash??null)){conflict('同一记录在两端均有修改，整个批次未提交。');continue;}
    if(!local&&r.op==='delete'&&!pin){counts.skipped++;continue;}
    if(r.op==='put'&&!local&&file.mode==='delta'&&r.baseVersion!==null&&!pin){
      conflict('缺少被修改的原记录，请先导入完整版本。');continue;
    }
    const data=r.op==='put'?patchData(r,local):undefined;
    if(data&&local&&same(local,data)){counts.duplicates++;continue;}
    if((pin&&pin.version!==r.baseVersion)||(!pin&&local)){
      conflict('原记录的版本不匹配，不覆盖本机资料。');continue;
    }
    if(data&&!trackSource(data,k)){conflict('已有相同来源的其他记录，请核对原始关联。');continue;}
    if(local){
      const tx=r.kind==='transaction'?rows.find(t=>t.id===id&&t.userId===user.id):undefined;
      const transfer=r.kind==='transfer'?user.financeAccountTransfers?.find(t=>t.id===id):undefined;
      const account=r.kind==='account'?user.financeAccounts?.find(a=>a.id===id):undefined;
      const category=r.kind==='category'?profile.financeCategoryDefinitions?.find(c=>c.id===id):undefined;
      if(tx&&(locked(user,tx,plans)||local.source!=='manual')||transfer&&(!transfer.liteManual&&bankOwnsTransfer(user,transfer)||!!transfer.liteSourceId)||
        account?.bankSynced||category?.system||local.source==='work'&&!snapshot(local)){
        counts.skipped++;note('已有银行、工作、分摊或系统关联的记录保持原值，请在来源端核对。');continue;
      }
      if(data&&(data.source!==local.source||data.sourceId!==local.sourceId||data.kind!==local.kind||
          !!tx&&(snapshot(data)||!same(data.splits,local.splits)))){
        conflict('来源或拆分关联发生变化，不能直接覆盖。');continue;
      }
      if(account&&data&&['balance','debt','limit','due','dueDate','asOf'].some(field=>!same(data[field],local[field]))){
        note('已有账户的快照仅用于核对，余额仍按本机账本计算。');
        if(local.name===data.name&&local.active===data.active){
          comparable.set(k,{record:r,data});counts.skipped++;continue;
        }
      }
      if(r.kind==='transaction'&&snapshot(local)&&!state.snapshots.some(s=>s.id===r.id)){
        counts.skipped++;note('本机暂计来自银行或工作记录，须在来源端处理。');continue;
      }
    }
    if(!data)counts.deleted++;else if(!local)counts.added++;else counts.modified++;
    changes.push({record:r,data,prior:local});
  }
  if(counts.conflicts||!changes.length)return noop;
  const merged=applyChanges(profile,rows,changes,get,state);
  profile.financeLite=state;
  const actual=await current(profile,merged,'ledger');
  for(const {record:r} of changes){
    const k=key(r),result=actual.get(k);
    requireLink(r.op==='delete'||!!result);
    cursor.pins[k]={version:r.version,hash:result?.hash??null,at:r.changedAt,present:result?populated(result.row.data):undefined};
  }
  // A balance is evidence, never an additional movement. Acknowledge only when
  // local ledger arithmetic independently reproduced the same snapshot.
  for(const [k,{record,data}] of comparable){
    const after=actual.get(k);
    if(after&&same(after.row.data,data))
      cursor.pins[k]={version:record.version,hash:after.hash,at:record.changedAt,present:populated(data)};
  }
  cursor.head=Math.max(cursor.head,file.targetVersion);
  state.ledger=cursor;state.receipts[file.batchId]=digest;
  return {counts,user:profile,rows:merged,state};
}
