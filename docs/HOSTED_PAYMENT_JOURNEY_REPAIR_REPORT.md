# Hosted payment journey repair report

## Scope

This repair is limited to the protected staging Stripe sandbox journey. Live Stripe keys, live payments, live payouts, marketplace discovery and external pilot access remain disabled.

## Root causes fixed

- The earnings page treated a missing seller row as a dead end and requested a manually supplied account ID. It now renders payment readiness, zero-transaction balances and payout history, and creates the account server-side.
- `startSandboxConnect` skipped database registration when Stripe already reported an account as ready. The ready branch now verifies the account and upserts the business association under a transaction/advisory lock.
- New sandbox accounts use Stripe Connect Express (Accounts v2); existing approved v1 Express accounts are inspected and reused. Ready accounts receive an Express Dashboard link.
- The old authenticated seller RPCs are revoked. Association and readiness mutations run through the restricted worker connection, not client-controlled parameters.
- Confirmed-but-unpaid sandbox test bookings now have a constrained recovery checkout that preserves the accepted quote, time and booking state and can only be used by the authenticated customer.
- Payment status loading no longer falls back to an empty state. The booking and earnings pages show actionable unavailable states and emit sanitized server logs.
- The customer UI explicitly distinguishes scheduling-only bookings from payment-required bookings. Payment-required quotes present an “Accept quote and pay deposit” Stripe Checkout action; signed capture remains the only path that confirms the quote. Balance checkout remains available only after completion.

## Migration

`supabase/migrations/20261224170000_hosted_payment_journey_repair.sql` revokes browser access to mutable seller RPCs, grants the restricted worker only the seller columns it needs, adds the confirmed-booking recovery function, and extends signed capture reconciliation for the recovery path. It was applied to the local Supabase test database successfully. The production Vercel environment contains a reachable hosted worker URI, but that role correctly receives `permission denied for schema stripe_sandbox` when asked to apply DDL. The available Supabase connector also returns `MCP error -32600: You do not have permission` and the local CLI exits with code 137. The migration must therefore be run once by the Supabase project owner/postgres migration path.

## Verification

- `npm run typecheck` — passed
- `npm run lint` — passed
- `npm test` — 37 passed
- `npm run build` — passed
- `npm run test:e2e` — 12 passed (including mobile sandbox quote/checkout UI)
- Targeted Stripe sandbox database suite — 7 passed
- Full database suite — existing group-pay fixture contamination remains: the unpaid-guest test observes 12 stale plans instead of its isolated 1. No payment-journey assertion failed; the suite is not reported fully green until the fixture cleanup is isolated.

## Hosted verification status

The protected browser bridge was unavailable in this session, so an authenticated staging customer could not be driven through Stripe Checkout and the resulting earnings row could not be independently observed. This is intentionally not claimed as end-to-end hosted payment success. Before review is closed, the owner must apply/verify the migration, open the protected staging site with both authenticated accounts, complete one Stripe test-card deposit, wait for the signed worker reconciliation, and verify the stylist’s earnings transaction/pending balance.
