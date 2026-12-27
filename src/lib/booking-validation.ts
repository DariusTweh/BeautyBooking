import { z } from "zod";
import { price, rowId, slug } from "./validation.ts";

export const bookingAddOnId = z.string().regex(/^[a-f0-9]{16}$/);
export const bookingDate = z.iso.date();
export const bookingInstant = z.iso.datetime({ offset: true });
export const inviteToken = z.string().regex(/^[0-9a-f]{64}$/);
export const minutesInput = z.string().regex(/^\d{1,4}$/).transform(Number).pipe(z.number().int().min(5).max(1440));

const bookingStart = bookingInstant.refine((value) => Number.isFinite(Date.parse(value)), "Choose a time.");
export const bookingInput = z.object({
  starts: bookingStart,
  intake: z.string().trim().max(1200),
});
export const quoteInput = z.object({
  starts: bookingStart,
  duration: minutesInput,
  labor: price,
  materials: price,
  share: z.literal("on").optional(),
});
export const transitionInput = z.enum(["cancel", "decline", "start", "complete", "no_show", "refresh", "reject_alternate"]);

const clockInput = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).transform((value) => {
  const [hour, minute] = value.split(":").map(Number);
  return hour * 60 + minute;
});
const interval = {
  opens: clockInput,
  closes: clockInput,
  overnight: z.literal("on").optional(),
};
const scheduleInput = z.discriminatedUnion("operation", [
  z.object({ operation: z.literal("weekly"), weekday: z.enum(["0", "1", "2", "3", "4", "5", "6"]).transform(Number), ...interval }),
  z.object({ operation: z.literal("override"), day: bookingDate, ...interval }),
  z.object({ operation: z.literal("closed"), day: bookingDate }),
  z.object({ operation: z.enum(["remove_weekly", "remove_exception"]), id: rowId }),
  z.object({ operation: z.literal("settings"), hold: minutesInput.pipe(z.number().max(120)), terms: z.string().trim().min(1).max(1000) }),
]);

export function parseSchedule(form: FormData) {
  return scheduleInput.safeParse(Object.fromEntries(form));
}

export function scheduleWindow(data: { opens: number; closes: number; overnight?: "on" }) {
  const opens = data.opens;
  const closes = data.closes + (data.overnight ? 1440 : 0);
  if (closes <= opens || closes > opens + 1440) return null;
  return { opens, closes };
}

export function safeBookingPath(value: string) {
  if (value.length > 400 || !value.startsWith("/")) return null;
  const [pathname, query, extra] = value.split("?");
  if (extra !== undefined || pathname.includes("#")) return null;
  const parts = pathname.split("/");
  if (parts.length === 4 && parts[1] === "groups") {
    const [, , purpose, token] = parts;
    if (purpose === "join") return inviteToken.safeParse(token).success && !query ? pathname : null;
    if (purpose === "new" && slug.safeParse(token).success && token === token.trim())
      return query === "private=1" ? `${pathname}?private=1` : pathname;
    return null;
  }
  if (parts.length !== 3) return null;
  const [, route, id] = parts;
  if (route === "invite") return inviteToken.safeParse(id).success && !query ? pathname : null;
  if (route !== "book" || !slug.safeParse(id).success || id.trim() !== id) return null;

  const params = new URLSearchParams(query);
  const service = rowId.safeParse(params.get("service"));
  const date = bookingDate.safeParse(params.get("date"));
  const valid = new URLSearchParams();
  if (service.success) valid.set("service", service.data);
  if (date.success) valid.set("date", date.data);
  if (service.success && date.success) {
    const time = bookingInstant.safeParse(params.get("time"));
    if (time.success) {
      valid.set("time", time.data);
      if (params.get("step") === "details") valid.set("step", "details");
    }
    for (const extra of [...new Set(params.getAll("extra"))].slice(0, 18)) {
      if (bookingAddOnId.safeParse(extra).success || rowId.safeParse(extra).success) valid.append("extra", extra);
    }
  }
  return `${pathname}${valid.size ? `?${valid}` : ""}`;
}
