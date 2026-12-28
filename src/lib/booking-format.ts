export const schedulingTerms = "Either participant can cancel online before the appointment starts. No payment is collected here.";

export function localDate(value: Date | string, timezone: string) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(new Date(value));
  return ["year", "month", "day"].map((type) => parts.find((part) => part.type === type)?.value).join("-");
}

export function addDays(day: string, amount: number) {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + amount);
  return date.toISOString().slice(0, 10);
}

export function bookingTime(value: string, timeZone: string) {
  return new Intl.DateTimeFormat("en-US", {
    timeZone, weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short",
  }).format(new Date(value));
}

export function slotTime(value: string, timeZone: string) {
  return new Intl.DateTimeFormat("en-US", {
    timeZone, hour: "numeric", minute: "2-digit", timeZoneName: "short",
  }).format(new Date(value));
}

export function wallTime(minutes: number) {
  const clock = minutes % 1440;
  const hours = Math.floor(clock / 60);
  return `${hours % 12 || 12}:${String(clock % 60).padStart(2, "0")} ${hours >= 12 ? "PM" : "AM"}${minutes >= 1440 ? " next day" : ""}`;
}

export const clientReference = (id: string) => `Client ${id.slice(0, 8).toUpperCase()}`;

export function policyDeadlines(value: unknown, starts: string, timezone: string) {
  if (!Number.isFinite(Date.parse(starts))) return [];
  const policy = value && typeof value === "object" ? value as Record<string, unknown> : {};
  const deadlines = [
    ["Cancellation cutoff", "cancellation_hours"],
    ["Rescheduling cutoff", "reschedule_hours"],
    ["Drop-off deadline", "dropoff_hours"],
  ] as const;
  return deadlines.flatMap(([label, key]) => {
    const hours = policy[key];
    return typeof hours === "number"
      ? [{ label, time: bookingTime(new Date(Date.parse(starts) - hours * 3600000).toISOString(), timezone) }]
      : [];
  });
}
