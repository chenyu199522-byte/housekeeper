import type {User} from '../../types'
import {rewardRepository} from '../../services/bank-rewards/repository'
import {language} from './RewardTaskLabels'
import React,{useState,useRef,useEffect} from 'react'
import {ChevronRight,ChevronLeft,FileText,History,PencilLine,Images,ChevronDown,ChevronUp,CalendarDays,Check,Wallet,Landmark,ListChecks} from 'lucide-react'
import {PayoutCard} from './PayoutCard'
import type {RewardOffer,RewardAccount,RewardState} from '../../services/bank-rewards/types'
import {accountStatus,qualificationProgress,money,eligibility,feeProgress,countdown,rewardPayoutSchedule,payoutTermLabel,ddRequirementLabel,rewardComponentProgress,hasDdConditions,actualReceipts,hasDdConflict} from '../../services/bank-rewards/logic'
import {BankMark,Badge} from './ui'
import ConditionProgress,{hasFeeRequirement} from './ConditionProgress'
import {overview} from './overviewModel'
import type {AccountAction} from './AccountPanel'
export type Row={o:RewardOffer;a?:RewardAccount;status:ReturnType<typeof accountStatus>;e:ReturnType<typeof eligibility>;dd:ReturnType<typeof qualificationProgress>|null;safe:string|null}
type Props={user?:User;onSaved?:(state:RewardState)=>void;editOffer?:(offer:RewardOffer)=>void;rows:Row[];allRows:Row[];currency:string;long:(offer:RewardOffer)=>void;state:RewardState;today:string;open:(r:Row,dd?:boolean)=>void;act:(mode:AccountAction,o:RewardOffer,a?:RewardAccount)=>void;actions:(o:RewardOffer,a?:RewardAccount)=>React.ReactNode;toolbar:React.ReactNode;footer:React.ReactNode;empty:React.ReactNode;resetKey:string;sort:(s:string)=>void}
const md=(d:string)=>d.slice(5).replace('-','/')
const display=(d:string)=>d.replaceAll('-','/')
const fmt=(o:RewardOffer,n?:number|null)=>money(n??null,o.currency)
function Bar({value,label}:{key?:number;value:number;label:string}){
 return <progress className="gf-meter" aria-label={label} max={1} value={Math.max(0,Math.min(1,value||0))} data-done={value>=1}/>
}
export function Due({row:r,today}:{row:Row;today:string}){
 const {o,a,dd,e,status}=r,dep=dd?.deposit
 if(!a||!dd)return <><b>{status.label}</b><small>{o.expiresOn?'申请截止 '+o.expiresOn:'申请期限待填写'}</small></>
 if(a.closedOn)return <><b>{e.date||(e.eligible?'已可申请':'已关户')}</b><small>{e.date?'重复奖励资格':'关户日 '+a.closedOn}</small></>
 if(status.key==='received'||a.historyOnly)return <><b className="gf-good">{a.bonusReceivedOn?'已到账 '+fmt(o,a.bonusReceivedCents):status.label}</b><small>{a.bonusReceivedOn||a.openedOn}</small></>
 if(hasDdConflict(o))return <><b className="gf-warn">请核对分期与笔数</b><small>编辑活动以确认规则</small></>
 if(dd.ally300 && !dd.ally300.anchorMonth)return <><b className="gf-warn">{dd.late?'首期未达标':'首期月份待定'}</b><small>资格截止 {dd.ally300.firstDeadline}</small></>
 if(dd.ally300?.brokenIndex!=null)return <><b className="gf-warn">连续考核已中断</b><small>第 {dd.ally300.brokenIndex+1} 期未达标</small></>
 if(status.label==='实收金额待核对'||status.label==='实收与直存待核对')return <><b className="gf-warn">核对奖励实收</b><small>{fmt(o,actualReceipts(a).reduce((n,x)=>n+x.cents,0))}</small></>
 if(dd.done){
   const p=rewardPayoutSchedule(o,a.openedOn,dd.last)
   return <><b className="gf-good">{o.rewardMode==='separate'?'分项核对到账':dd.ally300?'逐期核对到账':'已达标 · 待到账'}</b><small>{o.rewardMode==='separate'||dd.ally300?'查看各期实收与日期':p.date? p.dateLabel+' '+p.date:'到账期限待确认'}</small></>
 }
 const i=dd.periods.findIndex(p=>p.start&&p.start<=today&&p.end>=today)
 const p=dd.periods[i]
 if(p&&!p.metOn){
   const missing=[[o.ddAmountCents,p.deposits,'DD'],[o.cycleDebitCents,p.spending,'借记卡'],[o.cycleCreditCents,p.creditSpending,'信用卡']] as const
   return <>{missing.map(([goal,n,k])=>!!goal&&n<goal&&<b key={k} className="gf-warn">{k} 还差 {fmt(o,goal-n)}</b>)}<small>第 {i+1} 期 · {p.end} 截止</small></>
 }
 if(dep&&!dep.done)return <><b className={dep.broken?'gf-warn':''}>{dep.missingAnchor?'待补兑用日':dep.broken?'条件待核对':dep.remaining!=null?'还需持有 '+dep.remaining+' 天':dep.amountCents==null?'待记录存款':dep.amountCents<dep.goal?'还差 '+fmt(o,dep.goal-dep.amountCents):'待核对持有期'}</b><small>{dep.end?'持有至 '+dep.end:dep.fundingDeadline?'存入截止 '+dep.fundingDeadline:'请核对存入条件'}</small></>
 const tx=dd.transactions
 if(tx.goal&&!tx.done){
   const left=Math.max(0,tx.goal-tx.count)
   return <><b className={tx.late?'gf-warn':''}>{tx.late?'交易笔数已逾期':left?'还差 '+left+' 笔合格交易':'本期交易已完成'}</b><small>{tx.deadline?'交易截止 '+tx.deadline:'按合格交易记录累计'}</small></>
 }
 if(o.additionalConditions&&(!a.additionalConditionsMetOn||a.additionalConditionsMetOn>today))return <><b className="gf-warn">附加条件待核对</b><small>展开查看要求</small></>
 const undated=dd.periods.findIndex(period=>!period.start||!period.end)
 if(undated>=0)return <><b className="gf-warn">第 {undated+1} 期待填日期</b><small>编辑账户以补充日期</small></>
 if(p?.metOn)return <><b className="gf-good">第 {i+1} 期已达标</b><small>{dd.periods[i+1]?.start?'下期开始 '+dd.periods[i+1].start:'本期截止 '+p.end}</small></>
 const gap=(o.ddAmountCents||0)-dd.totalCents
 return <><b className={dd.late||dd.near?'gf-warn':''}>{dd.late?'条件待核对':!dd.periods.length&&gap>0&&(!o.ddCount||o.ddAmountMode==='total')?'DD 还差 '+fmt(o,gap):'查看活动条件'}</b><small>{dd.deadline?'截止 '+dd.deadline:dd.transactions.deadline?'交易截止 '+dd.transactions.deadline:'截止日期待确认'}</small></>
}
export function Measure({r,today}:{r:Row;today:string}){
 const {o,a,dd}=r, dep=dd?.deposit
 if(!a||a.historyOnly||!dd)return <><b>{hasDdConditions(o)?ddRequirementLabel(o):o.depositGoalCents?'存款 '+fmt(o,o.depositGoalCents):o.transactionGoal?o.transactionGoal+' 笔合格交易':o.requirements||'条件待填写'}</b>{o.rewardCycleCount&&<small>共 {o.rewardCycleCount} 期</small>}</>
 if(hasDdConflict(o))return <><b>{o.rewardCycleCount} 期 · DD {o.ddCount} 笔</b><small>条件冲突，暂不判定</small></>
 if(dd.periods.length){
   const periods=dd.periods
   const current=periods.findIndex(p=>p.start&&p.start<=today&&today<=p.end)
   const focus=current>=0?current:periods.findIndex(p=>!p.metOn)
   const index=focus<0?periods.length-1:focus
   const p=periods[index]
   const metrics=[
     ['DD','deposits',o.ddAmountCents],
     ['借记消费','spending',o.cycleDebitCents],
     ['信用消费','creditSpending',o.cycleCreditCents],
   ] as const
   const start=Math.max(0,Math.min(index-2,periods.length-6))
   const visible=periods.slice(start,start+6)
   return <span className="gf-phases" style={{'--phase-cols':'minmax(0,1fr) repeat('+visible.length+', minmax(0, 2em))'} as React.CSSProperties}>
     <b>第 {index+1} 期 · 已完成 {dd.count}/{dd.required}</b>
     {visible.map((item,k)=><span key={k} className={item.metOn?'gf-good':start+k===current?'gf-warn':''}>{start+k+1} 期</span>)}
     {metrics.map(([name,key,goal])=>!!goal&&<React.Fragment key={key}>
       <span className="gf-phase-value"><b>{name}</b> {p.start&&today>=p.start?fmt(o,p[key]):'—'} / {fmt(o,goal)}</span>
       {visible.map((item,k)=><Bar key={k} label={'第 '+(start+k+1)+' 期'+name} value={item[key]/goal}/>)}
     </React.Fragment>)}
   </span>
 }
 if(dd.ally300)return <><b>本月合格直存 {fmt(o,dd.ally300.thisMonthCents)} / {fmt(o,o.ddAmountCents)}</b><small>已完成 0 / 6 期 · 首期达标后确定月份</small></>
 if(o.rewardMode==='separate')return <><b>DD {fmt(o,o.ddBonusCents)} · 存款 {fmt(o,o.depositBonusCents)}</b><small>已到账 {fmt(o,actualReceipts(a).reduce((sum,x)=>sum+x.cents,0))}{o.bonusCents?' / '+fmt(o,o.bonusCents):''}</small><Bar label="分项到账进度" value={o.bonusCents?actualReceipts(a).reduce((sum,x)=>sum+x.cents,0)/o.bonusCents:0}/></>
 if(dep&&!hasDdConditions(o))return <><b>合格余额 {dep.amountCents==null?'未记录':fmt(o,dep.amountCents)} / {fmt(o,dep.goal)}</b>{dep.start&&<small>已持有 {dep.elapsed} / {dep.days} 天</small>}<Bar label="存款进度" value={dep.broken?0:dep.ratio}/></>
 if(!hasDdConditions(o))return <><b>{o.transactionGoal?'合格交易 '+dd.transactions.count+' / '+o.transactionGoal+' 笔':o.additionalConditions||o.requirements||'条件待填写'}</b>{o.transactionGoal&&<Bar value={dd.transactions.ratio} label="交易进度"/>}</>
 return <><b>{o.ddAmountCents||o.ddCount?'DD '+ddRequirementLabel(o):'消费进度'}</b>{(o.ddAmountCents||o.ddCount)&&<small>已记录 {fmt(o,dd.totalCents)}{o.ddCount?' · 合格 '+dd.count+' 笔':''}</small>}<Bar value={dd.ratio} label="达标进度"/></>
}
function FeeHint({r,today}:{r:Row;today:string}){
 const {o,a,dd}=r
 if(!a||!dd||a.historyOnly)return null
 const p=feeProgress(a,o,dd.all,today)
 return <div className="gf-fee-hint"><b>免月费进度</b>
 <small>{!p?'周期待确认':p.free?'本期自动免':o.feeGoalCents?fmt(o,p.amount)+' / '+fmt(o,o.feeGoalCents):'免费期已结束'}</small>
 {p&&(p.free||!!o.feeGoalCents)&&<Bar label="本期免月费进度" value={p.free?1:p.amount/o.feeGoalCents!}/>}</div>
}
function Fee({r,today}:{key?:string;r:Row;today:string}){
 const [offset,setOffset]=useState(0)
 const {o,a,dd}=r
 if(!a||!dd||a.historyOnly||!hasFeeRequirement(o))return null
 const p=feeProgress(a,o,dd.all,today,offset)
 const kind=o.feeMetric==='debit'?'借记卡消费':o.feeMetric==='credit'?'信用卡消费':'工资 DD'
 const goal=o.feeGoalCents
 return <section className="gf-side gf-fee"><div className="gf-between"><h2>免月费进度</h2>{p&&<div className="gf-inline">
 <button disabled={!p.index} aria-label="上一期免月费" onClick={()=>setOffset(offset-1)}><ChevronLeft size={17}/></button>
 <button disabled={offset===0} onClick={()=>setOffset(0)}>{offset?'回到本期':'本期'}</button>
 <button disabled={!offset} aria-label="下一期免月费" onClick={()=>setOffset(offset+1)}><ChevronRight size={17}/></button></div>}</div>
 {!p?<small>周期待确认 · {o.feeNote||'请先补充免月费周期'}</small>:<>
 <small>{p.start} 至 {p.end}</small>
 {p.free?<b className="gf-good">本期自动豁免</b>:goal?<><div className="gf-between"><b>{kind} {fmt(o,p.amount)} / {fmt(o,goal)}</b><b className={goal>p.amount?'gf-warn':'gf-good'}>{goal>p.amount?'还差 '+fmt(o,goal-p.amount):'已达标'}</b></div><Bar value={p.amount/goal} label="免月费进度"/></>:<small>自动免费期已结束</small>}</>}
 </section>
}
function Timeline({r,p}:{key?:string;r:Row;p:Props}){
 const {o,a,dd,status,e,safe}=r
 const payout=rewardPayoutSchedule(o,a?.openedOn,dd?.last)
 const list:[string,string,string,string?][]=[]
 if(a){
  list.push([display(a.openedOn),'实际开户',o.rewardCycleCount&&!o.cycleAnchor&&(!o.cycleBasis||o.cycleBasis==='opening')?'每月 '+Number(a.openedOn.slice(8))+' 日起考核':(a.name||o.accountType),'good'])
  if(dd&&!a.historyOnly){
   if(dd.ally300&&!dd.ally300.anchorMonth)list.push([dd.ally300.firstDeadline,'首期资格截止','仅计已核实的合格直存','warn'])
   dd.periods.forEach((t,i)=>{if(!t.metOn)list.push([display(t.end)||'待填日期','第 '+(i+1)+' 期截止',t.end?countdown(t.end,p.today):'编辑账户以补充日期',t.start<=p.today?'warn':'blue'])})
   if(dd.deadline&&!dd.periods.length&&!dd.ally300&&hasDdConditions(o))list.push([dd.deadline,'条件截止',dd.done?'已达标':countdown(dd.deadline,p.today),'warn'])
   if(dd.deposit?.fundingDeadline)list.push([dd.deposit.fundingDeadline,'存入截止',dd.deposit.start?'已存入':'待存入'])
   if(dd.deposit?.end)list.push([dd.deposit.end,'存款持有期满',dd.deposit.broken?'条件中断':dd.deposit.done?'持有已完成':countdown(dd.deposit.end,p.today)])
   if(dd.transactions.deadline)list.push([dd.transactions.deadline,'合格交易截止',dd.transactions.done?'已达标':countdown(dd.transactions.deadline,p.today)])
  }
  for(const x of actualReceipts(a))list.push([x.date,'奖励已到账',fmt(o,x.cents),'good'])
  if((status.key!=='received'&&!a.historyOnly)||o.cycleAnchor)list.push([o.cycleAnchor?'按期计算':o.rewardMode==='separate'?'分项计算':payout.date||payout.pendingLabel,'奖励到账期限',o.payoutDays==null?'待核对':payoutTermLabel(o),'blue'])
  if(o.monthlyFee||o.feeNote)list.push(['月费',o.monthlyFee||'按活动条款',o.feeNote||''])
  if(o.earlyClosePenalty)list.push(['提前关户','提前关户费用',o.earlyClosePenalty,'warn'])
  if(a.closedOn)list.push([a.closedOn,'实际关户',a.closureMethod||'已关户'])
  else list.push([safe||'待核对','安全关户',a.minHoldDays==null?'最低持有期限待填写':'最低持有 '+a.minHoldDays+' 天 · 仍需核对条款'])
 }else list.push([o.expiresOn||'日期待填写','申请截止',status.label])
 const cooldown=o.repeatable&&o.repeatIntervalMonths!=null&&o.repeatAnchor?
   ({close:'关户',bonus:'到账',open:'开户'}[o.repeatAnchor]+'后 '+o.repeatIntervalMonths+' 个月'):''
 list.push([e.date||(e.eligible?'已可申请':cooldown||'待核对'),'重复奖励资格',e.results.map(x=>x.text).join(' · ')||'待核对规则'])
 return <div className="gf-rail gf-account" key={o.id}>
 <section className="gf-side gf-timeline">
 <div className="gf-between"><h2>账户时间线</h2><button onClick={()=>p.act('open',o,a)}><PencilLine size={17}/>{a?'编辑账户':'记录开户'}</button></div>
 <div className="gf-name"><BankMark name={o.bankName}/><b>{o.bankName}</b><small>{o.accountType}</small></div>
 <div className="gf-events">{list.map(([d,n,s,c],i)=><div key={i} className={'gf-event '+(c||'')}><time>{d}</time><i/><div><b>{n}</b><small>{s}</small></div></div>)}</div>
 <div className="gf-links"><button onClick={()=>p.open(r)}><FileText size={17}/>活动条款</button>
 {!!o.images?.length&&<button onClick={()=>p.open(r)}><Images size={17}/>原始截图 {o.images.length}</button>}
 <button onClick={()=>p.open(r)}><History size={17}/>同银行历史</button></div>
 </section>
 <Fee key={a?.id} r={r} today={p.today}/>
 </div>
}
export default function GoldenBoard(p:Props){
 const {rows,today}=p
 const [selected,pick]=useState('')
 const [details,inspect]=useState('')
 const [confirmed,pin]=useState('')
 const current=p.allRows.find(r=>r.o.id===confirmed)||rows.find(r=>r.o.id===details)||rows.find(r=>r.dd?.done&&r.status.key==='active'&&!r.a?.bonusReceivedOn)||rows[0]
 const board=useRef<HTMLDivElement>(null)
 React.useLayoutEffect(()=>{
   const pane=board.current, viewport=pane?.closest<HTMLElement>('#hk-main-content')
   if(!pane||!viewport)return
   const fit=()=>{
     const used=pane.getBoundingClientRect().top-viewport.getBoundingClientRect().top+viewport.scrollTop
     pane.style.setProperty('--gf-room',Math.max(500,Math.floor(viewport.clientHeight-used-22))+'px')
   }
   const observer=new ResizeObserver(fit)
   observer.observe(viewport)
   for(const element of viewport.querySelectorAll('.finance-header,.br-page-header,.gfa-stats'))observer.observe(element)
   fit()
   return ()=>observer.disconnect()
 },[])
 const list=useRef<HTMLDivElement>(null)
 useEffect(()=>{if(list.current)list.current.scrollTop=0;pick('');pin('')},[p.resetKey])
 return <div ref={board} className="gf-board">
 <section className="gf-list">
 {p.toolbar}
 <div className="gf-grid gf-head">
 <b>机构与活动</b><button onClick={()=>p.sort('bonus')}>奖励金额 ↓</button>
 <button onClick={()=>p.sort('ddAmount')}>达标条件与进度 ↓</button>
 <button className="gf-opened" onClick={()=>p.sort('open')}>开户日期 ↓</button>
 <button onClick={()=>p.sort('dd')}>下一步与日期 ↑</button>
 <button className="gf-safe" onClick={()=>p.sort('safe')}>安全关户 ↑</button>
 <button className="gf-repeat" onClick={()=>p.sort('repeat')}>重复奖励资格 ↑</button><span>操作</span></div>
 <div className="gf-scroll" ref={list}>{!rows.length&&p.empty}
 {rows.map(r=>{
 const {o,a,dd,status}=r
 const show=selected===o.id
 const conflict=hasDdConflict(o)
 const schedule=a&&dd&&!a.historyOnly&&!conflict
 const inline=schedule&&status.key==='active'&&!a.closedOn&&((!p.user&&!!dd.ally300)||(dd.periods.length>=2&&dd.periods.length<=3))
 const fee=a&&dd&&!a.historyOnly&&hasFeeRequirement(o)
 const repeat=o.repeatable&&o.repeatIntervalMonths!=null&&o.repeatAnchor?
   ({close:'关户',bonus:'到账',open:'开户'}[o.repeatAnchor]+'后 '+o.repeatIntervalMonths+' 个月'):''
 function toggle(){pin('');inspect(o.id);pick(show?'':o.id)}
 return <article key={o.id} data-testid="reward-overview-row" className="gf-card" data-picked={p.user?current===r:show} data-expanded={show||undefined}>
 <div className="gf-grid gf-summary" onClick={toggle}>
 <button type="button" className="gf-name" aria-expanded={show} aria-label={'查看条件：'+o.bankName+' '+o.productName}>
 <BankMark name={o.bankName}/><div><b>{o.bankName}</b><small>{o.productName||o.accountType}</small></div></button>
 <div className="gf-reward"><b>{a?.bonusSettled?'预计 ':''}{fmt(o,o.bonusCents)}</b><Badge tone={status.tone}>{status.label}</Badge></div>
 <div className="gf-measure">
 <div className="gf-criteria">
 <div>{inline?<><b>{dd.ally300?'直存达标':'分期考核 · 已完成'} {dd.count} / {dd.required} 期</b>
 <div className="gf-phase-ticks">{Array.from({length:dd.required},(_,index)=><Bar key={index} label={'第 '+(index+1)+' 期达标'} value={dd.periods[index]?.metOn?1:0}/>)}</div></>:<Measure r={r} today={today}/>}</div>
 {fee&&<FeeHint r={r} today={today}/>}</div>
 {show?<ChevronUp size={16}/>:<ChevronDown size={16}/>}</div>
 <div className="gf-opened"><b>{a?.openedOn||'—'}</b>{a?.minHoldDays!=null&&<small>持有 {a.minHoldDays} 天</small>}</div>
 <div className="gf-due"><Due row={r} today={today}/></div>
 <div className="gf-safe">{a?.closedOn?<><b>{a.closedOn}</b><small>已关户</small></>:r.safe?<><b>{r.safe}</b><small>{countdown(r.safe,today)}</small></>:'—'}</div>
 <div className="gf-repeat"><b className={r.e.eligible?'gf-good':''}>{r.e.eligible?'可再次申请':r.e.date||repeat||'—'}</b>{(r.e.date||r.e.eligible)&&repeat&&<small>{repeat}</small>}</div>
 <div className="gf-ops" onClick={ev=>ev.stopPropagation()}>{p.actions(o,a)}</div>
 </div>
 {(show||inline)&&<div className={show?'gf-details gf-progress':'gf-details gf-schedule'}>
 {schedule&&<ConditionProgress inline summary={!show} key={a.id} offer={o} account={a} dd={dd} parts={rewardComponentProgress(a,o,p.state,today)} today={today} onEditAccount={()=>p.act('edit',o,a)} onDepositAction={edit=>p.act(edit?'balance-edit':'balance',o,a)}/>}
 {show&&<>
 {conflict&&<b className="gf-warn">分期考核和 DD 笔数同时存在，请在活动中确认适用规则。</b>}
 {o.additionalConditions&&<small><b className={a?.additionalConditionsMetOn&&a.additionalConditionsMetOn<=today?'gf-good':'gf-warn'}>{a?.additionalConditionsMetOn&&a.additionalConditionsMetOn<=today?'已核对 '+a.additionalConditionsMetOn:'附加条件待核对'}</b> · {o.additionalConditions}</small>}
 {!!dd?.ally300?.unverifiedCount&&<small className="gf-warn">{dd.ally300.unverifiedCount} 笔直存待核实，未计入资格</small>}
 {o.promoCode&&<small>优惠码　{o.promoCode}</small>}
 {o.expiresOn&&<small>申请截止　{o.expiresOn}</small>}
 {o.requirements&&<details><summary>活动细则</summary><p>{o.requirements}</p></details>}
 <div className="gf-between gf-inline-actions">
 <button type="button" className="gf-small-link" onClick={()=>p.open(r)}><FileText size={14}/>查看完整条件<ChevronRight size={14}/></button>
 <button type="button" className="gf-small-link" onClick={toggle}>收起<ChevronUp size={14}/></button>
 </div>
 <details><summary><CalendarDays size={14}/>账户时间线{hasFeeRequirement(o)?'与免月费进度':''}</summary>
 <Timeline key={o.id} r={r} p={p}/></details>
 </>}</div>}
 </article>
 })}
 </div>
 {p.footer}
 </section>
 {p.user&&current?<BankReceipt key={current.o.id} p={p} r={current} onPaid={()=>pin(current.o.id)}/>:<FundingCalendar p={p}/>}
 </div>
}

function FundingCalendar({p}:{p:Props}){
 const [kind,setKind]=useState('all')
 const model=React.useMemo(()=>overview(p.allRows,p.state,p.today,p.currency),[p.allRows,p.state,p.today,p.currency])
 const events=model.events.filter(e=>kind==='all'||e.kind===kind)
 const cash=(cents:number)=>money(cents,p.currency)
 const held=model.held+model.free
 return <aside className="gf-rail gf-calendar">
 <section className="gf-side">
 <div className="gf-between"><h2>资金日历</h2>
 <div className="gf-inline" role="group" aria-label="资金日历筛选">
 {[['all','近期'],['income','收益到账'],['release','释放']].map(([k,label])=><button type="button" key={k} aria-pressed={kind===k} onClick={()=>setKind(k)}>{label}</button>)}
 </div></div>
 <div className="gf-events">
 {events.map(({r,date,label,text,kind},i)=><button type="button" key={i} className={'gf-event '+(kind==='income'?'warn':kind==='release'?'good':'blue')} onClick={()=>r.o.activityType==='long_term'?p.long(r.o):p.open(r)}>
 <time dateTime={date}>{date===p.today?'今天':date.slice(0,4)===p.today.slice(0,4)?md(date):display(date)}</time><i/>
 <span><b>{r.o.bankName}</b><small>{label}</small></span><strong>{text}</strong>
 </button>)}
 {!events.length&&<small className="gf-none">暂无{kind==='income'?'预计到账':kind==='release'?'释放':'近期'}安排</small>}
 </div>
 </section>
 <section className="gf-side gf-held">
 <div className="gf-between"><h2>留存与释放</h2><button type="button" onClick={()=>setKind('release')}>查看日历 <ChevronRight size={14}/></button></div>
 <div className="gf-between"><div><small>持有期内</small><b>{cash(model.held)}</b></div><div><small>可释放</small><b className="gf-good">{cash(model.free)}</b></div></div>
 {!!held&&<div className="gf-share"><i style={{width:model.held*100/held+'%'}}/></div>}
 <small>未来 30 天可释放　{cash(model.soon)}</small>
 <small>达标待到账　{cash(model.pending)}</small>
 </section>
 </aside>
}


function BankReceipt({r,p,onPaid}:{r:Row;p:Props;key?:string;onPaid:()=>void}){
 const {o,a,status,dd}=r,t=language(p.user?.language==='en')
 const [busy,setBusy]=useState(false),[error,setError]=useState('')
 const [calendar,setCalendar]=useState(false)
 const paid=a?actualReceipts(a):[]
 const received=status.key==='received'||!!paid.length&&status.key!=='active'
 const payout=rewardPayoutSchedule(o,a?.openedOn,dd?.last)
 const direct=!!(a&&dd?.done&&o.bonusCents&&status.key==='active'&&!o.cycleAnchor&&o.rewardMode!=='separate'&&!a.historyOnly&&!a.closedOn&&!paid.length)
 const repeat=o.repeatable&&o.repeatIntervalMonths!=null&&o.repeatAnchor?
   ({close:'关户',bonus:'到账',open:'开户'}[o.repeatAnchor]+'后 '+o.repeatIntervalMonths+' 个月'):''
 async function confirm(){
   if(!a||!p.onSaved||busy||!direct)return
   setBusy(true);setError('')
   try{
    const state=await rewardRepository.mutate(o.userId,s=>{
     const offer=s.offers.find(v=>v.id===o.id),account=s.accounts.find(v=>v.id===a.id&&v.offerId===o.id)
     if(!offer||!account||offer.updatedAt!==o.updatedAt||account.updatedAt!==a.updatedAt||
        actualReceipts(account).length||account.closedOn||offer.bonusCents!==o.bonusCents||
        !qualificationProgress(account,offer,s,p.today).done)throw Error(t('活动已变化，请刷新后核对。','Activity changed. Refresh before confirming.'))
     account.bonusReceivedOn=p.today;account.bonusReceivedCents=offer.bonusCents
     offer.updatedAt=account.updatedAt=new Date().toISOString()
    })
    onPaid();p.onSaved(state)
   }catch(e){setError((e as Error).message)}finally{setBusy(false)}
 }
 if(calendar)return <div className="gf-rail gfa-bank-rail"><button type="button" onClick={()=>setCalendar(false)}><ChevronLeft size={15}/>{t('返回奖励明细','Back to details')}</button><FundingCalendar p={p}/></div>
 return <aside className="gf-rail gfa-bank-rail">
   <section className="gf-side gfa-bonus">
     <div className="gf-between"><h2><Landmark size={17}/>{t('开户奖励明细','Bank bonus details')}</h2>
       <button type="button" onClick={()=>setCalendar(true)}><CalendarDays size={15}/>{t('资金日历','Funds calendar')}</button>
     </div>
     <div className="gf-between"><div className="gf-name"><BankMark name={o.bankName}/><div><b>{o.bankName}</b><small>{a?display(a.openedOn)+' '+t('开户','opened'):o.productName}</small></div></div>
       <Badge tone={status.tone}>{status.label}</Badge></div>
     <div className="gfa-target">
       <div><small>{received?t('实收奖励','Received'):t('目标奖励','Target bonus')}</small>
         <b>{fmt(o,received?paid.reduce((n,v)=>n+v.cents,0):o.bonusCents)}</b></div>
       <div><small>{received?t('实际到账','Received on'):payout.date&&!o.cycleAnchor&&o.rewardMode!=='separate'?payout.dateLabel:t('预计到账','Expected payout')}</small>
         <b>{received&&a?.bonusReceivedOn?display(a.bonusReceivedOn):o.cycleAnchor||o.rewardMode==='separate'?t('分期核对','By installment'):payout.date?display(payout.date):t('待定','TBD')}</b></div>
     </div>
     <h3><ListChecks size={17}/>{t('条件与进度','Requirements and progress')}</h3>
     <div className="gfa-checks">
       {[[!!a,t('已开户','Opened')],[!!dd?.done,t('已达标','Qualified')],[received,t('已到账','Received')]].map(([done,title],i)=>
         <span key={i} data-done={!!done}><i>{done&&<Check size={13}/>}</i>{title}</span>)}
     </div>
     <div className="gfa-rule"><Measure r={r} today={p.today}/></div>
     {!!a?.minHoldDays&&<div className="gfa-rule">{t('持有期','Holding period')}<b>{a.minHoldDays}{t(' 天',' days')}</b></div>}
     {repeat&&<div className="gfa-rule">{t('可再次领奖','Eligible again')}<b>{repeat}</b></div>}
     <button type="button" onClick={()=>p.open(r)}>{t('查看完整条款与历史','Full terms and history')}<ChevronRight size={15}/></button>
     <h3><Wallet size={17}/>{t('收款账户','Payout account')}</h3>
     <button type="button" className="gfa-payout-account" onClick={()=>p.editOffer?.(o)}>
       {p.user?<PayoutCard user={p.user} accountId={o.payoutAccountId}/>:t('待设置','Not set')}<PencilLine size={16}/>
     </button>
     {error&&<p role="alert" className="br-text-red">{error}</p>}
     {a&&!a.historyOnly&&!a.closedOn&&!o.archived&&<>
       <button className="gfa-confirm" type="button" disabled={busy||received} onClick={direct?confirm:()=>p.act('receipt',o,a)}>
         <Check size={17}/>{received?t('已到账','Received'):direct?t('确认到账','Confirm receipt'):t('核对实收','Review receipt')}
       </button>
       {direct&&<small>{t('按今天和目标奖励额确认，金额或日期不同可在更多操作中修改。','Confirm the target amount for today. Use more actions for another amount or date.')}</small>}
     </>}
   </section>
 </aside>
}
