# Favored policy enforcement and reliability acceptance

## Baseline and scope

GitHub main and the hosted Favored alias started at `ec9151a50c71073e9a28e0563afeac46599bddaf`. Vercel reported READY for `dpl_WuXsVZNij3BndXUxXCmRmeJG7ABc`. The hosted database is `yexvdwjftmwnykexmgda`.

Application changes are in `958ea8ebb02295d6a7b2066c9aa8959b90f38d6b`. Vercel reported READY for `dpl_16DA7Tm6JmYF4wFL6gjnn6QBXbm7` on the hosted alias. Supabase recorded the forward migration as `20261231191712`. Before applying it, a TLS-verified PostgreSQL backup was written outside the repository with file mode `0600`. Its restore catalog contained 187 table-data entries.

The tests start from the existing policy snapshots, booking commands, invoice and Checkout revision checks, original-payer refund obligations, notification outbox, HQ cases, professional blocks, group participation review, and loyalty qualification. The previous acceptance reports contain the historical Stripe transactions.

## Changes

- The cancellation form shows the accepted deadline in the appointment time zone and previews the deposit refund, booking fee refund and retained deposit for a standard paid appointment. The cancellation event still determines eligibility when submitted. Prior refunds, prepayments and rewarded deposits fall outside the preview.
- Professionals can record arrival at the current server time. A professional-recorded arrival requires customer confirmation before it can support a late assessment. A recorded arrival prevents automatic confirmation of a conflicting no-show report through the appointment command. The existing support path accepts challenges to arrival evidence.
- A confirmed no-show releases the confirmed slot and queues a deduplicated reliability notice with the first-warning or request-only guidance.
- Restoration requires three consecutive successful completions after the relevant restriction and confirmed-incident cutoff, the 30-day minimum, payment settlement and clearance of relevant disputes. The restoration and no-show decisions share the account lock.

Migration `20270101090000_appointment_protection_enforcement.sql` extends the existing authorization boundaries and invoice workflow. The interface changes reuse the existing Favored panels and forms.

## Evidence

| Scenario | Classification | Result |
| --- | --- | --- |
| A, B, N | Local integration verified | Frozen policy, booking-window grace, a timely $150 deposit plus $2.99 fee obligation, and a late cancellation with $50 retained on the fixture's accepted terms. The forfeiture function capped a $150 disclosure and deposit at $100 on a $200 service. These refund records are synthetic. |
| C, D, E, F | Local integration and provider fixtures verified | Arrival at exactly 15 minutes was ineligible. A customer-confirmed professional arrival beyond grace allowed one $15 assessment. The fixture invoice combined a $50 balance and $15 assessment. Challenge paused the assessment and waiver returned the payable balance to $50. The requested five price points produced caps of $4, $7, $17, $25 and $25. Actual Checkout collection of the late fee is outstanding. |
| H, I, J, K, L, Q | Local integration verified | Challenge and dismissal, confirmed reports, reservation release, one warning outbox record, request-only enforcement, business-scoped blocking, unauthorized access rejection, and restoration timing were exercised. Refund replay, signed event handling and group consent used the existing fixtures. |
| O | Local integration with mocked Stripe capture | Confirmed a mixed-payment invoice after reconciling $55 electronic and $10 cash, then replayed customer confirmation. Exactly one qualifying progress row resulted. |
| Q, hosted database | Controlled hosted synthetic lifecycle verification | On existing synthetic appointment `732c266b-3673-496e-af48-6ea493ccf313`, an authorized customer read returned the completed appointment and a professional-only arrival action was denied. The retired RPC granted no execute privilege to authenticated users. The transaction was rolled back and zero hosted harness designations were enabled. |
| P | Blocked on approved allocation | A partial refund on a $47.99 customer charge plus a $2.01 supplement needs an approved rule for retained principal, supplement recovery, rounding, and entitlement treatment. The settlement remains eligible for finance review under existing code. No partial provider refund was issued. |
| G, M and hosted browser scenarios | Unverified in this run | Professional-delay enforcement and HQ paths exist. New end-to-end professional accountability decisions, all entry-point replays, and 1440, 768 and 390 px browser checks remain open. |

Local verification passed all 62 unit tests, the full database regression command, changed-file lint, TypeScript and the production build. The database suite used a private loopback copy of the existing PostgreSQL 17 Supabase stack on port 55432 with later migrations applied. The final hardening script reported that its optional Storage bucket check was disabled for that copy.

To reproduce, use a loopback Supabase database with repository migrations and seed data. Put `/opt/homebrew/opt/libpq/bin` on `PATH`, set `PASS_A_TEST_DB_URL` to the loopback connection, and run `npm run test:db`. The focused policy and invoice cases are in `scripts/test-favored-pass2-db.mjs` and execute through the suite's isolated runner. Run `npm test`, `npm run typecheck`, and `npm run build` from the same checkout.

## Open acceptance

The new hosted refund and late-fee provider references, rendered responsive browser results, and hosted mixed-payment workflow are pending. Further work is also needed on a resolved reliability appeal that reverses a confirmed incident, professional enforcement decisions, and paid late-fee refund allocation. Location assistance remains deferred. Commercial redemption is disabled.

Safari showed the public Demo Test booking page and a signed-out appointment view. Hosted interface acceptance needs a Demo Test professional session at `/sign-in?intent=stylist`, a designated synthetic customer session for the appointment and Checkout, and an authorized HQ reviewer for the case view. Sign in to each role on the existing hosted alias before inspecting the respective controls at 1440, 768 and 390 px.

For the partial reward-refund decision, specify how to treat a $10 refund on the $47.99 card payment. The customer would receive $10 from the original charge. Decide whether the merchant retains all $2.01 of the platform supplement, whether a proportional amount is returned to Favored, or whether a defined class of refund reverses the entire supplement. Define cent rounding and whether the same entitlement stays redeemed or returns to earned for that class. Stripe records the direct-charge refund and transfer reversal as separate operations. [Stripe direct-charge refunds](https://docs.stripe.com/connect/direct-charges.md?platform=web&ui=stripe-hosted) · [Stripe transfer reversals](https://docs.stripe.com/api/transfer_reversals)
