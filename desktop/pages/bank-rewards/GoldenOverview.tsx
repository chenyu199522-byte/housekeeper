import React,{useMemo,useState} from 'react'
import {CalendarDays,Coins,Clock3,Landmark,ChevronRight,Columns3,PanelsTopLeft,Search,Info,X} from 'lucide-react'
import SettingsSelect from '../../components/SettingsSelect'
import type {RewardOffer,RewardState} from '../../services/bank-rewards/types'
import {cycleBasisLabels,money,addDays,actualReceipts} from '../../services/bank-rewards/logic'
import {compareRewardRows} from '../../services/bank-rewards/sorting'
import {BankMark,currencies} from './ui'
import {Due,Measure,type Row} from './GoldenBoard'
import ConditionProgress from './ConditionProgress'
import {filters,sorts,matches,overview,type Activity} from './overviewModel'
import './GoldenOverview.css'

type Props={rows:Row[];state:RewardState;today:string;currency:string;setCurrency:(v:string)=>void;open:(r:Row)=>void;long:(o:RewardOffer)=>void}
const pct=(n:number)=>Math.min(100,Math.max(0,n*100))+'%'
const day=(d:string)=>d.slice(5).replace('-','/')
function Condition({item,today}:{item:Activity;today:string}){
  const {r,period,idx,measures,history}=item
  const {o,a,dd}=r,dep=dd?.deposit
  const fmt=(n:number)=>money(n,o.currency)
  if (history) return <><b>累计收益 {fmt(history.total)}</b><small>共 {history.count} 笔 · 最近记录 {history.lastDate||'暂无'}</small></>
  if (a?.closedOn) return <><b>{a.closedOn} 关户</b><small>{a.openedOn} 开户</small></>
  if (period && measures.length && dd) return <>
    {measures.map(({name,goal,amount},k)=><span className="go-measure" key={name}>
      <span><b>{measures.length===1 && '第 '+(idx+1)+' 期 · '}{name} {fmt(amount)} <em>/ {fmt(goal)}</em></b>
        <em>{measures.length===1?'共 '+dd.periods.length+' 期':Math.floor(100*amount/goal)+'%'}</em></span>
      {measures.length===1?<span className="go-segments">{dd.periods.map((p,i)=>
        <i key={i} title={'第 '+(i+1)+' 期'}><i style={{width:p.metOn?'100%':i===idx?pct(amount/goal):'0%',background:p.metOn?'var(--gf-mint)':undefined}}/></i>)}</span>:
        <span className="go-meter"><i style={{width:pct(amount/goal),background:k===0?'var(--gf-mint)':undefined}}/></span>}
    </span>)}
  </>
  if (dep && !o.ddAmountCents && !o.ddCount) return <>
    <span className="go-line"><b>留存 {fmt(dep.goal)}</b><em>{dep.done?'持有完成':dep.broken?'待核对':dep.remaining!=null?'还需 '+dep.remaining+' 天':dep.amountCents==null?'待记录':fmt(dep.amountCents)}</em></span>
    <span className="go-meter"><i style={{width:pct(dep.broken?0:dep.ratio),background:dep.done?'var(--gf-mint)':undefined}}/></span>
  </>
  if (a && !a.historyOnly && dd && !dd.periods.length && !dd.ally300 && o.ddAmountCents && !dep && !o.cycleCreditCents && !o.cycleDebitCents) {
    const each=!!o.ddCount && o.ddAmountMode!=='total'
    return <><span className="go-line"><b>DD {each?'每笔 ≥ ':fmt(dd.totalCents)+' / '}{fmt(o.ddAmountCents)}</b>
      {!!o.ddCount && <em>{dd.count} / {o.ddCount} 笔</em>}</span>
      <span className="go-meter"><i style={{width:pct(dd.ratio),background:dd.done?'var(--gf-mint)':undefined}}/></span></>
  }
  return <Measure r={r} today={today}/>
}
function Next({item,today}:{item:Activity;today:string}){
  const {r,history,period,gaps,due}=item, {o,a,dd}=r
  const dep=dd?.deposit
  if (history) return <><b>{r.status.label}</b><small>{o.expiresOn?o.expiresOn+' 截止':o.startsOn?o.startsOn+' 开始':'查看收支记录'}</small></>
  if (a?.closedOn) return <><b className={r.e.eligible?'gf-good':''}>{r.e.eligible?'可再次申请':r.e.date?'等待冷却期结束':r.status.label}</b><small>{r.e.date||a.closedOn+' 关户'}</small></>
  if (dep?.known && dep.end && !dep.broken && !!dep.amountCents && !due && (dep.done || !dd?.done)) {
    const date=addDays(dep.end,1)
    return <><b className={date<=today?'gf-good':'go-blue'}>{date<=today?'可释放 '+money(dep.amountCents,o.currency):day(date)+' 可释放'}</b><small>持有至 {dep.end}</small></>
  }
  if (period && !dd?.done && dd?.ally300?.brokenIndex==null && r.status.key==='active') return <>
    {gaps.map((s,i)=>i?<small key={s}>{s}</small>:<b key={s}>{s}</b>)}
    {!gaps.length&&<b className="gf-good">本期已达标</b>}<small>{day(period.end)} 截止</small>
  </>
  return <Due row={r} today={today}/>
}

export default function GoldenOverview({rows,state,today,currency,setCurrency,open,long}:Props){
  const [filter,choose]=useState('all'),[mode,setMode]=useState('近期'),[expanded,toggle]=useState('')
  const [sort,setSort]=useState('size'),[query,setQuery]=useState(''),[search,setSearch]=useState(false)
  const [table,setTable]=useState(false),[selected,setSelected]=useState(-1)
  const fmt=(n:number|null)=>money(n,currency)
  const {items,events,held,free,soon,pending,earned,ongoing}=useMemo(()=>overview(rows,state,today,currency),[rows,state,today,currency])
  const dates=events.filter(x=>mode==='近期'||x.kind===(mode==='释放'?'release':'income'))
  const found=items.filter(x=>x.search.includes(query.toLowerCase().trim()))
  const shown=found.filter(x=>matches(x.r,filter)).sort((x,y)=>compareRewardRows(x.r,y.r,sort))
  const featured=shown.filter(x=>x.featured)
  if (!featured.length) {
    const leader=shown.find(x=>x.history && x.r.status.key==='active')
    if (leader) featured.push(leader)
  }
  const ordinary=shown.filter(x=>!featured.includes(x))
  const view=(r:Row)=>r.o.activityType==='long_term'?long(r.o):open(r)
  const upcoming=events.filter(x=>x.kind==='release' && x.date>today && x.date<=addDays(today,30))
  const owed=items.filter(x=>x.due>0)
  const next=events.find(x=>x.kind==='income')
  const stats=[
    {name:'实收奖励',n:earned+ongoing,caption:'一次性 '+fmt(earned)+' · 长期 '+fmt(ongoing),Icon:Coins},
    {name:'达标待到账',n:pending,caption:owed.length+' 项已达标'+(next?' · 最近期限 '+day(next.date):''),Icon:Clock3},
    {name:'活动留存资金',n:held+free,caption:'持有期内 '+fmt(held)+' · 可释放 '+fmt(free),Icon:Landmark},
    {name:'未来 30 天可释放',n:soon,caption:upcoming.length?'最近一笔 '+day(upcoming[0].date)+' · 共 '+upcoming.length+' 笔':'暂无近期释放计划',Icon:CalendarDays}
  ]
  const breakdown=()=>{
    if (selected===0) return items.flatMap(({r,history})=>{
      if (history) return history.count?[{r,label:r.o.productName,text:fmt(history.total)}]:[]
      return state.accounts.filter(a=>a.offerId===r.o.id).flatMap(a=>actualReceipts(a).map(v=>({r:{...r,a},label:v.date,text:fmt(v.cents)})))
    })
    if (selected===1) return owed.map(({r,due})=>({r,label:r.o.productName,text:fmt(due)}))
    return (selected===2? events.filter(x=>x.kind==='release'):upcoming).map(({r,date,label,text})=>({r,label:date+' '+label,text}))
  }
  const detailRows=selected>=0?breakdown():[]
  const renderItem=(item:Activity)=>{
    const {r,parts,due,history,period,idx}=item, highlighted=featured.includes(item)
    const {o,a,dd}=r,active=expanded===o.id
    const recent=active&&history? (state.entries||[]).filter(x=>x.offerId===o.id).sort((a,b)=>b.date.localeCompare(a.date)).slice(0,5):[]
    return <article key={o.id} className={highlighted?'go-long':''}>
      <button className="go-row" aria-expanded={active} onClick={()=>toggle(active?'':o.id)}>
        {highlighted&&<span className="go-banner"><CalendarDays size={15}/><b>{history?'长期活动':'分期奖励'}</b>
          <em>{history?r.status.label:cycleBasisLabels[o.cycleBasis||'opening']+' · 第 '+(idx+1)+' / '+dd?.periods.length+' 期'}</em>
          <em>{history?(o.startsOn||'')+(o.expiresOn?' 至 '+o.expiresOn:''):period?'本期 '+period.start+' 至 '+period.end:''}</em></span>}
        <span className="go-bank"><BankMark name={o.bankName}/><span><b>{o.bankName}</b><small>{history&&!highlighted?'长期活动 · ':''}{o.productName||o.accountType}</small></span></span>
        <span><Condition item={item} today={today}/></span>
        <span><b>{fmt(history?history.month:o.bonusCents)}</b>
          <small className="go-badge" data-tone={due?'due':r.status.key}>{history?'本月收益':due?'待到账 '+fmt(due):r.status.label}</small></span>
        <span className="go-next"><Next item={item} today={today}/></span>
        <span className="go-show">{active?'收起条件':'查看条件'}<ChevronRight size={15}/></span>
      </button>
      {active&&<div className="go-details">
        {o.requirements&&<p>{o.requirements}</p>}
        {a&&dd&&!a.historyOnly&&<ConditionProgress offer={o} account={a} dd={dd} parts={parts} today={today} detail/>}
        {o.additionalConditions&&<p>{o.additionalConditions} · {a?.additionalConditionsMetOn||'待核对'}</p>}
        {o.feeNote&&<p>月费规则 · {o.feeNote}</p>}
        {o.notes&&<p>{o.notes}</p>}
        {history&&<><p>累计收益 {fmt(history.total)} · 存入 {fmt(history.deposits)} · 提取 {fmt(history.withdrawals)}</p>
          {recent.map(x=><div key={x.id} className="go-line"><span>{x.date}　{x.title}</span><b>{{deposit:'存入',withdrawal:'提取',earning:'收益'}[x.kind]} {fmt(x.amountCents)}</b></div>)}</>}
        <button onClick={()=>view(r)}>{history?'全部明细与登记':'完整条款与记录'}<ChevronRight size={16}/></button>
      </div>}
    </article>
  }
  return <div className="go-wrap">
    <div className="go-stats">{stats.map(({name,n,caption,Icon},i)=><button key={name} aria-expanded={selected===i} onClick={()=>setSelected(selected===i?-1:i)}>
      <b><Icon size={16}/>{name}<ChevronRight size={14}/></b><strong>{fmt(n)}</strong><small>{caption}</small></button>)}</div>
    {selected>=0 && <div className="go-breakdown"><header><b>{stats[selected].name} · {fmt(stats[selected].n)}</b>
      <button aria-label="收起明细" onClick={()=>setSelected(-1)}><X size={16}/></button></header>
      {detailRows.map(({r,label,text},i)=><button key={i} onClick={()=>view(r)}>{r.o.bankName} · {label}　<b>{text}</b></button>)}
      {!detailRows.length&&<small>暂无明细</small>}</div>}
    <div className="go-body">
      <section className="go-list">
        <header><h2>我的活动</h2><button aria-label="搜索活动" aria-expanded={search} onClick={()=>{setSearch(!search);setQuery('')}}>{search?<X size={15}/>:<Search size={15}/>}</button>
          {search&&<input type="search" autoFocus placeholder="搜索银行、活动、条件" aria-label="搜索银行、活动、条件" value={query} onChange={e=>setQuery(e.target.value)}/>}
          <SettingsSelect aria-label="总览币种" value={currency} onChange={e=>setCurrency(e.target.value)}>{currencies.map(c=><option key={c}>{c}</option>)}</SettingsSelect>
        </header>
        <div className="go-tools">
          <nav aria-label="活动状态">{filters.map(([key,label])=><button key={key} aria-pressed={filter===key} onClick={()=>choose(key)}>
            {label} ({found.filter(x=>matches(x.r,key)).length})</button>)}</nav>
          <SettingsSelect aria-label="排序" value={sort} onChange={e=>setSort(e.target.value)}>{sorts.map(([value,label])=><option key={value} value={value}>{label}</option>)}</SettingsSelect>
          <button aria-pressed={table} onClick={()=>setTable(!table)}>{table?<><PanelsTopLeft size={15}/>活动总览</>:<><Columns3 size={15}/>完整表格</>}</button>
        </div>
        {table?<div className="go-table"><table>
          <thead><tr>{['银行与活动','状态','奖励 / 本月收益','达标条件与进度','开户 / 开始','安全关户','可再申请','下一步'].map(x=><th key={x}>{x}</th>)}</tr></thead>
          <tbody>{shown.map(item=>{const {r,history}=item;return <tr key={r.o.id} onClick={()=>view(r)}>
            <td><button onClick={e=>{e.stopPropagation();view(r)}}>{r.o.bankName}<small>{r.o.productName}</small></button></td><td>{r.status.label}</td>
            <td>{fmt(history?history.month:r.o.bonusCents)}</td><td><Condition item={item} today={today}/></td>
            <td>{r.a?.openedOn||r.o.startsOn||'—'}</td><td>{r.safe||'—'}</td><td>{r.e.date||'—'}</td><td><Next item={item} today={today}/></td>
          </tr>})}</tbody></table></div>:<>
          {featured.map(renderItem)}
          {!!ordinary.length&&<div className="go-row go-label"><span>银行与活动</span><span>达标条件与进度</span><span>奖励金额</span><span>下一步</span><span/></div>}
          {ordinary.map(renderItem)}
        </>}
        {!shown.length&&<p>暂无匹配的活动。</p>}
        <small><Info size={14}/> 共 {shown.length} 项 · {table?'点击银行查看明细':'点击银行展开条件'}。DD 指符合条件的直接存款。</small>
      </section>
      <aside>
        <section className="go-dates"><header><h2>资金日历</h2><nav>{['近期','收益到账','释放'].map(k=><button key={k} aria-pressed={mode===k} onClick={()=>setMode(k)}>{k}</button>)}</nav></header>
          {dates.map(({date,r,label,text,kind},i)=><button key={i} data-kind={kind} onClick={()=>view(r)}>
            <time title={date}>{date===today?'今天':date.slice(0,4)===today.slice(0,4)?day(date):date}</time><span><b>{r.o.bankName}</b><small>{label}{date<today?' · 已过期':''}</small></span><b>{text}</b></button>)}
          {!dates.length&&<small>暂无已知日期。</small>}
        </section>
        <section className="go-funds"><header><h2>留存与释放</h2><button onClick={()=>{setMode('释放');setSelected(2)}}>查看明细 ›</button></header>
          <header><span><small>持有期内</small><b>{fmt(held)}</b></span><span><small>已可释放</small><b>{fmt(free)}</b></span></header>
          <div data-empty={!held&&!free}><i style={{width:held+free?pct(held/(held+free)):'0%'}}/></div>
          <small>按最近记录的余额估算。持有期结束次日起列为可释放。</small>
        </section>
      </aside>
    </div>
  </div>
}

