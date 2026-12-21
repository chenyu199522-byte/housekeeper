// Adapted from 跑单账本 (paodan-ledger 1.0.1) @ 91875f48 (MIT).
import type {
  CostBreakdown,
  DailyMetrics,
  DailyRecord,
  RepaymentSummary,
  VehicleSettings
} from './types'
import { getActualTotalIncome } from './income'

export const roundMoney = (value: number): number =>
  Number((Number.isFinite(value) ? value : 0).toFixed(2))

export const roundMiles = (value: number): number =>
  Number((Number.isFinite(value) ? value : 0).toFixed(2))

export const safeDivide = (numerator: number, denominator: number): number =>
  denominator > 0 && Number.isFinite(numerator) && Number.isFinite(denominator)
    ? numerator / denominator
    : 0

/** Analytics always include occupied and unoccupied working travel, never personal travel.
 * Persisted v2 `workMiles` is a legacy name for passenger miles; do not sum it twice.
 */
export const getOperatingWorkMiles = (record: Pick<DailyRecord, 'activeMiles' | 'deadheadMiles'>): number =>
  roundMiles(record.activeMiles + record.deadheadMiles)

export interface DailyMileageResult {
  totalMiles: number
  activeMiles: number
  deadheadMiles: number
  personalMiles: number
  workMiles: number
}

export const DAILY_MILEAGE_ERROR =
  '空跑里程与非工作里程之和不能超过今日总里程。'
export const WORK_MILEAGE_ERROR = '空跑里程不能超过工作里程。'
export const DRIVING_MILEAGE_ERROR = '空跑里程与非工作里程之和不能超过行驶里程。'

/**
 * v2 输入兼容：行驶里程是当天车辆总增量；历史 workMiles 字段保存载客里程。
 * 分析口径的工作总里程请使用 getOperatingWorkMiles，不改写旧字段。
 * rejectInvalid=false 用于实时预览，输入尚未完成时仍保证所有结果有限且不为负数。
 */
export function calculateDrivingMileage(
  drivingMilesValue: number,
  emptyMilesValue: number,
  personalMilesValue: number,
  rejectInvalid = true
): DailyMileageResult {
  validateNonNegative({
    行驶里程: drivingMilesValue,
    空跑里程: emptyMilesValue,
    非工作里程: personalMilesValue
  })
  const totalMiles = roundMiles(drivingMilesValue)
  const emptyMiles = roundMiles(emptyMilesValue)
  const personalMiles = roundMiles(personalMilesValue)
  const invalid = roundMiles(emptyMiles + personalMiles) > totalMiles
  if (invalid && rejectInvalid) throw new Error(DRIVING_MILEAGE_ERROR)
  const safePersonalMiles = invalid ? Math.min(personalMiles, totalMiles) : personalMiles
  const remainingAfterPersonal = roundMiles(Math.max(0, totalMiles - safePersonalMiles))
  const safeEmptyMiles = invalid ? Math.min(emptyMiles, remainingAfterPersonal) : emptyMiles
  const workMiles = roundMiles(Math.max(0, totalMiles - safeEmptyMiles - safePersonalMiles))
  return {
    totalMiles,
    activeMiles: workMiles,
    deadheadMiles: safeEmptyMiles,
    personalMiles: safePersonalMiles,
    workMiles
  }
}

export function calculateWorkMileage(
  workMilesValue: number,
  emptyMilesValue: number,
  personalMilesValue: number,
  rejectInvalid = true
): DailyMileageResult {
  validateNonNegative({
    工作里程: workMilesValue,
    空跑里程: emptyMilesValue,
    非工作里程: personalMilesValue
  })
  const workMiles = roundMiles(workMilesValue)
  const emptyMiles = roundMiles(emptyMilesValue)
  const personalMiles = roundMiles(personalMilesValue)
  const invalid = emptyMiles > workMiles
  if (invalid && rejectInvalid) throw new Error(WORK_MILEAGE_ERROR)
  const safeEmptyMiles = invalid ? workMiles : emptyMiles
  const activeMiles = roundMiles(Math.max(0, workMiles - safeEmptyMiles))
  return {
    totalMiles: roundMiles(workMiles + personalMiles),
    activeMiles,
    deadheadMiles: safeEmptyMiles,
    personalMiles,
    workMiles
  }
}

export function calculateDailyMileage(
  totalMilesValue: number,
  deadheadMilesValue: number,
  personalMilesValue: number,
  rejectInvalid = true
): DailyMileageResult {
  validateNonNegative({
    今日总里程: totalMilesValue,
    空跑里程: deadheadMilesValue,
    非工作里程: personalMilesValue
  })
  const totalMiles = roundMiles(totalMilesValue)
  const deadheadMiles = roundMiles(deadheadMilesValue)
  const personalMiles = roundMiles(personalMilesValue)
  const invalid = roundMiles(deadheadMiles + personalMiles) > totalMiles
  if (invalid && rejectInvalid) throw new Error(DAILY_MILEAGE_ERROR)
  const safePersonalMiles = invalid ? Math.min(personalMiles, totalMiles) : personalMiles
  const workMiles = roundMiles(Math.max(0, totalMiles - safePersonalMiles))
  const safeDeadheadMiles = invalid ? Math.min(deadheadMiles, workMiles) : deadheadMiles
  const activeMiles = roundMiles(Math.max(0, workMiles - safeDeadheadMiles))
  return {
    totalMiles,
    activeMiles,
    deadheadMiles: safeDeadheadMiles,
    personalMiles: safePersonalMiles,
    workMiles
  }
}

export interface OdometerChainInput {
  id: number
  date: string
  activeMiles: number
  deadheadMiles: number
  personalMiles: number
  legacyUnclassifiedMiles?: number
  mileageRuleVersion?: 1 | 2
}

export interface OdometerChainEntry {
  id: number
  date: string
  workMiles: number
  vehicleMiles: number
  legacyUnclassifiedMiles: number
  totalMiles: number
  startOdometer: number
  endOdometer: number
}

export function calculateOdometerChain(
  initialOdometer: number,
  records: OdometerChainInput[]
): OdometerChainEntry[] {
  validateNonNegative({ 初始里程: initialOdometer })
  let currentOdometer = roundMiles(initialOdometer)
  return [...records]
    .sort((first, second) => first.date.localeCompare(second.date) || first.id - second.id)
    .map((record) => {
      validateNonNegative({
        载客里程: record.activeMiles,
        空跑里程: record.deadheadMiles,
        非工作里程: record.personalMiles,
        历史未分类里程: record.legacyUnclassifiedMiles ?? 0
      })
      const isNewMileageRule = record.mileageRuleVersion === 2
      const workMiles = roundMiles(
        isNewMileageRule ? record.activeMiles : record.activeMiles + record.deadheadMiles
      )
      const vehicleMiles = roundMiles(
        record.activeMiles + record.deadheadMiles + record.personalMiles
      )
      const legacyUnclassifiedMiles = roundMiles(record.legacyUnclassifiedMiles ?? 0)
      const totalMiles = roundMiles(vehicleMiles + legacyUnclassifiedMiles)
      const startOdometer = currentOdometer
      const endOdometer = roundMiles(startOdometer + totalMiles)
      currentOdometer = endOdometer
      return {
        id: record.id,
        date: record.date,
        workMiles,
        vehicleMiles,
        legacyUnclassifiedMiles,
        totalMiles,
        startOdometer,
        endOdometer
      }
    })
}

export function parseWorkTime(value: string): number {
  const normalized = value.trim()
  if (!normalized) return 0
  const match = /^(\d{1,3})(?:\.(\d{1,2}))?$/.exec(normalized)
  if (!match) throw new Error('工作时间格式应为“小时.分钟”，例如 8.30')
  const hours = Number(match[1])
  const minutes = Number(match[2] ?? '0')
  if (minutes > 59) throw new Error('分钟必须在 00 至 59 之间')
  return hours * 60 + minutes
}

export function formatWorkTime(minutes: number): string {
  const safe = Math.max(0, Math.round(Number.isFinite(minutes) ? minutes : 0))
  const h = Math.floor(safe / 60)
  const m = safe % 60
  return `${h}.${String(m).padStart(2, '0')}`
}

export function formatWorkDuration(minutes: number): string {
  const safe = Math.max(0, Math.round(Number.isFinite(minutes) ? minutes : 0))
  const days = Math.floor(safe / (24 * 60))
  const hours = Math.floor((safe % (24 * 60)) / 60)
  const remainingMinutes = safe % 60
  const parts: string[] = []
  if (days > 0) parts.push(`${days}天`)
  if (hours > 0) parts.push(`${hours}小时`)
  if (remainingMinutes > 0 || parts.length === 0) parts.push(`${remainingMinutes}分钟`)
  return parts.join('')
}

function clockMinutes(value: string, label: string): number {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value)
  if (!match) throw new Error(`${label}必须使用24小时制，例如 18:30`)
  return Number(match[1]) * 60 + Number(match[2])
}

export function validateClockTime(value: string, label = '时间'): void {
  if (value) clockMinutes(value, label)
}

export function calculateWorkMinutesFromTimes(
  departureTime: string,
  arrivalTime: string
): number | null {
  if (!departureTime || !arrivalTime) return null
  const departure = clockMinutes(departureTime, '出发时间')
  let arrival = clockMinutes(arrivalTime, '结束时间')
  if (arrival < departure) arrival += 24 * 60
  return arrival - departure
}

export function validateNonNegative(values: Record<string, number>): void {
  for (const [label, value] of Object.entries(values)) {
    if (!Number.isFinite(value)) throw new Error(`${label}必须是有效数字`)
    if (value < 0) throw new Error(`${label}不得为负数`)
    if (value > 999_999_999) throw new Error(`${label}超出允许范围`)
  }
}

export function calculateDaily(
  record: Pick<
    DailyRecord,
    | 'income'
    | 'activeMiles'
    | 'deadheadMiles'
    | 'personalMiles'
    | 'chargingCost'
    | 'tollCost'
    | 'workMinutes'
    | 'startOdometer'
    | 'endOdometer'
    | 'workMiles'
    | 'mileageRuleVersion'
  > & Partial<Pick<DailyRecord, 'totalIncome' | 'baseIncome' | 'tipIncome' | 'bonusIncome' | 'energyCost'>>,
  distributed: Partial<Omit<CostBreakdown, 'charging' | 'toll'>> = {}
): DailyMetrics {
  const workMiles = getOperatingWorkMiles(record)
  const vehicleMiles = roundMiles(
    record.activeMiles + record.deadheadMiles + record.personalMiles
  )
  const totalMiles = roundMiles(Math.max(0, record.endOdometer - record.startOdometer))
  const costs: CostBreakdown = {
    charging: roundMoney(
      Number.isFinite(record.energyCost) ? Number(record.energyCost) : record.chargingCost
    ),
    toll: roundMoney(record.tollCost),
    maintenance: roundMoney(distributed.maintenance ?? 0),
    insurance: roundMoney(distributed.insurance ?? 0),
    registration: roundMoney(distributed.registration ?? 0),
    tire: roundMoney(distributed.tire ?? 0)
  }
  const operatingCost = roundMoney(Object.values(costs).reduce((sum, cost) => sum + cost, 0))
  const tipIncome = roundMoney(Number.isFinite(record.tipIncome) ? Number(record.tipIncome) : 0)
  const bonusIncome = roundMoney(
    Number.isFinite(record.bonusIncome) ? Number(record.bonusIncome) : 0
  )
  const totalIncome = getActualTotalIncome(record)
  const baseIncome = roundMoney(
    Number.isFinite(record.baseIncome)
      ? Number(record.baseIncome)
      : totalIncome - tipIncome - bonusIncome
  )
  const regularIncome = roundMoney(totalIncome - bonusIncome)
  const netIncome = roundMoney(totalIncome - operatingCost)
  const regularNetIncome = roundMoney(regularIncome - operatingCost)
  const baseNetIncome = roundMoney(baseIncome - operatingCost)
  const hours = record.workMinutes / 60
  return {
    workMiles,
    vehicleMiles,
    totalMiles,
    operatingCost,
    netIncome,
    regularNetIncome,
    baseNetIncome,
    grossHourly: roundMoney(safeDivide(regularIncome, hours)),
    baseGrossHourly: roundMoney(safeDivide(baseIncome, hours)),
    netHourly: roundMoney(safeDivide(regularNetIncome, hours)),
    baseNetHourly: roundMoney(safeDivide(baseNetIncome, hours)),
    deadheadRate: Number((safeDivide(record.deadheadMiles, workMiles) * 100).toFixed(1)),
    grossPerWorkMile: roundMoney(safeDivide(regularIncome, workMiles)),
    baseGrossPerWorkMile: roundMoney(safeDivide(baseIncome, workMiles)),
    netPerWorkMile: roundMoney(safeDivide(regularNetIncome, workMiles)),
    baseNetPerWorkMile: roundMoney(safeDivide(baseNetIncome, workMiles)),
    costPerVehicleMile: roundMoney(safeDivide(operatingCost, vehicleMiles)),
    costs
  }
}

export function mileageMismatch(
  record: Pick<DailyRecord, 'activeMiles' | 'deadheadMiles' | 'personalMiles' | 'startOdometer' | 'endOdometer'>
): number {
  const classified = record.activeMiles + record.deadheadMiles + record.personalMiles
  const odometer = record.endOdometer - record.startOdometer
  return roundMiles(Math.abs(classified - odometer))
}

export function calculateRepayment(
  vehicle: VehicleSettings,
  datedNetIncome: Array<{ date: string; netIncome: number }>
): RepaymentSummary {
  const recordedNetIncome = roundMoney(datedNetIncome.reduce((sum, item) => sum + item.netIncome, 0))
  const recoveredAmount = roundMoney(vehicle.preRecoveredAmount + recordedNetIncome)
  const remainingAmount = roundMoney(Math.max(0, vehicle.purchasePrice - recoveredAmount))
  const progress = Number(
    (Math.min(1, Math.max(0, safeDivide(recoveredAmount, vehicle.purchasePrice))) * 100).toFixed(1)
  )
  let running = vehicle.preRecoveredAmount
  let breakEvenDate: string | null = vehicle.breakEvenDate ?? null
  if (!breakEvenDate && vehicle.purchasePrice > 0) {
    for (const item of [...datedNetIncome].sort((a, b) => a.date.localeCompare(b.date))) {
      running += item.netIncome
      if (running >= vehicle.purchasePrice) {
        breakEvenDate = item.date
        break
      }
    }
  }
  return {
    purchasePrice: roundMoney(vehicle.purchasePrice),
    preRecoveredAmount: roundMoney(vehicle.preRecoveredAmount),
    recordedNetIncome,
    recoveredAmount,
    remainingAmount,
    progress,
    totalProfitAfterVehicle: roundMoney(recoveredAmount - vehicle.purchasePrice),
    breakEvenDate
  }
}
