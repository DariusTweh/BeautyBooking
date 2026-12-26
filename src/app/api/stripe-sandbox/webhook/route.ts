import { wakeBookingWorkers } from "@/lib/booking-background";
import { sandboxConfig, stripeClient } from "@/lib/stripe-sandbox/config";
import { sandboxDb } from "@/lib/stripe-sandbox/store";
import { storeSandboxEvent, verifySandboxEvent } from "@/lib/stripe-sandbox/webhook";

export const runtime = "nodejs";

export async function POST(request: Request) {
  let config: ReturnType<typeof sandboxConfig>;
  try {
    config = sandboxConfig();
  } catch {
    return new Response(null, { status: 503 });
  }
  if (!config) return new Response(null, { status: 404 });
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
    event = verifySandboxEvent(stripeClient(config), raw, signature, config);
  } catch {
    return new Response(null, { status: 400 });
  }
  try {
    const platform = config.platform;
    await sandboxDb(config, (db) => storeSandboxEvent(db, event, platform));
    wakeBookingWorkers(true);
    return new Response(null, { status: 204 });
  } catch {
    return new Response(null, { status: 503 });
  }
}
