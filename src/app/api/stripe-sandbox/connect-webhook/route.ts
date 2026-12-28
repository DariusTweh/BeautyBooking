import { receiveSandboxWebhook } from "@/lib/stripe-sandbox/webhook-receiver";

export const runtime = "nodejs";

export async function POST(request: Request) {
  return receiveSandboxWebhook(request, true);
}
