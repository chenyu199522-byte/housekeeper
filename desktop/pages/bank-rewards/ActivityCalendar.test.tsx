import React from 'react'
import {afterEach,beforeEach,expect,test,vi} from 'vitest'
import {cleanup,fireEvent,render,screen} from '@testing-library/react'
import type {User} from '../../types'
import {emptyState,emptyOffer,type RewardTask} from '../../services/bank-rewards/types'
import {rewardRepository} from '../../services/bank-rewards/repository'
import BankRewards from './BankRewards'

vi.mock('../../services/useLocalToday',()=>({useLocalToday:()=> '2026-01-17'}))

const user:User={id:'sample',language:'zh',username:'Demo'}
function sample(){
  const userId=user.id,state=emptyState(userId)
  const platform={...emptyOffer(userId),activityType:'long_term' as const}
  state.offers=[
    {...emptyOffer(userId),id:'bank',bankName:'Oak Bank',bonusCents:13000,applicationStatus:'opened'},
    {...platform,id:'long',bankName:'Pine'},
    {...platform,id:'retired',bankName:'Elm',archived:true},
    {...platform,id:'jobs',bankName:'Maple',activityGroup:'jobs',settlementMode:'quarterly'},
    {...platform,id:'other',bankName:'Birch',currency:'EUR'},
  ]
  state.accounts=[{id:'a',userId,offerId:'bank',openedOn:'2025-11-01',name:'',closedOn:null,
    minHoldDays:null,notes:'',closureMethod:'',historyOnly:false,syncIncome:false,exchangeRate:null,
    incomeCurrency:'USD',createdAt:'',updatedAt:'',bonusReceivedOn:'2026-01-03',bonusReceivedCents:13000,
    componentReceipts:{dd:{date:'2026-01-02',cents:9000},deposit:{date:'2026-01-03',cents:4000}}}]
  const paid:RewardTask={id:'gift',userId,offerId:'jobs',title:'Ride card',kind:'resale',status:'completed',
    startedOn:'2025-12-20',payoutDate:'2026-01-10',expectedCents:8200,costCents:8000,stages:[],createdAt:'',updatedAt:'',
    receivedCents:8200,receivedOn:'2026-01-12',entryId:'net',links:[{transactionId:'batch',role:'payout',cents:8200}]}
  state.tasks=[paid,{...paid,id:'refund',kind:'cashback',title:'Rebate',expectedCents:400,receivedCents:400,
    costCents:0,entryId:'otherNet',links:[{transactionId:'batch',role:'payout',cents:400}]},
    {...paid,id:'pending',title:'Future job',status:'active',payoutDate:'2026-02-07',receivedOn:undefined,receivedCents:undefined,entryId:undefined,links:[]}]
  const entry={userId,offerId:'long',kind:'earning' as const,amountCents:800,title:'',notes:'',date:'2026-01-01',createdAt:'',updatedAt:''}
  state.entries=[
    {...entry,id:'actual'},
    {...entry,id:'unrelated',userId:'elsewhere',amountCents:88888},
    {...entry,id:'out',kind:'withdrawal',amountCents:12345},
    {...entry,id:'in',kind:'deposit',amountCents:54321},
    {...entry,id:'loss',offerId:'retired',amountCents:-100,date:'2026-01-04'},
    {...entry,id:'net',offerId:'jobs',amountCents:200,date:paid.receivedOn!},
    {...entry,id:'otherNet',offerId:'jobs',amountCents:400,date:paid.receivedOn!},
    {...entry,id:'euro',offerId:'other',amountCents:501},
  ]
  return state
}
const tap=(name:string)=>fireEvent.click(screen.getByRole('button',{name}))
beforeEach(()=>{
  vi.stubGlobal('ResizeObserver',class{observe(){}disconnect(){}})
  vi.spyOn(rewardRepository,'read').mockImplementation(sample)
})
afterEach(()=>{cleanup();vi.restoreAllMocks();vi.unstubAllGlobals()})

test('each tab keeps the calendar switch and shows only its applicable dated earnings and plans',()=>{
  const save=vi.spyOn(rewardRepository,'mutate')
  const {container}=render(<BankRewards user={user} viewMonth="2026-01"/>)
  const visible=()=>container.querySelector('.gfa-calendar')!.textContent
  const received=()=>Array.from(container.querySelectorAll('.gfa-grid [data-kind=received] strong'),n=>n.textContent)
  tap('日历')
  expect(visible()).toContain('Oak Bank')
  expect(visible()).toContain('Ride card')
  expect(visible()).toContain('Pine')
  tap('银行开户奖励')
  expect(received()).toEqual(['+$90.00','+$40.00'])
  expect(visible()).not.toContain('Future job')
  tap('列表')
  expect(container.querySelector('.gfa-calendar')).toBeNull()
  tap('日历')
  tap('长期活动')
  expect(received()).toEqual(['+$8.00','-$1.00'])
  expect(visible()).toContain('Elm')
  fireEvent.click(container.querySelector('[aria-label^="2026-01-04 "]')!)
  expect(container.querySelector('.gfa-day-panel')?.textContent).toContain('已归档')
  expect(container.querySelector('.gfa-day-panel .gfa-link')).toBeNull()
  expect(visible()).not.toContain('Future job')
  fireEvent.change(screen.getByLabelText('活动币种'),{target:{value:'EUR'}})
  expect(received()).toEqual(['+€5.01'])
  fireEvent.change(screen.getByLabelText('活动币种'),{target:{value:'USD'}})
  tap('兼职')
  expect(visible()).toContain('Future job')
  expect(visible()).not.toContain('Oak Bank')
  fireEvent.click(container.querySelector('[aria-label^="2026-01-12 "]')!)
  const receipts=container.querySelectorAll('.gfa-day-panel [data-kind=received] strong')
  expect(Array.from(receipts,n=>n.textContent)).toEqual(['+$2.00','+$4.00'])
  expect(container.querySelector('.gfa-day-panel')!.textContent).not.toContain('$82.00')
  fireEvent.click(container.querySelector<HTMLButtonElement>('.gfa-day-panel .gfa-link')!)
  expect(container.querySelector('.gfa-calendar')).toBeNull()
  expect(container.querySelector('.br-root')?.getAttribute('data-section')).toBe('jobs')
  expect(save).not.toHaveBeenCalled()
})

test('finance month and calendar stay in sync without passive navigation or date changes on tab switches',()=>{
  const onViewMonth=vi.fn()
  const renderMonth=(month:string)=><BankRewards user={{...user,language:'en'}} viewMonth={month} onViewMonth={onViewMonth}/>
  const {rerender,container}=render(renderMonth('2026-01'))
  tap('Side gigs')
  tap('Calendar')
  const month=()=>container.querySelector('.gfa-month h2')?.textContent
  expect(month()).toBe('January 2026')
  expect(onViewMonth).not.toHaveBeenCalled()
  tap('Next month')
  expect(onViewMonth).toHaveBeenCalledWith('2026-02')
  rerender(renderMonth('2026-02'))
  expect(month()).toBe('February 2026')
  expect(container.querySelector('.gfa-day-panel')?.textContent).toContain('Future job')
  tap('Recurring')
  expect(month()).toBe('February 2026')
  expect(container.querySelector('.gfa-calendar')!.textContent).not.toContain('Future job')
  rerender(renderMonth('2025-12'))
  expect(month()).toBe('December 2025')
  expect(onViewMonth).toHaveBeenCalledTimes(1)
  tap('Today')
  expect(onViewMonth).toHaveBeenLastCalledWith('2026-01')
  rerender(renderMonth('2026-01'))
  expect(container.querySelector('.gfa-grid [aria-pressed=true] time')?.getAttribute('dateTime')).toBe('2026-01-17')
  expect(container.querySelector('[aria-label="View"]')?.querySelectorAll('button')).toHaveLength(2)
  expect(screen.queryByRole('button',{name:'Weekly'})).toBeNull()
})

test('calendar respects finance date limits and explicit events can open a different month',()=>{
  const onViewMonth=vi.fn()
  const panel=(month:string)=><BankRewards user={user} viewMonth={month} onViewMonth={onViewMonth}/>
  const {container,rerender}=render(panel('2026-01'))
  fireEvent.click(container.querySelector<HTMLButtonElement>('.gfa-soon .gfa-event')!)
  expect(onViewMonth).toHaveBeenCalledWith('2026-02')
  rerender(panel('9999-12'))
  expect(screen.getByRole('button',{name:'下月'}).hasAttribute('disabled')).toBe(true)
  expect(container.querySelector('[dateTime="9999-12-31"]')).toBeTruthy()
  rerender(panel('0001-01'))
  expect(screen.getByRole('button',{name:'上月'}).hasAttribute('disabled')).toBe(true)
  expect(container.querySelector('[dateTime="0001-01-01"]')).toBeTruthy()
  expect(onViewMonth).toHaveBeenCalledTimes(1)
})
