import React from 'react'
import { CalendarDays, ChevronLeft,ChevronRight, Clock3, Info,ListChecks } from 'lucide-react'
import {PayoutCard} from './PayoutCard'
import SettingsSelect from '../../components/SettingsSelect'
import { englishText } from '../../services/langlib/display'
import { addDays,addMonths,daysBetween,isISO,ms } from '../../services/bank-rewards/dateOnly'
import type { RewardOffer } from '../../services/bank-rewards/types'
import type { User } from '../../types'
import { language } from './RewardTaskLabels'
import { BankMark,currencies } from './ui'
import { formatActivityAmount, type Dashboard, type FundEvent } from './ActivityDashboard'

type Props = {
  compact?:boolean; model:Dashboard; today:string; currency:string; english:boolean;user:User;selectedDay?:string;viewMonth?:string
  setCurrency:(code:string)=>void
  open:(offer:RewardOffer, taskId?:string,accountId?:string)=>void
  openCalendar:(day?:string)=>void
}
type CalendarItem=FundEvent|(Dashboard['recent'][number]&{kind:'received'})

export function ActivityCurrency({currency,setCurrency,english}:Pick<Props,'currency'|'setCurrency'|'english'>){
  return <SettingsSelect aria-label={english?'Activity currency':'活动币种'} value={currency} onChange={ev=>setCurrency(ev.target.value)}>
    {currencies.map(c=><option key={c} value={c}>{c}</option>)}
  </SettingsSelect>
}

export function showRange(ev:Pick<FundEvent,'date'|'endDate'>,today?:string){
  const pretty=(iso:string)=>iso.slice(iso.slice(0,4)===today?.slice(0,4)?5:0).replaceAll('-','/')
  return pretty(ev.date)+(ev.endDate&&ev.endDate!==ev.date?' – '+pretty(ev.endDate):'')
}
export function calendarDays(day:string){
  const start=day.slice(0,8)+'01'
  const offset=(new Date(ms(start)).getUTCDay()+6)%7
  const days=start==='9999-12-01'?31:daysBetween(start,addMonths(start,1))
  const size=Math.ceil((offset+days)/7)*7
  return Array.from({length:size},(_,i)=>addDays(start,i-offset))
}
export default function ActivityCalendar(props:Props) {
  const {compact,english,currency,model,today,open,openCalendar,user}=props
  const {agenda,entries,recent}=model
  const t=language(english),money=formatActivityAmount(currency,english)
  const upcoming=agenda.filter(e=>(e.endDate||e.date)>=today)
  const categories={
    received:t('已到账','Received'),
    income:t('预计到账','Payout'),cost:t('预计扣款','Charge'),deadline:t('条件提醒','Milestone'),
    release:t('释放与关户','Release & closure'),reminder:t('提醒','Reminder'),maturity:t('奖励满期','Maturity')
  }
  const title=(e:CalendarItem)=>e.task?.title||(e.kind==='received'?e.o:e.row.o).bankName
  const desc=(e:CalendarItem)=>e.kind==='received'
    ?e.task?t('已到账 · 净收益','Received · Net earnings'):categories.received
    :english&&!e.task?englishText(e.label):e.label
  const kind=(e:CalendarItem)=>e.kind==='income'&&e.row.o.payoutTiming==='after'&&!e.task?'maturity':e.kind
  const amount=(e:CalendarItem)=>e.kind==='received'?(e.cents>0?'+':'')+money(e.cents):
    e.cents!=null?money(e.kind==='cost'?-e.cents:e.cents):english&&e.text?englishText(e.text):e.text
  function distance(date:string){
    const n=daysBetween(today,date)
    return n===0?t('今天','Today'):n<0?t('已过 '+(-n)+' 天',(-n)+' days ago'):t('还有 '+n+' 天',n+' days left')
  }
  function event(e:FundEvent,i:number){
    return <button className="gfa-event" type="button" key={i} data-kind={kind(e)} onClick={()=>openCalendar(e.date)}>
      <time dateTime={e.date}>{showRange(e,today)}</time><i/>
      <span><b>{title(e)}</b><small>{desc(e)}</small></span>
      <strong>{amount(e)||distance(e.date)}</strong>
    </button>
  }
  if(compact)return <section className="gfa-panel gfa-soon">
    <header><h2><CalendarDays size={18}/>{t('近期安排','Upcoming')}</h2><button className="gfa-link" type="button" onClick={()=>openCalendar()}>{t('查看日历','View calendar')}<ChevronRight size={15}/></button></header>
    <div className="gfa-timeline">{upcoming.slice(0,4).map(event)}</div>
    {!upcoming.length&&<p className="gfa-empty">{t('暂无安排','No upcoming events')}</p>}
  </section>
  // Picking a date is the only way the calendar changes the parent date range.
  // In particular, just opening it must never jump to another finance month.
  const preferredDay=(month:string)=>upcoming.find(e=>e.date.startsWith(month))?.date||
    recent.find(e=>e.date.startsWith(month))?.date||agenda.find(e=>e.date.startsWith(month))?.date||
    (today.startsWith(month)?today:month+'-01')
  const month=props.viewMonth&&isISO(props.viewMonth+'-01')?props.viewMonth:
    (props.selectedDay||upcoming[0]?.date||today).slice(0,7)
  const selection=isISO(props.selectedDay)&&props.selectedDay.startsWith(month)?props.selectedDay:preferredDay(month)
  const dates=calendarDays(selection)
  const visibleDates=new Set(dates)
  const byDay=new Map<string,CalendarItem[]>()
  function include(item:CalendarItem){
    if(!visibleDates.has(item.date))return
    const list=byDay.get(item.date)||[]
    list.push(item)
    byDay.set(item.date,list)
  }
  agenda.forEach(include)
  for(const receipt of recent)include({...receipt,kind:'received'})
  const scoped=dates.filter(day=>day.startsWith(month)).flatMap(day=>byDay.get(day)||[])
  const selected=byDay.get(selection)||[]
  const undated=entries.filter(e=>e.active&&e.task&&!e.next)
  const monthLabel=new Intl.DateTimeFormat(english?'en-US':'zh-CN',{year:'numeric',month:'long',timeZone:'UTC'}).format(ms(selection))
  const dateLabel=new Intl.DateTimeFormat(english?'en-US':'zh-CN',{weekday:'short',month:'long',day:'numeric',timeZone:'UTC'}).format(ms(selection))
  const activeKinds=Array.from(new Set(scoped.map(kind)))
  const go=(offset:number)=>{
    const first=addMonths(month+'-01',offset)
    if(isISO(first))openCalendar(preferredDay(first.slice(0,7)))
  }
  return <div className="gfa-layout gfa-calendar" aria-label={t('资金日历','Funds calendar')}>
    <section className="gfa-panel gfa-month">
      <header className="gfa-tools">
        <button type="button" aria-label={t('上月','Previous month')} disabled={month<='0001-01'} onClick={()=>go(-1)}><ChevronLeft size={17}/></button>
        <h2>{monthLabel}</h2>
        <button type="button" aria-label={t('下月','Next month')} disabled={month>='9999-12'} onClick={()=>go(1)}><ChevronRight size={17}/></button>
        <button type="button" onClick={()=>openCalendar(today)}>{t('今天','Today')}</button>
        <div className="gfa-legend">{activeKinds.map(k=><span key={k} data-kind={k}><i/>{categories[k]}</span>)}</div>
        <ActivityCurrency {...props}/>
      </header>
      <div className="gfa-quarters">{(english?['Mon','Tue','Wed','Thu','Fri','Sat','Sun']:[...'一二三四五六日'].map(c=>'周'+c)).map(v=><span key={v}>{v}</span>)}</div>
      <div className="gfa-grid" style={{gridTemplateRows:'repeat('+dates.length/7+',1fr)'}}>
        {dates.map((day,index)=>{
          if(!isISO(day))return <span aria-hidden="true" key={index}/>
          const events=byDay.get(day)||[],e=events[0]
          const foreign=!day.startsWith(month)
          return <button type="button" key={day} aria-pressed={selection===day} data-kind={e?kind(e):'income'} data-neighbor={foreign}
                         aria-label={day+(e?' '+events.map(v=>v.kind==='received'?[title(v),desc(v),amount(v)].join(' '):title(v)).join(' '):'')} onClick={()=>openCalendar(day)}>
            <span><time dateTime={day}>{foreign?Number(day.slice(5,7))+'/':''}{Number(day.slice(8))}</time>
              {day===today&&<b>{t('今天','Today')}</b>}{events.length>1&&<em>+{events.length-1}</em>}</span>
            {e&&<span className="gfa-ticket" data-tone={e.kind==='received'&&e.cents<0?'negative':undefined}><b>{title(e)}</b><small>{desc(e)}</small>{amount(e)&&<strong>{amount(e)}</strong>}</span>}
          </button>
        })}
      </div>
      <footer><Info size={15}/>{t('点击日期查看到账与安排，预计金额不会自动计入收益。','Choose a date for receipts and events. Scheduled amounts are excluded from earnings.')}<span>{t('本月 '+scoped.length+' 项',scoped.length+' items')}</span></footer>
    </section>
    <aside className="gfa-side">
      <section className="gfa-panel gfa-day-panel">
        <header><h2>{dateLabel}</h2><span><Clock3 size={15}/>{distance(selection)}</span></header>
        {selected.map((e,i)=>{
          if(e.kind==='received')return <article key={i} data-kind="received" data-tone={e.cents<0?'negative':undefined}>
            <div className="gfa-day-item"><BankMark name={e.o.bankName}/><div><b>{title(e)}</b><small>{e.task?e.o.bankName:e.o.productName}</small></div>
              {e.o.archived&&e.o.activityType==='long_term'?<small>{t('已归档','Archived')}</small>:
                <button type="button" className="gfa-link" onClick={()=>open(e.o,e.task?.id,e.accountId)}>{t('查看活动','View activity')}<ChevronRight size={15}/></button>}</div>
            <div className="gfa-highlight"><span>{desc(e)}</span><strong>{amount(e)}</strong></div>
          </article>
          const {o,a}=e.row
          const accountId=e.task?.payoutAccountId||o.payoutAccountId
          const task=e.task&&entries.find(x=>x.task===e.task)?.view
          return <article key={i} data-kind={kind(e)}>
            <div className="gfa-day-item"><BankMark name={o.bankName}/><div><b>{title(e)}</b><small>{e.task?o.bankName:t('银行开户奖励','Bank bonus')}</small></div>
              <button type="button" className="gfa-link" onClick={()=>open(o,e.task?.id,a?.id)}>{t('查看活动','View activity')}<ChevronRight size={15}/></button></div>
            <div className="gfa-highlight"><span>{desc(e)}{e.endDate&&e.date!==e.endDate&&<small>{showRange(e)}</small>}</span><strong>{amount(e)}</strong></div>
            {(e.kind==='income'||task&&e.kind==='cost')&&<div className="gfa-meta">
              {e.kind==='income'&&<PayoutCard user={user} accountId={accountId} caption={t('收款账户','Payout account')}/>}
              {task&&task.netCents!=null&&<span>{t('预计利润','Expected profit')} <b>{money(task.netCents)}</b></span>}
            </div>}
          </article>
        })}
        {!selected.length&&<p className="gfa-empty">{t('当天暂无到账或安排','No receipts or events on this date')}</p>}
      </section>
      <section className="gfa-panel gfa-future"><h2><ListChecks size={18}/>{t('后续安排','Later events')}</h2>
        <div className="gfa-timeline">{agenda.filter(e=>e.date>selection).map(event)}</div>
        {!agenda.some(e=>e.date>selection)&&<p className="gfa-empty">{t('暂无后续安排','Nothing else scheduled')}</p>}
        {!!undated.length&&<><h2>{t('日期待定','Unscheduled')}</h2>{undated.map(e=><button className="gfa-link" key={e.key} type="button" onClick={()=>open(e.item.r.o,e.task?.id)}>{e.task?.title}<ChevronRight size={15}/></button>)}</>}
      </section>
    </aside>
  </div>
}
