import { z } from "zod";

const reference = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,95}$/);
const timestamp = z.iso.datetime({ offset: true }).transform((value) => new Date(value).toISOString());
const cents = z.number().int().min(0).max(1_000_000_000);
const positive = cents.min(1);
const phase = z.enum(["deposit", "balance"]);
const reason = z.string().trim().min(1).max(500);
const party = { businessId: reference, customerId: reference };
const envelope = { id: reference, at: timestamp };
const allocation = { serviceCents: cents, protectionCents: cents };

export const pricingVersion = "simulation-us-usd-1";
export const protectionFeeCents = 299;
export const defaultDepositCents = 5000;
export const commissionBasisPoints = 1500;
export const commissionCapCents = 4000;

const quote = z.strictObject({
  ...party, bookingId: reference, quoteId: reference, currency: z.literal("USD"),
  laborCents: cents, materialsCents: cents, depositCents: cents.optional(),
  holdExpiresAt: timestamp, startsAt: timestamp, timelyCancellationUntil: timestamp.optional(), cancellationTerms: reason,
  retainReviewedLateDeposit: z.boolean().default(false),
  attribution: z.strictObject({
    channel: z.enum(["direct", "exact_name", "invite", "marketplace", "unknown"]),
    introductionId: reference.optional(), ambiguousOrDisputed: z.boolean().default(false),
  }),
});

export const eventSchema = z.discriminatedUnion("type", [
  z.strictObject({ ...envelope, type: z.literal("marketplace.introduction"), introductionId: reference, ...party }),
  z.strictObject({ ...envelope, type: z.literal("relationship.recorded"), ...party, source: z.enum(["existing", "imported", "prior_completion"]) }),
  z.strictObject({ ...envelope, type: z.literal("booking.opened"), quote }),
  z.strictObject({
    ...envelope, type: z.literal("booking.hold_closed"), bookingId: reference, cause: z.enum(["expired", "conflict"]),
  }),
  z.strictObject({ ...envelope, type: z.literal("booking.completed"), bookingId: reference }),
  z.strictObject({
    ...envelope, type: z.literal("booking.cancelled"), bookingId: reference, reason,
    cause: z.enum(["professional", "professional_no_show", "customer_timely", "customer_late", "customer_no_show", "declined", "completion_reverted"]),
    reviewed: z.boolean().default(false),
  }),
  z.strictObject({ ...envelope, type: z.literal("payment.intent"), bookingId: reference, intentId: reference, phase }),
  z.strictObject({ ...envelope, type: z.literal("payment.failed"), intentId: reference, reason }),
  z.strictObject({
    ...envelope, type: z.literal("payment.captured"), intentId: reference, chargeId: reference, amountCents: positive,
    serviceProcessingCents: cents, protectionProcessingCents: cents,
  }),
  z.strictObject({ ...envelope, type: z.literal("payment.settled"), chargeId: reference }),
  z.strictObject({
    ...envelope, type: z.literal("refund.requested"), chargeId: reference, refundId: reference, ...allocation, reason,
  }),
  z.strictObject({
    ...envelope, type: z.literal("refund.resolved"), refundId: reference, outcome: z.enum(["succeeded", "failed"]),
  }),
  z.strictObject({
    ...envelope, type: z.literal("dispute.opened"), chargeId: reference, disputeId: reference, ...allocation,
    feeCents: cents, reason,
  }),
  z.strictObject({
    ...envelope, type: z.literal("dispute.resolved"), disputeId: reference, outcome: z.enum(["won", "lost"]),
    returnedFeeCents: cents.default(0),
  }),
  z.strictObject({
    ...envelope, type: z.literal("transfer.reversed"), reversalId: reference, chargeId: reference, amountCents: positive, reason,
  }),
  z.strictObject({ ...envelope, type: z.literal("reserve.funded"), fundingId: reference, amountCents: positive, reason }),
  z.strictObject({
    ...envelope, type: z.literal("reserve.covered"), coverageId: reference, chargeId: reference, amountCents: positive, reason,
  }),
  z.strictObject({ ...envelope, type: z.literal("platform.instant_limit"), dailyLimitCents: cents }),
  z.strictObject({
    ...envelope, type: z.literal("seller.eligibility"), businessId: reference, destinationId: reference,
    currency: z.literal("USD"), verified: z.boolean(), supportedCountry: z.boolean(), restricted: z.boolean(), providerOnline: z.boolean(),
    standardDestination: z.boolean(), instantDestination: z.boolean(), standardAvailableCents: cents, instantAvailableCents: cents,
    earliestStandardAt: timestamp, instantAllowedAfter: timestamp, validUntil: timestamp,
    standardArrivalEstimate: timestamp.nullable(), instantArrivalEstimate: timestamp.nullable(),
    instantFeeBasisPoints: z.number().int().min(0).max(9999),
  }),
  z.strictObject({ ...envelope, type: z.literal("payout.standard_due"), businessId: reference, payoutId: reference }),
  z.strictObject({
    ...envelope, type: z.literal("payout.instant_quote"), businessId: reference, quoteId: reference, grossCents: positive,
  }),
  z.strictObject({
    ...envelope, type: z.literal("payout.instant_accept"), businessId: reference, quoteId: reference, payoutId: reference,
  }),
  z.strictObject({
    ...envelope, type: z.literal("payout.resolved"), payoutId: reference, outcome: z.enum(["paid", "failed"]),
    platformFeeCents: cents.default(0),
  }),
  z.strictObject({
    ...envelope, type: z.literal("payout.returned"), payoutId: reference, returnedGrossCents: positive,
    returnedPlatformFeeCents: cents.default(0),
  }),
]);

export type SimulationEvent = z.output<typeof eventSchema>;
export type EventOf<T extends SimulationEvent["type"]> = Extract<SimulationEvent, { type: T }>;
export type QuoteInput = EventOf<"booking.opened">["quote"];
export type Allocation = { serviceCents: number; protectionCents: number };

export function percentageCents(amountCents: number, basisPoints: number) {
  return Number((BigInt(amountCents) * BigInt(basisPoints) + 5000n) / 10000n);
}

export function centralDate(timestamp: string) {
  return new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Chicago", year: "numeric", month: "2-digit", day: "2-digit" })
    .format(new Date(timestamp));
}
