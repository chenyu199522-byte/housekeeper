import { OperatingLedger } from "./operations";
import {
  formatWorkTime,
  getOperatingWorkMiles,
  roundMoney,
  safeDivide,
} from "./calculations";
import { getActualTotalIncome, platformIncomeOf } from "./income";
import { emptyDraft, localToday } from "./state";
import type { DailyDraft, DailyRecord, PlatformFilter } from "./types";
import { LedgerEngine } from "./engine";

const usdCurrency = new Intl.NumberFormat("zh-CN", {
  style: "currency",
  currency: "USD",
  maximumFractionDigits: 2,
});
export const usd = (v: number) => usdCurrency.format(v);
/** Compact USD display for the operating archive; stored cents remain unchanged. */
const archiveCurrency = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  minimumFractionDigits: 0,
  maximumFractionDigits: 2,
});
export const archiveUsd = (v: number) =>
  archiveCurrency.format(v === 0 ? 0 : v);
const decimals = [0, 1, 2].map(maximumFractionDigits =>
  new Intl.NumberFormat("zh-CN", { maximumFractionDigits }),
);
export const decimal = (v: number, places = 1) =>
  (decimals[places] ?? new Intl.NumberFormat("zh-CN", { maximumFractionDigits: places })).format(v);
export const netMargin = (net: number, income: number) =>
  income > 0 ? `${decimal((net / income) * 100)}%` : "—";
export function dateShift(value: string, days: number) {
  const d = new Date(value + "T12:00:00Z");
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
export function monthRange(anchor: string) {
  const start = anchor.slice(0, 7) + "-01",
    d = new Date(start + "T12:00:00Z");
  d.setUTCMonth(d.getUTCMonth() + 1, 0);
  return { start, end: d.toISOString().slice(0, 10) };
}
export function shiftMonth(anchor: string, direction: number) {
  const d = new Date(anchor.slice(0, 7) + "-01T12:00:00Z");
  d.setUTCMonth(d.getUTCMonth() + direction);
  return d.toISOString().slice(0, 10);
}
export function rangeFor(kind: string, anchor: string, weekStartsOn: 0 | 1) {
  const m = monthRange(anchor);
  if (kind === "day") return { start: anchor, end: anchor };
  if (kind === "week") {
    const weekday = new Date(anchor + "T12:00:00Z").getUTCDay(),
      offset = (weekday - weekStartsOn + 7) % 7,
      start = dateShift(anchor, -offset), end = dateShift(anchor, 6 - offset);
    return { start: start < '0001-01-01' ? '0001-01-01' : start, end: end.startsWith('+') ? '9999-12-31' : end };
  }
  if (kind === "year")
    return {
      start: anchor.slice(0, 4) + "-01-01",
      end: anchor.slice(0, 4) + "-12-31",
    };
  if (kind === "quarter") {
    const month = Math.floor((Number(anchor.slice(5, 7)) - 1) / 3) * 3 + 1;
    const start = `${anchor.slice(0, 4)}-${String(month).padStart(2, "0")}-01`;
    return { start, end: monthRange(shiftMonth(start, 2)).end };
  }
  if (kind === "total") return { start: "1900-01-01", end: "9999-12-31" };
  return m;
}
export function recordToDraft(r: DailyRecord): DailyDraft {
  return {
    ...emptyDraft(r.date, r.vehicleId),
    ...r,
    totalIncome: platformIncomeOf(r),
    tipIncome: roundMoney(r.tipIncome - (r.cashTipIncome ?? 0)),
    drivingMiles: r.mileageRuleVersion === 2 ? r.totalDailyMiles : undefined,
    totalMiles: r.totalDailyMiles,
    workMiles:
      r.mileageRuleVersion === 2 ? r.workMiles : getOperatingWorkMiles(r),
    workTime: formatWorkTime(r.workMinutes),
    mileageRuleVersion: r.mileageRuleVersion || 1,
  };
}
export function normalizeDraft(
  raw: Partial<DailyDraft> | null,
  vehicleId: number,
): DailyDraft {
  if (!raw) return emptyDraft(localToday(), vehicleId);
  const old = raw.mileageRuleVersion !== 2 && raw.drivingMiles === undefined;
  return {
    ...emptyDraft(raw.date || localToday(), vehicleId),
    ...raw,
    totalIncome: getActualTotalIncome(raw),
    mileageRuleVersion: old ? 1 : 2,
    drivingMiles: old ? undefined : (raw.drivingMiles ?? raw.totalMiles ?? 0),
    totalMiles:
      raw.totalMiles ??
      Number(raw.activeMiles || 0) +
        Number(raw.deadheadMiles || 0) +
        Number(raw.personalMiles || 0),
    energyCost: raw.energyCost ?? raw.chargingCost ?? 0,
    emptyMiles: raw.emptyMiles ?? raw.deadheadMiles ?? 0,
    workTimeManuallyAdjusted: raw.workTimeManuallyAdjusted ?? true,
  };
}
export function exportDailyCsv(
  engine: LedgerEngine,
  records = engine.listDaily(),
  ledger?: OperatingLedger,
) {
  const snapshots = new Map(
    engine.getSnapshots().map((s) => [s.dailyRecordId, s]),
  );
  const escape = (v: unknown) =>
    '"' +
    String(v ?? "")
      .replace(/^[=+@\-]/, "'$&")
      .replaceAll('"', '""') +
    '"';
  const header = [
    "日期",
    "平台",
    "车辆",
    "休息日",
    "总收入USD",
    "基础收入USD",
    "小费USD",
    "奖励USD",
    "成本USD",
    "净收入USD",
    "工时分钟",
    "工作总里程mi",
    "载客mi",
    "空跑mi",
    "非工作mi",
    "行驶mi",
    "开始里程表",
    "结束里程表",
    "里程规则版本",
    "历史未分类mi",
    "备注",
    "今日订单数",
    "今日积分数",
  ];
  return (
    "\uFEFF" +
    [
      header,
      ...records.map((r) => [
        r.date,
        r.platform,
        engine.getVehicle(r.vehicleId).model,
        r.isRestDay ? "是" : "否",
        getActualTotalIncome(r),
        r.baseIncome,
        r.tipIncome,
        r.bonusIncome,
        ledger
          ? ledger.stats(r.date, r.date, r.vehicleId, r.platform).operatingCost
          : snapshots.get(r.id)?.operatingCost,
        ledger
          ? r.totalIncome -
            ledger.stats(r.date, r.date, r.vehicleId, r.platform).operatingCost
          : snapshots.get(r.id)?.netIncome,
        r.workMinutes,
        getOperatingWorkMiles(r),
        r.activeMiles,
        r.deadheadMiles,
        r.personalMiles,
        r.totalDailyMiles,
        r.startOdometer,
        r.endOdometer,
        r.mileageRuleVersion,
        r.legacyUnclassifiedMiles,
        r.notes,
        r.tripCount,
        r.points,
      ]),
    ]
      .map((row) => row.map(escape).join(","))
      .join("\r\n")
  );
}
