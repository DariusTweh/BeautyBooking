# Favored hosted sandbox acceptance report

Status: INCOMPLETE

Starting deployed and GitHub main commit: cfefcd1a1aa6eb26b95a430aa1b5a9ea10a57939.
GitHub and Vercel production matched release 18cb3dc7fc32161dfd4ae1754a93b6609d7e5ffb at verification. Production URL: https://beauty-booking-staging-beta.vercel.app.

Supabase recorded migrations 20261230185315 and 20261230185445. A local, access-restricted backup was saved before the hosted change.

## Source inventory

The public Acuity catalog exposes 80 priced and timed services, 12 source categories, 33 add-ons and 994 service-to-add-on references. Demo Test now has all 80 source services, all 33 add-ons, and all 994 associations. Seven existing service rows were updated, 73 were inserted, and the original Wig installation was retained separately. All source category names are stored in service metadata alongside the existing Favored category. Structured source descriptions and form requirements still need reconciliation. Preparation text and wig deadlines are the approved demo settings.

A rolled-back second import preserved 81 services and 33 add-ons without duplicates. Hosted database checks passed all five requested price and duration examples for medium knotless braids and rejected simultaneous length or curl selections. Both individual and group authoritative pricing use the option validator. The service editor exposes group names, minimum and maximum counts, and eligible add-ons. Defaults, ordering and option-level availability controls remain incomplete. Late-fee disclosure is reduced to the base-price cap on lower-priced imported services. Guardian rules on imported children's listings are still descriptive.

## Verified provider state

The existing professional remains mapped to acct_1UsRAIPVE00Wpbwl. Stripe returned test mode, Full Dashboard, Stripe as fee and loss collector, active card and payout capabilities, and daily payouts. The application profile is published with invite-only visibility and is_demo=true. The profile remains invite-only.

## Acceptance register

- Source category, service, add-on and association counts: source data inspected.
- Service, price, duration and association import: HOSTED DATABASE VERIFIED. Source form and restriction extraction remains incomplete.
- Option groups, exclusivity and totals: HOSTED DATABASE VERIFIED for the five target totals and two conflict cases.
- Policy enforcement and scenario tests: IMPLEMENTED — NOT TESTED.
- Hosted Services and the booking preview service selector were checked in the signed-in Demo Test desktop workspace. The preview displayed Fictional demo. Tablet, mobile, customer booking journeys, HQ and payments remain unverified.
- Reward settlement and late-fee collection: NOT VERIFIED.
- Actual notification delivery: NOT VERIFIED.
- Financial reconciliation: NOT VERIFIED for new transactions.
- Local production build and all 59 unit tests passed. Hosted financial and browser acceptance remain separate.

No new financial transactions, appointments, customer accounts or connected accounts were created in this pass.

## Remaining defects and test access

- Demo Test is invite-only. Use a customer account that has redeemed a valid invitation for approval-required booking. The professional preview cannot submit appointments. In production, the instant action currently rejects private links and only resolves a statically configured merchant. Demo Test uses the hosted enrollment mapping. The requested private instant flow therefore still requires a compatible implementation and test.
- Add-on options are live. The listed options are founded on Acuity associations. The group assignments are Favored defaults inferred from the option names. The initial base choice is represented by no paid length selection.
- Child age and guardian attendance rules are still descriptive for these imports. Reward settlement, late-fee collection, actual notification delivery and financial reconciliation remain unverified.

## Resumption checklist

1. Reconcile source descriptions, structured restrictions and forms for each imported listing.
2. Complete hosted mobile and tablet checks with the demo flag enabled.
3. Complete option defaults, ordering, availability and full booking snapshot acceptance.
4. Complete structured policy enforcement and test pricing, duration, availability and concurrent booking behavior.
5. Apply tested migrations and deploy to main, then complete hosted desktop and mobile flows.
6. Execute the specified Stripe sandbox payments, refund and lifecycle scenarios, guardian and group scenarios, loyalty and fee tests, and actual permitted notifications.
7. Complete HQ, regression, visual and reconciliation evidence. Report genuine provider and owner dependencies.
