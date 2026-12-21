import type {User,Transaction} from '../types'
import {accountCardDisplayName,cardFlowStateOf,flowNodes,profileNodeId} from './cardFlowModel'
import {bankSpendingPreview,type BankSpendingRow} from './financeBankSpending'
import {splitPosting} from './assetFlow'
import {estimateFlowPoints} from './assetFlowPoints'
import {validDate} from './localDate'
import {uberPartnerLookup,type PartnerBook} from './uberPartners'

export type Opening={amount:number;date:string}
export type Correction={date:string;delta:number;balance:number}
export type Target={start:string;deadline:string;goalCents:number;priorCents:number;reward:string;received?:boolean}
export type AccountReward={
 accountId:string;label?:string;unit:string;opening?:Opening;target?:Target
 pinned?:boolean;group?:'bank'|'air'|'hotel';program?:string;title?:string
 calibrations?:Opening[];corrections?:Correction[]
}
export type Adjustment={
 id:string;accountId:string;date:string;amount:number;note:string
 kind?:'spend'|'extra';estimated?:boolean
}
export type Certificate={id:string;name:string;expires:string;used?:string}
export type RewardBook={accounts:AccountReward[];changes:Adjustment[];vouchers:Certificate[];partners?:PartnerBook}
export type RewardEvent={
 id:string;date:string;kind:'spend'|'extra'|'redeem'|'calibrate';name:string;note:string
 amount:number;estimated:boolean;entryId?:string
}
export type RewardRow={
 accountId:string;name:string;unit:string;balance:number;known:boolean;added:number;estimated:number
 auto?:string;manual:boolean;target?:Target;welcome?:Target&{spentCents:number;remainingCents:number}
 spentCents:number;adjusted:number;redeemed:number;periodEstimate:number;opening?:Opening
 manualSpend:number;offerEstimate:number;offerCredited:number;events:RewardEvent[]
}
export function rewardBook(u:User):RewardBook {
 const b=u.rewardAssets
 return {...(b?.partners?{partners:b.partners}:{}),accounts:Array.isArray(b?.accounts)?b.accounts:[],changes:Array.isArray(b?.changes)?b.changes:[],vouchers:Array.isArray(b?.vouchers)?b.vouchers:[]}
}
export function formatReward(n:number,unit:string){
 const money=unit==='USD'
 return (n<0?'−':'')+(money?'$':'')+Math.abs(n).toLocaleString('en-US',{minimumFractionDigits:money?2:0,maximumFractionDigits:2})+(money?'':unit?' '+unit:'')
}
const round=(n:number)=>Math.sign(n)*Math.round(Math.abs(n))||0
const value=(n:number)=>round(n*100)/100

// Keep the individual posted awards precise. Round their combined value only once,
// leaving manual entries, offers and redemptions in the units actually recorded.
export function rewardTotals(events:readonly RewardEvent[]){
 let spendUnits=0,manualSpend=0,adjusted=0,redeemed=0,offerEstimate=0,offerCredited=0
 for(const e of events){
   if(e.kind==='redeem')redeemed=value(redeemed-e.amount)
   else if(e.kind==='spend'){
     if(e.entryId!=null)manualSpend=value(manualSpend+e.amount)
     else spendUnits+=round(e.amount*100)
   }else if(e.kind==='extra'){
     if(e.entryId!=null)adjusted=value(adjusted+e.amount)
     else if(e.estimated)offerEstimate+=e.amount
     else offerCredited+=e.amount
   }
 }
 const periodEstimate=round(spendUnits/100)
 return {periodEstimate,manualSpend,adjusted,redeemed,offerEstimate,offerCredited,
   added:value(periodEstimate+manualSpend+adjusted+offerEstimate+offerCredited)}
}

/** A starting balance is the balance BEFORE the opening day's postings.
 * Never materialize computed estimates into either ledger. This keeps edits,
 * reclassification, splitting, corrections and linked refunds idempotent. */
export function rewardRows(user:User,transactions:Transaction[],start:string,end:string,today:string,
 bank?:readonly BankSpendingRow[]):RewardRow[]{
 const book=rewardBook(user),flow=cardFlowStateOf(user)
 const through=end<today?end:today
 const inPeriod=(date:string)=>date>=start&&date<=through
 const spending=bank??bankSpendingPreview(user,transactions)
 const points=estimateFlowPoints(user,transactions,spending,today,splitPosting)
 const cards=new Map((user.financeAccounts??[]).map(a=>[a.id,a]))
 const options=new Map(book.accounts.map(a=>[a.accountId,a]))
 const rows=new Map<string,RewardRow>()
 function add(id:string,name:string,manual=false){
   const a=options.get(id),auto=points.program(id)
   const unit=a?.unit||auto||''
   const opening=a?.opening
   const events:RewardEvent[]=[]
   // History is display-only. Only the active opening supplies a balance.
   const history=Array.isArray(a?.calibrations)?a.calibrations:[]
   for(const [i,s] of [...history,...(opening?[opening]:[])].entries()){
     if(!validDate(s?.date)||!inPeriod(s.date)||!Number.isFinite(s.amount))continue
     events.push({id:'opening:'+JSON.stringify([id,i]),date:s.date,kind:'calibrate',name:'期初余额',
       note:i<history.length?'历史期初快照':'当日流水前的余额',amount:s.amount,estimated:false})
   }
   rows.set(id,{accountId:id,name,unit,auto:unit===auto?auto:undefined,manual,known:!!opening,opening,target:a?.target,
     added:0,estimated:0,balance:opening?.amount??0,spentCents:0,adjusted:0,redeemed:0,periodEstimate:0,
     manualSpend:0,offerEstimate:0,offerCredited:0,events})
 }
 for(const n of flowNodes(user,flow)){
   const card=n.accountId&&cards.get(n.accountId)
   if(!card||n.id!==profileNodeId(card.id)||n.inLibrary===false||flow.libraryDeletedIds?.includes(n.id)||flow.archivedNodes?.some(a=>a.id===n.id))continue
   add(card.id,accountCardDisplayName(card,n.name))
 }
 for(const a of book.accounts)if(a.label&&a.accountId.startsWith('program:')&&!cards.has(a.accountId))add(a.accountId,a.label,true)
 const initial=new Map<string,number>()
 const seen=new Set<string>(),dupes=new Set<string>()
 for(const t of transactions)if(t.userId===user.id){if(seen.has(t.id))dupes.add(t.id);seen.add(t.id)}
 function apply(id:string|undefined,date:string,cents:number,posting?:{
   id:string;name:string;amountCents:number;award:ReturnType<typeof points.award>
 }){
   if(!id||!validDate(date)||date>today)return
   const row=rows.get(id)
   if(!row)return
   if(row.auto&&posting?.award?.units){
     const {units,multiplier}=posting.award
     if(!row.opening||date>=row.opening.date)initial.set(id,(initial.get(id)||0)+units)
     if(inPeriod(date)){
       const amount=formatReward(Math.abs(posting.amountCents)/100,'USD')
       // Preserve hundredths here; period totals round after aggregation.
       row.events.push({id:posting.id,date,kind:'spend',name:posting.name,estimated:true,amount:units/100,
         note:units<0?'关联退款冲回 · '+amount:amount+(multiplier?' × '+multiplier:' · 分段倍率')})
     }
   }
   const target=row.target
   if(target&&date>=target.start&&date<=target.deadline&&Number.isSafeInteger(cents))row.spentCents+=cents
 }
 const eligible=new Map<string,{transactionId:string;accountId:string;date:string;cents:number}>()
 const seenSources=new Set<string>(),conflicts=new Set<string>()
 for(const t of transactions)if(t.userId===user.id&&t.type==='expense'){
   splitPosting(t,(_cents,_id,_date,_merchant,line)=>{
     const key=line?.key??t.sourceId
     if(key){if(seenSources.has(key))conflicts.add(key);seenSources.add(key)}
   })
 }
 for(const t of transactions){
   if(t.userId!==user.id||t.type!=='expense'||t.date.slice(0,10)>today||dupes.has(t.id)||t.sourceType==='bank_reward'||t.sourceId?.startsWith('bank-payout-fee:'))continue
   splitPosting(t,(cents,id,date,merchant,line)=>{
     const ok=!/还款|转账|手续费|提现|年费|现金预借|礼品卡|退款|\b(?:gift card|cash advance|annual fee|balance transfer|payment received|refund|reversal)\b/i.test([t.category,t.description,merchant].join(' '))
     const key=line?.key??t.sourceId
     if(key&&conflicts.has(key))return
     if(key&&ok&&id&&cents>0)eligible.set(key,{transactionId:t.id,accountId:id,date,cents})
     apply(id,date,ok?cents:0,{id:'spend:'+JSON.stringify([t.id,line?.key]),name:merchant||t.description||t.category||'刷卡消费',
       amountCents:cents,award:points.award(line??t)})
   })
 }
 // A refund must refer to the same purchase, on the same card. A refund
 // for a purchase outside the welcome period cannot reduce its progress.
 const returns=new Map<string,BankSpendingRow[]>(),returned=new Set<string>(),duplicates=new Set<string>()
 for(const r of spending)if(r.userId===user.id&&r.bankSpendingStatus==='refund'&&r.refundFor&&r.sourceId&&r.date<=today){
   const key=r.refundFor.sourceKey,source=eligible.get(key)
   apply(r.assetAccountId,r.date.slice(0,10),0,{id:'refund:'+r.sourceId,name:r.description||'关联退款',
     amountCents:Math.round(r.amount*100),award:points.award(r)})
   if(!source||r.refundFor.transactionId!==source.transactionId||source.accountId!==r.assetAccountId||
      source.date>r.date||!validDate(r.date)||r.amount>=0||!Number.isSafeInteger(Math.round(r.amount*100)))continue
   const aim=rows.get(source.accountId)?.target
   if(!aim||source.date<aim.start||source.date>aim.deadline)continue
   if(returned.has(r.sourceId))duplicates.add(r.sourceId)
   returned.add(r.sourceId)
   const group=returns.get(key)??[]
   group.push(r);returns.set(key,group)
 }
 for(const [key,group] of returns){
   const sum=group.reduce((n,r)=>n-Math.round(r.amount*100),0)
   if(sum>eligible.get(key)!.cents||group.some(r=>duplicates.has(r.sourceId!)))continue
   for(const r of group)apply(r.assetAccountId,r.date,Math.round(r.amount*100))
 }
 for(const x of book.changes){
   const r=rows.get(x.accountId)
   if(!r||!validDate(x.date)||x.date>today||!Number.isFinite(x.amount))continue
   const kind=x.amount<0?'redeem':x.kind==='spend'?'spend':'extra'
   const estimated=kind!=='redeem'&&x.estimated===true
   if(!r.opening||x.date>=r.opening.date){
     r.balance=value(r.balance+x.amount)
     if(estimated)r.estimated=value(r.estimated+x.amount)
   }
   if(inPeriod(x.date)){
     r.events.push({id:'manual:'+JSON.stringify([r.accountId,x.id]),entryId:x.id,date:x.date,kind,
       name:kind==='redeem'?'兑换扣减':kind==='spend'?'消费补录':'手动补录',note:x.note,amount:x.amount,estimated})
   }
 }
 // A platform award changes the member balance only. Its original expense
 // and any card points are left intact. A verified amount replaces the quote.
 if(book.partners)for(const a of uberPartnerLookup(user,transactions,spending,today).list){
   const target=rows.get(a.accountId)
   if(!target||target.unit!==a.unit||!a.amount||!['credited','estimate'].includes(a.state))continue
   const estimated=a.state==='estimate'
   if(!target.opening||a.date>=target.opening.date){
     target.balance=value(target.balance+a.amount)
     if(estimated)target.estimated=value(target.estimated+a.amount)
   }
   if(inPeriod(a.date))target.events.push({id:'partner:'+a.key,date:a.date,kind:'extra',
     name:a.platform+' · '+(estimated?'预计奖励':'奖励到账'),note:a.note,estimated,amount:a.amount})
 }
 for(const r of rows.values()){
   let projected=round((initial.get(r.accountId)??0)/100)
   if(r.auto)for(const offer of points.offers(r.accountId)){
     if(!r.opening||offer.date>=r.opening.date){
       if(offer.estimated)projected+=offer.points
       else r.balance=value(r.balance+offer.points)
     }
     if(inPeriod(offer.date)){
       r.events.push({id:'offer:'+offer.id,date:offer.date,kind:'extra',name:offer.name,
         note:offer.estimated?'专属优惠 · 预计额外积分':'专属优惠 · 已核对到账',amount:offer.points,estimated:offer.estimated})
     }
   }
   r.balance=value(r.balance+projected)
   r.estimated=value(r.estimated+projected)
   Object.assign(r,rewardTotals(r.events))
   // A current-balance correction is a delta, not a new opening or award.
   // Later purchases (even on the same date) still change the live balance.
   const corrections=options.get(r.accountId)?.corrections
   if(Array.isArray(corrections))for(const [i,c] of corrections.entries()){
     if(!validDate(c?.date)||c.date>today||!Number.isFinite(c.delta)||!Number.isFinite(c.balance))continue
     if(!r.opening||c.date>=r.opening.date){
       r.balance=value(r.balance+c.delta)
       r.known=true
     }
     if(inPeriod(c.date))r.events.push({id:'correction:'+JSON.stringify([r.accountId,i]),date:c.date,kind:'calibrate',
       name:'余额校准',note:'校准至当前余额',amount:c.balance,estimated:false})
   }
   // Stable sort: on a shared date show last correction, postings, then opening.
   r.events.reverse().sort((a,b)=>b.date.localeCompare(a.date))
   const t=r.target
   if(t){
     r.spentCents=Math.max(0,t.priorCents+r.spentCents)
     if(!t.received&&r.spentCents<t.goalCents&&today<=t.deadline&&today>=t.start)
       r.welcome={...t,spentCents:r.spentCents,remainingCents:t.goalCents-r.spentCents}
   }
 }
 return [...rows.values()]
}
