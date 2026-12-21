import type { Transaction, User } from '../types';
import { localDateKey, validDate, calendarDate } from './localDate';
import { getFinanceCategoryLabel, normalizeFinanceCatalog } from './financeCategories';
import { readCollection } from './storage';
import { CLOSE_TIME_ZONE, closeDate, closeHour } from './dailyCloseState';
import { LedgerEngine } from './ub-ledger/engine';
import { OperatingLedger } from './ub-ledger/operations';
import { overviewIndicators } from './ub-ledger/overview';
import { UB_KEY, emptyUBState, type UBState } from './ub-ledger/state';
import { validateUBState } from './ub-ledger/migration';
import { dateShift, monthRange } from './ub-ledger/view';
import { usdTransactionAmount } from './ub-ledger/financeSync';

export type LifePeriod = 1 | 30 | 90;
type Price = { category: string; amount: number; minutes: number | null };
export interface LifeTime {
  start: string;
  end: string;
  days: number;
  /** Operating archive by work date. All money fields use USD. */
  workDays: number;
  workMinutes: number;
  /** Keep missing work hours separate from unrelated cost / exchange-rate gaps. */
  workTimeIncomplete?: boolean;
  gross: number | null;
  cost: number | null;
  net: number | null;
  hourly: number | null;
  living: number | null;
  livingMinutes: number | null;
  /** Clock history, split at local period boundaries. Independent of paid hours. */
  time: {
    workMinutes: number;
    homeMinutes: number;
    sleepMinutes: number;
    unknownMinutes: number;
    totalMinutes: number;
    open: boolean;
  };
  categories: Price[];
  recent: (Price & { id: string; date: string; description: string })[];
  warnings: string[];
}

export interface LifeScenario {
  daysPerWeek: number;
  hoursPerDay: number;
  hourly: number;
  monthlyExpenses: number;
  savingsGoal: number;
  available?: number | null;
}

export interface LifeProjection {
  monthlyHours: number;
  monthlyNet: number;
  monthlyBalance: number;
  dayOffCost: number;
  dayOffMinutes: number;
  balanceWithDayOff: number;
  requiredHours: number | null;
  runwayMonths: number | null;
}

function cents(amount: number) {
  const raw = amount * 100,
    rounded = Math.round(raw);
  return Number.isFinite(amount) &&
    amount >= 0 &&
    Number.isSafeInteger(rounded) &&
    Math.abs(raw - rounded) <= 1e-6
    ? rounded
    : null;
}
const safe = (n: number) => Number.isSafeInteger(n) && n >= 0;

export function timePrice(amount: number, hourly: number | null): number | null {
  const value = cents(amount),
    rate = hourly === null ? null : cents(hourly);
  if (value === null || !rate || !safe(value * 60)) return null;
  return Math.round((value * 60) / rate);
}

function validWorkday(value: number | null): value is number {
  return value !== null && safe(value) && value > 0 && value <= 24 * 60;
}

/** Use paid hours per distinct work date, never the clock's door-to-door time. */
export function averageWorkMinutes(data: LifeTime): number | null {
  const { workDays, workMinutes, workTimeIncomplete } = data;
  if (workTimeIncomplete || !safe(workDays) || !workDays || !safe(workMinutes)) return null;
  const average = Math.round(workMinutes / workDays);
  return validWorkday(average) ? average : null;
}

/** One displayed day costs one average workday, not 24 elapsed hours. */
export function splitWorkTime(minutes: number | null, dayMinutes: number | null) {
  if (minutes === null || !safe(minutes) || !validWorkday(dayMinutes)) return null;
  const remainder = minutes % dayMinutes;
  return { days: Math.floor(minutes / dayMinutes), hours: Math.floor(remainder / 60), minutes: remainder % 60 };
}

/** Project gross pay from completed reports. Calendar days are the multiplier,
 * not the denominator. Tomorrow can only change the month it belongs to. */
export function simulateTomorrow(
  data: LifeTime,
  today = localDateKey(),
  overrides: { dayMinutes?: number | null; dailyIncome?: number | null } = {},
) {
  if (!validDate(today)) throw new Error('模拟日期无效。');
  const { end } = monthRange(today);
  const monthDays = Number(end.slice(8));
  const restDays = monthDays - Number(today !== end);
  const average = averageWorkMinutes(data);
  const minutes = overrides.dayMinutes === undefined ? average : overrides.dayMinutes;
  const automatic = overrides.dailyIncome === undefined;
  const income = automatic ? (average === null ? null : data.gross) : overrides.dailyIncome;
  const grossCents = income == null ? null : cents(income);
  const divisor = automatic ? data.workDays : 1;
  // Keep the exact daily fraction until the final rounding for each amount.
  function projection(days: number) {
    if (grossCents === null || !safe(grossCents * days)) return null;
    return Math.round((grossCents * days) / divisor) / 100;
  }
  return {
    dayMinutes: validWorkday(minutes) ? minutes : null,
    dailyIncome: projection(1),
    monthDays,
    restDays,
    restMonth: projection(restDays),
    workMonth: projection(monthDays),
  };
}

/** An average month is 52/12 work weeks. One extra day off can never cost
 * more than this scenario's monthly earnings. No account balance is inferred. */
export function simulateLife(input: LifeScenario): LifeProjection | null {
  const { daysPerWeek, hoursPerDay } = input;
  if (
    ![daysPerWeek, hoursPerDay].every(Number.isFinite) ||
    daysPerWeek < 0 ||
    daysPerWeek > 7 ||
    hoursPerDay < 0 ||
    hoursPerDay > 24
  )
    return null;
  const rate = cents(input.hourly),
    expense = cents(input.monthlyExpenses),
    goal = cents(input.savingsGoal);
  const available = input.available == null ? null : cents(input.available);
  if (rate === null || expense === null || goal === null || (input.available != null && available === null))
    return null;
  const hours = (daysPerWeek * hoursPerDay * 52) / 12;
  const net = Math.round(rate * hours);
  const loss = Math.min(net, Math.round(rate * hoursPerDay));
  if (!safe(net) || !safe((goal + expense) * 100) || (available !== null && !safe(available * 100)))
    return null;
  return {
    monthlyHours: Math.round(hours * 100) / 100,
    monthlyNet: net / 100,
    monthlyBalance: (net - expense) / 100,
    dayOffCost: loss / 100,
    dayOffMinutes: Math.round(Math.min(hoursPerDay, hours) * 60),
    balanceWithDayOff: (net - expense - loss) / 100,
    requiredHours: rate ? Math.ceil(((expense + goal) * 100) / rate) / 100 : null,
    runwayMonths: expense && available !== null ? Math.floor((available * 100) / expense) / 100 : null,
  };
}

// Finance follows the machine calendar. The daily brief alone supplies its business zone.
// Each midnight is resolved separately, so a clock change never becomes a fictitious hour.
type BusinessZone = typeof CLOSE_TIME_ZONE;
function dayStart(date: string, zone?: BusinessZone) {
  return zone === CLOSE_TIME_ZONE ? closeHour(date) : +calendarDate(date);
}

// Validate the full timeline before clipping. An independent wake has zero duration.
// Rounding endpoints on a common grid prevents rounding a shared minute twice.
function clockTime(state: UBState, start: string, end: string, zone?: BusinessZone, until = Infinity): LifeTime['time'] {
  const a = dayStart(start, zone),
    b = Math.max(a, Math.min(until, dayStart(dateShift(end, 1), zone)));
  let open = false;
  const totalMinutes = Math.round((b - a) / 60000);
  if (!totalMinutes) return {open:false, totalMinutes, workMinutes:0, homeMinutes:0, sleepMinutes:0, unknownMinutes:0};
  const offset = (t: string) => Math.round((Math.min(b, Math.max(a, Date.parse(t))) - a) / 60000);
  const span = (from?: string, to?: string | null) => (from && to ? offset(to) - offset(from) : 0);
  let workMinutes = 0,
    homeMinutes = 0,
    sleepMinutes = 0;
  for (const s of state.timeUsage?.sessions || []) {
    // Legacy sleep taps only closed the home timer. null explicitly starts sleep tracking.
    const ongoing =
      s.wokeAt === null ? s.sleptAt : !s.homeEndedAt && !s.sleptAt ? s.arrivedAt || s.departedAt : undefined;
    if (ongoing && Date.parse(ongoing) < b) open = true;
    workMinutes += span(s.departedAt, s.arrivedAt);
    homeMinutes += span(s.arrivedAt, s.homeEndedAt || s.sleptAt);
    sleepMinutes += span(s.sleptAt, s.wokeAt);
  }
  for (const r of state.timeUsage?.rests || []) {
    if (r.sleptAt && r.wokeAt === null && Date.parse(r.sleptAt) < b) open = true;
    sleepMinutes += span(r.sleptAt, r.wokeAt);
  }
  return {
    open,
    workMinutes,
    homeMinutes,
    sleepMinutes,
    totalMinutes,
    unknownMinutes: totalMinutes - workMinutes - homeMinutes - sleepMinutes,
  };
}

// Finance keeps transfers and plan reservations outside chronos_transactions. Bank previews
// (pending, posted-review and refund offsets) are not part of the recorded statement.
// A protected expense already in the ledger still counts even if its source is now under review.
function recorded(user: User, transactions: readonly Transaction[], start: string, end: string) {
  const seen = new Map<string, Transaction>();
  const sources = new Set<string>();
  for (const t of transactions) {
    if (t.userId !== user.id || !['income', 'expense'].includes(t.type) || 'bankSpendingStatus' in t) continue;
    const date = t.date.slice(0, 10);
    if (date < start || date > end) continue;
    if (!t.id || !validDate(date) || cents(t.amount) === null)
      throw new Error('请先核对收支记录的编号、日期和金额。');
    const existing = seen.get(t.id);
    if (existing) {
      if (JSON.stringify(existing) !== JSON.stringify(t))
        throw new Error('同一账目编号存在不同记录，请先核对。');
      continue;
    }
    // A payment can settle several lines. It is still a single expense.
    const keys = new Set(t.statementLines?.map((line) => line.key));
    if (t.sourceType === 'statement_import' && t.sourceId) keys.add(t.sourceId);
    for (const key of keys) {
      if (sources.has(key)) throw new Error('同一银行来源关联了多笔账目，请先核对。');
      sources.add(key);
    }
    seen.set(t.id, t);
  }
  return [...seen.values()];
}

function operating(
  user: User,
  state: UBState,
  rows: Transaction[],
  start: string,
  end: string,
  warnings: string[],
) {
  const daily = state.daily.filter((t) => t.date >= start && t.date <= end);
  const missingTime = daily.some((t) => (t.isRestDay ? t.workMinutes > 0 : !t.workMinutes));
  const expense = rows.filter((t) => t.projectId === user.uberProjectId && t.type === 'expense');
  const relevant = rows.filter(
    (t) => t.projectId === user.uberProjectId && (t.type === 'expense' || t.businessType === 'uber_supplement'),
  );
  const validRate = (t: Transaction) => {
    if (t.originalCurrency === 'USD' && t.originalAmount !== undefined) return cents(t.originalAmount) !== null;
    const rate = t.exchangeRate ?? (user.currency && user.currency !== 'USD' ? user.uberExchangeRate : 1);
    return !!rate && rate > 0 && Number.isFinite(rate) && cents(usdTransactionAmount(t, user)) !== null;
  };
  const usable = relevant.filter(validRate);
  const stats = new OperatingLedger(new LedgerEngine(state), usable, user).stats(start, end);
  const { workDays, workMinutes } = stats;
  if (
    !safe(workMinutes) ||
    [stats.workIncome, stats.operatingCost, stats.netIncome].some((value) => cents(Math.abs(value)) === null)
  )
    throw new Error('工作记录超出可精确计算的范围。');
  const incomeKnown = daily.length > 0 || relevant.some((t) => t.type === 'income');
  const fxMissing = usable.length !== relevant.length;
  const oldCosts =
    state.mode !== 'unified' &&
    (daily.some((t) => t.energyCost || t.chargingCost || t.tollCost) ||
      state.maintenance_records.length ||
      state.tire_records.length ||
      state.registration_records.length ||
      state.insurance_records.length);
  const gross =
    incomeKnown && !relevant.some((t) => t.type === 'income' && !validRate(t)) ? stats.workIncome : null;
  const cost =
    !oldCosts && (daily.length || expense.length) && expense.every(validRate) ? stats.operatingCost : null;
  const net = gross !== null && cost !== null ? stats.netIncome : null;
  const hourly = net !== null && workDays > 0 && !missingTime ? overviewIndicators(stats).netHourly : null;
  if (fxMissing) warnings.push('部分运营记录没有可靠的美元金额或换算汇率。');
  if (oldCosts) warnings.push('旧版工作成本尚未统一到财务账本，暂不计算净收益。');
  if (!daily.length) warnings.push('期间没有工作日报，无法计算净时薪。');
  else if (missingTime || !workMinutes) warnings.push('工作日报缺少有效工时，暂不换算消费时间。');
  else if (hourly !== null && hourly <= 0) warnings.push('净时薪未达到正数，暂不换算消费时间。');
  return { workDays, workMinutes, workTimeIncomplete: missingTime, gross, cost, net, hourly };
}

function livingCosts(user: User, rows: Transaction[], hourly: number | null, warnings: string[]) {
  const personal = user.financeProjects!.find((p) => p.role === 'personal')!.id;
  const byCategory = new Map<string, number>();
  let total = 0,
    missing = false;
  const label = (id: string) => getFinanceCategoryLabel(id, user.language || 'zh', user);
  const prices = rows.flatMap((t) => {
    if (
      t.type !== 'expense' ||
      (t.projectId || personal) !== personal ||
      t.ubDailyExpense ||
      t.sourceType === 'bank_reward' ||
      t.sourceType === 'uber_daily' ||
      t.sourceType === 'uber_import'
    )
      return [];
    const amount =
      !user.currency || user.currency === 'USD'
        ? t.amount
        : t.originalCurrency === 'USD'
          ? t.originalAmount
          : undefined;
    if (amount === undefined || cents(amount) === null) {
      missing = true;
      return [];
    }
    const value = cents(amount)!;
    byCategory.set(t.category, (byCategory.get(t.category) || 0) + value);
    total += value;
    if (!safe(total)) throw new Error('个人支出总额超出可精确计算的范围。');
    return [
      {
        id: t.id,
        date: t.date.slice(0, 10),
        description: t.description,
        category: label(t.category),
        amount,
        minutes: timePrice(amount, hourly),
      },
    ];
  });
  if (missing) warnings.push('部分个人支出没有美元原额，暂不汇总生活费。');
  else if (!prices.length) warnings.push('期间没有已记账的个人支出。');
  const living = !missing && prices.length ? total / 100 : null;
  return {
    living,
    livingMinutes: living === null ? null : timePrice(living, hourly),
    recent: prices.sort((a, b) => b.date.localeCompare(a.date)).slice(0, 5),
    categories: [...byCategory]
      .map(([id, n]) => ({ category: label(id), amount: n / 100, minutes: timePrice(n / 100, hourly) }))
      .sort((a, b) => b.amount - a.amount),
  };
}

/** end is an inclusive local calendar date. Defaults to yesterday. */
export function summarizeLife(
  user: User,
  state: UBState,
  transactions: readonly Transaction[],
  days: LifePeriod = 30,
  end?: string,
  zone?: BusinessZone,
): LifeTime {
  const last = end === undefined ? dateShift(zone === CLOSE_TIME_ZONE ? closeDate() : localDateKey(), -1) : end;
  if (!validDate(last) || ![1, 30, 90].includes(days)) throw new Error('时间成本的统计期间无效。');
  return summarizePeriod(user, state, transactions, dateShift(last, 1 - days), last, zone);
}

function summarizePeriod(
  user: User,
  state: UBState,
  transactions: readonly Transaction[],
  start: string,
  end: string,
  zone?: BusinessZone,
  clockUntil = Infinity,
): LifeTime {
  if (!user.id || user.id !== state.userId) throw new Error('工作记录与当前资料不匹配。');
  if (!validDate(start) || !validDate(end) || start > end) throw new Error('时间成本的统计期间无效。');
  const days = 1 + (Date.parse(end) - Date.parse(start)) / 86400000;
  validateUBState(state);
  const owner = normalizeFinanceCatalog(user);
  const rows = recorded(owner, transactions, start, end);
  const warnings: string[] = [];
  const work = operating(owner, state, rows, start, end, warnings);
  const time = clockTime(state, start, end, zone, clockUntil);
  if (clockUntil < dayStart(dateShift(end, 1), zone))
    warnings.push(time.totalMinutes ? '作息覆盖只统计到当前时刻。' : '所选期间尚未开始。');
  if (time.open) warnings.push('期间有尚未结束的作息时段，未闭合的部分计入未知时间。');
  const spending = livingCosts(owner, rows, work.hourly, warnings);
  return { start, end, days, ...work, time, ...spending, warnings };
}

function loadRecords(user: User) {
  const states = readCollection<UBState>(UB_KEY).filter((s) => s.userId === user.id);
  if (states.length > 1) throw new Error('同一资料存在多份工作记录，请先核对。');
  const state = states[0] || { ...emptyUBState(user.id), mode: 'unified' as const };
  return { state, rows: readCollection<Transaction>('chronos_transactions') };
}

export function readLifeTime(user: User, days: LifePeriod = 30, end?: string, zone?: BusinessZone): LifeTime {
  const { state, rows } = loadRecords(user);
  return summarizeLife(user, state, rows, days, end, zone);
}

/** Full personal ledger for the selected inclusive finance dates. Excludes planned obligations. */
export function readLifePeriod(user: User, start: string, end: string): LifeTime {
  const { state, rows } = loadRecords(user);
  // The statement spans the full requested period. Future hours cannot be missing records.
  return summarizePeriod(user, state, rows, start, end, undefined, Date.now());
}
