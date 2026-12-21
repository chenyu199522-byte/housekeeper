import type { DailyRecord, WeeklyCardIncomeEntry } from "./types";

export interface DailyIncomeChange {
  id: number;
  date: string;
  beforeDate?: string;
  platform: DailyRecord["platform"];
  beforePlatform?: DailyRecord["platform"];
  before?: number;
  after?: number;
  beforeBaseIncome?: number;
  afterBaseIncome?: number;
}

const cents = (amount: number) => Math.round(amount * 100);

/** Compare a proposed in-memory ledger with its source; never recalculate or mutate either. */
export function dailyIncomeChanges(
  before: readonly DailyRecord[],
  after: readonly DailyRecord[],
): DailyIncomeChange[] {
  const previous = new Map(before.map((row) => [row.id, row]));
  const proposed = new Map(after.map((row) => [row.id, row]));
  const changes: DailyIncomeChange[] = [];
  for (const id of new Set([...previous.keys(), ...proposed.keys()])) {
    const oldRow = previous.get(id), newRow = proposed.get(id);
    if (
      oldRow && newRow &&
      oldRow.date === newRow.date &&
      oldRow.platform === newRow.platform &&
      cents(oldRow.totalIncome) === cents(newRow.totalIncome) &&
      cents(oldRow.baseIncome) === cents(newRow.baseIncome)
    ) continue;
    const row = newRow ?? oldRow!;
    changes.push({
      id,
      date: row.date,
      platform: row.platform,
      ...(oldRow && { before: oldRow.totalIncome, beforeBaseIncome: oldRow.baseIncome }),
      ...(newRow && { after: newRow.totalIncome, afterBaseIncome: newRow.baseIncome }),
      ...(oldRow && newRow && oldRow.date !== newRow.date && { beforeDate: oldRow.date }),
      ...(oldRow && newRow && oldRow.platform !== newRow.platform && { beforePlatform: oldRow.platform }),
    });
  }
  return changes.sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id);
}

/** Exact, order-independent income context for rejecting a stale confirmation. */
export function incomeRecordsSignature(rows: readonly DailyRecord[], cardIncome: readonly WeeklyCardIncomeEntry[] = []): string {
  return JSON.stringify({ rows: [...rows].sort((a, b) => a.id - b.id).map((row) => [
    row.id, row.date, row.vehicleId, row.platform, row.isRestDay,
    row.income, row.totalIncome, row.baseIncome, row.tipIncome, row.cashTipIncome ?? 0, row.bonusIncome,
    row.weeklyCumulative, row.weeklyDriverBalance, row.tripCount, row.points,
  ]), cardIncome: [...cardIncome].sort((a, b) => a.id.localeCompare(b.id)).map(row => [row.id, row.date, row.platform, row.amount, row.accountId, row.bankSourceKey]) });
}
