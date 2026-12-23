import { existsSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import { Client } from "pg";
import { eventSchema } from "../src/lib/payments/model.ts";
import { replayPaymentSimulation } from "../src/lib/payments/simulation.ts";

export async function connectLocalLedger() {
  if (existsSync(".env.local")) process.loadEnvFile(".env.local");
  const connectionString = process.env.PAYMENT_SIMULATION_DB_URL || process.env.PASS_A_TEST_DB_URL;
  if (!connectionString || !["127.0.0.1", "[::1]"].includes(new URL(connectionString).hostname)) {
    throw new Error("The simulator requires a loopback PostgreSQL database URL.");
  }
  const db = new Client({ connectionString, connectionTimeoutMillis: 5000 });
  await db.connect();
  return db;
}

async function load(db, simulationId) {
  const { rows } = await db.query(
    "select position, event_id, payload from finance_sim.deliveries where simulation_id=$1 order by position", [simulationId],
  );
  return rows;
}

async function verifyJournal(db, simulationId, projection, acceptMissing = false) {
  const key = (entry) => `${entry.eventId}/${entry.ordinal}`;
  const expected = new Map(projection.journal.map((entry) => [key(entry), entry]));
  const result = await db.query(`select event_id as "eventId", ordinal, posted_at, kind, reference, legs
    from finance_sim.journal where simulation_id=$1`, [simulationId]);
  for (const { posted_at, ...stored } of result.rows) {
    if (!isDeepStrictEqual(expected.get(key(stored)), { ...stored, at: posted_at.toISOString() })) {
      throw new Error(`Stored journal differs from deterministic replay for ${key(stored)}.`);
    }
    expected.delete(key(stored));
  }
  if (expected.size && !acceptMissing) throw new Error("The stored journal is missing replayed entries.");
  return Array.from(expected.values());
}

export async function appendSimulationEvents(db, simulationId, input) {
  const arrivals = input.map((event) => eventSchema.parse(event));
  await db.query("begin");
  try {
    await db.query("insert into finance_sim.simulations (id) values ($1) on conflict do nothing", [simulationId]);
    await db.query("select id from finance_sim.simulations where id=$1 for update", [simulationId]);
    const records = await load(db, simulationId);
    const previous = records.map(({ payload }) => eventSchema.parse(payload));
    await verifyJournal(db, simulationId, replayPaymentSimulation(previous));

    const known = new Map(previous.map((event) => [event.id, event]));
    let position = records.at(-1)?.position ?? 0;
    for (const event of arrivals) {
      const prior = known.get(event.id);
      if (prior) {
        if (!isDeepStrictEqual(prior, event)) throw new Error(`Delivery ${event.id} was already recorded with different content.`);
        continue;
      }
      position += 1;
      await db.query("insert into finance_sim.deliveries values ($1,$2,$3,$4)", [simulationId, position, event.id, event]);
      known.set(event.id, event);
    }
    const projection = replayPaymentSimulation(Array.from(known.values()));
    const missing = await verifyJournal(db, simulationId, projection, true);
    for (const entry of missing) {
      await db.query("insert into finance_sim.journal values ($1,$2,$3,$4,$5,$6,$7::jsonb)",
        [simulationId, entry.eventId, entry.ordinal, entry.at, entry.kind, entry.reference, JSON.stringify(entry.legs)]);
    }
    await db.query("commit");
    return projection;
  } catch (error) {
    await db.query("rollback");
    throw error;
  }
}

export async function readSimulation(db, simulationId) {
  await db.query("begin isolation level repeatable read read only");
  try {
    const { rowCount } = await db.query("select id from finance_sim.simulations where id=$1", [simulationId]);
    if (!rowCount) throw new Error("No such local simulation.");
    const entries = await load(db, simulationId);
    const projection = replayPaymentSimulation(entries.map(({ payload }) => payload));
    await verifyJournal(db, simulationId, projection);
    await db.query("commit");
    return projection;
  } catch (error) {
    await db.query("rollback");
    throw error;
  }
}

export async function loadHeldBookingQuote(db, requestId) {
  const { rows: [row] } = await db.query(`select req.id as "bookingId", req.business_id as "businessId",
    req.customer_id as "customerId", q.id as "quoteId", q.currency, q.labor_cents as "laborCents",
    q.materials_cents as "materialsCents", q.starts_at as "startsAt", r.expires_at as "holdExpiresAt",
    q.cancellation_terms as "cancellationTerms"
    from public.booking_requests req
    join public.booking_quotes q on q.id=req.pending_quote_id and q.request_id=req.id
    join public.booking_reservations r on r.quote_id=q.id and r.request_id=req.id
    where req.id=$1 and req.status='awaiting_confirmation' and r.status='held' and r.expires_at > now()`, [requestId]);
  if (!row) throw new Error("A current initial Pass B hold is required for a quote snapshot.");
  return {
    ...row, startsAt: row.startsAt.toISOString(), holdExpiresAt: row.holdExpiresAt.toISOString(),
    attribution: { channel: "unknown" },
  };
}
