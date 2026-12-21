import type {User} from '../types'
import {cardFlowStateOf,flowNodes,profileNodeId} from './cardFlowModel'
import {isUberTier,profileOf,uberChargeRates,walletProduct} from './walletBenefits'
import type {FlowPoints} from './assetFlowPoints'
import type {UberAward} from './uberPartners'

// Only hints for the diagram. No cash movement or reward-book entry is created.
export type PurchaseReward = (
  | {type:'points';program:FlowPoints['program'];units:number;multiplier?:number;excludedCents?:number}
  | {type:'charging';percent?:number}
  | {type:'dailyCash';percent:number}
) & {settlement?:'pending'|'posted-review'; projectedCents?:number}

export function purchaseRates(user:User){
 const byCard=new Map<string,{percent?:number;opened?:string;apple?:boolean}>()
 if((user.currency||'USD')!=='USD')return byCard
 const state=cardFlowStateOf(user)
 for(const node of flowNodes(user,state)){
   const id=node.accountId
   if(!id||node.id!==profileNodeId(id)||node.inLibrary===false||state.libraryDeletedIds?.includes(node.id)||
      state.archivedNodes?.some(a=>a.id===node.id))continue
   const accounts=user.financeAccounts?.filter(a=>a.id===id)
   if(accounts?.length!==1||accounts[0].deleted)continue
   const profile=profileOf(user,node.id)
   const product=walletProduct(node,profile)?.key
   if(product==='apple' && accounts[0].accountType==='credit'){
     byCard.set(id,{apple:true,opened:profile?.opened||accounts[0].openingDate})
     continue
   }
   if(product!=='uber'||accounts[0].accountType!=='debit')continue
   const tier=profile?.uberTier
   const percent=isUberTier(tier)?uberChargeRates[tier]:undefined
   byCard.set(id,{percent,opened:profile?.opened})
 }
 return byCard
}

export function purchaseRate(rates:ReturnType<typeof purchaseRates>,id:string|undefined,day:string,category:string,kind:string,merchant:string):PurchaseReward|undefined {
 const card=id&&rates.get(id)
 if(!card||!day||day<(card.opened||''))return
 if(card.apple) {
   // Exact direct merchants only. Apple Pay, Apple Cash and device descriptions
   // alone do not establish a purchase directly from Apple.
   if(/^(?:apple store|apple\.com(?:\/bill)?|app store|apple music|apple tv\+?)$/i.test(merchant.trim()) &&
      !/退款|转账|还款|提现|年费|手续费|refund|transfer|payment|fee/i.test(kind))return {type:'dailyCash',percent:3}
   return
 }
 if(category!=='energy-electric'&&!/^(充电|电动车充电|电动汽车充电|超级充电|EV charging|electric vehicle charging|charging)$/i.test(kind.trim()))return
 return {type:'charging',percent:card.percent}
}

export type RewardHint={type:PurchaseReward['type'];text:string;info:string;status?:string}
// A payment card and a loyalty programme are separate. Retain only the
// display fields, never the linked transaction or the membership account.
export type FlowPlatformReward=Pick<UberAward,'platform'|'partner'|'label'|'unit'|'state'|'amount'|'note'>
export function platformRewardText(r:FlowPlatformReward){
 if(r.state==='pending')return r.label+'待入账'
 if(r.state==='excluded')return r.label+'不计奖'
 if(r.state==='check'||r.amount==null||!Number.isFinite(r.amount))return r.label+'待核'
 return (r.state==='credited'?'已到账 ':'约 ')+r.amount.toLocaleString('en-US')+' '+r.label+r.unit
}

export function platformRewardHint(lines:readonly {platformReward?:FlowPlatformReward}[]){
 const rewards=lines.flatMap(l=>l.platformReward&&l.platformReward.state!=='excluded'?[l.platformReward]:[])
 const first=rewards[0]
 if(!first)return
 const groups=new Map<string,FlowPlatformReward>()
 for(const item of rewards){
   const key=JSON.stringify([item.platform,item.partner,item.label,item.unit,item.state])
   const group=groups.get(key)
   if(!group)groups.set(key,{...item})
   else group.amount=group.amount==null||item.amount==null?undefined:group.amount+item.amount
 }
 const labels=Array.from(groups.values(),platformRewardText)
 // Do not add points to miles or confirmed rewards to estimates.
 const partners=new Set(rewards.map(r=>JSON.stringify([r.platform,r.partner,r.label,r.unit])))
 const text=labels.length===1?labels[0]:partners.size>1?partners.size+' 项平台奖励'
   :rewards.some(r=>r.state==='check')?first.label+'含待核'
   :rewards.some(r=>r.state==='pending')?first.label+'含待入账':first.label+'部分到账'
 return {text,info:[labels.join('，'),rewards.length===1?first.note:'','积分与里程 → 平台奖励'].filter(Boolean).join(' · ')}
}
type WithReward={reward?:PurchaseReward}
// Collapse identical rates only. Aggregate hundredths of points before rounding.
export function rewardHint(lines:readonly WithReward[]):RewardHint|undefined {
 const rated=lines.flatMap(l=>l.reward?[l.reward]:[])
 const first=rated[0]
 if(!first)return
 const partial=rated.length!==lines.length
 const pending=rated.filter(r=>r.settlement==='pending')
 const review=rated.filter(r=>r.settlement==='posted-review')
 const status=pending.length?(pending.length===rated.length?'待入账':'含待入账')
   :review.length?(review.length===rated.length?'待核对':'含待核对'):undefined
 if(first.type!=='points'){
   if(!rated.every(r=>r.type===first.type&&r.percent===first.percent))return
   const percent=first.percent
   if(!percent)return {type:first.type,text:'待选返现比例',status,info:'在卡夹编辑这张卡，选择充电返现比例。'}
   const amount=[...pending,...review].reduce((sum,r)=>sum+(r.projectedCents??0),0)
   const preview=status?'未计入的返现按比例预估 $'+(amount/100).toFixed(2)+'。':''
   const note=first.type==='charging'?'油电返现共用每月上限，实际返现以到账为准。':'Apple 直营消费的预计 Daily Cash，以实际到账为准。'
   return {type:first.type,text:(partial?'部分 ':'')+'返现 '+percent+'%',status,info:preview+note}
 }
 let units=0,excluded=0,rate=first.multiplier
 for(const r of rated){
   if(r.type!=='points'||r.program!==first.program)return
   units+=r.units
   excluded+=r.excludedCents??0
   if(rate!==r.multiplier)rate=undefined
 }
 const estimate=Math.sign(units)*Math.round(Math.abs(units)/100)||0
 const label=estimate.toLocaleString('en-US')+' '+first.program
 const prefix=partial?'部分 ':rate?rate+'× · ':''
 const breakdown=(rows:PurchaseReward[],name:string)=>{
   const total=rows.reduce((sum,r)=>r.type==='points'?sum+r.units:sum,0)
   return rows.length?name+' '+(total/100).toLocaleString('en-US')+' '+first.program:''
 }
 const preview=status?[breakdown(pending,'待入账'),breakdown(review,'待核对')].filter(Boolean).join('，')+'，暂不计入积分余额。':''
 const credit=excluded?'已排除不计分的抵扣金额 $'+(excluded/100).toFixed(2)+'。':''
 return {type:'points',text:prefix+'约 '+label,status,
   info:credit+(partial?'仅含可按规则估算的交易。':rate?'每消费 1 美元预估 '+rate+' '+first.program+'。':'按各笔适用的倍率估算。')+'预计 '+label+'，以实际入账为准。'+preview}
}
