# Favored hosted sandbox acceptance report

Status: INCOMPLETE

Starting deployed and GitHub main commit: cfefcd1a1aa6eb26b95a430aa1b5a9ea10a57939.
Final deployed commit: unchanged. URL: https://beauty-booking-staging-beta.vercel.app.
Supabase project: yexvdwjftmwnykexmgda. No migrations or hosted data changes were made in this pass.

## Source inventory

The public Acuity page exposes 12 categories, 80 service records, 33 add-on records, and 994 service-to-add-on references. All 80 service records contain a price and duration. The machine-readable inventory records source IDs, categories, names, prices, durations and referenced add-on IDs. Import status remains unreconciled. The inventory does not yet capture descriptions, restrictions or forms, and it does not establish that all referenced add-ons are suitable for Favored.

The existing account has eight services and ten add-ons. The prior pass added seven representative services and retained one existing wig service. Seven mutually exclusive length and curl options remain unavailable in selection. Category and option reconciliation is pending.

## Verified provider state

The existing professional remains mapped to acct_1UsRAIPVE00Wpbwl. Stripe returned test mode, Full Dashboard, Stripe as fee and loss collector, active card and payout capabilities, and daily payouts. The application profile is published with invite-only visibility and is_demo=false. The behavior of is_demo has not been validated.

## Acceptance register

- Source category, service, add-on and association counts: source data inspected.
- Import reconciliation and full catalog import: NOT IMPLEMENTED.
- Option groups, exclusivity and server-side enforcement: FAILED — REQUIRES FIX.
- Policy enforcement and scenario tests: IMPLEMENTED — NOT TESTED.
- Hosted browser journeys, visual review, HQ review, and payment/refund flows: IMPLEMENTED — NOT TESTED in this pass.
- Reward settlement and late-fee collection: NOT VERIFIED.
- Actual notification delivery: NOT VERIFIED.
- Financial reconciliation: NOT VERIFIED for new transactions.
- Targeted automated regression, production deployment and hosted post-deployment checks: NOT PERFORMED.

No new financial transactions, appointments, customer accounts or connected accounts were created in this pass.

## Resumption checklist

1. Reconcile all 80 source records and 33 add-ons against current services, including descriptions, restrictions and per-service associations. Record actual import outcomes.
2. Back up affected hosted records and inspect existing demo-flag behavior before schema or account changes.
3. Implement and test professional option-group controls and authoritative selection enforcement, including historical snapshots.
4. Complete structured policy enforcement and test pricing, duration, availability and concurrent booking behavior.
5. Apply tested migrations and deploy to main, then complete hosted desktop and mobile flows.
6. Execute the specified Stripe sandbox payments, refund and lifecycle scenarios, guardian and group scenarios, loyalty and fee tests, and actual permitted notifications.
7. Complete HQ, regression, visual and reconciliation evidence. Report genuine provider and owner dependencies.
