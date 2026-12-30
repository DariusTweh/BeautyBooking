import type Stripe from "stripe";
import type { Client } from "pg";
import { assertTestObject, canEnrollSandboxMerchant, type SandboxConfig } from "./config.ts";
import { atomic, one } from "./store.ts";

export async function merchantForOnboarding(db: Client, config: SandboxConfig, businessId: string) {
  if (config.direct?.businesses.includes(businessId)) {
    return one<{ account_id: string }>(db,
      "select account_id from stripe_sandbox.merchant_accounts where business_id=$1 and account_id=$2",
      [businessId, config.direct.account]);
  }
  if (!canEnrollSandboxMerchant(config, businessId)) return;
  if (config.hostedBusiness) {
    return one<{ account_id: string }>(db, `select m.account_id
      from stripe_sandbox.merchant_accounts m join stripe_sandbox.merchant_enrollments e
        on e.business_id=m.business_id and e.account_id=m.account_id
      where m.business_id=$1 and e.platform_id=$2`, [businessId, config.platform]);
  }
  const matches = await db.query<{ account_id: string }>(
    "select account_id from stripe_sandbox.merchant_accounts where business_id=$1 order by account_id limit 2", [businessId]);
  if (matches.rows.length > 1) throw new Error("Payment support must select the original merchant for this business.");
  return matches.rows[0];
}

export async function enrollSandboxMerchant(db: Client, stripe: Stripe, config: SandboxConfig, businessId: string) {
  if (!canEnrollSandboxMerchant(config, businessId)) throw new Error("Sandbox merchant enrollment is disabled.");
  await db.query("select pg_advisory_lock(hashtextextended($1,0))", [`merchant-enrollment:${businessId}`]);
  try {
    const linked = await merchantForOnboarding(db, config, businessId);
    if (linked) return linked.account_id;
    if (config.direct?.businesses.includes(businessId)) throw new Error("The approved sandbox mapping is missing.");

    const inserted = await db.query(`insert into stripe_sandbox.merchant_enrollments(business_id,platform_id)
      values($1,$2) on conflict(business_id) do nothing`, [businessId, config.platform]);
    const attempt = await one<{ attempt_id: string; started_at: Date; platform_id: string; account_id: string | null }>(
      db, "select * from stripe_sandbox.merchant_enrollments where business_id=$1", [businessId]);
    if (!attempt || attempt.platform_id !== config.platform || attempt.account_id) {
      throw new Error("The sandbox merchant attempt needs payment support.");
    }
    const metadata = { favored_business: businessId, favored_merchant_enrollment: attempt.attempt_id };
    const recovered: string[] = [];
    if (!inserted.rowCount) {
      for await (const candidate of stripe.v2.core.accounts.list({ limit: 20 })) {
        if (candidate.livemode === false && candidate.metadata?.favored_business === businessId &&
            candidate.metadata.favored_merchant_enrollment === attempt.attempt_id) recovered.push(candidate.id);
      }
    }
    if (recovered.length > 1 || (!recovered.length && Date.now() - +attempt.started_at >= 20 * 60 * 60 * 1000)) {
      throw new Error("Reconcile the prior Stripe creation before retrying.");
    }

    const account = recovered.length ? await stripe.v2.core.accounts.retrieve(recovered[0], {
      include: ["defaults", "configuration.merchant"],
    }) : await stripe.v2.core.accounts.create({
      dashboard: "full",
      identity: { country: "US" },
      defaults: { currency: "usd", responsibilities: { fees_collector: "stripe", losses_collector: "stripe" } },
      configuration: { merchant: { capabilities: { card_payments: { requested: true } } } },
      include: ["defaults", "configuration.merchant"],
      metadata,
    }, { idempotencyKey: `favored-sandbox-merchant:${attempt.attempt_id}` });
    assertTestObject(account);
    if (account.id === config.platform || account.dashboard !== "full" ||
        account.defaults?.responsibilities?.fees_collector !== "stripe" ||
        account.defaults.responsibilities.losses_collector !== "stripe" ||
        account.configuration?.merchant?.applied !== true ||
        account.metadata?.favored_merchant_enrollment !== attempt.attempt_id) {
      throw new Error("Stripe returned an unexpected merchant configuration.");
    }
    await atomic(db, async () => {
      await db.query("insert into stripe_sandbox.merchant_accounts(business_id,account_id) values($1,$2)", [businessId, account.id]);
      await db.query("update stripe_sandbox.merchant_enrollments set account_id=$2 where business_id=$1 and account_id is null", [businessId, account.id]);
    });
    return account.id;
  } finally {
    await db.query("select pg_advisory_unlock(hashtextextended($1,0))", [`merchant-enrollment:${businessId}`]);
  }
}
