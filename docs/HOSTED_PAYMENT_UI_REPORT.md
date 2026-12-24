# Hosted sandbox payment UI report

## Result

The missing hosted payment journey was repaired using the existing C2/E2.5 ledger and Stripe adapter. No parallel payment system was added. Live payments, live payouts, marketplace discovery and pilot access remain disabled.

## Audit findings

- `/pro/earnings` called `notFound()` when a professional had no local seller row, which produced the Page unavailable screen on a newly connected hosted account.
- The professional workspace had no hosted Connect onboarding/readiness entry point. Seller enrollment had previously been available only through local/admin tooling.
- The customer booking panel was gated on an active seller and the normal quote-acceptance control remained the only visible action. There was no hosted-shaped price breakdown or sandbox Checkout entry before financial confirmation.
- The underlying C2/E2.5 Checkout, webhook, worker, ledger, settlement and payout code was present and remains the only payment implementation.

## Implemented

- Added authenticated, owner-scoped Connect sandbox onboarding and readiness refresh from **Trust and payment readiness** and **Sandbox earnings**.
- Added non-destructive seller registration/readiness RPCs in migration `20261224150000_hosted_stripe_sandbox_ui.sql`; they do not expose `auth.users`, service-role credentials or arbitrary seller updates.
- Repaired Earnings so an un-enrolled professional sees an actionable onboarding panel rather than a 404. Enrolled professionals see pending and available funds, payout restrictions, transaction history, refund state and receipt links.
- Added customer-visible service price, deposit, single protection fee and remaining-balance breakdown. Deposit Checkout is the acceptance path only for an enrolled sandbox seller; scheduling-only bookings retain the existing quote acceptance path.
- Added pending verification, failed/expired retry messaging and post-completion remaining-balance Checkout using the existing idempotent actions.
- Added receipt URL persistence through the existing provider-sync path after the migration is applied.

## Verification

- `npm test`: 37 passing.
- `npm run lint`: passing.
- `npm run typecheck`: passing.
- `npm run build`: passing locally.
- `npm run test:e2e`: 12 passing, including the new mobile quote-breakdown/Checkout-entry test, booking regression, invitation privacy, accessibility, responsive layouts and Android Chrome emulation.
- Targeted `scripts/test-stripe-sandbox-db.mjs`: 7 passing, covering signed Checkout capture, expired holds/refunds, cancellation refunds, settled-only transfers, instant payout guards and dispute reversals. The full `npm run test:db` chain also passed its public, booking, finance, Stripe sandbox, trust and group infrastructure sections; its pre-existing group-pay fixture is not isolated from stale local plans and reported 12 expired plans instead of the one created by that test. No hosted data was changed by this local-only failure.
- Commit: `a124a52`.
- Protected staging alias: `https://beauty-booking-staging-preview.vercel.app`.
- The stable alias points to ready deployment `dpl_BKnpre42vnjSXpas16DCmhqy2Wbw` with Vercel Authentication enabled and zero protection-bypass secrets.
- A newly submitted Preview-target build failed before runtime because the Preview environment is missing the public Supabase URL/key. The protected staging project’s production-target deployment built the same commit successfully using its existing staging configuration and is the deployment pinned to the stable staging alias. This is not a live-money or production-business deployment.

## Owner actions before hosted Checkout testing

1. Apply `20261224150000_hosted_stripe_sandbox_ui.sql` to Supabase project `yexvdwjftmwnykexmgda` (the local CLI/connector in this session did not have permission to apply hosted DDL).
2. Verify the stable staging deployment has the hosted Supabase public URL/key in the target environment. Keep `LIVE_PAYMENTS_ENABLED=false`, `MARKETPLACE_DISCOVERY_ENABLED=false`, `F2_PILOT_ENABLED=false` and SMS disabled.
3. In the professional UI, link the existing Stripe **test-mode** connected account, complete hosted test onboarding, return to the app and refresh readiness.
4. Use an invitation-only booking, request a quote, open the customer booking, choose **Open sandbox deposit checkout**, pay with `4242 4242 4242 4242`, return to the app, run the protected worker and verify the sanitized JSON response. Complete the appointment and repeat for the remaining balance.

The worker health response alone is not a transaction proof. No hosted charge, transfer or payout is claimed until the owner completes that real test-card walkthrough and the signed event is reconciled in the hosted ledger.
