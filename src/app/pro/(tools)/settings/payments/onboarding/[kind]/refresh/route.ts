import { requireIdentity } from "@/lib/session";
import { resumeSandboxOnboarding } from "@/lib/stripe-sandbox/resume-onboarding";

export async function GET(_request: Request, { params }: { params: Promise<{ kind: string }> }) {
  await requireIdentity();
  const { kind } = await params;
  if (kind !== "seller" && kind !== "merchant") return new Response(null, { status: 404 });

  let location: string;
  try {
    location = await resumeSandboxOnboarding(kind);
  } catch {
    location = "/pro/settings/payments?connect=unavailable";
  }
  return new Response(null, { status: 303, headers: { location, "Cache-Control": "no-store" } });
}
