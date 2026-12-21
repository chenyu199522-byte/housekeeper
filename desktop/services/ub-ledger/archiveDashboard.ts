import type { OperatingLedger } from "./operations";
import type { PlatformFilter } from "./types";
import { dateShift, monthRange, shiftMonth } from "./view";
import { overviewIndicators } from "./overview";
import { roundMoney } from "./calculations";

export type ArchiveRange = { start: string; end: string };
export type TrendGrain = "day" | "week" | "month";
export type TrendMeasure = "income" | "cost" | "net";
export type ArchiveStats = ReturnType<OperatingLedger["stats"]>;

/** Comparisons use the preceding calendar period, or equal-length preceding custom dates. */
export function previousArchiveRange(
  range: ArchiveRange,
  period: string,
): ArchiveRange | null {
  if (period === "total" || range.start > range.end) return null;
  if (period === "month") return monthRange(shiftMonth(range.start, -1));
  if (period === "quarter" || period === "year") {
    const months = period === "year" ? 12 : 3;
    return {
      start: shiftMonth(range.start, -months),
      end: dateShift(range.start, -1),
    };
  }
  const days =
    Math.round(
      (Date.parse(range.end + "T12:00:00Z") -
        Date.parse(range.start + "T12:00:00Z")) /
        86400000,
    ) + 1;
  if (!Number.isFinite(days) || days <= 0) return null;
  return {
    start: dateShift(range.start, -days),
    end: dateShift(range.start, -1),
  };
}

export function archiveRates(stats: ArchiveStats) {
  return {
    ...overviewIndicators(stats),
    netPerMile:
      stats.workMiles > 0
        ? roundMoney(stats.netIncome / stats.workMiles)
        : null,
    costPercent:
      stats.workIncome > 0
        ? (stats.operatingCost / stats.workIncome) * 100
        : null,
  };
}

export function archiveChange(current: number | null, previous: number | null) {
  if (current === null || previous === null) return null;
  return {
    difference: roundMoney(current - previous),
    percent:
      previous === 0 ? null : ((current - previous) / Math.abs(previous)) * 100,
  };
}

/** Bound the number of buckets even for “all time”; aggregate the authoritative ledger, never duplicate income. */
export function archiveTrend(
  ledger: OperatingLedger,
  range: ArchiveRange,
  vehicle: number | null,
  platform: PlatformFilter,
  requested: TrendGrain,
) {
  const dates = [
    ...ledger.engine
      .listDaily()
      .filter(
        (r) =>
          (vehicle === null || r.vehicleId === vehicle) &&
          (platform === "all" || r.platform === platform),
      )
      .map((r) => r.date),
    ...ledger
      .relevant(range.start, range.end, vehicle, platform)
      .map((t) => t.date.slice(0, 10)),
  ]
    .filter((d) => d >= range.start && d <= range.end)
    .sort();
  if (range.start > range.end || !dates.length)
    return { grain: requested as TrendGrain | "year", rows: [] };
  const allTime = range.start === "1900-01-01" && range.end === "9999-12-31";
  const start = allTime ? dates[0].slice(0, 7) + "-01" : range.start;
  const end = allTime ? monthRange(dates[dates.length - 1]).end : range.end;
  const days =
    (Date.parse(end + "T12:00:00Z") - Date.parse(start + "T12:00:00Z")) /
      86400000 +
    1;
  let grain: TrendGrain | "year" = requested;
  if (grain === "day" && days > 93) grain = "week";
  if (grain === "week" && days > 730) grain = "month";
  if (days > 3653) grain = "year";
  const rows: {
    start: string;
    end: string;
    income: number;
    cost: number;
    net: number;
  }[] = [];
  const yearStep = Math.max(
    1,
    Math.ceil((Number(end.slice(0, 4)) - Number(start.slice(0, 4)) + 1) / 120),
  );
  let cursor = start;
  while (cursor <= end) {
    let last =
      grain === "day"
        ? cursor
        : grain === "week"
          ? dateShift(cursor, 6)
          : grain === "month"
            ? monthRange(cursor).end
            : String(
                Math.min(9999, Number(cursor.slice(0, 4)) + yearStep - 1),
              ).padStart(4, "0") + "-12-31";
    if (last > end) last = end;
    const s = ledger.stats(cursor, last, vehicle, platform);
    rows.push({
      start: cursor,
      end: last,
      income: s.workIncome,
      cost: s.operatingCost,
      net: s.netIncome,
    });
    if (last === end) break;
    cursor = dateShift(last, 1);
  }
  return { grain, rows };
}
