import type { Metadata } from "next";
import { WorkspaceOverview, type OverviewItem } from "@/components/favored/overview";
import { Suspense } from "react";
import { WorkspaceFinanceLoading, WorkspaceFinances } from "@/components/workspace-finances";
import { addDays, localDate, slotTime } from "@/lib/booking-format";
import { guidanceLines } from "@/lib/booking-guidance";
import { bookingStatus, statusLabels } from "@/lib/bookings";
import { getOwnBusiness, requireIdentity } from "@/lib/session";

export const metadata: Metadata = { title: "Professional workspace" };

export default async function Pro() {
  const business = await getOwnBusiness();
  if (!business) return <WorkspaceOverview business={null} />;

  const { client } = await requireIdentity();
  const publicLink = business.status === "published" && business.visibility !== "invite_only";
  const timezone = business.timezone;
  const now = new Date();
  const today = localDate(now, timezone);
  const [schedule, queue, manual, preparation] = await Promise.all([
    client.from("booking_requests")
      .select("id,status,service_name,bookings!inner(starts_at)")
      .eq("business_id", business.id)
      .in("status", ["confirmed", "in_progress", "completed"])
      .gte("bookings.starts_at", `${addDays(today, -1)}T00:00:00Z`)
      .lt("bookings.starts_at", `${addDays(today, 61)}T00:00:00Z`)
      .order("bookings(starts_at)", { ascending: true }).limit(150),
    client.from("booking_requests")
      .select("id,status,requested_start,service_name,request_expires_at,pending:booking_quotes!booking_requests_pending_quote_fk(starts_at,expires_at)")
      .eq("business_id", business.id)
      .in("status", ["requested", "awaiting_confirmation"])
      .order("created_at", { ascending: false }).limit(100),
    client.from("manual_appointments").select("id,service_name,starts_at,status")
      .eq("business_id", business.id).eq("status", "scheduled")
      .gte("starts_at", `${addDays(today,-1)}T00:00:00Z`)
      .lt("starts_at", `${addDays(today,61)}T00:00:00Z`).order("starts_at").limit(100),
    client.rpc("today_preparation", { wanted_business: business.id, local_day: today }),
  ]);
  const appointments = (schedule.data ?? []).flatMap(request => request.bookings ? [{
    href: `/pro/calendar/${request.id}`, service: request.service_name, starts: request.bookings.starts_at,
    status: statusLabels[request.status], tone: "confirmed" as const, confirmed: request.status === "confirmed",
  }] : []);
  const manualAppointments = (manual.data ?? []).map(item => ({
    href: `/pro/calendar/manual/${item.id}`, starts: item.starts_at,
    service: item.service_name, status: "Manual", tone: undefined, confirmed: true,
  }));
  const ordered = [...appointments, ...manualAppointments].sort((a, b) => Date.parse(a.starts) - Date.parse(b.starts));
  const rows = (items: (Omit<OverviewItem, "time"> & { starts: string })[], showDate = false): OverviewItem[] =>
    items.map(({ starts, ...item }) => ({
      ...item, time: slotTime(starts, timezone),
      date: showDate ? new Intl.DateTimeFormat("en-US", { timeZone: timezone, month: "short", day: "numeric" }).format(new Date(starts)) : undefined,
    }));
  const agenda = ordered.filter(item => localDate(item.starts, timezone) === today);
  const upcoming = ordered.filter(item => item.confirmed && localDate(item.starts, timezone) > today).slice(0, 5);
  const requests = (queue.data ?? []).flatMap(request => {
    const status = bookingStatus(request, request.pending, +now);
    if (status === "expired") return [];
    return [{
      href: `/pro/calendar/${request.id}`, service: request.service_name,
      starts: request.pending?.starts_at ?? request.requested_start, status: statusLabels[status],
      tone: status === "requested" ? "attention" as const : undefined,
    }];
  }).sort((a, b) => Number(!!b.tone) - Number(!!a.tone) || Date.parse(a.starts) - Date.parse(b.starts));

  return <WorkspaceOverview
    business={{
      name: business.name,
      greetingName: business.professional_name.trim().split(/\s+/)[0] || "stylist",
      location: [business.city, business.region].filter(Boolean).join(", "),
      date: new Intl.DateTimeFormat("en-US", { timeZone: timezone, dateStyle: "full" }).format(now),
      publicPath: publicLink ? `/book/${business.slug}` : undefined,
      needsSetup: business.status === "draft",
      privateBooking: business.status === "published" && business.visibility === "invite_only",
      canSchedule: business.status !== "suspended",
    }}
    today={{ items: rows(agenda), unavailable: !!(schedule.error || manual.error) }}
    upcoming={{ items: rows(upcoming, true), unavailable: !!(schedule.error || manual.error) }}
    requests={{ items: rows(requests.slice(0, 6), true), unavailable: !!queue.error }}
    preparation={{ items: rows((preparation.data ?? []).map(item => ({
      href: `/pro/calendar/${item.booking_id}`, service: item.service_name, starts: item.starts_at,
      details: guidanceLines(item.policy).join(" "),
    }))) }}
    finance={<Suspense fallback={<WorkspaceFinanceLoading />}>
      <WorkspaceFinances businessId={business.id} />
    </Suspense>}
  />;
}
