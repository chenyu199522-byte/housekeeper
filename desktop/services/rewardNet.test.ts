import {expect,it} from 'vitest'
import {buildAssetFlow} from './assetFlow'
import {projectIncome,type IncomeRewards} from './taxIncome'
import {yearRows} from './taxAnnual'
import {emptyOffer,type RewardTask} from './bank-rewards/types'
import {normalizeFinanceCatalog} from './financeCategories'
import type {Transaction} from '../types'

const me='owner', day='2025-01-05', start='2025-01-01'
const user=normalizeFinanceCatalog({id:me,username:'demo',currency:'USD',language:'zh',
  financeAccounts:[{id:'a',name:'Demo',active:true,openingBalanceCents:0,openingDate:'2023-01-01'}]
},['购物','其他收入'])
const offer={...emptyOffer(me),id:'o',bankName:'Demo Reseller',currency:'USD',activityGroup:'jobs' as const,activityType:'long_term' as const}
const task:RewardTask={id:'p',userId:me,offerId:'o',kind:'resale',title:'Test card',startedOn:'2024-12-25',status:'completed',stages:[],
  expectedCents:8200,receivedOn:day,receivedCents:8200,costCents:8000,entryId:'reward-task:p',createdAt:day,updatedAt:day,
  links:[{transactionId:'buy',role:'cost',cents:8000},{transactionId:'pay',role:'payout',cents:8200}]}
const entry={id:'reward-task:p',userId:me,offerId:'o',kind:'earning' as const,title:'Test card',notes:'',date:day,amountCents:200,createdAt:day,updatedAt:day}
const data:IncomeRewards={userId:me,offers:[offer],entries:[entry],tasks:[task]}
const tx=(id:string,amount:number,expense=false):Transaction=>({id,userId:me,date:day,type:expense?'expense':'income',
  amount,category:expense?'购物':'其他收入',assetAccountId:'a',description:'Demo',sourceType:'statement_import',sourceId:id})
function check(rows:Transaction[],rewards:IncomeRewards,net:number,expense=0){
 const model=buildAssetFlow(user,rows,[],rewards,start,day,day,'year',[])
 const {income}=projectIncome(user,rows,rewards,start,day)
 const taxes=yearRows(income,[],'2025')
 expect(model.incomeTotal).toBe(net)
 expect(model.expenseTotal).toBe(expense)
 expect(model.net).toBe(net-expense)
 expect(taxes.reduce((s,r)=>s+r.value,0)).toBe(net)
 return {model,taxes}
}
it('uses only the realized margin in flow and annual records, including a December purchase',()=>{
 const rows=[tx('buy',80,true),tx('pay',82)]
 const before=JSON.stringify([rows,data])
 const {model,taxes}=check(rows,data,200)
 expect(taxes[0].entries[0].description).toBe('Test card')
 expect(model.incomes[0].kind).toBe('兼职净收益')
 expect(JSON.stringify([rows,data])).toBe(before)
 check([{...rows[0],date:'2024-12-25'},rows[1]],data,200)
 check([...rows,tx('unrelated1',82),tx('unrelated2',80,true),tx('separate',2)],data,8600,8000)
 check(rows,{...data,userId:'other'},8200,8000)
 check([],{...data,tasks:[{...task,links:[]}]},200)
})
it('excludes future proceeds and deducts neither an unrelated purchase nor an unsettled purchase twice',()=>{
 const pending={...task,status:'active' as const,receivedOn:undefined,receivedCents:undefined,entryId:undefined,links:task.links.slice(0,1)}
 check([tx('buy',80,true)],{...data,tasks:[pending],entries:[]},0,8000)
 check([tx('buy',80,true),tx('pay',82)],{...data,tasks:[{...task,feeCents:200,entryId:undefined}],entries:[]},0)
 check([tx('buy',80,true),tx('pay',82)],{...data,tasks:[{...task,feeCents:300}],entries:[{...entry,amountCents:-100}]},-100)
})
it('keeps two projects paid together, and treats the shopping amount as the rebate basis only',()=>{
 const one={...task,kind:'subscription' as const,receivedCents:25000,costCents:4900,links:[{transactionId:'q',cents:25000,role:'payout' as const}]}
 const two={...task,id:'r',kind:'cashback' as const,entryId:'reward-task:r',costCents:undefined,purchaseCents:128000,
  receivedCents:3840,links:[{transactionId:'q',cents:3840,role:'payout' as const}]}
 check([tx('q',288.4)],{...data,offers:[{...offer,settlementMode:'quarterly'}],tasks:[one,two],
  entries:[{...entry,amountCents:20100},{...entry,id:'reward-task:r',amountCents:3840}]},23940)
})
