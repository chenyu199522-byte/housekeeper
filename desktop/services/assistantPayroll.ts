import type { Transaction, User } from '../types'
import type { UBState } from './ub-ledger/state'
import { shiftTimeReview } from './workIntervals'
import { localDateKey, validDate } from './localDate'
import {
  checkOvertimeRule, driverJob, initialWork, jobLabels, linkedAmount, nextPayrollVersion, platformId, reviseWork, workRows,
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

const validFactor = (v: unknown) => typeof v === 'number' && v > 0 && v <= 100 && Number(v.toFixed(2)) === v
const validId = (v: unknown) => typeof v === 'string' && v.trim() && v.length <= 120
function minutes(hours: number) {
  check(typeof hours === 'number' && hours >= 0 && hours < 24 &&
    Math.abs(hours * 60 - Math.round(hours * 60)) < 1e-7, '请以整分钟提供工时，单班应少于 24 小时')
  return Math.round(hours * 60)
}
function clockMinutes(d: Data) {
  check([d.start, d.end].every(t => typeof t === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(t)),
    '班次起止时间使用 HH:mm')
  const rest = d.breakMinutes === undefined ? 0 : d.breakMinutes
  const duration = (clock(d.end) - clock(d.start) + 1440) % 1440
  check(Number.isSafeInteger(rest) && rest >= 0 && rest < duration, '休息分钟必须为非负整数，且少于班次时长')
  return duration - rest
}
// Payroll stores local wall times with no UTC offset. Ask for actual minutes at DST gaps/folds.
function verifyClockSpan(date: string, start: string, end: string) {
  const endDate = clock(end) < clock(start) ? dayKey(ordinal(date) + 1) : date
  const at = (day: string, time: string) => {
    const local = new Date(day + 'T' + time + ':00')
    const plusDay = new Date(local.getTime() + 86400000)
    const shift = plusDay.getTimezoneOffset() - local.getTimezoneOffset()
    const later = new Date(local.getTime() + shift * 60000)
    const shows = (d: Date) => localDateKey(d) === day && d.getHours() * 60 + d.getMinutes() === clock(time)
    check(shows(local) && !(shift > 0 && shows(later)), '本地时刻不存在或有歧义，请提供实际总净工时')
    return local
  }
  check(at(date, start).getTimezoneOffset() === at(endDate, end).getTimezoneOffset(),
    '这班跨越时区偏移变化，请用实际总净工时报工')
}
function checkShift(d: Data) {
  const correction = d.shiftId !== undefined || d.expectedRevision !== undefined
  if (correction) check(validId(d.shiftId) && Number.isSafeInteger(d.expectedRevision) &&
    d.expectedRevision >= 0, '更正班次需指定原班次和修订号')
  if (d.autoOvertime !== undefined) check(d.autoOvertime === true && correction && d.overtimeHours === undefined,
    '只有更正原班次时才能重新使用自动加班口径')
  const timed = d.start !== undefined || d.end !== undefined
  const selectors = [timed, d.useSchedule === true, d.regularHours !== undefined, d.netHours !== undefined].filter(Boolean)
  check(selectors.length === 1 || (correction && selectors.length === 0 &&
    (d.autoOvertime || d.overtimeHours !== undefined || d.overtimeMultiplier !== undefined || d.breakMinutes !== undefined)),
    '请选择起止时间、已确认的排班、普通小时或总净工时其中一项')
  if (d.useSchedule !== undefined) check(d.useSchedule === true, '请明确确认已按排班上班')
  if (timed) clockMinutes(d)
  if (d.breakMinutes !== undefined && !timed) check(correction && !selectors.length, '净工时已扣除休息，排班使用原休息时长')
  for (const value of [d.overtimeHours, d.regularHours, d.netHours]) if (value !== undefined) minutes(value)
  if (d.overtimeMultiplier !== undefined) check(validFactor(d.overtimeMultiplier), '请核对加班倍率')
}
export function validatePayrollOp({ action, data: d }: Data) {
  check(d && typeof d === 'object' && !Array.isArray(d), '工资操作需要明确的字段')
  const fields = (...keys: string[]) => check(Object.keys(d).every(k => keys.includes(k)), '工资操作包含不适用的字段')
  if (action === 'create') {
    check(isDay(d.effectiveDate), '请明确生效日期 effectiveDate (YYYY-MM-DD)')
    check(['driver', 'salary', 'hourly', 'business'].includes(d.kind), '工作类型必须是 salary、hourly、business 或 driver')
    if (d.name !== undefined) check(typeof d.name === 'string' && d.name.trim() && d.name.length <= 50, '请检查工作名称')
    if (d.replaces !== undefined) check(validId(d.replaces), '请指定被替换的工作版本')
    const common = ['kind', 'effectiveDate', 'name', 'replaces']
    if (d.kind === 'driver') return fields(...common)
    if (d.cycle !== undefined || d.kind === 'salary') {
      check(typeof d.cycle === 'string' && Object.hasOwn(cycles, d.cycle), '请明确周期 weekly、biweekly、semimonthly 或 monthly')
    }
    if (d.kind === 'business') return fields(...common, 'cycle')
    if (d.kind === 'salary') {
      fields(...common, 'cycle', 'salaryCents', 'basis')
      check(cents(d.salaryCents) && ['annual', 'monthly'].includes(d.basis), '请提供薪资分值 salaryCents 及 annual 或 monthly')
    } else {
      fields(...common, 'cycle', 'rateCents', 'normalMinutes', 'overtimeMultiplier', 'schedule', 'resetTerms',
        'overtimeMode', 'weeklyMinutes', 'weekStart')
      if (d.resetTerms !== undefined) check(d.resetTerms === true && d.replaces, '重设工作约定请指定原时薪版本')
      check(cents(d.rateCents) || (d.rateCents === undefined && d.replaces && !d.resetTerms), '请提供每小时工资 rateCents（分）')
      if (d.overtimeMode !== undefined) check(['shift', 'daily', 'weekly', 'manual'].includes(d.overtimeMode), '请选择加班口径')
      if (d.weekStart !== undefined) check(Number.isSafeInteger(d.weekStart) && d.weekStart >= 0 && d.weekStart <= 6, '请核对周起始日')
      if (d.weeklyMinutes !== undefined) check(Number.isSafeInteger(d.weeklyMinutes) && d.weeklyMinutes > 0 &&
        d.weeklyMinutes <= 10080, '请核对每周正常净工时')
      if (d.normalMinutes !== undefined) check(Number.isSafeInteger(d.normalMinutes) && d.normalMinutes > 0 &&
        d.normalMinutes < 1440, '请核对正常净工时')
      if (d.overtimeMultiplier !== undefined) check(validFactor(d.overtimeMultiplier), '请核对加班倍率')
      if (d.schedule !== undefined) {
        const s = d.schedule
        check(s && typeof s === 'object' && !Array.isArray(s) && Object.keys(s).every(k =>
          ['start', 'end', 'breakMinutes'].includes(k)), '请核对班次模板')
        clockMinutes(s)
      }
    }
    return
  }
  check(isDay(d.date), '请提供工资周期内日期 date (YYYY-MM-DD)')
  if (action === 'shift') {
    fields('date', 'start', 'end', 'breakMinutes', 'regularHours', 'netHours', 'overtimeHours', 'overtimeMultiplier',
      'useSchedule', 'shiftId', 'expectedRevision', 'autoOvertime')
    return checkShift(d)
  }
  if (action === 'business') {
    fields('date', 'grossCents', 'costCents', 'note', 'entryId', 'expectedRevision')
    const correction = d.entryId !== undefined || d.expectedRevision !== undefined
    if (correction) check(validId(d.entryId) && Number.isSafeInteger(d.expectedRevision) &&
      d.expectedRevision >= 0 && [d.grossCents, d.costCents, d.note].some(x => x !== undefined), '请指定原经营记录、修订号及修改内容')
    check((cents(d.grossCents) || d.grossCents === 0 || (correction && d.grossCents === undefined)) &&
      (d.costCents === undefined || d.costCents === 0 || cents(d.costCents)) &&
      (correction || d.grossCents || d.costCents), '请核对经营收入和成本')
    check(d.note === undefined || (typeof d.note === 'string' && d.note.trim() && d.note.length <= 120), '经营说明限 120 字')
    return
  }
  check(action === 'link', '工资只支持 create、shift、business、link')
  fields('date', 'transactionId', 'expectedAmountCents', 'splits')
  if (d.splits !== undefined) {
    check(Array.isArray(d.splits) && d.splits.length >= 2 && d.splits.length <= 100 &&
      d.splits.every((s: Data) => s && typeof s === 'object' && !Array.isArray(s) &&
        Object.keys(s).every(k => ['versionId', 'date', 'amountCents'].includes(k)) &&
        validId(s.versionId) && isDay(s.date) && cents(s.amountCents)) &&
      d.splits.reduce((n: number, s: Data) => n + s.amountCents, 0) === d.expectedAmountCents, '请按工作版本、周期和实际金额分配同一笔到账，合计须与流水一致')
  }
  check(typeof d.transactionId === 'string' && !!d.transactionId.trim() && d.transactionId.length <= 4096 &&
    cents(d.expectedAmountCents), '请核对收入流水 transactionId 和实际到账 expectedAmountCents（分）')
}

function displayName(state: WorkState, v: PayrollVersion) {
  const job = state.jobs.find(j => j.id === v.jobId)
  return job?.config.payrollName || job?.name
}
function publicVersion(state: WorkState, v: PayrollVersion) {
  return { ...v, name: displayName(state, v), cycle: v.groupingOnly ? null : v.cycle }
}
function extend(state: WorkState, id: string, d: Data): WorkState {
  const history = state.payroll || []
  check(!history.some(v => v.id === id) && !state.jobs.some(j => j.id === id), '工作版本编号已存在')
  const { name, replaces, resetTerms, ...details } = d
  const previous = history.find(v => v.id === replaces)
  if (replaces !== undefined) check(previous && !nextPayrollVersion(history, previous), '请查询这份工作最新的版本再变更')
  if (previous) {
    check(d.effectiveDate > previous.effectiveDate, '切换日期必须晚于上一份工作的生效日期')
    const cutoff = ordinal(d.effectiveDate) * 1440
    for (const row of state.entries.filter(e => e.jobId === previous.jobId)) {
      check(row.date < d.effectiveDate, '切换日期会覆盖已有工作记录')
      if (previous.kind === 'hourly' && row.values.netMinutes === undefined) {
        check(interval(row.date, row.values.start, row.values.end)[1] <= cutoff, '切换日期与已有班次重叠')
      } else if (previous.kind === 'salary' && row.values.payrollPeriod) {
        check(period(previous, undefined, row.date).periodEnd < d.effectiveDate, '切换会修改已关联工资周期')
      }
    }
  }
  // A missing trackId is reserved for the original, single timeline. Never rewrite history.
  const trackId = previous ? previous.trackId : id
  if (resetTerms) check(previous?.kind === 'hourly', '仅在变更时薪岗位时可重设约定')
  if (previous?.kind === 'hourly' && details.kind === 'hourly' && !resetTerms) {
    if (!details.cycle && !previous.groupingOnly) details.cycle = previous.cycle
    if (!details.overtimeMode && previous.overtimeMode) details.overtimeMode = previous.overtimeMode
    if (details.overtimeMode === 'weekly' && previous.overtimeMode === 'weekly') {
      details.weeklyMinutes ??= previous.weeklyMinutes
      details.weekStart ??= previous.weekStart
    }
    for (const key of ['rateCents', 'normalMinutes', 'overtimeMultiplier', 'schedule'] as const) {
      if (details[key] === undefined && previous[key] !== undefined) details[key] = previous[key]
    }
  }
  if (details.kind === 'hourly') {
    check(cents(details.rateCents), '请提供每小时工资 rateCents（分）')
    // Keep older jobs' per-shift behavior on a raise. A new threshold with
    // no mode uses the start date of the shift and is visible in the preview.
    if (!details.overtimeMode && details.normalMinutes)
      details.overtimeMode = previous?.kind === 'hourly' && previous.normalMinutes && !resetTerms ? 'shift' : 'daily'
    checkOvertimeRule(details as PayrollVersion)
  }
  if (details.kind !== 'driver' && !details.cycle) Object.assign(details, { cycle: 'monthly', groupingOnly: true })
  if (details.schedule) details.schedule = { breakMinutes: 0, ...details.schedule }
  const version = { ...details, ...(trackId ? { trackId } : {}), id, jobId: d.kind === 'driver' ? platformId : id } as PayrollVersion
  const title: string = name?.trim() || (previous?.kind === d.kind && previous && displayName(state, previous)) || jobLabels[version.kind]
  const normalize = (s: string) => s.normalize('NFKC').trim().toLowerCase()
  for (const v of history) {
    if (v.trackId === trackId) continue
    const next = nextPayrollVersion(history, v)
    if (next && next.effectiveDate <= version.effectiveDate) continue
    check(!(v.kind === 'driver' && version.kind === 'driver'), '平台档案已存在，请通过 workIncome 登记对应平台日报')
    check(normalize(displayName(state, v) || '') !== normalize(title), '已有同名工作，请按岗位区分名称，调薪请指定原版本')
  }
  const exists = state.jobs.some(j => normalize(j.name) === normalize(title))
  if (exists && version.kind !== 'driver') check(history.some(v => v.trackId === trackId &&
    displayName(state, v) === title), '已有同名工作，请先核对原岗位')
  const uniqueName = exists ? title.slice(0, 36) + ' · ' + d.effectiveDate : title
  let job: WorkJob
  if (version.kind === 'driver') {
    job = state.jobs.find(j => j.id === platformId) ?? { ...driverJob(), name: uniqueName }
    check(!name || job.name === title, '司机档案已存在，请沿用原平台名称')
  } else {
    const cycle = cycles[version.cycle!]
    job = { id, name: uniqueName, kind: version.kind, config: version.kind === 'salary'
      ? { payrollEstimate: '1', salary: money(d.salaryCents), basis: d.basis === 'monthly' ? '月薪' : '年薪', cycle, payday: '' }
      : version.kind === 'business' ? { mode: '经营收支', cycle }
      : { rate: money(details.rateCents), factor: String(details.overtimeMultiplier ?? 1), cycle } }
    if (exists) job.config.payrollName = title
    if (version.groupingOnly) job.config.groupingOnly = '1'
  }
  return { ...reviseWork(state, job), payroll: [...history, version] }
}

function overtimeOf(values: WorkEntry['values']) {
  return values.extraMinutes === undefined ? Number(values.extra || 0) * 60 : Number(values.extraMinutes)
}
function shiftDetails(row: WorkRow, revision: number) {
  const overtimeMinutes = overtimeOf(row.values)
  return { id: row.id, date: row.date, revision, start: row.values.start || null, end: row.values.end || null,
    breakMinutes: Number(row.values.break || 0), minutes: row.minutes, regularMinutes: row.minutes - overtimeMinutes,
    overtimeBasis: row.values.overtimeBasis || 'explicit', overtimeMinutes, overtimeHours: overtimeMinutes / 60, overtimeMultiplier: overtimeMinutes ? Number(row.values.factor) : null,
    regularCents: Math.round(Number(row.values.regularPay) * 100), overtimeCents: Math.round(Number(row.values.extraPay) * 100),
    grossCents: Math.round(row.gross * 100) }
}
function businessDetails(row: WorkRow, revision: number) {
  const grossCents = Math.round(row.gross * 100)
  const costCents = row.values.businessCost?.trim() ? Math.round(row.cost * 100) : null
  return { id: row.id, revision, date: row.date, grossCents, costCents, netCents: costCents === null ? null : grossCents - costCents,
    note: row.title }
}
function reportShift(state: WorkState, version: PayrollVersion, entryId: string, d: Data, periodStart: string) {
  const old = state.entries.find(e => e.id === d.shiftId)
  if (d.shiftId) {
    check(old && old.jobId === version.jobId && old.date === d.date && d.expectedRevision === state.revision,
      '班次、日期或修订号不匹配，请重新查询该岗位的 payrollShifts')
    check(old.values.paid === '待收款' && !linkedAmount(state, old.id, 'income'), '已收款的班次请先核对到账记录')
  }
  const previous: WorkEntry['values'] = old?.values || {}
  const earlier = overtimeOf(previous)
  const values: WorkEntry['values'] = { ...previous, rate: money(version.rateCents!), paid: '待收款', payrollPeriod: periodStart }
  const specified = d.overtimeHours !== undefined ? minutes(d.overtimeHours) : undefined
  // Ordinary hours exclude overtime. Clock spans and net hours already include it.
  const patch = old && !d.useSchedule && d.start === undefined && d.netHours === undefined && d.regularHours === undefined
  let net: number
  if (d.netHours !== undefined || d.regularHours !== undefined || (patch && previous.netMinutes !== undefined)) {
    check(d.breakMinutes === undefined, '净工时已扣除休息')
    if (d.regularHours !== undefined) {
      values.hoursBasis = 'regular'
      net = minutes(d.regularHours) + (specified ?? earlier)
    } else if (d.netHours !== undefined) {
      values.hoursBasis = 'net'
      net = minutes(d.netHours)
    } else {
      net = Number(previous.netMinutes)
      if (values.hoursBasis === 'regular') net += (specified ?? earlier) - earlier
    }
    check(net > 0 && net < 1440, '净工时应为 1 至 1439 分钟')
    values.netMinutes = String(net)
    delete values.start
    delete values.end
    delete values.punch
    delete values.break
  } else {
    if (d.useSchedule) check(version.schedule, '请先确认该岗位的班次模板或直接提供实际工时')
    const time = d.useSchedule ? version.schedule! : patch ? {
      start: previous.start, end: previous.end, breakMinutes: d.breakMinutes ?? Number(previous.break || 0),
    } : d
    net = clockMinutes(time)
    verifyClockSpan(d.date, time.start, time.end)
    Object.assign(values, { start: time.start, end: time.end, break: String(time.breakMinutes ?? 0) })
    delete values.netMinutes
    delete values.hoursBasis
  }
  if (d.autoOvertime) {
    check(version.overtimeMode !== 'manual', '当前岗位为手工口径，请明确加班时长')
    if (values.hoursBasis === 'regular') values.hoursBasis = 'net'
    delete values.factorOverride
  }
  if (d.overtimeMultiplier !== undefined) values.factorOverride = '1'
  const explicit = specified !== undefined || (!d.autoOvertime && old && previous.overtimeBasis !== 'threshold' &&
    (earlier > 0 || previous.overtimeBasis === 'explicit'))
  const singleShift = !version.overtimeMode || version.overtimeMode === 'shift'
  const extra = specified ?? (explicit ? earlier : !singleShift || values.hoursBasis === 'regular' || !version.normalMinutes ?
    0 : Math.max(0, net - version.normalMinutes))
  check(extra >= 0 && extra <= net, '加班不能超过总净工时')
  const factor = d.overtimeMultiplier ?? ((values.factorOverride || (earlier && !d.autoOvertime)) ? Number(previous.factor) : version.overtimeMultiplier)
  check(!extra || validFactor(factor), '这份工作的加班按几倍计算？')
  values.overtimeBasis = explicit ? 'explicit' : 'threshold'
  if (Number.isInteger(extra)) {
    values.extraMinutes = String(extra)
    delete values.extra
  } else {
    // Legacy desktop entries can use hundredths of an hour.
    values.extra = previous.extra
    delete values.extraMinutes
  }
  values.factor = String(factor ?? 1)
  const entry: WorkEntry = { id: old?.id || entryId, jobId: version.jobId, date: d.date,
    title: values.netMinutes ? '净工时 ' + net + ' 分钟' : values.start + ' – ' + values.end, values }
  const changed = reviseWork(state, entry)
  const rows = workRows(changed)
  const row = rows.find(e => e.id === entry.id)!
  check(overtimeOf(row.values) || d.overtimeMultiplier === undefined, '本班没有加班时长，请核对加班小时')
  const prior = new Map(workRows(state).map(r => [r.id, r]))
  const recalculated = rows.flatMap(r => {
    const previous = prior.get(r.id)
    if (r.id === row.id || !previous || previous.values.extraMinutes === r.values.extraMinutes) return []
    return [{ id: r.id, date: r.date, beforeCents: Math.round(previous.gross * 100), grossCents: Math.round(r.gross * 100),
      overtimeMinutes: overtimeOf(r.values) }]
  })
  return { changed, before: old && shiftDetails(prior.get(old.id)!, state.revision),
    details: { ...shiftDetails(row, changed.revision), ...(recalculated.length ? { recalculated } : {}) } }
}

export function applyPayroll(user: User, transactions: Transaction[], op: Op & { id: string }, entryId: string, driver?: UBState) {
  check((user.currency || 'USD') === 'USD', '工资仅支持美元，请先核对当前财务币种')
  validatePayrollOp(op)
  const state = user.workIncome || initialWork()
  const d = op.data, id = op.id
  check(typeof id === 'string' && !!id.trim() && id.length <= 120, '工作版本 ID 无效')
  let changed: WorkState
  let after: Data, before: Data | undefined
  if (op.action === 'create') {
    changed = extend(state, id, d)
    after = publicVersion(changed, changed.payroll!.at(-1)!)
  } else {
    const versions = state.payroll || [], at = versions.findIndex(v => v.id === id)
    check(at >= 0, '请先查询 payroll 并指定工作版本 ID')
    const v = versions[at], next = nextPayrollVersion(versions, v)
    const { periodStart, periodEnd } = period(v, next, d.date)
    const entries = state.entries.filter(e => e.jobId === v.jobId)
    check(!state.entries.some(e => e.id === entryId), '记录编号已存在')
    if (op.action !== 'link') check(d.date <= localDateKey(), '未来的排班或经营计划不能作为已完成的工作登记')
    if (op.action === 'shift') {
      check(v.kind === 'hourly', '只能为时薪工作登记班次')
      const result = reportShift(state, v, entryId, d, periodStart)
      changed = result.changed
      before = result.before
      after = { ...result.details, versionId: id, name: displayName(state, v), periodStart, periodEnd,
        timeReview: shiftTimeReview(changed, d.date, driver?.daily.filter(r => r.date === d.date && !r.isRestDay)
          .reduce((n, r) => n + (r.workMinutes || 0), 0) || 0, driver?.daily) }
    } else if (op.action === 'business') {
      check(v.kind === 'business', '请选择对应经营档案')
      const old = entries.find(e => e.id === d.entryId)
      if (d.entryId) {
        check(old && old.date === d.date && state.revision === d.expectedRevision && old.values.paid === '待收款',
          '原经营记录已变化，请重新查询 businessEntries 并核对日期、岗位和收款状态')
        before = businessDetails(workRows(state).find(row => row.id === old.id)!, state.revision)
      }
      const target = old?.id || entryId
      const values: WorkEntry['values'] = { ...old?.values, paid: '待收款', payrollPeriod: periodStart }
      if (d.grossCents !== undefined) values.businessGross = money(d.grossCents)
      if (d.costCents !== undefined) values.businessCost = money(d.costCents)
      changed = reviseWork(state, { id: target, jobId: v.jobId, date: d.date, title: d.note || old?.title || '经营收支', values })
      after = { ...businessDetails(workRows(changed).find(row => row.id === target)!, changed.revision),
        versionId: id, name: displayName(state, v), periodStart, periodEnd }
    } else {
      check(v.kind === 'hourly' || v.kind === 'salary', '工资到账只能关联时薪或固定工资，请核对收入类型')
      const own = transactions.filter(t => t.userId === user.id)
      const amount = d.expectedAmountCents
      const tx = workPostingOptions(own, state, entryId, 'income', amount, user.uberProjectId).matches.find(t => t.id === d.transactionId)
      check(tx && Math.round(tx.amount * 100) === amount && tx.date.slice(0, 10) >= periodStart &&
        tx.date.slice(0, 10) <= localDateKey() && tx.incomeClass !== 'extra' &&
        (!tx.incomeType || ['salary', 'other_labor'].includes(tx.incomeType)),
        '请核对收入流水、日期和金额，已关联或重复的收入不可再用')
      let base = state
      const splits: { versionId: string; date: string; amountCents: number }[] =
        d.splits || [{ versionId: id, date: d.date, amountCents: amount }]
      check(splits[0].versionId === id && splits[0].date === d.date, '第一份分摊应与指定岗位版本和日期相符')
      const used = new Set<string>()
      const allocations: { entryId: string; cents: number }[] = []
      for (const [index, split] of splits.entries()) {
        const target = versions.find(item => item.id === split.versionId)
        check(target && (target.kind === 'hourly' || target.kind === 'salary'), '请选择该笔工资对应的时薪或固定工资版本')
        const pay = period(target, nextPayrollVersion(versions, target), split.date)
        const key = target.id + ':' + pay.periodStart
        check(!used.has(key) && pay.periodStart <= tx.date.slice(0, 10), '请合并同一工资期的重复分配，不能关联尚未开始的工资期')
        used.add(key)
        const inPeriod = base.entries.filter(e => e.jobId === target.jobId && e.date >= pay.periodStart && e.date <= pay.periodEnd)
        check(!inPeriod.some(e => e.values.payrollPeriod !== pay.periodStart || e.values.paid !== '待收款'),
          '本期有手工记录，请在工作页面核对后关联')
        if (target.kind === 'salary' && !inPeriod.length) {
          const slot = index ? entryId + ':' + index : entryId
          check(!base.entries.some(e => e.id === slot), '工资单编号已存在')
          base = reviseWork(base, { id: slot, jobId: target.jobId, date: pay.periodStart, title: pay.periodStart + ' – ' + pay.periodEnd,
            values: { gross: money(pay.estimate), paid: '待收款', payrollPeriod: pay.periodStart } })
        }
        const rows = workRows(base).filter(e => e.jobId === target.jobId && e.values.payrollPeriod === pay.periodStart &&
          e.date <= tx.date.slice(0, 10)).sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id))
        let remaining = split.amountCents
        for (const row of rows) {
          const available = Math.round(row.gross * 100) - linkedAmount(base, row.id, 'income')
          const share = Math.min(available, remaining)
          if (share > 0) allocations.push({ entryId: row.id, cents: share })
          remaining -= share
          if (!remaining) break
        }
        check(remaining === 0, '本期应发不足，请检查班次和工资周期，不能重复关联')
      }
      const link = { id: tx.id, type: 'income' as const, entryId: allocations[0].entryId, cents: amount,
        postedDate: tx.date.slice(0, 10), postedAccount: tx.assetAccountId || '', allocations,
        ...(d.splits && { splitPeriods: true as const }) }
      changed = { ...base, revision: state.revision + 1, links: [...base.links, link] }
      after = { id: tx.id, versionId: id, ...d, periodStart, periodEnd, receivedCents: amount }
    }
  }
  workRows(changed)
  user.workIncome = changed
  return { before, after }
}

export function payrollRows(user: User, transactions: Transaction[], module: string, day?: string): Data[] {
  const state = user.workIncome || initialWork()
  const versions = state.payroll || [], rows = workRows(state), results: Data[] = []
  const own = transactions.filter(t => t.userId === user.id)
  const byId = new Map(own.map(t => [t.id, t]))
  const ambiguous = ambiguousWorkTransactions(own)
  const today = day || localDateKey()
  check(isDay(today), '工资查询日期无效')
  versions.forEach(v => {
    const next = nextPayrollVersion(versions, v)
    const active = today >= v.effectiveDate && (!next || today < next.effectiveDate)
    const name = displayName(state, v)
    if (module === 'payroll') {
      if (!day || active) results.push({ ...publicVersion(state, v), active, endDate: next ? dayKey(ordinal(next.effectiveDate) - 1) : undefined })
      return
    }
    if (v.kind === 'driver' || (day && !active)) return
    const entries = rows.filter(r => r.jobId === v.jobId)
    const grouped = new Map<string, WorkRow[]>()
    for (const row of entries) {
      const { periodStart, periodEnd } = period(v, next, row.date)
      if (module === 'payrollShifts' && v.kind === 'hourly') {
        results.push({ ...shiftDetails(row, state.revision), versionId: v.id, jobId: v.jobId, name, periodStart, periodEnd })
      } else if (module === 'businessEntries' && v.kind === 'business') {
        results.push({ ...businessDetails(row, state.revision), versionId: v.id, jobId: v.jobId, name, periodStart, periodEnd })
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
      const targets = new Set(records.map(r => r.id))
      const linked = state.links.filter(l => l.type === 'income' &&
        (targets.has(l.entryId) || l.allocations?.some(a => targets.has(a.entryId))))
      const valid = linked.filter(l => !workLinkIssue(l, byId.get(l.id), user.uberProjectId, ambiguous))
      const sum = (f: (r: WorkRow) => number) => records.reduce((n, row) => n + f(row), 0)
      const grossCents = v.kind === 'salary' ? estimate : sum(r => Math.round(r.gross * 100))
      const knownCosts = records.every(r => r.values.businessCost?.trim())
      const cost = knownCosts ? sum(r => Math.round(r.cost * 100)) : null
      results.push({ id: v.id + ':' + periodStart, versionId: v.id, jobId: v.jobId, name, kind: v.kind, date,
        periodStart, periodEnd, cycle: v.groupingOnly ? null : v.cycle, groupingOnly: !!v.groupingOnly, grossCents,
        ...(v.kind === 'hourly' && { regularCents: sum(r => Math.round(Number(r.values.regularPay) * 100)),
          overtimeCents: sum(r => Math.round(Number(r.values.extraPay) * 100)) }),
        ...(v.kind === 'business' && { businessCostCents: cost, businessNetCents: cost === null ? null : grossCents - cost }),
        minutes: sum(r => r.minutes), shiftCount: v.kind === 'hourly' ? records.length : 0,
        receivedCents: valid.reduce((n, l) => n + (l.allocations
          ? l.allocations.reduce((a, part) => a + (targets.has(part.entryId) ? part.cents : 0), 0) : l.cents), 0),
        transactionIds: linked.map(l => l.id), needsReview: valid.length !== linked.length })
    }
  })
  return results
}
