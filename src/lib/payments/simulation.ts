import { Journal, leg } from "./journal.ts";
import {
  centralDate, commissionBasisPoints, commissionCapCents, defaultDepositCents, eventSchema,
  percentageCents, pricingVersion, protectionFeeCents,
  type Allocation, type EventOf, type QuoteInput, type SimulationEvent,
} from "./model.ts";

type Booking = {
  quote: QuoteInput & { depositCents: number; timelyCancellationUntil: string };
  pricingVersion: string;
  protectionFeeCents: number;
  remainingBalanceCents: number;
  status: "held" | "confirmed" | "completed" | "cancelled" | "expired" | "conflict";
  chargeIds: string[];
  marketplaceEligible: boolean;
  retainDeposit: boolean;
  commissionAssessedCents: number;
  commissionCollectedCents: number;
};

type IntentEvent = EventOf<"payment.intent">;
type Intent = Pick<IntentEvent, "bookingId" | "phase"> & {
  amountCents: number;
  serviceCents: number;
  protectionCents: number;
  state: "pending" | "failed" | "captured";
};

type Charge = {
  event: EventOf<"payment.captured">;
  bookingId: string;
  phase: Intent["phase"];
  settled: boolean;
  quarantine: "late_or_conflicted" | "duplicate_capture" | "closed_booking" | null;
  serviceRemainingCents: number;
  protectionRemainingCents: number;
  serviceHeldCents: number;
  protectionEarned: boolean;
  processingRecoveredCents: number;
  commissionCents: number;
  sellerAvailableCents: number;
  sellerInTransitCents: number;
  sellerPaidCents: number;
  serviceLossCents: number;
  reversedTransferCents: number;
};

type Refund = EventOf<"refund.requested"> & { status: "pending" | "succeeded" | "failed" };
type Dispute = EventOf<"dispute.opened"> & { status: "open" | "won" | "lost"; returnedFeeCents?: number };
type Eligibility = EventOf<"seller.eligibility">;
type PayoutQuote = {
  id: string; businessId: string; snapshotId: string; destinationId: string;
  grossCents: number; feeCents: number; netCents: number; expiresAt: string;
  arrivalEstimate: string | null; acceptedBy?: string;
};
type Payout = {
  id: string; businessId: string; method: "standard" | "instant"; status: "initiated" | "paid" | "failed" | "returned";
  grossCents: number; feeCents: number; netCents: number; platformFeeCents: number;
  day: string; eligibilityId: string; destinationId: string; arrivalEstimate: string | null; quoteId?: string;
  allocations: { chargeId: string; cents: number }[];
};

type Outcome = { status: "applied" | "duplicate" | "deferred" | "rejected"; reason?: string };
const applied: Outcome = { status: "applied" };
const duplicate: Outcome = { status: "duplicate" };
const getPair = ({ businessId, customerId }: Pick<QuoteInput, "businessId" | "customerId">) => `${businessId}/${customerId}`;
const literal = (event: SimulationEvent) => JSON.stringify(event);
const semantics = <T extends { id: string; at: string }>(event: T) => {
  const fields = { ...event };
  return JSON.stringify({ ...fields, id: undefined, at: undefined });
};

class Decision extends Error {
  status: "deferred" | "rejected";

  constructor(status: Decision["status"], message: string) {
    super(message);
    this.status = status;
  }
}

function requireCondition(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Decision("rejected", message);
}

function dependency<T>(value: T | undefined, name: string): T {
  if (value === undefined) throw new Decision("deferred", `Waiting for ${name}.`);
  return value;
}

export type CommissionPlacement = "earliest_settled" | "final_balance";

class Simulation {
  private placement: CommissionPlacement;

  constructor(placement: CommissionPlacement) {
    this.placement = placement;
  }

  journal = new Journal();
  bookings = new Map<string, Booking>();
  intents = new Map<string, Intent>();
  charges = new Map<string, Charge>();
  refunds = new Map<string, Refund>();
  disputes = new Map<string, Dispute>();
  payouts = new Map<string, Payout>();
  cashoutQuotes = new Map<string, PayoutQuote>();
  eligibility = new Map<string, Eligibility>();
  relationships = new Set<string>();
  introductions = new Map<string, string>();
  assessments = new Map<string, string>();
  monetaryOperations = new Map<string, string>();
  dailyInstantLimit = 0;

  private booking(id: string) {
    return dependency(this.bookings.get(id), "the frozen quote");
  }

  private charge(id: string) {
    return dependency(this.charges.get(id), "the captured charge");
  }

  private accountFor(charge: Charge) {
    return charge.settled ? "platform_available" : "platform_pending";
  }

  private underReview(booking: Booking) {
    return Array.from(this.disputes.values()).some((dispute) =>
      dispute.status === "open" && booking.chargeIds.includes(dispute.chargeId));
  }

  private platformOperation(key: string, event: SimulationEvent) {
    const previous = this.monetaryOperations.get(key);
    if (previous === undefined) return false;
    requireCondition(previous === semantics(event), "The existing operation has different details.");
    return true;
  }

  private open(event: EventOf<"booking.opened">) {
    const source = event.quote;
    const total = source.laborCents + source.materialsCents;
    const depositCents = source.depositCents ?? Math.min(defaultDepositCents, total);
    const timelyCancellationUntil = source.timelyCancellationUntil ?? source.startsAt;
    const quote = { ...source, depositCents, timelyCancellationUntil };
    const existing = this.bookings.get(quote.bookingId);
    if (existing) {
      requireCondition(JSON.stringify(existing.quote) === JSON.stringify(quote), "This booking already has a frozen payment quote.");
      return duplicate;
    }
    requireCondition(quote.holdExpiresAt > event.at && quote.holdExpiresAt <= quote.startsAt &&
      timelyCancellationUntil <= quote.startsAt, "The hold or cancellation cutoff is outside the quote's valid window.");
    requireCondition(depositCents <= total, "The deposit exceeds the service total.");
    const key = getPair(quote);
    const introduction = quote.attribution.introductionId;
    const marketplaceEligible = quote.attribution.channel === "marketplace" && !quote.attribution.ambiguousOrDisputed &&
      introduction !== undefined && this.introductions.get(introduction) === key && !this.relationships.has(key);
    this.bookings.set(quote.bookingId, {
      quote, pricingVersion, protectionFeeCents, remainingBalanceCents: total - depositCents, status: "held",
      chargeIds: [], marketplaceEligible, retainDeposit: false, commissionAssessedCents: 0, commissionCollectedCents: 0,
    });
    return applied;
  }

  private startPayment(event: IntentEvent, now: string) {
    const existing = this.intents.get(event.intentId);
    if (existing) {
      requireCondition(existing.bookingId === event.bookingId && existing.phase === event.phase, "This intent already identifies a different payment.");
      return duplicate;
    }
    const booking = this.booking(event.bookingId);
    const isDeposit = event.phase === "deposit";
    requireCondition(isDeposit ? booking.status === "held" && now < booking.quote.holdExpiresAt
      : booking.status === "completed", "The booking cannot start this payment.");
    requireCondition(!Array.from(this.intents.values()).some((intent) =>
      intent.bookingId === event.bookingId && intent.phase === event.phase && intent.state !== "failed"),
    "There is already an active or captured intent for this installment.");
    const serviceCents = isDeposit ? booking.quote.depositCents : booking.remainingBalanceCents;
    const protectionCents = isDeposit ? booking.protectionFeeCents : 0;
    requireCondition(serviceCents + protectionCents > 0, "There is no amount to collect for this installment.");
    this.intents.set(event.intentId, {
      bookingId: event.bookingId, phase: event.phase, amountCents: serviceCents + protectionCents,
      serviceCents, protectionCents, state: "pending",
    });
    return applied;
  }

  private capture(event: EventOf<"payment.captured">, now: string) {
    const previous = this.charges.get(event.chargeId);
    if (previous) {
      requireCondition(semantics(previous.event) === semantics(event), "The charge ID already has different capture details.");
      return duplicate;
    }
    const intent = dependency(this.intents.get(event.intentId), "the payment intent");
    const booking = this.booking(intent.bookingId);
    requireCondition(event.amountCents === intent.amountCents, "Captured cents do not match the frozen installment.");
    requireCondition(event.serviceProcessingCents <= intent.serviceCents &&
      event.protectionProcessingCents <= intent.protectionCents, "Processing cost allocation exceeds the corresponding captured amount.");

    let quarantine: Charge["quarantine"] = null;
    const isDeposit = intent.phase === "deposit";
    if (intent.state !== "pending") quarantine = "duplicate_capture";
    else if (isDeposit && (now >= booking.quote.holdExpiresAt || booking.status === "conflict" || booking.status === "expired")) {
      quarantine = "late_or_conflicted";
      if (booking.status === "held") booking.status = "expired";
    } else if (isDeposit ? booking.status !== "held" : booking.status !== "completed") quarantine = "closed_booking";

    intent.state = "captured";
    if (isDeposit && !quarantine) booking.status = "confirmed";
    const charge: Charge = {
      event, bookingId: intent.bookingId, phase: intent.phase, settled: false, quarantine,
      serviceRemainingCents: intent.serviceCents, protectionRemainingCents: intent.protectionCents,
      serviceHeldCents: intent.serviceCents, protectionEarned: false, processingRecoveredCents: 0,
      commissionCents: 0, sellerAvailableCents: 0, sellerInTransitCents: 0, sellerPaidCents: 0,
      serviceLossCents: 0, reversedTransferCents: 0,
    };
    this.charges.set(event.chargeId, charge);
    booking.chargeIds.push(event.chargeId);
    const costs = event.serviceProcessingCents + event.protectionProcessingCents;
    this.journal.post(event.id, now, quarantine ? "capture_for_reconciliation" : "charge_capture", event.chargeId, [
      leg("platform_pending", event.chargeId, event.amountCents - costs),
      leg("processing_cost", event.chargeId, costs),
      leg("service_held", event.chargeId, -intent.serviceCents),
      leg("protection_held", event.chargeId, -intent.protectionCents),
    ]);
    return applied;
  }

  private complete(event: EventOf<"booking.completed">, now: string) {
    const booking = this.booking(event.bookingId);
    if (booking.status === "completed") return duplicate;
    requireCondition(booking.status === "confirmed" && now >= booking.quote.startsAt, "The appointment must be confirmed and have started.");
    const key = getPair(booking.quote);
    if (booking.marketplaceEligible && !this.relationships.has(key) && !this.assessments.has(key)) {
      booking.commissionAssessedCents = Math.min(commissionCapCents, percentageCents(booking.quote.laborCents, commissionBasisPoints));
      if (booking.commissionAssessedCents) this.assessments.set(key, event.bookingId);
    }
    this.relationships.add(key);
    booking.status = "completed";
    return applied;
  }

  private cancel(event: EventOf<"booking.cancelled">, now: string) {
    const booking = this.booking(event.bookingId);
    const key = `cancel/${event.bookingId}`;
    if (this.platformOperation(key, event)) return duplicate;
    if (event.cause === "completion_reverted") {
      requireCondition(booking.status === "completed" && event.reviewed, "Reverting completion requires an explicit review.");
    } else {
      requireCondition(booking.status === "held" || booking.status === "confirmed", "This booking cannot be cancelled.");
      if (event.cause === "declined") requireCondition(booking.status === "held", "Only a held request can be declined.");
      if (event.cause === "customer_timely") {
        requireCondition(now <= booking.quote.timelyCancellationUntil, "The accepted cancellation window has passed.");
      }
      if (event.cause === "customer_late") {
        requireCondition(now > booking.quote.timelyCancellationUntil, "The timely cancellation window is still open.");
      }
      if (event.cause.endsWith("no_show")) {
        requireCondition(event.reviewed && now >= booking.quote.startsAt, "A no-show must be reviewed after the appointment starts.");
      }
    }
    booking.status = "cancelled";
    booking.retainDeposit = event.reviewed && booking.quote.retainReviewedLateDeposit &&
      (event.cause === "customer_late" || event.cause === "customer_no_show");
    booking.commissionAssessedCents = 0;
    booking.commissionCollectedCents = 0;
    this.monetaryOperations.set(key, semantics(event));

    for (const chargeId of booking.chargeIds) {
      const charge = this.charge(chargeId);
      if (!charge.commissionCents) continue;
      const restored = Math.min(charge.commissionCents, charge.serviceRemainingCents - charge.serviceHeldCents);
      this.journal.post(event.id, now, "commission_reversal", chargeId, [
        leg("commission_revenue", chargeId, charge.commissionCents),
        leg("service_held", chargeId, -restored),
        leg("platform_service_loss", chargeId, restored - charge.commissionCents),
      ]);
      charge.serviceHeldCents += restored;
      charge.commissionCents = 0;
    }
    return applied;
  }

  private release(event: SimulationEvent, now: string) {
    for (const [chargeId, charge] of this.charges) {
      const booking = this.booking(charge.bookingId);
      const completed = booking.status === "completed";
      const retained = booking.retainDeposit && charge.phase === "deposit";
      if (charge.quarantine || (!completed && !retained) || this.underReview(booking)) continue;
      if (completed && !charge.protectionEarned && charge.protectionRemainingCents) {
        const fee = charge.protectionRemainingCents;
        this.journal.post(event.id, now, "protection_earned", chargeId, [
          leg("protection_held", chargeId, fee), leg("protection_revenue", chargeId, -fee),
        ]);
        charge.protectionEarned = true;
      }
      if (!charge.settled || !charge.serviceHeldCents ||
          Array.from(this.refunds.values()).some((refund) => refund.chargeId === chargeId && refund.status === "pending")) continue;

      const recovered = Math.min(charge.serviceHeldCents, charge.event.serviceProcessingCents - charge.processingRecoveredCents);
      const eligibleInstallment = this.placement === "earliest_settled" || charge.phase === "balance";
      const commission = completed && eligibleInstallment ? Math.min(charge.serviceHeldCents - recovered,
        booking.commissionAssessedCents - booking.commissionCollectedCents) : 0;
      const seller = charge.serviceHeldCents - recovered - commission;
      if (seller > Math.max(0, this.journal.balance("platform_available", chargeId))) continue;
      this.journal.post(event.id, now, "settled_service_release", chargeId, [
        leg("service_held", chargeId, charge.serviceHeldCents), leg("processing_recovery", chargeId, -recovered),
        leg("commission_revenue", chargeId, -commission), leg("seller_payable", chargeId, -seller),
        leg("platform_available", chargeId, -seller), leg("connected_available", chargeId, seller),
      ]);
      booking.commissionCollectedCents += commission;
      charge.commissionCents += commission;
      charge.processingRecoveredCents += recovered;
      charge.sellerAvailableCents += seller;
      charge.serviceHeldCents = 0;
    }
  }

  private reserved(chargeId: string) {
    const reserved: Allocation = { serviceCents: 0, protectionCents: 0 };
    const deductions = [
      ...Array.from(this.refunds.values()).filter((refund) => refund.status === "pending"),
      ...Array.from(this.disputes.values()).filter((dispute) => dispute.status === "open"),
    ];
    for (const deduction of deductions) {
      if (deduction.chargeId !== chargeId) continue;
      reserved.serviceCents += deduction.serviceCents;
      reserved.protectionCents += deduction.protectionCents;
    }
    return reserved;
  }

  private checkDeduction(chargeId: string, allocation: Allocation) {
    const charge = this.charge(chargeId);
    const reserved = this.reserved(chargeId);
    requireCondition(allocation.serviceCents + allocation.protectionCents > 0 &&
      allocation.serviceCents <= charge.serviceRemainingCents - reserved.serviceCents &&
      allocation.protectionCents <= charge.protectionRemainingCents - reserved.protectionCents,
    "The requested allocation exceeds unreserved captured funds.");
  }

  private recordLoss(event: SimulationEvent, now: string, chargeId: string, allocation: Allocation, isDispute: boolean) {
    const charge = this.charge(chargeId);
    const held = Math.min(charge.serviceHeldCents, allocation.serviceCents);
    const loss = allocation.serviceCents - held;
    const total = allocation.serviceCents + allocation.protectionCents;
    this.journal.post(event.id, now, isDispute ? "chargeback_loss" : "refund_success", chargeId, [
      leg("service_held", chargeId, held), leg("platform_service_loss", chargeId, loss),
      leg(charge.protectionEarned ? "protection_revenue" : "protection_held", chargeId, allocation.protectionCents),
      leg(isDispute ? "disputed_principal" : this.accountFor(charge), chargeId, -total),
    ]);
    charge.serviceRemainingCents -= allocation.serviceCents;
    charge.protectionRemainingCents -= allocation.protectionCents;
    charge.serviceHeldCents -= held;
    charge.serviceLossCents += loss;
  }

  private refund(event: EventOf<"refund.requested">) {
    const existing = this.refunds.get(event.refundId);
    if (existing) {
      requireCondition(semantics(existing) === semantics({ ...event, status: existing.status }), "This refund already has a different allocation.");
      return duplicate;
    }
    this.checkDeduction(event.chargeId, event);
    this.refunds.set(event.refundId, { ...event, status: "pending" });
    return applied;
  }

  private refundResolution(event: EventOf<"refund.resolved">, now: string) {
    const refund = dependency(this.refunds.get(event.refundId), "the requested refund");
    if (refund.status === event.outcome) return duplicate;
    requireCondition(refund.status === "pending", "This refund attempt already has a terminal result. Use a new ID to retry a failure.");
    if (event.outcome === "succeeded") this.recordLoss(event, now, refund.chargeId, refund, false);
    refund.status = event.outcome;
    return applied;
  }

  private dispute(event: EventOf<"dispute.opened">, now: string) {
    const existing = this.disputes.get(event.disputeId);
    if (existing) {
      requireCondition(semantics(existing) === semantics({ ...event, status: existing.status, returnedFeeCents: existing.returnedFeeCents }), "This dispute ID already has a different allocation.");
      return duplicate;
    }
    this.checkDeduction(event.chargeId, event);
    const principal = event.serviceCents + event.protectionCents;
    this.journal.post(event.id, now, "chargeback_debit", event.chargeId, [
      leg("disputed_principal", event.chargeId, principal), leg("dispute_cost", event.chargeId, event.feeCents),
      leg("platform_available", event.chargeId, -(principal + event.feeCents)),
    ]);
    this.disputes.set(event.disputeId, { ...event, status: "open" });
    return applied;
  }

  private disputeResolution(event: EventOf<"dispute.resolved">, now: string) {
    const dispute = dependency(this.disputes.get(event.disputeId), "the opened dispute");
    if (dispute.status === event.outcome) {
      requireCondition(dispute.returnedFeeCents === event.returnedFeeCents, "The dispute fee recovery differs from the recorded result.");
      return duplicate;
    }
    requireCondition(dispute.status === "open" && event.returnedFeeCents <= dispute.feeCents, "The dispute result or fee recovery is invalid.");
    const chargeId = dispute.chargeId;
    if (event.outcome === "lost") this.recordLoss(event, now, chargeId, dispute, true);
    const returnedPrincipal = event.outcome === "won" ? dispute.serviceCents + dispute.protectionCents : 0;
    this.journal.post(event.id, now, "chargeback_recovery", chargeId, [
      leg("platform_available", chargeId, returnedPrincipal + event.returnedFeeCents),
      leg("disputed_principal", chargeId, -returnedPrincipal), leg("dispute_cost", chargeId, -event.returnedFeeCents),
    ]);
    dispute.status = event.outcome;
    dispute.returnedFeeCents = event.returnedFeeCents;
    return applied;
  }

  private lots(businessId: string) {
    return Array.from(this.charges.entries()).filter(([, charge]) => {
      const booking = this.booking(charge.bookingId);
      return booking.quote.businessId === businessId && charge.sellerAvailableCents > 0 && !this.underReview(booking);
    });
  }

  private payoutCapacity(businessId: string, method: Payout["method"], now: string) {
    const provider = dependency(this.eligibility.get(businessId), "a provider eligibility snapshot");
    requireCondition(provider.verified && provider.supportedCountry && !provider.restricted && provider.providerOnline &&
      provider.validUntil > now, "The connected account is ineligible, restricted, offline, or has stale eligibility.");
    const standard = method === "standard";
    requireCondition(standard ? provider.standardDestination && provider.earliestStandardAt <= now
      : provider.instantDestination && provider.instantAllowedAfter <= now,
    "The destination or first-payout timing is ineligible for this payout method.");
    const lots = this.lots(businessId);
    const available = lots.reduce((sum, [, charge]) => sum + charge.sellerAvailableCents, 0);
    const payouts = Array.from(this.payouts.values()).filter((payout) => payout.status !== "failed");
    const availableInSnapshot = (standard ? provider.standardAvailableCents : provider.instantAvailableCents) -
      payouts.filter((payout) => payout.businessId === businessId && payout.eligibilityId === provider.id)
        .reduce((sum, payout) => sum + payout.grossCents, 0);
    const day = centralDate(now);
    const usedToday = payouts.filter((payout) => payout.method === "instant" && payout.day === day)
      .reduce((sum, payout) => sum + payout.grossCents, 0);
    const cap = standard ? Infinity : this.dailyInstantLimit - usedToday;
    return { provider, lots, day, available: Math.max(0, Math.min(available, availableInSnapshot, cap)) };
  }

  private startPayout(event: EventOf<"payout.standard_due"> | EventOf<"payout.instant_accept">, now: string) {
    const instant = event.type === "payout.instant_accept";
    const existing = this.payouts.get(event.payoutId);
    if (existing) {
      requireCondition(existing.businessId === event.businessId &&
        (instant ? existing.quoteId === event.quoteId : existing.method === "standard"), "This payout ID already identifies another operation.");
      return duplicate;
    }
    const method = instant ? "instant" : "standard";
    const quote = instant ? this.cashoutQuotes.get(event.quoteId) : undefined;
    requireCondition(!instant || quote, "A cashout estimate must be disclosed before it can be accepted.");
    if (quote) {
      requireCondition(quote.businessId === event.businessId && !quote.acceptedBy && quote.expiresAt > now,
        "The cashout quote belongs to a different account, was already accepted, or expired.");
    }
    const capacity = this.payoutCapacity(event.businessId, method, now);
    const gross = quote?.grossCents ?? capacity.available;
    requireCondition(gross > 0 && gross <= capacity.available, "The requested funds are unavailable for payout.");
    if (quote) requireCondition(quote.snapshotId === capacity.provider.id, "Eligibility or pricing changed. Request a fresh cashout quote.");
    const fee = quote?.feeCents ?? 0;
    const allocation: Payout["allocations"] = [];
    let remaining = gross;
    for (const [chargeId, charge] of capacity.lots) {
      if (!remaining) break;
      const amount = Math.min(remaining, charge.sellerAvailableCents);
      remaining -= amount;
      charge.sellerAvailableCents -= amount;
      charge.sellerInTransitCents += amount;
      allocation.push({ chargeId, cents: amount });
      this.journal.post(event.id, now, "payout_initiated", event.payoutId, [
        leg("connected_available", chargeId, -amount), leg("connected_in_transit", chargeId, amount),
        leg("seller_payable", chargeId, amount), leg("seller_payout_pending", chargeId, -amount),
      ]);
    }
    this.payouts.set(event.payoutId, {
      id: event.payoutId, businessId: event.businessId, method, status: "initiated", quoteId: quote?.id,
      grossCents: gross, feeCents: fee, netCents: gross - fee, platformFeeCents: 0, day: capacity.day,
      eligibilityId: capacity.provider.id, destinationId: capacity.provider.destinationId,
      arrivalEstimate: quote ? quote.arrivalEstimate : capacity.provider.standardArrivalEstimate, allocations: allocation,
    });
    if (quote) quote.acceptedBy = event.payoutId;
    return applied;
  }

  private quotePayout(event: EventOf<"payout.instant_quote">, now: string) {
    const existing = this.cashoutQuotes.get(event.quoteId);
    if (existing) {
      requireCondition(existing.businessId === event.businessId && existing.grossCents === event.grossCents,
        "This cashout quote ID already has a different amount or account.");
      return duplicate;
    }
    const { available, provider } = this.payoutCapacity(event.businessId, "instant", now);
    requireCondition(event.grossCents <= available, "The instant balance or daily volume limit is insufficient.");
    const feeCents = percentageCents(event.grossCents, provider.instantFeeBasisPoints);
    requireCondition(feeCents < event.grossCents, "The payout must have a positive net amount.");
    const expiresAt = new Date(Math.min(Date.parse(now) + 300000, Date.parse(provider.validUntil))).toISOString();
    this.cashoutQuotes.set(event.quoteId, {
      id: event.quoteId, businessId: event.businessId, snapshotId: provider.id, destinationId: provider.destinationId,
      grossCents: event.grossCents, feeCents, netCents: event.grossCents - feeCents, expiresAt,
      arrivalEstimate: provider.instantArrivalEstimate,
    });
    return applied;
  }

  private resolvePayout(event: EventOf<"payout.resolved">, now: string) {
    const payout = dependency(this.payouts.get(event.payoutId), "the initiated payout");
    if (payout.status === event.outcome) {
      requireCondition(payout.platformFeeCents === event.platformFeeCents, "The payout fee differs from its terminal result.");
      return duplicate;
    }
    requireCondition(payout.status === "initiated", "The payout already has a different terminal result.");
    const paid = event.outcome === "paid";
    requireCondition(event.platformFeeCents === 0 || (paid && payout.method === "standard"),
      "Only a successful standard payout can carry a separate platform processor fee in this simulation.");

    let distributed = 0;
    let feeAllocated = 0;
    for (const allocation of payout.allocations) {
      const { chargeId, cents } = allocation;
      const charge = this.charge(chargeId);
      charge.sellerInTransitCents -= cents;
      if (paid) {
        charge.sellerPaidCents += cents;
        distributed += cents;
        const cumulativeFee = Number(BigInt(distributed) * BigInt(payout.feeCents) / BigInt(payout.grossCents));
        const fee = cumulativeFee - feeAllocated;
        const net = cents - fee;
        feeAllocated = cumulativeFee;
        this.journal.post(event.id, now, "bank_payout_paid", payout.id, [
          leg("seller_payout_pending", chargeId, net), leg("connected_in_transit", chargeId, -net),
        ]);
        this.journal.post(event.id, now, "instant_processor_fee", payout.id, [
          leg("seller_payout_pending", chargeId, fee), leg("connected_in_transit", chargeId, -fee),
        ]);
      } else {
        charge.sellerAvailableCents += cents;
        this.journal.post(event.id, now, "payout_failed_return", payout.id, [
          leg("connected_in_transit", chargeId, -cents), leg("connected_available", chargeId, cents),
          leg("seller_payout_pending", chargeId, cents), leg("seller_payable", chargeId, -cents),
        ]);
      }
    }
    this.journal.post(event.id, now, "standard_processor_cost", payout.id, [
      leg("platform_payout_cost", payout.id, event.platformFeeCents), leg("platform_operations", "platform", -event.platformFeeCents),
    ]);
    payout.status = event.outcome;
    payout.platformFeeCents = event.platformFeeCents;
    return applied;
  }

  private returnPayout(event: EventOf<"payout.returned">, now: string) {
    const payout = dependency(this.payouts.get(event.payoutId), "the completed payout");
    const key = `bank_return/${event.payoutId}`;
    if (this.platformOperation(key, event)) return duplicate;
    if (payout.status === "initiated") throw new Decision("deferred", "Waiting for the payout settlement.");
    requireCondition(payout.status === "paid" && event.returnedGrossCents === payout.grossCents &&
      event.returnedPlatformFeeCents <= payout.platformFeeCents,
    "This simulation requires the provider to confirm a full gross return.");
    for (const { chargeId, cents } of payout.allocations) {
      const charge = this.charge(chargeId);
      charge.sellerPaidCents -= cents;
      charge.sellerAvailableCents += cents;
      this.journal.post(event.id, now, "bank_payout_returned", payout.id, [
        leg("connected_available", chargeId, cents), leg("seller_payable", chargeId, -cents),
      ]);
    }
    this.journal.post(event.id, now, "standard_processor_cost_returned", payout.id, [
      leg("platform_operations", "platform", event.returnedPlatformFeeCents),
      leg("platform_payout_cost", payout.id, -event.returnedPlatformFeeCents),
    ]);
    payout.status = "returned";
    this.monetaryOperations.set(key, semantics(event));
    return applied;
  }

  private reverseTransfer(event: EventOf<"transfer.reversed">, now: string) {
    const key = `transfer/${event.reversalId}`;
    if (this.platformOperation(key, event)) return duplicate;
    const charge = this.charge(event.chargeId);
    requireCondition(event.amountCents <= charge.sellerAvailableCents &&
      event.amountCents <= charge.serviceLossCents - charge.reversedTransferCents,
    "A refund or chargeback loss and unspent funds from its original transfer are required.");
    charge.sellerAvailableCents -= event.amountCents;
    charge.reversedTransferCents += event.amountCents;
    this.monetaryOperations.set(key, semantics(event));
    this.journal.post(event.id, now, "transfer_reversal", event.chargeId, [
      leg("connected_available", event.chargeId, -event.amountCents), leg("platform_available", event.chargeId, event.amountCents),
      leg("seller_payable", event.chargeId, event.amountCents), leg("platform_service_loss", event.chargeId, -event.amountCents),
    ]);
    return applied;
  }

  private reserve(event: EventOf<"reserve.funded"> | EventOf<"reserve.covered">, now: string) {
    const funding = event.type === "reserve.funded";
    const key = funding ? `fund/${event.fundingId}` : `cover/${event.coverageId}`;
    if (this.platformOperation(key, event)) return duplicate;
    if (funding) {
      this.journal.post(event.id, now, "reserve_funding", event.fundingId, [
        leg("platform_reserve", "platform", event.amountCents), leg("reserve_capital", "platform", -event.amountCents),
      ]);
    } else {
      this.charge(event.chargeId);
      requireCondition(event.amountCents <= this.journal.balance("platform_reserve", "platform") &&
        event.amountCents <= -this.journal.balance("platform_available", event.chargeId),
      "Reserve coverage cannot exceed a specific charge deficit or the separately funded reserve.");
      this.journal.post(event.id, now, "reserve_loss_coverage", event.chargeId, [
        leg("platform_reserve", "platform", -event.amountCents), leg("platform_available", event.chargeId, event.amountCents),
      ]);
    }
    this.monetaryOperations.set(key, semantics(event));
    return applied;
  }

  apply(event: SimulationEvent, now: string): Outcome {
    let outcome: Outcome;
    switch (event.type) {
      case "marketplace.introduction": {
        const key = getPair(event);
        const existing = this.introductions.get(event.introductionId);
        if (existing) {
          requireCondition(existing === key, "The introduction belongs to a different relationship.");
          return duplicate;
        }
        this.introductions.set(event.introductionId, key);
        return applied;
      }
      case "relationship.recorded":
        this.relationships.add(getPair(event));
        return applied;
      case "booking.opened":
        return this.open(event);
      case "booking.hold_closed": {
        const booking = this.booking(event.bookingId);
        if (booking.status === event.cause) return duplicate;
        requireCondition(booking.status === "held" && (event.cause === "conflict" || now >= booking.quote.holdExpiresAt),
          "The hold is already closed or has not expired.");
        booking.status = event.cause;
        return applied;
      }
      case "booking.completed":
        outcome = this.complete(event, now);
        break;
      case "booking.cancelled":
        outcome = this.cancel(event, now);
        break;
      case "payment.intent":
        return this.startPayment(event, now);
      case "payment.failed": {
        const intent = dependency(this.intents.get(event.intentId), "the payment intent");
        if (intent.state === "failed") return duplicate;
        requireCondition(intent.state === "pending", "A captured payment cannot be failed retroactively.");
        intent.state = "failed";
        return applied;
      }
      case "payment.captured":
        outcome = this.capture(event, now);
        break;
      case "payment.settled": {
        const charge = this.charge(event.chargeId);
        if (charge.settled) return duplicate;
        const cents = this.journal.balance("platform_pending", event.chargeId);
        this.journal.post(event.id, now, "charge_settlement", event.chargeId, [
          leg("platform_pending", event.chargeId, -cents), leg("platform_available", event.chargeId, cents),
        ]);
        charge.settled = true;
        outcome = applied;
        break;
      }
      case "refund.requested":
        return this.refund(event);
      case "refund.resolved":
        outcome = this.refundResolution(event, now);
        break;
      case "dispute.opened":
        return this.dispute(event, now);
      case "dispute.resolved":
        outcome = this.disputeResolution(event, now);
        break;
      case "transfer.reversed":
        return this.reverseTransfer(event, now);
      case "reserve.funded":
      case "reserve.covered":
        return this.reserve(event, now);
      case "platform.instant_limit":
        this.dailyInstantLimit = event.dailyLimitCents;
        return applied;
      case "seller.eligibility":
        requireCondition(event.validUntil > now, "The eligibility snapshot is already expired.");
        this.eligibility.set(event.businessId, event);
        return applied;
      case "payout.standard_due":
      case "payout.instant_accept":
        return this.startPayout(event, now);
      case "payout.instant_quote":
        return this.quotePayout(event, now);
      case "payout.resolved":
        return this.resolvePayout(event, now);
      case "payout.returned":
        return this.returnPayout(event, now);
    }
    if (outcome.status === "applied") this.release(event, now);
    return outcome;
  }

  snapshot(outcomes: Map<string, Outcome>) {
    const byBooking = Array.from(this.bookings.values()).map((booking) => {
      const valid = booking.chargeIds.map((id) => this.charge(id)).filter((charge) => !charge.quarantine);
      const capturedServiceCents = valid.reduce((sum, charge) => sum + charge.serviceRemainingCents, 0);
      return { ...booking, capturedServiceCents, outstandingServiceCents: booking.quote.laborCents + booking.quote.materialsCents - capturedServiceCents };
    });
    const byCharge = Array.from(this.charges.entries()).map(([id, charge]) => {
      const booking = this.booking(charge.bookingId);
      const held = this.reserved(id);
      const refundService = !!charge.quarantine || (booking.status === "cancelled" && !booking.retainDeposit);
      const refundProtection = !!charge.quarantine || booking.status === "cancelled";
      return {
        id, ...charge, underReview: this.underReview(booking),
        platformDeficitCents: Math.max(0, -this.journal.balance("platform_available", id)),
        refundDue: {
          serviceCents: refundService ? charge.serviceRemainingCents - held.serviceCents : 0,
          protectionCents: refundProtection ? charge.protectionRemainingCents - held.protectionCents : 0,
        },
      };
    });
    const sellers = Array.from(new Set(byBooking.map((booking) => booking.quote.businessId))).map((businessId) => {
      const charges = byCharge.filter((charge) => this.booking(charge.bookingId).quote.businessId === businessId);
      const sum = (select: (charge: typeof charges[number]) => number) => charges.reduce((total, charge) => total + select(charge), 0);
      return {
        businessId,
        earnedPendingSettlementCents: sum((charge) => !charge.settled && !charge.quarantine &&
          this.booking(charge.bookingId).status === "completed" ? charge.serviceHeldCents : 0),
        availableCents: sum((charge) => charge.underReview ? 0 : charge.sellerAvailableCents),
        restrictedCents: sum((charge) => charge.underReview ? charge.sellerAvailableCents : 0),
        inTransitCents: sum((charge) => charge.sellerInTransitCents),
        paidGrossCents: sum((charge) => charge.sellerPaidCents),
      };
    });
    return {
      mode: "simulation" as const, pricingVersion, outcomes: Object.fromEntries(outcomes),
      bookings: byBooking, charges: byCharge, sellers, refunds: Array.from(this.refunds.values()),
      disputes: Array.from(this.disputes.values()), cashoutQuotes: Array.from(this.cashoutQuotes.values()),
      payouts: Array.from(this.payouts.values()), journal: this.journal.entries, reconciliation: this.journal.reconciliation(),
    };
  }
}

export function replayPaymentSimulation(input: readonly unknown[], placement: CommissionPlacement = "earliest_settled") {
  const simulation = new Simulation(placement);
  const deliveries = new Map<string, SimulationEvent>();
  const outcomes = new Map<string, Outcome>();
  const deferred = new Map<string, SimulationEvent>();
  let now = "";

  function attempt(event: SimulationEvent) {
    try {
      const result = simulation.apply(event, now);
      outcomes.set(event.id, result);
      deferred.delete(event.id);
      return result.status === "applied";
    } catch (error) {
      if (!(error instanceof Decision)) throw error;
      outcomes.set(event.id, { status: error.status, reason: error.message });
      if (error.status === "deferred") deferred.set(event.id, event);
      else deferred.delete(event.id);
      return false;
    }
  }

  for (const raw of input) {
    const event = eventSchema.parse(raw);
    const prior = deliveries.get(event.id);
    if (prior !== undefined) {
      if (literal(prior) !== literal(event)) throw new Error(`Delivery ${event.id} was already recorded with different content.`);
      continue;
    }
    if (event.at < now) throw new Error("Delivery time cannot move the simulation clock backwards.");
    now = event.at;
    deliveries.set(event.id, event);
    if (attempt(event)) {
      // A later-arriving prerequisite can unlock more than one provider event.
      let progressed: boolean;
      do {
        progressed = false;
        for (const pending of deferred.values()) progressed = attempt(pending) || progressed;
      } while (progressed);
    }
  }
  return simulation.snapshot(outcomes);
}
