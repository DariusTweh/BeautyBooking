import { exampleEvents } from "./payment-simulation-example.mjs";
import { replayPaymentSimulation } from "../src/lib/payments/simulation.ts";

const completed = exampleEvents.slice(0, exampleEvents.findIndex((event) => event.id === "balance-settles"));
const settled = exampleEvents.slice(0, completed.length + 1);
const projection = (input, placement) => {
  const state = replayPaymentSimulation(input, placement);
  return {
    collectedCommissionCents: state.bookings[0].commissionCollectedCents,
    availableOrPaidSellerCents: state.sellers[0].availableCents + state.sellers[0].paidGrossCents,
    pendingServiceCents: state.sellers[0].earnedPendingSettlementCents,
  };
};
const baseline = projection(completed, "earliest_settled");
const alternative = projection(completed, "final_balance");
const incrementalExposureCents = baseline.collectedCommissionCents - alternative.collectedCommissionCents;
console.log(JSON.stringify({
  simulationOnly: true,
  balanceNotSettled: { baseline, alternative, incrementalExposureCents },
  bothInstallmentsSettled: {
    baseline: projection(settled, "earliest_settled"), alternative: projection(settled, "final_balance"),
  },
  illustrativeUnrecoveredBalanceLoss: [200, 500, 1000].map((failureBasisPoints) => ({
    failureBasisPoints, perBookingCents: Math.round(incrementalExposureCents * failureBasisPoints / 10000),
    per1000BookingsCents: Math.round(incrementalExposureCents * failureBasisPoints / 10),
  })),
}, null, 2));
