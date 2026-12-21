import { describe,it,expect } from 'vitest'
import { previewSizes,previewSize, switchPreview } from './demoPreview'
import { enrichRewards } from './demoGolden'
import { addPreviewCards,previewExpenses,previewIncome } from './demoCards'
import { emptyState } from './bank-rewards/types'
import { addDays,validateState,activityTotals,qualificationProgress,feeProgress,transactionProgress } from './bank-rewards/logic'
import type { User } from '../types'

describe('isolated wallet preview',()=>{
 it('ignores sample size preferences outside a demo window',()=>{
   sessionStorage.setItem('housekeeper-demo-size','30')
   try{expect(previewSize()).toBe(0);switchPreview(5);expect(sessionStorage.getItem('housekeeper-demo-size')).toBe('30')}
   finally{sessionStorage.removeItem('housekeeper-demo-size')}
 })
 it.each(previewSizes)('creates %d distinct card accounts and only valid linked entries',n=>{
   const user={financeAccounts:['a','b','c','d'].map(id=>({id}))} as User
   addPreviewCards(user,n,d=>addDays('2026-12-19',d))
   const ids=new Set(user.financeAccounts!.map(a=>a.id))
   expect(ids.size).toBe(n)
   for(const row of [...previewIncome(user),...previewExpenses(user)])expect(ids.has(row[4])).toBe(true)
 })
 it.each(['2026-12-19','2027-01-01','2028-02-29','2028-03-31'])('keeps DD, spending, waivers and long-term balances separate on %s',today=>{
   const s=emptyState('example')
   enrichRewards(s,n=>addDays(today,n),today+'T12:00:00.000Z')
   validateState(s,today)
   const o=s.offers.find(o=>o.bankName==='Stanford FCU')!
   const a=s.accounts.find(a=>a.offerId===o.id)!
   const dd=qualificationProgress(a,o,s,today)
   expect(dd.count).toBe(1)
   expect(dd.periods[1]).toMatchObject({deposits:180000,spending:120000,metOn:null})
   expect(feeProgress(a,o,dd.all,today)?.amount).toBe(180000)
   const full=s.offers.find(o=>o.bankName==='星河银行')!
   const entry=s.accounts.find(a=>a.offerId===full.id)!
   const phases=qualificationProgress(entry,full,s,today)
   expect(phases.count).toBe(2)
   expect(phases.periods[2]).toMatchObject({deposits:180000,spending:120000,metOn:null})
   expect(transactionProgress(entry,full,today)?.periods.map(p=>p.count)).toEqual([3,3,2])
   expect(activityTotals(s,s.offers.filter(o=>o.activityType==='long_term').map(o=>o.id),today)).toMatchObject({total:141941,month:14735,deposits:4550000,withdrawals:1865620,count:49})
 })
})
