import { isWorkPlatform } from "./types";
import type { DailyDraft, DailyRecord, WeeklyCardIncomeEntry, WorkPlatform } from "./types";
import { platformIncomeOf } from "./income";
import { requireDate } from "./state";

export function incomeWeekStart(date: string) {
  requireDate(date);
  const day = new Date(date + "T12:00:00Z");
  day.setUTCDate(day.getUTCDate() - ((day.getUTCDay() + 6) % 7));
  return day.toISOString().slice(0, 10);
}

function moneyInput(value: unknown, label: string, positive = false): number {
  const amount = Number(value);
  if ((typeof value !== "number" && typeof value !== "string") ||
    String(value).trim() === "" || !Number.isFinite(amount) ||
    (positive ? amount <= 0 : amount < 0) ||
    !Number.isSafeInteger(Math.round(amount * 100)) ||
    Math.abs(amount * 100 - Math.round(amount * 100)) > 1e-7)
    throw new Error(`请填写${label}${positive ? "（大于零）" : ""}，最多两位小数`);
  return amount;
}

export function validateWeeklyCardIncome(entries: unknown): asserts entries is WeeklyCardIncomeEntry[] | undefined {
  if (entries === undefined) return;
  if (!Array.isArray(entries) || entries.length > 100000)
    throw new Error("入卡收入记录格式或条数无效");
  const ids = new Set<string>();
  for (const entry of entries) {
    if (!entry || typeof entry.id !== "string" || !entry.id.trim() || entry.id.length > 200 || ids.has(entry.id))
      throw new Error("入卡收入记录 ID 无效或重复");
    ids.add(entry.id);
    requireDate(entry.date, "入卡日期");
    if (!isWorkPlatform(entry.platform)) throw new Error("入卡收入平台无效");
    if (typeof entry.amount !== "number") throw new Error("入卡收入金额无效");
    moneyInput(entry.amount, "入卡收入金额", true);
    if (entry.accountId !== undefined && (typeof entry.accountId !== 'string' || !entry.accountId.trim() || entry.accountId.length > 2000))
      throw new Error('入卡账户标识无效');
    if (entry.bankSourceKey !== undefined) {
      let parts: unknown;
      try {parts = JSON.parse(entry.bankSourceKey);} catch {throw new Error('银行来源编号无效');}
      if (!entry.accountId || !Array.isArray(parts) || parts.length !== 3 || parts[0] !== 'finances'
        || !parts.slice(1).every(p => typeof p === 'string' && p.trim() && p.length <= 2000) || JSON.stringify(parts) !== entry.bankSourceKey)
        throw new Error('银行来源编号与入卡账户无效');
    }
  }
}

/** Monday-to-Sunday only; later entries and other platforms do not change today's reading. */
export function weeklyCardIncomeTotal(date: string, platform: WorkPlatform, entries: readonly WeeklyCardIncomeEntry[] = []): number {
  const start = incomeWeekStart(date);
  let cents = 0;
  for (const entry of entries) {
    if (entry.platform !== platform || entry.date < start || entry.date > date) continue;
    cents += Math.round(moneyInput(entry.amount, "入卡收入金额", true) * 100);
    if (!Number.isSafeInteger(cents)) throw new Error("本周入卡收入合计过大");
  }
  return cents / 100;
}

export function weeklyDriverCumulative(value: unknown, date: string, platform: WorkPlatform, entries: readonly WeeklyCardIncomeEntry[] = []): number {
  const raw = moneyInput(value, "司机 APP 余额");
  const cents = Math.round(raw * 100) + Math.round(weeklyCardIncomeTotal(date, platform, entries) * 100);
  if (!Number.isSafeInteger(cents)) throw new Error("本周累计收入合计过大");
  return cents / 100;
}

type IncomeReferenceDraft = Pick<DailyDraft, "date" | "platform" | "id">;

function findWeeklyIncomeReference(
  draft: IncomeReferenceDraft,
  rows: readonly DailyRecord[],
  recordedDates?: Set<string>,
) {
  const start = incomeWeekStart(draft.date);
  let prior: DailyRecord | undefined;
  for (const row of rows) {
    if (
      row.id === draft.id ||
      row.platform !== (draft.platform || "uber") ||
      row.date < start ||
      row.date >= draft.date
    )
      continue;
    // A recorded rest day is accounted for even when it is not an income reference.
    recordedDates?.add(row.date);
    if (!isReference(row)) continue;
    if (
      !prior ||
      row.date > prior.date ||
      (row.date === prior.date && row.id > prior.id)
    )
      prior = row;
  }
  return {
    weekStart: start,
    baseline: prior ? (prior.weeklyCumulative ?? platformIncomeOf(prior)) : 0,
    reference: prior,
  };
}

export function weeklyIncomeBaseline(
  draft: IncomeReferenceDraft,
  rows: readonly DailyRecord[],
) {
  return findWeeklyIncomeReference(draft, rows).baseline;
}

/** Explain the existing reference without changing the calculation or filling missing dates. */
export function weeklyIncomeReference(
  draft: IncomeReferenceDraft,
  rows: readonly DailyRecord[],
) {
  const recordedDates = new Set<string>();
  const result = findWeeklyIncomeReference(draft, rows, recordedDates);
  const cursor = new Date((result.reference?.date ?? result.weekStart) + "T12:00:00Z");
  if (result.reference) cursor.setUTCDate(cursor.getUTCDate() + 1);
  const missingDates: string[] = [];
  for (let date = cursor.toISOString().slice(0, 10); date < draft.date;) {
    if (!recordedDates.has(date)) missingDates.push(date);
    cursor.setUTCDate(cursor.getUTCDate() + 1);
    date = cursor.toISOString().slice(0, 10);
  }
  return { ...result, missingDates };
}

const isReference = (row: DailyRecord) =>
  !row.isRestDay || row.totalIncome > 0 || row.weeklyCumulative !== undefined;
function cumulativeIncome(
  value: DailyDraft["weeklyCumulative"],
  baseline: number,
) {
  const amount = Number(value);
  if (
    value === undefined ||
    String(value).trim() === "" ||
    !Number.isFinite(amount) ||
    amount < 0 ||
    !Number.isSafeInteger(Math.round(amount * 100)) ||
    Math.abs(amount * 100 - Math.round(amount * 100)) > 1e-7
  )
    throw new Error("请填写本周累计收入，最多两位小数");
  const cents = Math.round(amount * 100) - Math.round(baseline * 100);
  if (cents < 0)
    throw new Error(
      "本周累计低于上次参考金额，无法计算当天收入；请核对金额，或改用每日输入",
    );
  return { weeklyCumulative: amount, totalIncome: cents / 100 };
}
const ambiguousDay = () =>
  new Error(
    "同一平台当天已有其他车辆记录，请使用每日输入，避免重复计算累计收入",
  );
export function weeklyIncomeDraft(
  draft: DailyDraft,
  rows: DailyRecord[],
  cardIncome: readonly WeeklyCardIncomeEntry[] = [],
): DailyDraft {
  // Explicitly marking an otherwise empty day as rest needs no balance reading.
  // Leave it outside the weekly reference chain instead of inventing a zero cumulative.
  const blank = (value: unknown) => value === undefined || (typeof value === 'string' && value.trim() === '');
  if (draft.isRestDay && blank(draft.weeklyCumulative) && blank(draft.weeklyDriverBalance) &&
    [draft.totalIncome, draft.income, draft.baseIncome, draft.tipIncome, draft.bonusIncome].every(value => blank(value) ||
      ((typeof value === 'number' || typeof value === 'string') && Number(value) === 0))) {
    return {...draft, totalIncome: 0, weeklyCumulative: undefined, weeklyDriverBalance: undefined};
  }
  if (draft.weeklyCumulative === undefined && draft.weeklyDriverBalance === undefined) return draft;
  if (
    rows.some(
      (r) =>
        r.id !== draft.id &&
        r.date === draft.date &&
        r.platform === (draft.platform || "uber"),
    )
  )
    throw ambiguousDay();
  return {
    ...draft,
    ...cumulativeIncome(
      draft.weeklyDriverBalance === undefined ? draft.weeklyCumulative : weeklyDriverCumulative(draft.weeklyDriverBalance, draft.date, draft.platform || "uber", cardIncome),
      weeklyIncomeBaseline(draft, rows),
    ),
  };
}

/** Changing the input preference or non-income fields must not rewrite a historical reading. */
export function preserveIncomeReading(
  draft: DailyDraft,
  saved: DailyRecord | undefined,
  incomeEdited: boolean,
): DailyDraft {
  if (
    !saved ||
    incomeEdited ||
    draft.date !== saved.date ||
    draft.platform !== saved.platform
  )
    return draft;
  return {
    ...draft,
    totalIncome: platformIncomeOf(saved),
    weeklyCumulative: saved.weeklyCumulative,
    weeklyDriverBalance: saved.weeklyDriverBalance,
  };
}

/** Later cumulative readings remain authoritative when an earlier day is corrected. */
export function recalculateWeeklyIncome(records: DailyRecord[], cardIncome: readonly WeeklyCardIncomeEntry[] = []) {
  const result = records
    .map((r) => ({ ...r }))
    .sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id);
  const references = new Map<string, number>();
  // Process each date together so another vehicle on the same date never becomes a baseline.
  for (let index = 0; index < result.length;) {
    let end = index + 1;
    while (end < result.length && result[end].date === result[index].date)
      end++;
    const sameDay = result.slice(index, end);
    const week = incomeWeekStart(sameDay[0].date);
    const counts = new Map<string, number>();
    for (const row of sameDay)
      counts.set(row.platform, (counts.get(row.platform) || 0) + 1);
    for (const row of sameDay) {
      if (row.weeklyCumulative === undefined && row.weeklyDriverBalance === undefined) continue;
      if (counts.get(row.platform)! > 1) throw ambiguousDay();
      let resolved: ReturnType<typeof cumulativeIncome>;
      try {
        resolved = cumulativeIncome(
          row.weeklyDriverBalance === undefined ? row.weeklyCumulative : weeklyDriverCumulative(row.weeklyDriverBalance, row.date, row.platform, cardIncome),
          references.get(`${week}:${row.platform}`) || 0,
        );
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        throw new Error(`${row.date}：${detail}${row.weeklyDriverBalance === undefined ? "；该日仍是旧累计输入，请先核对后面的旧记录；若填的是司机余额，请从本周最新日期起改用司机余额并保存" : ""}`);
      }
      const cents = Math.round(resolved.totalIncome * 100) + Math.round((row.cashTipIncome ?? 0) * 100);
      const parts =
        Math.round(row.tipIncome * 100) + Math.round(row.bonusIncome * 100);
      if (parts > cents)
        throw new Error(
          `${row.date} 的小费和奖励超过重新计算的当天总收入，请先核对该日记录`,
        );
      row.income = row.totalIncome = cents / 100;
      row.weeklyCumulative = resolved.weeklyCumulative;
      row.baseIncome = (cents - parts) / 100;
    }
    for (const row of sameDay)
      if (isReference(row))
        references.set(
          `${week}:${row.platform}`,
          row.weeklyCumulative ?? platformIncomeOf(row),
        );
    index = end;
  }
  const byId = new Map(result.map((r) => [r.id, r]));
  return records.map((r) => byId.get(r.id)!);
}
