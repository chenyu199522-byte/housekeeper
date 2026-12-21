import React,{useEffect,useState} from 'react'
import {ArrowLeft,ArrowUp,Building2,CalendarDays,ChevronRight,CreditCard,Hotel,Layers,Landmark,Plane,Plus,Search,Settings2,Star,Table2,Ticket,Banknote} from 'lucide-react'
import {formatReward,type Certificate,type RewardBook,type RewardEvent,type RewardRow} from '../services/rewardAssets'
import {RewardBalance,RewardFace,rewardVisual,sortRewards,valueText} from './RewardVisual'
import type {Editor} from './RewardAssets'
import './reward-dashboard.css'

type Props={rows:RewardRow[];book:RewardBook;term:string;focusId?:string;today:string;start:string;end:string;vouchers:Certificate[];
 open:(e:Editor)=>void;save:(fn:(b:RewardBook)=>void)=>Promise<void>;summary:()=>void;busy:boolean;failure:string;onSelect:(id:string)=>void}
const classes=[['all','全部资产',Layers],['bank','银行积分',Landmark],['air','旅行里程',Plane],['hotel','酒店积分',Building2],['cash','现金返还',Banknote]] as const
const kinds={all:'全部变动',spend:'消费积分',extra:'额外奖励',redeem:'兑换扣除',calibrate:'余额校准'}
const dateText=(s:string)=>s.replaceAll('-','/')
const sum=(a:number,b:number)=>Math.round((a+b)*100)/100
const base=(r:RewardRow)=>sum(r.periodEstimate,r.manualSpend)
const extra=(r:RewardRow)=>sum(sum(r.offerEstimate,r.offerCredited),r.adjusted)

export function RewardDashboard({rows,book,term,focusId,today,start,end,vouchers,open,save,summary,busy,failure,onSelect}:Props){
 const [target,pick]=useState(focusId||'')
 const [group,choose]=useState('all')
 const [query,search]=useState('')
 const [filter,filterBy]=useState<keyof typeof kinds>('all')
 const [limit,setLimit]=useState(50)
 useEffect(()=>{pick(focusId||'');choose('all');filterBy('all')},[focusId])
 useEffect(()=>{setLimit(50)},[target,filter,start,end])
 const order=sortRewards(rows,book.accounts)
 const option=(r:RewardRow)=>book.accounts.find(a=>a.accountId===r.accountId)
 const info=(r:RewardRow)=>rewardVisual(r,option(r))
 const active=order.find(r=>r.accountId===target)
 const available=vouchers.filter(v=>!v.used&&v.expires>=today)
 const select=(id:string)=>{pick(id);filterBy('all')}
 const shown=order.filter(r=>(group==='all'||info(r).group===group)&&[r.name,info(r).title,info(r).program,r.unit].join(' ').toLowerCase().includes(query.trim().toLowerCase()))
 function actions(r:RewardRow,detail=false){
   return <div className="rd-actions">
     {!detail&&<button className="rd-link" onClick={()=>select(r.accountId)}>变动明细<ChevronRight/></button>}
     {r.unit?<><button onClick={()=>open({kind:'sync',row:r})}>{detail?'校准余额':'校准'}</button>
      <button onClick={()=>open({kind:'entry',row:r,debit:true})}>兑换</button>
      <button className="rd-add" onClick={()=>open({kind:'entry',row:r})}><Plus/>补录</button></>:
      <button className="rd-add" onClick={()=>open({kind:'setup',row:r})}>登记余额</button>}
   </div>
 }
 function card(r:RewardRow){
   const v=info(r)
   return <article key={r.accountId} className="rv-surface rd-account" data-tone={v.tone} data-unit={r.unit}>
    <button className="rd-name" onClick={()=>select(r.accountId)} title={r.name}>
     <span><b>{v.title}</b><small>{v.program}</small></span><RewardFace row={r} small/>
    </button>
    <div className="rd-pair"><div><small>当前余额</small><RewardBalance row={r}/></div>
     <div><small>{term}新增</small><strong>{r.unit?valueText(r.added,r,true):'—'}</strong></div></div>
    <small className="rd-est">{r.estimated?'余额含预估 '+formatReward(r.estimated,r.unit):r.known?'已登记余额':r.unit?'尚未校准余额':'未登记奖励账户'}</small>
    <div className="rd-three">{[['消费奖励',base(r)],['额外奖励',extra(r)],['兑换扣除',-r.redeemed]].map(([k,n])=>
     <div key={k}><small>{k}</small><b>{r.unit?valueText(Number(n),r,true):'—'}</b></div>)}</div>
    {actions(r)}
   </article>
 }
 function detail(r:RewardRow){
   const v=info(r)
   const history=r.events.filter(e=>filter==='all'||e.kind===filter)
   const est=r.events.filter(e=>e.estimated).reduce((n,e)=>sum(n,e.amount),0)
   const eventLine=(e:RewardEvent)=>{
     const entry=e.entryId&&book.changes.find(x=>x.id===e.entryId&&x.accountId===r.accountId)
     const cells=<><time>{dateText(e.date).slice(5)}</time><div><b>{e.name}</b><small>{e.note}</small></div>
      <span>{kinds[e.kind]}</span><span data-est={e.estimated}>{e.estimated?'预估':'已确认'}</span>
      <strong data-minus={e.amount<0}>{e.kind==='calibrate'?'校准至 ':e.amount>0?'+':''}{formatReward(e.amount,r.unit)}</strong></>
     return entry?<button key={e.id} className="rd-event" title="修改这条记录" onClick={()=>open({kind:'entry',row:r,entry})}>{cells}</button>:<div key={e.id} className="rd-event">{cells}</div>
   }
   return <div className="rd-detail">
    <section className="rv-surface rd-hero" data-tone={v.tone}>
     <RewardFace row={r}/><div><h2>{v.title} <small>{v.program}</small></h2><RewardBalance row={r}/>
      <small>当前余额　{r.estimated?'含 '+formatReward(r.estimated,r.unit)+' 预估':r.known?'已登记':'未校准'}</small></div>
     <div className="rd-hero-links"><div>
      {!r.manual&&<button onClick={()=>onSelect(r.accountId)}><CreditCard/>{r.name}<ChevronRight/></button>}
      <button onClick={()=>open({kind:'setup',row:r})}><Settings2/>设置</button></div>{actions(r,true)}</div>
    </section>
    <div className="rd-stats rd-box">{[
     [term+'新增',r.added,est?'其中预估 '+valueText(est,r):'已确认'],
     ['消费积分',base(r),r.events.filter(e=>e.kind==='spend').length+' 笔消费'],
     ['额外奖励',extra(r),'专属优惠及手动补录'],
     ['兑换扣除',-r.redeemed,'扣除单独统计']
    ].map(([title,n,note])=><div key={title}><small>{title}</small><strong>{valueText(Number(n),r,true)}</strong><small>{note}</small></div>)}</div>
    <section className="rd-history rd-box">
     <header><h2>变动明细</h2><small>{dateText(start)}{start!==end?' 至 '+dateText(end):''}</small></header>
     <div className="rd-tabs">{(Object.keys(kinds) as Array<keyof typeof kinds>).map(k=><button key={k} aria-pressed={filter===k} onClick={()=>filterBy(k)}>{kinds[k]}</button>)}</div>
     <div className="rd-events" key={filter+start+r.accountId}>{history.slice(0,limit).map(eventLine)}
      {history.length>limit&&<button onClick={()=>setLimit(limit+50)}>加载更多</button>}
      {!history.length&&<p>所选周期内暂无这类变动。</p>}</div>
     <small>余额截至 {dateText(today)}。切换周期仅刷新新增、扣除与明细。奖励不计入现金收入。</small>
    </section>
   </div>
 }
 function pin(r:RewardRow,up=false){
   void save(b=>{
    let a=b.accounts.find(x=>x.accountId===r.accountId)
    if(!a){a={accountId:r.accountId,unit:r.unit};b.accounts.push(a)}
    if(up){
     const at=b.accounts.indexOf(a)
     const before=b.accounts.slice(0,at).reverse().find(x=>x.pinned)
     if(before){const i=b.accounts.indexOf(before);b.accounts[at]=before;b.accounts[i]=a}
    }else a.pinned=!a.pinned
   })
 }
 const pins=target==='__pins__',tickets=target==='__tickets__'
 return <div className="rd-root" data-detail={!!active}>
  <aside className="rd-box rd-side">
   <header><h2>奖励账户</h2><button onClick={()=>open({kind:'setup'})}><Plus/>添加</button></header>
   {(active||pins||tickets)&&<button className="rd-back" onClick={()=>select('')}><ArrowLeft/>返回全部资产</button>}
   {active?<div className="rd-pick-list">{order.map(r=><button key={r.accountId} aria-pressed={active===r} onClick={()=>select(r.accountId)}>
     <RewardFace row={r} small/><span><b>{info(r).title}{option(r)?.pinned?' ☆':''}</b><small>{info(r).program}</small></span>
     <strong>{r.known||r.balance?valueText(r.balance,r):'—'}<small>{r.unit}</small></strong></button>)}</div>:
    <div className="rd-types">{classes.map(([k,title,Icon])=><button key={k} aria-pressed={!target&&group===k} onClick={()=>{choose(k);select('')}}><Icon/>{title}<span>{k==='all'?order.length+' 个':order.filter(r=>info(r).group===k).length}</span></button>)}</div>}
   <button className="rd-vouchers" onClick={()=>select('__tickets__')}><Ticket/><span>房券 · {available.length} 张可用<small>{available.length?'最近到期 '+dateText(available[0].expires):'录入、核销与到期日'}</small></span><ChevronRight/></button>
   <div className="rd-other">
    {!active&&<label><Search/><input type="search" value={query} aria-label="搜索奖励账户" placeholder="搜索账户" onChange={e=>{search(e.target.value);select('')}}/></label>}
    <button onClick={()=>select('__pins__')}><Settings2/>设置首页置顶</button>
    <button onClick={summary}><Table2/>列表与账户设置</button>
    <small><CalendarDays/>余额截至 {dateText(today)}</small>
   </div>
  </aside>
  <div className="rd-body" key={target+group}>
  {failure&&<p role="alert">{failure}</p>}
  {active?detail(active):tickets?<section className="rd-box rd-management">
    <header><h2><Hotel/>房券</h2><button onClick={()=>open({kind:'voucher'})}><Plus/>添加房券</button></header>
    {vouchers.map(v=><div key={v.id}><button onClick={()=>open({kind:'voucher',voucher:v})}>{v.name}</button><span>{v.used?'已使用 · '+v.used:v.expires+(v.expires<today?' 已过期':' 到期')}</span>
      {(v.used||v.expires>=today)&&<button disabled={busy} onClick={()=>void save(b=>{b.vouchers=b.vouchers.map(x=>x.id===v.id?{...x,used:v.used?undefined:today}:x)})}>{v.used?'撤销使用':'标记使用'}</button>}</div>)}
    {!vouchers.length&&<p>暂无房券。</p>}</section>:
   pins?<section className="rd-box rd-management"><header><h2>设置首页置顶</h2><button onClick={()=>select('')}>完成</button></header>
    <p>置顶账户优先展示在收支流向和奖励账户中。</p>
    {order.map(r=><div key={r.accountId}><RewardFace row={r} small/><b>{info(r).title}</b><span>{info(r).program}</span>
      {option(r)?.pinned&&<button disabled={busy} onClick={()=>pin(r,true)}><ArrowUp/>上移</button>}
      <button disabled={busy} aria-pressed={!!option(r)?.pinned} onClick={()=>pin(r)}><Star/>{option(r)?.pinned?'取消置顶':'置顶'}</button></div>)}
   </section>:<div className="rd-cards" data-columns={shown.length<=6?3:shown.length<=8?4:5}>{shown.map(card)}{!shown.length&&<p>没有匹配的奖励账户。</p>}</div>}
  </div>
 </div>
}
