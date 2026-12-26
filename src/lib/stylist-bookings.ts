import "server-only";
import { cache } from "react";
import { bookingStatus } from "./bookings";
import { requireIdentity } from "./session";
import { bookingPaymentsForList } from "./stripe-sandbox/booking-payment";

import { clientReference } from "./booking-format";
const pageSize = 250;

export const stylistBookings = cache(async (businessId: string) => {
  const { client } = await requireIdentity();
  const query = () => client.from("booking_requests")
    .select("*, bookings(starts_at, ends_at, quote:booking_quotes!bookings_id_active_quote_id_fkey(id, labor_cents, materials_cents, duration_minutes)), pending:booking_quotes!booking_requests_pending_quote_fk(id, starts_at, expires_at, labor_cents, materials_cents, duration_minutes)")
    .eq("business_id", businessId).order("created_at", { ascending: false }).order("id", { ascending: false });
  const records = [];
  for (let offset = 0; ; offset += pageSize) {
    const result = await query().range(offset, offset + pageSize - 1);
    if (result.error) throw new Error("Couldn't load your bookings.");
    records.push(...result.data);
    if (result.data.length < pageSize) break;
  }
  const now = Date.now();
  const entries = records.map(request => {
    const status = bookingStatus(request, request.pending, now);
    const offer = request.pending && Date.parse(request.pending.expires_at) > now ? request.pending : null;
    const quote = request.bookings?.quote ?? offer;
    const start = request.bookings?.starts_at ?? offer?.starts_at ?? request.requested_start;
    const minutes = quote?.duration_minutes ?? request.duration_minutes;
    return {
      request, quote, start, status, minutes, client: clientReference(request.customer_id),
      ends: request.bookings?.ends_at ?? new Date(Date.parse(start) + minutes * 60_000).toISOString(),
      amount: (quote?.labor_cents ?? request.labor_cents) + (quote?.materials_cents ?? request.materials_cents),
      alternate: status === "confirmed" && !!offer,
    };
  });
  return entries.sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
});

export type StylistBooking = Awaited<ReturnType<typeof stylistBookings>>[number];
export async function stylistPayments(entries: StylistBooking[]) {
  return bookingPaymentsForList(entries.map(({ request, status, quote }) => ({ ...request, status, quote })));
}
export type StylistPayments = Awaited<ReturnType<typeof stylistPayments>>;

export const isAppointment = (entry: StylistBooking) =>
  entry.status === "confirmed" || entry.status === "in_progress" || entry.status === "completed";
