const t = (hour, minute = "00") => `2027-01-02T${hour}:${minute}:00Z`;

const account = {
  type: "seller.eligibility", businessId: "demo-studio", destinationId: "sim-destination",
  currency: "USD", verified: true, supportedCountry: true, restricted: false, providerOnline: true,
  standardDestination: true, instantDestination: true, earliestStandardAt: t("13","04"),
  instantAllowedAfter: t("13"), validUntil: t("15"), standardArrivalEstimate: "2027-01-05T22:00:00Z",
  instantArrivalEstimate: t("14","32"), instantFeeBasisPoints: 100,
};

export const exampleEvents = [
  { id: "introduction", at: t("09"), type: "marketplace.introduction", introductionId: "intro-1", businessId: "demo-studio", customerId: "demo-customer" },
  { id: "open", at: t("09","01"), type: "booking.opened", quote: {
    bookingId: "demo-booking", quoteId: "demo-quote", businessId: "demo-studio", customerId: "demo-customer",
    currency: "USD", laborCents: 20000, materialsCents: 0, holdExpiresAt: t("09","16"), startsAt: t("12"),
    cancellationTerms: "Simulation terms. Reviewed timely cancellations refund the deposit and protection fee.",
    attribution: { channel: "marketplace", introductionId: "intro-1" },
  } },
  { id: "deposit-intent", at: t("09","02"), type: "payment.intent", bookingId: "demo-booking", intentId: "deposit", phase: "deposit" },
  { id: "deposit-capture", at: t("09","03"), type: "payment.captured", intentId: "deposit", chargeId: "deposit-charge",
    amountCents: 5299, serviceProcessingCents: 175, protectionProcessingCents: 9 },
  { id: "deposit-settles", at: t("11"), type: "payment.settled", chargeId: "deposit-charge" },
  { id: "completed", at: t("13"), type: "booking.completed", bookingId: "demo-booking" },
  { id: "balance-intent", at: t("13","01"), type: "payment.intent", bookingId: "demo-booking", intentId: "balance", phase: "balance" },
  { id: "balance-capture", at: t("13","02"), type: "payment.captured", intentId: "balance", chargeId: "balance-charge",
    amountCents: 15000, serviceProcessingCents: 465, protectionProcessingCents: 0 },
  { ...account, id: "provider-early", at: t("13","03"), standardAvailableCents: 1825, instantAvailableCents: 1825 },
  { id: "standard-schedule", at: t("13","04"), type: "payout.standard_due", businessId: "demo-studio", payoutId: "standard-001" },
  { id: "standard-paid", at: t("13","05"), type: "payout.resolved", payoutId: "standard-001", outcome: "paid", platformFeeCents: 30 },
  { id: "balance-settles", at: t("14"), type: "payment.settled", chargeId: "balance-charge" },
  { id: "platform-limit", at: t("14"), type: "platform.instant_limit", dailyLimitCents: 50000 },
  { ...account, id: "provider-later", at: t("14","01"), standardAvailableCents: 14535, instantAvailableCents: 14535,
    earliestStandardAt: "2027-01-03T14:00:00Z" },
  { id: "instant-disclosed", at: t("14","02"), type: "payout.instant_quote", businessId: "demo-studio", quoteId: "cashout-quote", grossCents: 10000 },
  { id: "instant-approved", at: t("14","03"), type: "payout.instant_accept", businessId: "demo-studio", quoteId: "cashout-quote", payoutId: "instant-001" },
  { id: "instant-paid", at: t("14","04"), type: "payout.resolved", payoutId: "instant-001", outcome: "paid" },
];
