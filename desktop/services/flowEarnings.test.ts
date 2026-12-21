import {describe,expect,it} from 'vitest'
import {earnedSources} from './flowEarnings'
describe('cashback labels in cash flow',()=>{
 it.each(['PayPal','Venmo','X Money'])('simplifies %s without changing postings',brand=>{
   const input={id:'one',brand,kind:brand+' 返现',cents:145,paths:[{via:'Walmart',channels:['OnePay']}]}
   const result=earnedSources([input])
   expect(result[0].items[0]).toMatchObject({kind:brand==='X Money'?'消费返现':'返现',cents:145,paths:[]})
   expect(input.paths).toHaveLength(1)
 })
 it('retains independent website payout paths and their destination',()=>{
   const input={id:'two',brand:'Rakuten',kind:'返现',cents:240,paths:[{via:'Checking',channels:[]}]}
   expect(earnedSources([input])[0].items).toEqual([input])
 })
})
