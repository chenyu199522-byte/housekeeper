import {requireDate} from './state';

export type OperatingTargetKey = 'healthcare' | 'diamond';
export type OperatingTarget = {start: string; end: string; current: number | null};
export type OperatingTargets = Partial<Record<OperatingTargetKey, OperatingTarget>>;

export const targetDefinitions = {
  healthcare: {label: '医疗补贴', goal: 328, daily: 8, unit: '小时', start: '2026-10-01', end: '2026-12-31'},
  diamond: {label: '钻石等级', goal: 1200, daily: 20, unit: '积分', start: '2026-11-01', end: '2027-01-31'},
} as const;

export function targetValue(key: OperatingTargetKey, saved?: OperatingTarget): OperatingTarget {
  return saved ?? {start: targetDefinitions[key].start, end: targetDefinitions[key].end, current: null};
}

export function validateOperatingTarget(key: OperatingTargetKey, value: OperatingTarget) {
  if (!Object.hasOwn(targetDefinitions, key) || !value) throw new Error('目标类型无效');
  requireDate(value.start, '开始日期');
  requireDate(value.end, '截止日期');
  if (value.start > value.end) throw new Error('截止日期不能早于开始日期');
  if (value.current !== null && (typeof value.current !== 'number' || !Number.isFinite(value.current) || value.current < 0 ||
    !Number.isSafeInteger(Math.round(value.current * 100)) || Math.abs(value.current * 100 - Math.round(value.current * 100)) > 1e-7 ||
    (key === 'diamond' && !Number.isInteger(value.current))))
    throw new Error(key === 'diamond' ? '积分须为非负整数' : '小时数须为非负数，最多两位小数');
}

export function validateOperatingTargets(value: OperatingTargets | undefined) {
  if (value === undefined) return;
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('运营目标格式无效');
  for (const [key, target] of Object.entries(value)) validateOperatingTarget(key as OperatingTargetKey, target);
}

const dayNumber = (date: string) => Date.parse(date + 'T00:00:00Z') / 86400000;
const dateAt = (day: number) => new Date(day * 86400000).toISOString().slice(0, 10);

/** Manual progress, calendar days including today and the deadline; no automatic accrual. */
export function targetForecast(key: OperatingTargetKey, value: OperatingTarget, today: string) {
  validateOperatingTarget(key, value);
  requireDate(today);
  const {goal, daily} = targetDefinitions[key];
  const from = Math.max(dayNumber(today), dayNumber(value.start));
  const availableDays = Math.max(0, dayNumber(value.end) - from + 1);
  if (value.current === null) return {status: 'empty' as const, availableDays, remaining: goal, daysNeeded: null, estimated: null, margin: null, ratio: 0};
  const remaining = Math.max(0, Math.round((goal - value.current) * 100) / 100);
  const daysNeeded = Math.ceil(remaining / daily);
  const ratio = Math.min(1, value.current / goal);
  if (!remaining) return {status: 'met' as const, availableDays, remaining, daysNeeded, estimated: null, margin: null, ratio};
  if (today > value.end) return {status: 'ended' as const, availableDays, remaining, daysNeeded, estimated: null, margin: null, ratio};
  const estimated = dateAt(from + daysNeeded - 1);
  const margin = dayNumber(value.end) - dayNumber(estimated);
  return {status: margin >= 0 ? 'on-track' as const : 'late' as const, availableDays, remaining, daysNeeded, estimated, margin, ratio};
}
