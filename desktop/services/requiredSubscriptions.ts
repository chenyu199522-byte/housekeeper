import type { FinanceRecurring, Transaction } from '../types';
import { localDateKey } from './localDate';
import { validDate } from './ub-ledger/state';

type Plan = FinanceRecurring & { expenseLinks?: readonly { dueDate: string; transactionId: string }[] };
type Scope = {
  userId: string;
  start: string;
  end: string;
  today?: string;
  allTime?: boolean;
  includePlan?: (plan: FinanceRecurring) => boolean;
};
export type SubscriptionPayment = { dueDate: string; transactionId: string; amountCents: number };
export type RequiredSubscriptionItem = {
  planId: string;
  description: string;
  occurrenceCount: number;
  firstDueDate?: string;
  lastDueDate?: string;
  plannedCents: number;
  coveredCents: number;
  remainingCents: number;
  links: SubscriptionPayment[];
};

const DAY = 86_400_000;
const isDate = (value: string) => validDate(value) && value >= '0001-01-01';
const ordinal = (value: string) => Date.parse(`${value}T00:00:00Z`) / DAY;
const monthIndex = (value: string) => Number(value.slice(0, 4)) * 12 + Number(value.slice(5, 7)) - 1;
const moneyCents = (amount: number) => {
  if (!Number.isFinite(amount) || amount < 0) return null;
  const result = Math.round(amount * 100);
  return Number.isSafeInteger(result) && result >= 0 && Math.abs(amount * 100 - result) < 1e-7 ? result : null;
};

function lastDay(year: number, month: number) {
  if (month === 2) return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0) ? 29 : 28;
  return [4, 6, 9, 11].includes(month) ? 30 : 31;
}

function monthDate(index: number, requestedDay: number) {
  const year = Math.floor(index / 12), month = index % 12 + 1;
  const day = Math.min(requestedDay, lastDay(year, month));
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

// nextDate is a saved billing anchor. Applying the same day afresh to each
// month restores 31 / Feb 29 after a shorter month or non-leap year.
function cycleFor(plan: FinanceRecurring) {
  const start = plan.startDate?.slice(0, 10);
  const anchor = (plan.nextDate || plan.startDate)?.slice(0, 10);
  const charge = moneyCents(plan.amount);
  if (plan.type !== 'expense' || !start || !anchor || !isDate(start) || !isDate(anchor) || charge === null ||
      !['weekly', 'monthly', 'yearly'].includes(plan.frequency)) return null;
  const anchorDay = Number(anchor.slice(8)), anchorMonth = monthIndex(anchor), anchorOrdinal = ordinal(anchor);
  const monthsPerCycle = plan.frequency === 'yearly' ? 12 : 1;
  function dateAt(index: number) {
    if (plan.frequency === 'weekly') return new Date((anchorOrdinal + index * 7) * DAY).toISOString().slice(0, 10);
    return monthDate(anchorMonth + index * monthsPerCycle, anchorDay);
  }
  function atOrBefore(date: string) {
    if (plan.frequency === 'weekly') return Math.floor((ordinal(date) - anchorOrdinal) / 7);
    const index = Math.floor((monthIndex(date) - anchorMonth) / monthsPerCycle);
    return dateAt(index) > date ? index - 1 : index;
  }
  function isDue(date: string) {
    return isDate(date) && date >= start && dateAt(atOrBefore(date)) === date;
  }
  return { start, charge, dateAt, atOrBefore, isDue };
}

export function isSubscriptionDueDate(plan: FinanceRecurring, date: string): boolean {
  return !!cycleFor(plan)?.isDue(date);
}

/** Review the most recent payable installment, or the first if none has come due. */
export function subscriptionReviewDueDate(plan: FinanceRecurring, today: string): string | null {
  const cycle = cycleFor(plan);
  if (!cycle || !isDate(today)) return null;
  const index = cycle.atOrBefore(today < cycle.start ? cycle.start : today);
  const recent = cycle.dateAt(index);
  const due = recent < cycle.start ? cycle.dateAt(index + 1) : recent;
  return isDate(due) ? due : null;
}

/** Legacy generated expenses reserve their source identity even if the original
 * plan is later removed or its schedule changes. Bank identifiers are opaque. */
export function legacySubscriptionOrigin(row: Transaction): { planId: string; dueDate: string } | null {
  if (row.type !== 'expense' || row.sourceType !== undefined && row.sourceType !== 'other' ||
      typeof row.sourceId !== 'string' || !row.sourceId.startsWith('recurring:')) return null;
  const separator = row.sourceId.lastIndexOf(':');
  const planId = row.sourceId.slice('recurring:'.length, separator);
  const dueDate = row.sourceId.slice(separator + 1);
  return planId && isDate(dueDate) ? { planId, dueDate } : null;
}

export function legacySubscriptionDueDate(row: Transaction, plan: FinanceRecurring): string | null {
  const source = legacySubscriptionOrigin(row);
  return row.userId === plan.userId && source?.planId === plan.id && isSubscriptionDueDate(plan, source.dueDate)
    ? source.dueDate : null;
}

/** Charge only occurrences in the inclusive report range. Confirmed payments
 * may post outside that range, so both inputs must cover the entire profile.
 * No ledger writes, text/amount matching, or day-by-day range expansion. */
export function requiredSubscriptions(plans: readonly Plan[], allRows: readonly Transaction[], scope: Scope) {
  const active = new Map<string, { plan: Plan; cycle: NonNullable<ReturnType<typeof cycleFor>> }>();
  for (const plan of plans) {
    if (plan.userId !== scope.userId || active.has(plan.id)) continue;
    const cycle = cycleFor(plan);
    if (cycle) active.set(plan.id, { plan, cycle });
  }
  // Index only IDs that can cover a charge, including a legacy claim from
  // a deleted plan. A later duplicate must not silently win by input order.
  const claims = new Map<string, { planId: string; dueDate: string }>();
  const conflicts = new Set<string>();
  const requested = new Set<string>();
  const manual: {planId: string; dueDate: string; transactionId: string}[] = [];
  for (const { plan } of active.values()) {
    if (!Array.isArray(plan.expenseLinks)) continue;
    for (const link of plan.expenseLinks) {
      if (!link || typeof link.dueDate !== 'string' || !link.transactionId) continue;
      requested.add(link.transactionId);
      manual.push({planId: plan.id, dueDate: link.dueDate, transactionId: link.transactionId});
    }
  }
  if (active.size) {
    for (const row of allRows) {
      if (row.userId !== scope.userId || !row.id) continue;
      const origin = legacySubscriptionOrigin(row);
      if (origin && moneyCents(row.amount) !== null) {
        requested.add(row.id);
        claims.set(row.id, origin);
      }
    }
  }
  const payments = new Map<string, number>();
  if (requested.size) {
    for (const row of allRows) {
      if (row.userId !== scope.userId || row.type !== 'expense' || !requested.has(row.id)) continue;
      const cents = moneyCents(row.amount);
      if (cents === null) continue;
      const origin = legacySubscriptionOrigin(row);
      const claim = claims.get(row.id);
      if ((payments.has(row.id) && payments.get(row.id) !== cents) ||
          claim?.planId !== origin?.planId || claim?.dueDate !== origin?.dueDate) {
        conflicts.add(row.id);
      }
      payments.set(row.id, cents);
    }
  }
  for (const {planId, dueDate, transactionId} of manual) {
    if (!payments.has(transactionId)) continue;
    const previous = claims.get(transactionId);
    if (previous && (previous.planId !== planId || previous.dueDate !== dueDate)) conflicts.add(transactionId);
    else claims.set(transactionId, {planId, dueDate});
  }
  const byPlan = new Map<string, SubscriptionPayment[]>();
  const linkedTransactionIds: string[] = [];
  for (const [transactionId, { planId, dueDate }] of claims) {
    if (conflicts.has(transactionId) || !active.get(planId)?.cycle.isDue(dueDate)) continue;
    const links = byPlan.get(planId) ?? [];
    links.push({ dueDate, transactionId, amountCents: payments.get(transactionId)! });
    byPlan.set(planId, links);
    linkedTransactionIds.push(transactionId);
  }

  let end = scope.end;
  if (scope.allTime || scope.start === '1900-01-01' && scope.end === '9999-12-31') {
    const today = scope.today && isDate(scope.today) ? scope.today : localDateKey();
    const monthEnd = monthDate(monthIndex(today), 31);
    if (end > monthEnd) end = monthEnd;
  }
  const items: RequiredSubscriptionItem[] = [];
  let plannedCents = 0, coveredCents = 0;
  for (const { plan, cycle } of active.values()) {
    if (scope.includePlan && !scope.includePlan(plan)) continue;
    const start = scope.start < cycle.start ? cycle.start : scope.start;
    const links = byPlan.get(plan.id) ?? [];
    let count = 0, firstDueDate: string | undefined, lastDueDate: string | undefined;
    if (isDate(scope.start) && isDate(end) && start <= end) {
      const first = cycle.atOrBefore(start) + (cycle.isDue(start) ? 0 : 1);
      const last = cycle.atOrBefore(end);
      count = Math.max(0, last - first + 1);
      if (count) { firstDueDate = cycle.dateAt(first); lastDueDate = cycle.dateAt(last); }
    }
    const reserve = count * cycle.charge;
    const paidByDue = new Map<string, number>();
    for (const link of links) {
      if (!firstDueDate || link.dueDate < firstDueDate || link.dueDate > lastDueDate!) continue;
      const paid = paidByDue.get(link.dueDate) ?? 0;
      paidByDue.set(link.dueDate, paid + Math.min(cycle.charge - paid, link.amountCents));
    }
    const covered = [...paidByDue.values()].reduce((sum, paid) => sum + paid, 0);
    plannedCents += reserve;
    coveredCents += covered;
    if (!Number.isSafeInteger(plannedCents)) throw new Error('所选期间的订阅预计金额超出可安全计算的范围。');
    items.push({ planId: plan.id, description: plan.description, occurrenceCount: count, plannedCents: reserve,
      coveredCents: covered, remainingCents: reserve - covered, firstDueDate, lastDueDate, links });
  }
  return { items, plannedCents, coveredCents, remainingCents: plannedCents - coveredCents,
    linkedTransactionIds: linkedTransactionIds.sort(), conflictingTransactionIds: [...conflicts].sort() };
}
