import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import type {Transaction, User} from '../types'
import type {RewardState} from './bank-rewards/types'
import {qualificationProgress, validateState} from './bank-rewards/logic'
import {plannerBook, plannerCards, review} from './cardPlanner'
import {pointAccounts} from './pointsCenter'
import {rewardRows} from './rewardAssets'
import {yearRows} from './taxAnnual'
import {projectIncome, type TaxState} from './taxIncome'
import {occupations, workRows} from './workIncome'
import {validateWorkOwners} from './workIncomeIntegrity'
import {profileOf} from './walletBenefits'
import {profileNodeId} from './cardFlowModel'

const memory=vi.hoisted(()=>new Map<string,string>())
vi.mock('./assistantActivity',()=>({startActivity:async()=>'',finishActivity:async()=>{}}))
vi.mock('./storage',()=>({
  getStorageStatus:()=>({ready:true}),
  storageGetRaw:(key:string)=>memory.get(key)??null,
  readCollection:(key:string)=>JSON.parse(memory.get(key)??'[]'),
  storageSetBatch:async(entries:[string,string][])=>{for(const [key,value] of entries)memory.set(key,value)},
}))

beforeEach(()=>{
  vi.stubGlobal('katanos',{demoMode:true})
  vi.useFakeTimers({toFake:['Date']})
})
afterEach(()=>{
  vi.useRealTimers()
  vi.unstubAllGlobals()
  sessionStorage.removeItem('housekeeper-demo-size')
  memory.clear()
})
describe('offline demo profile',()=>{
  it('does not seed a real or occupied profile',async()=>{
    const {seedDemo}=await import('./demoData')
    vi.stubGlobal('katanos',{demoMode:false})
    await expect(seedDemo()).rejects.toThrow('隔离体验')
    expect(memory.size).toBe(0)
    vi.stubGlobal('katanos',{demoMode:true})
    memory.set('chronos_users','[{}]')
    await expect(seedDemo()).rejects.toThrow('已有资料')
    expect(memory.size).toBe(1)
  })
  it('retains all switchable sizes with no orphaned sample transactions',async()=>{
    vi.setSystemTime(new Date('2026-12-20T06:00:00'))
    const {seedDemo}=await import('./demoData')
    const {previewSizes}=await import('./demoPreview')
    for(const count of previewSizes){
      memory.clear()
      sessionStorage.setItem('housekeeper-demo-size',String(count))
      await seedDemo()
      const profile:User=JSON.parse(memory.get('chronos_current_user')!)
      const ids=new Set(profile.financeAccounts!.map(c=>c.id))
      expect(ids.size).toBe(count)
      const rows:Transaction[]=JSON.parse(memory.get('chronos_transactions')!)
      expect(rows.every(row=>!row.assetAccountId||ids.has(row.assetAccountId))).toBe(true)
      expect(rows.filter(row=>row.incomeType==='salary')).toHaveLength(1)
      expect(profile.workIncome?.links).toHaveLength(1)
    }
  })
  it.each(['2026-12-20','2027-01-01','2028-02-29','2028-03-31'])('loads 13 cards and reconciles projected income once on %s',async today=>{
    vi.setSystemTime(new Date(today+'T12:30:00'))
    const {seedDemo}=await import('./demoData')
    await seedDemo()
    const user:User=JSON.parse(memory.get('chronos_current_user')!)
    const tx:Transaction[]=JSON.parse(memory.get('chronos_transactions')!)
    const rewards:RewardState=JSON.parse(memory.get('chronos_bank_rewards')!)[0]
    const year=today.slice(0,4),jan=year+'-01-01'
    expect(user.financeAccounts).toHaveLength(13)
    expect(JSON.parse(memory.get('chronos_finance_recurring')!)[0].nextDate>today).toBe(true)
    expect(profileOf(user,profileNodeId('demo-checking'))?.uberTier).toBe('diamond')
    const bills=user.financeAccounts!.flatMap(c=>c.bankSnapshots?.[0].statement?.status??[])
    expect(bills.sort()).toEqual(['paid','partial','unpaid'])
    const points=pointAccounts(user,rewardRows(user,tx,'1900-01-01',today,today,[]))
    expect(points.map(p=>p.group)).toEqual(expect.arrayContaining(['air','hotel','bank']))
    const book=plannerBook(user.financeModules?.planner?.data)
    const cards=plannerCards(user,book)
    expect(cards.filter(c=>!c.archived)).toHaveLength(3)
    expect(cards.find(c=>c.archived)?.history.map(e=>e.kind)).toContain('downgrade')
    expect(review(cards.find(c=>c.id==='demo-travel')!,today).apply.label).toBe('冷却中')
    expect(user.workIncome!.jobs.map(j=>j.kind).sort()).toEqual([...occupations].sort())
    expect(workRows(user.workIncome!).filter(r=>r.linked)).toHaveLength(1)
    validateWorkOwners([user],tx)
    expect(new Set(tx.map(t=>t.id)).size).toBe(tx.length)
    validateState(rewards,today)
    for(const [name,count] of [['Stanford FCU',3],['Ally Bank',6]] as const){
      const offer=rewards.offers.find(o=>o.bankName===name)!
      const account=rewards.accounts.find(a=>a.offerId===offer.id)!
      const progress=qualificationProgress(account,offer,rewards,today)
      expect(progress.periods).toHaveLength(count)
      if(count===6)expect(progress.count).toBe(2)
    }
    const tax=user.financeModules?.tax?.data as TaxState
    const {income}=projectIncome(user,tx,rewards,jan,today,tax.matches)
    const docs=yearRows(income,tax.taxes,year)
    expect(docs.filter(d=>d.kind==='工资')).toMatchObject([{name:'松林书店',actual:60000,status:'已收到'}])
    expect(tx.filter(row=>row.sourceType==='uber_daily').length).toBeGreaterThan(0)
    expect(income.filter(item=>item.branch==='充电返现').map(item=>item.cents)).toEqual([325])
    expect(docs.map(r=>r.kind)).toEqual(expect.arrayContaining(['利息','银行奖励','返现','活动奖励']))
    expect(docs.every(r=>!r.changed && r.actual===r.value)).toBe(true)
    expect(docs.reduce((n,r)=>n+r.value,0)).toBe(income.reduce((n,r)=>n+r.cents,0))
    await expect(seedDemo()).rejects.toThrow('已有资料')
  })
})
