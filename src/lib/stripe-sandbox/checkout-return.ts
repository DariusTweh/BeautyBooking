import "server-only";
import { assertSandboxPlatform, assertTestObject, sandboxConfig, stripeClient } from "./config";
import { merchantForOnboarding } from "./merchant-enrollment";
import { providerId, syncCapture } from "./provider-sync";
import { one, sandboxDb } from "./store";

export async function reconcileSandboxCheckoutReturn(booking: string, customer: string) {
  const config = sandboxConfig();
  if (!config || (!config.direct && !config.hostedBusiness)) return;
  await sandboxDb(config, async db => {
    const merchant = config.hostedBusiness
      ? (await merchantForOnboarding(db, config, config.hostedBusiness))?.account_id
      : config.direct?.account;
    if (!merchant) return;
    const attempt = await one<{ session_id: string }>(db, `
      select c.session_id from stripe_sandbox.checkouts c
      join stripe_sandbox.snapshots s on s.id=c.snapshot_id
      join stripe_sandbox.payment_routes r on r.booking_id=s.booking_id
      where s.booking_id=$1 and s.customer_id=$2 and r.merchant_account_id=$3
        and c.invoice_revision is null and c.status in ('creating','open') and c.session_id is not null
      order by c.consent_at desc limit 1`, [booking,customer,merchant]);
    if (!attempt) return;
    const stripe = stripeClient(config);
    await assertSandboxPlatform(stripe, config);
    const session = await stripe.checkout.sessions.retrieve(attempt.session_id, {}, { stripeAccount: merchant });
    assertTestObject(session);
    const intent = providerId(session.payment_intent);
    if (session.id === attempt.session_id && session.status === "complete" && session.payment_status === "paid" && intent) {
      await syncCapture(db, stripe, config, intent, session.id, merchant);
    }
  });
}
