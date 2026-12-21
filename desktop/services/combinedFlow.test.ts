import {describe,expect,it} from 'vitest'
import type {User} from '../types'
import type {RewardRow} from './rewardAssets'
import {combinedFlowCards} from './combinedFlow'

const day={today:'2026-12-19',start:'2026-12-19',end:'2026-12-19'}
const row=(accountId:string,props:Partial<RewardRow>={})=>({accountId,events:[],...props} as RewardRow)
const welcome=(deadline:string)=>({deadline} as RewardRow['welcome'])
const model={
 incomes:[{accountId:'uber',brand:'Uber',id:'1',kind:'充电返现',cents:108,paths:[]}],
 expenses:[
   {accountId:'uber',brand:'Uber',id:'2',items:[{merchant:'EV',kind:'充电',status:'posted' as const,cents:2708,count:1}]},
   {accountId:'future',brand:'Planned',id:'3',items:[{merchant:'Rent',kind:'房租',status:'scheduled' as const,cents:80000,count:1}]}
 ]
}
describe('combined flow selection',()=>{
 it('keeps active welcome tasks first, ignores scheduled-only bills and deduplicates active cards',()=>{
   const rows=[row('idle'),row('future'),row('uber'),row('uber'),row('late',{welcome:welcome('2027-02-01')}),row('early',{welcome:welcome('2027-01-01'),redeemed:10})]
   const {visible,moving,activity}=combinedFlowCards(rows,model,{} as User,day)
   expect(visible.map(x=>x.accountId)).toEqual(['early','late','uber'])
   expect(moving).toBe(2)
   expect(activity.get('uber')).toMatchObject({cashback:108,income:108,expense:2708})
 })
 it('respects posting dates for both transfer legs and reward-only offers without adding cash to the flow',()=>{
   const user={financeAccountTransfers:[{date:'2026-12-18',fromAccountId:'a',toAccountId:'b',toDate:day.today,amountCents:1100}],
     cardFlow:{walletProfiles:[{nodeId:'account:c',offers:[{uses:[{usedOn:'2026-12-12',receivedOn:day.today}]}]}]}} as User
   const {visible,activity}=combinedFlowCards(['a','b','c'].map(id=>row(id)),{incomes:[],expenses:[]},user,day)
   expect(visible.map(x=>x.accountId)).toEqual(['b','c'])
   expect(activity.get('b')?.transfer).toBe(1100)
   expect(activity.get('c')?.income).toBe(0)
 })
})
it('splits by account and category, combines aliases without doubling and excludes transfers',()=>{
 const incomes=['返现','消费返现','利息','活动奖励','利息','其他收入'].map((kind,i)=>({
  id:String(i),kind,cents:100*(i+1),brand:'Bank A',accountId:i===5?'z':'p',paths:[]
 }))
 const {activity}=combinedFlowCards([row('p',{unit:'MR',balance:450}),row('z')],{incomes,expenses:[]},
  {financeAccountTransfers:[{date:day.today,fromAccountId:'p',toAccountId:'z',amountCents:999}]} as User,day)
 expect(activity.get('p')?.earnings).toMatchObject([{label:'返现',cents:300},{label:'活动奖励',cents:400},{label:'利息',cents:800}])
 expect(activity.get('z')?.earnings).toMatchObject([{label:'其他收入',cents:600}])
 expect(activity.get('p')?.income).toBe(1500)
})
