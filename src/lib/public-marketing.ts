import type { Metadata } from "next";
import { bookingFeeExplanation } from "./booking-payment-copy";
import { editorialPhotos } from "./editorial-photography";
import { money } from "./format";

// Approved public pricing. Checkout and payout logic keep their own rules.
export const individualBookingFeeCents = 299;
export const individualBookingFee = money(individualBookingFeeCents);
export const stylistSignUp = "/sign-up?intent=stylist";
export const stylistSignIn = "/sign-in?intent=stylist";

export function marketingMetadata(title: string, description: string, photo = editorialPhotos.community): Metadata {
  const host = process.env.VERCEL_URL;
  const origin = process.env.NEXT_PUBLIC_APP_ORIGIN ?? (host ? `https://${host}` : "http://127.0.0.1:3000");
  const preview = process.env.F1_DEPLOYMENT_ENV !== "production" || process.env.VERCEL_ENV === "preview";
  return {
    metadataBase: new URL(origin),
    ...(preview ? { robots: { index: false } } : {}),
    title: { absolute: title },
    description,
    openGraph: {
      type: "website",
      siteName: "Favored",
      title,
      description,
      images: [{ url: photo.src, alt: photo.alt }],
    },
    twitter: { card: "summary_large_image", title, description, images: [{ url: photo.src, alt: photo.alt }] },
  };
}

const pricingAnswers = {
  monthly: "There is no mandatory monthly subscription. Customers pay a flat " + individualBookingFee + " individual booking fee, and standard payment processing costs may apply to professionals.",
  commission: "Favored takes 0% commission on clients you bring and on repeat clients. Standard processing costs still apply when applicable.",
  cancellation: "Open the appointment to review the cancellation and rescheduling terms and the options available for that booking. Use the support option there if a payment or refund needs review.",
  payout: "Eligible service funds are released to your connected payment account under the booking and payment terms. The Earnings page shows payment and payout status. Timing depends on account eligibility, processing and any holds. This preview uses test payments.",
  switching: "Yes. Set up your service menu and availability on Favored, then share your booking link with your existing clients. You can switch over at your own pace.",
};

export const homeFaq = [
  ["What does the booking fee pay for?", "Favored charges customers a flat " + individualBookingFee + " fee on individual bookings. " + bookingFeeExplanation],
  ["Is there a monthly subscription for professionals?", pricingAnswers.monthly],
  ["Do you take a commission from my existing clients?", pricingAnswers.commission],
  ["When is my appointment confirmed?", "For a request, your professional reviews the details and sends a quote. Accept it and pay any required deposit. Check your appointment page for confirmed status once the required steps are complete."],
  ["How are booking deposits handled?", "If your booking requires a deposit, review the amount, booking fee and remaining service balance before paying. The deposit is applied to the service price."],
  ["What happens if an appointment is cancelled?", pricingAnswers.cancellation],
  ["How are professionals paid?", pricingAnswers.payout],
  ["Can I use Favored if I already have a booking system?", pricingAnswers.switching],
] as const;

export const professionalFaq = [
  ["What does Favored cost?", pricingAnswers.monthly],
  ["Can I bring my existing customers?", pricingAnswers.switching],
  ["Do you charge commission on my own clients?", pricingAnswers.commission],
  ["Who pays the booking fee?", "The customer pays the flat " + individualBookingFee + " individual booking fee. It is separate from your service price and is shown in the payment breakdown."],
  ["How do I receive deposits and remaining balances?", "Where payments are enabled for your account, a customer can pay a required deposit from their appointment. Any remaining service balance and payment instructions are shown on the appointment when available."],
  ["How do payouts work?", pricingAnswers.payout],
  ["Can I control my availability?", "Yes. Set recurring hours and add exceptions in your workspace. You can review requests and offer an alternate time."],
  ["Can I set my service prices?", "Yes. Set your listed services, prices and durations. For custom work, send a quote with the agreed price and terms."],
  ["What happens if a customer cancels?", pricingAnswers.cancellation],
  ["Can I continue using my social media accounts?", "Yes. Share your Favored booking link in your Instagram bio, send it in a WhatsApp message, or put it wherever clients already contact you."],
] as const;
