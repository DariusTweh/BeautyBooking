import type { Metadata } from "next";
import { BookingDetail } from "@/components/booking-detail";

export const metadata: Metadata = { title: "Your appointment", robots: { index: false } };

export default async function CustomerBooking({ params }: { params: Promise<{ id: string }> }) {
  return <div className="wrap narrow page-space stack"><BookingDetail id={(await params).id} professional={false} /></div>;
}
