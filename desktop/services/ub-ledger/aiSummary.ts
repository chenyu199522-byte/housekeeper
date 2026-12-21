import type { OperatingLedger } from './operations'
import type { DailyRecord, PlatformFilter } from './types'
import { workPlatformLabel } from './types'
import { getActualTotalIncome } from './income'

type Scope = {
  start: string
  end: string
  platform: PlatformFilter
  vehicle: number | null
}

function inScope(r: DailyRecord, { start, end, platform, vehicle }: Scope) {
  return (
    r.date >= start &&
    r.date <= end &&
    (platform === 'all' || r.platform === platform) &&
    (vehicle === null || r.vehicleId === vehicle)
  )
}

// Daily reports already include tips and bonuses. Group by the report's work
// date across selected platforms and vehicles, not by the bank deposit date.
export function bestSavedDay(rows: readonly DailyRecord[], scope: Scope, question = ''): string {
  const q = question.normalize('NFKC').replace(/\s/g, '').toLowerCase()
  // Never silently answer for the visible period when another period was asked for.
  if (
    /(?:上|本|这|去|今|前|近|过去|最近|所有|全部|整|每|\d)个?(?:月|周|年|季度|星期|天)|最近|过去|至今|以来|全部历史|所有记录|周末|工作日|车[辆号]|第.辆/.test(
      q,
    )
  )
    return (
      '当前仅查询页面筛选范围（' + scope.start + ' 至 ' + scope.end + '）。请先选好期间和车辆，再问「哪天收入最高」。'
    )
  const names = new Set<PlatformFilter>()
  for (const [raw] of q.matchAll(/(?:uber|ub|优步)(?:eats|外卖)?|lyft|doordash/g)) {
    names.add(/eats|外卖/.test(raw) ? 'uber_eats' : raw === 'lyft' || raw === 'doordash' ? raw : 'uber')
  }
  if (names.size > 1 || (names.size && scope.platform !== 'all' && !names.has(scope.platform)))
    return '指定的平台与当前筛选不一致，请先在历史记录中选择要比较的平台。'
  const selected = names.size ? { ...scope, platform: [...names][0] } : scope
  const centsByDay = new Map<string, number>()
  for (const r of rows) {
    if (!inScope(r, selected)) continue
    const cents = Math.round(getActualTotalIncome(r) * 100)
    if (r.isRestDay && cents === 0) continue
    const total = (centsByDay.get(r.date) ?? 0) + cents
    if (!Number.isSafeInteger(total)) return '金额超出可精确计算的范围，请核对日报。'
    centsByDay.set(r.date, total)
  }
  if (!centsByDay.size) return '当前筛选范围内暂无可比较的已保存工作日报。'
  let best = -Infinity
  const dates: string[] = []
  for (const [date, cents] of centsByDay) {
    if (cents > best) {
      best = cents
      dates.length = 0
    }
    if (best === cents) dates.push(date)
  }
  const tie = dates.length > 1
  const scopeLabel = selected.platform === 'all' ? '全部平台' : workPlatformLabel(selected.platform)
  return (
    '当前筛选范围内（' +
    scopeLabel +
    '），' +
    dates.sort().join('、') +
    (tie ? ' 并列最高，每天' : ' 最高，') +
    '日报总收入为 $' +
    (best / 100).toFixed(2) +
    '（未扣成本）。'
  )
}

// Use saved amounts only. Never serialize a draft, search string, vehicle, account, transaction or note.
export function savedWorkSummary(
  ledger: OperatingLedger,
  scope: Scope,
  history?: { records: DailyRecord[]; income: number; cost: number },
): string {
  const { start, end, platform, vehicle } = scope
  const rows = history ? history.records : ledger.engine.state.daily.filter((r) => inScope(r, scope))
  const stats = history ? undefined : ledger.stats(start, end, vehicle, platform)
  if (!rows.length && !stats?.operatingCost && !stats?.workIncome) return ''
  const income = history ? history.income : stats!.workIncome
  const cost = history ? history.cost : stats!.operatingCost
  const minutes = rows.reduce((total, r) => total + r.workMinutes, 0)
  const knownOrders = rows.filter((r) => r.tripCount !== undefined)
  const orders = knownOrders.reduce((total, r) => total + r.tripCount!, 0)
  const points = rows.filter((r) => r.points !== undefined)
  return [
    start === end ? start : start + ' 至 ' + end,
    platform === 'all' ? '全部平台' : workPlatformLabel(platform),
    rows.length + ' 条已保存记录',
    '收入 USD ' + income.toFixed(2),
    (history || platform !== 'all' ? '明确关联成本' : '成本') + ' USD ' + cost.toFixed(2),
    '净收入 USD ' + (income - cost).toFixed(2),
    minutes + ' 分钟',
    knownOrders.length && '已填订单 ' + orders + ' 单',
    platform !== 'all' && points.length && '已填积分 ' + points.reduce((total, r) => total + r.points!, 0) + ' 分',
  ]
    .filter(Boolean)
    .join(' · ')
}
