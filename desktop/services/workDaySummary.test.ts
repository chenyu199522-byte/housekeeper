import { afterEach, expect, it } from 'vitest'
import type { User } from '../types'
import { prepareAssistantWorkDraft } from './assistantOperationalRecords'
import { assistantQueryCapabilities, queryAssistantRecordsWithOfferIds } from './assistantQuery'
import { localDateKey } from './localDate'
import { LedgerEngine } from './ub-ledger/engine'
import { syncUberIncome } from './ub-ledger/financeSync'
import { emptyUBState } from './ub-ledger/state'
import { initialWork, type WorkState } from './workIncome'

const owner = 'simulated-workday'
const user = { id: owner, username: 'fixture', currency: 'USD', financeAccounts: [{ id: 'test-bank' }] } as User
const date = '2024-03-04', tomorrow = '2024-03-05', payday = '2024-03-08'
const schedule = { start: '09:00', end: '17:30', breakMinutes: 30 }
const save = (table: string, rows: unknown[]) => localStorage.setItem('chronos_' + table, JSON.stringify(rows))
const query = async (workIncome: WorkState, filters = {}, module = 'workDaySummary', external = true) =>
  (await queryAssistantRecordsWithOfferIds({ ...user, workIncome },
    { module, ...filters }, external)).records
afterEach(() => localStorage.clear())

function hourly(): WorkState {
  return {
    ...initialWork(),
    jobs: [{ id: 'wh', kind: 'hourly', name: 'Warehouse', config: { rate: '23', factor: '1.5', cycle: '每周' } }],
    payroll: [{ id: 'wh', jobId: 'wh', trackId: 'wh', kind: 'hourly', effectiveDate: date, cycle: 'weekly',
      rateCents: 2300, schedule, normalMinutes: 480, overtimeMultiplier: 1.5 }],
    entries: [
      { id: 'shift1', jobId: 'wh', date, title: 'Overnight', values: { start: '17:00', end: '04:00',
        rate: '23', factor: '1.5', extra: '3', paid: '待收款', payrollPeriod: date } },
      { id: 'shift2', jobId: 'wh', date: tomorrow, title: 'Second day', values: { netMinutes: '480',
        rate: '23', factor: '1.5', paid: '待收款', payrollPeriod: date } },
    ],
  }
}

function driver(cashTipIncome = 0) {
  const engine = new LedgerEngine({ ...emptyUBState(owner), mode: 'unified' })
  engine.saveDaily(prepareAssistantWorkDraft({ date, platform: 'uber', totalIncome: 70, cashTipIncome }, undefined, engine.state))
  return engine.state
}

it('advertises a single-day read only to external assistants and rejects ambiguous profiles', async () => {
  const caps = assistantQueryCapabilities(true)
  expect(caps.workDaySummary).toMatchObject({ readOnly: true, dateScope: 'singleDay' })
  expect(assistantQueryCapabilities()).not.toHaveProperty('workDaySummary')
  await expect(query(initialWork(), {}, 'workDaySummary', false)).rejects.toThrow()
  await expect(query(initialWork(), { from: date })).rejects.toThrow()
  await expect(query(initialWork(), { date: '2024-02-31' })).rejects.toThrow()
  expect(await query(initialWork())).toMatchObject([{ id: localDateKey(), combinedCents: 0 }])
  save('ub_ledger', [driver(), driver()])
  await expect(query(initialWork(), { date })).rejects.toThrow(/重复/)
})

it('reads overnight overtime and actual driver reports once, ignoring other users and unworked schedules', async () => {
  const state = hourly(), ledger = driver()
  save('ub_ledger', [{ ...ledger, userId: 'different' }, ledger])
  const before = JSON.stringify([state, localStorage])
  expect(await query(state, { date })).toMatchObject([{
    id: date, date, hourlyGrossCents: 28750, platformRecordedCents: 7000, combinedCents: 35750,
    linkedPayReceivedCents: 0, platformOutstandingCents: 7000, cashTipsCents: 0,
    hourlyJobs: [{ jobId: 'wh', name: 'Warehouse', minutes: 660, shiftCount: 1, grossCents: 28750 }],
    platforms: [{ platform: 'uber', recordedCents: 7000, outstandingCents: 7000 }],
  }])
  expect(await query(state, { date: tomorrow })).toMatchObject([{ combinedCents: 18400 }])
  expect(await query(state, { date: payday })).toMatchObject([{ hourlyJobs: [], combinedCents: 0 }])
  expect(JSON.stringify([state, localStorage])).toEqual(before)
  expect(await query(state, { date }, 'payroll')).toMatchObject([{ schedule, normalMinutes: 480, overtimeMultiplier: 1.5 }])
  expect(await query(state, { date }, 'payrollShifts')).toMatchObject([{
    revision: state.revision, name: 'Warehouse', regularMinutes: 480, overtimeMinutes: 180,
    overtimeHours: 3, overtimeMultiplier: 1.5, regularCents: 18400, overtimeCents: 10350,
  }])
  expect(await query(state, { date }, 'payrollPeriods')).toMatchObject([{ regularCents: 36800, overtimeCents: 10350 }])
})

it('shows only valid linked income on its actual posting date, once even for a split over two shifts', async () => {
  const state = hourly()
  const tx = { id: 'split', userId: owner, date: payday, type: 'income', amount: 350, incomeType: 'salary' }
  state.links.push({ id: tx.id, entryId: 'shift1', type: 'income', cents: 35000, postedDate: payday,
    allocations: [{ entryId: 'shift1', cents: 28750 }, { entryId: 'shift2', cents: 6250 }] })
  save('transactions', [tx, { ...tx, userId: 'different' }, { ...tx, id: 'unlinked' }])
  expect(await query(state, { date })).toMatchObject([{ linkedPayReceivedCents: 0, hourlyGrossCents: 28750 }])
  expect(await query(state, { date: payday })).toMatchObject([{
    combinedCents: 0, linkedPayReceivedCents: 35000, payReceipts: [{ transactionId: 'split', amountCents: 35000 }],
  }])
  for (const rows of [[{ ...tx, userId: 'different' }], [{ ...tx, amount: 300 }], [tx, tx]]) {
    save('transactions', rows)
    expect(await query(state, { date: payday })).toMatchObject([{ linkedPayReceivedCents: 0, needsReview: true }])
  }
})

it('treats cash tips as included, separates payout date from work date, and does not infer legacy settlement status', async () => {
  const ledger = driver(5)
  ledger.settlements = [{ id: 'partial', platform: 'uber', paidOn: payday, amount: 30, notes: '',
    allocations: [{ dailyId: ledger.daily[0].id, amount: 30 }] }]
  save('ub_ledger', [ledger])
  expect(await query(initialWork(), { date })).toMatchObject([{
    combinedCents: 7500, platformRecordedCents: 7500, cashTipsCents: 500, platformOutstandingCents: 4000,
    platforms: [{ allocatedCents: 3000, paidOnDateCents: 0 }],
  }])
  expect(await query(initialWork(), { date: payday })).toMatchObject([{
    combinedCents: 0, linkedPayReceivedCents: 0, platforms: [{ paidOnDateCents: 3000, recordedCents: 0 }],
  }])
  save('ub_ledger', [{ ...ledger, mode: undefined, settlements: undefined }])
  expect(await query(initialWork(), { date })).toMatchObject([{ platformOutstandingCents: null }])
})

it('仓库上完夜班，Uber 和 Lyft 各跑了 70，另收现金小费 5，下日提现只结 Uber', async () => {
  const state = hourly()
  state.jobs[0].config.payrollName = '仓库'
  const engine = new LedgerEngine({ ...emptyUBState(owner), mode: 'unified' })
  for (const platform of ['uber', 'lyft'] as const) {
    const draft = { date, platform, totalIncome: 70, cashTipIncome: platform === 'uber' ? 5 : 0,
      workTime: platform === 'uber' ? '3.30' : '2.15', workTimeManuallyAdjusted: true }
    engine.saveDaily(prepareAssistantWorkDraft(draft, undefined, engine.state))
  }
  const ledger = engine.state, id = ledger.daily.find(r => r.platform === 'uber')!.id
  ledger.settlements = [{ id: 'payout', platform: 'uber', paidOn: tomorrow, amount: 70, notes: '',
    allocations: [{ dailyId: id, amount: 70 }] }]
  save('ub_ledger', [ledger])
  const txs = syncUberIncome(ledger, [], user)
  expect(txs).toHaveLength(3)
  save('transactions', txs)
  expect(await query(state, { date })).toMatchObject([{
    combinedCents: 43250, hourlyMinutes: 660, hourlyJobs: [{ name: '仓库' }],
    platformRecordedCents: 14500, platformMinutes: 345, cashTipsCents: 500, platformOutstandingCents: 7000,
    timeReview: { status: 'unverified', platformMinutes: 345, overlaps: [] },
    platforms: [{ platform: 'uber', minutes: 210, recordedCents: 7500, outstandingCents: 0 },
      { platform: 'lyft', minutes: 135, recordedCents: 7000, outstandingCents: 7000 }],
  }])
  expect(await query(state, { date: tomorrow })).toMatchObject([{
    combinedCents: 18400, linkedPayReceivedCents: 0, platforms: [{ platform: 'uber', paidOnDateCents: 7000 }],
  }])
})

it('matches only linked driver statements, never adds a second identical settlement, and flags conflicting evidence', async () => {
  const ledger = driver(5)
  const dailyId = ledger.daily[0].id
  const txs = syncUberIncome(ledger, [], user)
  const income = txs.find(tx => tx.sourceId === String(dailyId))!
  income.statementLines = [{ key: 'simulated', date: tomorrow, amountCents: 3000, accountId: 'test-bank',
    fingerprint: 'evidence', merchant: 'Test' }]
  save('transactions', txs)
  for (const manual of [0, 30, 40]) {
    ledger.settlements = manual ? [{ id: 'manual', platform: 'uber', paidOn: tomorrow, amount: manual, notes: '',
      allocations: [{ dailyId, amount: manual }] }] : []
    save('ub_ledger', [ledger])
    const conflict = manual === 40
    expect(await query(initialWork(), { date })).toMatchObject([{
      combinedCents: 7500, needsReview: conflict, platformOutstandingCents: conflict ? null : 4000,
    }])
    expect(await query(initialWork(), { date }, 'workIncome')).toMatchObject([{
      remainingSettlementUsd: conflict ? null : 40, settlementStatus: conflict ? '待核对' : '部分结算',
    }])
    expect(await query(initialWork(), { date: tomorrow })).toMatchObject([{
      combinedCents: 0, platforms: [{ paidOnDateCents: conflict ? null : 3000 }],
    }])
  }
  ledger.settlements = [{ id: 'manual', platform: 'uber', paidOn: tomorrow, amount: 30, notes: '', allocations: [] }]
  save('ub_ledger', [ledger])
  expect(await query(initialWork(), { date: tomorrow })).toMatchObject([{
    combinedCents: 0, needsReview: true, platforms: [{ paidOnDateCents: null }],
  }])
})

it('日报的周累计和休息日补发都只计本次差额，提现入卡没有分配依据时不抵消日报', async () => {
  const engine = new LedgerEngine({ ...emptyUBState(owner), mode: 'unified' })
  for (const data of [{ date, weeklyCumulative: 70 }, { date: tomorrow, weeklyCumulative: 75, isRestDay: true }]) {
    engine.saveDaily(prepareAssistantWorkDraft({ ...data, platform: 'uber' }, undefined, engine.state))
  }
  engine.state.settlements = [{ id: 'unallocated', platform: 'uber', paidOn: tomorrow,
    amount: 70, allocations: [], notes: '' }]
  save('ub_ledger', [engine.state])
  expect(await query(initialWork(), { date: tomorrow })).toMatchObject([{
    combinedCents: 500, platformOutstandingCents: 500, platforms: [{ paidOnDateCents: 7000 }],
  }])
})

it('shows only active salary terms without accruing a daily amount; distinguishes a missing cost from zero', async () => {
  const state = initialWork()
  state.jobs.push(
    { id: 'salary', kind: 'salary', name: 'Office', config: { salary: '4200', cycle: '每月', basis: '月薪', payday: '1' } },
    { id: 'business', kind: 'business', name: 'Studio', config: { mode: '经营收支', cycle: '每月' } },
  )
  state.payroll = [{ id: 'salary', jobId: 'salary', kind: 'salary', effectiveDate: date, cycle: 'monthly',
    salaryCents: 420000, basis: 'monthly' }]
  for (const [id, businessCost] of [['unknown', ''], ['free', '0'], ['loss', '120']]) {
    state.entries.push({ id, jobId: 'business', date, title: id, values: { businessGross: '100', businessCost } })
  }
  expect(await query(state, { date: '2024-03-03' })).toMatchObject([{ salaryJobs: [] }])
  expect(await query(state, { date })).toMatchObject([{
    salaryJobs: [{ jobId: 'salary', monthlyCents: 420000 }], businessGrossCents: 30000, businessNetCents: null,
    businessKnownNetCents: 8000, combinedCents: 8000, needsReview: true,
    businessJobs: [{ costCents: null, netCents: null }, { costCents: 0, netCents: 10000 }, { netCents: -2000 }],
  }])
})

it('counts a legacy sale net of allocated purchase cost and fees, never deducting the inventory purchase twice', async () => {
  const state = initialWork()
  state.jobs.push({ id: 'inventory', name: 'Store', kind: 'business', config: {} })
  const base = { product: 'A', store: 'B', quantity: '1', fee: '1' }
  state.entries.push(
    { id: 'purchase', jobId: 'inventory', date, title: 'Stock', values: { ...base, kind: '买入', price: '5' } },
    { id: 'sale', jobId: 'inventory', date, title: 'Sale', values: { ...base, kind: '卖出', lot: 'purchase', price: '10' } },
  )
  expect(await query(state, { date })).toMatchObject([{ businessGrossCents: 1000, businessNetCents: 300,
    combinedCents: 300, businessJobs: [{ entryId: 'sale', costCents: 700 }] }])
})

it('keeps reporting groups distinct from confirmed pay cycles and exposes business entry and period amounts', async () => {
  const state = initialWork()
  state.jobs.push({ id: 'gift', kind: 'business', name: 'Gift Cards', config: {
    mode: '经营收支', cycle: '每月', groupingOnly: '1',
  } })
  state.payroll = [{ id: 'gift', jobId: 'gift', trackId: 'gift', kind: 'business', effectiveDate: date,
    cycle: 'monthly', groupingOnly: true }]
  state.entries.push({ id: 'sale', date, jobId: 'gift', title: 'Synthetic gift card',
    values: { businessGross: '120', businessCost: '100', payrollPeriod: date } })
  expect(await query(state, { date }, 'payroll')).toMatchObject([{ cycle: null, groupingOnly: true, trackId: 'gift' }])
  expect(await query(state, { date }, 'businessEntries')).toMatchObject([{ revision: state.revision, note: 'Synthetic gift card', grossCents: 12000,
    costCents: 10000, netCents: 2000 }])
  expect(await query(state, { date }, 'payrollPeriods')).toMatchObject([{
    cycle: null, groupingOnly: true, businessCostCents: 10000, businessNetCents: 2000,
  }])
  expect(await query(state, { date })).toMatchObject([{ combinedCents: 2000 }])
})

it('跨岗位晚班和次日早班重叠，仅提示钟表交集，保留每个工作日的收入', async () => {
  const state = hourly()
  state.jobs[0].config.payrollName = '仓库'
  state.jobs.push({ id: 'desk', kind: 'hourly', name: '前台', config: { rate: '20', factor: '1' } })
  state.entries[0].values = { start: '22:00', end: '02:30', break: '30', rate: '23', paid: '待收款',
    factor: '1.5', payrollPeriod: date }
  state.entries[1] = { id: 'morning', jobId: 'desk', date: tomorrow, title: 'Morning',
    values: { start: '01:15', end: '05:15', rate: '20', factor: '1', paid: '待收款' } }
  state.entries.reverse()
  const expected = {
    status: 'overlap', basis: 'clockWindows', breakPlacementUnknown: true,
    overlaps: [{ firstShiftId: 'shift1', secondShiftId: 'morning', firstJob: '仓库', secondJob: '前台',
      firstDate: date, secondDate: tomorrow, overlapMinutes: 75, breakPlacementUnknown: true,
      overlapStart: tomorrow + 'T01:15', overlapEnd: tomorrow + 'T02:30' }],
  }
  expect(await query(state, { date })).toMatchObject([{ timeReview: expected, hourlyMinutes: 240, combinedCents: 9200 }])
  expect(await query(state, { date: tomorrow })).toMatchObject([{ timeReview: expected, hourlyMinutes: 240, combinedCents: 8000 }])
  expect(await query(state, { date: payday })).toMatchObject([{ timeReview: { status: 'none', overlaps: [] } }])
  state.entries[0].values.start = '02:30'
  expect(await query(state, { date })).toMatchObject([{ timeReview: { status: 'clear', overlaps: [] } }])
  expect(await query(state, { date: tomorrow })).toMatchObject([{ timeReview: { status: 'clear', overlaps: [] } }])
})

it('两份工作同日同时段同额各计一次，净工时不猜时间范围', async () => {
  const state = hourly()
  state.jobs.push({ ...state.jobs[0], id: 'other', name: 'Desk' })
  state.entries.push({ ...state.entries[0], id: 'shift3', jobId: 'other' })
  expect(await query(state, { date })).toMatchObject([{
    combinedCents: 57500, hourlyMinutes: 1320,
    timeReview: { status: 'overlap', overlaps: [{ overlapMinutes: 660, breakPlacementUnknown: false }] },
  }])
  expect(await query(state, { date: tomorrow })).toMatchObject([{
    timeReview: { status: 'unverified', durationOnlyShiftIds: ['shift2'], overlaps: [] },
  }])
})

it('仓库17:00至19:00，Uber 18:30至21:30，只提示30分钟窗口交集，不折减工资和平台收入', async () => {
  const state = hourly()
  state.entries = [{ id: 'evening', date, jobId: 'wh', title: 'Evening',
    values: { start: '17:00', end: '19:00', rate: '23', factor: '1.5', paid: '待收款', payrollPeriod: date } }]
  const engine = new LedgerEngine({ ...emptyUBState(owner), mode: 'unified' })
  const { record } = engine.saveDaily(prepareAssistantWorkDraft({
    date, platform: 'uber', totalIncome: 70, departureTime: '18:30', arrivalTime: '21:30',
  }, undefined, engine.state))
  save('ub_ledger', [engine.state])
  expect(await query(state, { date })).toMatchObject([{
    hourlyGrossCents: 4600, platformRecordedCents: 7000, combinedCents: 11600, hourlyMinutes: 120, platformMinutes: 180,
    timeReview: { status: 'overlap', windowOnly: true, overlaps: [{ firstJob: 'Warehouse', secondJob: 'Uber',
      secondShiftId: 'workIncome:' + record.id, secondJobId: 'platform:uber', includesPlatformWindow: true,
      overlapStart: date + 'T18:30', overlapEnd: date + 'T19:00', overlapMinutes: 30 }] },
  }])
  state.entries[0].values.end = '18:30'
  expect(await query(state, { date })).toMatchObject([{ timeReview: { status: 'clear', overlaps: [] } }])
})

it('跨午夜的平台与平台、平台与次日时薪分别提示，手填时长不替代出发和返回时间', async () => {
  const state = hourly()
  state.entries = [{ id: 'morning', date: tomorrow, jobId: 'wh', title: 'Morning',
    values: { start: '01:15', end: '03:15', rate: '23', factor: '1.5', paid: '待收款', payrollPeriod: date } }]
  const engine = new LedgerEngine({ ...emptyUBState(owner), mode: 'unified' })
  engine.saveDaily(prepareAssistantWorkDraft({ date, platform: 'uber', departureTime: '22:00', arrivalTime: '02:00',
    workTimeManuallyAdjusted: true, workTime: '1.15', totalIncome: 80 }, undefined, engine.state))
  engine.saveDaily(prepareAssistantWorkDraft({ date: tomorrow, platform: 'lyft', departureTime: '00:10',
    arrivalTime: '01:00', totalIncome: 20 }, undefined, engine.state))
  save('ub_ledger', [engine.state])
  const overlaps = [
    { firstJob: 'Uber', secondJob: 'Lyft', overlapMinutes: 50, includesPlatformWindow: true },
    { firstJob: 'Uber', secondJob: 'Warehouse', overlapMinutes: 45, includesPlatformWindow: true },
  ]
  expect(await query(state, { date })).toMatchObject([{
    combinedCents: 8000, platformMinutes: 75, timeReview: { status: 'overlap', windowOnly: true, overlaps },
  }])
  expect(await query(state, { date: tomorrow })).toMatchObject([{
    combinedCents: 6600, platformMinutes: 50, hourlyMinutes: 120, timeReview: { status: 'overlap', overlaps },
  }])
})

it('平台起止缺一项，或仅有时长，不反推另一时刻', async () => {
  for (const times of [{ departureTime: '18:30' }, { arrivalTime: '21:30' }, {}]) {
    const engine = new LedgerEngine({ ...emptyUBState(owner), mode: 'unified' })
    const { record } = engine.saveDaily(prepareAssistantWorkDraft({
      date, platform: 'uber', totalIncome: 70, workTimeManuallyAdjusted: true, workTime: '3.00', ...times,
    }, undefined, engine.state))
    save('ub_ledger', [engine.state])
    expect(await query(initialWork(), { date })).toMatchObject([{
      combinedCents: 7000, platformMinutes: 180,
      timeReview: { status: 'unverified', durationOnlyShiftIds: ['workIncome:' + record.id], overlaps: [] },
    }])
  }
})
