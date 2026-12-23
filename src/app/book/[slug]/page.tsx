import type { Metadata } from "next";
import { BookingEntry, type BookingSearch } from "@/components/booking-entry";

export const metadata: Metadata = { title: "Booking page", robots: { index: false } };

export default async function BookingPage({ params, searchParams }: {
  params: Promise<{ slug: string }>; searchParams: Promise<BookingSearch>;
}) {
  return <BookingEntry slug={(await params).slug} search={await searchParams} />;
}
