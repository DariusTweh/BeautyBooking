import { notFound } from "next/navigation";
import type { Tables } from "./database.types";
import { getOwnBusiness, requireIdentity } from "./session";
import { rowId } from "./validation";

export const statusLabels = {
  requested: "Requested",
  awaiting_confirmation: "Awaiting confirmation",
  confirmed: "Confirmed",
  in_progress: "In progress",
  completed: "Completed",
  declined: "Declined",
  expired: "Expired",
  cancelled_customer: "Cancelled by customer",
  cancelled_professional: "Cancelled by professional",
  no_show: "No-show",
} satisfies Record<Tables<"booking_requests">["status"], string>;

export function bookingStatus(request: Pick<Tables<"booking_requests">, "status" | "request_expires_at">, pending?: Pick<Tables<"booking_quotes">, "expires_at"> | null, now = Date.now()) {
  if (request.status === "requested" && Date.parse(request.request_expires_at) <= now) return "expired";
  if (request.status === "awaiting_confirmation" && pending && Date.parse(pending.expires_at) <= now) return "expired";
  return request.status;
}

export async function bookingDetails(id: string, professional: boolean) {
  const { client, userId } = await requireIdentity();
  if (!rowId.safeParse(id).success) notFound();
  const owner = professional ? await getOwnBusiness() : null;
  const { data: request, error } = await client.from("booking_requests").select("*").eq("id", id).maybeSingle();
  if (error) throw new Error("Couldn't load the booking.");
  if (!request || (professional ? request.business_id !== owner?.id : request.customer_id !== userId)) notFound();
  const [quotes, confirmed, events, address, guidance] = await Promise.all([
    client.from("booking_quotes").select("*").eq("request_id", id).order("version", { ascending: false }),
    client.from("bookings").select("*").eq("id", id).maybeSingle(),
    client.from("booking_events").select("*").eq("request_id", id).order("created_at"),
    client.from("booking_addresses").select("exact_address").eq("booking_id", id).maybeSingle(),
    client.rpc("read_quote_guidance", { wanted: id }),
  ]);
  if (quotes.error || confirmed.error || events.error || address.error) throw new Error("Couldn't load the booking details.");
  return {
    request, guidance: guidance.data ?? [], quotes: quotes.data, confirmed: confirmed.data, events: events.data, address: address.data?.exact_address,
    pending: quotes.data.find((quote) => quote.id === request.pending_quote_id),
    accepted: quotes.data.find((quote) => quote.id === confirmed.data?.active_quote_id), owner,
  };
}
