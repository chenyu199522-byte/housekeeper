import type { ISODate } from "./types";
const DAY = 86400000;
export function isISO(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value))
    return false;
  const d = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === value;
}
export const ms = (d: string) => {
  if (!isISO(d)) throw new Error("请输入有效日期（年-月-日）。");
  return Date.parse(`${d}T00:00:00Z`);
};
export const daysBetween = (a: string, b: string) =>
  Math.round((ms(b) - ms(a)) / DAY);
export const addDays = (d: string, days: number) =>
  new Date(ms(d) + days * DAY).toISOString().slice(0, 10);
export function addMonths(d: string, months: number): string {
  const x = new Date(ms(d));
  const day = x.getUTCDate();
  x.setUTCDate(1);
  x.setUTCMonth(x.getUTCMonth() + months);
  const last = new Date(
    Date.UTC(x.getUTCFullYear(), x.getUTCMonth() + 1, 0),
  ).getUTCDate();
  x.setUTCDate(Math.min(day, last));
  return x.toISOString().slice(0, 10);
}
