import {describe,expect,it} from 'vitest'
import type {Transaction,User} from '../types'
import type {BankSpendingRow} from './financeBankSpending'
import {normalizeFinanceCatalog} from './financeCategories'
import {buildAssetFlow,splitPosting} from './assetFlow'
import {estimateFlowPoints} from './assetFlowPoints'
import {profileNodeId} from './cardFlowModel'
import {rewardHint} from './flowPurchaseReward'
import {rewardRows} from './rewardAssets'
import {applyBenefit,setWalletProfile} from './walletBenefits'

const day='2026-12-20'
const id='business',node=profileNodeId(id)
function setup(bill?:number){
  const user=normalizeFinanceCatalog({id:'owner',username:'demo',language:'zh',currency:'USD',
    financeAccounts:[id,'personal'].map(id=>({id,name:id,accountType:'credit',active:true,
      openingBalanceCents:0,openingDate:'2026-01-01'}))})
  setWalletProfile(user,node,{product:'sapphireBusiness',opened:'2026-02-12',bill},0)
  setWalletProfile(user,profileNodeId('personal'),{product:'sapphire'},0)
  return user
}
function charge(category:string,patch:Partial<Transaction>={}):Transaction {
  return {id:'sale',userId:'owner',type:'expense',category,description:'商户',amount:100,
    date:day,assetAccountId:id,sourceType:'manual',...patch}
}
function award(row:Transaction,user=setup(),prior:Transaction[]=[]){
  return estimateFlowPoints(user,[row,...prior],[],row.date,splitPosting).award(row)
}
describe('Sapphire Reserve for Business settlement estimates',()=>{
  it('keeps the personal dining rate out of the business card, even on split payments',()=>{
    const user=setup()
    const row=charge('food',{tags:['餐饮'],statementLines:[{key:'d',fingerprint:'finger',date:day,merchant:'餐馆',
      amountCents:2500,accountId:'personal'}]})
    const flow=buildAssetFlow(user,[row],[],undefined,day,day,day,'day',[])
    expect(flow.expenseTotal).toBe(10000)
    const points=(account:string)=>flow.expenses.find(a=>a.accountId===account)?.items[0].points
    expect(points(id)).toMatchObject({estimated:75,program:'UR',multiplier:1})
    expect(points('personal')).toMatchObject({estimated:75,program:'UR',multiplier:3})
    expect(award(charge('food'))?.multiplier).toBe(1)
    expect(award(charge('洗车'))?.multiplier).toBe(1)
  })
  it('uses the same transaction for a hold, statement review, posting and linked refund',()=>{
    const user=setup(),row=charge('餐饮',{sourceId:'statement-1',amount:41.69})
    const totals=(rows:Transaction[],bank:BankSpendingRow[])=>rewardRows(user,rows,day,day,day,bank).find(r=>r.accountId===id)!
    for(const bankSpendingStatus of ['pending','posted-review'] as const){
      const bank=[{...row,bankSpendingStatus}]
      const flow=buildAssetFlow(user,[],[],undefined,day,day,day,'day',bank)
      expect(rewardHint(flow.expenses[0].items[0].details!)).toMatchObject({
        text:'1× · 约 42 UR',status:bankSpendingStatus==='pending'?'待入账':'待核对'})
      expect(totals([],bank).added).toBe(0)
    }
    expect(totals([row],[])).toMatchObject({added:42,unit:'UR',auto:'UR'})
    const refund:BankSpendingRow={...row,id:'refund',amount:-41.69,sourceId:'credit',bankSpendingStatus:'refund',
      refundFor:{sourceKey:'statement-1',transactionId:'sale'}}
    expect(totals([row],[refund]).added).toBe(0)
    expect(totals([row,{...row,id:'copy'}],[]).added).toBe(0)
  })
  it('rates only identified channels and excludes the credited part from travel and Workspace',()=>{
    const tags=['无抵扣']
    expect(award(charge('机票',{description:'Chase Travel',tags}))?.multiplier).toBe(8)
    expect(award(charge('酒店直订',{tags}))?.multiplier).toBe(4)
    expect(award(charge('航空公司直购机票',{tags}))?.multiplier).toBe(4)
    const sale=charge('酒店',{tags:['The Edit','抵扣:250.00'],amount:300})
    expect(award(sale)).toEqual({units:40000,excludedCents:25000})
    const {expenses}=buildAssetFlow(setup(),[sale],[],undefined,day,day,day,'day',[])
    expect(rewardHint(expenses[0].items[0].details!)?.info).toContain('$250.00')
    const ws=charge('数字服务',{description:'Google Workspace'})
    expect(award(ws)).toBeUndefined()
    expect(award({...ws,tags:['抵扣：$40']})).toEqual({units:6000,excludedCents:4000})
    expect(award({...ws,date:'2030-01-01'})?.multiplier).toBe(1)
    for(const row of [charge('机票',{tags}),charge('Chase Travel'),charge('The Edit'),charge('Chase Travel',{tags:['抵扣:100']}),
      charge('酒店直订',{tags,description:'Airbnb'}),charge('旅行',{tags,description:'FROSCH by Chase Travel'}),
      charge('Chase Travel',{tags:['抵扣:10','无抵扣']}),charge('未知'),charge('购物',{description:'Annual Fee'}),
      charge('餐饮',{repaymentDebtId:'loan'}),charge('礼品卡')])expect(award(row)).toBeUndefined()
  })
  it('never treats an undated or old credit as proof of available points',()=>{
    const user=setup(20)
    applyBenefit(user,node,{product:'sapphireBusiness',benefitId:'travel',period:'account-cycle',
      expectedRevision:1,amountCents:30000},'2026-12-18','manual')
    expect(award(charge('Chase Travel'),user)?.multiplier).toBe(8)
    expect(award(charge('The Edit'),user)).toBeUndefined()
    expect(award(charge('酒店直订',{date:'2026-12-18'}),user)).toBeUndefined()
    expect(award(charge('酒店直订',{date:'2027-02-21'}),user)).toBeUndefined()
  })
  it('limits the Lyft rate to eligible products and dates',()=>{
    const ride=charge('打车',{description:'Lyft',tags:['无抵扣'],date:'2027-09-30'})
    expect(award(ride)?.multiplier).toBe(5)
    expect(award({...ride,date:'2027-10-01'})?.multiplier).toBe(1)
    expect(award(charge('Lyft 会员'))?.multiplier).toBe(5)
    expect(award({...ride,description:'Uber'})?.multiplier).toBe(1)
    expect(award({...ride,category:'租车'})?.multiplier).not.toBe(5)
  })
  it('clips the combined ad bonus across December and January, resets after the statement, never on Jan 1',()=>{
    const user=setup(3)
    const before=charge('社交媒体广告',{date:'2026-11-14',id:'prior',amount:30000})
    const big=charge('搜索引擎广告',{id:'ad',amount:999950})
    const purchase=charge('社交媒体广告',{date:'2027-01-01'})
    const first=[before,big]
    expect(award(purchase,user,first)).toEqual({units:20000})
    expect(award({...purchase,date:'2027-03-03'},user,first)?.units).toBe(20000)
    expect(award({...purchase,date:'2027-03-04'},user,first)?.units).toBe(30000)
    expect(award({...purchase,date:'2027-03-04'},setup(),first)?.units).toBe(20000)
    expect(award({...purchase,description:'广告代理'},user)).toBeUndefined()
    expect(award({...purchase,category:'广告'},user)).toBeUndefined()
    expect(award({...purchase,category:'广告',description:'Google Ads'},user)?.units).toBe(30000)
    const pending:BankSpendingRow={...purchase,bankSpendingStatus:'pending'}
    const p=estimateFlowPoints(user,first,[pending],purchase.date,splitPosting)
    expect(p.displayAward(pending)?.units).toBe(20000)
    expect(p.award(pending)).toBeUndefined()
  })
})
