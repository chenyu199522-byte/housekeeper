import { describe, expect, it } from 'vitest'
import type { Transaction, User } from '../types'
import { applyPayroll, payrollRows, validatePayrollOp } from './assistantPayroll'
import { driverJob, initialWork, linkedAmount, reviseWork, workRows } from './workIncome'

const salary = { kind: 'salary', effectiveDate: '2024-02-01', basis: 'annual', salaryCents: 6240000, cycle: 'biweekly' }
const wage = { kind: 'hourly', effectiveDate: '2024-02-01', rateCents: 2000, cycle: 'weekly' }
const shift = { date: '2024-02-02', start: '09:00', end: '17:00', breakMinutes: 30 }
function receipt(id: string, amount: number, patch: Partial<Transaction> = {}): Transaction {
  return { id, amount, date: '2024-02-29', type: 'income', description: 'Example', category: 'salary', userId: 'demo', ...patch }
}
function setup(...txs: Transaction[]) {
  const user = { id: 'demo', workIncome: initialWork() } as User
  let n = 0
  const apply = (id: string, action: string, data: object) =>
    applyPayroll(user, txs, { id, action, data }, 'entry-' + ++n).after
  return {
    user,
    txs,
    create: (id: string, data: object) => apply(id, 'create', data),
    shift: (data: object) => apply('hourly', 'shift', data),
    link: (id: string, transactionId: string, expectedAmountCents: number, date = shift.date) =>
      apply(id, 'link', { transactionId, expectedAmountCents, date }),
    periods: (day?: string) => payrollRows(user, txs, 'payrollPeriods', day),
    versions: (day?: string) => payrollRows(user, txs, 'payroll', day),
  }
}

describe('payroll history and estimates', () => {
  it.each([['monthly', 520000], ['semimonthly', 260000], ['biweekly', 240000], ['weekly', 120000]])(
    'matches desktop per-cycle cents for %s without writing income', (cycle, grossCents) => {
      const a = setup()
      a.create('salary', { ...salary, cycle })
      expect(a.periods('2024-02-08')[0]).toMatchObject({ grossCents, receivedCents: 0, shiftCount: 0 })
      expect(a.user.workIncome?.entries).toEqual([])
      expect(a.user.workIncome?.links).toEqual([])
      expect(a.txs).toEqual([])
    })
  it('uses actual leap-month days and clips the old version on the exact switch date', () => {
    const a = setup()
    a.create('salary', { ...salary, basis: 'monthly', cycle: 'monthly', salaryCents: 290000 })
    a.create('hourly', { ...wage, replaces: 'salary', effectiveDate: '2024-02-11' })
    a.create('driver', { kind: 'driver', replaces: 'hourly', effectiveDate: '2024-03-01' })
    expect(a.periods('2024-01-31')).toEqual([])
    expect(a.periods('2024-02-10')[0]).toMatchObject({ grossCents: 100000, periodEnd: '2024-02-10' })
    expect(a.periods('2024-02-11')[0]).toMatchObject({ grossCents: 0, periodStart: '2024-02-11', periodEnd: '2024-02-17' })
    expect(a.versions('2024-03-01')).toMatchObject([{ kind: 'driver', active: true }])
    expect(a.periods('2024-03-01')).toEqual([])
    expect(() => a.create('late', { ...salary, replaces: 'driver' })).toThrow()
    expect(() => a.shift(shift)).toThrow()
    expect(() => a.shift({ ...shift, date: '2024-03-01' })).toThrow()
    expect(a.versions()).toHaveLength(3)
  })
  it('leaves a preexisting driver job intact, including its configured platforms', () => {
    const a = setup()
    const driver = driverJob()
    driver.config.platforms = 'lyft'
    a.user.workIncome = reviseWork(a.user.workIncome!, driver)
    a.create('driver1', { kind: 'driver', effectiveDate: '2024-01-01' })
    a.create('salary', { ...salary, replaces: 'driver1' })
    a.create('driver2', { kind: 'driver', replaces: 'salary', effectiveDate: '2024-03-01' })
    expect(a.user.workIncome.jobs.filter(j => j.kind === 'driver')).toEqual([driver])
    expect(a.versions('2024-02-29')[0].id).toBe('salary')
  })
  it('groups overnight shifts on their starting day and rejects overlapping shifts or invalid breaks', () => {
    const a = setup()
    a.create('hourly', wage)
    const overnight = { ...shift, date: '2024-02-07', start: '22:30', end: '02:00' }
    expect(a.shift(overnight)).toMatchObject({ minutes: 180, grossCents: 6000, periodEnd: '2024-02-07' })
    expect(() => a.shift({ ...shift, date: '2024-02-08', start: '01:30' })).toThrow()
    expect(() => a.create('driver', { kind: 'driver', replaces: 'hourly', effectiveDate: '2024-02-08' })).toThrow()
    for (const breakMinutes of [480, 481, -1, 0.25, null]) expect(() => a.shift({ ...shift, breakMinutes })).toThrow()
    expect(a.periods('2024-02-08')[0].minutes).toBe(0)
    expect(a.txs).toHaveLength(0)
  })
  it('refuses unspecified dates, mixed templates and invalid units', () => {
    for (const data of [
      { ...wage, effectiveDate: undefined }, { ...wage, effectiveDate: '2023-02-29' },
      { ...salary, basis: 'gross' }, { ...wage, rateCents: 0.1 }, { ...salary, rateCents: 100 },
      { ...salary, cycle: 'twice' }, { ...wage, kind: 'driver' },
    ]) expect(() => validatePayrollOp({ action: 'create', data })).toThrow()
  })
})

describe('existing payroll receipts', () => {
  it('requires USD for payroll and leaves non-USD ledgers untouched', () => {
    const a = setup()
    a.user.currency = 'EUR' as User['currency']
    expect(() => a.create('salary', salary)).toThrow(/美元/)
    expect(a.user.workIncome).toEqual(initialWork())
  })
  it('keeps desktop job edits and shifts in their original effective periods', () => {
    const a = setup()
    a.create('hourly', wage)
    a.create('driver', { kind: 'driver', replaces: 'hourly', effectiveDate: '2024-02-16' })
    const state = a.user.workIncome!
    const [job] = state.jobs
    expect(() => workRows({ ...state, jobs: state.jobs.slice(1) })).toThrow()
    for (const patch of [{ rate: '30' }, { cycle: '每月' }]) {
      expect(() => reviseWork(state, { ...job, config: { ...job.config, ...patch } })).toThrow()
    }
    const entry = { id: 'native', jobId: job.id, date: '2024-02-01', title: '夜班',
      values: { start: '22:00', end: '02:00', paid: '待收款', rate: '20', factor: '1.5' } }
    const edited = reviseWork(state, entry)
    expect(edited.entries[0].values.payrollPeriod).toBe('2024-02-01')
    expect(() => reviseWork(edited, { ...entry, date: '2024-02-08' })).toThrow()
    expect(() => reviseWork(edited, { ...entry, id: 'outside', date: '2024-02-15' })).toThrow()
    expect(() => reviseWork(edited, { ...entry, id: 'wrong', date: '2024-02-16' })).toThrow()
    expect(() => reviseWork(edited, { ...entry, id: 'overlap', date: '2024-02-02',
      values: { ...entry.values, start: '01:00' } })).toThrow()
    expect(reviseWork(edited, { ...entry, title: '交接班' }).entries[0].title).toBe('交接班')
    expect(reviseWork(edited, { remove: entry.id }).entries).toHaveLength(0)
  })
  it('prevents editing or deleting any shift allocated to a single transaction', () => {
    const a = setup(receipt('payment', 200))
    a.create('hourly', wage)
    a.shift(shift)
    a.shift({ ...shift, date: '2024-02-04' })
    a.link('hourly', 'payment', 20000)
    const state = a.user.workIncome!
    for (const entry of state.entries) {
      expect(() => reviseWork(state, { remove: entry.id })).toThrow(/解除/)
      expect(() => reviseWork(state, { ...entry, date: '2024-02-05' })).toThrow(/解除/)
      expect(() => reviseWork(state, { ...entry, values: { ...entry.values, break: '20' } })).toThrow(/解除/)
    }
    expect(workRows({ ...state, links: [] }).map(r => r.received)).toEqual([0, 0])
  })
  it('allocates one complete deposit across shifts, supports partial pay and never creates a transaction', () => {
    const a = setup(receipt('payment', 200), receipt('rest', 100), receipt('too-much', 0.01))
    const original = structuredClone(a.txs)
    a.create('hourly', wage)
    const first = a.shift(shift), second = a.shift({ ...shift, date: '2024-02-04' })
    expect(a.periods(shift.date)[0]).toMatchObject({ grossCents: 30000, receivedCents: 0, shiftCount: 2, minutes: 900 })
    a.link('hourly', 'payment', 20000)
    expect(a.user.workIncome!.links).toHaveLength(1)
    expect(linkedAmount(a.user.workIncome!, first.id, 'income')).toBe(15000)
    expect(linkedAmount(a.user.workIncome!, second.id, 'income')).toBe(5000)
    expect(workRows(a.user.workIncome!).map(r => r.received)).toEqual([150, 50])
    expect(() => a.link('hourly', 'payment', 20000)).toThrow()
    a.link('hourly', 'rest', 10000)
    expect(() => a.link('hourly', 'too-much', 1)).toThrow()
    expect(a.periods(shift.date)[0]).toMatchObject({ grossCents: 30000, receivedCents: 30000, needsReview: false })
    expect(a.txs).toEqual(original)
    a.txs[0].amount = 210
    expect(a.periods(shift.date)[0]).toMatchObject({ receivedCents: 10000, needsReview: true })
  })
  it('never rewrites settled salary when switching and never accepts another user’s income', () => {
    const a = setup(receipt('ok', 1000), receipt('not-owned', 1000, { userId: 'other' }),
      receipt('expense', 1000, { type: 'expense' }), receipt('cashback', 1000, { incomeType: 'cashback' }))
    a.create('salary', salary)
    for (const tx of ['not-owned', 'expense', 'cashback']) expect(() => a.link('salary', tx, 100000)).toThrow()
    expect(() => a.link('salary', 'ok', 99000)).toThrow()
    expect(a.user.workIncome?.entries).toHaveLength(0)
    a.link('salary', 'ok', 100000)
    expect(() => a.link('salary', 'ok', 100000, '2024-02-16')).toThrow()
    expect(() => a.create('driver', { replaces: 'salary', effectiveDate: '2024-02-12', kind: 'driver' })).toThrow()
    a.create('driver', { replaces: 'salary', effectiveDate: '2024-02-15', kind: 'driver' })
    expect(workRows(a.user.workIncome!)).toMatchObject([{ gross: 2400, received: 1000, due: 1400 }])
  })
  it('rejects duplicate bank evidence across distinct transaction IDs', () => {
    const source = { sourceType: 'statement_import' as const, sourceId: 'bank-1' }
    const a = setup(receipt('a', 200, source), receipt('b', 200, source))
    a.create('salary', salary)
    expect(() => a.link('salary', 'a', 20000)).toThrow()
    expect(a.user.workIncome?.links).toEqual([])
  })
})
