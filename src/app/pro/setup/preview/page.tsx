import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { BookingEntry, type BookingSearch } from "@/components/booking-entry";
import { getOwnBusiness } from "@/lib/session";

export const metadata: Metadata = { title: "Preview booking page", robots: { index: false } };

export default async function BookingPreview({ searchParams }: { searchParams: Promise<BookingSearch> }) {
  const business = await getOwnBusiness();
  if (!business || business.status !== "draft") redirect("/pro/setup");
  return <BookingEntry preview={business} slug={business.slug} search={await searchParams} />;
}
