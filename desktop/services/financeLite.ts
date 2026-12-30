import type {FinanceRecurring,Transaction,User} from '../types';
import {activeProfile} from './assistantProfile';
import {db} from './db';
import {exclusiveProfileOperation} from './deviceSync';
import {financeChanged,profileEntries} from './financeCatalog';
import {financeWrite} from './financeWriteQueue';
import {flushPendingEdits} from './pendingEdits';
import {flushStorage,readCollection,storageGetRaw,storageCheckedBatch} from './storage';
import {measureLite,openLite,sealLite} from './financeLiteCodec';
import {planExport,planMerge,type Counts,type LiteStats} from './financeLiteMerge';
import {optionalLite} from './financeLiteProjection';
import {decodeFile,liteHash,type LiteFile,type LiteScope} from './financeLiteSchema';

export type {LiteScope,LiteStats};
export type LitePreview=LiteStats & Counts;
const txKey='chronos_transactions';
const keys=['chronos_users','chronos_current_user',txKey,'chronos_finance_recurring'];
const pending=new WeakMap<LitePreview,{userId:string;file:LiteFile;stamp:string;stats:LiteStats}>();
const stats=(file:LiteFile,size:{rawSize:number;compressedSize:number},direction:LiteStats['direction']):LiteStats=>({
  scope:file.scope,count:file.records.length,mode:file.mode,at:new Date().toISOString(),direction,
  rawSize:size.rawSize,compressedSize:size.compressedSize,fileSize:size.compressedSize+64
});
function capture(id:string){
  const user=activeProfile(id),rows=readCollection<Transaction>(txKey),plans=readCollection<FinanceRecurring>('chronos_finance_recurring');
  const original=new Map(keys.map(k=>[k,storageGetRaw(k)]));
  const stamp=()=>liteHash(JSON.stringify([...original]));
  const check=()=>{
    activeProfile(id);
    for(const [k,v] of original)if(storageGetRaw(k)!==v)throw Error('资料有变动，请重新预览');
  };
  return {user,rows,plans,check,stamp,original};
}
export function liteStatus(userId:string){
  return readCollection<User>('chronos_users').find(u=>u.id===userId)?.financeLite?.last;
}
export async function measureExtras(userId:string){
  const {user,rows}=capture(userId);
  return Promise.all(optionalLite(user,rows).map(async({id,records})=>({
    id,count:records.length,...await measureLite({module:id,records})
  })));
}
async function exclusive<T>(id:string,work:()=>Promise<T>){
  return exclusiveProfileOperation(async()=>{
    activeProfile(id);
    await flushPendingEdits();
    return financeWrite(async()=>{await flushStorage();return work();});
  });
}
async function persist(s:ReturnType<typeof capture>,user:User,rows?:Transaction[]){
  s.check();
  const entries=profileEntries(user);
  if(rows)entries.push([txKey,JSON.stringify(rows)]);
  const changes=entries.map(([k,v])=>[k,s.original.get(k)??null,v] as const);
  await storageCheckedBatch(changes);
  try{
    await flushStorage();
    activeProfile(user.id);
    if(!window.katanos?.saveSnapshot)throw Error('本地镜像不可用');
    await window.katanos.saveSnapshot(db.createFullBackupPayload());
  }catch{
    await storageCheckedBatch(changes.map(([k,v,w])=>[k,w,v] as const));
    await window.katanos?.saveSnapshot?.(db.createFullBackupPayload()).catch(()=>undefined);
    throw Error('本地镜像写入失败，已回退本次变更');
  }
  financeChanged();
}
export function exportLite(id:string,scope:LiteScope,password:string,full=false):Promise<LiteStats|'unchanged'|'cancelled'>{
  return exclusive(id,async()=>{
    const s=capture(id),plan=await planExport(s.user,s.rows,scope,full);
    if(!plan)return 'unchanged' as const;
    const sealed=await sealLite(plan.file,password);
    s.check();
    if(!window.katanos?.saveFinanceLite)throw Error('请使用支持财务精简包的桌面版');
    if(!await window.katanos.saveFinanceLite(sealed.bytes))return 'cancelled' as const;
    const result=stats(plan.file,sealed,'export');
    plan.state.last=result;
    await persist(s,{...s.user,financeLite:plan.state});
    return result;
  });
}
export async function previewLite(userId:string,bytes:Uint8Array,password:string):Promise<LitePreview>{
  const opened=await openLite(bytes,password),file=decodeFile(opened.value);
  const s=capture(userId);
  const {counts}=await planMerge(s.user,s.rows,file,s.plans);
  const size=stats(file,opened,'import'),preview={...size,...counts,at:file.exportedAt};
  const stamp=await s.stamp();
  s.check();
  if(file.scope==='ledger'&&!counts.conflicts&&(counts.added+counts.modified+counts.deleted)>0)
    pending.set(preview,{userId,file,stamp,stats:size});
  return preview;
}
export function commitLite(userId:string,preview:LitePreview):Promise<LiteStats>{
  return exclusive(userId,async()=>{
    const request=pending.get(preview);
    if(!request||request.userId!==userId)throw Error('请先预览同一账本的有效文件');
    pending.delete(preview);
    const s=capture(userId);
    if(request.stamp!==await s.stamp())throw Error('预览后资料已变化，请重新预览');
    const result=await planMerge(s.user,s.rows,request.file,s.plans);
    if(result.counts.conflicts||result.user===s.user)throw Error('合并内容已变化，请重新核对');
    s.check();
    const backup=await window.katanos?.assistantEntryBackup?.({key:await liteHash(request.file.batchId),payload:db.createFullBackupPayload()});
    if(!backup?.digest||!backup.fileName)throw Error('本地合并前备份未通过校验，未写入');
    const last={...request.stats,at:new Date().toISOString()};
    result.state.last=last;
    await persist(s,result.user,result.rows);
    return last;
  });
}
