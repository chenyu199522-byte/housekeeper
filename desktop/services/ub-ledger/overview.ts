import type { Transaction, User } from "../../types";
import type { DailyRecord } from "./types";
import {
  getFinanceCategoryLabel,
  normalizeFinanceCatalog,
} from "../financeCategories";
import { usdTransactionAmount } from "./financeSync";
import { dateShift, monthRange } from "./view";
import type { OperatingLedger } from "./operations";
import { roundMoney } from "./calculations";

/** Accumulated working minutes, not number of calendar days with a shift. */
export function formatWorkDuration(minutes: number): string {
  const total = Number.isFinite(minutes) ? Math.max(0, Math.round(minutes)) : 0;
  return `${Math.floor(total / 1440)}天${Math.floor(total % 1440 / 60)}时${total % 60}分`;
}

/** Archive rates use actual income (including bonuses), as requested. No stored values change. */
export function overviewIndicators(
  stats: ReturnType<OperatingLedger["stats"]>,
) {
  return {
    tipPercent:
      stats.workIncome > 0 ? (stats.tipIncome / stats.workIncome) * 100 : null,
    deadheadPercent: stats.workMiles > 0 ? stats.deadheadRate : null,
    grossHourly:
      stats.workMinutes > 0
        ? roundMoney(stats.workIncome / (stats.workMinutes / 60))
        : null,
    netHourly:
      stats.workMinutes > 0
        ? roundMoney(stats.netIncome / (stats.workMinutes / 60))
        : null,
  };
}

/** Actual month dates only. Null slots align weekdays but are never date cards. */
export function monthCells(
  anchor: string,
  weekStartsOn: 0 | 1,
): (string | null)[] {
  const { start, end } = monthRange(anchor);
  const offset =
    (new Date(start + "T12:00:00Z").getUTCDay() - weekStartsOn + 7) % 7;
  const cells: (string | null)[] = Array(offset).fill(null);
  for (let day = 0; day < Number(end.slice(8)); day++)
    cells.push(dateShift(start, day));
  while (cells.length % 7) cells.push(null);
  return cells;
}

const vehicleCategoryIds = new Set([
  "energy-electric",
  "energy-gas",
  "toll",
  "insurance",
  "maintenance",
  "tires",
  "registration",
  "car-wash",
  "car-loan",
  "parking",
]);
// Exact category labels support existing custom categories; never infer from a transaction description.
const vehicleCategoryNames = new Set([
  "洗车",
  "洗车费",
  "车贷",
  "汽车贷款",
  "车辆贷款",
  "充电",
  "充电费",
  "电费",
  "加油",
  "油费",
  "燃油费",
  "汽油费",
  "路桥",
  "过桥费",
  "过路费",
  "路桥费",
  "轮胎",
  "轮胎费用",
  "轮胎花费",
  "车险",
  "车辆保险",
  "维修保养",
  "车辆维护",
  "汽车保养",
  "车辆注册",
  "车辆注册费",
  "停车",
  "停车费",
  "car wash",
  "car loan",
  "vehicle loan",
  "parking",
  "tires",
  "tyres",
]);

/** Read-only subset of the already filtered UB financial transactions. */
export function vehicleExpenseRows(transactions: Transaction[], user: User) {
  const catalogUser = normalizeFinanceCatalog(user);
  const groups = new Map<
    string,
    { category: string; name: string; cents: number }
  >();
  for (const tx of transactions) {
    if (tx.userId !== user.id || tx.type !== "expense") continue;
    const name = getFinanceCategoryLabel(
      tx.category,
      user.language || "zh",
      catalogUser,
    );
    if (
      !vehicleCategoryIds.has(tx.category) &&
      !vehicleCategoryNames.has(name.trim().toLowerCase())
    )
      continue;
    const row = groups.get(tx.category) || {
      category: tx.category,
      name,
      cents: 0,
    };
    row.cents += Math.round(usdTransactionAmount(tx, user) * 100);
    groups.set(tx.category, row);
  }
  const totalCents = [...groups.values()].reduce(
    (sum, row) => sum + row.cents,
    0,
  );
  return {
    total: totalCents / 100,
    rows: [...groups.values()]
      .sort((a, b) => b.cents - a.cents || a.name.localeCompare(b.name))
      .map((row) => ({
        category: row.category,
        name: row.name,
        amount: row.cents / 100,
        percent: totalCents ? (row.cents / totalCents) * 100 : 0,
      })),
  };
}

/** Each vehicle has its own odometer; readings must never be added across vehicles. */
export function periodOdometers(records: DailyRecord[]) {
  const groups = new Map<number, DailyRecord[]>();
  for (const record of records)
    groups.set(record.vehicleId, [
      ...(groups.get(record.vehicleId) || []),
      record,
    ]);
  return [...groups.entries()]
    .sort(([a], [b]) => a - b)
    .map(([vehicleId, daily]) => {
      daily.sort(
        (a, b) =>
          a.date.localeCompare(b.date) ||
          a.startOdometer - b.startOdometer ||
          a.id - b.id,
      );
      return {
        vehicleId,
        start: daily[0].startOdometer,
        end: daily[daily.length - 1].endOdometer,
      };
    });
}

/** Stored clock readings, separated by vehicle; never reconstruct them from hours. */
export function periodWorkTimes(records: DailyRecord[]) {
  const groups = new Map<number, DailyRecord[]>();
  for (const record of records)
    groups.set(record.vehicleId, [
      ...(groups.get(record.vehicleId) || []),
      record,
    ]);
  const valid = (time: string) => /^([01]\d|2[0-3]):[0-5]\d$/.test(time || "");
  return [...groups.entries()]
    .sort(([a], [b]) => a - b)
    .map(([vehicleId, daily]) => {
      const reading = (
        record: DailyRecord,
        field: "departureTime" | "arrivalTime",
      ) => {
        const nextDay =
          field === "arrivalTime" &&
          valid(record.departureTime) &&
          record.arrivalTime < record.departureTime;
        return {
          date: nextDay ? dateShift(record.date, 1) : record.date,
          time: record[field],
          nextDay,
        };
      };
      const ordered = (field: "departureTime" | "arrivalTime") =>
        daily
          .filter((r) => valid(r[field]))
          .map((r) => reading(r, field))
          .sort(
            (a, b) =>
              a.date.localeCompare(b.date) || a.time.localeCompare(b.time),
          );
      const departures = ordered("departureTime"),
        arrivals = ordered("arrivalTime");
      return {
        vehicleId,
        departure: departures[0] || null,
        arrival: arrivals[arrivals.length - 1] || null,
      };
    });
}
