# Pass F2 staging hardening report

Date: 2026-12-23

Status: **Implemented for staging review; live-money activation is not authorized**

Pass F2 hardens the existing staging code and hosted Supabase project. Marketplace discovery, live payment collection and live payouts remain disabled. No Stripe account settings or Nyoni Studios operations were modified.

## Delivered

### Notification integration hardening follow-up

- Added migration `20261224033113_f2_notification_worker_rpcs.sql`, creating the dedicated `beauty_notification_worker` role as `NOLOGIN`, `NOINHERIT`, `NOBYPASSRLS`. The dispatcher now uses restricted claim/sent/failed RPCs and never directly reads `auth.users` or notification tables.
- Added a service-role-only `public.resend_webhook_ingest` wrapper and a dedicated Supabase Edge Function receiver at `/functions/v1/resend-webhook`. Resend can reach this receiver without a Vercel bypass URL; the receiver validates Svix signatures before calling the database wrapper.
- Updated GitHub Actions to request a short-lived OIDC token and send `x-vercel-trusted-oidc-idp-token` to the protected Vercel dispatch route. Vercel Trusted Sources are supported on Hobby; the app-level `F2_CRON_SECRET` remains a second check.

These integration changes are committed but await owner dashboard configuration and a provider delivery test. They do not enable live payments.

### Security and operations

- Added an Upstash Redis-compatible distributed request limiter. It uses an atomic `INCR`/`EXPIRE` pipeline when `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` are configured, with a bounded fail-safe local limiter when they are absent or unavailable. Hosted Redis enforcement is implemented but not active until the owner provisions it.
- Applied migrations `20261223231136_pass_f2_hardening`, `20261223231737_pass_f2_advisor_fix`, `20261223232754_pass_f2_pilot_controls`, `20261224033113_f2_notification_worker_rpcs` and `20261224033813_f2_resend_receiver_wrapper` to Supabase project `yexvdwjftmwnykexmgda`. Remote migration history matches all 21 repository migrations.
- Verified hosted RLS on `platform_ops.finance_executions`, `platform_ops.notification_delivery_events`, `platform_ops.operational_alerts` and `trust_ops.attachments`.
- Verified the hosted `booking-attachments` bucket is private, limited to 2 MB, and restricted to PNG/JPEG MIME types. F2 adds PNG/JPEG magic-byte validation before accepting an attachment and purges expired private objects before deleting metadata.
- Added operational alert records, redacted optional error-ingest reporting, audit entries for finance execution queueing, and worker-only claim/finish functions. Contested money actions still require finance-staff approval; AI has no final financial authority.
- Supabase security advisors show only the five intentional authenticated security-definer wrappers used by existing controlled RPCs. The F2 advisor migration removes anonymous/public execution grants from the RLS helper.

### Notifications

- Resend dispatch now stores the provider message ID, preserves idempotent outbox dedupe and retry behavior, and accepts signed Svix/Resend delivery, bounce, complaint and failure webhooks. Delivery events are unique by provider event ID and raise an operational alert on failure.
- Replaced the Vercel Hobby daily cron with `.github/workflows/notification-worker.yml`, scheduled every five minutes and available by manual dispatch. The worker remains inert until the owner configures `NOTIFICATION_DISPATCH_URL` and `F2_CRON_SECRET` GitHub secrets.
- Actual Resend delivery, retry against a live provider, bounce handling and webhook receipt remain **owner-configuration gates**. The dedicated receiver is implemented, but it has not been deployed or given its signing secret in this pass.
- SMS remains optional and disabled; no provider credentials or consent state was enabled.

### Financial operations

- Added `platform_ops.finance_executions` and the `finance_execution_queue` path for approved refunds, transfer reversals and post-payout deficits. Queueing requires a human-approved review, exact integer cents and an audit event; worker execution is claim/finish only and cannot bypass the review boundary.
- Existing payment and group suites continue to cover duplicate checkout, partial availability, refunds, disputes, chargebacks, payout returns, transfer reversals, exact-cent reconciliation and no advancement of unsettled funds. F2 adds database grant/RLS checks; no new real Stripe transaction was run.

### Invitation-only pilot controls

- Added fail-closed runtime gates: `F2_PILOT_ENABLED` (default `false`), `F2_PILOT_INVITE_ONLY` (default `true`), `F2_PILOT_REGIONS` (default `IA,MN`), `F2_PILOT_BOOKING_CAP` (default `100`) and `F2_PAYMENT_COLLECTION_SUSPENDED` (default `false`). Booking and group creation call the pilot gate; checkout and cash collection stop when the suspension switch is true.
- Added a hosted `pilot_booking_status` RPC that checks the business region, rolling 30-day booking count, allowed regions and cap. The pilot is not enabled in the deployed environment.

### Mobile and usability

- Playwright Chromium: all 10 existing browser tests passed, including customer, stylist, group privacy and accessibility flows at 320/390/768/1440 px.
- Playwright WebKit: all 10 tests passed after making the skip-link assertion portable to WebKit's keyboard-navigation preference behavior. This is an engine emulation, not a claim of a physical iPhone run.
- Android Chrome Pixel 7 emulation: the F2 mobile smoke passed for exact search, profile navigation and horizontal-overflow checks.
- Real iPhone Safari and real Android Chrome device testing, network throttling and assistive-technology testing remain owner UAT items.

## Verification

| Check | Result |
| --- | --- |
| `npm test` | **36 passed** |
| `npm run test:db` | **all Pass A–E2.5 suites passed; F2 hardening checks passed** |
| `npm run lint` | **passed** |
| `npm run typecheck` | **passed** |
| `npm run build` | **passed** |
| Chromium browser suite | **10 passed** |
| WebKit browser suite | **10 passed** |
| Pixel 7 / Android Chrome emulation | **1 passed** |
| Hosted migration history | **21/21 matched** |
| Hosted RLS/Storage inspection | **passed** |

## Unresolved owner actions and risks

1. Rotate the legacy Supabase API keys exposed in the earlier local CLI diagnostic. None were committed or sent to Vercel, but rotation is still required.
2. Revoke the temporary Vercel automation-bypass secret created by the protected smoke check under Project Settings → Deployment Protection.
3. Configure Upstash credentials before relying on distributed rate limiting across multiple instances; the current fallback is intentionally conservative but process-local.
4. Follow `NOTIFICATION_INTEGRATION_HARDENING.md`: set the dedicated role password/SSL URI, configure GitHub Trusted Sources/OIDC, deploy the Supabase Edge receiver, and configure Resend sender/domain, API key and webhook secret. Confirm bounce/complaint support and duplicate delivery behavior with provider test events.
5. Verify Supabase Auth redirect allow-list entries for the protected Preview URL in the dashboard. The public Auth settings endpoint was healthy, but the allow-list itself was not inferred from that endpoint.
6. Configure an error-ingest destination and on-call alert routing, or document an equivalent hosted monitor.
7. Run Storage backup/restore and retention-purge drills; assign recovery RTO/RPO owners. No backup or restore automation was enabled by F2.
8. Confirm whether the existing Nyoni Studios Connect account may be repurposed. No business activity, live credential or payout setting was changed.
9. Approve the Iowa/Minnesota invitation roster, pilot cap, support coverage, rollback trigger and payment-suspension operator. Keep all F2 gates off until those signoffs are complete.

## Explicit non-deliverables

- No live Stripe keys, real payments, customer payouts, live transfers or deployment to production.
- No marketplace discovery activation.
- No claim of actual Resend delivery or real-device Safari testing; both remain owner verification gates.
- No automatic or AI-controlled financial decision that removes money from a customer or professional.

See [PILOT_READINESS_CHECKLIST.md](PILOT_READINESS_CHECKLIST.md) and [NEXT_STEPS.md](NEXT_STEPS.md) for the review gate.
