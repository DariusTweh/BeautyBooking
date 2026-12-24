const url = process.env.NOTIFICATION_DISPATCH_URL?.trim();
const secret = process.env.F2_CRON_SECRET?.trim();
const oidc = process.env.VERCEL_TRUSTED_OIDC_IDP_TOKEN?.trim();
if (!url || !secret) {
  console.error("NOTIFICATION_DISPATCH_URL and F2_CRON_SECRET are required; worker is intentionally not configured.");
  process.exitCode = 78;
} else {
  const headers = {
    Authorization: `Bearer ${secret}`,
    "Cache-Control": "no-store",
  };
  if (oidc) headers["x-vercel-trusted-oidc-idp-token"] = oidc;
  const response = await fetch(url, {
    method: "POST",
    headers,
  });
  const body = await response.text();
  if (!response.ok) {
    console.error(`Notification worker failed with HTTP ${response.status}: ${body.slice(0, 300)}`);
    process.exitCode = 1;
  } else {
    console.log(`Notification worker completed: ${body.slice(0, 300)}`);
  }
}
