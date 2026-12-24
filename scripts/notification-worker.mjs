const url = process.env.NOTIFICATION_DISPATCH_URL?.trim();
const secret = process.env.F2_CRON_SECRET?.trim();
const oidc = process.env.VERCEL_TRUSTED_OIDC_IDP_TOKEN?.trim();
let dispatchUrl;
try {
  dispatchUrl = url ? new URL(url) : null;
} catch {
  dispatchUrl = null;
}

if (!dispatchUrl || dispatchUrl.protocol !== "https:" || dispatchUrl.pathname !== "/api/internal/notifications/dispatch" || dispatchUrl.search || dispatchUrl.hash || dispatchUrl.username || dispatchUrl.password) {
  console.error("NOTIFICATION_DISPATCH_URL must be an HTTPS URL ending in /api/internal/notifications/dispatch.");
  process.exitCode = 78;
} else if (!secret || !oidc) {
  console.error("NOTIFICATION_DISPATCH_URL, F2_CRON_SECRET and the GitHub OIDC token are required; worker is intentionally not configured.");
  process.exitCode = 78;
} else {
  const headers = {
    "x-notification-authorization": `Bearer ${secret}`,
    Accept: "application/json",
    "Cache-Control": "no-store",
    "x-vercel-trusted-oidc-idp-token": oidc,
  };
  const response = await fetch(dispatchUrl, {
    method: "POST",
    headers,
    redirect: "manual",
  });
  const body = await response.text();
  const contentType = response.headers.get("content-type")?.toLowerCase() ?? "";
  const diagnostics = JSON.stringify({
    contentType: contentType || null,
    xVercelError: response.headers.get("x-vercel-error"),
    xVercelId: response.headers.get("x-vercel-id"),
    xMatchedPath: response.headers.get("x-matched-path"),
    xNotificationAuthDebug: response.headers.get("x-notification-auth-debug"),
    xNotificationErrorStage: response.headers.get("x-notification-error-stage"),
    xNotificationEnvDebug: response.headers.get("x-notification-env-debug"),
    xNotificationDispatchDebug: response.headers.get("x-notification-dispatch-debug"),
    locationPresent: Boolean(response.headers.get("location")),
    body: body.slice(0, 240),
  });

  if (response.status >= 300 && response.status < 400) {
    console.error(`Notification worker failed: unexpected redirect (HTTP ${response.status}). Check Vercel Trusted Sources and the OIDC audience/claims.`);
    process.exitCode = 1;
  } else if (!response.ok) {
    console.error(`Notification worker failed with HTTP ${response.status} (${contentType || "missing content type"}); headers=${diagnostics}.`);
    process.exitCode = 1;
  } else if (!contentType.includes("application/json")) {
    console.error(`Notification worker failed: expected application/json, received ${contentType || "missing content type"}.`);
    process.exitCode = 1;
  } else {
    let payload;
    try {
      payload = JSON.parse(body);
    } catch {
      console.error("Notification worker failed: response was not valid JSON.");
      process.exitCode = 1;
      payload = null;
    }

    if (payload && (payload.status !== "ok" || !Number.isInteger(payload.claimed) || !Number.isInteger(payload.dispatched))) {
      console.error("Notification worker failed: response JSON did not match the dispatch contract.");
      process.exitCode = 1;
    } else if (payload) {
      console.log(`Notification worker completed: ${JSON.stringify({
        status: payload.status,
        claimed: payload.claimed,
        dispatched: payload.dispatched,
      })}`);
    }
  }
}
