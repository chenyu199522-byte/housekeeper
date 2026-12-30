import { validDate } from './localDate';
import { assertLedgerAmount } from '../electron/backup-constraints.mjs';

export type LiteScope='assets'|'ledger';
export type LiteKind='account'|'category'|'transaction'|'transfer';
export type LiteData=Record<string,unknown>;
export type LiteItem={kind:LiteKind;id:string;data:LiteData};
export type LiteRecord={
  kind:LiteKind;id:string;version:string;baseVersion:string|null;changedAt:string;
  op:'put'|'delete';data?:LiteData;clear?:string[];
};
export type LiteFile={
  format:'housekeeper.finance';version:1;ledgerId:string;streamId:string;batchId:string;
  mode:'full'|'delta';scope:LiteScope;baseVersion:number;targetVersion:number;
  exportedAt:string;records:LiteRecord[];
};
const encoder=new TextEncoder();
export async function liteHash(input:string){
  const digest=await crypto.subtle.digest('SHA-256',encoder.encode(input));
  return Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('');
}
export function canonicalLite(v:unknown):string {
  if(v==null||typeof v!=='object')return JSON.stringify(v);
  if(Array.isArray(v))return '['+v.map(canonicalLite).join(',')+']';
  return '{'+Object.entries(v).filter(([,x])=>x!==undefined).sort(([a],[b])=>a<b?-1:a>b?1:0)
    .map(([k,x])=>JSON.stringify(k)+':'+canonicalLite(x)).join(',')+'}';
}
const idPattern=/^fl1_[a-f0-9]{32}$/;
const isId=(v:unknown)=>typeof v==='string'&&idPattern.test(v);
const uuid=(v:unknown)=>typeof v==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(v);
export async function liteId(kind:LiteKind|'source'|'split'|'book',local:string){
  if(typeof local!=='string'||!local.trim())throw Error('记录缺少稳定标识');
  if(isId(local))return local;
  return 'fl1_'+(await liteHash(JSON.stringify(['hkfin-v1',kind,local]))).slice(0,32);
}
export function liteText(input:string){
  const original=String(input??'').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g,'');
  const s=original.normalize('NFKC');
  // A pasted card may contain typographic separators. A labelled passphrase
  // can contain spaces, so the whole remainder of its line is private.
  const filtered=s.replace(/\p{Nd}(?:[\s\p{Cf}._/\p{Pd}]*\p{Nd}){11,}/gu,'[隐藏]')
    .replace(/(?:api[_ -]?key|token|password|passcode|passphrase|secret|密钥|口令|密码|令牌)\s*[:=][^\r\n]*/gi,'[隐藏]')
    .replace(/(?:\b(?:sk|gh[oprsu]|github_pat|xox[baprs])[-_][A-Za-z0-9._-]{8,}|\bBearer\s+\S+)/gi,'[隐藏]');
  return filtered===s?original:filtered;
}
export const fields:Record<LiteKind,string[]>={
  account:['name','kind','currency','balance','debt','due','limit','dueDate','asOf','active'],
  category:['name','active'],
  transaction:['type','currency','cents','date','postedDate','merchant','note','accountId','categoryId','status','source','sourceId','splits','previewOnly','refundForId'],
  transfer:['currency','cents','date','fromId','toId','fromDate','toDate','note','source','sourceId']
};
export const nullable=new Set(['balance','debt','due','limit','dueDate','asOf','postedDate','accountId','categoryId','sourceId','refundForId','fromDate','toDate']);
const clearable=new Set([...nullable,'merchant','note','splits']);
const isMap=(v:unknown):v is LiteData=>!!v&&typeof v==='object'&&!Array.isArray(v)&&Object.getPrototypeOf(v)===Object.prototype;
function check(ok:unknown):asserts ok {if(!ok)throw Error('财务精简包格式、金额或记录关联无效');}
const zoned=(v:unknown)=>typeof v==='string'&&validDate(v.slice(0,10))&&/T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,9})?(?:Z|[+-]\d\d:\d\d)$/.test(v)&&Number.isFinite(Date.parse(v));
const cents=(v:unknown)=>typeof v==='number'&&Number.isSafeInteger(v)&&Math.abs(v)<=999999999999;
function validateField(k:string,v:unknown,kind:LiteKind){
  if(v===null&&nullable.has(k))return;
  switch(k){
    case 'kind':check(v==='debit'||v==='credit');break;
    case 'type':check(v==='expense'||v==='income'||v==='refund');break;
    case 'active':case 'previewOnly':check(typeof v==='boolean');break;
    case 'currency':check(typeof v==='string'&&/^[A-Z]{3}$/.test(v));break;
    case 'asOf':check(zoned(v));break;
    case 'date':case 'dueDate':case 'postedDate':case 'fromDate':case 'toDate':check(validDate(v));break;
    case 'cents':check(cents(v)&&(kind==='transaction'?Number(v)>=0:Number(v)>0));assertLedgerAmount(Number(v)/100);break;
    case 'limit':case 'debt':check(cents(v)&&Number(v)>=0);break;
    case 'balance':case 'due':check(cents(v));break;
    case 'note':case 'name':case 'merchant':
      check(typeof v==='string'&&v.length<=(k==='note'?2048:k==='merchant'?512:128)&&
        (k!=='name'||v.trim().length>0)&&liteText(v)===v);break;
    case 'status':check(v==='posted'||v==='pending'||v==='unknown');break;
    case 'source':check(v==='bank'||v==='manual'||kind==='transaction'&&(v==='other'||v==='work'));break;
    case 'splits':{
      check(Array.isArray(v)&&v.length<=1000);
      const seen=new Set();
      for(const line of v){
        check(isMap(line)&&Object.keys(line).length===4&&isId(line.id)&&!seen.has(line.id)&&isId(line.accountId)&&validDate(line.date)&&cents(line.cents)&&Number(line.cents)>0);
        seen.add(line.id);
      }break;
    }
    default:check(k.endsWith('Id')&&isId(v));
  }
}
export function validateData(kind:LiteKind,d:LiteData,complete=true){
  check(isMap(d)&&Object.keys(d).every(k=>fields[kind].includes(k)));
  for(const [k,v] of Object.entries(d))validateField(k,v,kind);
  if(!complete)return;
  check(fields[kind].every(k=>Object.hasOwn(d,k)));
  if(kind==='account')check(d.kind==='credit'?d.balance===null:d.debt===null&&d.limit===null&&d.due===null&&d.dueDate===null);
  if(kind==='transaction'){
    check((d.splits as {cents:number}[]).reduce((s,r)=>s+r.cents,0)<=Number(d.cents));
    check(d.source==='manual'||d.sourceId!==null);
    check(d.status!=='pending'||d.previewOnly===true);
  }
  if(kind==='transfer')check(d.fromId!==d.toId&&(d.source==='manual'||d.sourceId!==null));
}
export function decodeFile(v:unknown):LiteFile{
  check(isMap(v)&&v.format==='housekeeper.finance'&&v.version===1&&isId(v.ledgerId)&&uuid(v.streamId)&&uuid(v.batchId)&&zoned(v.exportedAt));
  check((v.scope==='assets'||v.scope==='ledger')&&Array.isArray(v.records)&&v.records.length<=50000&&
    Number.isSafeInteger(v.baseVersion)&&Number.isSafeInteger(v.targetVersion)&&Number(v.targetVersion)>Number(v.baseVersion)&&
    (v.mode==='full'?v.baseVersion===0:v.mode==='delta'&&Number(v.baseVersion)>0&&v.targetVersion===Number(v.baseVersion)+1));
  check(Object.keys(v).every(k=>['format','version','ledgerId','streamId','batchId','mode','scope','baseVersion','targetVersion','exportedAt','records'].includes(k)));
  const keys=new Set<string>();
  for(const r of v.records){
    check(isMap(r)&&typeof r.kind==='string'&&Object.hasOwn(fields,r.kind)&&isId(r.id)&&uuid(r.version)&&
      (r.baseVersion===null||uuid(r.baseVersion))&&r.version!==r.baseVersion&&zoned(r.changedAt)&&
      (v.scope==='ledger'||r.kind==='account')&&Object.keys(r).every(k=>['kind','id','op','version','baseVersion','changedAt','data','clear'].includes(k)));
    const key=r.kind+':'+r.id;
    check(!keys.has(key)); keys.add(key);
    if(r.op==='delete'){check(r.baseVersion!==null&&!Object.hasOwn(r,'data')&&!Object.hasOwn(r,'clear'));continue;}
    check(r.op==='put'&&isMap(r.data));
    const kind=r.kind as LiteKind;
    const filled={...r.data};
    if(r.clear!==undefined){
      check(Array.isArray(r.clear)&&r.clear.length===new Set(r.clear).size);
      for(const field of r.clear){
        check(typeof field==='string'&&fields[kind].includes(field)&&clearable.has(field)&&!Object.hasOwn(r.data,field));
        filled[field]=field==='splits'?[]:field==='merchant'||field==='note'?'':null;
      }
    }
    validateData(kind,filled,v.mode==='full'||r.baseVersion===null);
    check(Object.keys(r.data).length||Array.isArray(r.clear)&&r.clear.length);
  }
  return v as unknown as LiteFile;
}
