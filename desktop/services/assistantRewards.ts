import {componentReceiptTotals,validateOfferEdit,canSettleBonus} from './bank-rewards/logic';
import type {RewardAccount,RewardDdEvent,RewardOffer,RewardState} from './bank-rewards/types';

/** Only the assistant's staged row may change. The original state protects paid
 * accounts even when a preceding operation in this batch edited the same offer's details. */
export function prepareRewardOffer(state:RewardState,original:RewardState|undefined,old:RewardOffer|undefined,
  next:RewardOffer,patch:Partial<RewardOffer>) {
  const changed = (...keys:(keyof RewardOffer)[])=>keys.some(key=>Object.hasOwn(patch,key));
  if (changed('depositHoldBasis','depositHoldMonths','depositHoldDays','depositStartOffsetDays','depositEndOffsetDays')) {
    const fixed = next.depositHoldBasis==='opening';
    if (fixed && (next.depositHoldDays!=null || next.depositHoldMonths!=null))
      throw Error('按合格存款日维持指定天数请用 funded，开户区间请填写起止天数。');
    if (fixed && (next.depositStartOffsetDays==null || next.depositEndOffsetDays==null))
      throw Error('请核对开户区间的起止天数。');
    if (!fixed && (next.depositStartOffsetDays!=null || next.depositEndOffsetDays!=null))
      throw Error('按开户区间持有须指定 depositHoldBasis 为 opening。');
  }
  if (changed('rewardCycleCount','ddCount') && next.rewardCycleCount && next.ddCount)
    throw Error('连续考核期数与单期直存笔数冲突，请先核对活动条款。');
  if (changed('transactionMode','transactionGoal','transactionCycleCount','transactionCycleBasis','transactionStatementDay') &&
    next.transactionMode==='periodic' && (!next.transactionCycleBasis || !next.transactionGoal ||
      next.transactionCycleBasis==='statement'&&!next.transactionStatementDay))
    throw Error('按期合格交易须有交易目标和周期依据，账单周期须有账单截止日。');
  if(next.rewardMode==='separate') {
    if(next.activityType==='long_term') throw Error('分项奖励只适用于开户活动。');
    if(next.ddBonusCents==null||next.depositBonusCents==null) throw Error('请填写两项奖励金额。');
    const total=next.ddBonusCents+next.depositBonusCents;
    if(!Number.isSafeInteger(total)||total>1e12||('bonusCents' in patch&&patch.bonusCents!==total))
      throw Error('奖励总额须等于两项奖励之和。');
    next.bonusCents=total;
  } else if(patch.ddBonusCents!=null||patch.depositBonusCents!=null) {
    throw Error('分项奖励金额须同时设置 rewardMode 为 separate。');
  }
  if(old) {
    if(original) validateOfferEdit(original,old,next);
    validateOfferEdit(state,old,next);
  }
}

/** Confirmation belongs to one posted DD. Never inherit it across changes of date, amount or evidence. */
export function validateRewardDdChange(state:RewardState,old:RewardDdEvent|undefined,next:RewardDdEvent,patch:Partial<RewardDdEvent>) {
  if(old && (old.kind??'dd')!==(next.kind??'dd')) throw Error('不能将已有消费改作合格直存或变更记录类型。');
  if(patch.qualifiedDirectDeposit===undefined&&!old?.qualifiedDirectDeposit) return;
  const account=state.accounts.find(a=>a.id===next.accountId&&a.userId===state.userId);
  const offer=state.offers.find(o=>o.id===account?.offerId&&o.userId===state.userId);
  if(offer?.cycleAnchor!=='ally300_first_qualified_month'||!account||account.historyOnly||next.kind!=='dd')
    throw Error('合格直存确认仅适用于已迁移的 ALLY300 账户，请明确指定 kind 为 dd。');
  if(patch.qualifiedDirectDeposit&&!patch.sourceNote?.trim()) throw Error('确认合格直存须填写实际入账依据 sourceNote。');
  if(old?.qualifiedDirectDeposit&&patch.qualifiedDirectDeposit===undefined&&
    (next.date!==old.date||next.amountCents!==old.amountCents||next.sourceNote!==old.sourceNote))
    throw Error('直存的日期、金额或依据有变，请重新确认是否属于已入账的合格直存。');
}

export function prepareRewardAccount(state:RewardState,old:RewardAccount|undefined,next:RewardAccount,patch:Partial<RewardAccount>) {
  const offer=state.offers.find(o=>o.id===next.offerId&&o.userId===state.userId);
  if(!offer) throw Error('奖励账户的活动不存在。');
  if (!old) {
    if (patch.minHoldDays===undefined && !next.historyOnly) next.minHoldDays=offer.minHoldDays;
    if (patch.closureMethod===undefined) next.closureMethod=offer.closureMethod;
    if (state.accounts.some(a=>a.offerId===next.offerId && a.openedOn===next.openedOn && !a.historyOnly && !next.historyOnly))
      throw Error('该活动在同一天已有开户记录，请核对后使用原账户。');
  }
  if(patch.periodRanges) {
    if (offer.cycleBasis!=='custom'||!offer.rewardCycleCount||next.historyOnly ||
        Object.keys(patch.periodRanges).some(k=>Number(k)>=offer.rewardCycleCount!))
      throw Error('请按活动的自定义期数登记实际起止日期。');
    next.periodRanges={...old?.periodRanges,...patch.periodRanges};
  }
  if (patch.bonusSettled!==undefined) {
    if (!old || Object.keys(patch).length!==1 || (patch.bonusSettled && !canSettleBonus(old,offer)))
      throw Error('请单独确认已登记的普通开户奖励实收金额。');
  } else if(old && (old.bonusReceivedCents!==next.bonusReceivedCents || old.bonusReceivedOn!==next.bonusReceivedOn)) {
    delete next.bonusSettled;
  }
  if(patch.additionalConditionsMetOn && (next.historyOnly || !offer.additionalConditions?.trim()))
    throw Error('请先明确活动的附加条件。');
  if(patch.qualifyingTransactions) {
    if(!offer.transactionGoal||next.historyOnly) throw Error('活动须有合格交易目标，且账户不能是历史记录。');
    const rows=new Map((old?.qualifyingTransactions??[]).map(r=>[r.id,r]));
    for(const item of patch.qualifyingTransactions) {
      if([...rows.values()].some(r=>r.id!==item.id && r.date===item.date && r.note.trim()===item.note.trim()))
        throw Error('同日已有相同的合格交易，请先核对凭据。');
      rows.set(item.id,item);
    }
    next.qualifyingTransactions=[...rows.values()];
  }
  if(patch.depositBalances) {
    if(!offer.depositGoalCents||next.historyOnly) throw Error('只能给有存款条件的非历史账户登记合格存款余额。');
    const rows=new Map((old?.depositBalances??[]).map(r=>[r.id,r]));
    for(const item of patch.depositBalances) {
      const previous=rows.get(item.id);
      rows.set(item.id,{...previous,...item,note:item.note??previous?.note??''});
    }
    next.depositBalances=[...rows.values()];
  }
  if((offer.rewardMode==='separate'||old?.componentReceipts?.dd||old?.componentReceipts?.deposit) &&
    ('bonusReceivedOn' in patch||'bonusReceivedCents' in patch))
    throw Error('分项奖励须用 componentReceipts 分别登记，不可直接写合计到账。');
  if(!patch.componentReceipts) return;
  if(offer.rewardMode!=='separate') throw Error('合并领奖的活动不能登记分项到账。');
  const previous=old?.componentReceipts??{};
  if(old) {
    const totals=componentReceiptTotals(previous);
    if(old.bonusReceivedOn!==totals.bonusReceivedOn||old.bonusReceivedCents!==totals.bonusReceivedCents)
      throw Error('原到账合计与分项不一致，请先核实已有到账记录。');
  }
  const receipts={...previous};
  for(const key of ['dd','deposit'] as const) {
    const item=patch.componentReceipts[key],prior=previous[key];
    if(!item) continue;
    if(prior&&(item.date!==prior.date||item.cents!==prior.cents))
      throw Error('该分项已有不同到账记录，请先核对原始凭证，不可覆盖。');
    receipts[key]=prior??item;
  }
  next.componentReceipts=receipts;
  Object.assign(next,componentReceiptTotals(receipts));
}

/** Only discard an untouched duplicate of a specific account with a posted receipt.
 * Fail closed for unknown fields. Never use the cascading account deletion path. */
export function checkEmptyDuplicate(state:RewardState, target:RewardAccount, keepId:string, offerId:string, openedOn:string) {
  const offer=state.offers.find(o=>o.id===offerId && o.userId===state.userId);
  const pair=state.accounts.filter(a=>a.offerId===offerId && a.openedOn===openedOn);
  const keep=pair.find(a=>a.id===keepId);
  if (!offer || offer.activityType==='long_term' || pair.length!==2 || !pair.includes(target) ||
      target.userId!==state.userId || !keep || keep===target || keep.userId!==state.userId ||
      keep.historyOnly || keep.closedOn || !keep.bonusReceivedOn || !(keep.bonusReceivedCents!>0))
    throw Error('未能确认同活动、同开户日且已有实收的唯一保留账户。');
  if (state.ddEvents.some(row=>row.accountId===target.id)) throw Error('重复账户仍有直存或消费明细，已保留。');
  const metadata=new Set(['id','userId','offerId','openedOn','createdAt','updatedAt']);
  for(const [key,value] of Object.entries(target)){
    if(metadata.has(key))continue;
    if(['name','notes','closureMethod','bonusNotes','closureNotes'].includes(key) && (value==null || value===''))continue;
    if(['historyOnly','minHoldOverride','bonusSettled'].includes(key) && (value==null || value===false))continue;
    // Obsolete preference, never proof of income. The caller also checks the
    // transaction source IDs, including archived and imported transactions.
    if(key==='syncIncome' && (value==null || typeof value==='boolean'))continue;
    if(['promoRedeemedOn','additionalConditionsMetOn','bonusReceivedOn','bonusReceivedCents','closedOn','exchangeRate'].includes(key) && value==null)continue;
    if(['depositBalances','qualifyingTransactions'].includes(key) && (value==null || Array.isArray(value)&&value.length===0))continue;
    if(['componentReceipts','periodRanges'].includes(key) && (value==null || typeof value==='object'&&!Object.keys(value).length))continue;
    if(key==='incomeCurrency' && value==='USD')continue;
    if(key==='minHoldDays' && (value==null || (!target.minHoldOverride && value===offer.minHoldDays)))continue;
    if(key==='closureMethod' && value===offer.closureMethod)continue;
    throw Error('重复账户存在额外资料，已保留。请核对字段 '+key);
  }
}
