# Favored legal framework V1

Drafted for owner approval. Effective date unset. Commercial launch is a separate decision.

## Agreement pack

| Draft | Purpose |
| --- | --- |
| [Customer Terms of Service](drafts/customer-terms.v1.md) | Accounts, marketplace role, bookings, conduct, access and consumer rights |
| [Independent Stylist Agreement](drafts/independent-stylist-agreement.v1.md) | Provider independence, qualifications, safety, fulfillment and payments |
| [Privacy and Cookie Policy](drafts/privacy-cookies.v1.md) | Information, vendors, rights, retention and children |
| [Payment, Cancellation and Refund Policy](drafts/payment-cancellation-refunds.v1.md) | Charges, cancellation, disputes, refunds and sponsored payments |
| [Customer Protection Policy](drafts/customer-protection.v1.md) | Reporting, timestamped requests, evidence and available assistance |
| [Stylist Protection Policy](drafts/stylist-protection.v1.md) | Payment disputes, evidence, no-shows and abuse |
| [Group Booking and Guardian Terms](drafts/group-guardian-terms.v1.md) | Individual terms, payment sponsorship and representation |
| [Loyalty Rewards Terms](drafts/loyalty-rewards.v1.md) | Earning, eligibility, treasury funding and disabled redemption |
| [Community Standards](drafts/community-standards.v1.md) | Acceptable use, honest reviews, enforcement and appeals |
| [Electronic Communications and Content Terms](drafts/electronic-communications-content.v1.md) | Electronic records, notification status, consent, content and takedowns |

## Hierarchy and safeguards

Apply mandatory law first, then applicable processor/network requirements, mandatory Favored terms, accepted stylist policies, then separately authorized amendments within that hierarchy. An amendment may change an agreed appointment detail within its authority. It cannot displace a higher-level requirement. New structured policies permit disclosed late fees within approved limits and reject rescheduling fees and contradictory cancellation settings. Data about a late assessment does not authorize a payment. Existing policy snapshots remain evidence of what was displayed when accepted. Free-text instructions require human review for unlawful or contradictory promises. No additional fee collection was added.

Support should use existing booking timelines, accepted quote and policy history, documented request timestamps, payment and refund records, messages and notification events. Record whether the customer submitted an action, Favored dispatched a message, a provider reported delivery or a user acknowledged it. Use the original request timestamp and the accepted cutoff in cancellation and rescheduling reviews.

## Data inventory checked against Phase 5

| Surface inspected | Observed data and constraints |
| --- | --- |
| Supabase auth, session and booking continuation | Email/account identity, confirmed session and authentication cookies, short-lived booking return cookie. Passwords are supplied to Supabase Auth. |
| Profiles, scheduling and intake | Studio and service details, region, service location, exact/private contact and appointment details, qualification facts, pricing and variations. |
| Trust and group workflows | Messages, reviews, case records and role-scoped private reference photos, group participant and invite data, sponsorship and representation attestations. Public portfolios use a different disclosure path from reference photos. |
| Stripe sandbox integration | Merchant and transaction identifiers, capability and verification requirements, refunds/disputes and payment statuses. Card collection uses Stripe Checkout. Do not infer what Stripe retains from this code. |
| Notifications and diagnostics | Opt-in after-visit follow-ups, booking communications, optional Resend/Twilio routing, provider delivery state, and an optional redacted operational error sink. No customer analytics SDK or continuous location capture was found in the inspected application source. Check deployed infrastructure settings, cookie headers and vendor logging separately. |
| Lifecycle and retention | Group reference pruning support and case/legal retention needs exist. An approved cross-vendor retention/deletion schedule, request identity checks and breach-response procedure are launch operations. |

## Operating the Legal Center

The public Legal Center lists effective agreements by immutable version and displays prior effective versions in the archive. Owners can prepare an exact draft at /admin/legal, inspect it, explicitly approve it and schedule a future effective time. Draft files remain in this folder for review. To import one, use the document’s heading as title, fill in the version and plain-language summary, and paste the body from its draft. Use a distinct version for each revised text. Approval rejects draft markers. Record a complete owner-controlled operating entity version with approved contacts before scheduling. Prospective versions retain immutable historical entity links. Only a future publication can be withdrawn.

A confirmed account must be assigned the existing staff system’s new legal_owner grant by an authorized database administrator. Support may track privacy requests. Legal owners can review documents, schedule publication, record enforcement and appeals, and look up or export acceptance records. Evidence exports are scoped by account, limited to the 500 most recent records, and audited. The case log records intake and review outcomes. An authenticated deletion request preserves outstanding obligations and enters HQ review. It does not itself delete records or restrict accounts. Use the existing trust tools and appropriate verification before acting on a case. Restrict access to approved personnel, communicate outcomes separately, and keep sensitive evidence in its original scoped system.

The acceptance ledger records account, version, context, reference, time and declared authority where applicable. Signup records the acceptance under the newly created account and email confirmation remains the access gate. Forms show exact version links with an unchecked affirmative control whenever agreements are effective. The ledger supplements existing quote acceptance and does not authorize a payment by itself. New actions verify current requirements. Previously accepted versions remain readable and their evidence remains intact. Material account-wide changes are also requested at future booking and provider activity. Reward terms have an available requirements context for future integration, with no redemption action enabled.

See the [decision register](OWNER_DECISIONS.md), [service eligibility matrix](STATE_ELIGIBILITY_MATRIX.md), [regulatory sources](REGULATORY_SOURCES.md) and [launch checklist](../launch-readiness/13_V1_LAUNCH_CHECKLIST.md).

## Local verification

Run `node scripts/test-legal-db.mjs` against the loopback Phase 5 Supabase database. The regression runs in a rolled-back transaction. It checks draft isolation, permissions, approval, scheduling, archives, registration evidence, current-version checks, guardian scope and export.

With the legal migration applied to a loopback database and no effective agreements, run `npx playwright test tests/e2e/legal.spec.ts`. The browser regression uses short-lived synthetic agreement versions, removes them at completion, and saves Legal Center and HQ screenshots at 1440, 768 and 390 px. It does not initiate payments.

For the approved operating rules and implementation status see the [decision matrix](APPROVED_POLICY_DECISION_MATRIX.md) and [enforcement matrix](LEGAL_ENFORCEMENT_MATRIX.md).
