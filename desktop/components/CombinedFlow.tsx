import React,{useLayoutEffect,useRef,useState} from 'react'
import {ChevronRight,Settings2,Gift,CreditCard,Eye,EyeOff,LayoutGrid,Rows3} from 'lucide-react'
import type {User} from '../types'
import type {buildAssetFlow,AssetFlowMode} from '../services/assetFlow'
import {formatReward,rewardBook,type RewardRow} from '../services/rewardAssets'
import {combinedFlowCards} from '../services/combinedFlow'
import type {accountReport} from '../services/financeAccountModel'
import {RewardFace,rewardVisual,sortRewards,valueText} from './RewardVisual'
import AssetFlowBoard from './AssetFlowBoard'
import {assetFaceOwner,readFace} from './asset-metal/Face'
import './combined-flow.css'

interface Props{
 user:User;rows:RewardRow[];model:ReturnType<typeof buildAssetFlow>;money:(cents:number)=>string;label:string
 toolbar:React.ReactNode;expenseBreakdown?:React.ReactNode;mode:AssetFlowMode;start:string;end:string;today:string
 accounts?:ReadonlyMap<string,ReturnType<typeof accountReport>['cards'][number]>;onWallet?:()=>void;hideAmounts?:boolean;onHide?:(hide:boolean)=>void
 onCorrection?:(row:RewardRow)=>void;onCard:(id:string)=>void;onFunds?:(id:string)=>void;onReward:(id?:string,pins?:boolean)=>void;onClassic:()=>void;onAll:()=>void
}
const shortDate=(s:string)=>s.slice(5).replace('-','/')
type Layout='gallery'|'strip'
function layoutPreference(key:string):Layout {
 try{return localStorage.getItem(key)==='strip'?'strip':'gallery'}catch{return 'gallery'}
}
const side=(n:number)=>n<0?'out':'in'
const shortLabel=(text:string)=>text.length>12?text.slice(0,12)+'…':text
const privacy='••••'

// Measure the smallest possible face first. Only the cards that actually run
// out of room grow to a full-width row. Very long amounts wrap on their own row.
function useFit(deck:React.RefObject<HTMLDivElement|null>){
 useLayoutEffect(()=>{
  const root=deck.current
  if(!root)return
  let lastWidth=0
  const measure=()=>{
   if(!root.clientWidth)return
   lastWidth=root.clientWidth
   const cards=[...root.querySelectorAll<HTMLElement>('.cv-card')]
   cards.forEach(el=>el.classList.remove('cv-force','cv-stack'))
   const overlap=(el:HTMLElement)=>{
    const get=(s:string)=>el.querySelector<HTMLElement>(s)!
    const right=get('.cv-card-totals').getBoundingClientRect().left
    const expense=get('.cv-activity')
    const body=get('.cv-body')
    return (expense&&(expense.getBoundingClientRect().right+6>right||expense.scrollWidth>expense.clientWidth+1))||body.scrollWidth>body.clientWidth+1||
     [...el.querySelectorAll<HTMLElement>('.cv-task-row,.cv-task-row b')].some(line=>line.scrollWidth>line.clientWidth+1)
   }
   const wide=cards.filter(el=>el.classList.contains('cv-tile')&&overlap(el))
   wide.forEach(el=>el.classList.add('cv-force'))
   cards.filter(overlap).forEach(el=>el.classList.add('cv-stack'))
  }
  measure()
  if(typeof ResizeObserver==='undefined')return
  const observer=new ResizeObserver(()=>{if(root.clientWidth!==lastWidth)measure()})
  observer.observe(root)
  document.fonts?.addEventListener('loadingdone',measure)
  return ()=>{observer.disconnect();document.fonts?.removeEventListener('loadingdone',measure)}
 })
}

export function CombinedFlow({user,rows,model,money,label,mode,expenseBreakdown,toolbar,onCorrection,onCard,onFunds,onReward,onAll,onClassic,accounts,onWallet,hideAmounts=false,onHide,start,end,today}:Props){
 const meta=rewardBook(user).accounts
 const cards=sortRewards(rows.filter(r=>!r.manual||meta.some(a=>a.accountId===r.accountId&&(a.pinned||a.target))),meta)
 const {visible,activity}=combinedFlowCards(cards,model,user,{start,end,today})
 const sources=new Map(cards.map(row=>[row.accountId,row]))
 const owner=assetFaceOwner(user.id)
 const faces=new Map<string,ReturnType<typeof readFace>>()
 const faceFor=(id:string)=>{
   if(!faces.has(id))faces.set(id,readFace(owner,id))
   return faces.get(id)!
 }
 const unitWidth=Math.max(54,...visible.flatMap(r=>[r.unit,...(activity.get(r.accountId)?.earnings||[]).map(e=>e.label)].map(unit=>Math.min(10,unit?.length||0)*12+6)))
 const exact=(v:number)=>hideAmounts?privacy:(user.currency||'USD')==='USD'?formatReward(v/100,'USD'):money(v)
 const pref='hk.flow.layout.'+user.id
 const [layout,setLayout]=useState<Layout>(()=>layoutPreference(pref))
 const choose=(next:Layout)=>{setLayout(next);try{localStorage.setItem(pref,next)}catch{}}
 const deck=useRef<HTMLDivElement>(null)
 useFit(deck)
 return <div className="cv-shell"><div className="cv-layout">
  <section className="cv-cards">
   <header><h3>开卡奖励与余额</h3>
    <div className="cv-views" role="group" aria-label="卡片布局">
     <button type="button" aria-pressed={layout==='gallery'} onClick={()=>choose('gallery')} aria-label="卡面画廊" title="卡面画廊"><LayoutGrid/><span>卡面画廊</span></button>
     <button type="button" aria-pressed={layout==='strip'} onClick={()=>choose('strip')} aria-label="横向对照" title="横向对照"><Rows3/><span>横向对照</span></button>
    </div>
    {onHide&&<button type="button" aria-label={hideAmounts?'显示金额':'隐藏金额'} title={hideAmounts?'显示金额':'隐藏金额'} onClick={()=>onHide(!hideAmounts)}>{hideAmounts?<EyeOff/>:<Eye/>}</button>}
    <button type="button" onClick={()=>onReward(undefined,true)}><Settings2/>置顶</button>
    <button type="button" onClick={onAll}>全部资产 <ChevronRight/></button>
   </header>
   <div className="cv-panel">
    {!visible.length&&<div className="cv-empty"><CreditCard/><b>{label}没有动账或开卡任务</b></div>}
    <div className="cv-grid" style={{'--cv-unit':unitWidth+'px'} as React.CSSProperties} ref={deck} data-layout={layout}>{visible.map(r=>{
      const v=rewardVisual(r,meta.find(m=>m.accountId===r.accountId))
      const t=r.welcome
      const item=activity.get(r.accountId)
      const account=accounts?.get(r.accountId)
      const showCard=()=>r.manual?onReward(r.accountId):onCard(r.accountId)
      const showFunds=()=>account&&onFunds?onFunds(r.accountId):showCard()
      const expense=item?.expense??0
      const transfer=item?.transfer??0
      const metrics=[
       ...(r.unit&&r.unit!=='USD'&&(r.known||r.balance)?[{text:hideAmounts?privacy:valueText(r.balance,r),label:r.unit,points:true,side:undefined}]:[]),
       ...(item?.earnings??[]).map(entry=>({text:exact(entry.cents),label:entry.label,points:false,side:side(entry.cents)}))
      ]
      const band=layout==='strip'||metrics.length>=2
      const note=!metrics.length&&!expense&&!transfer?[...item?.tags??[]].filter(x=>x==='福利'||x==='专属优惠'||x==='奖励变动'||x==='返现变动').join(' · '):''
      const accountType=account?.account.accountType
      const type=r.manual?'奖励账户':accountType==='credit'?'信用卡':accountType==='debit'?'借记卡':''
      const desc=r.unit&&r.estimated&&!hideAmounts?'含预估 '+valueText(r.estimated,r):undefined
      return <article key={r.accountId} className={'rv-surface cv-card '+(band?'cv-band':'cv-tile')} data-tone={v.tone} data-active={!!t}
        style={{'--cv-count':metrics.length} as React.CSSProperties}>
       <div className="cv-body">
        <button className="cv-card-info" type="button" onClick={showCard} title={v.card}>
         <RewardFace row={r} small accountType={accountType}/>
         <span className="cv-name"><b>{v.card}</b><small>{type}</small></span>
         {expense!==0?<span className="cv-activity" data-side={expense>0?'out':'in'}><small>{expense>0?'支出':'退款'}</small><b>{exact(Math.abs(expense))}</b></span>:
           transfer!==0?<span className="cv-activity" data-side={side(transfer)}><small>{transfer>0?'转入':'转出'}</small><b>{exact(Math.abs(transfer))}</b></span>:
           note?<small className="cv-activity">{note}</small>:null}
        </button>
        <div className="cv-card-totals">
         {metrics.length?metrics.map(m=><button key={(m.points?'point:':'income:')+m.label} className="cv-metric" type="button"
           data-side={m.side} title={m.points?desc||'查看奖励变动':'查看收益明细'}
           onClick={m.points||r.unit==='USD'?()=>onReward(r.accountId):showFunds}>
           <b>{m.text}</b><small>{shortLabel(m.label)}</small>
          </button>):<button type="button" className="cv-metric" onClick={r.unit?()=>onReward(r.accountId):showFunds} aria-label="查看账户"><b>—</b></button>}
        </div>
       </div>
       {t&&<button type="button" className="cv-task" onClick={onCorrection?()=>onCorrection(r):showCard}>
        <span className="cv-task-row"><Gift/><b title={hideAmounts?undefined:t.reward}>开卡奖 {hideAmounts?privacy:t.reward||exact(t.goalCents)+' 消费目标'}</b><time>{shortDate(t.deadline)} 截止</time><span>补记<ChevronRight/></span></span>
        <span className="cv-track"><i style={{width:Math.min(100,t.spentCents/Math.max(1,t.goalCents)*100)+'%'}}/></span>
        <span className="cv-task-row"><small>{exact(t.spentCents)} / {exact(t.goalCents)}</small><strong><span>还差</span> {exact(t.remainingCents)}</strong></span>
       </button>}
      </article>})}</div>
    <footer><span>卡片 · {visible.length} 张</span><button type="button" onClick={onClassic}>账户管理 <ChevronRight/></button>
     {onWallet&&<button type="button" onClick={onWallet}>我的卡夹 <ChevronRight/></button>}</footer>
   </div>
  </section>
  <div className="cv-cash">
   {toolbar}
   <AssetFlowBoard key={mode+':'+start+':'+end} model={model} money={exact} expenseBreakdown={hideAmounts?null:expenseBreakdown} label={label}
    cardName={id=>{
      const row=sources.get(id)
      return faceFor(id).alias||(row?rewardVisual(row).card:undefined)
    }}
    renderCard={id=>{
      const row=sources.get(id),custom=faceFor(id).custom
      if(custom)return <img src={custom} alt=""/>
      return row?<RewardFace row={row} small accountType={accounts?.get(id)?.account.accountType}/>:null
    }}/>
  </div>
 </div></div>
}
