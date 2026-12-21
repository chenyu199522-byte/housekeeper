import React from 'react'
import {CalendarDays,CheckCircle2,ChevronRight,Clock3,Ticket} from 'lucide-react'
import type {Certificate} from '../services/rewardAssets'
import {daysBetween,isISO} from '../services/bank-rewards/dateOnly'
import './hotel-voucher.css'

// A single scalable engraving. No remote artwork or hotel-specific rules.
function HotelSkyline(){
 return <svg aria-hidden="true" className="ah-hotel-sky" viewBox="0 0 106 88" fill="none" stroke="currentColor" strokeWidth=".85" strokeLinejoin="round">
   <path opacity=".32" d="M4 88a55 55 0 0 1 110 0M12 88a47 47 0 0 1 94 0M19 88a40 40 0 0 1 80 0"/>
   <path fill="currentColor" stroke="none" d="M31 11a8 8 0 1 0 10 10A9 9 0 0 1 31 11M84 9l.8 3.2L88 13l-3.2.8L84 17l-.8-3.2L80 13l3.2-.8zM15 32l.7 2.3L18 35l-2.3.7L15 38l-.7-2.3L12 35l2.3-.7z"/>
   <path strokeLinecap="round" d="M46 29h6m46-4h-8m-2 0h-4M17 45h-7m26-15h-3M45 9h1m26 8h1m20 24h1"/>
   <g fill="var(--hotel-ink)">
     <path d="M48 88V33h4v-5h4v-5l5-5 5 5v5h4v5h4v55M61 18V7m0 1 8 2-8 2"/>
     <path d="M24 88V54h24v34M74 88V54h23v34M21 54l6-6h21v6zM74 48h20l6 6H74zM32 48v-4h10v4m39 0v-4h9v4"/>
     <path d="M45 33h32v3H45zM53 88V76a8 8 0 0 1 16 0v12M57 88v-9a4 4 0 0 1 8 0v9M52 28h18M24 70h24m26 0h23M24 73h24m26 0h23"/>
     <path d="M2 88h104M9 88v-6a5 5 0 0 1 8-4v-6a4 4 0 0 1 8 0v5a6 6 0 0 1 8 6v5M88 88v-6a5 5 0 0 1 6-5v-5a4 4 0 0 1 8 0v6a6 6 0 0 1 6 3"/>
   </g>
   <path strokeWidth="2.4" strokeDasharray="4 4" d="M54 40v24m7-24v24m7-24v24M30 58v11m6-11v11m6-11v11m38-11v11m6-11v11m6-11v11M36 77v8m6-8v8m38-8v8m6-8v8"/>
   <path opacity=".65" d="M50 66h22M20 88v-9m78 9V76"/>
 </svg>
}

interface Props {
 key?: string
 voucher: Certificate
 today: string
 busy: boolean
 onOpen: () => void
 onToggle: () => void
}
export default function HotelVoucher({voucher:v,today,busy,onOpen,onToggle}:Props){
 const valid=isISO(today)&&isISO(v.expires)
 const days=valid?daysBetween(today,v.expires):null
 const state=v.used?'used':days==null?'unknown':days<0?'expired':days<=7?'soon':'live'
 const status=v.used?'已使用':days==null?'日期待核对':days<0?'已过期':days===0?'今天到期':'剩 '+days+' 天'
 const Icon=v.used?CheckCircle2:state==='live'?Ticket:Clock3
 const [first,...rest]=v.name.split(' · ')
 const detail=rest.join(' · ')
 const shade=/万豪|bonvoy|marriott/i.test(v.name)?'rose':/凯悦|hyatt/i.test(v.name)?'jade':'blue'
 const action=v.used?'撤销使用':'标记使用'
 const when=v.used||v.expires
 const dateLabel=isISO(when)?when.replaceAll('-','/')+(v.used?' 使用':' 到期'):'日期待核对'
 return <article className="ah-ticket" data-state={state} data-shade={shade}>
   <button type="button" className="ah-ticket-view" onClick={onOpen} title={v.name} aria-label={[v.name,status,dateLabel,'查看详情'].join('，')}>
     <HotelSkyline/>
     <span className="ah-ticket-state"><Icon aria-hidden="true"/>{status}</span>
     <span className="ah-ticket-title">
       <b>{detail?first:v.name}</b>
       {detail&&<span>{detail}</span>}
     </span>
   </button>
   <div className="ah-ticket-stub">
     <time dateTime={when}><CalendarDays aria-hidden="true"/>{dateLabel}</time>
     {v.used||state==='live'||state==='soon'
       ?<button type="button" disabled={busy} onClick={onToggle} title={v.name+' · '+action}>{action}</button>
       :<span>详情<ChevronRight aria-hidden="true"/></span>}
   </div>
 </article>
}
