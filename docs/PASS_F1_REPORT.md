# Pass F1 implementation report

Date: 2026-12-23

Scope: staging readiness, security and trust operations only.
Live money, live Stripe keys, customer payouts and marketplace discovery remain disabled.

## Delivered

### Deployment and secrets

- Added `F1_DEPLOYMENT_ENV` (`local`, `staging`, `production`) and fail-closed checks for live payments, discovery, HTTPS hosted origins and complete SMS configuration.
- Removed all real-looking Supabase/Stripe values from the tracked `.env.example`; local secrets remain in ignored `.env.local`.
- Added `vercel.json` with a daily staging notification worker schedule. Vercel Hobby permits daily cron jobs only; production should use an external scheduler or a Vercel plan that supports the desired five-minute cadence. The worker returns `503` until the server-only database/provider secrets are configured.
- Added hosted security headers: `X-Content-Type-Options`, `X-Frame-Options`, `no-referrer`, `Permissions-Policy`, HSTS and a narrowly scoped CSP. Invite and group URLs remain `private, no-store`.
- Added a bounded request limiter in the Next proxy. Hosted defaults protect auth and mutation paths; local development has a larger bucket so Mailpit/browser suites are not throttled. The report still requires Vercel Firewall or shared Redis enforcement for multi-instance production.

### Notifications

- Added `platform_ops.notification_outbox` and `notification_preferences`, with unique dedupe keys, queued/sending/sent/failed/opted-out states, retry backoff, stale-worker recovery and audit-friendly payload references.
- Database triggers enqueue email notifications for booking confirmation, cancellation, rescheduling, quote modification, group confirmation/cancellation/revision and finance-review changes.
- Added a server-only Resend dispatcher with idempotency keys and a protected `/api/internal/notifications/dispatch` route. It never reports delivery when credentials are missing or a provider rejects the message.
- Added SMS preparation through Twilio with an explicit consent timestamp, E.164 phone validation and opt-out state. SMS is disabled by default and is never sent merely because a phone number exists.

### Attachments

- Preserved the existing participant-scoped inline attachment behavior for local compatibility.
- Added SHA-256 metadata, one-year default retention, a two-year maximum, a private `booking-attachments` Storage bucket definition and an expiry-aware `attachment_read` function. The API returns no attachment after retention expiry and keeps `no-store`/`nosniff` headers.
- Added `platform_ops.purge_expired_attachments()` for a scheduled worker. Hosted scheduling still needs to be enabled by the deployment owner.

### Human finance review

- Added immutable `platform_ops.finance_reviews` and `finance_review_events` records for group refunds, group adjustments and post-transfer adjustments.
- Organizers, stylists and support can submit a request; only a finance-staff role can approve or reject it. Approval only authorizes a separate controlled worker—no SQL function or AI path automatically removes money.
- Added an admin queue and human decision form with audit entries and participant notifications.

### Mobile and disclosure checks

- Existing browser coverage passed at 320, 390, 768 and 1440 px, including group privacy and booking flows.
- A direct Pixel 7/Android Chrome emulation smoke test passed for the home surface and horizontal-overflow check.
- Playwright WebKit is not installed in this workspace, so an actual iPhone Safari engine run remains an explicit staging QA item. This is not being represented as completed.
- Existing professional/payment-readiness screens continue to show sandbox/restricted status, payout restrictions and human-review reasons; no customer-facing copy was changed to imply guaranteed payout timing.

## Verification

| Check | Result |
| --- | --- |
| `npm test` | **33 passed** |
| `npm run test:db` | **all Pass A–E2.5 suites passed** (10 + 12 + 5 + 7 + 6 + 9 + 7 tests) |
| `npm run typecheck` | **passed** |
| `npm run lint` | **passed** |
| `npm run build` | **passed** |
| `PASS_A_BROWSER_CHANNEL=chrome npm run test:e2e` | **10 passed** at 320/390/768/1440 and group flows |
| Android Chrome emulation | **passed** home surface and overflow check |
| iPhone Safari/WebKit | **not run: browser binary not installed** |
| hosted Vercel deployment | **not run: project env write permission denied and staging Supabase target unavailable** |

The local migration was applied incrementally with `supabase db push`; no local database reset was used.

## Stripe account decision

The beauty marketplace should use a **separate Stripe platform account** from Nyoni Studios' existing live operations. A shared account would mix merchant identity, Connect liability, reporting, webhook secrets and payout controls. F1 therefore creates no live Stripe connection and keeps the existing sandbox-only architecture isolated. A separate beauty Stripe account and separate sandbox/test environment require explicit owner approval in a later pass.

## Outstanding blockers and risks

1. A dedicated hosted Supabase staging project/branch and its owner-selected organization are missing.
2. Vercel project-environment write permission is missing for the connected integration; the project exists but has no deployment or variables.
3. Resend sender/domain, notification database connection, cron secret and optional Twilio account still need owner provisioning.
4. WebKit/iPhone Safari QA needs a machine with the Playwright WebKit binary or a real-device test.
5. The in-memory proxy limiter is only a local/edge guard; production needs Vercel Firewall and/or a shared rate-limit service.
6. Hosted Storage lifecycle scheduling and policy inspection are not complete.
7. No live payment, payout, customer funds or Nyoni Studios operation was modified.

## Production launch checklist (not authorized in F1)

- [ ] Create/select the dedicated beauty Stripe platform account and separate sandbox; confirm Connect liability, payout schedule, instant-payout eligibility and fee contract.
- [ ] Create a dedicated Supabase staging project, apply migrations, review RLS/security advisors, configure Auth redirects and private Storage lifecycle.
- [ ] Configure Vercel Preview secrets as encrypted variables; verify no `NEXT_PUBLIC_*` secret; enable SSO/password protection and Firewall rate limits.
- [ ] Verify Resend domain, bounce/complaint handling, outbox retries, cron authorization and notification preference screens.
- [ ] Verify Twilio consent/STOP handling and legal SMS disclosures before enabling SMS.
- [ ] Run iPhone Safari/WebKit, Android Chrome, accessibility, security, DB and exact-cent reconciliation suites against staging.
- [ ] Complete human finance-review drills for refunds, reversals, chargebacks, payout returns and insufficient funds.
- [ ] Keep `LIVE_PAYMENTS_ENABLED=false`, `MARKETPLACE_DISCOVERY_ENABLED=false` and customer payouts disabled until a separately approved live-money pilot.
