import type { Habit } from "../types";
import { calendarDate, localDateKey } from "./localDate";
import { validDate } from "./ub-ledger/state";
import { financeWrite } from "./financeWriteQueue";
import { storageGetRaw, storageSetBatch } from "./storage";

const KEY = "chronos_habits";
export const automaticHabit = (h: Habit) => !!h.autoPeriods?.some(p => !p.end);
export const automaticHabitDate = (h: Habit, date: string) =>
  !!h.autoPeriods?.some(p => p.start <= date && (!p.end || date <= p.end));

/** Materialize local calendar days so statistics and complete backups share the same records.
 * Explicit exceptions win. Closed intervals preserve history across off/on cycles.
 */
export function recordAutomaticDays(habit: Habit, today = localDateKey()): Habit {
  if (!validDate(today)) throw new Error("习惯日期无效");
  const logs = new Set(habit.logs);
  const exceptions = new Set([...(habit.skips || []), ...(habit.misses || [])]);
  for (const period of habit.autoPeriods || []) {
    if (!validDate(period.start) || (period.end && !validDate(period.end))) throw new Error("自动记录日期无效");
    const end = period.end && period.end < today ? period.end : today;
    const day = calendarDate(period.start);
    for (let key = localDateKey(day); key <= end; key = localDateKey(day)) {
      if (!exceptions.has(key)) logs.add(key);
      day.setDate(day.getDate() + 1);
    }
  }
  if (logs.size === habit.logs.length) return habit;
  return { ...habit, logs: [...logs].sort() };
}

function read(): Habit[] {
  const rows = JSON.parse(storageGetRaw(KEY) || "[]");
  if (!Array.isArray(rows)) throw new Error("习惯记录读取失败");
  return rows;
}
async function save(rows: Habit[]) {
  await storageSetBatch([[KEY, JSON.stringify(rows)]]);
  window.dispatchEvent(new Event("katanos:habits-changed"));
}
function change(id: string, update: (h: Habit) => Habit) {
  return financeWrite(async () => {
    const rows = read(), index = rows.findIndex(h => h.id === id);
    if (index === -1) throw new Error("习惯不存在");
    rows[index] = update(recordAutomaticDays(rows[index]));
    await save(rows);
  });
}
function assertDay(date: string) {
  if (!validDate(date) || date > localDateKey()) throw new Error("不能记录未来日期");
}
export const habitsRepository = {
  sync: (userId: string) => financeWrite(async () => {
    const rows = read(), next = rows.map(h => h.userId === userId ? recordAutomaticDays(h) : h);
    if (next.some((h, i) => h !== rows[i])) await save(next);
    return next.filter(h => h.userId === userId);
  }),
  list: async (userId: string) => read().filter(h => h.userId === userId),
  add: (habit: Omit<Habit, "id">) => financeWrite(async () => {
    const row = { ...habit, id: crypto.randomUUID() };
    await save([...read(), row]);
    return row;
  }),
  setAutomatic: (id: string, enabled: boolean) => change(id, h => {
    if (automaticHabit(h) === enabled) return h;
    const today = localDateKey(), periods = (h.autoPeriods || []).map(p => ({ ...p }));
    if (enabled) {
      const last = periods.at(-1);
      if (last?.end === today) delete last.end;
      else periods.push({ start: today });
    } else periods.forEach(p => { if (!p.end) p.end = today; });
    return recordAutomaticDays({ ...h, autoPeriods: periods }, today);
  }),
  toggleAutomaticDay: (id: string, date: string) => change(id, h => {
    assertDay(date);
    if (!automaticHabitDate(h, date)) throw new Error("该日期未开启自动记录");
    const logs = new Set(h.logs), misses = new Set(h.misses || []);
    if (logs.has(date)) { logs.delete(date); misses.add(date); }
    else { logs.add(date); misses.delete(date); }
    return { ...h, logs: [...logs].sort(), misses: [...misses].sort(), skips: (h.skips || []).filter(d => d !== date) };
  }),
  toggleLog: (id: string, date: string) => change(id, h => {
    assertDay(date);
    const logs = new Set(h.logs);
    if (logs.has(date)) logs.delete(date); else logs.add(date);
    return { ...h, logs: [...logs].sort(), skips: (h.skips || []).filter(d => d !== date), misses: (h.misses || []).filter(d => d !== date) };
  }),
  toggleSkip: (id: string, date: string) => change(id, h => {
    assertDay(date);
    const skips = new Set(h.skips || []);
    if (skips.has(date)) skips.delete(date); else skips.add(date);
    return { ...h, skips: [...skips].sort(), logs: h.logs.filter(d => d !== date), misses: (h.misses || []).filter(d => d !== date) };
  }),
  delete: (id: string) => financeWrite(async () => { await save(read().filter(h => h.id !== id)); }),
};
