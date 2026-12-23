# Pass F1 review and next steps

[Pass F1 implementation report](PASS_F1_REPORT.md) · [Staging deployment report](STAGING_DEPLOYMENT_REPORT.md) · [Pass E2.5 report](PASS_E2_5_REPORT.md) · [Payment architecture](PAYMENT_ARCHITECTURE.md) · [Approved blueprint](Beauty_Marketplace_Product_Blueprint_v0.2.md)

Pass F1 is implemented locally and ready for review. The local Supabase database was migrated incrementally, all prior suites remain green, and no live Stripe key, live payment, payout, marketplace discovery or Nyoni Studios operation was enabled.

## What is ready

- Fail-closed local/staging/production environment model and security headers.
- Protected notification outbox with email dispatch, retries, dedupe and SMS consent/opt-out preparation.
- Private attachment retention and expiry checks.
- Human-only finance review queue for contested group refunds and post-transfer adjustments.
- Hosted Supabase project `yexvdwjftmwnykexmgda` linked and all 16 migrations applied; Vercel Preview is deployed at the protected alias `https://beauty-booking-staging-preview.vercel.app` with all payment/discovery/SMS gates disabled.
- Regression and browser coverage recorded in `PASS_F1_REPORT.md`.

## Required review decisions

1. Keep Supabase project `yexvdwjftmwnykexmgda` isolated from Nyoni Studios' production operations.
2. Provision encrypted Preview notification variables (`F1_NOTIFICATION_DATABASE_URL`, `F1_CRON_SECRET`, Resend sender/key and optional Twilio credentials) only after sender/domain and retention decisions are approved.
3. Approve the notification provider choices (Resend sender/domain and optional Twilio account) and retention-purge schedule.
4. Confirm that the beauty marketplace will have its own Stripe platform account and separate sandbox before any live-money pilot.
5. Provide an iPhone Safari/WebKit QA environment or accept that item as a staging gate.
6. Rotate the Supabase legacy API keys and revoke the temporary Vercel automation-bypass secret created for the protected smoke check.

## Next authorized pass

After these decisions, the next pass may connect the dedicated staging Supabase project, apply migrations through CI, configure Vercel Preview secrets, run the notification worker against a test sender, verify Storage lifecycle policies, and execute the full mobile/security/reconciliation checklist. The current Hobby staging deployment runs the notification cron daily; choose an approved production scheduler or Vercel plan for the intended five-minute cadence.

Do not authorize live payment keys, customer payouts, marketplace discovery or production deployment from this document. Stop for review before a live-money pilot.
