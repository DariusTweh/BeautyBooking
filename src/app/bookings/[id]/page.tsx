import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { Container } from "@/components/aveeya/Section";
import { CustomerPage } from "@/components/aveeya/CustomerPage";
import { BookingDetail } from "@/components/booking-detail";
import { getIdentity } from "@/lib/session";
import { reconcileSandboxCheckoutReturn } from "@/lib/stripe-sandbox/checkout-return";
import { rowId } from "@/lib/validation";

export const metadata: Metadata = { title: "Your appointment", robots: { index: false } };

export default async function CustomerBooking({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ sandbox?: string; date?: string }> }) {
  const { id } = await params;
  if (!rowId.safeParse(id).success) notFound();
  const { userId } = await getIdentity();
  if (!userId) redirect(`/sign-in?booking=${id}`);
  const search = await searchParams;
  const verifyingPayment = search.sandbox === "review";
  if (verifyingPayment) await reconcileSandboxCheckoutReturn(id,userId).catch(() => {
    // The signed webhook can still reconcile transient provider failures.
  });

  return <CustomerPage>
    <Container className="flex flex-col gap-6 pb-[72px] pt-8 md:pb-24 md:pt-12 lg:pb-[120px]">
      <BookingDetail id={id} professional={false} search={search} verifyingPayment={verifyingPayment} />
    </Container>
  </CustomerPage>;
}
