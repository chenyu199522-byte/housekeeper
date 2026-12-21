import type { FinanceRecurring } from "../types";
import { localDateKey } from "./localDate";
import { validDate } from "./ub-ledger/state";

const dayNumber = (date: string) => {
  const [y, m, d] = date.split("-").map(Number);
  return Date.UTC(y, m - 1, d) / 86400000;
};

/** Stored nextDate is a stable cycle anchor, never proof of payment.
 * Resolve from that anchor on every read so February cannot shift March's day.
 */
export function recurringSchedule(plan: FinanceRecurring, today = localDateKey()) {
  const anchor = (plan.nextDate || plan.startDate).slice(0, 10);
  if (!validDate(anchor) || !validDate(today) || !["weekly", "monthly", "yearly"].includes(plan.frequency))
    return { date: anchor, previous: null as string | null, valid: false };
  const [y, m, d] = anchor.split("-").map(Number);
  const [ty, tm] = today.split("-").map(Number);
  const cycle = (index: number) => {
    if (plan.frequency === "weekly")
      return new Date((dayNumber(anchor) + index * 7) * 86400000).toISOString().slice(0, 10);
    const month = new Date(Date.UTC(y, m - 1 + index * (plan.frequency === "yearly" ? 12 : 1), 1));
    const end = new Date(Date.UTC(month.getUTCFullYear(), month.getUTCMonth() + 1, 0)).getUTCDate();
    month.setUTCDate(Math.min(d, end));
    return month.toISOString().slice(0, 10);
  };
  let index = anchor >= today ? 0 : plan.frequency === "weekly"
    ? Math.floor((dayNumber(today) - dayNumber(anchor)) / 7)
    : plan.frequency === "yearly" ? ty - y : (ty - y) * 12 + tm - m;
  if (cycle(index) < today) index++;
  return { date: cycle(index), previous: cycle(index - 1), valid: true };
}
