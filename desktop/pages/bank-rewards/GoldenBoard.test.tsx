import React from 'react'
import {cleanup,fireEvent,render,screen} from '@testing-library/react'
import {afterEach,expect,test,vi} from 'vitest'
import {emptyState,emptyOffer,type RewardAccount,type RewardOffer} from '../../services/bank-rewards/types'
import {eligibility,qualificationProgress,accountStatus} from '../../services/bank-rewards/logic'
import GoldenBoard from './GoldenBoard'
import {overview} from './overviewModel'

vi.mock('../../components/FinanceArtwork',()=>({FinanceArtwork:({children}:{children:React.ReactNode})=>children}))
afterEach(cleanup)
const today='2026-12-19'
function fixture(params:Partial<RewardOffer>,posted=false){
 const state=emptyState('demo')
 const o:RewardOffer={...emptyOffer('demo'),bankName:'Stanford FCU',id:'o',bonusCents:30000,ddAmountMode:'total',applicationStatus:'opened',...params}
 const a:RewardAccount={id:'a',userId:'demo',offerId:'o',name:'',openedOn:'2026-11-19',closedOn:null,minHoldDays:null,notes:'',closureMethod:'',historyOnly:false,syncIncome:false,exchangeRate:null,incomeCurrency:'USD',createdAt:'',updatedAt:'',bonusReceivedCents:posted?10000:null,bonusReceivedOn:posted?'2026-12-12':null}
 state.offers=[o]
 state.accounts=[a]
 state.ddEvents=(['dd','debit','credit','dd'] as const).map((kind,i)=>({kind,id:String(i),accountId:a.id,userId:a.userId,date:i<3?'2026-11-26':'2026-12-09',amountCents:[250000,50000,30000,120000][i],qualifiedDirectDeposit:i===0,sourceNote:'demo'}))
 const row={o,a,e:eligibility(o,state,today),status:accountStatus(a,o,state,today),dd:qualificationProgress(a,o,state,today),safe:null}
 const open=vi.fn()
 const mount=()=>render(<GoldenBoard rows={[row]} allRows={[row]} state={state} currency="USD" today={today} act={vi.fn()} actions={()=>null} long={vi.fn()} sort={vi.fn()} toolbar={null} footer={null} empty={null} open={open} resetKey=""/>)
 return {state,row,mount,open}
}

test('opens a single compact schedule with separate DD, debit, credit, statement transactions and manual terms',()=>{
 const {mount,open}=fixture({cycleBasis:'calendar',rewardCycleCount:3,ddAmountCents:250000,cycleDebitCents:50000,cycleCreditCents:30000,transactionGoal:2,transactionMode:'periodic',transactionCycleBasis:'statement',transactionStatementDay:23,transactionCycleCount:3,additionalConditions:'核对电子账单'})
 const {container}=mount()
 const toggle=screen.getByRole('button',{name:/查看条件/})
 expect(container.querySelector('.gf-progress')).toBeNull()
 expect(container.querySelectorAll('.gf-schedule .br-condition-period[aria-label^="第 "]')).toHaveLength(3)
 expect(container.querySelector('.gf-schedule')?.textContent).toContain('借记卡消费')
 expect(container.querySelector('.gf-schedule')?.textContent).toContain('信用卡消费')
 expect(container.querySelectorAll('.gf-schedule [aria-label^="合格交易第 "].br-condition-period')).toHaveLength(1)
 fireEvent.click(toggle)
 expect(open).not.toHaveBeenCalled()
 const periods=container.querySelectorAll('.br-condition-period[aria-label^="第 "]')
 expect(periods).toHaveLength(3)
 expect(periods[0].getAttribute('data-status')).toBe('met')
 expect(periods[1].textContent).toContain('1,200')
 expect(periods[2].textContent).toContain('未开始')
 for(const p of periods)expect(p.querySelectorAll('progress')).toHaveLength(3)
 expect(container.querySelectorAll('[aria-label^="合格交易第 "].br-condition-period')).toHaveLength(3)
 expect(container.textContent).toContain('核对电子账单')
 fireEvent.click(screen.getByRole('button',{name:'查看完整条件'}))
 expect(open).toHaveBeenCalledOnce()
 fireEvent.click(toggle)
 expect(container.querySelector('.gf-progress')).toBeNull()
})

test('ALLY300 counts six periods and excludes unverified DD',()=>{
 const {mount,row}=fixture({bankName:'Ally Bank',cycleBasis:'calendar',cycleAnchor:'ally300_first_qualified_month',rewardCycleCount:6,ddAmountCents:100000})
 const {container}=mount()
 fireEvent.click(screen.getByRole('button',{name:/查看条件/}))
 expect(container.querySelectorAll('.br-condition-period')).toHaveLength(6)
 expect(row.dd.periods[1].deposits).toBe(0)
 expect(container.textContent).toContain('1 笔直存待核实')
})

test('partial receipts only contribute the remaining payout to calendar',()=>{
 const {mount,row,state}=fixture({ddAmountCents:100000,payoutDays:30,payoutAnchor:'qualification',payoutTiming:'within',payoutDayUnit:'calendar'},true)
 expect(row.status.key).toBe('active')
 expect(overview([row],state,today,'USD').pending).toBe(20000)
 const {container}=mount()
 const events=()=>container.querySelectorAll('.gf-calendar .gf-event').length
 fireEvent.click(screen.getByRole('button',{name:'收益到账'}))
 expect(events()).toBe(1)
 fireEvent.click(screen.getByRole('button',{name:'释放'}))
 expect(events()).toBe(0)
})

test('conflicting DD count and period rules cannot produce a qualifying display',()=>{
 const {row,mount}=fixture({cycleBasis:'calendar',rewardCycleCount:3,ddAmountCents:100000,ddCount:2})
 const {container}=mount()
 fireEvent.click(screen.getByRole('button',{name:/查看条件/}))
 expect(row.dd.done).toBe(false)
 expect(container.textContent).toContain('暂不判定')
 expect(container.querySelector('.br-condition-period')).toBeNull()
})
