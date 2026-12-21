import { roundMiles } from './calculations';
import { parseNumericExpression } from './numericExpression';
import type { DailyDraft, DailyRecord, VehicleSettings } from './types';

export type MileageEntryMode = 'odometer' | 'distance';

/** Expressions are an input convenience; the ledger continues to receive numbers. */
export function entryNumber(value: string | number | undefined, label: string): number | '' {
  const parsed = parseNumericExpression(String(value ?? ''));
  if (parsed.error) throw new Error(`${label}：${parsed.error}`);
  if (parsed.value === null) return '';
  if (parsed.value < 0) throw new Error(`${label}不能小于 0`);
  if (parsed.value > Number.MAX_SAFE_INTEGER / 100) throw new Error(`${label}超出可安全计算的范围`);
  if (Math.abs(parsed.value * 100 - Math.round(parsed.value * 100)) > 0.00001)
    throw new Error(`${label}最多保留两位小数`);
  return roundMiles(parsed.value);
}

export function odometerEntryAvailable(draft: DailyDraft, records: DailyRecord[]): boolean {
  return draft.mileageRuleVersion !== 1 &&
    !(records.find(record => record.id === draft.id)?.legacyUnclassifiedMiles);
}

export function initialMileageEntryMode(draft: DailyDraft, records: DailyRecord[]): MileageEntryMode {
  if (!odometerEntryAvailable(draft, records)) return 'distance';
  // Copies have no id but retain a day's distance. Their source end reading belongs to another date.
  if (!draft.id && draft.drivingMiles !== undefined && draft.drivingMiles !== '') return 'distance';
  return 'odometer';
}

/** Match LedgerEngine's date-ordered chain, including all platforms of the same vehicle. */
export function mileageEntryBaseline(draft: DailyDraft, records: DailyRecord[], vehicle: VehicleSettings) {
  const previous = records.filter(record => record.vehicleId === vehicle.id &&
    record.id !== draft.id && (record.date < draft.date ||
      (record.date === draft.date && (draft.id === undefined || record.id < draft.id))));
  return {
    value: roundMiles(vehicle.initialOdometer + previous.reduce((sum, record) => sum + record.totalMiles, 0)),
    previousDate: previous.map(record => record.date).sort().at(-1),
  };
}

export function prepareMileageEntry(
  draft: DailyDraft,
  mode: MileageEntryMode,
  endReading: string,
  records: DailyRecord[],
  vehicle: VehicleSettings,
): { draft: DailyDraft; baseline: ReturnType<typeof mileageEntryBaseline> } {
  const result = { ...draft };
  for (const [key, label] of [
    ['drivingMiles', '实际行驶里程'], ['workMiles', '历史工作总里程'],
    ['emptyMiles', '空跑里程'], ['personalMiles', '非工作里程'],
  ] as const) {
    if (draft[key] !== undefined) result[key] = entryNumber(draft[key], label);
  }
  const baseline = mileageEntryBaseline(draft, records, vehicle);
  if (mode === 'odometer' && odometerEntryAvailable(draft, records)) {
    const end = entryNumber(endReading, '结束里程表');
    if (end === '') {
      if (draft.id || Number(result.emptyMiles || 0) || Number(result.personalMiles || 0))
        throw new Error('请填写结束里程表，或切换为手动输入行驶里程。');
      result.drivingMiles = '';
    } else {
      if (end < baseline.value) throw new Error('结束里程表不能小于上次读数，请核对日期、车辆或读数。');
      result.drivingMiles = roundMiles(end - baseline.value);
    }
  }
  return { draft: result, baseline };
}
