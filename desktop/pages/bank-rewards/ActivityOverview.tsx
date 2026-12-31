import React,{useState} from 'react'
import {BriefcaseBusiness,ChartNoAxesCombined,ChevronDown,ChevronRight,ChevronsDownUp,ChevronsUpDown,Coins,HandCoins,History,Info,Landmark,Repeat2,Search,TrendingUp} from 'lucide-react'
import type {User} from '../../types'
import {englishText} from '../../services/langlib/display'
import {actualReceipts} from '../../services/bank-rewards/logic'
import {isJobOffer} from '../../services/bank-rewards/tasks'
import type {RewardOffer,RewardState} from '../../services/bank-rewards/types'
import {BankMark} from './ui'
import {language,taskSummary} from './RewardTaskLabels'
import {formatActivityAmount,type Dashboard,type DashboardRow,type ActivityGroup} from './ActivityDashboard'
import ActivityCalendar,{ActivityCurrency,showRange} from './ActivityCalendar'

export function EarningsStats({group,model,currency,english}:{group:ActivityGroup;model:Dashboard;currency:string;english:boolean}){
  const t=language(english),cash=formatActivityAmount(currency,english),s=model.totals[group],all=model.totals
  const count=t(s.count+' 笔已到账',s.count+' received')
  const {principal,missingCosts}=all.jobs
  const capital=missingCosts
    ? (principal?t('已知本金 ','Known principal ')+cash(principal)+' · ':'')+t(missingCosts+' 笔本金待补',missingCosts+' missing costs')
    : t('占用本金 ','Capital tied up ')+cash(principal)
  const lines=[
    {Icon:Coins,tone:'gold',title:t('累计收益','Total earnings'),amount:s.total,
      hint:group==='overview'?t('银行、长期活动和兼职合计','Bank bonuses, recurring and side gigs'):count},
    {Icon:TrendingUp,tone:'mint',title:t('本月收益','This month'),amount:s.month,
      hint:group==='overview'?t('银行 ','Bank ')+cash(all.one_time.month)+' · '+t('长期活动 ','Recurring ')+cash(all.long_term.month)+' · '+t('兼职 ','Gigs ')+cash(all.jobs.month):t('按实际到账日期统计','By date received')},
    {Icon:HandCoins,tone:'cyan',title:t('待到账金额','Awaiting payout'),amount:s.pending,
      hint:group==='overview'?t('银行 ','Bank ')+cash(all.one_time.pending)+' · '+t('兼职 ','Gigs ')+cash(all.jobs.pending):
        group==='jobs'?capital:group==='one_time'?t('已达标，尚未到账','Qualified, awaiting payment'):t('只记实际到账','Received amounts only')},
    {Icon:ChartNoAxesCombined,tone:'purple',title:t('预计净利润','Expected net profit'),amount:s.profit,
      hint:s.profit===null?t('有项目待补金额或成本','Missing amounts or costs'):group==='overview'?t('银行 ','Bank ')+cash(all.one_time.profit)+' · '+t('兼职 ','Gigs ')+cash(all.jobs.profit):
        group==='jobs'?t('已成交或已达标，扣除成本','Qualified or sold, less cost'):group==='one_time'?t('按已达标奖励估算','Based on qualified rewards'):t('平台余额不计入收益','Excludes platform balances')},
  ]
  return <div className="gfa-stats" data-group={group}>
    {lines.map(({Icon,tone,title,amount,hint})=><article key={tone} data-tone={tone}>
      <span><Icon size={17}/>{title}</span><strong>{cash(amount)}</strong><small>{hint}</small>
    </article>)}
  </div>
}

type Props={
  model:Dashboard;state:RewardState;currency:string;setCurrency:(s:string)=>void;today:string;english:boolean;calendar:boolean
  user:User;selectedDay?:string;viewMonth?:string;openCalendar:(day?:string)=>void
  open:(o:RewardOffer,taskId?:string,accountId?:string)=>void
}

export default function ActivityOverview(props:Props){
  const {calendar,english,currency,state,model,today,open}=props
  const t=language(english),cash=formatActivityAmount(currency,english)
  const [search,find]=useState(''),[filter,apply]=useState('all')
  const [collapsed,fold]=useState<string[]>([])
  const {entries,totals,recent}=model
  if(calendar)return <ActivityCalendar {...props}/>
  const sections=[
    {id:'one_time',title:t('银行开户奖励','Bank bonuses'),Icon:Landmark},
    {id:'long_term',title:t('长期活动','Recurring'),Icon:Repeat2},
    {id:'jobs',title:t('兼职','Side gigs'),Icon:BriefcaseBusiness},
  ] as const
  const classes=entries.map(e=>e.item.r.o.activityType!=='long_term'?'one_time':isJobOffer(state,e.item.r.o)?'jobs':'long_term')
  const filtered=(id:string)=>entries.filter((e,i)=>id===classes[i]&&e.search.includes(search.trim().toLowerCase())&&
    (filter==='all'||(filter==='review'?e.review:e.awaitingPayment)))
  const groups=sections.map(s=>({...s,rows:filtered(s.id)})).filter(s=>s.rows.length)
  const allClosed=groups.length>0&&groups.every(s=>collapsed.includes(s.id))
  const signed=(n:number)=>(n>0?'+':'')+cash(n)
  function row(e:DashboardRow){
    const {o,a,status}=e.item.r
    const task=e.task?taskSummary(e.task,today,english):null
    const paid=a?actualReceipts(a).reduce((n,v)=>n+v.cents,0):0
    const last=e.item.history&&recent.find(x=>x.o.id===o.id)
    const tone=task?.tone||(e.review?'gold':e.awaitingPayment?'purple':status.tone==='teal'?'mint':'blue')
    const label=task?.status||(e.awaitingPayment?t('达标待发奖','Qualified'):english?englishText(status.label):status.label)
    const date=task?task.day?.replaceAll('-','/')||t('到账待定','Payout TBD'):
      e.item.history?last?.date.replaceAll('-','/')||'—':e.next?showRange(e.next):a?.bonusReceivedOn?.replaceAll('-','/')||'—'
    const amount=task?(task.received?t('实收 ','Paid '):task.awaitingPayment?t('待到账 ','Due '):t('预计 ','Est. '))+cash(e.amount)
      :e.item.history?t('本月 ','Month ')+signed(e.item.history.month)
      :paid?t('已收 ','Paid ')+cash(paid)+(e.active&&o.bonusCents!=null?' / '+cash(o.bonusCents):'')
      :e.due?cash(e.due):cash(o.bonusCents)
    const detail=task?(task.day?task.eta+(task.countdown?' · '+task.countdown:''):task.reminder||'—'):
      e.item.history?(last?t('最近到账 ','Last ')+signed(last.cents):t('暂无收益','No earnings')):
      e.next?(english?englishText(e.next.label):e.next.label):e.review?t('请核对活动进度','Check progress'):o.productName||'—'
    return <button key={e.key} type="button" className="gfa-line" onClick={()=>open(o,e.task?.id,a?.id)} data-tone={tone}>
      <span className="gfa-brand"><BankMark name={o.bankName}/><b>{o.bankName}</b><small>{e.task?.title||o.productName}</small></span>
      <span className="gfa-pill">{label}</span><b>{amount}</b><time>{date}</time><span>{detail}</span><ChevronRight size={14}/>
    </button>
  }
  return <div className="gfa-layout gfa-all">
    <section className="gfa-panel gfa-summary">
      <header className="gfa-tools">
        <h2>{t('全部活动','All activities')}</h2>
        <div className="gfa-switch">{[
          ['all',t('全部','All'),entries.length],['pending',t('待到账','Awaiting'),entries.filter(e=>e.awaitingPayment).length],
          ['review',t('待核对','Review'),entries.filter(e=>e.review).length]
        ].map(([key,title,n])=><button key={key} type="button" aria-pressed={filter===key} onClick={()=>{apply(String(key));fold([])}}>{title} {n}</button>)}</div>
        <label className="gfa-search"><Search size={15}/><input type="search" placeholder={t('搜索平台、活动或备注','Search activities or notes')} value={search} onChange={ev=>{find(ev.target.value);fold([])}}/></label>
        <ActivityCurrency {...props}/>
        <button className="gfa-collapse" type="button" onClick={()=>fold(allClosed?[]:groups.map(g=>g.id))}>
          {allClosed?<ChevronsUpDown size={16}/>:<ChevronsDownUp size={16}/>}{allClosed?t('全部展开','Expand all'):t('全部收起','Collapse all')}
        </button>
      </header>
      <div className="gfa-line gfa-heading">
        <span>{t('平台与活动','Platform and activity')}</span><span>{t('当前状态','Status')}</span><span>{t('金额','Amount')}</span><span>{t('相关日期','Date')}</span><span>{t('进度与提醒','Progress and reminders')}</span>
      </div>
      <div className="gfa-items">
        {groups.map(({id,Icon,title,rows})=>{
          const closed=collapsed.includes(id)
          return <section key={id}>
            <button className="gfa-group" type="button" data-group={id} aria-expanded={!closed} onClick={()=>fold(closed?collapsed.filter(k=>k!==id):[...collapsed,id])}>
              <ChevronDown size={15}/><Icon size={16}/>{title}<span>{rows.length}</span><small>{t('累计收益 ','Total ')}{cash(totals[id].total)}</small>
            </button>
            {!closed&&rows.map(row)}
          </section>
        })}
        {!groups.length&&<p className="gfa-empty">{entries.length?t('没有匹配的活动','No matching activities'):t('暂无活动，点击右上角的「新增活动」开始记录。','Choose Add activity to get started.')}</p>}
      </div>
      <footer><Info size={15}/>{t('待到账含回款本金，预计净利润只计已达标或已成交的项目。','Pending payouts include principal. Profit estimates include only qualified or sold items.')}<time>{today.replaceAll('-','/')}</time></footer>
    </section>
    <aside className="gfa-side">
      <ActivityCalendar {...props} compact/>
      <section className="gfa-panel gfa-recent"><h2><History size={17}/>{t('最近收益','Recent earnings')}</h2>
        {recent.slice(0,3).map((e,i)=><button key={i} type="button" onClick={()=>open(e.o,e.task?.id,e.accountId)}>
          <BankMark name={e.o.bankName}/><span><b>{e.o.bankName}</b><small>{showRange(e,today)}</small></span><strong>{signed(e.cents)}</strong>
        </button>)}
        {!recent.length&&<p className="gfa-empty">{t('暂无已到账收益','No earnings received yet')}</p>}
      </section>
    </aside>
  </div>
}
