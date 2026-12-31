import React from 'react'
import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react'
import {afterEach,beforeEach,expect,test,vi} from 'vitest'
import {emptyOffer,emptyState,type RewardState,type RewardTask} from '../../services/bank-rewards/types'
import {accountStatus,eligibility,qualificationProgress} from '../../services/bank-rewards/logic'
import {rewardRepository} from '../../services/bank-rewards/repository'
import type {User} from '../../types'
import {activityDashboard} from './ActivityDashboard'
import {calendarDays} from './ActivityCalendar'
import BankRewards from './BankRewards'

vi.mock('../../components/FinanceArtwork',()=>({FinanceArtwork:({children}:{children:React.ReactNode})=>children}))
vi.mock('../../services/useLocalToday',()=>({useLocalToday:()=> '2025-12-26'}))

const today='2025-12-26'
const user:User={id:'demo',username:'Demo',language:'zh',financeAccounts:[{id:'payout',name:'Demo Checking',active:true,openingDate:'2024-01-01',openingBalanceCents:0}]}
function fixture(){
 const state=emptyState(user.id),offer=emptyOffer(user.id)
 const bank={...offer,id:'open',bankName:'Example Bank',applicationStatus:'opened' as const,bonusCents:20000,ddAmountCents:10000,ddAmountMode:'total' as const,deadlineDays:90,payoutDays:30}
 const platform={...offer,activityType:'long_term' as const}
 state.offers=[bank,{...platform,bankName:'Silver',id:'recurring'},{...platform,bankName:'Projects',id:'work',activityGroup:'jobs',payoutAccountId:'payout'}]
 state.accounts=[{id:'account',userId:user.id,offerId:'open',name:'',openedOn:'2025-12-01',closedOn:null,minHoldDays:null,notes:'',closureMethod:'',historyOnly:false,syncIncome:false,exchangeRate:null,incomeCurrency:'USD',createdAt:'',updatedAt:'',bonusReceivedCents:null,bonusReceivedOn:null}]
 state.ddEvents=[{kind:'dd',id:'dd',accountId:'account',date:'2025-12-09',userId:user.id,amountCents:20000,sourceNote:'test'}]
 const base:RewardTask={id:'sale',userId:user.id,offerId:'work',title:'Example gift card',kind:'resale',status:'active',startedOn:'2025-12-20',expectedCents:7200,costCents:6400,payoutDate:'2026-01-04',stages:[],createdAt:'',updatedAt:''}
 state.tasks=[base,{...base,id:'trial',title:'Example trial',kind:'subscription',expectedCents:13000,costCents:1500,costDate:'2026-01-04',payoutDate:'2026-04-12'},{...base,id:'cashback',kind:'cashback',title:'Example rebate',costCents:null,expectedCents:1050,payoutDate:undefined}]
 const entry={userId:user.id,offerId:'recurring',title:'',notes:'',createdAt:'',updatedAt:'',date:'2025-12-22'}
 state.entries=[{...entry,id:'earn',kind:'earning',amountCents:850},{...entry,id:'out',kind:'withdrawal',amountCents:30000},{...entry,id:'in',kind:'deposit',amountCents:14000}]
 return state
}
function dashboard(s:RewardState){
 const [o]=s.offers,[a]=s.accounts
 const r={o,a,e:eligibility(o,s,today),status:accountStatus(a,o,s,today),dd:qualificationProgress(a,o,s,today),safe:null}
 return activityDashboard([r],s,today,'USD')
}
beforeEach(()=>{vi.stubGlobal('ResizeObserver',class{observe(){}disconnect(){}})})
afterEach(()=>{cleanup();vi.restoreAllMocks();vi.unstubAllGlobals()})
test('separates realized, pending and net earnings and excludes unqualified and legacy non-income entries',()=>{
 const s=fixture()
 const m=dashboard(s)
 expect(m.totals.overview).toMatchObject({total:850,month:850,pending:27200,profit:20800})
 expect(m.totals.jobs).toMatchObject({total:0,pending:7200,profit:800})
 expect(m.recent.map(x=>x.cents)).toEqual([850])
 expect(m.agenda.filter(e=>e.date==='2026-01-04')).toHaveLength(2)
 s.tasks![0].costCents=null
 expect(dashboard(s).totals.jobs.profit).toBeNull()
 s.accounts[0].bonusReceivedCents=9900;s.accounts[0].bonusReceivedOn='2025-12-21'
 expect(dashboard(s).totals.overview).toMatchObject({pending:7200,total:10750})
 s.tasks![0].status='cancelled'
 expect(dashboard(s).totals.overview).toMatchObject({profit:0,pending:0})
})
test('capital held in pending sales uses known purchase costs, never payout minus fees or other activities',()=>{
 const s=fixture(),[sale,trial,rebate]=s.tasks!
 sale.feeCents=100
 s.tasks!.push({...sale,id:'sale2',costCents:null,purchaseCents:8000,expectedCents:8200,feeCents:0})
 expect(dashboard(s).totals.jobs).toMatchObject({principal:14400,missingCosts:0,pending:15400,profit:900,total:0})
 trial.qualified=true
 rebate.qualified=true
 rebate.purchaseCents=50000
 sale.costCents=null
 expect(dashboard(s).totals.jobs).toMatchObject({principal:8000,missingCosts:1,profit:null})
 sale.status='cancelled'
 s.tasks![3].receivedOn=today
 s.tasks![3].receivedCents=8200
 expect(dashboard(s).totals.jobs).toMatchObject({principal:0,missingCosts:0,pending:14050})
})
test('four tabs, month switch, concurrent activities and direct project navigation use the same state',()=>{
 const s=fixture()
 vi.spyOn(rewardRepository,'read').mockImplementation(()=>structuredClone(s))
 const {container}=render(<BankRewards user={user}/>)
 const tap=(name:string)=>fireEvent.click(screen.getByRole('button',{name}))
 expect(container.querySelectorAll('.br-activity-types button')).toHaveLength(4)
 expect(container.querySelectorAll('.gfa-group[aria-expanded=true]')).toHaveLength(3)
 tap('全部收起')
 expect(container.querySelectorAll('button.gfa-line')).toHaveLength(0)
 tap('全部展开')
 expect(container.querySelectorAll('button.gfa-line')).toHaveLength(5)
 tap('日历')
 expect(container.querySelector('.gfa-month')?.textContent).toContain('2026年1月')
 fireEvent.click(container.querySelector('[aria-label^="2026-01-04 "]')!)
 expect(container.querySelectorAll('.gfa-day-panel article')).toHaveLength(2)
 expect(container.querySelector('.gfa-day-panel')?.textContent).toContain('Demo Checking')
 tap('上月');expect(container.querySelector('.gfa-month')?.textContent).toContain('2025年12月')
 tap('下月');tap('列表')
 fireEvent.click(screen.getByRole('button',{name:/Projects.*Example gift card/}))
 expect(container.querySelector('.br-root')?.getAttribute('data-section')).toBe('jobs')
 expect(container.querySelector('.gfa-stats strong')?.textContent).toBe('$0.00')
 tap('长期活动')
 expect(container.querySelector('.gfa-stats strong')?.textContent).toBe('$8.50')
 tap('兼职');tap('新增平台')
 expect((screen.getByLabelText('活动类型') as HTMLSelectElement).value).toBe('jobs')
 expect(screen.getByLabelText('收款账户')).toBeTruthy()
 expect(screen.getByLabelText('结算方式')).toBeTruthy()
})
test('bank receipt button records only a qualified amount, keeps prior rows, and cannot apply twice',async()=>{
 const s=fixture(),legacy=structuredClone(s.entries)
 vi.spyOn(rewardRepository,'read').mockImplementation(()=>structuredClone(s))
 const write=vi.spyOn(rewardRepository,'mutate').mockImplementation(async(_,change)=>{change(s);return structuredClone(s)})
 const {container}=render(<BankRewards user={user}/>)
 fireEvent.click(screen.getByRole('button',{name:'银行开户奖励'}))
 fireEvent.click(screen.getByRole('button',{name:'确认到账'}))
 await waitFor(()=>expect(container.querySelector('.gfa-stats strong')?.textContent).toBe('$200.00'))
 expect(s.accounts[0]).toMatchObject({bonusReceivedOn:today,bonusReceivedCents:20000})
 expect(s.entries).toEqual(legacy)
 expect((container.querySelector('.gfa-confirm') as HTMLButtonElement).disabled).toBe(true)
 expect(write).toHaveBeenCalledOnce()
})
test('month grids start on Monday and include complete five, six and leap-week ranges',()=>{
 expect(calendarDays('2026-01-02')[0]).toBe('2025-12-29')
 expect(calendarDays('2024-02-28')).toContain('2024-02-29')
 expect(calendarDays('2026-03-11')).toHaveLength(42)
 expect(calendarDays('2027-02-01')).toHaveLength(28)
})
