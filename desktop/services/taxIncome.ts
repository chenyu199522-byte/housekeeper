import type {FinanceAssetAccount, StatementLine, Transaction, User} from '../types';
import type {RewardState} from './bank-rewards/types';
import {taskView} from './bank-rewards/tasks';
import {actualReceipts} from './bank-rewards/logic';
import {accountCardDisplayName, walletFlowTemplates} from './cardFlowModel';
import {getFinanceCategoryLabel} from './financeCategories';
import {classifyIncome, ledgerDescription} from './financeIncome';
import {chargingRewardIds} from './assetFlowCashback';
import {workPlatformLabel} from './ub-ledger/types';
import {validDate} from './ub-ledger/state';
import {workLinkIssue} from './workIncomeIntegrity';

export type TaxKind='银行奖励'|'工资'|'平台收入'|'利息'|'活动奖励'|'返现'|'其他收入';
export type Treatment='report'|'review'|'rebate';
export type TaxMeta={
 id:string; year:string; kind:TaxKind; name:string; form:string; status:string; treatment:Treatment;
 note:string; linked:boolean; amount:number|null; basis?:string; assistantId?:string;
};
export type Matches=Record<string,'same'|'separate'>;
export type TaxState={taxes:TaxMeta[];matches:Matches};
export const emptyTaxState:TaxState={taxes:[],matches:{}};
export type IncomeRewards=Pick<RewardState,'offers'|'entries'> & Partial<Pick<RewardState,'accounts'|'userId'|'tasks'>>;
type Owner={brand:string;accountId?:string;accountType?:FinanceAssetAccount['accountType']};
export interface IncomePosting {
 id:string; date:string; cents:number; name:string; owner:Owner; kind:TaxKind; branch:string; description:string;
 workPayee?:{jobId:string;name:string;client?:string};
 via?:string; route?:boolean; cashPurchase?:boolean; linked?:boolean;
 institution?:string; legacyMismatch?:boolean; receiptAccountId?:string;
 taskId?:string;
 origin:'金羊毛'|'工作收入'|'银行利息'|'其他流水'; provenance?:Transaction['sourceType'];
}
export interface TaxQuestion {id:string; left:IncomePosting; right:IncomePosting; choice?:'same'|'separate'}
export const normalize=(name:string)=>name.normalize('NFKC').trim().replace(/\s+/g,' ').toLowerCase();
const accountToken=(s:string)=>normalize(s).replace(/[\s·.-]+/g,'').replace(/(?:checking|savings|debit|信用卡|借记卡|银行|bank|账户|card)+$/,'');
const alias=(name:string)=>walletFlowTemplates.find(t=>t.match.test(name.trim()))?.key||accountToken(name);
export const taxKey=(year:string,kind:string,name:string)=>JSON.stringify([year,kind,kind==='银行奖励'?(alias(name)||normalize(name)):normalize(name)]);

export function splitPosting(row:Transaction, emit:(cents:number,account:string|undefined,postingDate:string,merchant?:string,line?:StatementLine)=>void) {
  let rest=Math.round(row.amount*100);
  const seen=new Set<string>();
  for (const line of row.statementLines || []) {
    if (!Number.isSafeInteger(line.amountCents) || line.amountCents<=0 || line.amountCents>rest || !validDate(line.date) || (line.key&&seen.has(line.key))) continue;
    if(line.key)seen.add(line.key);
    emit(line.amountCents,line.accountId,line.date,line.merchant,line);
    rest-=line.amountCents;
  }
  if (rest) emit(rest,row.assetAccountId,row.assetDate || row.date.slice(0,10));
}
function cashbackWebsite(name:string) {
  const match = /^(rakuten|乐天|topcashback|ibotta)(?:$|[\s·:*_-])/i.exec(name.trim());
  if (!match) return undefined;
  return ({rakuten:'Rakuten','乐天':'Rakuten',topcashback:'TopCashback',ibotta:'Ibotta'} as Record<string,string>)[match[1].toLowerCase()];
}
const txKind=(t:Transaction):TaxKind=>{
  switch(t.incomeType){
    case 'salary':return '工资';
    case 'uber':return '平台收入';
    case 'cashback':return '返现';
    case 'interest':return '利息';
    case 'promotion':return '活动奖励';
    case 'bank_reward':return '银行奖励';
    default:return '其他收入';
  }
};
const keyOf=(t:Transaction)=>t.sourceId&&['statement_import','uber_daily','bank_reward'].includes(t.sourceType)
 ?JSON.stringify([t.sourceType,t.sourceId]):JSON.stringify(['transaction',t.id]);
const paid=(cents:number)=>Number.isSafeInteger(cents)&&cents>0;

// Keep the ledger name for existing tax corrections. Group payroll by job, but
// freelance work only by clients explicitly recorded on each project.
function workPayees(user:User) {
 const jobs=new Map((user.workIncome?.jobs||[]).filter(j=>j.kind!=='driver').map(j=>[j.id,j]));
 const entries=new Map((user.workIncome?.entries||[]).map(e=>[e.id,e]));
 const links=new Map((user.workIncome?.links||[]).filter(l=>l.type==='income').map(l=>[l.id,l]));
 return (tx:Transaction):IncomePosting['workPayee']=>{
   if(tx.incomeType!=='salary'&&tx.incomeType!=='other_labor')return;
   const link=links.get(tx.id);
   if(link&&workLinkIssue(link,tx,user.uberProjectId))return;
   const original=tx.sourceType==='manual'?/^work:(.+):income:[1-9]\d*$/.exec(tx.sourceId||''):null;
   const entry=entries.get(link?.entryId??original?.[1]);
   const project=original&&tx.projectId?.startsWith('work:')?tx.projectId.slice(5):undefined;
   const jobId=link?entry?.jobId:project;
   const job=jobs.get(jobId);
   if(!job||entry&&entry.jobId!==job.id)return;
   if(tx.incomeType==='salary')return {jobId:job.id,name:job.name};
   const client=entry?.values.client;
   if(job.kind==='studio'&&typeof client==='string'&&client.trim())
     return {jobId:job.id,name:client.trim(),client:normalize(client)};
 };
}

function markedSeparate(a:Transaction,b:Transaction){
 const list=a.sourceDetails?.distinctWorkPostings;
 return a.sourceType==='manual'&&a.sourceId?.startsWith('work:')&&Array.isArray(list)&&list.includes(b.id);
}

function projectRewards(user:User,rewards:IncomeRewards|undefined|null,ownerFor:(s:string)=>Owner,within:(d:string)=>boolean){
 const rows=new Map<string,IncomePosting>(),excluded=new Set<string>();
 const linked=new Map<string,string>();
 // These maps reference exact, validated bank allocations. They are independent of the
 // selected date range: a December cost may fund a January settlement.
 const payouts=new Map<string,number>(),settledCosts=new Map<string,number>();
 const allocate=(id:string|undefined,cents:number)=>{
   if(id&&paid(cents))payouts.set(id,(payouts.get(id)||0)+cents);
 };
 const legacy=new Map<string,{parts:string[];sum:number}>();
 if(!rewards||(rewards.userId&&rewards.userId!==user.id))return {rows,excluded,linked,legacy,payouts,settledCosts};
 const offers=new Map(rewards.offers.filter(o=>o.userId===user.id).map(o=>[o.id,o]));
 const registered=new Map<string,{id:string;date:string;cents:number}>();
 const currency=user.currency||'USD';
 for(const a of rewards.accounts||[]){
   const o=offers.get(a.offerId);
   if(a.userId!==user.id||!o||o.activityType==='long_term')continue;
   const parts=actualReceipts(a);
   const name=o.bankName.trim()||o.productName||a.name||'银行奖励';
   const paidParts=parts.filter(p=>validDate(p.date)&&paid(p.cents));
   const evidence={parts:[] as string[],sum:paidParts.reduce((n,p)=>n+p.cents,0)};
   if(evidence.sum&&o.currency===currency){
     legacy.set(a.id,evidence);
     allocate(a.payoutTransactionId,evidence.sum);
   }
   for(const part of paidParts){
     if(!within(part.date))continue;
     const k=part===a.componentReceipts?.dd?'直存奖励':part===a.componentReceipts?.deposit?'存款奖励':'开户奖励';
     const id=JSON.stringify(['offer',o.id,a.id,k]);
     if(o.currency!==currency){excluded.add(id);continue}
     evidence.parts.push(id);
     rows.set(id,{id,origin:'金羊毛',name,owner:ownerFor(name),date:part.date,cents:part.cents,
       kind:'银行奖励',branch:'银行奖励',description:k,linked:a.payoutTransactionId?true:undefined,receiptAccountId:o.payoutAccountId});
   }
 }
 const tasks=new Map<string,NonNullable<IncomeRewards['tasks']>[number]>();
 for(const t of rewards.tasks||[]){
   const o=offers.get(t.offerId);
   if(t.userId!==user.id||o?.activityType!=='long_term'||o.currency!==currency||
     t.status!=='completed'||!t.receivedOn||!validDate(t.receivedOn))continue;
   const view=taskView(t,t.receivedOn);
   if(t.entryId)tasks.set(t.entryId,t);
   for(const l of t.links||[]){
     if(l.role==='payout')allocate(l.transactionId,l.cents);
     else if(l.role==='cost'&&view.netCents!=null&&paid(l.cents))settledCosts.set(l.transactionId,l.cents);
   }
 }
 for(const e of rewards.entries||[]){
   const o=offers.get(e.offerId);
   const task=tasks.get(e.id);
   if(e.userId!==user.id||o?.activityType!=='long_term'||e.kind!=='earning'||!validDate(e.date)||
     !(paid(e.amountCents)||task&&paid(-e.amountCents)))continue;
   if(task&&(task.offerId!==o.id||task.receivedOn!==e.date||taskView(task,e.date).netCents!==e.amountCents))continue;
   if(o.currency===currency)allocate(e.payoutTransactionId,e.amountCents);
   const id=JSON.stringify(['activity',o.id,e.id]);
   if(o.currency===currency)registered.set(JSON.stringify([o.id,e.id]),{id,date:e.date,cents:e.amountCents});
   if(!within(e.date))continue;
   if(o.currency!==currency){excluded.add(id);continue}
   const name=o.bankName.trim()||o.productName||'长期活动',owner=ownerFor(name);
   if(task){
     // The task owns one realized net earning. Its gross payout and its linked costs
     // remain available in the bank history without becoming additional postings.
     const receiptAccountId=task.payoutAccountId||o.payoutAccountId;
     const linkedPayout=!!task.links?.some(l=>l.role==='payout');
     rows.set(id,{id,origin:'金羊毛',name,owner,date:e.date,cents:e.amountCents,
       kind:task.kind==='cashback'?'返现':'活动奖励',branch:'兼职净收益',description:task.title,
       taskId:task.id,linked:linkedPayout,receiptAccountId});
     continue;
   }
   const label=[o.productName,e.title].join(' ');
   const kind=/利息|interest/i.test(label)?'利息':/返[现利]|cash\s*back|rebate|rakuten|乐天/i.test(owner.brand+' '+label)?'返现':'活动奖励';
   const branch=kind==='活动奖励'?'长期活动收益':kind;
   rows.set(id,{id,origin:'金羊毛',name,owner,date:e.date,cents:e.amountCents,kind,branch,description:e.title||branch,linked:e.payoutTransactionId?true:undefined,receiptAccountId:o.payoutAccountId});
 }
 for(const record of user.bankImport?.records||[]){
   const evidence=record.rewardReceipt;
   if(!evidence||record.state!=='applied')continue;
   const entry=registered.get(JSON.stringify([evidence.offerId,evidence.entryId]));
   if(!entry||evidence.cents!==entry.cents||evidence.entryDate!==entry.date)continue;
   const row=rows.get(entry.id);
   if(row)row.linked=true;
   linked.set(record.key,entry.id);
 }
 return {rows,excluded,linked,legacy,payouts,settledCosts};
}

// Legacy mirrors use the reward account ID, sometimes namespaced. Never
// match by suffix alone: two accounts at one bank can have identical payouts.
function legacyAccount(t:Transaction,index:Map<string,{parts:string[];sum:number}>){
 const prior=t as Transaction&{rewardAccountId?:string;accountId?:string};
 for(const key of [prior.rewardAccountId,prior.accountId,t.sourceId]){
   if(!key)continue;
   const match=index.get(key)||index.get(key.replace(/^(?:bank[-_]reward|reward[-_]account|reward):/i,''));
   if(match)return match;
 }
}

function looksLikeReward(r:IncomePosting,k:IncomePosting){
 if(k.origin==='工作收入')return false;
 const bank=alias(r.name);
 const sameBank=(r.owner.accountId&&r.owner.accountId===k.owner.accountId)||
   (bank&&[k.name,k.owner.brand,k.institution,k.description].some(x=>x&&alias(x)===bank));
 if(k.kind==='利息'||r.kind==='利息')return sameBank&&k.kind===r.kind;
 if(sameBank)return true;
 // A bank card can have a nickname. Its confirmed bonus description may
 // contain an institution even when the card's display label does not.
 const desc=normalize(k.description).replace(/[\s·.-]+/g,'');
 return bank.length>=3&&desc.includes(bank)&&
   (k.kind==='银行奖励'||k.kind==='活动奖励'||/bonus|奖励|开户/i.test(desc));
}

// A period is a read-only view. Source identities are scoped to this user.
// No balances, ledger transactions or activity receipts are ever posted here.
export function projectIncome(user:User,transactions:Transaction[],rewards:IncomeRewards|null|undefined,
 start:string,through:string,matches:Matches={}) {
 const within=(d:string)=>validDate(d)&&d>=start&&d<=through;
 const accounts=new Map((user.financeAccounts||[]).map(a=>[a.id,a]));
 const source=(id:string|undefined,fallback:string):Owner=>{
   const a=id?accounts.get(id):undefined;
   return a?{brand:accountCardDisplayName(a),accountId:a.id,accountType:a.accountType}:{brand:fallback,...(id?{accountId:id}:{})};
 };
 const byName=(name:string):Owner=>{
   const token=alias(name);
   const found=[...accounts.values()].filter(a=>token&&alias(a.name)===token);
   return source(found.length===1?found[0].id:undefined,name);
 };
 const activity=projectRewards(user,rewards,byName,within);
 const chargeCredits=chargingRewardIds(user,transactions);
 const payeeFor=workPayees(user);
 const originals=new Map<IncomePosting,Transaction>();
 const questions:TaxQuestion[]=[],resolved:TaxQuestion[]=[];
 const income:IncomePosting[]=[];
 const ledger=new Map<string,Transaction>(),ids=new Set<string>();
 const known=new Map<string,IncomePosting[]>(),allocated=new Set<string>(),seenLine=new Set<string>();
 const blocked=new Set<string>();
 for(const r of user.bankImport?.records||[]){
   if(r.source?.pending||r.state==='pending'||r.state==='replaced'||r.transferId||r.ownTransferReceipt||r.ownTransferDebit||r.internalPair||r.weeklyCardIncomeLink||r.payoutGroup)blocked.add(r.key);
 }
 for(const raw of transactions){
   if(raw.userId!==user.id||raw.type!=='income'||ids.has(raw.id)||!paid(Math.round(raw.amount*100)))continue;
   ids.add(raw.id);
   const key=keyOf(raw);
   if(ledger.has(key))continue;
   if(raw.incomeClass!=='labor'&&activity.payouts.get(raw.id)===Math.round(raw.amount*100))continue;
   ledger.set(key,raw);
   // A work payment can be deposited in one or several bank accounts.
   // Count the original earnings, never a separate credit for the evidence.
   if(raw.sourceType!=='statement_import')for(const line of raw.statementLines||[]){
     if(line.key&&validDate(line.date)&&paid(line.amountCents))allocated.add(line.key);
   }
 }
 const byDay=(r:IncomePosting)=>r.date+'|'+r.cents;
 function keep(r:IncomePosting){
   income.push(r);
   const rows=known.get(byDay(r))||[];
   rows.push(r);known.set(byDay(r),rows);
 }
 const pairId=(left:IncomePosting,right:IncomePosting)=>
   JSON.stringify([left.id,right.id,left.date,left.cents,left.name,right.name,left.kind,right.kind]);
 function differentWorkPayees(left:IncomePosting,right:IncomePosting){
   const a=left.workPayee,b=right.workPayee;
   return a&&b&&(a.jobId!==b.jobId||a.client!==b.client)&&!matches[pairId(left,right)];
 }
 function reconcile(left:IncomePosting,right:IncomePosting){
   const id=pairId(left,right);
   const choice=matches[id];
   (choice?resolved:questions).push({id,left:{...left},right,choice});
   return choice!=='separate';
 }
 const manual:IncomePosting[]=[];
 for(const [key,raw] of ledger){
   const tx=classifyIncome(raw),kind=txKind(tx);
   const fallback=getFinanceCategoryLabel(tx.category,user.language||'zh',user)||'未分类';
   if(/^(?:转入|转出|转账|还款|退款|transfer|refund|repayment)$/i.test(fallback))continue;
   const description=ledgerDescription(tx);
   const fromBank=raw.sourceType==='statement_import';
   const work=tx.incomeClass==='labor';
   const uid=raw.sourceId;
   if(fromBank&&uid&&(allocated.has(uid)||blocked.has(uid)||activity.linked.has(uid)))continue;
   if(raw.sourceType==='bank_reward'&&!work){
     const mirror=legacyAccount(raw,activity.legacy);
     if(mirror){
       // A historical whole-account mirror can encompass multiple years.
       // Project only the dated payments. Never add that combined mirror.
       for(const id of mirror.parts){
         const part=activity.rows.get(id);
         if(part){part.linked=true;part.legacyMismatch=mirror.sum!==Math.round(tx.amount*100)}
       }
       continue;
     }
   }
   function post(cents:number,account:string|undefined,day:string,merchant?:string,line?:StatementLine){
     const date=day.slice(0,10);
     // A parent may share its key with the first bank allocation. Its
     // unallocated remainder is independent of that statement line.
     const bankKey=line?.key||(fromBank&&!tx.statementLines?.length?uid:undefined);
     if(bankKey&&(seenLine.has(bankKey)||activity.linked.has(bankKey)||fromBank&&(blocked.has(bankKey)||allocated.has(bankKey))))return;
     if(!within(date)||!paid(cents))return;
     if(bankKey)seenLine.add(bankKey);
     const base=source(account,fallback);
     const website=kind==='返现'&&cashbackWebsite(merchant||description);
     const owner=website?{brand:website}:kind==='平台收入'?{brand:workPlatformLabel(tx.platform??'uber')}:base;
     const specific=kind==='返现'&&/(?:返现|返利|\bcash\s*back\b|\brebate\b)/i.test(fallback)&&
       !/^(?:返现|返利|cash\s*back|rebate|未知返现|未分类返现)$/i.test(fallback);
     const branch=work?'工作收入':specific?fallback:!website&&kind==='返现'&&chargeCredits.has(raw.id)?'充电返现':tx.incomeType==='investment'?'投资收益':kind;
     const record:IncomePosting={
       id:JSON.stringify([key,bankKey||'base']),date,cents,owner,kind,branch,description:description||merchant||kind,
       workPayee:work?payeeFor(tx):undefined,
       name:(work&&kind!=='平台收入'?tx.description:'')||(account||website||kind==='平台收入'?owner.brand:line?.institution||description||owner.brand),
       origin:work?'工作收入':kind==='利息'?'银行利息':'其他流水',
       via:website&&base.accountId?base.brand:undefined,route:kind==='返现'&&!website&&!!base.accountId,
       cashPurchase:kind==='返现'&&!/推荐|邀请|利息|开户|referr|promo|bonus|奖励活动|活动奖励/i.test(description+' '+fallback),
       provenance:raw.sourceType,institution:line?.institution,receiptAccountId:account
     };
     originals.set(record,raw);
     if(!raw.sourceType||raw.sourceType==='manual')manual.push(record);
     else keep(record);
   }
   if(work)post(Math.round(tx.amount*100),tx.assetAccountId,tx.date);
   else splitPosting(tx,post);
 }
 for(const r of manual){
   const other=known.get(byDay(r))?.find(k=>k.kind===r.kind&&normalize(k.name)===normalize(r.name)&&
     k.owner.accountId===r.owner.accountId&&k.receiptAccountId===r.receiptAccountId&&
     !differentWorkPayees(k,r)&&
     !markedSeparate(originals.get(r)!,originals.get(k)!)&&!markedSeparate(originals.get(k)!,originals.get(r)!)&&
     (normalize(k.description)===normalize(r.description)||k.provenance==='statement_import'));
   if(other&&reconcile(other,r))continue;
   keep(r);
 }
 // A paired deposit is replaced by its reward identity below. Use the
 // evidence object, not its changing display ID, to enforce one-to-one pairing.
 const compared=new Set<IncomePosting>();
 for(const r of activity.rows.values()){
   // An explicitly settled project cannot absorb a separate deposit of the same amount.
   const candidate=!r.taskId&&!r.linked&&known.get(byDay(r))?.find(k=>!compared.has(k)&&looksLikeReward(r,k));
   if(candidate){
     compared.add(candidate);
     if(reconcile(candidate,r)){
       // Preserve the paid offer's category; a matching deposit might be
       // labelled as promotional or unclassified in the bank export.
       const link=resolved.at(-1);
       const linked=r.linked||(link?.left.id===candidate.id&&link.right===r&&link.choice==='same');
       Object.assign(candidate,{...r,linked,via:undefined,route:false});
       continue;
     }
   }
   income.push(r);
 }
 return {income,questions,resolved,excludedCurrencyCount:activity.excluded.size,settledCosts:activity.settledCosts};
}
