import type { Metadata } from "next";
import { Container } from "@/components/customer/sections";
import { BookingDetail } from "@/components/booking-detail";

export const metadata: Metadata = { title: "Your appointment", robots: { index: false } };

export default async function CustomerBooking({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ sandbox?: string }> }) {
  return <Container className="page-space stack"><BookingDetail id={(await params).id} professional={false} verifyingPayment={(await searchParams).sandbox === "review"} /></Container>;
}
