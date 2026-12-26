import Link from "next/link";
import { statusLabels } from "@/lib/bookings";
import { bookingTime } from "@/lib/booking-format";
import { duration, money } from "@/lib/format";
import type { StylistBooking, StylistPayments } from "@/lib/stylist-bookings";
import { WorkspaceIcon } from "./icon";

export function BookingBadge({ status }: { status: StylistBooking["status"] }) {
  return <span className="ws-badge" data-status={status}>{statusLabels[status]}</span>;
}

export function BookingList({ entries, timezone, payments, showDate = false }: {
  entries: StylistBooking[]; timezone: string; payments?: StylistPayments; showDate?: boolean;
}) {
  const time = new Intl.DateTimeFormat("en-US", { timeZone: timezone, hour: "numeric", minute: "2-digit" });
  return <ul className="unlisted ws-bookings">
    {entries.map(entry => {
      const { request, client, start, ends, alternate, status, minutes, amount } = entry;
      const payment = payments?.get(request.id);
      return <li key={request.id}>
        <Link className="ws-booking" href={`/pro/appointments/${request.id}`}>
          <span className="ws-booking-time">
            <time dateTime={start}>{showDate ? bookingTime(start, timezone) : time.format(new Date(start))}</time>
            <small>to {time.format(new Date(ends))}</small>
          </span>
          <span className="ws-booking-service"><strong>{request.service_name}</strong><small>{client} · {duration(minutes)} · {money(amount)}</small></span>
          <span className="ws-booking-status"><BookingBadge status={status} />
            {alternate && <small>Alternate time offered</small>}
            {payment?.service != null && <small>{payment.label}</small>}
            {payments === null && <small>Payment status unavailable</small>}
          </span>
          <WorkspaceIcon name="chevron" />
        </Link>
      </li>;
    })}
  </ul>;
}
