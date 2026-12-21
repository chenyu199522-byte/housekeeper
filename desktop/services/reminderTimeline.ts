import type { BoardCountdown, CalendarEvent } from "../types";
import type { PendingItem } from "./financeReminders";
import { localDateTime, validDate } from "./localDate";
import { DAY, isoDay, localDay, nextOccurrence } from "./boardCountdown";
import { dateShift } from "./ub-ledger/view";

export type DueReference = {
  id: string;
  text: string;
  source: "日程" | "倒计时";
  date: string;
  time: string;
  detail: string;
  description: string;
  request: { page: "agenda"; recordId: string } | { page: "todo"; countdownId: string };
};
export type DueItem = PendingItem | DueReference;

/** Read-only projections. Agenda stores each occurrence separately. A board countdown
 * stores one rule, so project just the occurrence currently displayed on the board. */
export function dueReferences(
  owner: string, events: readonly CalendarEvent[], countdowns: readonly BoardCountdown[], now: Date,
): DueReference[] {
  const day = localDay(now), today = isoDay(day), until = dateShift(today, 30);
  const startOfToday = new Date(today + "T00:00:00");
  const rows: DueReference[] = [];
  for (const event of events) {
    if (event.userId !== owner) continue;
    const start = new Date(event.start), end = new Date(event.end);
    if (!Number.isFinite(+start) || !Number.isFinite(+end) || end <= start) continue;
    const from = localDateTime(start), to = localDateTime(end);
    if (from.slice(0,10) > until || end <= startOfToday) continue;
    const spanning = from.slice(0,10) < today;
    rows.push({
      id: "agenda:" + event.id,
      text: event.title, source: "日程", date: spanning ? today : from.slice(0,10),
      time: spanning ? "跨日" : from.slice(11),
      description: event.location || (event.recurrence && event.recurrence.frequency !== "none" ? "重复日程" : ""),
      detail: (spanning ? from.replace("T", " ") + " 至 " : "结束于 ") +
        (to.slice(0,10) === from.slice(0,10) ? to.slice(11) : to.replace("T", " ")),
      request: { page: "agenda", recordId: event.id },
    });
  }
  for (const row of countdowns) {
    if (!validDate(row.date)) continue;
    const end = nextOccurrence(row, now, day);
    if (!Number.isFinite(+end) || end < day || isoDay(end) > until) continue;
    const rule = {once:"单次", daily:"每天", weekly:"每周", monthly:"每月", yearly:"每年", custom:"自定义重复"}[row.repeat];
    rows.push({
      id: "countdown:" + row.id, text: row.title, source: "倒计时", date: isoDay(end),
      time: row.time || "全天", description: row.category || "",
      detail: [rule, row.calendar === "lunar" && "农历", row.alert
        ? (row.alert.daysBefore ? "提前 " + row.alert.daysBefore + " 天 " : "当天 ") + row.alert.time + " 提醒"
        : "未设通知"].filter(Boolean).join(" · "),
      request: { page: "todo", countdownId: row.id },
    });
  }
  return rows;
}

export function orderedDueItems(items: readonly DueItem[], reverse = false) {
  const time = (item: DueItem) => "request" in item && /^\d/.test(item.time) ? item.time : "";
  return [...items].sort((a,b) => {
    // Undated classification tasks always follow dated records.
    const undated = Number(!validDate(a.date)) - Number(!validDate(b.date));
    return undated || (reverse ? -1 : 1) * (a.date.localeCompare(b.date) || time(a).localeCompare(time(b)));
  });
}

export function dueDistance(item: DueItem, today: string) {
  if (!validDate(item.date)) return "待确认";
  if ("request" in item && item.time === "跨日") return "跨日";
  const days = Math.round((Date.parse(item.date) - Date.parse(today)) / DAY);
  return days < 0 ? "逾期 " + -days + " 天" : days === 0 ? "今天" : days === 1 ? "明天" : "还有 " + days + " 天";
}
