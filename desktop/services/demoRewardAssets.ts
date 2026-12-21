import type {User} from '../types'
import type {RewardBook} from './rewardAssets'

// Display examples live only inside the ephemeral, per-size preview profile.
export function sampleRewardBook(user:User,day:(n:number)=>string){
 const book:RewardBook={accounts:[],changes:[],vouchers:[
  {id:'night1',name:'凯悦 · 标准间免房券',expires:day(26)},
  {id:'night2',name:'万豪 · 35,000 分房券',expires:day(94)},
  {id:'night3',name:'周末双人房券',expires:day(-5),used:day(-12)}
 ]}
 // Unit, end balance, purchase awards this month, bonus, redeemed, unconfirmed, goal, remainder, bonus label, days left.
 const presets:Record<string,[string,number,number,number,number,number,number?,number?,string?,number?]>={
  'demo-gold':['MR',93996,3332,1448,0,728,6000,1150,'60,000 MR',42],
  'demo-travel':['UR',66762,1984,500,1000,156,4000,1480,'75,000 UR',58],
  'demo-spare':['里程',22356,618,0,0,256,3000,0,'50,000 里程',15],
  hyatt:['积分',66908,1728,3200,0,752,3000,0,'30,000 积分',8],
  'demo-checking':['USD',117.92,4.12,0,0,1.08],
  apple:['USD',120.20,3.42,0,0,.90],
  delta:['里程',24810,176,0,0,176,2000,0,'40,000 里程',17],
  bonvoy:['积分',100108,1488,0,0,654,3000,0,'45,000 积分',13],
  strata:['TY',30845,405,0,0,54,3000,320,'60,000 TY',18],
  venture:['里程',20232,268,0,0,106,4000,2880,'75,000 里程',69],
 }
 const now=day(0),within=day(-1).slice(0,7)===now.slice(0,7)
 for(const [i,a] of (user.financeAccounts??[]).entries()){
   const k=a.id.replace('demo-preview-','')
   const [unit,balance,spend,bonus,cost,est,goal,left,reward,days]=presets[k]??['USD',32+i*4.25,1.25,0,0,0]
   const gold=k==='demo-gold',travel=k==='demo-travel'
   const awardToday=gold?480:est,extraToday=gold?248:0
   const earlier=Math.round((spend-awardToday+bonus-extraToday-cost)*100)/100
   const opening=Math.round((balance-awardToday-extraToday-(within?0:earlier))*100)/100
   const progress=goal?goal-left!:0
   const prior=Math.max(0,progress-(gold?138.50:k==='strata'?46.5:0))
   book.accounts.push({accountId:a.id,unit,opening:{date:now,amount:opening},pinned:gold||travel,
     ...(goal?{target:{start:now,deadline:day(days!),goalCents:goal*100,priorCents:Math.round(prior*100),reward:reward!,received:k==='hyatt'||k==='bonvoy'}}:{})})
   const add=(kind:'spend'|'extra',amount:number,note:string,estimated=false)=>{
     if(!amount)return
     book.changes.push({id:'sample-'+i+'-'+book.changes.length,accountId:a.id,date:estimated?now:day(within?-1:0),amount:Math.round(amount*100)/100,note,kind,estimated})
   }
   // Original purchase and offer receipts are estimated automatically for Gold.
   if(!gold)add('spend',awardToday,'今日消费奖励',true)
   add('spend',spend-awardToday,'本月已确认消费奖励')
   add('extra',bonus-extraToday,'活动奖励')
   add('extra',-cost,'兑换奖励')
 }
 return book
}
