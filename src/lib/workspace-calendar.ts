import { addDays, localDate } from "./booking-format";
import type { Tables } from "./database.types";

export function calendarDays(day: string, count: number) {
  return Array.from({ length: count }, (_, index) => addDays(day, index));
}
export function weekStart(day: string) {
  return addDays(day, -((new Date(day).getUTCDay() + 6) % 7));
}
export function moveMonth(day: string, by: number) {
  const [year, month, date] = day.split("-").map(Number);
  const max = new Date(Date.UTC(year, month + by, 0)).getUTCDate();
  return new Date(Date.UTC(year, month - 1 + by, Math.min(date, max))).toISOString().slice(0, 10);
}
export function calendarDate(day: string, options: Intl.DateTimeFormatOptions) {
  return new Intl.DateTimeFormat("en-US", { ...options, timeZone: "UTC" }).format(new Date(day));
}
export function minuteInDay(value: string, day: string, timezone: string) {
  const date = localDate(value, timezone);
  if (date < day) return 0;
  if (date > day) return 1440;
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: timezone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date(value));
  return Number(parts.find(part => part.type === "hour")?.value) * 60 + Number(parts.find(part => part.type === "minute")?.value);
}

export function workingWindows(day: string, rules: Tables<"availability_rules">[], exceptions: Tables<"availability_exceptions">[]) {
  const current = exceptions.find(item => item.local_date === day);
  if (current) return current.closed ? [] : [[current.opens, Math.min(current.closes, 1440)]];
  const previous = exceptions.find(item => item.local_date === addDays(day, -1));
  const weekday = new Date(day).getUTCDay();
  const windows = rules.filter(rule => rule.weekday === weekday).map(rule => [rule.opens, Math.min(rule.closes, 1440)]);
  const carry = previous ? (previous.closed ? [] : [previous]) : rules.filter(rule => rule.weekday === (weekday + 6) % 7);
  return [...windows, ...carry.filter(item => item.closes > 1440).map(item => [0, item.closes - 1440])]
    .sort((a, b) => a[0] - b[0]);
}

export function intersectsDay(entry: { start: string; ends: string }, day: string, timezone: string) {
  const lastMinute = new Date(Date.parse(entry.ends) - 1);
  return localDate(entry.start, timezone) <= day && localDate(lastMinute, timezone) >= day;
}
