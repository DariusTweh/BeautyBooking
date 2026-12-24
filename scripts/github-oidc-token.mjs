const requestUrl = process.env.ACTIONS_ID_TOKEN_REQUEST_URL?.trim();
const requestToken = process.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN?.trim();
const audience = process.env.VERCEL_OIDC_AUDIENCE?.trim();

if (!requestUrl || !requestToken || !audience) {
  console.error("GitHub OIDC runtime variables are missing.");
  process.exit(78);
}

const separator = requestUrl.includes("?") ? "&" : "?";
const response = await fetch(`${requestUrl}${separator}audience=${encodeURIComponent(audience)}`, {
  headers: {
    Accept: "application/json; api-version=2.0",
    Authorization: `bearer ${requestToken}`,
  },
});

if (!response.ok) {
  console.error(`GitHub OIDC token request failed with HTTP ${response.status}.`);
  process.exit(1);
}

const body = await response.json();
if (!body || typeof body.value !== "string" || body.value.length < 20) {
  console.error("GitHub OIDC token response was malformed.");
  process.exit(1);
}

const token = body.value;
process.stdout.write(`::add-mask::${token}\n`);
if (!process.env.GITHUB_OUTPUT) {
  console.error("GITHUB_OUTPUT is unavailable.");
  process.exit(78);
}
const { appendFileSync } = await import("node:fs");
appendFileSync(process.env.GITHUB_OUTPUT, `token=${token}\n`, { encoding: "utf8" });
