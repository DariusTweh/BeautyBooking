import type { Metadata } from "next";
import { BookingDetail } from "@/components/booking-detail";

export const metadata: Metadata = { title: "Manage appointment", robots: { index: false } };

export default async function Appointment({ params, searchParams }: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ date?: string; duration?: string; addon?: string }>;
}) {
  return <div className="fv-workflow"><BookingDetail id={(await params).id} professional search={await searchParams} /></div>;
}
