const token = process.env.VERCEL_TRUSTED_OIDC_IDP_TOKEN?.trim();
const expectedAudience = process.env.VERCEL_OIDC_AUDIENCE?.trim();
const expectedRepository = process.env.GITHUB_REPOSITORY?.trim();
const expectedIssuer = "https://token.actions.githubusercontent.com";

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
const expectedWorkflowPath = process.env.VERCEL_EXPECTED_WORKFLOW?.trim() ?? ".github/workflows/notification-worker.yml";
const expectedWorkflowSuffix = `${expectedWorkflowPath}@refs/heads/main`;
const repositoryMatches = claims.repository === expectedRepository;
const issuerMatches = claims.iss === expectedIssuer;
const [expectedOwner, expectedRepo] = expectedRepository.split("/");
const subjectMatches = typeof claims.sub === "string" &&
  claims.sub.startsWith(`repo:${expectedOwner}@`) &&
  claims.sub.includes(`/${expectedRepo}@`) &&
  claims.sub.endsWith(":ref:refs/heads/main");

if (!audienceMatches || !repositoryMatches || !issuerMatches || !subjectMatches || !workflowRef.endsWith(expectedWorkflowSuffix)) {
  console.error(JSON.stringify({
    iss: claims.iss ?? null,
    sub: claims.sub ?? null,
    aud: claims.aud ?? null,
    repository: claims.repository ?? null,
    workflow_ref: claims.workflow_ref ?? null,
    ref: claims.ref ?? null,
    matches: { audienceMatches, repositoryMatches, issuerMatches, subjectMatches, workflowRefMatches: workflowRef.endsWith(expectedWorkflowSuffix) },
  }));
  console.error("GitHub OIDC claims did not match the configured Vercel Trusted Source.");
  process.exit(1);
}

console.log(JSON.stringify({
  iss: claims.iss,
  aud: claims.aud,
  sub: claims.sub,
  repository: claims.repository,
  workflow_ref: claims.workflow_ref,
  ref: claims.ref,
}));
