import type {User} from '../types'
import type {AssetExpense,AssetIncome} from './assetFlow'
import {earnedSources,earningLabel} from './flowEarnings'
import type {RewardRow} from './rewardAssets'
import {offerUses} from './offerUsage'
import {profileNodeId} from './cardFlowModel'

interface Activity {tags:Set<string>;income:number;expense:number;transfer:number;cashback:number;earnings:{label:string;cents:number}[]}
interface Period {start:string;end:string;today:string}

/** Incomes, expenses and reward events already belong to the chosen period.
 * Card-only records are signals, not additional cash postings. */
export function combinedFlowCards(rows:RewardRow[],model:{incomes:AssetIncome[];expenses:AssetExpense[]},
 user:User,{start,end,today}:Period){
 const activity=new Map<string,Activity>()
 const inPeriod=(day?:string)=>!!day&&day>=start&&day<=end&&day<=today
 function mark(id:string,tag:string){
   const data:Activity=activity.get(id)??{tags:new Set<string>(),income:0,expense:0,transfer:0,cashback:0,earnings:[]}
   data.tags.add(tag)
   activity.set(id,data)
   return data
 }
 for(const group of earnedSources(model.incomes)){
   if(!group.accountId)continue
   for(const row of group.items){
     const label=earningLabel(row.kind)
     const item=mark(group.accountId,label==='返现'?'返现到账':'收入')
     item.income+=row.cents
     if(label==='返现')item.cashback+=row.cents
     item.earnings.push({label,cents:row.cents})
   }
 }
 for(const group of model.expenses){
   if(!group.accountId)continue
   for(const part of group.items){
     if(part.status==='scheduled')continue
     mark(group.accountId,part.cents<0?'退款':'消费').expense+=part.cents-(part.amountsByStatus?.scheduled??0)
   }
 }
 for(const tx of user.financeAccountTransfers??[]){
   if(inPeriod(tx.fromDate??tx.date))mark(tx.fromAccountId,'转出').transfer-=tx.amountCents
   if(inPeriod(tx.toDate??tx.date))mark(tx.toAccountId,'转入').transfer+=tx.amountCents
 }
 const profiles=new Map((user.cardFlow?.walletProfiles??[]).map(p=>[p.nodeId,p]))
 const cards=[...new Map(rows.map(r=>[r.accountId,r])).values()]
 for(const row of cards){
   const id=row.accountId
   const profile=profiles.get(profileNodeId(id))
   if(profile?.usage?.some(u=>inPeriod(u.date)&&(u.used||u.amountCents)))mark(id,'福利')
   if(profile?.offers?.some(o=>offerUses(o).some(u=>inPeriod(u.usedOn)||inPeriod(u.receivedOn))))mark(id,'专属优惠')
   if(row.events.some(e=>e.kind!=='calibrate'||!e.id.startsWith('opening:'))||row.added||row.redeemed){
     mark(id,row.unit==='USD'?'返现变动':'奖励变动')
   }
 }
 const visible=cards.filter(r=>r.welcome||activity.has(r.accountId))
 // Preserve the caller's pin order among active cards. Inactive pins stay hidden.
 visible.sort((a,b)=>a.welcome&&b.welcome?a.welcome.deadline.localeCompare(b.welcome.deadline):Number(!!b.welcome)-Number(!!a.welcome))
 return {visible,activity,moving:visible.filter(r=>activity.has(r.accountId)).length}
}
