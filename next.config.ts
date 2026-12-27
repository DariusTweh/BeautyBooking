import type { NextConfig } from "next";

const config: NextConfig = {
  poweredByHeader: false,
  devIndicators: false,
  images: { formats: ["image/avif", "image/webp"] },
  outputFileTracingRoot: process.cwd(),
  async headers() {
    const hosted = process.env.F1_DEPLOYMENT_ENV === "staging" || process.env.F1_DEPLOYMENT_ENV === "production";
    const security = [
      { key: "X-Content-Type-Options", value: "nosniff" },
      { key: "X-Frame-Options", value: "DENY" },
      // no-referrer is stricter and preserves the privacy boundary on invite URLs.
      { key: "Referrer-Policy", value: "no-referrer" },
      { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=(self)" },
      ...(hosted ? [{ key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" }] : []),
    ];
    const contentSecurityPolicy = (embeddedConnect = false) => ({
      key: "Content-Security-Policy",
      value: [
        "default-src 'self'",
        "base-uri 'self'",
        "object-src 'none'",
        "frame-ancestors 'none'",
        "form-action 'self' https://checkout.stripe.com",
        "img-src 'self' data: blob: https:",
        "font-src 'self'",
        "style-src 'self' 'unsafe-inline'",
        `script-src 'self' 'unsafe-inline' https://js.stripe.com${embeddedConnect ? " https://connect-js.stripe.com" : ""}`,
        "connect-src 'self' https://*.supabase.co https://api.stripe.com",
        `frame-src https://checkout.stripe.com https://js.stripe.com${embeddedConnect ? " https://connect-js.stripe.com" : ""}`,
      ].join("; "),
    });
    if (hosted) security.push(contentSecurityPolicy());
    return [
      { source: "/:path*", headers: security },
      ...(process.env.F1_DEPLOYMENT_ENV === "staging" ? [
        { source: "/pro/earnings", headers: [contentSecurityPolicy(true)] },
      ] : []),
      ...["/invite/:path*", "/groups/join/:path*", "/api/:path*"].map(source=>({
        source,
        headers: [
          ...security,
          { key: "Cache-Control", value: "private, no-store" },
        ],
      })),
    ];
  },
  turbopack: { root: process.cwd() },
};

export default config;
