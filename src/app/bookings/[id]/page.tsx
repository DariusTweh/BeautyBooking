import type { Metadata } from "next";
import { Container } from "@/components/aveeya/Section";
import { CustomerPage } from "@/components/aveeya/CustomerPage";
import { BookingDetail } from "@/components/booking-detail";

export const metadata: Metadata = { title: "Your appointment", robots: { index: false } };

export default async function CustomerBooking({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ sandbox?: string }> }) {
  return <CustomerPage>
    <Container className="flex flex-col gap-6 pb-[72px] pt-8 md:pb-24 md:pt-12 lg:pb-[120px]">
      <BookingDetail id={(await params).id} professional={false} verifyingPayment={(await searchParams).sandbox === "review"} />
    </Container>
  </CustomerPage>;
}
