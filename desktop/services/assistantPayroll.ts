import type { Transaction, User } from '../types'
import { localDateKey, validDate } from './localDate'
import {
  driverJob, initialWork, jobLabels, linkedAmount, platformId, reviseWork, workRows,
  payrollCycles as cycles, payrollDay as dayKey, payrollOrdinal as ordinal, payrollPeriod as period, shiftInterval as interval,
  type PayrollVersion, type WorkEntry, type WorkJob, type WorkRow, type WorkState,
} from './workIncome'
import { ambiguousWorkTransactions, workLinkIssue, workPostingOptions } from './workIncomeIntegrity'

type Data = Record<string, any>
type Op = { action: string; data: Data }
const money = (cents: number) => (cents / 100).toFixed(2)
const cents = (n: unknown) => typeof n === 'number' && Number.isSafeInteger(n) && n > 0 && n <= 99999999999
function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw Error(message)
}
const isDay = (v: unknown) => validDate(v) && v >= '1000-01-01' && v <= '9998-12-31'
const clock = (v: string) => Number(v.slice(0, 2)) * 60 + Number(v.slice(3))

export function validatePayrollOp({ action, data: d }: Data) {
  check(d && typeof d === 'object' && !Array.isArray(d), '工资操作需要明确的字段')
  const fields = (...keys: string[]) => check(Object.keys(d).every(k => keys.includes(k)), '工资操作包含不适用的字段')
  if (action === 'create') {
    check(isDay(d.effectiveDate), '请明确生效日期 effectiveDate (YYYY-MM-DD)')
    check(['driver', 'salary', 'hourly'].includes(d.kind), '工作类型必须是 salary、hourly 或 driver')
    if (d.name !== undefined) check(typeof d.name === 'string' && d.name.trim() && d.name.length <= 50, '请检查工作名称')
    const common = ['kind', 'effectiveDate', 'name']
    if (d.kind === 'driver') return fields(...common)
    check(typeof d.cycle === 'string' && Object.hasOwn(cycles, d.cycle), '请明确周期 weekly、biweekly、semimonthly 或 monthly')
    if (d.kind === 'salary') {
      fields(...common, 'cycle', 'salaryCents', 'basis')
      check(cents(d.salaryCents) && ['annual', 'monthly'].includes(d.basis), '请提供薪资分值 salaryCents 及 annual 或 monthly')
    } else {
      fields(...common, 'cycle', 'rateCents')
      check(cents(d.rateCents), '请提供每小时工资 rateCents（分）')
    }
    return
  }
  check(isDay(d.date), '请提供工资周期内日期 date (YYYY-MM-DD)')
  if (action === 'shift') {
    fields('date', 'start', 'end', 'breakMinutes')
    check([d.start, d.end].every(t => typeof t === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(t)),
      '班次起止时间使用 HH:mm')
    const rest = d.breakMinutes === undefined ? 0 : d.breakMinutes
    check(Number.isSafeInteger(rest) && rest >= 0 && rest < (clock(d.end) - clock(d.start) + 1440) % 1440,
      '休息分钟必须为非负整数，且少于班次时长')
    return
  }
  check(action === 'link', '工资只支持 create、shift、link')
  fields('date', 'transactionId', 'expectedAmountCents')
  check(typeof d.transactionId === 'string' && !!d.transactionId.trim() && d.transactionId.length <= 4096 &&
    cents(d.expectedAmountCents), '请核对收入流水 transactionId 和实际到账 expectedAmountCents（分）')
}

function extend(state: WorkState, id: string, d: Data): WorkState {
  const history = state.payroll || []
  check(!history.some(v => v.id === id) && !state.jobs.some(j => j.id === id), '工作版本编号已存在')
  const previous = history.at(-1)
  if (previous) {
    check(d.effectiveDate > previous.effectiveDate, '切换日期必须晚于上一份工作的生效日期')
    const cutoff = ordinal(d.effectiveDate) * 1440
    for (const row of state.entries.filter(e => e.jobId === previous.jobId)) {
      check(row.date < d.effectiveDate, '切换日期会覆盖已有工作记录')
      if (previous.kind === 'hourly') {
        check(interval(row.date, row.values.start, row.values.end)[1] <= cutoff, '切换日期与已有班次重叠')
      } else if (previous.kind === 'salary' && row.values.payrollPeriod) {
        check(period(previous, undefined, row.date).periodEnd < d.effectiveDate, '切换会修改已关联工资周期')
      }
    }
  }
  const { name, ...details } = d
  const version: PayrollVersion = { ...details, id, jobId: d.kind === 'driver' ? platformId : id } as PayrollVersion
  const title = name?.trim() || jobLabels[version.kind]
  const uniqueName = state.jobs.some(j => j.name === title) ? title.slice(0, 36) + ' · ' + d.effectiveDate : title
  let job: WorkJob
  if (version.kind === 'driver') {
    job = state.jobs.find(j => j.id === platformId) ?? { ...driverJob(), name: uniqueName }
    check(!name || job.name === title, '司机档案已存在，请沿用原平台名称')
  } else {
    const cycle = cycles[version.cycle!]
    job = { id, name: uniqueName, kind: version.kind, config: version.kind === 'salary'
      ? { payrollEstimate: '1', salary: money(d.salaryCents), basis: d.basis === 'monthly' ? '月薪' : '年薪', cycle, payday: '' }
      : { rate: money(d.rateCents), factor: '1.5', cycle } }
  }
  return { ...reviseWork(state, job), payroll: [...history, version] }
}

export function applyPayroll(user: User, transactions: Transaction[], op: Op & { id: string }, entryId: string) {
  check((user.currency || 'USD') === 'USD', '工资仅支持美元，请先核对当前财务币种')
  validatePayrollOp(op)
  const state = user.workIncome || initialWork()
  const d = op.data, id = op.id
  check(typeof id === 'string' && !!id.trim() && id.length <= 120, '工作版本 ID 无效')
  let changed: WorkState
  let after: Data
  if (op.action === 'create') {
    changed = extend(state, id, d)
    after = { ...changed.payroll!.at(-1)! }
  } else {
    const versions = state.payroll || [], at = versions.findIndex(v => v.id === id)
    check(at >= 0, '请先查询 payroll 并指定工作版本 ID')
    const v = versions[at], next = versions[at + 1]
    const { periodStart, periodEnd, estimate } = period(v, next, d.date)
    const entries = state.entries.filter(e => e.jobId === v.jobId)
    check(!state.entries.some(e => e.id === entryId), '记录编号已存在')
    if (op.action === 'shift') {
      check(v.kind === 'hourly', '只能为时薪工作登记班次')
      const [start, end] = interval(d.date, d.start, d.end)
      check(!next || end <= ordinal(next.effectiveDate) * 1440, '跨夜班次跨越工作切换日')
      for (const e of entries) {
        const [a, b] = interval(e.date, e.values.start, e.values.end)
        check(end <= a || start >= b, '班次重复或重叠')
      }
      const entry: WorkEntry = { id: entryId, jobId: v.jobId, date: d.date, title: d.start + ' – ' + d.end,
        values: { start: d.start, end: d.end, break: String(d.breakMinutes ?? 0), rate: money(v.rateCents!),
          factor: '1.5', paid: '待收款', payrollPeriod: periodStart } }
      changed = reviseWork(state, entry)
      const row = workRows(changed).find(e => e.id === entryId)!
      after = { id: entryId, versionId: id, ...d, minutes: row.minutes, grossCents: Math.round(row.gross * 100), periodStart, periodEnd }
    } else {
      const own = transactions.filter(t => t.userId === user.id)
      const amount = d.expectedAmountCents
      const tx = workPostingOptions(own, state, entryId, 'income', amount, user.uberProjectId).matches.find(t => t.id === d.transactionId)
      check(tx && Math.round(tx.amount * 100) === amount && tx.date.slice(0, 10) >= periodStart &&
        tx.date.slice(0, 10) <= localDateKey() && tx.incomeClass !== 'extra' &&
        (!tx.incomeType || ['salary', 'other_labor'].includes(tx.incomeType)),
        '请核对收入流水、日期和金额，已关联或重复的收入不可再用')
      let base = state
      const inPeriod = entries.filter(e => e.date >= periodStart && e.date <= periodEnd)
      check(!inPeriod.some(e => e.values.payrollPeriod !== periodStart || e.values.paid !== '待收款'),
        '本期有手工记录，请在工作页面核对后关联')
      if (v.kind === 'salary' && !inPeriod.length) {
        base = reviseWork(state, { id: entryId, jobId: v.jobId, date: periodStart, title: periodStart + ' – ' + periodEnd,
          values: { gross: money(estimate), paid: '待收款', payrollPeriod: periodStart } })
      }
      const rows = workRows(base).filter(e => e.jobId === v.jobId && e.values.payrollPeriod === periodStart)
        .sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id))
      let remaining = amount
      const allocations: { entryId: string; cents: number }[] = []
      for (const row of rows) {
        const available = Math.round(row.gross * 100) - linkedAmount(base, row.id, 'income')
        const share = Math.min(available, remaining)
        if (share > 0) allocations.push({ entryId: row.id, cents: share })
        remaining -= share
        if (!remaining) break
      }
      check(remaining === 0 && allocations.length > 0, '本期应发不足，请检查班次和工资周期，不能重复关联')
      const link = { id: tx.id, type: 'income' as const, entryId: allocations[0].entryId, cents: amount,
        postedDate: tx.date.slice(0, 10), postedAccount: tx.assetAccountId || '', allocations }
      changed = { ...base, revision: state.revision + 1, links: [...base.links, link] }
      after = { id: tx.id, versionId: id, ...d, periodStart, periodEnd, receivedCents: amount }
    }
  }
  workRows(changed)
  user.workIncome = changed
  return { before: undefined, after }
}

export function payrollRows(user: User, transactions: Transaction[], module: string, day?: string): Data[] {
  const state = user.workIncome || initialWork()
  const versions = state.payroll || [], rows = workRows(state), results: Data[] = []
  const own = transactions.filter(t => t.userId === user.id)
  const byId = new Map(own.map(t => [t.id, t]))
  const ambiguous = ambiguousWorkTransactions(own)
  const today = day || localDateKey()
  check(isDay(today), '工资查询日期无效')
  versions.forEach((v, i) => {
    const next = versions[i + 1]
    const active = today >= v.effectiveDate && (!next || today < next.effectiveDate)
    const name = state.jobs.find(j => j.id === v.jobId)?.name
    if (module === 'payroll') {
      if (!day || active) results.push({ ...v, name, active, endDate: next ? dayKey(ordinal(next.effectiveDate) - 1) : undefined })
      return
    }
    if (v.kind === 'driver' || (day && !active)) return
    const entries = rows.filter(r => r.jobId === v.jobId)
    const grouped = new Map<string, WorkRow[]>()
    for (const row of entries) {
      const { periodStart, periodEnd } = period(v, next, row.date)
      if (module === 'payrollShifts' && v.kind === 'hourly') {
        results.push({ id: row.id, versionId: v.id, jobId: v.jobId, date: row.date, start: row.values.start, end: row.values.end,
          breakMinutes: Number(row.values.break || 0), minutes: row.minutes, grossCents: Math.round(row.gross * 100), periodStart, periodEnd })
      }
      if (!grouped.has(periodStart)) grouped.set(periodStart, [])
      grouped.get(periodStart)!.push(row)
    }
    if (module !== 'payrollPeriods') return
    const dates = day ? [day] : [v.effectiveDate, ...grouped.keys(), ...(active ? [today] : [])]
    const seen = new Set<string>()
    for (const date of dates) {
      const { periodStart, periodEnd, estimate } = period(v, next, date)
      if (seen.has(periodStart)) continue
      seen.add(periodStart)
      const records = grouped.get(periodStart) || []
      const linked = state.links.filter(l => l.type === 'income' && records.some(e => e.id === l.entryId))
      const valid = linked.filter(l => !workLinkIssue(l, byId.get(l.id), user.uberProjectId, ambiguous))
      const sum = (f: (r: WorkRow) => number) => records.reduce((n, row) => n + f(row), 0)
      const grossCents = v.kind === 'salary' ? estimate : sum(r => Math.round(r.gross * 100))
      results.push({ id: v.id + ':' + periodStart, versionId: v.id, jobId: v.jobId, name, kind: v.kind, date,
        periodStart, periodEnd, cycle: v.cycle, grossCents, minutes: sum(r => r.minutes), shiftCount: v.kind === 'hourly' ? records.length : 0,
        receivedCents: valid.reduce((n, l) => n + l.cents, 0), transactionIds: linked.map(l => l.id), needsReview: valid.length !== linked.length })
    }
  })
  return results
}
