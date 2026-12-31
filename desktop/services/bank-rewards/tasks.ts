import type {Transaction,User} from '../../types';
import type {ActivityEntry,RewardOffer,RewardState,RewardTask,TaskLink} from './types';
import {addDays,isISO} from './dateOnly';
import {localDateKey} from '../localDate';
import {matchesOriginalTransaction} from '../bankSourceAdapter';

export function isJobOffer(state:RewardState,offer:RewardOffer) {
  return offer.activityType==='long_term' && (offer.activityGroup==='jobs' ||
    !!state.tasks?.some(t=>t.userId===state.userId && t.offerId===offer.id));
}

export function taskStageDate(task:RewardTask,index:number) {
  const s=task.stages[index];
  const anchor=index===0?task.startedOn:task.stages[index-1]?.completedOn;
  const date=s?.timing==='relative'
    ? anchor&&isISO(anchor)&&Number.isInteger(s.afterDays)?addDays(anchor,s.afterDays!):undefined
    : s?.timing==='fixed'||s?.timing==='range'?s.date:undefined;
  return {date,endDate:s?.timing==='range'?s.endDate:undefined,
    remindOn:date&&isISO(date)&&s?.remindDays!=null?addDays(date,-s.remindDays):undefined};
}

export function taskView(task:RewardTask,today:string) {
  const stageIndex=task.stages.findIndex(s=>!s.completedOn);
  const stage=task.stages[stageIndex];
  const timing=taskStageDate(task,stageIndex);
  const date=timing.date||(!stage?task.payoutDate:undefined);
  const sum=(role:TaskLink['role'])=>(task.links||[]).filter(l=>l.role===role).reduce((n,l)=>n+l.cents,0);
  const payouts=sum('payout'),costs=sum('cost');
  const paidCents=task.receivedCents??payouts;
  const received=!!task.receivedOn || payouts>0;
  const sale=task.kind==='resale',sub=task.kind==='subscription';
  // Shopping volume is a rebate's basis. It is never a second cost of the rebate.
  const unit=task.costCents??(sale?task.purchaseCents:undefined);
  const costCents=(costs||undefined)??(unit!=null?unit*(sub?(task.periods||1):1):sale||sub?null:0);
  const gross=received?paidCents:task.expectedCents;
  const netCents=costCents==null||gross==null?null:gross-costCents-(task.feeCents??0);
  const awaitingPayment=task.status==='active'&&!received&&(sale||task.qualified===true);
  const due=timing.endDate||date;
  return {...timing,date,stageIndex,stage,paidCents,received,costCents,netCents,awaitingPayment,
    overdue:task.status==='active'&&!received&&!!due&&due<today};
}

const check=(condition:unknown,msg:string)=>{if(!condition)throw Error(msg)};
const money=(n:number)=>Number.isSafeInteger(n)&&n>=0&&n<=1e12;
const text=(s:unknown)=>typeof s==='string'&&!!s.trim()&&s.length<=4096;
const limit=(n:number)=>Number.isInteger(n)&&n>=0&&n<=36525;
const generatedId=(task:RewardTask)=>'reward-task:'+task.id;
const reference=(task:RewardTask)=>task.reference?.normalize('NFKC').trim().toLowerCase();
export function validateRewardTasks(state:RewardState,today:string) {
  const refs=new Set<string>(),claims=new Set<string>();
  const paid=new Set<string>();
  const offers=new Map(state.offers.map(o=>[o.id,o]));
  const entries=new Map(state.entries?.map(e=>[e.id,e]));
  for(const r of [...state.accounts,...state.entries||[]])if(r.payoutTransactionId){
    check(text(r.payoutTransactionId)&&!paid.has(r.payoutTransactionId),'银行到账已被其他记录占用。');
    paid.add(r.payoutTransactionId);
  }
  for(const o of state.offers) {
    check((o.activityGroup==null||['jobs','long_term'].includes(o.activityGroup)&&o.activityType==='long_term')&&
      (o.settlementMode==null||['single','quarterly'].includes(o.settlementMode)),'活动分组或结算方式无效。');
    check((o.payoutAccountId==null||text(o.payoutAccountId))&&(o.payoutKeyword==null||text(o.payoutKeyword)),'收款账户标识或关键字无效。');
  }
  for(const t of state.tasks||[]){
    const o=offers.get(t.offerId);
    check(o?.activityType==='long_term'&&t.userId===state.userId&&o.userId===state.userId&&text(t.title),'兼职项目所属平台或名称无效。');
    check(['active','paused','completed','cancelled'].includes(t.status)&&['subscription','cashback','referral','resale','other'].includes(t.kind),'项目状态或类型无效。');
    check(t.qualified==null||typeof t.qualified==='boolean','达标状态无效。');
    check(isISO(t.startedOn)&&[t.costDate,t.payoutDate,t.receivedOn].every(d=>d==null||isISO(d)),'项目日期无效。');
    check([t.expectedCents,t.costCents,t.purchaseCents,t.faceValueCents,t.feeCents,t.receivedCents].every(n=>n==null||money(n)),'请填写有效的整分金额。');
    check(t.periods==null||Number.isInteger(t.periods)&&t.periods>=1&&t.periods<=1200,'订阅期数应为 1 至 1200 期。');
    check([t.payoutAccountId,t.costAccountId,t.payoutKeyword,t.costKeyword,t.entryId].every(s=>s==null||text(s)),'关联标识或关键字无效。');
    if(t.reference!=null) {
      check(text(t.reference),'请填写有效的订单号。');
      const key=JSON.stringify([t.offerId,reference(t)]);
      check(!refs.has(key),'该平台已记录此订单号。');refs.add(key);
    }
    check(Array.isArray(t.stages)&&t.stages.length<=200,'项目阶段无效。');
    for(const s of t.stages){
      check(text(s.title)&&['fixed','relative','range','unknown'].includes(s.timing)&&
        (s.timing!=='fixed'&&s.timing!=='range'||isISO(s.date))&&
        (s.timing!=='range'||isISO(s.endDate)&&s.endDate!>=s.date!)&&
        (s.timing!=='relative'||limit(s.afterDays!))&&
        (s.remindDays==null||limit(s.remindDays))&&
        (s.completedOn==null||isISO(s.completedOn)&&s.completedOn<=today),'请核对项目阶段的日期、范围或提醒天数。');
    }
    check((t.excludedIds==null||Array.isArray(t.excludedIds)&&t.excludedIds.every(text)&&t.excludedIds.length<=1000)
       &&(t.links==null||Array.isArray(t.links)&&t.links.length<=1000),'项目流水关联无效。');
    const used=new Set<string>();
    for(const l of t.links||[]){
      check(['cost','payout'].includes(l.role)&&text(l.transactionId)&&money(l.cents)&&l.cents>0&&
        !paid.has(l.transactionId)&&!used.has(l.transactionId)&&!t.excludedIds?.includes(l.transactionId),'项目流水金额、方向或重复关联无效。');
      used.add(l.transactionId);
    }
    const view=taskView(t,today);
    check((view.costCents==null||money(view.costCents))&&(view.netCents==null||money(Math.abs(view.netCents))),'请核对成本、期数和净收益。');
    if(t.receivedOn!=null||t.receivedCents!=null||view.received) {
      check(t.status==='completed'&&isISO(t.receivedOn)&&t.receivedOn>=t.startedOn&&t.receivedOn<=today&&
        t.receivedCents!=null&&t.receivedCents>0,'实际到账须填写真实日期和金额。');
    }
    const e=t.entryId?entries.get(t.entryId):undefined;
    if(t.entryId||view.received&&view.netCents){
      check(e&&!e.payoutTransactionId&&e.userId===state.userId&&e.offerId===t.offerId&&e.kind==='earning'&&e.amountCents===view.netCents&&
        e.date===t.receivedOn&&!claims.has(e.id),'项目收益已变化或已被占用，请从原项目修改。');
      claims.add(e!.id);
    }
  }
}

/** Stable IDs for a verified bank payout with no separate ledger transaction. */
export const rewardSourceId=(key:string)=>'reward-source:'+key;

export function validPayoutAccount(user:User,id?:string){
  return !!id&&user.financeAccounts?.filter(a=>a.id===id&&a.active&&!a.deleted).length===1;
}

/** Verify a user-selected allocation against actual posted bank records. A partial
 * allocation is accepted only if its entire group balances in the same change. */
function allocations(state:RewardState,user:User,transactions:Transaction[],previous?:RewardState){
  const byId=new Map<string,{task:RewardTask;link:TaskLink}[]>();
  const owned=transactions.filter(t=>t.userId===state.userId);
  const dates=new Map<string,string>();
  for(const t of state.tasks||[]){
    const prior=previous?.tasks?.find(p=>p.id===t.id);
    const offer=state.offers.find(o=>o.id===t.offerId);
    check(offer&&t.userId===state.userId&&offer.userId===state.userId,'项目所属资料无效。');
    for(const k of ['payoutAccountId','costAccountId'] as const)
      if(t[k]&&t[k]!==prior?.[k])check(validPayoutAccount(user,t[k]),'项目账户不存在或已停用。');
    for(const link of t.links||[]){
      const group=byId.get(link.transactionId)||[];
      group.push({task:t,link});byId.set(link.transactionId,group);
    }
  }
  const booked=new Set([...state.accounts,...state.entries||[]].map(r=>r.payoutTransactionId).filter(Boolean));
  for(const [id,group] of byId){
    const role=group[0].link.role;
    const offer=state.offers.find(o=>o.id===group[0].task.offerId)!;
    check(!booked.has(id)&&group.every(g=>g.link.role===role && g.task.offerId===offer.id),'该流水已分配给其他活动。');
    const previousGroup=previous?.tasks?.filter(t=>t.links?.some(l=>l.transactionId===id))||[];
    // A stale bank observation must not block an unrelated activity or a later
    // import. Only unchanged historical allocations may keep their old receipt.
    if(previousGroup.length===group.length&&group.every(({task:t,link:l})=>{
      const old=previousGroup.find(p=>p.id===t.id);
      return old&&old.offerId===t.offerId&&old.receivedOn===t.receivedOn&&old.receivedCents===t.receivedCents&&
        old.costAccountId===t.costAccountId&&old.payoutAccountId===t.payoutAccountId&&
        old.links?.some(p=>p.transactionId===id&&p.role===l.role&&p.cents===l.cents);
    }))continue;
    check(group.length===1||role==='payout'&&offer.settlementMode==='quarterly'&&
      group.every(g=>g.task.payoutDate===group[0].task.payoutDate),'合并到账仅适用于同一平台的同一季度结算日。');
    const rows=owned.filter(r=>r.id===id),row=rows[0];
    const matches=user.bankImport?.records.filter(r=>r.transactionId===id||r.rewardReceipt?.allocation&&rewardSourceId(r.key)===id)||[];
    const rec=matches[0],s=rec?.source;
    const binding=user.bankImport?.bindings.filter(b=>b.sourceAccountId===s?.accountId)||[];
    const accountId=binding[0]?.accountId;
    const total=group.reduce((n,g)=>n+g.link.cents,0);
    check(matches.length===1&&rec.state==='applied'&&!rec.identityHold&&!s.pending&&s.postedDate&&s.cents===total&&
      matchesOriginalTransaction(s)&&!['interest','transfer','settlement'].includes(s.kind)&&!binding[0]?.canonicalSourceAccountId&&
      s.direction===(role==='payout'?'inflow':'outflow')&&binding.length===1&&validPayoutAccount(user,accountId)&&
      !rec.transferId&&!rec.internalPair&&!rec.weeklyCardIncomeLink&&!rec.payoutGroup&&!rec.ignoredEvidenceConflict&&
      !rec.ownTransferReceipt&&!rec.ownTransferDebit&&!s.raw.refund_of_transaction_id&&
      !user.bankImport?.accountSync?.issues.some(i=>i.sourceAccountId===s.accountId&&i.blocksTransactions)&&
      group.every(({task:t})=>offer.currency===(user.currency||'USD')&&
        (role==='payout'?(t.payoutAccountId||offer.payoutAccountId):t.costAccountId)===accountId),'请核对流水归属、金额、方向、账户及正式入账状态。');
    if(rec.rewardReceipt?.allocation) {
      const a=rec.rewardReceipt.allocation;
      check(!rows.length&&a.target==='task'&&a.ids.length===group.length&&group.every(g=>a.ids.includes(g.task.id)),'请先解除已确认的原始奖励流水关联。');
    } else {
      check(rows.length===1&&row.assetAccountId===accountId&&row.type===(role==='payout'?'income':'expense')&&
        Math.round(row.amount*100)===total&&row.statementLines?.length===1&&row.statementLines[0].key===s.key&&
        row.statementLines[0].accountId===accountId&&row.statementLines[0].amountCents===total&&
        row.incomeClass!=='labor'&&!row.repaymentDebtId&&!row.ubDailyExpense&&!rec.rewardReceipt,'请选择金额一致的本人正式银行流水。');
    }
    if(role==='payout')for(const {task:t} of group){
      dates.set(t.id,[dates.get(t.id)||'',s.postedDate!].sort()[1]);
      // Freeze this receipt's actual account even if the platform default later changes.
      t.payoutAccountId??=accountId;
    }
  }
  return dates;
}

/** Updates the staged reward collection only. No second transaction is inserted
 * in the ordinary ledger. Existing manual earnings are never deleted on unlink. */
export function reconcileTasks(state:RewardState,user:User,transactions:Transaction[],previous?:RewardState){
  check(state.userId===user.id,'不能跨资料关联项目。');
  const dates=allocations(state,user,transactions,previous);
  const tasks=state.tasks||[], prior=previous?.tasks||[];
  for(const old of prior){
    const t=tasks.find(x=>x.id===old.id);
    if(!t&&old.links?.length)throw Error('请先解除项目已关联的流水。');
    if(old.entryId===generatedId(old)){
      const e=state.entries?.find(e=>e.id===old.entryId);
      const before=previous?.entries?.find(e=>e.id===old.entryId);
      check(e&&before&&e.amountCents===before.amountCents&&e.date===before.date&&e.kind===before.kind&&
        e.offerId===before.offerId,'已关联收益只能从原项目更正。');
      if(!t || !dates.has(t.id)&&!t.receivedOn || (t.entryId&&t.entryId!==old.entryId)){
        state.entries=state.entries!.filter(e=>e.id!==old.entryId);
        if(t?.entryId===old.entryId)delete t.entryId;
      }
    }
  }
  for(const t of tasks){
    const priorTask=prior.find(p=>p.id===t.id);
    if(dates.has(t.id)){
      const paid=t.links!.filter(l=>l.role==='payout').reduce((n,l)=>n+l.cents,0);
      if(t.receivedCents!=null&&t.receivedCents!==paid)throw Error('实际到账金额与流水分摊金额不一致。');
      t.receivedCents=paid;t.receivedOn??=dates.get(t.id)!;
    }
    if(!t.receivedOn)continue;
    check(t.status!=='cancelled','已取消项目不能同时确认到账。');
    t.status='completed';t.receivedCents??=t.expectedCents??undefined;
    const view=taskView(t,t.receivedOn);
    const id=generatedId(t);
    if(t.entryId&&t.entryId!==id)continue; // validateRewardTasks verifies the referenced manual earning
    const existing=state.entries?.find(e=>e.id===id);
    if(existing)check(priorTask?.entryId===id,'项目收益标识已占用。');
    if(!view.netCents){
      if(existing)state.entries=state.entries!.filter(e=>e.id!==id);
      delete t.entryId;continue;
    }
    if(!existing&&(state.entries||[]).some(e=>e.userId===user.id&&e.offerId===t.offerId&&e.date===t.receivedOn&&
      e.kind==='earning'&&e.amountCents===view.netCents&&!tasks.some(task=>task.entryId===e.id)))
      throw Error('已有同平台同日同额收益，请通过 entryId 指明是否为原记录。');
    const next:ActivityEntry={id,userId:user.id,offerId:t.offerId,kind:'earning',date:t.receivedOn,
      amountCents:view.netCents,title:t.title,notes:existing?.notes??'',createdAt:existing?.createdAt||t.updatedAt,updatedAt:t.updatedAt};
    if(existing)Object.assign(existing,next);else(state.entries??=[]).push(next);
    t.entryId=id;
  }
  validateRewardTasks(state,localDateKey());
}
