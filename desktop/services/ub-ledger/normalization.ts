import { isWorkPlatform } from "./types";
// UBER schema 10 normalization, retained for v1/v2 compatibility.
import { roundMoney, roundMiles, validateNonNegative, calculateDrivingMileage, calculateWorkMileage, calculateDailyMileage } from './calculations';
import { getActualTotalIncome } from './income';
import type { DailyRecord, DailyDraft } from './types';
export function optionalCount(value: string | number | undefined, label: string): number | undefined {
  if (value === undefined || (typeof value === 'string' && !value.trim())) return undefined
  if ((typeof value !== 'number' && (typeof value !== 'string' || !/^\d+$/.test(value.trim()))) || !Number.isSafeInteger(Number(value)))
    throw new Error(`${label}必须是非负整数`)
  return draftNumber(value, label)
}

export function normalizeDailyRecord(record: DailyRecord): DailyRecord {
  if (record.platform !== undefined && !isWorkPlatform(record.platform)) throw new Error('工作平台无效')
  const legacyIncome = Number.isFinite(Number(record.income)) ? Number(record.income) : 0
  const storedBaseIncome = Number.isFinite(Number(record.baseIncome))
    ? roundMoney(Number(record.baseIncome))
    : roundMoney(legacyIncome)
  const tipIncome = Number.isFinite(Number(record.tipIncome))
    ? roundMoney(Number(record.tipIncome))
    : 0
  const bonusIncome = Number.isFinite(Number(record.bonusIncome))
    ? roundMoney(Number(record.bonusIncome))
    : 0
  const activeMiles = roundMiles(Number(record.passengerMiles ?? record.activeMiles) || 0)
  const deadheadMiles = roundMiles(Number(record.emptyMiles ?? record.deadheadMiles) || 0)
  const personalMiles = roundMiles(Number(record.personalMiles) || 0)
  const mileageRuleVersion: 1 | 2 = Number(record.mileageRuleVersion) === 2 ? 2 : 1
  const workMiles = roundMiles(
    Number.isFinite(Number(record.workMiles))
      ? Number(record.workMiles)
      : mileageRuleVersion === 2
        ? activeMiles
        : activeMiles + deadheadMiles
  )
  const passengerMiles = roundMiles(
    Number.isFinite(Number(record.passengerMiles))
      ? Number(record.passengerMiles)
      : Math.max(0, workMiles - deadheadMiles)
  )
  const totalDailyMiles = roundMiles(
    Number(record.totalDailyMiles) || workMiles + personalMiles
  )
  const energyCost = roundMoney(
    Number.isFinite(Number(record.energyCost))
      ? Number(record.energyCost)
      : Number(record.chargingCost) || 0
  )
  const totalIncome = getActualTotalIncome({
    totalIncome: Number.isFinite(Number(record.income)) ? record.income : undefined,
    income: record.income,
    baseIncome: storedBaseIncome,
    tipIncome,
    bonusIncome
  })
  const baseIncome = totalIncome >= tipIncome + bonusIncome
    ? roundMoney(totalIncome - tipIncome - bonusIncome)
    : storedBaseIncome
  return {
    ...record,
    income: totalIncome,
    baseIncome,
    tipIncome,
    bonusIncome,
    totalIncome,
    tripCount: optionalCount(record.tripCount, '今日订单数'),
    points: optionalCount(record.points, '今日积分数'),
    vehicleId: Math.max(1, Math.trunc(Number(record.vehicleId) || 1)),
    platform: record.platform ?? 'uber',
    isRestDay: Boolean(record.isRestDay),
    energyType: record.energyType === 'gas' ? 'gas' : 'electric',
    energyCost,
    chargingCost: energyCost,
    workMiles,
    mileageRuleVersion,
    emptyMiles: deadheadMiles,
    passengerMiles,
    totalDailyMiles,
    activeMiles: passengerMiles,
    deadheadMiles,
    personalMiles,
    departureTime: record.departureTime ?? '',
    arrivalTime: record.arrivalTime ?? '',
    workTimeManuallyAdjusted: Boolean(record.workTimeManuallyAdjusted)
  }
}

export function draftNumber(value: number | string | undefined, label: string): number {
  if (value === '' || value === undefined) return 0
  const parsed = Number(value)
  validateNonNegative({ [label]: parsed })
  return parsed
}

export function chineseRecordDate(value: string): string {
  const [year, month, day] = value.split('-').map(Number)
  return Number.isFinite(year) && Number.isFinite(month) && Number.isFinite(day)
    ? `${year}年${month}月${day}日`
    : value
}

export function resolveDraftMileage(draft: DailyDraft, rejectInvalid: boolean) {
  const deadheadMiles = draftNumber(
    draft.emptyMiles === undefined ? draft.deadheadMiles : draft.emptyMiles,
    '空跑里程'
  )
  const personalMiles = draftNumber(draft.personalMiles, '非工作里程')
  if (draft.mileageRuleVersion === 2 || draft.drivingMiles !== undefined) {
    return calculateDrivingMileage(
      draftNumber(draft.drivingMiles ?? draft.totalMiles, '行驶里程'),
      deadheadMiles,
      personalMiles,
      rejectInvalid
    )
  }
  if (draft.workMiles !== undefined) {
    return calculateWorkMileage(
      draftNumber(draft.workMiles, '工作里程'),
      deadheadMiles,
      personalMiles,
      rejectInvalid
    )
  }
  const totalMiles = draft.totalMiles === undefined
    ? draftNumber(draft.activeMiles, '载客里程') + deadheadMiles + personalMiles
    : draftNumber(draft.totalMiles, '今日总里程')
  return calculateDailyMileage(totalMiles, deadheadMiles, personalMiles, rejectInvalid)
}
