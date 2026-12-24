const url = process.env.STRIPE_WORKER_URL?.trim();
const secret = process.env.STRIPE_WORKER_CRON_SECRET?.trim();
const oidc = process.env.VERCEL_TRUSTED_OIDC_IDP_TOKEN?.trim();
let endpoint;
try { endpoint = url ? new URL(url) : null; } catch { endpoint = null; }

if (!endpoint || endpoint.protocol !== "https:" || endpoint.pathname !== "/api/internal/stripe-sandbox/worker" ||
    endpoint.search || endpoint.hash || endpoint.username || endpoint.password || !secret || !oidc) {
  console.error("STRIPE_WORKER_URL, STRIPE_WORKER_CRON_SECRET and the GitHub OIDC token are required.");
  process.exitCode = 78;
} else {
  const response = await fetch(endpoint, {
    method: "POST",
    redirect: "manual",
    headers: {
      "x-stripe-worker-authorization": `Bearer ${secret}`,
      "x-vercel-trusted-oidc-idp-token": oidc,
      Accept: "application/json",
      "Cache-Control": "no-store",
    },
  });
  const body = await response.text();
  const contentType = response.headers.get("content-type")?.toLowerCase() ?? "";
  const diagnostics = JSON.stringify({
    contentType: contentType || null,
    xVercelError: response.headers.get("x-vercel-error"),
    xVercelId: response.headers.get("x-vercel-id"),
    xMatchedPath: response.headers.get("x-matched-path"),
    locationPresent: Boolean(response.headers.get("location")),
    body: body.slice(0, 240),
  });
  if (response.status >= 300 && response.status < 400) {
    console.error(`Stripe sandbox worker failed: unexpected redirect (HTTP ${response.status}). Check Vercel Trusted Sources and the OIDC audience/claims; headers=${diagnostics}.`);
    process.exitCode = 1;
  } else if (!response.ok) {
    console.error(`Stripe sandbox worker failed with HTTP ${response.status} (${contentType || "missing content type"}); headers=${diagnostics}.`);
    process.exitCode = 1;
  } else if (!contentType.includes("application/json")) {
    console.error(`Stripe sandbox worker failed: expected application/json, received ${contentType || "missing content type"}; headers=${diagnostics}.`);
    process.exitCode = 1;
  } else {
    let payload;
    try { payload = JSON.parse(body); } catch { payload = null; }
    if (!payload || payload.status !== "ok" || !Number.isInteger(payload.inbox) || !Number.isInteger(payload.submitted)) {
      console.error("Stripe sandbox worker failed: response JSON did not match the worker contract.");
      process.exitCode = 1;
    } else {
      console.log(`Stripe sandbox worker completed: ${JSON.stringify({ status: payload.status, busy: Boolean(payload.busy), inbox: payload.inbox, submitted: payload.submitted })}`);
    }
  }
}
