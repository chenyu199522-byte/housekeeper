import { describe, expect, it } from 'vitest'
import {
  cashFor, driverJob, initialWork, nextPayrollVersion, payrollCycles, platformId, reviseWork, workRows,
  type PayrollVersion, type Values, type WorkEntry, type WorkJob, type WorkState,
} from './workIncome'

const first = '2026-12-01'
const hourly = (id: string, changes: Partial<PayrollVersion> = {}): PayrollVersion => ({
  id, jobId: id, trackId: id, kind: 'hourly', cycle: 'weekly', effectiveDate: first, rateCents: 2300, ...changes,
})
function book(...payroll: PayrollVersion[]): WorkState {
  const jobs = payroll.map((v): WorkJob => {
    if (v.kind === 'driver') return driverJob()
    const cycle = payrollCycles[v.cycle!]
    const config: Values = v.kind === 'business'
      ? { mode: '经营收支', cycle }
      : { rate: '23', factor: '1.5', cycle }
    return { id: v.id, kind: v.kind, name: v.id, config }
  })
  return { ...initialWork(), jobs, payroll }
}
const shift = (id: string, jobId: string, values: Values, date = first): WorkEntry => ({
  id, jobId, title: '模拟班次', date, values: { rate: '23', factor: '1.5', paid: '待收款', ...values },
})
const normal = { start: '08:00', end: '16:00' }
const duration = { netMinutes: '660', extraMinutes: '180' }

describe('独立工作档案与按分钟计薪', () => {
  it('不同岗位同时段同额保留，平台和其他岗位的版本不截断原岗位', () => {
    const a = hourly('A')
    const b = hourly('B')
    const driver: PayrollVersion = { id: 'D', trackId: 'D', jobId: platformId, kind: 'driver', effectiveDate: first }
    const a2 = hourly('A2', { trackId: 'A', effectiveDate: '2026-12-10' })
    let state = book(a, b, driver, a2)
    expect(nextPayrollVersion(state.payroll!, a)).toEqual(a2)
    expect(nextPayrollVersion(state.payroll!, b)).toBeUndefined()
    state = reviseWork(state, shift('1', 'A', normal))
    state = reviseWork(state, shift('2', 'B', normal))
    state = reviseWork(state, shift('3', 'A', normal, '2026-12-02'))
    state = reviseWork(state, shift('4', 'B', normal, '2026-12-11'))
    expect(workRows(state).map(r => r.gross)).toEqual([184, 184, 184, 184])
    expect(() => reviseWork(state, shift('5', 'A', normal, '2026-12-10'))).toThrow(/生效范围/)
    expect(() => reviseWork(state, shift('5', 'A', { start: '21:00', end: '01:00' }, '2026-12-09'))).toThrow(/跨夜/)
    expect(() => reviseWork(state, shift('5', 'A', normal))).toThrow(/重叠/)
  })

  it('旧资料仍按原顺序切换，不受插入的独立岗位影响', () => {
    const old = hourly('old', { trackId: undefined })
    const next = hourly('new', { trackId: undefined, effectiveDate: '2026-12-03' })
    const state = book(old, hourly('elsewhere'), next)
    expect(nextPayrollVersion(state.payroll!, old)).toEqual(next)
    const saved = reviseWork(state, shift('1', 'old', { start: '23:00', end: '02:00', extra: '0.25' }))
    expect(workRows(saved)[0]).toMatchObject({ minutes: 180, gross: 71.88 })
    expect(() => reviseWork(saved, shift('2', 'old', normal, '2026-12-04'))).toThrow(/生效范围/)
    expect(() => workRows(book(next, old))).toThrow(/生效日/)
    expect(() => workRows(book(hourly('A'), hourly('B', { trackId: 'A' })))).toThrow(/生效日/)
    expect(() => workRows(book(hourly('B', { trackId: 'missing' })))).toThrow(/生效日/)
  })

  it('日程只作模板，普通长班不推断加班。手报净时长可更正且不生成收款', () => {
    const state = book(hourly('A', { normalMinutes: 480, overtimeMultiplier: 1.5,
      schedule: { start: '19:00', end: '03:30', breakMinutes: 30 } }))
    expect(workRows(state)).toEqual([])
    const saved = reviseWork(state, shift('1', 'A', { netMinutes: '660' }))
    expect(workRows(saved)[0].gross).toBe(253)
    const corrected = reviseWork(saved, shift('1', 'A', duration))
    const rows = workRows(corrected)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ gross: 287.5, received: 0, due: 287.5, minutes: 660,
      values: { regularPay: '184', extraPay: '103.5' } })
    expect(cashFor(corrected.jobs[0], rows[0])).toEqual({ income: 0, expense: 0 })
    expect(() => reviseWork(corrected, shift('2', 'A', normal))).toThrow(/更正/)
    expect(() => reviseWork(corrected, shift('2', 'A', duration))).toThrow(/更正/)
  })

  it('跨夜与净时长的 1 分钟加班同价，先分别舍入再加小费', () => {
    const state = book(hourly('A', { groupingOnly: true, cycle: 'monthly' }))
    for (const timing of [{ start: '21:00', end: '05:31', break: '30' }, { netMinutes: '481' }]) {
      const saved = reviseWork(state, shift('1', 'A', { ...timing, extraMinutes: '1', tips: '1.23' }))
      expect(workRows(saved)[0]).toMatchObject({ gross: 185.81, minutes: 481,
        values: { regularPay: '184', extraPay: '0.58' } })
    }
    for (const bad of [{ ...duration, extra: '3' }, { netMinutes: '1440' }, { netMinutes: '0' },
      { ...duration, break: '1' }, { ...duration, ...normal }, { ...duration, extraMinutes: '1.25' },
      { ...duration, extraMinutes: '661' }]) {
      expect(() => reviseWork(state, shift('1', 'A', bad))).toThrow()
    }
  })

  it('拒绝无效周期、正常工时、倍率及无净工时的日程', () => {
    for (const patch of [{ normalMinutes: 0 }, { normalMinutes: 1440 }, { normalMinutes: 2.5 },
      { overtimeMultiplier: 0 }, { overtimeMultiplier: 100.01 }, { overtimeMultiplier: 1.125 },
      { groupingOnly: true }, { schedule: { start: '23:00', end: '00:01', breakMinutes: 61 } },
      { schedule: { start: '29:00', end: '09:00', breakMinutes: 0 } }]) {
      expect(() => workRows(book(hourly('A', patch)))).toThrow()
    }
  })

  it('经营毛收入与成本逐项记录，到账按毛款核对且不走库存', () => {
    const state = book({ id: 'shop', jobId: 'shop', trackId: 'shop', kind: 'business', cycle: 'monthly', effectiveDate: first })
    const entry = (id: string, values: Values): WorkEntry => ({ id, jobId: 'shop', date: first, title: '模拟服务', values })
    const saved = reviseWork(state, entry('1', { businessGross: '100', businessCost: '30' }))
    const more = reviseWork(saved, entry('2', { businessGross: '0', businessCost: '10' }))
    expect(workRows(more).map(r => [r.net, r.due])).toEqual([[70, 100], [-10, 0]])
    const linked: WorkState = { ...more, links: [{ id: 'x', entryId: '1', type: 'income', cents: 10000,
      postedDate: '2026-12-02', allocations: [{ entryId: '1', cents: 10000 }] }] }
    expect(workRows(linked)[0]).toMatchObject({ net: 70, received: 100, due: 0 })
    expect(() => reviseWork(linked, entry('1', { businessGross: '200' }))).toThrow(/解除/)
    expect(() => reviseWork(saved, entry('3', { businessCost: '10' }))).toThrow()
    expect(() => reviseWork(saved, entry('3', { businessGross: '100', kind: '卖出' }))).toThrow(/库存/)
  })
})
