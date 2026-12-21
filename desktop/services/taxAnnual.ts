import type {Transaction} from '../types';
import {taxKey,type IncomePosting,type IncomeRewards,type TaxKind,type TaxMeta,type Treatment} from './taxIncome';

export type TaxRow=TaxMeta & {
  actual:number; value:number; entries:IncomePosting[]; signature:string; changed:boolean; saved:boolean;
};
export const defaults: Record<TaxKind,[string,Treatment]> = {
 '银行奖励':['待确认','report'], '工资':['W-2','report'], '平台收入':['待确认','report'], '利息':['1099-INT','report'],
 '活动奖励':['待确认','review'],'返现':['不适用','rebate'],'其他收入':['待确认','review']
};
export const taxForms=['待确认','W-2','1099-INT','1099-NEC','1099-K','1099-MISC','1099-DIV','其他','不适用'];
export const taxStatuses=['已收到','未收到','待核对','不适用'];
export const taxTreatments:Treatment[]=['report','review','rebate'];
export const maxTaxCents=99999999900;

// Use the same selectable calendar years in the form and assistant API.
export function taxYears(now:string,userId:string,transactions:Transaction[],rewards:IncomeRewards|null|undefined,taxes:TaxMeta[]){
  const set=new Set(Array.from({length:7},(_,i)=>String(+now-i)));
  for(const r of transactions)if(r.userId===userId&&r.type==='income'&&r.date.slice(0,4)<=now)set.add(r.date.slice(0,4));
  for(const r of taxes)set.add(r.year);
  for(const a of rewards?.accounts||[])if(a.userId===userId)for(const date of [a.bonusReceivedOn,a.componentReceipts?.dd?.date,a.componentReceipts?.deposit?.date])if(date&&date.slice(0,4)<=now)set.add(date.slice(0,4));
  for(const r of rewards?.entries||[])if(r.userId===userId&&r.date.slice(0,4)<=now)set.add(r.date.slice(0,4));
  return Array.from(set).sort().reverse();
}

// A job may be displayed by its current name and keyed by job ID, while
// the original payroll description is still eligible for reconciliation.
export function taxDuplicate(rows:TaxRow[],key:string,except?:string){
  return rows.some(r=>r.id!==except&&(r.id===key||taxKey(r.year,r.kind,r.name)===key||
    r.entries.some(e=>taxKey(r.year,r.kind,e.name)===key||
      (!!e.workPayee&&taxKey(r.year,r.kind,e.workPayee.name)===key))));
}
export const blankMeta=(kind:TaxKind,year:string,name=''):TaxMeta=>{
 const [form,treatment]=defaults[kind];
 return {id:taxKey(year,kind,name),year,kind,name,form,status:kind==='返现'?'不适用':'待核对',treatment,linked:false,note:'',amount:null};
};
export function sumCents(rows:IncomePosting[]) {return rows.reduce((sum,r)=>sum+r.cents,0)}
function workKey(year:string,r:IncomePosting){
  const payee=r.workPayee;
  return JSON.stringify([year,r.kind,'work',payee.jobId,...(payee.client?[payee.client]:[])]);
}
export function yearRows(income:IncomePosting[],taxes:TaxMeta[],year:string):TaxRow[]{
  const groups=new Map<string,IncomePosting[]>();
  const docs=new Map(taxes.filter(t=>t.year===year).map(t=>[t.id,t]));
  for(const r of income){
    if(!r.date.startsWith(year+'-'))continue;
    let id=taxKey(year,r.kind,r.name);
    // Never absorb a manually reconciled month into another annual override.
    // New automatic salary rows follow the work ID even when a job is renamed.
    if(r.workPayee&&!docs.has(id)){
      const byName=taxKey(year,r.kind,r.workPayee.name);
      const stable=workKey(year,r);
      id=docs.has(byName)&&!docs.has(stable)?byName:stable;
    }
    if(!groups.has(id))groups.set(id,[]);
    groups.get(id).push(r);
  }
  // The annual tax document is an override of a single category/payee. Never
  // post it to the ledger or count it in addition to the underlying receipts.
  for(const t of docs.values())if(!t.linked&&!groups.has(t.id))groups.set(t.id,[]);
  return Array.from(groups,([id,entries])=>{
    const saved=docs.get(id),auto=entries[0];
    const meta=saved??blankMeta(auto.kind,year,auto.workPayee?.name??auto.name);
    const sorted=entries.sort((a,b)=>b.date.localeCompare(a.date)||a.id.localeCompare(b.id));
    const signature=JSON.stringify(sorted.map(r=>[r.id,r.date,r.cents,r.cashPurchase]));
    const actual=sumCents(entries);
    const value=meta.amount??actual;
    const linked=!!entries.length;
    const changed=!!saved&&linked&&(!saved.linked||saved.basis!==signature);
    const uncertain=meta.kind==='返现'&&entries.some(r=>!r.cashPurchase)&&(changed||!saved);
    const name=auto?.workPayee&&id===workKey(year,auto)?auto.workPayee.name:meta.name;
    return {...meta,id,name,linked,actual,value,entries,signature,changed,saved:!!saved,
     ...(uncertain?{form:'待确认',status:'待核对',treatment:'review' as const}:{})};
  }).sort((a,b)=>b.value-a.value||a.name.localeCompare(b.name));
}
