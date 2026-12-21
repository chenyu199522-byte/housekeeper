import {addDays, addMonths, isISO} from './dateOnly';
import type {RewardAccount, RewardDdEvent, RewardOffer, RewardState} from './types';

// Ally Spending Account, terms updated Nov 25, 2026.
// https://www.ally.com/content/dam/pdf/corporate/offercode/ALLY300.pdf
const anchor = 'ally300_first_qualified_month';
const firstDay = '2026-11-16', lastDay = '2026-12-10';
const minimum = 100_000, months = 6, payoutDays = 30;
export const ally300Deadline = (openedOn:string) => addDays(openedOn,60);

function checkCampaign(o:RewardOffer) {
  const code = o.promoCode?.trim();
  if (!/^ally(?: bank)?$/i.test(o.bankName.trim()) || !/\bspending\s+account\b/i.test(o.productName)
      || !(code ? /^ally300$/i.test(code) : /\bally300\b/i.test(o.productName))
      || o.expiresOn!==lastDay || (o.startsOn!=null && o.startsOn!==firstDay)
      || o.activityType==='long_term' || o.currency!=='USD' || o.bonusCents!==30_000
      || o.cycleBasis!=='calendar' || o.rewardCycleCount!==months || o.ddAmountCents!==minimum
      || o.ddCount!=null || o.ddAmountMode!=='total' || (o.deadlineDays!=null && o.deadlineDays!==60)
      || o.cycleCreditCents || o.cycleDebitCents || o.transactionGoal || o.depositGoalCents
      || o.rewardMode==='separate') {
    throw new Error('活动代码、期限或条件不符，不能套用本期 ALLY300 规则。请保留原记录并核对。');
  }
}

export function validateAllyTerms(o:RewardOffer) {
  checkCampaign(o);
  if (o.cycleAnchor!==anchor || o.payoutDays!==payoutDays || o.payoutAnchor!=='qualification'
      || o.payoutTiming!=='within' || o.payoutDayUnit!=='calendar') {
    throw new Error('ALLY300 按每期达标后 30 个自然日内付款，请核对活动条款。');
  }
}

export function validateAllyAccount(a:RewardAccount) {
  if (!isISO(a.openedOn) || a.openedOn<firstDay || a.openedOn>lastDay || Object.keys(a.periodRanges||{}).length)
    throw new Error('开户日期或自定义期次与本期 ALLY300 冲突，请核对原始资料。');
}

/** Opt-in only. Do not rewrite evidence, legacy receipts, account data or the user's text. */
export function migrateAlly300(state:RewardState, existing:RewardOffer):RewardOffer {
  const saved=state.offers.find(o=>o.id===existing?.id);
  if (!saved || saved.userId!==state.userId || existing.userId!==state.userId)
    throw new Error('找不到当前资料的原活动。');
  checkCampaign(saved);
  if (saved.cycleAnchor!==undefined) {
    validateAllyTerms(saved);
    return saved;
  }
  const accounts=state.accounts.filter(a=>a.offerId===saved.id && !a.historyOnly);
  const a=accounts[0];
  if (accounts.length!==1 || a.userId!==state.userId || a.closedOn || saved.archived
      || ['denied','ineligible'].includes(saved.applicationStatus)
      || a.bonusReceivedOn || a.bonusReceivedCents!=null || Object.keys(a.componentReceipts||{}).length
      || (saved.payoutDays!=null && saved.payoutDays!==payoutDays)
      || (saved.payoutAnchor && saved.payoutAnchor!=='qualification') || saved.payoutDayUnit==='business'
      || saved.payoutTiming==='after') {
    throw new Error('ALLY300 账户、奖励到账或付款条款存在冲突。请先核对，原记录未改动。');
  }
  validateAllyAccount(a);
  return {...saved,cycleAnchor:anchor,payoutDays,payoutAnchor:'qualification',payoutTiming:'within',payoutDayUnit:'calendar'};
}

interface Month {deposits:number; metOn:string|null}

/** Reconstruct the earliest threshold crossing from posted, explicitly confirmed DD.
 * An advancing clock cannot slide the anchor or restart a broken streak. */
export function ally300Progress(a:RewardAccount, events:RewardDdEvent[], today:string) {
  const firstDeadline=ally300Deadline(a.openedOn);
  const byMonth = new Map<string, Month>();
  let firstMetOn:string|null=null, unverifiedCount=0;
  // ddProgress supplies a date-sorted copy. Do not use balances, generic transfers or rewards.
  for (const e of events) {
    if (e.userId!==a.userId || e.accountId!==a.id || e.date<a.openedOn || e.date>today
        || (a.closedOn && e.date>a.closedOn) || (e.kind && e.kind!=='dd')) continue;
    if (e.kind!=='dd' || e.qualifiedDirectDeposit!==true || !e.sourceNote?.trim()
        || !Number.isSafeInteger(e.amountCents) || e.amountCents<=0) {
      unverifiedCount++;
      continue;
    }
    const key=e.date.slice(0,7);
    const m=byMonth.get(key) ?? {deposits:0,metOn:null};
    m.deposits+=e.amountCents;
    if (!m.metOn && m.deposits>=minimum) {
      m.metOn=e.date;
      if (!firstMetOn && e.date<=firstDeadline) firstMetOn=e.date;
    }
    byMonth.set(key,m);
  }
  const anchorMonth=firstMetOn?.slice(0,7) ?? null;
  let brokenIndex:number|null=null;
  const periods=[];
  if (anchorMonth) {
    for(let i=0;i<months;i++) {
      const start=addMonths(anchorMonth+'-01',i);
      const end=addDays(addMonths(start,1),-1);
      const m=byMonth.get(start.slice(0,7));
      const metOn=brokenIndex===null ? m?.metOn ?? null : null;
      if (brokenIndex===null && !metOn && today>end) brokenIndex=i;
      periods.push({start:start<a.openedOn?a.openedOn:start,end,deposits:m?.deposits ?? 0,metOn,
        payoutBy:metOn ? addDays(metOn,payoutDays) : null});
    }
  }
  const deadline=anchorMonth ? periods.find(p=>!p.metOn)?.end ?? null : firstDeadline;
  const thisMonthCents=!anchorMonth && today>firstDeadline ? 0 : byMonth.get(today.slice(0,7))?.deposits ?? 0;
  return {firstDeadline,firstMetOn,anchorMonth,thisMonthCents,brokenIndex,unverifiedCount,deadline,periods};
}
