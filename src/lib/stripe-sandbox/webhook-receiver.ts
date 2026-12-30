import { after } from "next/server";
import { runSandboxTick } from "@/lib/stripe-sandbox/worker";
import { sandboxConfig, stripeClient } from "@/lib/stripe-sandbox/config";
import { sandboxDb } from "@/lib/stripe-sandbox/store";
import { storeSandboxEvent, verifySandboxEvent } from "@/lib/stripe-sandbox/webhook";

export async function receiveSandboxWebhook(request: Request, connect = false) {
  let config: ReturnType<typeof sandboxConfig>;
  try {
    config = sandboxConfig();
  } catch (error) {
    console.error("Stripe sandbox webhook configuration failed", error instanceof Error ? error.message : "Unknown configuration error");
    return new Response(null, { status: 503 });
  }
  if (!config || (connect && !config.connectWebhookSecret)) return new Response(null, { status: 404 });
  const payments = config;
  const signature = request.headers.get("stripe-signature");
  if (!signature) return new Response(null, { status: 400 });
  let event;
  try {
    const reader = request.body?.getReader();
    if (!reader) return new Response(null, { status: 400 });
    const chunks: Uint8Array[] = [];
    let size = 0;
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 1024 * 1024) {
        await reader.cancel();
        return new Response(null, { status: 413 });
      }
      chunks.push(value);
    }
    const raw = Buffer.concat(chunks);
    event = verifySandboxEvent(stripeClient(config), raw, signature, config, connect);
  } catch {
    return new Response(null, { status: 400 });
  }
  try {
    const platform = config.platform;
    await sandboxDb(config, (db) => storeSandboxEvent(db, event, platform, connect, payments));
    if (payments.connectWebhookSecret && (connect || event.type.startsWith("application_fee."))) {
      after(async () => {
        try {
          await sandboxDb(payments, db => runSandboxTick(db, stripeClient(payments), payments, true));
        } catch {
          console.warn("Stripe sandbox direct event remains in the inbox for retry.");
        }
      });
    }
    return new Response(null, { status: 204 });
  } catch (error) {
    console.error("Stripe sandbox webhook persistence failed", (error as { code?: string }).code ?? "unknown");
    return new Response(null, { status: 503 });
  }
}
