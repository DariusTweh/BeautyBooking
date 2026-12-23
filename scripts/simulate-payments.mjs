import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { exampleEvents } from "./payment-simulation-example.mjs";
import { appendSimulationEvents, connectLocalLedger, loadHeldBookingQuote, readSimulation } from "./payment-simulation-store.mjs";

const [command, id, file, ...extra] = process.argv.slice(2);
const valid = (!command && !id) || (["--read", "--from-hold"].includes(command) && id && !file) ||
  (command === "--append" && id && file);
if (!valid || extra.length) {
  throw new Error("Usage: simulate:payments [--read simulation-id | --append simulation-id file.json | --from-hold request-id]");
}
const db = await connectLocalLedger();
try {
  const simulationId = command === "--read" || command === "--append" ? id : randomUUID();
  if (command === "--read") {
    console.log(JSON.stringify({ simulationId, ...await readSimulation(db, simulationId) }, null, 2));
  } else {
    let events = exampleEvents;
    if (command === "--append") events = JSON.parse(readFileSync(file, "utf8"));
    if (command === "--from-hold") {
      const quote = await loadHeldBookingQuote(db, id);
      events = [{ id: "snapshot", type: "booking.opened", at: new Date().toISOString(), quote }];
    }
    const projection = await appendSimulationEvents(db, simulationId, events);
    console.log(JSON.stringify({
      simulationId, mode: projection.mode, pricingVersion: projection.pricingVersion,
      bookings: projection.bookings.map((booking) => ({
        id: booking.quote.bookingId, status: booking.status, serviceCents: booking.quote.laborCents + booking.quote.materialsCents,
        depositCents: booking.quote.depositCents, balanceCents: booking.remainingBalanceCents,
        protectionCents: booking.protectionFeeCents, commissionCollectedCents: booking.commissionCollectedCents,
      })),
      sellers: projection.sellers,
      payouts: projection.payouts.map(({ id: payoutId, status, method, grossCents, feeCents, netCents, arrivalEstimate }) =>
        ({ id: payoutId, status, method, grossCents, feeCents, netCents, arrivalEstimate })),
      reconciliation: { entries: projection.journal.length, netCents: projection.reconciliation.netCents },
      needsAttention: Object.fromEntries(Object.entries(projection.outcomes).filter(([, outcome]) =>
        outcome.status === "deferred" || outcome.status === "rejected")),
    }, null, 2));
  }
} finally {
  await db.end();
}
