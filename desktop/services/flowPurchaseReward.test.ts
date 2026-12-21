import {describe,it,expect} from 'vitest'
import type {User,Transaction} from '../types'
import type {BankSpendingRow} from './financeBankSpending'
import {normalizeFinanceCatalog} from './financeCategories'
import {setWalletProfile} from './walletBenefits'
import {profileNodeId} from './cardFlowModel'
import {buildAssetFlow} from './assetFlow'
import {platformRewardHint,rewardHint,type FlowPlatformReward} from './flowPurchaseReward'
import {rewardBook,rewardRows} from './rewardAssets'
import {pointAccounts} from './pointsCenter'
import {saveRule,savePartnerReview,uberPartnerLookup} from './uberPartners'

const day='2026-12-20'
function setup(){
 const user=normalizeFinanceCatalog({id:'owner',username:'demo',language:'zh',currency:'USD',
  financeAccounts:['sapphire','amex','uber','other'].map(id=>({id,name:id,accountType:['uber','other'].includes(id)?'debit':'credit',
    openingBalanceCents:0,openingDate:'2026-01-01',active:true}))
 },['餐饮','充电','自动驾驶订阅'])
 for(const product of ['sapphire','amex','uber'])setWalletProfile(user,profileNodeId(product),{product},0)
 return user
}
function purchase(id:string,account:string,category='餐饮',amount=10):Transaction{
 return {id,userId:'owner',type:'expense',date:day,category,description:'商户'+id,amount,sourceType:'manual',assetAccountId:account}
}
function flow(user:User,rows:Transaction[],bank:BankSpendingRow[]=[]){
 return buildAssetFlow(user,rows,[],undefined,day,day,day,'day',bank)
}
function details(result:ReturnType<typeof flow>,id:string){
 return result.expenses.find(a=>a.accountId===id)?.items.flatMap(i=>i.details??[])??[]
}
describe('read only purchase reward hints',()=>{
 it('never mixes partner units or status, and skips excluded awards on the line',()=>{
   const row=(overrides:Partial<FlowPlatformReward>={})=>({platformReward:{platform:'Uber',partner:'delta',
     label:'达美',unit:'里程',state:'estimate',amount:45,note:'示例资料',...overrides} satisfies FlowPlatformReward})
   expect(platformRewardHint([{},row({state:'excluded'})])).toBeUndefined()
   expect(platformRewardHint([row(),row()])?.text).toBe('约 90 达美里程')
   expect(platformRewardHint([row({state:'check'})])?.text).toBe('达美待核')
   expect(platformRewardHint([row({state:'pending'})])?.text).toBe('达美待入账')
   expect(platformRewardHint([row({state:'credited'})])?.text).toBe('已到账 45 达美里程')
   expect(platformRewardHint([row(),row({state:'credited'})])?.text).toBe('达美部分到账')
   const mixed=platformRewardHint([row(),row({partner:'marriott',label:'万豪',unit:'积分',amount:30})])
   expect(mixed?.text).toBe('2 项平台奖励')
   expect(mixed?.info).toContain('约 45 达美里程，约 30 万豪积分')
   const custom=['PayPal','Venmo'] as const
   expect(platformRewardHint(custom.map(platform=>row({platform,partner:'custom',label:platform})))?.text).toBe('2 项平台奖励')
 })
 it('keeps Amex points separate across all stages of the same Uber Eats award',()=>{
   const user=setup(),book=rewardBook(user)
   user.rewardAssets=book
   const expense={...purchase('order-id','amex','餐饮',50),description:'Uber Eats'}
   const read=()=>details(flow(user,[expense]),'amex')
   expect(read()[0]).not.toHaveProperty('platformReward')
   const rule=saveRule(book,{platform:'Uber',partner:'delta',accountId:'new',from:day},[],day)
   const pending=details(flow(user,[],[{...expense,bankSpendingStatus:'pending'}]),'amex')
   expect(platformRewardHint(pending)?.text).toBe('达美待入账')
   expect(rewardHint(pending)?.status).toBe('待入账')
   expect(platformRewardHint(read())?.text).toBe('达美待核')
   const award=()=>uberPartnerLookup(user,[expense],[],day).list[0]
   savePartnerReview(book,award(),{rule,kind:'eats',eligibleCents:4500})
   expect(platformRewardHint(read())?.text).toBe('约 45 达美里程')
   expect(rewardHint(read())?.text).toBe('4× · 约 200 MR')
   const account=()=>rewardRows(user,[expense],day,day,day,[]).find(r=>r.accountId===rule.accountId)
   expect(account()?.events.filter(r=>r.id.startsWith('partner:'))).toMatchObject([{amount:45,estimated:true}])
   savePartnerReview(book,award(),{rule,kind:'eats',actual:43})
   const before=JSON.stringify(user)
   expect(platformRewardHint(read())?.text).toBe('已到账 43 达美里程')
   expect(account()?.events.filter(r=>r.id.startsWith('partner:'))).toMatchObject([{amount:43,estimated:false}])
   expect(flow(user,[expense])).toMatchObject({net:-5000,expenseCount:1,incomeTotal:0})
   expect(rewardHint(read())?.text).toBe('4× · 约 200 MR')
   expect(JSON.stringify(user)).toBe(before)
 })
 it('does not pick a winner when a payment service and a merchant both match',()=>{
   const user=setup(),book=rewardBook(user)
   user.rewardAssets=book
   const member=saveRule(book,{platform:'Uber',partner:'delta',accountId:'new',from:day},[],day)
   const accounts=pointAccounts(user,rewardRows(user,[],day,day,day,[]))
   const rule=saveRule(book,{platform:'PayPal',partner:'custom',accountId:member.accountId,from:day,rate:2},accounts,day)
   const expense={...purchase('combo','sapphire','餐饮',30),description:'PAYPAL * UBER EATS'}
   const read=()=>details(flow(user,[expense]),'sapphire')
   expect(platformRewardHint(read())?.text).toBe('平台待核')
   const award=uberPartnerLookup(user,[expense],[],day).list[0]
   expect(award.options).toHaveLength(2)
   savePartnerReview(book,award,{rule,kind:'custom',eligibleCents:2000})
   expect(platformRewardHint(read())?.text).toBe('约 40 PayPal里程')
   expect(rewardHint(read())?.text).toBe('3× · 约 90 UR')
 })
 it('keeps two reviewed statement lines separate without multiplying a parent order',()=>{
   const user=setup(),book=rewardBook(user)
   user.rewardAssets=book
   const rule=saveRule(book,{platform:'Uber',partner:'marriott',accountId:'new',from:day},[],day)
   const expense={...purchase('bill','sapphire','餐饮',100),statementLines:['a','b'].map(key=>
     ({key,fingerprint:key,date:day,accountId:'sapphire',amountCents:5000,merchant:'Uber Eats'}))}
   const awards=uberPartnerLookup(user,[expense],[],day).list
   expect(awards).toHaveLength(2)
   for(const record of awards)savePartnerReview(book,record,{rule,kind:'eats',eligibleCents:4500})
   const result=flow(user,[expense])
   expect(platformRewardHint(details(result,'sapphire'))?.text).toBe('约 90 万豪积分')
   expect(result).toMatchObject({net:-10000,expenseCount:1,incomeTotal:0})
 })
 it('uses the registered product, sums before rounding and never posts an income',()=>{
   const user=setup(),rows=[purchase('1','sapphire','餐饮',10.1),purchase('2','sapphire','餐饮',10.1),purchase('3','amex')]
   const snapshot=JSON.stringify([user,rows])
   const base=flow(user,rows)
   expect(rewardHint(details(base,'sapphire'))?.text).toBe('3× · 约 61 UR')
   expect(rewardHint(details(base,'amex'))?.text).toBe('4× · 约 40 MR')
   expect(base.net).toBe(-3020)
   expect(base.incomeTotal).toBe(0)
   expect(JSON.stringify([user,rows])).toBe(snapshot)
 })
 it('keeps a single issuer category across splits without treating the entire payment as one card',()=>{
   const row=purchase('1','sapphire')
   row.statementLines=[{key:'invoice',date:day,accountId:'amex',amountCents:400}] as Transaction['statementLines']
   const result=flow(setup(),[row])
   expect(rewardHint(details(result,'amex'))?.text).toBe('4× · 约 16 MR')
   expect(rewardHint(details(result,'sapphire'))?.text).toBe('3× · 约 18 UR')
   expect(result.expenseTotal).toBe(1000)
 })
 it('does not extend a single multiplier over a mixed group or an annual cap',()=>{
   const result=flow(setup(),[purchase('1','sapphire'),purchase('2','sapphire','自动驾驶订阅'),
      purchase('3','amex','餐饮',50001)])
   expect(rewardHint(details(result,'sapphire'))?.text).toBe('约 40 UR')
   expect(rewardHint(details(result,'amex'))?.text).toBe('约 200,001 MR')
 })
 it('only displays a selected charging rate for the relevant debit card',()=>{
   const user=setup()
   const rows=[purchase('1','uber','energy-electric'),purchase('2','other','energy-electric'),purchase('3','uber','餐饮')]
   const before=flow(user,rows)
   expect(rewardHint(details(before,'uber'))?.text).toBe('待选返现比例')
   setWalletProfile(user,profileNodeId('uber'),{uberTier:'diamond'},1)
   const after=flow(user,rows)
   expect(after.net).toBe(before.net)
   expect(after.incomeTotal).toBe(0)
   expect(rewardHint([details(after,'uber')[0]])?.text).toBe('返现 12%')
   expect(details(after,'uber')[1].reward).toBeUndefined()
   expect(rewardHint(details(after,'other'))).toBeUndefined()
   setWalletProfile(user,profileNodeId('uber'),{uberTier:'gold'},2)
   expect(rewardHint([details(flow(user,rows),'uber')[0]])?.text).toBe('返现 6%')
 })
 it('shows both Amex holds before posting without adding them to the points total',()=>{
   const user=setup()
   const meal=purchase('meal','amex','餐饮',41.69),wash=purchase('wash','amex','car-wash',6)
   const bank:BankSpendingRow[]=[meal,wash].map(row=>({...row,bankSpendingStatus:'pending'}))
   const snap=JSON.stringify([user,bank])
   const before=flow(user,[],bank)
   const shown=details(before,'amex')
   expect(shown.map(r=>rewardHint([r])?.text)).toEqual(['4× · 约 167 MR','1× · 约 6 MR'])
   expect(rewardHint(shown)).toMatchObject({text:'约 173 MR',status:'待入账'})
   expect(before.expenses[0].points).toBeUndefined()
   expect(before.expenseTotal).toBe(4769)
   expect(before.incomeTotal).toBe(0)
   expect(JSON.stringify([user,bank])).toBe(snap)
   const after=flow(user,[meal,wash])
   expect(after.expenses[0].points).toMatchObject({program:'MR',estimated:173,partial:false})
   expect(rewardHint(details(after,'amex'))?.status).toBeUndefined()
   expect(after.net).toBe(before.net)
   expect(flow(user,[],[]).expenses).toHaveLength(0)
 })
 it('summarises pending and unreviewed estimates separately from credited charges',()=>{
   const bank:BankSpendingRow[]=[{...purchase('review','sapphire'),bankSpendingStatus:'posted-review'},
      {...purchase('pending','sapphire'),bankSpendingStatus:'pending'}]
   const result=flow(setup(),[purchase('food','sapphire')],bank)
   const shown=details(result,'sapphire')
   expect(rewardHint([shown[1]])).toMatchObject({text:'3× · 约 30 UR',status:'待核对'})
   expect(rewardHint(shown)).toMatchObject({text:'3× · 约 90 UR',status:'含待入账'})
   expect(rewardHint(shown)?.info).toContain('待入账 30 UR')
   expect(rewardHint(shown)?.info).toContain('待核对 30 UR')
   expect(result.expenses[0].points).toMatchObject({estimated:30,partial:true})
 })
 it('allocates the yearly cap to settled payments before holds, independent of display period',()=>{
   const user=setup()
   const older={...purchase('old','amex','餐饮',49990),date:'2026-01-01'}
   const settled=purchase('z','amex','餐饮',8)
   const pending: BankSpendingRow={...purchase('a','amex','餐饮',5),bankSpendingStatus:'pending'}
   const result=flow(user,[settled,older],[pending])
   const shown=details(result,'amex')
   expect(rewardHint([shown[0]])?.text).toBe('4× · 约 32 MR')
   expect(rewardHint([shown[1]])).toMatchObject({text:'约 11 MR',status:'待入账'})
   expect(result.expenses[0].points?.estimated).toBe(32)
   const noHold=flow(user,[settled,older])
   expect(noHold.expenses[0].points?.estimated).toBe(32)
 })
 it('rejects a reused bank identity and never treats a pending hold as a refundable posting',()=>{
   const user=setup()
   const settled={...purchase('food','amex'),sourceId:'used'}
   const held:BankSpendingRow={...purchase('held','amex'),sourceId:'used',bankSpendingStatus:'pending'}
   const other:BankSpendingRow={...purchase('other','amex'),sourceId:'new',bankSpendingStatus:'pending'}
   const refund:BankSpendingRow={...purchase('ret','amex','餐饮',-2),sourceId:'r',bankSpendingStatus:'refund',
    refundFor:{sourceKey:'new',transactionId:'other'}}
   const shown=details(flow(user,[settled],[held,other,refund]),'amex')
   expect(shown.map(r=>r.reward?.type)).toEqual(['points',undefined,'points',undefined])
   expect(rewardHint(shown)?.text).toBe('部分 约 80 MR')
   expect(details(flow(user,[],[other,{...other,id:'duplicate'}]),'amex').every(r=>!r.reward)).toBe(true)
 })
 it('subtracts a linked review refund from the same preview, never from confirmed points',()=>{
   const source:BankSpendingRow={...purchase('charge','amex'),sourceId:'bank-source',bankSpendingStatus:'posted-review'}
   const refund:BankSpendingRow={...purchase('refund','amex','餐饮',-2),sourceId:'r',bankSpendingStatus:'refund',
     refundFor:{sourceKey:'bank-source',transactionId:'charge'}}
   const result=flow(setup(),[],[source,refund])
   const hint=rewardHint(details(result,'amex'))
   expect(hint).toMatchObject({text:'4× · 约 32 MR',status:'待核对'})
   expect(hint?.info).toContain('待核对 32 MR')
   expect(result.expenses[0].points).toBeUndefined()
 })
 it('drops unsupported categories, pre-opening purchases, unrelated users and cancelled holds',()=>{
   const user=setup()
   setWalletProfile(user,profileNodeId('amex'),{opened:'2026-12-18'},1)
   const pending:BankSpendingRow={...purchase('hold','amex'),bankSpendingStatus:'pending'}
   const result=buildAssetFlow(user,[],[],undefined,'2026-12-01',day,day,'month',[
     {...pending,id:'old',date:'2026-12-17'},{...pending,id:'other',userId:'other'},
     {...pending,id:'unknown',category:'未知'},{...pending,id:'bad',description:'Refund'}])
   expect(rewardHint(details(result,'amex'))).toBeUndefined()
 })
 it('marks a pending charging estimate without creating a cashback payment',()=>{
   const user=setup()
   setWalletProfile(user,profileNodeId('uber'),{uberTier:'diamond'},1)
   const projected=flow(user,[],[{...purchase('charge','uber','energy-electric'),bankSpendingStatus:'pending'}])
   expect(rewardHint(details(projected,'uber'))).toMatchObject({text:'返现 12%',status:'待入账'})
   expect(rewardHint(details(projected,'uber'))?.info).toContain('$1.20')
   expect(projected.incomeTotal).toBe(0)
 })
})
