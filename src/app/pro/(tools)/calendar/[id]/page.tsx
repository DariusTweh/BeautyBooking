import type { Metadata } from "next";
import { BookingDetail } from "@/components/booking-detail";

export const metadata: Metadata = { title: "Manage appointment", robots: { index: false } };

export default async function ProBooking({ params, searchParams }: {
  params: Promise<{ id: string }>; searchParams: Promise<{ date?: string; duration?: string; addon?: string }>;
}) {
  return <BookingDetail id={(await params).id} professional search={await searchParams} />;
}
