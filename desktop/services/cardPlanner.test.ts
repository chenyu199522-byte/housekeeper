import {describe,expect,it} from 'vitest'
import type {User} from '../types'
import {emptyPlanner,saveFile,applyPlannerOpenDates,plannerCards,defaults,derive,review,evaluate,plus,exitDay} from './cardPlanner'

function testUser():User{
 return {id:'planner-test',financeAccounts:[
  {id:'a',name:'Chase',accountType:'credit',openingBalanceCents:10000,openingDate:'2026-10-08',active:true},
  {id:'b',name:'Chase',accountType:'debit',openingBalanceCents:20000,openingDate:'2026-10-08',active:true}
 ]} as User
}
describe('card planner',()=>{
 it('separates ledger start from opening, applies exact wallet changes once, and keeps real balances unchanged',()=>{
   const u=testUser(),[card]=plannerCards(u,emptyPlanner)
   expect(card.opened).toBe('')
   expect(plannerCards(u,emptyPlanner)).toHaveLength(1)
   const first=saveFile(emptyPlanner,card,{history:[{id:'one',date:'2024-01-31',kind:'open',note:''}]})
   applyPlannerOpenDates(u,emptyPlanner,first)
   expect(u.cardFlow.walletProfiles[0]).toMatchObject({nodeId:'account:a',opened:'2024-01-31',revision:1})
   const enriched=plannerCards(u,first)[0]
   expect(enriched.history).toHaveLength(1)
   const later=saveFile(first,enriched,{history:[...enriched.history,{id:'two',date:'2026-01-01',kind:'close',note:''}]})
   applyPlannerOpenDates(u,first,later)
   expect(u.cardFlow.walletProfiles[0].revision).toBe(1)
   expect(plannerCards(u,later)[0]).toMatchObject({closed:'2026-01-01',opened:'2024-01-31'})
   expect(u.financeAccounts).toEqual(testUser().financeAccounts)
   const remove=saveFile(later,plannerCards(u,later)[0],{history:[]})
   u.cardFlow.walletProfiles[0].opened='2024-02-01'
   expect(()=>applyPlannerOpenDates(u,later,remove)).toThrow('已更新')
   expect(plannerCards(u,later)[0].opened).toBe('2024-02-01')
 })
 it('keeps different IDs with identical names independent and retains archived cards',()=>{
    const u=testUser()
    u.financeAccounts.push({...u.financeAccounts[0],id:'c'})
    const cards=plannerCards(u,emptyPlanner)
    const book=saveFile(emptyPlanner,cards[0],{history:[{id:'open',date:'2025-01-01',kind:'open',note:''},{id:'close',date:'2025-04-01',kind:'close',note:''}]})
    applyPlannerOpenDates(u,emptyPlanner,book)
    expect(plannerCards(u,book).map(c=>c.opened)).toEqual(['2025-01-01',''])
    u.financeAccounts[0].deleted=true
    expect(plannerCards(u,book).filter(c=>c.closed).map(c=>c.id)).toEqual(['a'])
 })
 it('uses independent opening and most recent bonus anchors, restrictions and strict calendar arithmetic',()=>{
    const [card]=plannerCards(testUser(),emptyPlanner)
    const event=(kind:string,date:string)=>({kind,date,note:'',id:date})
    card.history=[event('open','2024-01-31'),event('bonus','2024-02-25'),event('bonus','2024-02-29'),event('close','2024-03-01')]
    expect(review(card,'2026-01-31').apply.label).toBe('待核实')
    card.rules=[{...defaults(0),months:24},{...defaults(1),months:48}]
    const test=review(card,'2026-01-31')
    expect(test.apply).toMatchObject({label:'时间已满足',date:'2026-01-31'})
    expect(test.bonus).toMatchObject({label:'冷却中',date:'2028-02-29'})
    expect(evaluate(card,{...card.rules[1],limit:'lifetime'},'2026-01-31').label).toBe('已领过奖励')
    expect(plus('2024-01-31',1)).toBe('2024-02-29')
    expect(exitDay('2024-02-29')).toBe('2026-03-01')
    expect(derive(card,[...card.history,{...event('downgrade','2024-02-28'),product:'No fee'}]).product).toBe('No fee')
 })
})
