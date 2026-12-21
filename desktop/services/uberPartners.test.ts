import {describe, expect, it} from 'vitest'
import type {Transaction,User} from '../types'
import type {BankSpendingRow} from './financeBankSpending'
import {rewardBook,rewardRows} from './rewardAssets'
import {pointAccounts} from './pointsCenter'
import {normalizeFinanceCatalog} from './financeCategories'
import {profileNodeId} from './cardFlowModel'
import {setWalletProfile} from './walletBenefits'
import {currentRule,quotePartner,savePartnerReview,saveRule,uberPartnerLookup,type PartnerRule,type Platform,type RideKind} from './uberPartners'

const day='2026-12-20'
function setup(){
 const user=normalizeFinanceCatalog({id:'owner',username:'测试',language:'zh',currency:'USD',
  financeAccounts:[{id:'gold',name:'test',accountType:'credit',active:true,openingDate:'2026-01-01',openingBalanceCents:0}],
  rewardAssets:{accounts:[],changes:[],vouchers:[]}},['餐饮']) as User
 setWalletProfile(user,profileNodeId('gold'),{product:'amex',opened:'2026-01-01'},0)
 const tx:Transaction={id:'t1',userId:'owner',date:day,description:'UBER *EATS',category:'餐饮',type:'expense',assetAccountId:'gold',amount:55}
 const book=user.rewardAssets!
 const rows=(bank:BankSpendingRow[]=[])=>rewardRows(user,[tx],day,day,day,bank)
 const plans=()=>pointAccounts(user,rows())
 const rule=(partner='delta',from=day)=>saveRule(book,{platform:'Uber',accountId:'new',partner,from},plans(),day)
 const lookup=(ledger=[tx],pending:BankSpendingRow[]=[])=>uberPartnerLookup(user,ledger,pending,day)
 return {user,tx,book,rows,plans,rule,lookup}
}
describe('Independent earning partner, keyed once per purchase',()=>{
 it('opt-in only, preserves bank points and cash, replaces rather than adds a confirmed credit',()=>{
   const {tx,user,book,rows,plans,rule,lookup}=setup()
   expect(lookup().list).toHaveLength(0)
   const before=JSON.stringify(tx)
   const r=rule()
   expect(lookup().award(tx)?.state).toBe('check')
   const account=()=>plans().find(a=>a.id===r.accountId)
   expect(account()?.points).toBeNull()
   const sum=()=>rows().find(a=>a.accountId==='gold')?.balance
   const previous=sum()
   expect(previous).toBe(220)
   const set=(actual?:number)=>savePartnerReview(book,lookup().award(tx)!,{rule:r,kind:'eats',eligibleCents:4500,actual})
   set()
   expect(account()).toMatchObject({points:45,source:{estimated:45}})
   set(43);set(43)
   expect(account()).toMatchObject({points:43,source:{estimated:0}})
   expect(account()?.source.events).toHaveLength(1)
   expect(JSON.parse(JSON.stringify(rewardBook(user))).partners.reviews).toHaveLength(1)
   expect(sum()).toBe(previous)
   expect(JSON.stringify(tx)).toEqual(before)
   savePartnerReview(book,lookup().award(tx)!,null)
   expect(account()?.points).toBeNull()
 })
 it('does not book a bank hold or a duplicate and waits on subsequent refunds',()=>{
   const {tx,book,rule,lookup,rows}=setup()
   tx.sourceId='bank1'
   const r=rule()
   const pending=lookup([],[{...tx,bankSpendingStatus:'pending'}]).list[0]
   expect(pending.state).toEqual('pending')
   const review={rule:r,kind:'eats' as const,eligibleCents:5000}
   expect(()=>savePartnerReview(book,pending,review)).toThrow()
   expect(lookup([tx,{...tx,id:'other'}]).list).toHaveLength(0)
   savePartnerReview(book,lookup().award(tx)!,review)
   const refund:BankSpendingRow={...tx,id:'refund',sourceId:'refund1',amount:-55,bankSpendingStatus:'refund',refundFor:{transactionId:tx.id,sourceKey:'bank1'}}
   const current=lookup([tx],[refund]).award(tx)!
   expect(current).toMatchObject({state:'check',refunded:true})
   expect(()=>savePartnerReview(book,current,review)).toThrow()
   expect(rows([refund]).find(a=>a.accountId===r.accountId)?.balance).toBe(0)
   savePartnerReview(book,current,{...review,actual:12})
   expect(rows([refund]).find(a=>a.accountId===r.accountId)?.balance).toBe(12)
 })
 it('uses dated selections and preserves a reviewed choice across a same-day switch and disabling',()=>{
   const {tx,rule,book,lookup,plans}=setup()
   const r=rule('delta','2026-12-15')
   expect(lookup([{...tx,date:'2026-12-14'}]).list).toHaveLength(0)
   savePartnerReview(book,lookup().award(tx)!,{rule:r,kind:'eats',actual:47})
   const m=rule('marriott')
   const second={...tx,id:'t2'}
   const now=lookup([tx,second])
   expect(now.award(tx)?.partner).toBe('delta')
   expect(now.award(second)?.partner).toBe('marriott')
   expect(now.list).toHaveLength(2)
   saveRule(book,{...m,accountId:''},plans(),day)
   expect(currentRule(book,'Uber',day)).toBeUndefined()
   expect(lookup([tx,second]).list).toHaveLength(1)
   expect(lookup().award(tx)?.amount).toBe(47)
 })
 it('only matches real eligible-side expenses, including statement lines',()=>{
   const {tx,user,rule,lookup}=setup()
   rule()
   for(const d of ['Uber One','Uber Pro Card','Tesla','Uber refund','UBER CASH TOP UP','SCOOBER','Uber 还款']){
     expect(lookup([{...tx,description:d}]).list).toHaveLength(0)
   }
   for(const t of [{...tx,userId:'other'},{...tx,amount:-1},{...tx,originalCurrency:'EUR'},{...tx,type:'income' as const}])
     expect(lookup([t]).list).toHaveLength(0)
   const l={key:'s1',date:day,merchant:'UBER *TRIP',accountId:'gold',amountCents:5500,fingerprint:'x'}
   const a=lookup([{...tx,statementLines:[l]}])
   expect(a.award(l)?.cents).toBe(5500)
   expect(a.list).toHaveLength(1)
   user.currency='EUR'
   expect(lookup().list).toHaveLength(0)
 })
 it.each(['Lyft','DoorDash','PayPal','Venmo'] as Platform[])('explicit %s rules, with opt-in per matched payment',platform=>{
   const {tx,rule,plans,book,lookup}=setup()
   const d=rule()
   tx.description=platform+' *Uber Eats'
   const r=saveRule(book,{platform,accountId:d.accountId,partner:'custom',from:day,rate:1.5},plans(),day)
   const item=lookup().award(tx)!
   expect(item.options).toHaveLength(2)
   savePartnerReview(book,item,{rule:r,kind:'custom',eligibleCents:4700})
   expect(lookup().list).toHaveLength(1)
   expect(lookup().award(tx)).toMatchObject({platform,amount:70.5})
   expect(plans().find(a=>a.id===r.accountId)?.points).toBe(70.5)
 })
})
describe('US eligibility and mutually exclusive multipliers',()=>{
 const calc=(partner:string,kind:RideKind,eligibleCents=5000,business=false)=>quotePartner({
  rule:{platform:'Uber',partner,accountId:'a',from:day},kind,eligibleCents,business})
 it.each([
   ['delta','eats',50],['delta','reserve',150],['delta','premium',100],['delta','airport',50],
   ['delta','premiumReserve',150],['marriott','hotel',100],['marriott','reserve',100],
   ['marriott','premium',150],['marriott','premiumReserve',150],['marriott','eats',50],
 ] as [string,RideKind,number][])('%s %s', (p,k,total)=>expect(calc(p,k)).toMatchObject({amount:total,state:'estimate'}))
 it('does not infer qualification, exact threshold or multiplier from bank amount',()=>{
   expect(calc('delta','eats',3999).state).toBe('excluded')
   expect(calc('delta','eats',4000).state).toBe('check')
   expect(calc('marriott','eats',4000).amount).toBe(40)
   expect(calc('delta','reserve',5000,true).amount).toBe(300)
   expect(calc('delta','other').state).toBe('excluded')
   expect(calc('marriott','hotel',4200,true).state).toBe('check')
   const rule:PartnerRule={platform:'Venmo',partner:'custom',accountId:'account',from:day}
   expect(quotePartner({rule,kind:'custom',eligibleCents:5000}).state).toBe('check')
   expect(quotePartner({rule,kind:'custom',actual:5}).state).toBe('credited')
 })
})
