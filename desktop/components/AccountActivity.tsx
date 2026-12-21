import React,{useState} from 'react'
import type {AssetCard} from '../services/assetOverview'
import {syncTitle} from './asset-metal/Face'
import {FlowRecords} from './FlowDetailDialog'
import {Modal} from './ub/UI'

type Props={
 card:AssetCard; start:string;end:string; cashback:boolean; money:(n:number)=>string;hidden:boolean
 children:(open:()=>void)=>React.ReactNode
}

// Keep posted transfers searchable without including them in the chart totals.
export function AccountActivity(props:Props){
 const [opened,show]=useState(false)
 return <>
   {props.children(()=>show(true))}
   {opened&&!props.hidden&&<Transactions {...props} close={()=>show(false)}/>}
 </>
}
function Transactions({card,start,end,cashback,money,close}:Props&{close:()=>void}){
 const [allDates,setAllDates]=useState(false)
 const [kind,filter]=useState(cashback?'返现':'全部')
 const fmt=(n?:number|null)=>n==null?'待补':money(n)
 const totals:[string,number|null|undefined][]=card.credit?
   [['当前欠款',card.amounts.debtCents],['可用额度',card.amounts.availableCents],['账单剩余应还',card.due]]:
   [['当前余额',card.amounts.balanceCents],['可用金额',card.amounts.availableCents],['待处理',card.pending]]
 const list=card.movements.filter(m=>(allDates||m.date>=start&&m.date<=end)&&
   (kind==='全部'||(m.transfer?kind==='转账':kind==='收入'?m.cents>0:kind==='支出'?m.cents<0:kind==='返现'&&m.cashback)))
   .map(m=>({name:m.title,date:m.date,amount:m.cents,status:m.cashback?'返现':undefined}))
 return <Modal title={card.name+' · 交易明细'} onClose={close}>
  <div className="fd-content">
   <header className="fd-context"><span>{syncTitle(card.sync)}</span>{card.credit&&<span>{card.date} {card.billNote}</span>}</header>
   <dl className="fd-balances">{totals.map(([label,value])=><div key={label}><dt>{label}</dt><dd>{fmt(value)}</dd></div>)}</dl>
   <FlowRecords rows={list} search money={n=>(n>0?'+':n<0?'−':'')+money(Math.abs(n))}>
    <select aria-label="交易日期范围" value={allDates?'all':'range'} onChange={e=>setAllDates(e.target.value==='all')}>
     <option value="range">{start===end?start:start+' 至 '+end}</option><option value="all">全部日期</option>
    </select>
    <select aria-label="交易类型" value={kind} onChange={e=>filter(e.target.value)}>
     {['全部','收入','支出','返现','转账'].map(k=><option key={k}>{k}</option>)}
    </select>
   </FlowRecords>
   <p className="fd-note">仅列已入账记录。账户间转账不计入收支，未扣款的计划支出仅在流向图显示。</p>
  </div>
 </Modal>
}