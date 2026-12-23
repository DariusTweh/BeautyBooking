import type { Metadata } from "next";
import { BookingEntry, type BookingSearch } from "@/components/booking-entry";

export const metadata: Metadata = { title: "Private booking", robots: { index: false, follow: false } };

export default async function PrivateBookingPage({ params, searchParams }: {
  params: Promise<{ slug: string }>; searchParams: Promise<BookingSearch>;
}) {
  return <BookingEntry slug={(await params).slug} search={await searchParams} privateLink />;
}
