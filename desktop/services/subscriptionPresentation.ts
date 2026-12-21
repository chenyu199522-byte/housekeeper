import type { FinanceRecurring } from "../types";
import { recurringSchedule } from "./recurringSchedule";
import { validDate } from "./ub-ledger/state";

export type SubscriptionBrand =
  "tesla" | "openai" | "apple" | "home" | "insurance" | "generic";

/** Visual hints only; never reclassifies or updates the saved plan. */
export function subscriptionBrand(
  plan: FinanceRecurring,
  categoryLabel = "",
): SubscriptionBrand {
  const name = plan.description.toLowerCase();
  if (/apple|苹果|icloud|i云/.test(name)) return "apple";
  if (/gpt|openai/.test(name)) return "openai";
  if (/房租|房贷|住房|租金|rent|mortgage/.test(name)) return "home";
  if (
    /tesla|特斯拉|\bfsd\b|^(?:自动驾驶订阅|车贷|延长保修|挡风玻璃保险|充电)$/.test(
      name,
    )
  )
    return "tesla";
  if (/保险|保修|保障|insurance|warranty/.test(name)) return "insurance";
  return "generic";
}

export function subscriptionMoney(
  amount: number,
  currency = "USD",
  language = "zh",
) {
  if (currency === "USD")
    return (
      "$" +
      new Intl.NumberFormat("en-US", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      }).format(amount)
    );
  return new Intl.NumberFormat(language, {
    style: "currency",
    currency,
  }).format(amount);
}

const dayNumber = (value: string) => {
  const [year, month, day] = value.split("-").map(Number);
  return Date.UTC(year, month - 1, day) / 86400000;
};

/** Calendar-day arithmetic avoids DST/UTC shifts. The bar estimates a reminder cycle, not payment history. */
export function subscriptionTiming(plan: FinanceRecurring, today: string) {
  const schedule = recurringSchedule(plan, today);
  const date = schedule.date,
    start = (plan.startDate || "").slice(0, 10);
  if (!schedule.valid)
    return {
      date,
      label: "日期待核对",
      daysUntil: null,
      overdue: false,
      progress: null as number | null,
    };
  const due = dayNumber(date),
    current = dayNumber(today),
    days = due - current;
  const previous = dayNumber(schedule.previous!);
  const cycleStart = validDate(start)
    ? Math.max(previous, dayNumber(start))
    : previous;
  const progress =
    due > cycleStart
      ? Math.min(1, Math.max(0, (current - cycleStart) / (due - cycleStart)))
      : null;
  let label = `还有 ${days} 天`;
  if (days === 0) label = plan.type === "income" ? "今日预计收入" : "今日预计扣款";
  if (days === 1) label = plan.type === "income" ? "明天预计收入" : "明天扣款";
  return {
    date,
    daysUntil: days,
    label,
    overdue: false,
    progress,
  };
}


export type SubscriptionSort = "type" | "amount" | "date";
type AgendaItem = { plan: FinanceRecurring; timing: ReturnType<typeof subscriptionTiming> };

/** Sort and draw each card from the same locally calculated occurrence. */
export function subscriptionAgenda(
  plans: readonly FinanceRecurring[],
  sort: SubscriptionSort,
  today: string,
  categoryLabel: (id: string) => string = () => "",
): AgendaItem[] {
  const rows = plans.map(plan => {
    const timing = subscriptionTiming(plan, today);
    const label = categoryLabel(plan.category);
    const brand = subscriptionBrand(plan, label);
    const vehicle = brand === "tesla" || brand === "generic" &&
      (!!plan.vehicleId || /车辆|轮胎|vehicle|^car$|maintenance/i.test(label || plan.category));
    return { plan, timing, date: timing.daysUntil === null ? "9999-12-31" : timing.date,
      group: vehicle ? "vehicle" : brand === "generic" ? `generic:${plan.category}` : brand };
  });
  // Groups with the largest single charge come first; ties have a stable identity.
  const groupAmounts = new Map<string, number>();
  for (const row of rows)
    groupAmounts.set(row.group, Math.max(groupAmounts.get(row.group) ?? -Infinity, row.plan.amount));
  return rows.sort((a, b) => {
    if (sort === "type" && a.group !== b.group)
      return groupAmounts.get(b.group)! - groupAmounts.get(a.group)! || a.group.localeCompare(b.group);
    if (sort === "date")
      return a.date.localeCompare(b.date) || b.plan.amount - a.plan.amount || a.plan.id.localeCompare(b.plan.id);
    return b.plan.amount - a.plan.amount || a.date.localeCompare(b.date) || a.plan.id.localeCompare(b.plan.id);
  });
}

export function sortSubscriptions(
  plans: readonly FinanceRecurring[], sort: SubscriptionSort, today: string, categoryLabel?: (id: string) => string,
): FinanceRecurring[] {
  return subscriptionAgenda(plans, sort, today, categoryLabel).map(row => row.plan);
}

/** The list shows upcoming occurrences, even when the report is open on a different month. */
export function subscriptionAgendaMonths(rows: readonly AgendaItem[]) {
  const months = rows.flatMap(({timing}) => timing.daysUntil === null ? [] : [timing.date.slice(0, 7)]).sort();
  const first = months[0], last = months[months.length - 1];
  if (!first) return { label: rows.length ? "日期待核对" : "", spansYears: false };
  const firstYear = first.slice(0, 4), lastYear = last.slice(0, 4);
  const firstLabel = `${firstYear} 年 ${Number(first.slice(5))} 月`;
  if (first === last) return { label: firstLabel, spansYears: false };
  const spansYears = firstYear !== lastYear;
  const lastLabel = `${spansYears ? lastYear + " 年 " : ""}${Number(last.slice(5))} 月`;
  return { label: `${firstLabel} – ${lastLabel}`, spansYears };
}
