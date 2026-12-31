import { Client, type QueryResultRow } from "pg";
import type { SandboxConfig } from "./config.ts";
import { connectionStringWithoutSslOptions } from "../postgres-tls.ts";

export async function openSandboxDb(config: SandboxConfig) {
  const db = new Client({
    connectionString: connectionStringWithoutSslOptions(config.database),
    connectionTimeoutMillis: 5000,
    ...(config.databaseCa ? { ssl: { ca: config.databaseCa, rejectUnauthorized: true } } : {}),
  });
  await db.connect();
  return db;
}

export async function sandboxDb<T>(config: SandboxConfig, run: (db: Client) => Promise<T>) {
  const db = await openSandboxDb(config);
  try {
    return await run(db);
  } finally {
    await db.end();
  }
}

export async function one<T extends QueryResultRow>(db: Client, sql: string, args: unknown[] = []): Promise<T | undefined> {
  return (await db.query<T>(sql, args)).rows[0];
}

export async function atomic<T>(db: Client, run: () => Promise<T>) {
  await db.query("begin");
  try {
    const result = await run();
    await db.query("commit");
    return result;
  } catch (error) {
    await db.query("rollback");
    throw error;
  }
}

export type CheckoutRow = {
  id: string; snapshot_id: string; phase: "deposit" | "balance"; amount: number; session_id: string | null;
  expires_at: Date; consent_at: Date; status: string; booking_id: string; deposit: number; protection: number;
  invoice_revision?: string | null;
  labor: number; materials: number; business_id: string; customer_id: string; quote_id: string;
  currency: "usd"; cancellation_terms: string; merchant_account_id?: string | null;
  reward_settlement_id?: string | null;
};

export const checkoutSelect = `select c.*, d.id as reward_settlement_id, s.booking_id, s.deposit, s.protection, s.labor, s.materials,
  s.business_id, s.customer_id, s.quote_id, s.currency, s.cancellation_terms, route.merchant_account_id
  from stripe_sandbox.checkouts c join stripe_sandbox.snapshots s on s.id=c.snapshot_id
  join stripe_sandbox.payment_routes route on route.booking_id=s.booking_id
  left join platform_ops.reward_settlements d on d.checkout_id=c.id and d.state<>'released'`;

export type Seller = {
  business_id: string; account_id: string; active: boolean; standard_after: Date; instant_after: Date | null;
  instant_destination: string | null; instant_cost_bps: number | null; paused_reason: string | null;
};

export type Job = {
  id: string; operation: "expire" | "refund" | "transfer" | "reversal" | "payout"; operation_key: string;
  input: { charge?: string; session?: string; transfer?: string; amount?: number; account?: string; reason?: string;
    v1_basis?: { principal: number; fee: number; refunded_before: number; fee_before: number; fee_ref: string | null } };
  started_at: Date | null; attempts: number; status: string; result_id: string | null;
};

export type Inbox = {
  id: string; kind: string; account_id: string; object_id: string; attempts: number;
};

export function safeProviderFailure(error: unknown) {
  if (error && typeof error === "object" && "type" in error && typeof error.type === "string") {
    return /^[A-Za-z_]{1,70}$/.test(error.type) ? error.type : "Provider error";
  }
  return "Reconciliation review required";
}
