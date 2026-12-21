import type { RewardState } from '../../services/bank-rewards/types'
import {
  accountStatus, hasDdConflict, activityTotals, actualReceipts, addDays, eligibility, money, rewardComponentProgress,
  rewardPayoutSchedule, summary,
} from '../../services/bank-rewards/logic'
import type { Row } from './GoldenBoard'

export const filters = [
  ['active','进行中'], ['received','已到账'], ['all','全部'],
  ['closed','已关户'], ['eligible','可重奖'], ['archived','已归档'],
]
export const sorts = [
  ['size','大卡优先'], ['updated','最近更新'], ['bonus','奖励金额'], ['ddAmount','DD 要求金额'],
  ['open','开户日期'], ['dd','进度 / 截止日期'], ['safe','安全关户日期'], ['repeat','可再次申请日期'],
]
export function matches(r:Row, key:string) {
  if (key === 'all') return !r.o.archived
  if (key === 'closed') return !r.o.archived && !!r.a?.closedOn
  return r.status.key === key
}
type Event = { r: Row; date: string; label: string; text: string; kind: 'deadline'|'income'|'release' }
export function overview(rows:Row[], state:RewardState, today:string, currency:string) {
  const fmt=(n:number)=>money(n,currency)
  const long:Row[] = state.offers.filter(o=>o.activityType==='long_term' && o.currency===currency)
    .map(o=>({o,status:accountStatus(undefined,o,state,today),e:eligibility(o,state,today),dd:null,safe:null}))
  const earned=summary(state,currency,today).total
  const ongoing=activityTotals(state,long.map(r=>r.o.id),today).total
  const events:Event[]=[]
  const until=addDays(today,30)
  let held=0,free=0,soon=0,pending=0
  const items=[...rows,...long].map(r=>{
    const {o,a,dd}=r, dep=dd?.deposit
    const history=o.activityType==='long_term'?activityTotals(state,[o.id],today):null
    const parts=a?rewardComponentProgress(a,o,state,today):null
    const paid=a?actualReceipts(a).reduce((sum,x)=>sum+x.cents,0):0
    const periods=dd?.periods??[]
    const idx=periods.findIndex(p=>p.start && p.start<=today && today<=p.end)
    const period=periods[idx]
    const measures=period?[
      {name:'DD',goal:o.ddAmountCents,amount:period.deposits},
      {name:o.cycleCreditCents?'借记卡消费':'消费',goal:o.cycleDebitCents,amount:period.spending},
      {name:'信用卡消费',goal:o.cycleCreditCents,amount:period.creditSpending},
    ].filter((x):x is {name:string;goal:number;amount:number}=>!!x.goal):[]
    const featured=measures.length>1 && r.status.key==='active' && !a?.historyOnly
    const live=!o.archived && !a?.historyOnly && !a?.closedOn && !['denied','ineligible'].includes(o.applicationStatus)
    const gaps=measures.filter(x=>x.amount<x.goal).map(x=>x.name+' 还差 '+fmt(x.goal-x.amount))
    let due=0
    const payout=(value:number, date:string|null, label:string)=>{
      if (value<=0) return
      due+=value
      if (date) events.push({r,date,label,text:'+'+fmt(value),kind:'income'})
    }
    if (live && a && dd) {
      if (parts && !a.componentReceipts && paid>0) {
        // A legacy aggregate has no allocation. Never invent which part paid out.
        const earned=[parts.dd,parts.deposit].reduce((n,x)=>n+(x.qualified?x.bonusCents||0:0),0)
        payout(earned-paid,null,'分项奖励待核对')
      } else if (parts) {
        for (const x of [parts.dd,parts.deposit]) {
          if (!x.qualified) continue
          const plan=rewardPayoutSchedule(o,a.openedOn,x.qualifiedOn)
          payout((x.bonusCents||0)-(x.receipt?.cents||0),plan.date,(x===parts.dd?'DD':'存款')+'奖励'+plan.dateLabel)
        }
      } else if (dd.ally300 && !dd.ally300.otherConditionsPending && dd.required && o.bonusCents) {
        // ALLY300 has equal monthly payouts. Receipts are cumulative, without a per-month mapping.
        const earnedCents=Math.round(o.bonusCents*dd.count/dd.required)
        const next=dd.ally300.periods.find(p=>p.payoutBy)
        payout(earnedCents-paid,paid?null:next?.payoutBy??null,'首期奖励最迟到账')
      } else if (!dd.ally300 && dd.done && !a.bonusSettled) {
        const plan=rewardPayoutSchedule(o,a.openedOn,dd.last)
        payout((o.bonusCents||0)-paid,plan.date,'奖励'+plan.dateLabel)
      }
      pending+=due
      if (dep?.amountCents && dep.known && !dep.broken && dep.end) {
        const amount=dep.amountCents,day=addDays(dep.end,1)
        if (day<=today) free+=amount
        else { held+=amount; if (day<=until) soon+=amount }
        events.push({r,date:day<=today?today:day,label:day<=today?'已到可释放日':'资金可释放',text:fmt(amount),kind:'release'})
      } else if (dep?.fundingDeadline && !dep.start && dep.fundingDeadline>=today)
        events.push({r,date:dep.fundingDeadline,label:'存入截止',text:fmt(dep.goal),kind:'deadline'})
    }
    if (live && r.status.key==='active' && !dd?.done) {
      const tx=dd?.transactions
      const txEnd=tx?.goal&&!tx.done&&tx.count<tx.goal ? tx.deadline : null
      if(txEnd&&txEnd>=today&&tx)events.push({r,date:txEnd,kind:'deadline',label:'合格交易截止',text:'还差 '+(tx.goal-tx.count)+' 笔'})
      const end=a?(period?.end||dd?.deadline):o.expiresOn
      if (end && end>=today && !hasDdConflict(o) && !period?.metOn && (!a || !!dd?.periods.length || !!o.ddCount || !!o.ddAmountCents || !!o.cycleDebitCents || !!o.cycleCreditCents)) {
        const amountGap=o.ddAmountMode==='total' && o.ddAmountCents && dd?o.ddAmountCents-dd.totalCents:0
        events.push({r,date:end,kind:'deadline',
          label:history?'活动截止':period?'第 '+(idx+1)+' 期考核截止':a?'条件截止':'申请截止',
          text:gaps.length>1?'还差 '+gaps.length+' 项':gaps[0] || (amountGap>0?'还差 '+fmt(amountGap):r.status.label)})
      }
    }
    const search=[o.bankName,o.productName,o.notes,o.requirements,o.additionalConditions,...state.accounts
      .filter(x=>x.offerId===o.id).map(x=>x.notes)].join(' ').toLowerCase()
    return {r,history,parts,due,idx,period,measures,featured,gaps,search}
  })
  events.sort((a,b)=>a.date.localeCompare(b.date))
  return {events,items,held,free,soon,pending,earned,ongoing}
}
export type Activity = ReturnType<typeof overview>['items'][number]

