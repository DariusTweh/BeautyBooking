import { getIdentity, getOwnBusiness } from "@/lib/session";
import { assertSandboxPlatform, assertTestObject, sandboxConfig, sandboxPublishableKey, stripeClient } from "@/lib/stripe-sandbox/config";
import { one, sandboxDb } from "@/lib/stripe-sandbox/store";

export const runtime = "nodejs";

export async function POST(request: Request) {
  try {
    const config = sandboxConfig();
    if (!config || !sandboxPublishableKey()) return new Response(null, { status: 404 });
    if (request.headers.get("origin") !== config.origin) return new Response(null, { status: 403 });
    if (!(await getIdentity()).userId) return new Response(null, { status: 401 });

    const business = await getOwnBusiness();
    if (!business || business.status === "suspended") return new Response(null, { status: 403 });
    const seller = await sandboxDb(config, db => one<{ account_id: string }>(db,
      `select account_id from stripe_sandbox.sellers
       where business_id=$1 and active and paused_reason is null`, [business.id]));
    if (!seller || seller.account_id === config.platform) return new Response(null, { status: 403 });

    const stripe = stripeClient(config);
    await assertSandboxPlatform(stripe, config);
    const session = await stripe.accountSessions.create({
      account: seller.account_id,
      components: {
        payouts_list: { enabled: true },
        account_management: { enabled: true },
      },
    });
    assertTestObject(session);
    if (session.account !== seller.account_id || !session.client_secret) {
      return new Response(null, { status: 503 });
    }
    return Response.json({ client_secret: session.client_secret }, { headers: { "Cache-Control": "private, no-store" } });
  } catch {
    return new Response(null, { status: 503 });
  }
}
