import React from 'react'
import {Building2,Coins,Plane} from 'lucide-react'
import {WalletArt} from './WalletArt'
import type {AccountReward,RewardRow} from '../services/rewardAssets'
import {formatReward} from '../services/rewardAssets'
import {demoRewardFaces} from './demoRewardFaces'
import './reward-visual.css'

const themes:Record<string,[string,string,string,string,string,string?]>={
 'demo-gold':['美国运通','Membership Rewards','美国运通金卡','gold','bank','gold'],
 'demo-travel':['大通银行','Ultimate Rewards','大通蓝宝石优选卡','blue','bank','blue'],
 'demo-spare':['美联航','MileagePlus','美联航探索者卡','air','air','air'],
 hyatt:['凯悦天地','World of Hyatt','凯悦世界信用卡','purple','hotel','hotel'],
 'demo-checking':['Uber Pro Card','Uber Pro Card','优步借记卡','mint','cash','uber'],
 apple:['Apple Card','Daily Cash','苹果信用卡','pink','cash','apple'],
 delta:['达美航空','SkyMiles','达美航空金卡','orange','air','delta'],
 bonvoy:['万豪旅享家','Marriott Bonvoy','万豪旅享家信用卡','green','hotel','marriott'],
 strata:['花旗银行','ThankYou Rewards','花旗臻享卡','cyan','bank','citi'],
 venture:['第一资本','Capital One Miles','第一资本旅行卡','indigo','air','capital']
}
const sample=(r:RewardRow)=>window.katanos?.demoMode&&r.accountId.startsWith('demo-')?themes[r.accountId.replace(/^demo-preview-/,'')]:undefined
export function rewardVisual(row:RewardRow,meta?:AccountReward){
 const preset=sample(row)
 const group=row.unit==='USD'?'cash':meta?.group||preset?.[4]||(/里程|miles/i.test(row.unit)?'air':/hyatt|hilton|marriott|凯悦|万豪|希尔顿/i.test(row.name)?'hotel':'bank')
 const brand=row.auto==='MR'?themes['demo-gold']:row.auto==='UR'?themes['demo-travel']:undefined
 const tone=preset?.[3]||brand?.[3]||(group==='hotel'?'purple':group==='air'?'air':group==='cash'?'mint':row.unit==='TY'?'cyan':'blue')
 return {title:meta?.title||preset?.[0]||brand?.[0]||row.name,program:meta?.program||preset?.[1]||brand?.[1]||({cash:'现金返还',bank:'银行积分',air:'旅行里程',hotel:'酒店积分'}[group]??row.unit),
   card:preset?.[2]||row.name,tone,group}
}
export function RewardFace({row,small,accountType}:{row:RewardRow;small?:boolean;accountType?:'credit'|'debit'}){
 const preset=sample(row)
 const art=preset?.[5]&&demoRewardFaces[preset[5]]
 const Icon=row.unit==='里程'?Plane:row.unit==='积分'?Building2:Coins
 return <span className="rv-face" data-small={small||undefined} aria-hidden="true">
   {art?<img alt="" src={art}/>:row.manual?<Icon/>:<WalletArt name={row.name} small={small} credit={accountType?accountType==='credit':!/uber pro|借记|debit/i.test(row.name)}
    product={row.auto==='MR'?'amex':row.auto==='UR'?'sapphire':undefined}/>}
 </span>
}
export function valueText(n:number,r:RewardRow,signed=false){
 return (signed&&n>0?'+':'')+formatReward(n,r.unit==='USD'?'USD':'')
}
export function RewardBalance({row:r}:{row:RewardRow}){
 return <strong className="rd-balance">{r.known||r.balance?<>{valueText(r.balance,r)}{r.unit!=='USD'&&<small> {r.unit}</small>}</>:'—'}</strong>
}
export function sortRewards(rows:RewardRow[],settings:AccountReward[]){
 const pinned=settings.filter(a=>a.pinned).map(a=>a.accountId)
 const rank=(r:RewardRow)=>{
  if(pinned.includes(r.accountId))return pinned.indexOf(r.accountId)
  const preset=sample(r)
  if(preset)return 20+Object.values(themes).indexOf(preset)
  return r.unit?40:41
 }
 return [...rows].sort((a,b)=>rank(a)-rank(b))
}
