import type { NextRequest } from "next/server";
import { consumeBookingContinuation } from "@/lib/booking-continuation";
import { sessionClient } from "@/lib/supabase";

export async function GET(request: NextRequest) {
  const tokenHash = request.nextUrl.searchParams.get("token_hash");
  let location = "/sign-in?notice=confirmation";
  if (tokenHash && tokenHash.length <= 256) {
    const client = await sessionClient();
    const { data, error } = await client.auth.verifyOtp({ token_hash: tokenHash, type: "email" });
    if (!error) {
      const stylist = data.user?.user_metadata.signup_intent === "stylist";
      const continuation = await consumeBookingContinuation();
      const requested = request.nextUrl.searchParams.get("next");
      location = requested === "/pro/settings/payments" ? requested : continuation ?? (stylist ? "/pro/setup" : "/account");
    }
  }
  return new Response(null, {
    status: 303,
    headers: { location, "cache-control": "no-store", "referrer-policy": "no-referrer" },
  });
}
