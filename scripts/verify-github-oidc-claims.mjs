const token = process.env.VERCEL_TRUSTED_OIDC_IDP_TOKEN?.trim();
const expectedAudience = process.env.VERCEL_OIDC_AUDIENCE?.trim();
const expectedRepository = process.env.GITHUB_REPOSITORY?.trim();

if (!token || !expectedAudience || !expectedRepository) {
  console.error("OIDC claim verification variables are missing.");
  process.exit(78);
}

const parts = token.split(".");
if (parts.length !== 3) {
  console.error("GitHub OIDC token was not a JWT.");
  process.exit(1);
}

let claims;
try {
  claims = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
} catch {
  console.error("GitHub OIDC token payload was not valid JSON.");
  process.exit(1);
}

const audienceMatches = Array.isArray(claims.aud)
  ? claims.aud.includes(expectedAudience)
  : claims.aud === expectedAudience;
const workflowRef = typeof claims.workflow_ref === "string" ? claims.workflow_ref : "";
const expectedWorkflowSuffix = ".github/workflows/notification-worker.yml@refs/heads/main";
const repositoryMatches = claims.repository === expectedRepository;

if (!audienceMatches || !repositoryMatches || !workflowRef.endsWith(expectedWorkflowSuffix)) {
  console.error("GitHub OIDC claims did not match the configured Vercel Trusted Source.");
  process.exit(1);
}

console.log(JSON.stringify({
  aud: claims.aud,
  repository: claims.repository,
  workflow_ref: claims.workflow_ref,
  ref: claims.ref,
}));
