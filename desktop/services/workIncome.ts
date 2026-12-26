import { validDate } from './localDate'
import { customFields, workFormula } from './workFormula'

export const occupations = ['salary', 'hourly', 'driver', 'studio', 'business', 'sales', 'custom'] as const
export type WorkKind = (typeof occupations)[number]
export const jobLabels: Record<WorkKind, string> = {
  salary: '固定薪资',
  hourly: '计时工资',
  driver: '平台接单',
  studio: '自由职业',
  business: '个体经营',
  sales: '销售提成',
  custom: '自定义工作',
}
export const artFor: Record<WorkKind, number> = {
  salary: 0,
  hourly: 1,
  driver: 2,
  studio: 4,
  business: 5,
  sales: 6,
  custom: 7,
}
import { WORK_PLATFORM_LABELS as platformLabels } from './ub-ledger/types'
export { platformLabels }
export type Values = Record<string, string>
export interface WorkJob {
  id: string
  name: string
  kind: WorkKind
  config: Values
  archived?: boolean
}
export interface WorkEntry {
  id: string
  jobId: string
  date: string
  title: string
  values: Values
}
export interface WorkRow extends WorkEntry {
  gross: number
  cost: number
  costPending?: boolean
  net: number
  received: number
  due: number
  minutes: number
  status: string
  details: [string, string][]
  linked?: boolean
  linkReview?: boolean
}
export interface WorkLink {
  id: string
  entryId: string
  type: 'income' | 'expense'
  cents: number
  postedDate?: string
  postedAccount?: string
  /** Split only inside payroll. One ledger transaction retains one link. */
  allocations?: { entryId: string; cents: number }[]
  /** All parts are from one explicitly apportioned, verified ledger receipt. */
  splitPeriods?: true
}
export interface PayrollVersion {
  id: string
  jobId: string
  /** First version's id. All pre-track versions share the original timeline. */
  trackId?: string
  kind: 'salary' | 'hourly' | 'driver' | 'business'
  effectiveDate: string
  cycle?: 'weekly' | 'biweekly' | 'semimonthly' | 'monthly'
  /** Calendar grouping only. No payday or pay frequency has been provided. */
  groupingOnly?: boolean
  salaryCents?: number
  basis?: 'annual' | 'monthly'
  rateCents?: number
  normalMinutes?: number
  /** Missing mode means a pre-policy shift evaluated on its own. */
  overtimeMode?: 'shift' | 'daily' | 'weekly' | 'manual'
  weeklyMinutes?: number
  weekStart?: number
  overtimeMultiplier?: number
  schedule?: { start: string; end: string; breakMinutes: number }
}
export interface WorkState {
  version: 1
  revision: number
  jobs: WorkJob[]
  entries: WorkEntry[]
  links: WorkLink[]
  payroll?: PayrollVersion[]
}
export const platformId = 'work-platform'
export function initialWork(): WorkState {
  return { version: 1, revision: 0, jobs: [], entries: [], links: [] }
}
export function driverJob(): WorkJob {
  return {
    id: platformId,
    kind: 'driver',
    name: '平台接单',
    config: { platforms: 'uber,lyft,uber_eats,doordash', cycle: '每周', unit: '英里' },
  }
}
export function isBusinessIncomeJob(job: WorkJob) {
  return job.kind === 'business' && job.config.mode === '经营收支'
}
export function minor(v: string | undefined, label = '金额', optional = false, precision = 2) {
  if (optional && !v?.trim()) return 0
  if (!v || !new RegExp('^\\d{1,9}' + (precision ? '(?:\\.\\d{1,' + precision + '})?' : '') + '$').test(v.trim()))
    throw Error('请检查' + label + '，请输入非负' + (precision ? '数字，最多 ' + precision + ' 位小数' : '整数'))
  const [a, b = ''] = v.trim().split('.')
  return Number(a + b.padEnd(precision, '0'))
}
const nonzero = (v: string, key: string, d = 2) => {
  const n = minor(v, key, false, d)
  if (n <= 0) throw Error(key + '须大于零')
  return n
}
function safe(n: number) {
  if (!Number.isSafeInteger(n) || Math.abs(n) > 99999999999) throw Error('金额超出支持范围')
  return n
}
const amountFormatter = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
export function money(n: number) {
  return amountFormatter.format(n / 100)
}
function choose(v: string, allowed: string[]) {
  if (!allowed.includes(v)) throw Error('请选择有效的类型或状态')
  return v
}
const text = (v: string, label: string) => {
  if (!v?.trim()) throw Error('请填写' + label)
  return v.trim()
}
function record(v: unknown): asserts v is Values {
  if (
    !v ||
    typeof v !== 'object' ||
    Array.isArray(v) ||
    Object.keys(v).length > 64 ||
    Object.values(v).some((x) => typeof x !== 'string' || x.length > 600)
  )
    throw Error('工作字段格式不正确')
}
export function platforms(job: WorkJob) {
  return (job.config.platforms || '')
    .split(',')
    .filter((k): k is keyof typeof platformLabels => Object.hasOwn(platformLabels, k))
}
export function validateJob(job: WorkJob) {
  if (
    !job ||
    !occupations.includes(job.kind) ||
    typeof job.name !== 'string' ||
    !job.name.trim() ||
    job.name.length > 50 ||
    typeof job.id !== 'string' ||
    !job.id ||
    job.id.length > 120
  )
    throw Error('请检查工作名称或类型')
  if (
    !job.id.trim() ||
    job.id !== job.id.trim() ||
    ['library', 'all'].includes(job.id) ||
    (job.archived !== undefined && typeof job.archived !== 'boolean')
  )
    throw Error('工作编号或归档状态无效')
  if ((job.kind === 'driver') !== (job.id === platformId) || (job.kind === 'driver' && job.archived))
    throw Error('平台接单使用原运营档案')
  const c = job.config
  record(c)
  if (job.kind === 'driver' && !platforms(job).length) throw Error('请至少选一个接单平台')
  if (job.kind === 'salary') {
    nonzero(c.salary, '薪资')
    choose(c.basis, ['年薪', '月薪'])
    choose(c.cycle, ['每月', '每月两次', '每两周', '每周'])
    if (!(c.payrollEstimate === '1' && c.payday === '') && c.payday !== '月末' && !/^([1-9]|[12]\d|3[01])$/.test(c.payday)) throw Error('请填写 1 至 31 或月末')
    if (minor(c.hours, '每周工时', true) > 16800) throw Error('一周最多 168 小时')
    minor(c.leave, '带薪假', true)
  }
  if (job.kind === 'hourly') {
    nonzero(c.rate, '时薪')
    if (nonzero(c.factor, '加班倍率') > 10000) throw Error('请核对加班倍率')
    if (c.clock) {
      if (!validDate(c.clock.slice(0, 10)) || c.clock[10] !== 'T') throw Error('打卡时间无效')
      clock(c.clock.slice(11))
    }
  }
  if (job.kind === 'studio' && c.mode === '按小时') nonzero(c.rate, '参考时薪')
  if (job.kind === 'sales') {
    minor(c.base, '底薪', true)
    minor(c.goal, '目标', true)
    if (minor(c.percent, '提成率') > 10000) throw Error('提成率不得超过 100%')
  }
  if (job.kind === 'custom') workFormula(customFields(c.fields || ''), c.formula || '')
}
function clock(s: string) {
  if (typeof s !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(s)) throw Error('请填写班次时间')
  return +s.slice(0, 2) * 60 + +s.slice(3)
}
// Keep historical decimal hours exact and accept whole minutes without
// rounding a minute to 0.02 hours. A shift only has one overtime input.
function overtimeHundredthsOfMinute(v: Values) {
  const hours = minor(v.extra, '加班小时', true)
  if (v.extraMinutes === undefined) return hours * 60
  if (hours) throw Error('加班小时和加班分钟只能填写一项')
  return minor(v.extraMinutes, '加班分钟', true, 0) * 100
}
function single(job: WorkJob, e: WorkEntry): WorkRow {
  if (!validDate(e.date) || !e.title?.trim() || e.title.length > 120 || job.kind === 'driver')
    throw Error('请检查记录日期、名称和工作')
  record(e.values)
  const v = { ...e.values },
    details: [string, string][] = []
  let gross = 0,
    cost = 0,
    minutes = 0,
    status = v.paid || '已到账',
    received: number | undefined,
    due: number | undefined
  const add = (name: string, n: number) => details.push([name, '$' + money(n)])
  if (job.kind === 'salary') {
    const base = minor(v.gross, '税前工资'),
      extra = minor(v.bonus, '奖金', true),
      tax = minor(v.tax, '预扣税', true),
      other = minor(v.deduction, '其他扣款', true)
    gross = base + extra - tax - other
    if (gross < 0) throw Error('扣款不能超过税前工资和奖金')
    add('税前工资', base)
    add('奖金', extra)
    add('预扣税', tax)
    add('其他扣款', other)
  }
  if (job.kind === 'hourly') {
    if (v.netMinutes !== undefined || v.extraMinutes !== undefined) status = v.paid || '待收款'
    const rest = minor(v.break, '休息分钟', true, 0)
    if (v.netMinutes !== undefined) {
      minutes = nonzero(v.netMinutes, '净工时', 0)
      if (minutes > 1439 || v.start || v.end || rest || v.punch)
        throw Error('净工时须少于 24 小时，不能同时填写上下班时间或休息时长')
    } else {
      minutes = (clock(v.end) - clock(v.start) + 1440) % 1440 - rest
    }
    const extra = overtimeHundredthsOfMinute(v),
      rate = nonzero(v.rate, '时薪'),
      factor = nonzero(v.factor, '加班倍率')
    if (minutes <= 0 || extra > minutes * 100 || factor > 10000) throw Error('请核对班次、休息时间和加班时长')
    // Each pay component is rounded once to cents, before adding tips.
    const regular = Number((BigInt(minutes * 100 - extra) * BigInt(rate) + 3000n) / 6000n)
    const ot = Number((BigInt(extra) * BigInt(rate) * BigInt(factor) + 300000n) / 600000n),
      tips = minor(v.tips, '小费', true)
    v.regularPay = String(regular / 100)
    v.extraPay = String(ot / 100)
    gross = regular + ot + tips
    add('常规工资', regular)
    add('加班工资', ot)
    add('小费', tips)
  }
  if (job.kind === 'studio') {
    const price = minor(v.price, '项目金额'),
      deposit = minor(v.deposit, '定金', true),
      paid = minor(v.received, '其他已收', true)
    if (v.deadline && !validDate(v.deadline)) throw Error('请检查期限')
    if (deposit + paid > price) throw Error('实收超过项目金额')
    status = choose(v.stage, ['报价', '制作中', '已交付'])
    received = deposit + paid
    gross = status === '已交付' ? price : 0
    due = Math.max(gross - received, 0)
    if (status === '已交付') status = due ? '待收尾款' : '已结清'
    cost = minor(v.cost, '成本', true)
    add('项目金额', price)
    add('已收', received)
    add('应收', due)
    add('成本', cost)
  }
  if (job.kind === 'sales') {
    const amount = minor(v.amount, '金额'),
      pay = v.kind === '底薪'
    choose(v.kind, ['底薪', '订单'])
    const percent = pay ? 10000 : minor(v.percent, '提成率')
    if (percent > 10000) throw Error('提成率不得超过 100%')
    const potential = Number((BigInt(amount) * BigInt(percent) + 5000n) / 10000n)
    if (!pay && choose(v.stage, ['已回款', '待回款']) === '待回款') {
      status = '待回款'
      received = 0
      due = 0
    } else gross = potential
    if (!pay) {
      add('订单金额', amount)
      details.push(['提成率', v.percent + '%'])
      add(status === '待回款' ? '待确认提成' : '已赚提成', potential)
    } else add('底薪', amount)
  }
  if (job.kind === 'custom') {
    const fields = customFields(v.fields || job.config.fields)
    const value = workFormula(fields, v.formula || job.config.formula, v)
    gross = Math.max(value, 0)
    cost = Math.max(-value, 0)
    fields.forEach((f, i) => details.push([f, v['v' + i] || '—']))
  }
  if (isBusinessIncomeJob(job)) {
    if (v.kind || v.lot || v.quantity || v.price || v.fee) throw Error('经营收支不能混入库存买卖')
    gross = minor(v.businessGross, '经营收入')
    cost = minor(v.businessCost, '成本', true)
    if (!gross && !cost) throw Error('经营收入和成本不能同时为零')
    status = v.paid || '待收款'
    add('经营收入', gross)
    if (v.businessCost?.trim()) add('成本', cost)
    else details.push(['成本', '待核实'])
  } else if (job.kind === 'business') {
    choose(v.kind, ['买入', '卖出'])
    text(v.store, '采购平台')
    text(v.product, '商品名称')
    const n = nonzero(v.quantity, '数量', 0),
      price = minor(v.price, '单价'),
      fee = minor(v.fee, '手续费', true)
    const amount = safe(n * price)
    gross = v.kind === '买入' ? 0 : amount
    cost = v.kind === '卖出' ? fee : 0
    status = v.kind
    received = gross
    due = 0
    add(v.kind === '买入' ? '采购总成本' : '销售额', v.kind === '买入' ? safe(amount + fee) : gross)
    if (fee) add('手续费', fee)
  }
  if (received === undefined) received = choose(status, ['已到账', '待收款']) === '已到账' ? gross : 0
  return {
    ...e,
    values: v,
    gross: safe(gross) / 100,
    ...(isBusinessIncomeJob(job) && !v.businessCost?.trim() && { costPending: true }),
    cost: safe(cost) / 100,
    net: safe(gross - cost) / 100,
    received: safe(received) / 100,
    due: safe(due ?? gross - received) / 100,
    minutes,
    status,
    details,
  }
}

export const payrollCycles = { weekly: '每周', biweekly: '每两周', semimonthly: '每月两次', monthly: '每月' }
const divisors = { weekly: 52, biweekly: 26, semimonthly: 24, monthly: 12 }
const unit = 86400000
export const payrollOrdinal = (date: string) => Date.parse(date + 'T00:00:00Z') / unit
export const payrollDay = (day: number) => new Date(day * unit).toISOString().slice(0, 10)

export function nextPayrollVersion(versions: PayrollVersion[], v: PayrollVersion): PayrollVersion | undefined {
  const at = versions.findIndex(item => item.id === v.id)
  if (at < 0) return undefined
  for (let i = at + 1; i < versions.length; i++) {
    if (versions[i].trackId === v.trackId) return versions[i]
  }
  return undefined
}

export function payrollPeriod(v: PayrollVersion, next: PayrollVersion | undefined, date: string) {
  if (v.kind === 'driver' || !v.cycle) throw Error('司机收入请通过原 workIncome 日报查询与登记')
  if (date < v.effectiveDate || (next && date >= next.effectiveDate)) throw Error('日期不在该工作生效范围内')
  const begin = payrollOrdinal(v.effectiveDate), day = payrollOrdinal(date)
  let start: number, end: number
  if (v.cycle === 'monthly' || v.cycle === 'semimonthly') {
    const month = date.slice(0, 7)
    const first = payrollOrdinal(month + '-01')
    const last = Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)), 0) / unit
    start = v.cycle === 'semimonthly' && day >= first + 15 ? first + 15 : first
    end = v.cycle === 'semimonthly' && day < first + 15 ? first + 14 : last
  } else {
    const length = v.cycle === 'weekly' ? 7 : 14
    start = begin + Math.floor((day - begin) / length) * length
    end = start + length - 1
  }
  // Fixed periods start on the effective day. Calendar periods use actual
  // calendar days for partial starts and switches. Round only the final cents.
  const from = Math.max(start, begin), to = next ? Math.min(end, payrollOrdinal(next.effectiveDate) - 1) : end
  const annual = (v.salaryCents || 0) * (v.basis === 'monthly' ? 12 : 1)
  const estimate = Math.round(annual * (to - from + 1) / (divisors[v.cycle] * (end - start + 1)))
  return { periodStart: payrollDay(from), periodEnd: payrollDay(to), estimate }
}

export function shiftInterval(date: string, start: string, end: string) {
  const first = payrollOrdinal(date) * 1440 + clock(start)
  return [first, first + (clock(end) - clock(start) + 1440) % 1440]
}

export function checkOvertimeRule(v: PayrollVersion) {
  const { overtimeMode: mode, weeklyMinutes, weekStart, normalMinutes } = v
  if (mode === undefined && weekStart === undefined && weeklyMinutes === undefined) return
  if (v.kind !== 'hourly' || !mode || !['shift', 'daily', 'weekly', 'manual'].includes(mode))
    throw Error('请指定加班口径 shift、daily、weekly 或 manual')
  if (mode === 'weekly') {
    if (weeklyMinutes === undefined || !Number.isSafeInteger(weeklyMinutes) || weeklyMinutes < 1 || weeklyMinutes > 10080 ||
        weekStart === undefined || !Number.isSafeInteger(weekStart) || weekStart < 0 || weekStart > 6)
      throw Error('请确认每周正常工时和每周起始日（0 周日到 6 周六）')
  } else if (weeklyMinutes !== undefined || weekStart !== undefined) {
    throw Error('只有按周累计才可指定周工时或周起始日')
  }
  if ((mode === 'daily' || mode === 'shift') && !normalMinutes) throw Error('请确认该岗位的正常净工时')
}

// Group by the job's stable track across pay raises, never by a name, rate or
// pay period. Only explicit clock and net hours can be reclassified. The
// caller’s declared ordinary/overtime split remains authoritative, including 0.
function cumulativeOvertime(state: WorkState, rows: WorkRow[]) {
  const versions = new Map((state.payroll || []).filter(v => v.kind === 'hourly').map(v => [v.jobId, v]))
  const changes = new Map<string, number>()
  if (![...versions.values()].some(v => v.overtimeMode === 'daily' || v.overtimeMode === 'weekly')) return changes
  const history = new Map<string | undefined, Map<number, number>>()
  const ordered = rows.filter(r => versions.has(r.jobId)).sort((a, b) =>
    a.date.localeCompare(b.date) || (a.values.start || '').localeCompare(b.values.start || ''))
  for (const row of ordered) {
    const v = versions.get(row.jobId)!
    const day = payrollOrdinal(row.date)
    let totals = history.get(v.trackId)
    if (!totals) history.set(v.trackId, totals = new Map())
    const priorToday = totals.get(day) || 0
    totals.set(day, priorToday + row.minutes)
    if (!(v.overtimeMode === 'daily' || v.overtimeMode === 'weekly') ||
        row.values.overtimeBasis !== 'threshold' || row.values.hoursBasis === 'regular') continue
    let used = priorToday
    if (v.overtimeMode === 'weekly') {
      // 1970-01-01 is a Thursday. Use UTC ordinals for local calendar dates.
      const elapsed = ((day + 4 - v.weekStart!) % 7 + 7) % 7
      for (let n = 1; n <= elapsed; n++) used += totals.get(day - n) || 0
    }
    const threshold = v.overtimeMode === 'daily' ? v.normalMinutes! : v.weeklyMinutes!
    const extra = Math.min(row.minutes, Math.max(0, used + row.minutes - threshold))
    if (extra && v.overtimeMultiplier === undefined && row.values.factorOverride !== '1')
      throw Error('这份工作的加班按几倍计算？')
    if (extra * 100 !== overtimeHundredthsOfMinute(row.values)) changes.set(row.id, extra)
  }
  return changes
}

function checkHourlyDefaults(v: PayrollVersion) {
  checkOvertimeRule(v)
  const { normalMinutes, overtimeMultiplier, schedule } = v
  if (normalMinutes === undefined && overtimeMultiplier === undefined && schedule === undefined) return
  if (v.kind !== 'hourly') throw Error('只有时薪工作可以设置班次和加班规则')
  if (normalMinutes !== undefined && (!Number.isSafeInteger(normalMinutes) || normalMinutes < 1 || normalMinutes > 1439))
    throw Error('正常净工时应为 1 至 1439 分钟')
  if (overtimeMultiplier !== undefined && (typeof overtimeMultiplier !== 'number' || !(overtimeMultiplier > 0) ||
      overtimeMultiplier > 100 || Number(overtimeMultiplier.toFixed(2)) !== overtimeMultiplier))
    throw Error('请核对加班倍率')
  if (schedule !== undefined) {
    if (!schedule || typeof schedule !== 'object' || Array.isArray(schedule) ||
        Object.keys(schedule).some(k => !['start', 'end', 'breakMinutes'].includes(k)) ||
        !Number.isSafeInteger(schedule.breakMinutes) || schedule.breakMinutes < 0 ||
        schedule.breakMinutes >= (clock(schedule.end) - clock(schedule.start) + 1440) % 1440)
      throw Error('请核对班次和休息时间')
  }
}

// A payroll version belongs to a native job. Editing that job must not
// rewrite its historical rate, move shifts outside its dates or leave orphans.
function checkPayroll(state: WorkState, jobs: Map<string, WorkJob>, rows: WorkRow[]) {
  if (state.payroll === undefined) return
  if (!Array.isArray(state.payroll)) throw Error('工资版本格式无效')
  const seen = new Set<string>()
  const previous = new Map<string | undefined, PayrollVersion>()
  for (const v of state.payroll) {
    if (!v || typeof v !== 'object') throw Error('工资版本格式无效')
    const job = jobs.get(v.jobId)
    const prior = previous.get(v.trackId)
    if (!job || job.kind !== v.kind || !['salary', 'hourly', 'driver', 'business'].includes(v.kind) ||
        typeof v.id !== 'string' || !v.id.trim() || v.id.length > 120 || seen.has(v.id) ||
        !validDate(v.effectiveDate) || v.effectiveDate < '1000-01-01' || v.effectiveDate > '9998-12-31' ||
        (prior ? v.effectiveDate <= prior.effectiveDate : v.trackId !== undefined && v.trackId !== v.id))
      throw Error('请核对工资版本、生效日和关联工作')
    seen.add(v.id)
    previous.set(v.trackId, v)
    checkHourlyDefaults(v)
    if (v.groupingOnly !== undefined && (typeof v.groupingOnly !== 'boolean' ||
        (v.groupingOnly && (v.cycle !== 'monthly' || !['hourly', 'business'].includes(v.kind)))))
      throw Error('按月汇总仅适用于未设置结算周期的时薪和经营收支')
    if (v.kind === 'driver') continue
    const c = job.config
    if (v.jobId !== v.id || !v.cycle || !Object.hasOwn(payrollCycles, v.cycle) || payrollCycles[v.cycle] !== c.cycle ||
        (v.kind === 'business' && !isBusinessIncomeJob(job)) ||
        (v.kind === 'hourly' && minor(c.rate) !== v.rateCents) ||
        (v.kind === 'salary' && (v.salaryCents !== minor(c.salary) || v.basis !== (c.basis === '月薪' ? 'monthly' : 'annual'))))
      throw Error('修改薪资或周期请指定新的生效日，保留旧工资版本')
    const next = nextPayrollVersion(state.payroll, v)
    if (c.clock && (c.clock.slice(0, 10) < v.effectiveDate || next))
      throw Error('工作打卡早于生效日，或切换前尚未下班')
    const periods = new Set<string>()
    const spans: number[][] = []
    const shiftDates = new Map<string, boolean>()
    for (const row of rows) {
      if (row.jobId !== v.jobId) continue
      const { periodStart } = payrollPeriod(v, next, row.date)
      if (row.values.payrollPeriod !== periodStart) throw Error('记录不属于这个工资周期')
      if (v.kind === 'salary') {
        if (periods.has(periodStart)) throw Error('本期工资单已存在，请核对原记录')
        periods.add(periodStart)
      } else if (v.kind === 'hourly') {
        if (minor(row.values.rate) !== v.rateCents) throw Error('班次时薪与该工作生效版本不符')
        const durationOnly = row.values.netMinutes !== undefined
        if (shiftDates.get(row.date) || (durationOnly && shiftDates.has(row.date)))
          throw Error('当天已有班次，只有净工时时请更正原记录或补充起止时间')
        shiftDates.set(row.date, durationOnly)
        if (durationOnly) continue
        const span = shiftInterval(row.date, row.values.start, row.values.end)
        if (next && span[1] > payrollOrdinal(next.effectiveDate) * 1440) throw Error('跨夜班次跨越工作切换日')
        spans.push(span)
      }
    }
    spans.sort((a, b) => a[0] - b[0])
    if (spans.some(([a], n) => n > 0 && a < spans[n - 1][1])) throw Error('班次重复或重叠')
  }
}

export function workRows(state: WorkState): WorkRow[] {
  if (
    !state ||
    state.version !== 1 ||
    !Number.isSafeInteger(state.revision) ||
    state.revision < 0 ||
    ![state.jobs, state.entries, state.links].every(Array.isArray)
  )
    throw Error('工作资料格式无效')
  const jobs = new Map<string, WorkJob>(),
    ids = new Set<string>(),
    bases = new Set<string>()
  const names = new Set<string>()
  for (const j of state.jobs) {
    validateJob(j)
    if (jobs.has(j.id)) throw Error('工作编号重复')
    if (names.has(j.name.trim())) throw Error('工作名称重复')
    names.add(j.name.trim())
    jobs.set(j.id, j)
  }
  const rows = state.entries.map((e) => {
    const job = jobs.get(e.jobId)
    if (!job || typeof e.id !== 'string' || !e.id.trim() || e.id.length > 120 || ids.has(e.id))
      throw Error('工作记录归属或编号无效')
    ids.add(e.id)
    const row = single(job, e)
    if (job.kind === 'sales' && row.values.kind === '底薪') {
      const month = JSON.stringify([e.jobId, e.date.slice(0, 7)])
      if (bases.has(month)) throw Error('当月已登记底薪，请编辑原记录')
      bases.add(month)
    }
    return row
  })
  checkPayroll(state, jobs, rows)
  if (cumulativeOvertime(state, rows).size) throw Error('累计加班与已记录工时不符，请核对班次')
  const index = new Map(rows.map((r) => [r.id, r]))
  const linked = new Set<string>()
  const sums = new Map<string, number>()
  const allocations = new Map<string, number>()
  for (const l of state.links) {
    const row = index.get(l.entryId)
    if (
      !row ||
      !l.id ||
      linked.has(l.id) ||
      !['income', 'expense'].includes(l.type) ||
      (l.postedDate !== undefined && !validDate(l.postedDate)) ||
      (l.postedAccount !== undefined && typeof l.postedAccount !== 'string') ||
      !Number.isSafeInteger(l.cents) ||
      l.cents <= 0
    )
      throw Error('财务关联无效')
    if (typeof l.id !== 'string' || !l.id.trim()) throw Error('财务关联无效')
    if (l.splitPeriods !== undefined && (l.splitPeriods !== true || !l.allocations || !l.postedDate))
      throw Error('工资分配缺少原到账信息')
    if (l.allocations !== undefined) {
      const seen = new Set<string>()
      if (l.type !== 'income' || !Array.isArray(l.allocations) || l.allocations[0]?.entryId !== l.entryId ||
          !row.values.payrollPeriod || !state.payroll?.some(v => v.jobId === row.jobId && v.kind !== 'driver'))
        throw Error('工资关联无效')
      let total = 0
      const periods = new Set<string>()
      for (const part of l.allocations) {
        const target = index.get(part.entryId)
        if (!target || (l.splitPeriods
          ? !target.values.payrollPeriod || target.date > l.postedDate! ||
            !state.payroll?.some(v => v.jobId === target.jobId && (v.kind === 'hourly' || v.kind === 'salary'))
          : target.jobId !== row.jobId || target.values.payrollPeriod !== row.values.payrollPeriod) ||
            seen.has(part.entryId) || !Number.isSafeInteger(part.cents) || part.cents <= 0)
          throw Error('工资关联与工作周期不符')
        seen.add(part.entryId)
        periods.add(target.jobId + ':' + target.values.payrollPeriod)
        total += part.cents
        const cents = (allocations.get(part.entryId) || 0) + part.cents
        if (cents > Math.round(target.gross * 100)) throw Error('工资关联金额超过该记录的应发金额')
        allocations.set(part.entryId, cents)
        target.received = cents / 100
        target.due = (Math.round(target.gross * 100) - cents) / 100
        target.status = target.due === 0 ? '已到账' : '部分到账'
        target.linked = true
      }
      if (l.splitPeriods && periods.size < 2) throw Error('请确认不同岗位或工资期的分摊')
      if (total !== l.cents) throw Error('工资关联总额与流水不符')
      linked.add(l.id)
      continue
    }
    const key = l.type + ':' + l.entryId
    const cents = (sums.get(key) || 0) + l.cents
    if (cents > cashFor(jobs.get(row.jobId)!, row)[l.type]) throw Error('已关联的金额较大，请先核对财务记录')
    sums.set(key, cents)
    row.linked = true
    linked.add(l.id)
  }
  for (const id of allocations.keys()) if (sums.has('income:' + id)) throw Error('工资记录不可重复关联')
  const batches = new Map<string, { row: WorkRow; qty: number; total: number; used: number; cost: number }>()
  const stock = rows.filter((r) => jobs.get(r.jobId)!.kind === 'business' && !isBusinessIncomeJob(jobs.get(r.jobId)!))
  for (const row of stock.filter((r) => r.values.kind === '买入')) {
    const v = row.values,
      qty = Number(v.quantity),
      total = qty * minor(v.price) + minor(v.fee, '手续费', true)
    v.unitCost = (total / qty / 100).toFixed(2)
    batches.set(row.id, { row, qty, total, used: 0, cost: 0 })
  }
  for (const row of stock.filter((r) => r.values.kind === '卖出').sort((a, b) => a.date.localeCompare(b.date))) {
    const v = row.values,
      b = batches.get(v.lot)
    if (
      !b ||
      b.row.jobId !== row.jobId ||
      b.row.date > row.date ||
      b.row.values.product !== v.product ||
      b.row.values.store !== v.store
    )
      throw Error('请核对采购批次、平台、商品和交易日期')
    b.used += Number(v.quantity)
    if (b.used > b.qty) throw Error('卖出数量超过所选批次库存')
    // Charge the difference of the rounded cumulative costs so the last sale consumes every cent.
    const cumulative = Number((2n * BigInt(b.total) * BigInt(b.used) + BigInt(b.qty)) / (2n * BigInt(b.qty)))
    const soldCost = cumulative - b.cost
    b.cost = cumulative
    row.cost = safe(soldCost + minor(v.fee, '手续费', true)) / 100
    row.net = Math.round((row.gross - row.cost) * 100) / 100
    v.unitCost = b.row.values.unitCost
    row.details.push(['已售成本', '$' + money(soldCost)])
  }
  for (const b of batches.values()) {
    b.row.values.remainingQty = String(b.qty - b.used)
    b.row.values.remainingCost = String((b.total - b.cost) / 100)
    b.row.details.push(['剩余', String(b.qty - b.used)], ['库存成本', '$' + money(b.total - b.cost)])
  }
  return rows
}
export function cashFor(job: WorkJob, row: WorkRow) {
  const v = row.values
  const expense =
    job.kind !== 'business' || isBusinessIncomeJob(job)
      ? Math.round(row.cost * 100)
      : minor(v.fee, '手续费', true) + (v.kind === '买入' ? +v.quantity * minor(v.price) : 0)
  return { income: Math.round(row.received * 100), expense: safe(expense) }
}
export function reviseWork(state: WorkState, action: WorkJob | WorkEntry | { remove: string }): WorkState {
  const next = { ...state, revision: state.revision + 1 }
  if ('remove' in action) {
    const removed = state.entries.find((e) => e.id === action.remove)
    if (!removed || state.jobs.find((j) => j.id === removed.jobId)?.archived) throw Error('请选择未归档工作的有效记录')
    if (state.links.some((x) => x.entryId === action.remove || x.allocations?.some(p => p.entryId === action.remove)))
      throw Error('请先在工作记录中解除财务关联')
    next.entries = state.entries.filter((e) => e.id !== action.remove)
  } else if ('config' in action) {
    const old = state.jobs.find((j) => j.id === action.id)
    if (old && old.kind !== action.kind) throw Error('不能更改旧工作模板')
    if (action.kind === 'hourly' && action.archived && (old?.config.clock || action.config.clock))
      throw Error('请先下班或取消打卡，再归档工作。')
    if (old?.kind === 'custom')
      next.entries = state.entries.map((e) =>
        e.jobId === old.id
          ? {
              ...e,
              values: {
                ...e.values,
                fields: e.values.fields || old.config.fields,
                formula: e.values.formula || old.config.formula,
              },
            }
          : e,
      )
    if (state.jobs.some((j) => j.id !== action.id && j.name.trim() === action.name.trim()))
      throw Error('已有同名工作，请换个名称')
    next.jobs = old ? state.jobs.map((j) => (j.id === action.id ? action : j)) : [...state.jobs, action]
  } else {
    const old = state.entries.find((e) => e.id === action.id)
    if (old && old.jobId !== action.jobId) throw Error('不能更改记录所属工作')
    if (!state.jobs.some((j) => j.id === action.jobId && !j.archived)) throw Error('请先恢复这份工作')
    let entry = action
    const versions = state.payroll ?? []
    const version = versions.find(v => v.jobId === action.jobId)
    if (version) {
      const { periodStart } = payrollPeriod(version, nextPayrollVersion(versions, version), action.date)
      if (old && old.values.payrollPeriod !== periodStart) throw Error('不能跨工资周期移动已有记录')
      entry = { ...action, values: { ...action.values, payrollPeriod: periodStart } }
      if (old && state.links.some(l => l.entryId === old.id || l.allocations?.some(a => a.entryId === old.id))) {
        const keys = new Set([...Object.keys(old.values), ...Object.keys(entry.values)])
        if (old.date !== entry.date || [...keys].some(k => old.values[k] !== entry.values[k]))
          throw Error('修改已关联的工资记录前请先核对并解除原关联')
      }
    }
    next.entries = old ? state.entries.map((e) => (e.id === entry.id ? entry : e)) : [...state.entries, entry]
    if (action.values.punch && !old) {
      const job = state.jobs.find((j) => j.id === action.jobId)!
      if (job.kind !== 'hourly' || job.config.clock !== action.values.punch) throw Error('打卡状态已变更')
      next.jobs = state.jobs.map((j) => (j === job ? { ...j, config: { ...j.config, clock: '' } } : j))
    }
  }
  if (!('config' in action) && next.payroll?.some(v => v.overtimeMode === 'daily' || v.overtimeMode === 'weekly')) {
    const jobs = new Map(next.jobs.map(j => [j.id, j]))
    const changes = cumulativeOvertime(next, next.entries.filter(e => jobs.get(e.jobId)?.kind === 'hourly')
      .map(e => single(jobs.get(e.jobId)!, e)))
    if (changes.size) next.entries = next.entries.map(e => {
      if (!changes.has(e.id)) return e
      if (e.values.paid !== '待收款' || linkedAmount(next, e.id, 'income'))
        throw Error('这次报工将改变已经收款的班次，请先核对工资关联')
      return { ...e, values: { ...e.values, extraMinutes: String(changes.get(e.id)) } }
    })
  }
  workRows(next)
  return next
}
export const linkedAmount = (s: WorkState, id: string, type: 'income' | 'expense') =>
  s.links.filter((x) => x.type === type).reduce((n, x) => n + (x.allocations
    ? x.allocations.find(part => part.entryId === id)?.cents ?? 0
    : x.entryId === id ? x.cents : 0), 0)
