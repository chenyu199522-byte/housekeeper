import {describe,expect,it} from 'vitest'
import type {FinanceAssetAccount,Transaction,User} from '../types'
import {accountReport} from './financeAccountModel'
import {overviewCard,overviewTotals,postedMovements} from './assetOverview'

const today='2026-12-19'
const debit:FinanceAssetAccount={id:'d',name:'Current',accountType:'debit',active:true,openingBalanceCents:70000,openingDate:'2026-01-01'}
const credit:FinanceAssetAccount={...debit,id:'c',name:'Chase',accountType:'credit',creditLimitCents:80000}
const cards=(...accounts:FinanceAssetAccount[])=>accountReport({id:'u',financeAccounts:accounts} as User,[],[],today).cards.map(c=>overviewCard(c,undefined,today))
describe('asset overview',()=>{
 it('separates available credit from cash and leaves statement due unknown',()=>{
  const info=overviewTotals(cards(debit,credit))
  expect(info.net).toBe(60000)
  expect(info.bill).toEqual({total:null,missing:1})
  expect(info.debt.total).toBe(10000)
 })
 it('does not invent a net balance from incomplete accounts',()=>{
  expect(overviewTotals(cards(debit,{...credit,openingBalanceKnown:false})).net).toBeNull()
  expect(overviewTotals(cards({...debit,openingBalanceCents:0})).cash.total).toBe(0)
 })
 it('uses the reported available amount without a second pending deduction',()=>{
  const bank={...debit,bankSynced:true,bankSnapshots:[{currentCents:12000,availableCents:11000,pendingCents:1000}]} as FinanceAssetAccount
  const [item]=cards(bank)
  expect(item.amounts.availableCents).toBe(11000)
  expect(item.amounts.balanceCents).toBe(12000)
  expect(item.pending).toBe(1000)
 })
 it('a closed or incompletely linked bank source does not leave a current bill',()=>{
  const bank={...credit,bankSynced:true,bankSnapshots:[{sourceAccountId:'one',statement:{dueDate:'2026-12-25',remainingDueCents:3500}}]} as FinanceAssetAccount
  expect(cards(bank)[0].due).toBe(3500)
  expect(cards({...bank,bankExpectedSourceIds:['one','two']})[0].due).toBeNull()
  expect(cards({...bank,bankSyncStatus:'failed'})[0].due).toBeNull()
  expect(cards({...bank,bankExpectedSourceIds:[]})[0].date).toBeUndefined()
 })
 it('allocates only posted cashback to each recipient once and isolates profiles',()=>{
  const tx={userId:'u',assetAccountId:'d',type:'income',incomeType:'cashback',date:today,amount:10,
    statementLines:[{accountId:'other',date:today,amountCents:675}]} as Transaction
  const posted=postedMovements({id:'u'} as User,[tx,{...tx,userId:'someone'},{...tx,statementLines:[],date:'2027-01-01'}],today)
  expect(posted.get('d')?.map(m=>m.cents)).toEqual([325])
  expect(posted.get('other')?.map(m=>m.cents)).toEqual([675])
 })
})

