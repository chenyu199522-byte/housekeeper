import { CalendarEvent } from "../types";

export type RecurrenceType = "none" | "daily" | "weekly" | "monthly" | "yearly";
export const recurrenceCounts = {
  none: 1,
  daily: 7,
  weekly: 4,
  monthly: 6,
  yearly: 6,
};
export const localISO = (date: Date) =>
  new Date(date.getTime() - date.getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 16);

function occurrenceDate(start: Date, frequency: RecurrenceType, index: number) {
  const date = new Date(start);
  if (frequency === "monthly" || frequency === "yearly") {
    date.setDate(1);
    date.setMonth(start.getMonth() + index * (frequency === "yearly" ? 12 : 1));
    const lastDay = new Date(
      date.getFullYear(),
      date.getMonth() + 1,
      0,
    ).getDate();
    date.setDate(Math.min(start.getDate(), lastDay));
  } else
    date.setDate(start.getDate() + index * (frequency === "weekly" ? 7 : 1));
  return date;
}

export function createOccurrences(
  base: Omit<CalendarEvent, "id" | "recurrence">,
  frequency: RecurrenceType,
  count: number,
  id: () => string,
): CalendarEvent[] {
  const start = new Date(base.start),
    end = new Date(base.end);
  if (
    !Number.isFinite(start.getTime()) ||
    !Number.isFinite(end.getTime()) ||
    end <= start
  )
    throw new Error("invalid-time");
  if (!Number.isInteger(count) || count < 1 || count > 366)
    throw new Error("invalid-count");
  const length = frequency === "none" ? 1 : count;
  const seriesId = id();
  const days =
    (Date.UTC(end.getFullYear(), end.getMonth(), end.getDate()) -
      Date.UTC(start.getFullYear(), start.getMonth(), start.getDate())) /
    86400000;
  return Array.from({ length }, (_, index) => {
    const s = occurrenceDate(start, frequency, index);
    const e = new Date(s);
    e.setDate(e.getDate() + days);
    e.setHours(end.getHours(), end.getMinutes(), 0, 0);
    if (e <= s) throw new Error("invalid-time");
    return {
      ...base,
      id: id(),
      start: localISO(s),
      end: localISO(e),
      recurrence: { frequency, seriesId, count: length, index },
    };
  });
}

export function resolveRecurrence(
  event: CalendarEvent,
  events: CalendarEvent[],
) {
  const metadata =
    event.recurrence ||
    events.find(
      (e) =>
        e.userId === event.userId &&
        e.recurrence?.legacyMemberIds?.includes(event.id),
    )?.recurrence;
  if (metadata) {
    const members = events
      .filter(
        (e) =>
          e.userId === event.userId &&
          (e.recurrence?.seriesId === metadata.seriesId ||
            (!e.recurrence && metadata.legacyMemberIds?.includes(e.id))),
      )
      .sort(
        (a, b) =>
          (a.recurrence?.index ??
            metadata.legacyMemberIds?.indexOf(a.id) ??
            0) -
          (b.recurrence?.index ?? metadata.legacyMemberIds?.indexOf(b.id) ?? 0),
      );
    return {
      frequency: metadata.frequency as RecurrenceType,
      count: metadata.count,
      members,
      inferred: !!metadata.legacyMemberIds,
    };
  }
  // Legacy batches have no IDs linking copies. Only infer complete, unambiguous old patterns, without writing data.
  const signature = (e: CalendarEvent) =>
    JSON.stringify([
      e.userId,
      e.title,
      e.description || "",
      e.location || "",
      e.type,
      e.color,
      localISO(new Date(e.start)).slice(11),
      localISO(new Date(e.end)).slice(11),
      Math.round(
        (Date.parse(e.end.slice(0, 10)) - Date.parse(e.start.slice(0, 10))) /
          86400000,
      ),
    ]);
  const candidates = events
    .filter(
      (e) =>
        !e.recurrence &&
        Number.isFinite(Date.parse(e.start)) &&
        Number.isFinite(Date.parse(e.end)) &&
        signature(e) === signature(event),
    )
    .sort((a, b) => a.start.localeCompare(b.start));
  for (const frequency of ["daily", "weekly", "monthly"] as const) {
    if (candidates.length !== recurrenceCounts[frequency]) continue;
    if (
      candidates.every(
        (e, i) =>
          localISO(
            occurrenceDate(new Date(candidates[0].start), frequency, i),
          ) === localISO(new Date(e.start)),
      )
    ) {
      return {
        frequency: frequency as RecurrenceType,
        count: candidates.length,
        members: candidates,
        inferred: true,
      };
    }
  }
  return {
    frequency: "none" as RecurrenceType,
    count: 1,
    members: [event],
    inferred: false,
  };
}

export interface ScheduleInput {
  event: Omit<CalendarEvent, "id" | "recurrence">;
  frequency: RecurrenceType;
  count: number;
  editingId?: string | null;
  scope: "one" | "following";
}

export function saveSchedule(
  events: CalendarEvent[],
  input: ScheduleInput,
  id: () => string,
): CalendarEvent[] {
  const created = createOccurrences(
    input.event,
    input.frequency,
    input.count,
    id,
  );
  if (!input.editingId) return [...events, ...created];
  const original = events.find(
    (e) => e.id === input.editingId && e.userId === input.event.userId,
  );
  if (!original) throw new Error("missing-event");
  const rule = resolveRecurrence(original, events);
  if (input.scope === "one") {
    // Remember an inferred rule on the edited occurrence only; untouched records stay byte-for-byte equivalent.
    const recurrence =
      original.recurrence ||
      (rule.inferred
        ? {
            frequency: rule.frequency as
              "daily" | "weekly" | "monthly" | "yearly",
            seriesId: `legacy:${rule.members[0].id}`,
            legacyMemberIds: rule.members.map((e) => e.id),
            count: rule.count,
            index: rule.members.findIndex((e) => e.id === original.id),
          }
        : undefined);
    return events.map((e) =>
      e.id === original.id ? { ...original, ...input.event, recurrence } : e,
    );
  }
  const selectedIndex = rule.members.findIndex((e) => e.id === original.id);
  const removed = new Set(rule.members.slice(selectedIndex).map((e) => e.id));
  created[0].id = original.id;
  return [...events.filter((e) => !removed.has(e.id)), ...created];
}
