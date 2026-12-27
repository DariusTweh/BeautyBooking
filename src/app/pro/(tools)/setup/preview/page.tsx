import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { BookingPreview, type BookingSearch } from "@/components/favored/booking-preview";
import { getOwnBusiness } from "@/lib/session";

export const metadata: Metadata = { title: "Preview booking page", robots: { index: false } };

export default async function PreviewPage({ searchParams }: { searchParams: Promise<BookingSearch> }) {
  const business = await getOwnBusiness();
  const isInviteOnly = business?.status === "published" && business.visibility === "invite_only";
  if (!business || (business.status !== "draft" && !isInviteOnly)) redirect("/pro/setup");
  return <BookingPreview profile={business} search={await searchParams} />;
}
