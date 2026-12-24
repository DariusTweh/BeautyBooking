# Pass F2 review and next steps

[Pass F2 implementation report](PASS_F2_REPORT.md) · [Notification integration hardening](NOTIFICATION_INTEGRATION_HARDENING.md) · [Pilot readiness checklist](PILOT_READINESS_CHECKLIST.md) · [Pass F1 implementation report](PASS_F1_REPORT.md) · [Staging deployment report](STAGING_DEPLOYMENT_REPORT.md) · [Pass E2.5 report](PASS_E2_5_REPORT.md) · [Payment architecture](PAYMENT_ARCHITECTURE.md) · [Approved blueprint](Beauty_Marketplace_Product_Blueprint_v0.2.md)

Pass F2 staging hardening is implemented and ready for review. The hosted Supabase project has the F2 migrations, all prior suites remain green, and no live Stripe key, live payment, payout, marketplace discovery or Nyoni Studios operation was enabled.

## What is ready

- Fail-closed local/staging/production environment model and security headers.
- Protected notification outbox with email dispatch, retries, dedupe and SMS consent/opt-out preparation.
- Private attachment retention and expiry checks, including PNG/JPEG signature validation.
- Human-only finance review queue and exact-cent execution queue for contested group refunds and post-transfer adjustments.
- Hosted Supabase project `yexvdwjftmwnykexmgda` has all 21 migrations applied; the protected Vercel Preview remains the staging target with all payment/discovery/SMS gates disabled.
- F2 adds Redis-compatible distributed rate-limit enforcement, operational alerts/error reporting hooks, a signed Resend webhook, and invitation-only Iowa/Minnesota pilot gates.
- Regression, database, Chromium, WebKit and Android Chrome emulation coverage is recorded in `PASS_F2_REPORT.md`.
- The notification dispatcher now uses the dedicated `beauty_notification_worker` RPC role. GitHub Actions has the Trusted Sources/OIDC header path, and a dedicated Supabase Edge receiver is prepared for Resend so the protected Vercel application does not need a project-wide bypass URL.

## Required owner actions

1. Rotate the legacy Supabase API keys exposed during the earlier local diagnostic and revoke the temporary Vercel automation-bypass secret under Project Settings → Deployment Protection.
2. Keep Supabase project `yexvdwjftmwnykexmgda` isolated from Nyoni Studios' production operations and verify Auth redirect allow-list entries for the protected Preview origin.
3. Provision encrypted staging variables: `F1_NOTIFICATION_DATABASE_URL`, `F1_CRON_SECRET`, `RESEND_API_KEY`, `EMAIL_FROM`, `RESEND_WEBHOOK_SECRET`, `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`, and optional error-ingest credentials. Never place service-role or provider secrets in `NEXT_PUBLIC_*` variables.
4. Follow `NOTIFICATION_INTEGRATION_HARDENING.md` to set the dedicated notification-role password/SSL URI, configure Vercel Trusted Sources for GitHub Actions OIDC, deploy the Supabase Resend receiver, and add the GitHub/Vercel/Resend secrets. Then exercise the five-minute worker.
5. Verify the Resend sender/domain, Edge webhook endpoint, bounce/complaint policy and notification preference copy. Keep SMS disabled until provider configuration and consent/legal review are complete.
6. Run the private Storage lifecycle/restore drill and confirm the retention purge schedule; configure backups and recovery ownership.
7. Confirm that the beauty marketplace will have its own Stripe platform account and separate sandbox before any live-money pilot. No Stripe business setting was changed in F2.
8. Complete real-device iPhone Safari and Android Chrome UAT, invite the initial Iowa/Minnesota roster, choose a pilot cap, and assign support/on-call owners.

After these decisions, the next pass may configure encrypted staging secrets, run the notification worker against a test sender, verify Storage lifecycle policies and restore, and execute the invitation-only UAT checklist. Pilot gates are disabled by default and can be enabled only after the checklist is signed off.

## Hosted Stripe sandbox integration (owner review required)

`HOSTED_STRIPE_SANDBOX_REPORT.md` and [HOSTED_PAYMENT_UI_REPORT.md](HOSTED_PAYMENT_UI_REPORT.md) document the isolated staging receiver, worker and repaired hosted payment UI. Apply the new Supabase migrations (including `20261224150000_hosted_stripe_sandbox_ui.sql`), provision the restricted `beauty_sandbox_worker` login, deploy the `stripe-sandbox-webhook` Edge Function, create the Stripe **sandbox** webhook endpoint, and add the encrypted Vercel/GitHub sandbox variables. Then use the exact professional/customer navigation in those reports for the invitation-only test-card walkthrough. Require a signed webhook, a successful protected-worker JSON response, exact-cent reconciliation, and normal settlement/eligibility gates before testing refunds, transfers or payouts. Keep live keys, marketplace discovery, pilot enrollment and external access disabled.

Do not authorize live payment keys, customer payouts, marketplace discovery or production deployment from this document. Stop for review before a live-money pilot.

## Hosted payment journey repair (current review)

See [HOSTED_PAYMENT_JOURNEY_REPAIR_REPORT.md](HOSTED_PAYMENT_JOURNEY_REPAIR_REPORT.md). The local implementation now creates/reuses sandbox Connect associations server-side, exposes zero-transaction earnings/readiness and an Express Dashboard link, separates scheduling-only bookings, and provides a constrained recovery checkout for confirmed unpaid test bookings.

Before calling this complete, the owner must:

1. Apply and verify migration `20261224170000_hosted_payment_journey_repair.sql` on Supabase project `yexvdwjftmwnykexmgda` using an authorized migration path.
2. Deploy the latest commit to the protected staging alias and confirm the production-target environment contains the restricted worker database URI and sandbox Stripe variables.
3. As the professional, open `/pro/earnings`, create or refresh the sandbox Connect association, complete test onboarding if required, and verify the Express Dashboard button.
4. As the customer, open the confirmed unpaid test booking, use “Recover sandbox deposit checkout” (or accept a new quote with “Accept quote and pay deposit”), complete Stripe’s test-card Checkout, and wait for the signed webhook worker.
5. Verify the stylist earnings page shows the captured transaction and pending funds, then record the Checkout Session, charge and ledger IDs without exposing secrets.

The final hosted transaction remains an explicit review gate. Do not enable live money, marketplace discovery, external pilot access or production deployment.
