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
}
export interface WorkState {
  version: 1
  revision: number
  jobs: WorkJob[]
  entries: WorkEntry[]
  links: WorkLink[]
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
    if (c.payday !== '月末' && !/^([1-9]|[12]\d|3[01])$/.test(c.payday)) throw Error('请填写 1 至 31 或月末')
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
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(s)) throw Error('请填写班次时间')
  return +s.slice(0, 2) * 60 + +s.slice(3)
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
    const duration = (clock(v.end) - clock(v.start) + 1440) % 1440
    minutes = duration - minor(v.break, '休息分钟', true, 0)
    const extra = minor(v.extra, '加班小时', true),
      rate = nonzero(v.rate, '时薪'),
      factor = nonzero(v.factor, '加班倍率')
    if (minutes <= 0 || extra * 60 > minutes * 100 || factor > 10000) throw Error('请核对班次、休息时间和加班时长')
    const regular = Math.round(((minutes * 100 - extra * 60) * rate) / 6000)
    const ot = Math.round((extra * rate * factor) / 10000),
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
  if (job.kind === 'business') {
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
    cost: safe(cost) / 100,
    net: safe(gross - cost) / 100,
    received: safe(received) / 100,
    due: safe(due ?? gross - received) / 100,
    minutes,
    status,
    details,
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
  const index = new Map(rows.map((r) => [r.id, r]))
  const linked = new Set<string>()
  const sums = new Map<string, number>()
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
    const key = l.type + ':' + l.entryId
    const cents = (sums.get(key) || 0) + l.cents
    if (cents > cashFor(jobs.get(row.jobId)!, row)[l.type]) throw Error('已关联的金额较大，请先核对财务记录')
    sums.set(key, cents)
    row.linked = true
    linked.add(l.id)
  }
  const batches = new Map<string, { row: WorkRow; qty: number; total: number; used: number; cost: number }>()
  const stock = rows.filter((r) => jobs.get(r.jobId)!.kind === 'business')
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
    job.kind !== 'business'
      ? Math.round(row.cost * 100)
      : minor(v.fee, '手续费', true) + (v.kind === '买入' ? +v.quantity * minor(v.price) : 0)
  return { income: Math.round(row.received * 100), expense: safe(expense) }
}
export function reviseWork(state: WorkState, action: WorkJob | WorkEntry | { remove: string }): WorkState {
  const next = { ...state, revision: state.revision + 1 }
  if ('remove' in action) {
    const removed = state.entries.find((e) => e.id === action.remove)
    if (!removed || state.jobs.find((j) => j.id === removed.jobId)?.archived) throw Error('请选择未归档工作的有效记录')
    if (state.links.some((x) => x.entryId === action.remove)) throw Error('请先在工作记录中解除财务关联')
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
    next.entries = old ? state.entries.map((e) => (e.id === action.id ? action : e)) : [...state.entries, action]
    if (action.values.punch && !old) {
      const job = state.jobs.find((j) => j.id === action.jobId)!
      if (job.kind !== 'hourly' || job.config.clock !== action.values.punch) throw Error('打卡状态已变更')
      next.jobs = state.jobs.map((j) => (j === job ? { ...j, config: { ...j.config, clock: '' } } : j))
    }
  }
  workRows(next)
  return next
}
export const linkedAmount = (s: WorkState, id: string, type: 'income' | 'expense') =>
  s.links.filter((x) => x.type === type && x.entryId === id).reduce((n, x) => n + x.cents, 0)
