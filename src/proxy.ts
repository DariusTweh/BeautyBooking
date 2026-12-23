import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { supabaseEnv } from "@/lib/supabase-env";
import { requestLimitDistributed, requestLimitKey } from "@/lib/request-limits";

export async function proxy(request: NextRequest) {
  const isAuth = request.nextUrl.pathname === "/sign-in" || request.nextUrl.pathname === "/sign-up";
  const isMutation = request.nextUrl.pathname.startsWith("/api/") || request.method !== "GET";
  // Local browser suites and Mailpit-driven development must not share a tiny
  // bucket. Hosted staging/production use the conservative edge defaults.
  const local = (process.env.F1_DEPLOYMENT_ENV ?? "local") === "local";
  const limit = local ? (isAuth ? 1_000 : isMutation ? 2_000 : 3_000) : (isAuth ? 20 : isMutation ? 120 : 300);
  const window = await requestLimitDistributed(requestLimitKey(request), limit);
  if (!window.allowed) {
    return new NextResponse("Too many requests. Try again shortly.", {
      status: 429,
      headers: {
        "Retry-After": String(Math.max(1, Math.ceil((window.resetAt - Date.now()) / 1000))),
        "X-RateLimit-Limit": String(limit),
        "X-RateLimit-Remaining": "0",
      },
    });
  }
  const { url, key } = supabaseEnv();
  let response = NextResponse.next({ request });

  const supabase = createServerClient(url, key, {
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll(cookies, headers) {
        for (const { name, value } of cookies) request.cookies.set(name, value);
        response = NextResponse.next({ request });
        for (const { name, value, options } of cookies) response.cookies.set(name, value, options);
        for (const [name, value] of Object.entries(headers)) response.headers.set(name, value);
      },
    },
  });

  await supabase.auth.getClaims();
  response.headers.set("X-RateLimit-Limit", String(limit));
  response.headers.set("X-RateLimit-Remaining", String(window.remaining));
  return response;
}

export const config = {
  matcher: ["/account/:path*", "/pro/:path*", "/admin/:path*", "/support/:path*", "/p/:path*", "/groups/:path*", "/api/booking-attachments/:path*", "/sign-in", "/sign-up", "/book/:path*", "/bookings/:path*", "/invite/:path*"],
};
