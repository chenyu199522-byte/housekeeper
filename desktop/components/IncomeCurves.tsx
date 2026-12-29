import React,{useLayoutEffect,useMemo,useRef,useState} from 'react'
import {ArrowDownLeft,ArrowUpRight,ChevronDown,ChevronUp,Gift,Coins,Receipt,Landmark,ShoppingBag,BriefcaseBusiness,Car,ShoppingCart,Hotel,KeyRound,Plane,Utensils,PlugZap,Undo2} from 'lucide-react'

import type {User} from '../types'
import type {RewardRow} from '../services/rewardAssets'
import {earnedSources,cashbackRows,incomeRowsForAccount} from '../services/flowEarnings'
import {groupExpenseItems} from './AssetFlowBoard'
import type {AssetExpenseItem,buildAssetFlow} from '../services/assetFlow'
import {FlowOriginPicture,flowIdentities} from './FlowOriginPicture'
import {FlowDetailDialog,type FlowLine} from './FlowDetailDialog'
import {platformRewardHint,rewardHint} from '../services/flowPurchaseReward'
import {isMacDesktop} from './layout/desktopPlatform'
import './income-curves.css'
const symbols={'利息':Coins,'活动奖励':Gift,'返现':Gift,'银行奖励':Landmark,'工资':BriefcaseBusiness,'工作收入':BriefcaseBusiness,'平台收入':Car,'购物':ShoppingBag,'充电':PlugZap,'餐饮':Utensils,'超市':ShoppingCart,'房租':KeyRound,'酒店':Hotel,'机票':Plane,'出行':Car,'退款':Undo2}
const fmt=s=>s.replaceAll('-','/')

// Align every junction to the actual rendered labels. Row heights change on
// expansion, privacy toggles, font load and narrow layouts.
function Paths({stamp,hot}){
 const wire=useRef<SVGSVGElement>(null)
 const [paths,setPaths]=useState<any[]>([])
 useLayoutEffect(()=>{
  const svg=wire.current!,el=svg.parentElement!
  const draw=()=>{
   const box=svg.getBoundingClientRect()
   if(!box.width||!box.height)return
   // DOM rectangles are in viewport coordinates. SVG paths use local CSS pixels.
   const sx=svg.clientWidth/box.width,sy=svg.clientHeight/box.height
   const small=getComputedStyle(el).getPropertyValue('--nf-stacked').trim()==='1'
   function bounds(node:Element){
    const rect=node.getBoundingClientRect()
    return {left:(rect.left-box.left)*sx,right:(rect.right-box.left)*sx,top:(rect.top-box.top)*sy,
     bottom:(rect.bottom-box.top)*sy,width:rect.width*sx,height:rect.height*sy}
   }
   const next:any[]=[]
   function link(a,b,tone,key='',layer=0){
    if(!a||!b)return
    const s=a instanceof Element?bounds(a):a,e=b instanceof Element?bounds(b):b
    const pad=Math.min(7,Math.max(0,(e.left-s.right)*.22))
    const x1=s.right+pad,x2=e.left-pad,y1=s.top+s.height/2,y2=e.top+e.height/2
    const middle=(x2-x1)*.49
    let d='M '+x1+' '+y1+' C '+(x1+middle)+' '+y1+' '+(x2-middle)+' '+y2+' '+x2+' '+y2
    if(small&&layer===2){
      const sx=s.left+s.width/2, sy=s.bottom+3,ey=e.top-3,ex=e.left+e.width/2
      d='M '+sx+' '+sy+' C '+sx+' '+(sy+20)+' '+ex+' '+(ey-22)+' '+ex+' '+ey
    }else if(x2<x1+1)return
    next.push({key,tone,d,layer})
   }
   for(const group of el.querySelectorAll('.nf-group')){
    const tone=(group as HTMLElement).dataset.tone,sum=group.querySelector('.nf-sum')
    for(const entry of group.querySelectorAll('.nf-node')){
     const source=entry.querySelector('.nf-origin'),key=(entry as HTMLElement).dataset.node
     for(const detail of entry.querySelectorAll('.nf-detail')){
       const merchant=detail.querySelector('.nf-merchant')
       const cat=detail.querySelector('.nf-cat'),amt=detail.querySelector('.nf-amt')
       if(merchant)link(source,merchant,tone,key)
       const start=merchant||source
       const reward=detail.querySelector('.nf-line-reward')
       if(reward&&cat){
         const label=bounds(cat),benefit=bounds(reward)
         if(benefit.top>=label.bottom-0.5){
           // A wrapped label forms one junction. Stop at the outer text edge.
           const joint={left:Math.min(label.left,benefit.left),right:Math.max(label.right,benefit.right),
             top:label.top,height:benefit.bottom-label.top}
           link(start,joint,tone,key)
           link(joint,amt,tone,key)
         }else{
           link(start,cat,tone,key)
           link(cat,reward,tone,key)
           link(reward,amt,tone,key)
         }
       }else{
         link(start,cat,tone,key)
         link(cat,amt,tone,key)
       }
       link(amt,sum,tone,key,1)
     }
    }
    if(!small)link(sum,el.querySelector('.nf-net'),tone,'',2)
   }
   if(small){
    for(const sum of el.querySelectorAll('.nf-sum'))link(sum,el.querySelector('.nf-net'),(sum.closest('.nf-group') as HTMLElement).dataset.tone,'',2)
   }
   setPaths(next)
  }
  draw()
  if(typeof ResizeObserver==='undefined')return;const obs=new ResizeObserver(draw)
  for(const t of el.querySelectorAll('.nf-group,.nf-node,.nf-origin,.nf-merchant,.nf-cat,.nf-line-reward,.nf-detail,.nf-amt,.nf-sum,.nf-net'))obs.observe(t)
  obs.observe(el)
  window.addEventListener('resize',draw)
  return ()=>{obs.disconnect();window.removeEventListener('resize',draw)}
 },[stamp])
 return <svg ref={wire} className="nf-wires" aria-hidden="true">{paths.map(({tone,key,d,layer},i)=>
  <path key={i} d={d} className={tone+' nf-l'+layer+(hot&&(key===hot||(!key&&hot.startsWith(tone)))?' highlight':hot?' dim':'')}/>)}</svg>
}

type Part={label:string;merchant?:string;amount:number;count:number;rows:FlowLine[]}
type Node={card:{id:string;name:string;account?:string;sourceId?:string};categories:Part[];amount:number}
type Props={key?:string;user:User;balances:ReadonlyMap<string,RewardRow>;model:ReturnType<typeof buildAssetFlow>;hidden:boolean;cash:boolean;account:string;filterAccountId?:string;range:string;
 onAccount:(id:string)=>void;money:(cents:number)=>string;nameFor:(id:string)=>string|undefined}

function expenseBranches(items:AssetExpenseItem[],scoped:boolean):Part[]{
 // Keep the model's merchant names and category order. Daily items for the
 // same merchant can have different settlement states, each with its own award.
 return groupExpenseItems(items).flatMap(({item,parts})=>{
   const branches=new Map<string|undefined,Part>()
   for(const part of parts){
     const merchant=scoped?undefined:part.merchant.trim()
     let branch=branches.get(merchant)
     if(!branch){
       branch={label:item.kind,merchant,amount:0,count:0,rows:[]}
       branches.set(merchant,branch)
     }
     branch.amount-=part.cents
     branch.count+=part.count
     for(const l of part.details?.length?part.details:[{...part,day:''}]){
       branch.rows.push({
         date:l.day,name:(l.merchant||item.kind)+(l.count>1?' × '+l.count:''),amount:-l.cents,count:l.count,
         reward:'reward' in l?l.reward:undefined,
         platformReward:'platformReward' in l?l.platformReward:undefined,
         status:l.status==='scheduled'?'计划支出':l.status==='pending'?'待入账':l.status==='posted-review'?'银行已入账 · 待核对':l.status==='refund'?'退款':''
       })
     }
   }
   return [...branches.values()]
 })
}

function OriginButton({card,identity,open,action,toggle,visit}:{
 card:Node['card'];identity?:React.ComponentProps<typeof FlowOriginPicture>['identity'];open?:boolean;action:string;toggle?:()=>void;visit?:()=>void
}){
 const pending=useRef<number>()
 const cancel=()=>window.clearTimeout(pending.current)
 useLayoutEffect(()=>cancel,[])
 const shortcut=isMacDesktop()?'⌘ Return':'Ctrl+Enter'
 const hint=[toggle?'单击'+(open?'收起':'展开'):'仅一个分类',visit?'双击查看'+action+'（'+shortcut+'）':null].filter(Boolean).join('，')
 const face=<><FlowOriginPicture identity={identity} name={card.name}/>
   <span className="nf-caption"><span>{card.name}</span>{toggle&&(open?<ChevronUp/>:<ChevronDown/>)}</span>
 </> 
 if(!toggle&&!visit)return <span className="nf-origin" title={card.name}>{face}</span>
 return <button type="button" className="nf-origin" title={card.name+' · '+hint} aria-expanded={open}
   aria-description={hint} aria-keyshortcuts={visit?'Control+Enter Meta+Enter':undefined}
   onMouseDown={event=>{if(event.detail===2)cancel()}}
   onClick={event=>{
    event.stopPropagation()
    cancel()
    if(!toggle)return
    if(!event.detail)toggle()
    // Keep the target in place until a potential double-click has landed.
    else if(event.detail===1)pending.current=window.setTimeout(toggle,320)
   }}
   onDoubleClick={event=>{
    event.stopPropagation()
    cancel()
    if(!visit||(event.target as Element).closest('.nf-caption svg'))toggle?.()
    else visit()
   }}
   onKeyDown={event=>{
    if(visit&&event.key==='Enter'&&(event.ctrlKey||event.metaKey)){event.preventDefault();cancel();visit()}
   }}>{face}</button>
}

// Keep only the open flag. A settlement may replace the hold while this
// branch is inspected, so the dialog must render the current rows.
function FlowBranch({card,part,income,byTransaction,scoped,hidden,money,onAccount}:{
 key?:string;card:Node['card'];part:Part;income:boolean;byTransaction:boolean;scoped:boolean;hidden:boolean
 money:Props['money'];onAccount:Props['onAccount']
}){
 const C=symbols[part.label]||Receipt
 const [open,show]=useState(false)
 const inspect=scoped?()=>show(true):undefined
 const Label=scoped?'button':'span'
 const row=byTransaction?part.rows[0]:undefined
 const hint=!hidden&&!income?rewardHint(part.rows):undefined
 const partner=!hidden&&!income?platformRewardHint(part.rows):undefined
 const category=<Label type={scoped?'button':undefined} className={'nf-cat'+(row?' nf-transaction':'')} onClick={inspect} title={row?[fmt(row.date),row.name,row.status].filter(Boolean).join(' · '):undefined}>
   {row?<><span>{row.name||part.label}</span><small>{fmt(row.date)||part.label}</small></>:<><C/><span>{part.label}</span><small>{part.count} 笔</small></>}
  </Label>
 return <div className="nf-detail">
  {part.merchant!==undefined&&<bdi className="nf-merchant" translate="no" title={part.merchant||undefined}>{part.merchant||'—'}</bdi>}
  {hint||partner?<div className="nf-topic">{category}
    <Label type={scoped?'button':undefined} className="nf-line-reward" data-reward={hint?.type||'platform'} onClick={inspect}
      aria-label={scoped?[hint?.text,hint?.status,partner?.text].filter(Boolean).join('，')+'，查看明细':undefined}
      title={[hint?.info,partner?.info].filter(Boolean).join('\n')}>
      {hint?.text}{hint?.status&&<small>{hint.status}</small>}
      {partner&&<span className="nf-platform">{partner.text}</span>}
    </Label>
  </div>:category}
  <Label type={scoped?'button':undefined} className="nf-amt" onClick={inspect} title={scoped?'查看相关流水':undefined}>{money(part.amount)}</Label>
  {scoped&&open&&<FlowDetailDialog popup={{part,card,income}} hidden={hidden} money={money} scoped onClose={()=>show(false)} onAccount={onAccount}/>}
 </div>
}

export function IncomeCurves({user,balances,model,hidden,cash,account,filterAccountId,range,onAccount,money:format,nameFor}:Props){
 const [hot,focus]=useState('')
 const [expanded,set]=useState<Record<string,boolean>>({})
 const identities=useMemo(()=>flowIdentities(user,balances,model),[user,balances,model])
 const card=x=>{
  const identity=identities.get(x.accountId)
  const name=identity?.face.alias?identity.name:(x.accountId&&nameFor(x.accountId))||x.brand
  return {id:x.id,name,sourceId:x.accountId,account:filterAccountId||(cash&&account)||x.accountId}
 }
 const incomeRows=cash?cashbackRows(model.incomes,filterAccountId||account)
   :filterAccountId?incomeRowsForAccount(model.incomes,filterAccountId):model.incomes
 const expenseRows=filterAccountId?model.expenses.filter(row=>row.accountId===filterAccountId):model.expenses
 const incomes:Node[]=earnedSources(incomeRows).map(x=>{
  const categories=x.items.map(i=>({
   label:i.kind,amount:i.cents,count:i.details?.length||1,
   rows:i.details?.length?i.details.map(a=>({date:a.day,name:a.description,amount:a.cents})):[{date:'',name:i.kind,amount:i.cents}]
  }))
  return {card:card(x),categories,amount:categories.reduce((v,i)=>v+i.amount,0)}
 }).filter(x=>x.categories.length)
 const scoped=!!filterAccountId
 const expenses:Node[]=expenseRows.map(x=>{
   const categories=expenseBranches(x.items,scoped)
   return {card:card(x),categories,amount:categories.reduce((s,i)=>s+i.amount,0)}
 })
 const groups=(cash?[true]:[true,false]).map(income=>{
   const nodes=income?incomes:expenses
   const total=filterAccountId||cash?nodes.reduce((s,x)=>s+x.amount,0):income?model.incomeTotal:-model.expenseTotal
   const count=filterAccountId||income?nodes.reduce((s,n)=>s+n.categories.reduce((v,c)=>v+c.count,0),0):model.expenseCount
   return {income,nodes,total,count}
 })
 const money=n=>hidden?'••••':(n>0?'+':n<0?'−':'')+format(Math.abs(n))
 const hasCards=groups.some(g=>g.nodes.some(n=>n.card.account))
 const canExpand=groups.some(g=>g.nodes.some(n=>n.categories.length>1))
 const guide=!scoped&&[canExpand?'带箭头的卡片单击展开':null,hasCards?'双击卡图或卡名看流水':null].filter(Boolean).join(' · ')
 const allExpense=expenses.filter(n=>n.categories.length>1)
 const allOpen=allExpense.length>0&&allExpense.every(n=>expanded['nf-out'+n.card.id]??!scoped)
 const net=filterAccountId?groups.reduce((s,g)=>s+g.total,0):model.net
 const stamp=JSON.stringify([expanded,hidden,cash,account,filterAccountId,groups.map(g=>g.nodes.map(n=>[n.card.id,n.card.name,n.amount,n.categories.map(c=>[c.label,c.merchant,c.rows.length,c.rows.some(r=>r.platformReward&&r.platformReward.state!=='excluded')])]))])
 return <>
    <div className={'nf-map'+(cash?' only':'')}>
     <Paths {...{stamp,hot}}/>
     {groups.map(({income,nodes,total,count})=>{
       const title=cash?'消费返现':income?'收入':'支出',Icon=income?ArrowDownLeft:ArrowUpRight,tone=income?'nf-in':'nf-out'
       return <section className={'nf-group '+tone} key={tone} data-tone={tone}>
        <div className="nf-head"><h3><Icon/>{title}</h3><small>{count} 笔</small><i/>
          {income&&guide&&<small className="nf-guide">{guide}</small>}
          {!income&&allExpense.length>0&&<button onClick={()=>set(prev=>({...prev,...Object.fromEntries(allExpense.map(n=>['nf-out'+n.card.id,!allOpen]))}))}>{allOpen?'收起分类':'展开分类'}{allOpen?<ChevronUp/>:<ChevronDown/>}</button>}
          
        </div>
        <div className="nf-list">
        {!count&&<div className="nf-empty">本期暂无{title}</div>}
        {nodes.map(({card,categories,amount})=>{
         const merchants=!income&&!scoped
         const id=tone+card.id,grouped=categories.length>1,unfold=expanded[id]??(income&&grouped||merchants)
         const labels=[...new Set(categories.map(k=>k.label))]
         const summary={label:labels.slice(0,2).join(' · ')+(labels.length>2?'等':''),amount,rows:categories.flatMap(c=>c.rows),count:categories.reduce((s,c)=>s+c.count,0)}
         const byTransaction=scoped&&unfold&&!grouped
         const list:Part[]=byTransaction?categories.flatMap(c=>c.rows.map(row=>({label:c.label,amount:row.amount,count:row.count??1,rows:[row]})))
           :unfold?categories:[summary]
         const toggle=grouped||scoped?()=>set(prev=>({...prev,[id]:!unfold})):undefined
         const accountId=card.account
         const visit=accountId?()=>onAccount(accountId):undefined
         return <div className={'nf-node'+(merchants&&unfold?' nf-merchants':'')+(hot===id?' over':'')} key={id} data-node={id} onPointerEnter={()=>focus(id)} onPointerLeave={()=>focus('')} onFocus={()=>focus(id)} onBlur={()=>focus('')}>
           <OriginButton card={card} identity={identities.get(card.sourceId)} open={toggle?unfold:undefined} toggle={toggle} visit={visit}
             action={card.account&&!filterAccountId?'单卡流向':'交易明细'}/>
           <div className="nf-parts">
           {list.map((part,index)=><FlowBranch
             key={byTransaction?JSON.stringify([index,part.rows[0].date,part.rows[0].name]):JSON.stringify([part.label,part.merchant])}
             {...{card,part,income,byTransaction,scoped,hidden,money,onAccount}}/>)}
           </div>
         </div>
        })}
        </div>
        <div className="nf-sum"><span>{range}{title}</span><b>{money(total)}</b></div>
       </section>
     })}
     {!cash&&<div className={'nf-net '+(net<0?'nf-out':'nf-in')}><span>{range}结余</span><b>{hidden?'••••':format(net)}</b></div>}
    </div>
   
 {!filterAccountId&&model.possibleOverlapCount>0&&<p className="nf-warning">有 {model.possibleOverlapCount} 项收入可能重复，暂计一笔，请在税表管理中心核对。</p>}
 {!filterAccountId&&model.excludedCurrencyCount>0&&<p>另有 {model.excludedCurrencyCount} 条其他币种记录。</p>}
 </>
}
