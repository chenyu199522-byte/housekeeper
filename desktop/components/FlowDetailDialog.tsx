import React,{useMemo,useState} from 'react'
import {ArrowRight,ArrowDownLeft,ArrowUpRight,CalendarClock,Search} from 'lucide-react'
import {Modal} from './ub/UI'
import {platformRewardText,rewardHint,type FlowPlatformReward,type PurchaseReward} from '../services/flowPurchaseReward'
import './flow-details.css'

export type FlowLine={date:string;name:string;amount:number;status?:string;reward?:PurchaseReward;platformReward?:FlowPlatformReward;count?:number}
type Popup={card:{name:string;account?:string};part:{label:string;amount:number;count:number;rows:FlowLine[]};income:boolean}
type Props={popup:Popup;hidden:boolean;money:(n:number)=>string;scoped:boolean;onClose:()=>void;onAccount:(id:string)=>void}
const dateLabel=(date:string)=>date.replaceAll('-','/')

export function FlowRecords({rows,money,search=false,children,hidden=false}:{
 rows:FlowLine[];money:(n:number)=>string;search?:boolean;children?:React.ReactNode;hidden?:boolean
}){
 const [term,setTerm]=useState('')
 const [limit,more]=useState(60)
 const records=useMemo(()=>{
  const q=term.trim().toLowerCase()
  return rows.filter(r=>!q||[r.name,r.date,dateLabel(r.date),r.status].join(' ').toLowerCase().includes(q))
    .sort((a,b)=>b.date.localeCompare(a.date))
 },[rows,term])
 return <>
   {(search||rows.length>7)&&<div className="fd-choices">
    {children}
    <label><Search size={15}/><input type="search" aria-label="搜索交易或日期" placeholder="搜索交易或日期" value={term}
      onChange={e=>{setTerm(e.target.value);more(60)}}/></label>
    {search&&<small aria-live="polite">{records.length} 条</small>}
   </div>}
   <div className="fd-list" role="list" aria-label="交易记录">
     {records.slice(0,limit).map((r,i)=>{
       const hint=hidden?undefined:rewardHint([r])
       const title=r.status==='计划支出'?r.name.replace(/\s+计划支出$/,'').trim()||r.name:r.name
       return <div role="listitem" className="fd-row" key={i}>
       <time dateTime={r.date||undefined}>{dateLabel(r.date)||'日期待补'}</time>
       <div className="fd-merchant"><strong>{title||'未命名交易'}</strong>
        {r.status&&<small data-planned={r.status==='计划支出'} data-settlement={r.reward?.settlement}>{r.status==='计划支出'&&<CalendarClock size={12}/>}{r.status}</small>}
       </div>
       <b data-positive={r.amount>0}>{money(r.amount)}
        {hint&&<span className="nf-reward" data-reward={hint.type} title={hint.info}>{hint.text}</span>}
       </b>
       {!hidden&&r.platformReward&&<div className="fd-platform">
         <span>{platformRewardText(r.platformReward)}</span>{r.platformReward.note}
       </div>}
     </div>})}
     {!records.length&&<p role="status">没有匹配的交易</p>}
     {records.length>limit&&<button type="button" className="ub-button" onClick={()=>more(limit+60)}>加载更多</button>}
   </div>
 </>
}

export function FlowDetailDialog({popup:{card,part,income},hidden,money,scoped,onClose,onAccount}:Props){
 const Icon=income?ArrowDownLeft:ArrowUpRight
 const fmt=(n:number)=>hidden?'••••':money(n)
 const planned=part.rows.filter(r=>r.status==='计划支出')
 const mixed=planned.length>0&&planned.length<part.rows.length
 const records=mixed?part.rows.map(r=>({...r,status:r.status||'已入账'})):part.rows
 return <Modal title={part.label} onClose={onClose}>
   <div className="fd-content" data-income={income}>
     <header className="fd-summary">
       <span className="fd-icon"><Icon size={20}/></span>
       <div><strong>{card.name}</strong><small>{part.count} 笔{mixed?' · 含计划支出':''}</small></div>
       <b>{fmt(part.amount)}</b>
     </header>
     <FlowRecords money={fmt} rows={records} hidden={hidden}/>
     {!hidden&&records.some(r=>r.platformReward)&&<p className="fd-hint">核对平台奖励请前往「积分与里程 → 平台奖励」。</p>}
     {!hidden&&records.some(r=>r.reward?.type==='charging')&&<p className="fd-hint">
       {records.some(r=>r.reward?.type==='charging'&&!r.reward.percent)
        ?'在卡夹点「编辑这张卡」，选择充电返现比例。'
        :'按卡片资料中的充电比例展示。油电返现共用每月上限，以实际到账为准。'}
     </p>}
     {card.account&&<footer><button type="button" onClick={()=>{onClose();onAccount(card.account!)}}>
      {scoped?'查看交易明细':'查看单卡流向'}<ArrowRight size={15}/>
     </button></footer>}
   </div>
 </Modal>
}
