import { activityTotals, actualReceipts, summary, isISO } from '../../services/bank-rewards/logic'
import { isJobOffer, taskStageDate, taskView } from '../../services/bank-rewards/tasks'
import type { RewardState, RewardTask } from '../../services/bank-rewards/types'
import type { Row } from './GoldenBoard'
import { overview, type Activity } from './overviewModel'

export type FundKind='income'|'deadline'|'release'|'cost'|'reminder'
export type FundEvent={
  kind:FundKind; date:string; endDate?:string; label:string; text?:string; cents?:number
  row:Row; task?:RewardTask
}
export type DashboardRow={
  key:string; item:Activity; task?:RewardTask; view?:ReturnType<typeof taskView>
  active:boolean; complete:boolean; review:boolean; due:number; awaitingPayment:boolean
  next?:FundEvent; search:string; amount:number|null
}
export function formatActivityAmount(currency:string, english:boolean){
  const formatter=new Intl.NumberFormat(english?'en-US':'zh-CN',{
    currency,style:'currency',currencyDisplay:'narrowSymbol',minimumFractionDigits:2,maximumFractionDigits:2
  })
  return (cents?:number|null)=>cents==null?'—':formatter.format(cents/100)
}
function byDate(a:FundEvent,b:FundEvent){return a.date.localeCompare(b.date)}

/** One item per bank offer or active task. Existing earning entries are evidence of
 * realized profit only; task expectations, statement links and transfers are never summed. */
export function activityDashboard(rows:Row[],state:RewardState,today:string,currency:string,en=false) {
  const valid=rows.filter(r=>r.o.currency===currency && r.o.userId===state.userId)
  const {items,events}=overview(valid,state,today,currency)
  const agenda:FundEvent[]=[]
  const entries:DashboardRow[]=[]
  const byOffer=new Map<string,RewardTask[]>()
  for(const task of state.tasks||[]){
    if(task.userId!==state.userId)continue
    const list=byOffer.get(task.offerId)||[]
    list.push(task);byOffer.set(task.offerId,list)
  }
  for(const item of items){
    const {r,history}=item
    const {o,a,dd,status}=r
    if(o.archived||o.userId!==state.userId)continue
    if(!history){
      const active=status.key==='active'&&!a?.historyOnly
      const dates:FundEvent[]=events.filter(e=>e.r===r).map(({date,label,kind,text})=>({date,label,kind,text,row:r}))
      if(a && !a.closedOn && !a.historyOnly && r.safe && r.safe>=today){
        dates.push({kind:'release',date:r.safe,label:en?'Earliest safe closure':'安全关户日',row:r})
      }
      if(r.e.date && r.e.date>=today && r.e.status==='waiting'){
        dates.push({kind:'deadline',date:r.e.date,label:en?'Eligible again':'可再次申请',row:r})
      }
      if(active&&dd&&!dd.done){
        const next=dd.periods.find(p=>p.start && p.start>today)
        if(next)dates.push({kind:'deadline',date:next.start,label:en?'Next period starts':'下期考核开始',row:r})
        if(dd.ally300&&!dd.ally300.anchorMonth&&!dates.some(e=>e.date===dd.ally300.firstDeadline)){
          dates.push({kind:'deadline',date:dd.ally300.firstDeadline,label:en?'First period deadline':'首期资格截止',row:r})
        }
      }
      const paid=a?actualReceipts(a).reduce((s,e)=>s+e.cents,0):0
      const partial=!!(paid && o.bonusCents!=null && paid!==o.bonusCents && !o.cycleAnchor && o.rewardMode!=='separate')
      const review=active && (partial || status.tone==='amber' || status.tone==='red' ||
        !!dd?.ally300&&!dd.ally300.anchorMonth || dates.some(e=>e.kind==='income'&&e.date<today))
      const due=active&&!partial?item.due:0
      // Partial, unallocated receipts cannot establish a second payout date or amount.
      if(!due)for(let n=dates.length-1;n>=0;--n)if(dates[n].kind==='income')dates.splice(n,1)
      agenda.push(...dates)
      entries.push({key:'offer:'+o.id,item,active,complete:['received','closed','eligible'].includes(status.key),review,due,
        awaitingPayment:due>0, next:dates.sort(byDate)[0],search:item.search,amount:o.bonusCents})
      continue
    }
    const tasks=byOffer.get(o.id)||[]
    // A platform with only historical entries stays discoverable without becoming a pending task.
    if(!tasks.length)entries.push({key:'platform:'+o.id,item,active:false,complete:status.key==='ended',review:false,
      due:0,awaitingPayment:false,search:item.search,amount:history.total})
    for(const task of tasks){
      const view=taskView(task,today)
      const active=status.key==='active' && task.status==='active'
      const dates:FundEvent[]=[]
      const expected=(date:string|undefined,kind:'cost'|'income',cents:number|undefined|null,label:string)=>{
        if(date&&isISO(date))dates.push({row:r,task,date,kind,cents:cents??undefined,label})
      }
      if(active){
        if(!task.links?.some(l=>l.role==='cost'))expected(task.costDate,'cost',task.costCents,en?'Expected charge':'预计扣款')
        if(!view.received)expected(task.payoutDate,'income',task.expectedCents,view.awaitingPayment?(en?'Expected payout':'预计到账'):(en?'If qualified':'达标后预计到账'))
        task.stages.forEach((stage,i)=>{
          if(stage.completedOn)return
          const {date,endDate,remindOn}=taskStageDate(task,i)
          if(date){
            const sameDay=dates.find(e=>e.date===date && (e.kind==='cost'||e.kind==='income') && !endDate)
            if(sameDay)sameDay.label=stage.title+' · '+sameDay.label
            else dates.push({row:r,task,date,endDate,label:stage.title,kind:'deadline'})
          }
          if(remindOn && remindOn!==date && remindOn>=today)
            dates.push({row:r,task,date:remindOn,label:stage.title,kind:'reminder'})
        })
        agenda.push(...dates)
      }
      const awaitingPayment=active && view.awaitingPayment
      const review=active&&(view.overdue || (view.received && view.netCents===null) ||
        dates.some(e=>e.kind!=='reminder'&&(e.endDate||e.date)<today))
      entries.push({key:'task:'+task.id,item,task,view,active,complete:task.status==='completed',
        review,due:0,awaitingPayment,next:dates.filter(e=>e.kind!=='reminder').sort(byDate)[0],
        amount:view.received?view.paidCents:task.expectedCents,
        search:[item.search,task.title,task.notes,...task.stages.map(s=>s.title)].join(' ').toLowerCase()})
    }
  }
  entries.sort((a,b)=>Number(b.review)-Number(a.review) ||
    (a.next?.date||'9999-12-32').localeCompare(b.next?.date||'9999-12-32') || a.item.r.o.bankName.localeCompare(b.item.r.o.bankName))
  const all=state.offers.filter(o=>o.userId===state.userId&&o.currency===currency)
  const long = all.filter(o=>o.activityType==='long_term')
  const bank=summary(state,currency,today)
  const recurring=activityTotals(state,long.filter(o=>!isJobOffer(state,o)).map(o=>o.id),today)
  const jobs=activityTotals(state,long.filter(o=>isJobOffer(state,o)).map(o=>o.id),today)
  const pending=entries.filter(e=>e.awaitingPayment)
  const bankPending=pending.filter(e=>!e.task).reduce((s,e)=>s+e.due,0)
  const unsettled=pending.filter(e=>e.task)
  const subtotal=(amounts:Array<number|null>)=>amounts.some(c=>c==null)?null:amounts.reduce((s,c)=>s+(c||0),0)
  const gross=subtotal(unsettled.map(e=>e.amount))
  const net=subtotal(unsettled.map(e=>e.view?.netCents??null))
  // Use the same unpaid sales as the gross figure. A subscription, a rebate's
  // purchase basis and a selling fee are not capital tied up in resale stock.
  const sales=unsettled.filter(e=>e.task?.kind==='resale')
  const principal=sales.reduce((sum,e)=>sum+(e.view?.costCents??0),0)
  const missingCosts=sales.filter(e=>e.view?.costCents==null).length
  const totals={
    one_time:{total:bank.total,month:bank.monthTotal,pending:bankPending,profit:bankPending,count:bank.receivedCount},
    long_term:{total:recurring.total,month:recurring.month,pending:0,profit:0,count:recurring.count},
    jobs:{total:jobs.total,month:jobs.month,pending:gross,profit:net,count:jobs.count,principal,missingCosts},
    overview:{total:bank.total+recurring.total+jobs.total, month:bank.monthTotal+recurring.month+jobs.month,
      pending:gross==null?null:bankPending+gross, profit:net==null?null:bankPending+net,
      count:bank.receivedCount+recurring.count+jobs.count},
  }
  const amounts=new Map(all.map(o=>[o.id,o]))
  // The earning already contains the realized net for its task. Never add the
  // gross bank credit, the cost or the quarterly settlement as a second event.
  const taskByEntry=new Map((state.tasks||[]).filter(t=>t.entryId&&t.userId===state.userId).map(t=>[t.entryId,t]))
  const recent=[
    ...(state.entries||[]).filter(e=>e.kind==='earning'&&e.userId===state.userId&&amounts.get(e.offerId)?.activityType==='long_term')
      .map(e=>({o:amounts.get(e.offerId)!,cents:e.amountCents,date:e.date,accountId:undefined,task:taskByEntry.get(e.id)})),
    ...state.accounts.filter(a=>a.userId===state.userId&&amounts.has(a.offerId)&&amounts.get(a.offerId)?.activityType!=='long_term')
      .flatMap(a=>actualReceipts(a).map(e=>({o:amounts.get(a.offerId)!,cents:e.cents,date:e.date,accountId:a.id,task:undefined})))
  ].sort((a,b)=>b.date.localeCompare(a.date))
  return {entries,agenda:agenda.filter(e=>isISO(e.date)).sort(byDate),recent,totals}
}
export type Dashboard=ReturnType<typeof activityDashboard>
export type ActivityGroup=keyof Dashboard['totals']

/** Filter the calendar and both side panels without changing totals or excluding archived receipts. */
export function calendarDashboard(model:Dashboard,state:RewardState,group:ActivityGroup):Dashboard{
  if(group==='overview')return model
  const ids=new Set(state.offers.filter(o=>o.userId===state.userId&&
    (o.activityType!=='long_term'?'one_time':isJobOffer(state,o)?'jobs':'long_term')===group).map(o=>o.id))
  return {...model,agenda:model.agenda.filter(e=>ids.has(e.row.o.id)),
    entries:model.entries.filter(e=>ids.has(e.item.r.o.id)),recent:model.recent.filter(e=>ids.has(e.o.id))}
}
