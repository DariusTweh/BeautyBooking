# Pass D implementation report

Pass D adds trust workflows to the existing Next.js and Supabase app. Marketplace discovery stays disabled. Stripe remains sandbox-only, and Pass E and deployment remain outside this change.

## Pilot commission

New payment snapshots use `final_balance_first`. On a qualifying first appointment, the worker assesses 15% of labor up to $40 once per customer and business. The worker considers a successfully settled final service installment first. It can use an unreleased deposit remainder only after the final installment settles. Deposits already released are never clawed back to collect commission. For a booking paid fully at checkout, the settled service portion is the only installment. A failed or unpaid final balance creates no advance and does not trigger a later debit against a released deposit. Existing payment snapshots keep their earlier policy.

The worker still requires trusted marketplace introduction evidence and a qualifying completion. Direct, exact-name, invite, existing, imported, repeat, ambiguous and disputed relationships earn no commission. Participant input cannot create trusted introduction evidence. Attribution appeals can exclude uncollected commission. An existing collection or committed transfer requires separate financial reconciliation rather than a silent balance edit.

The local database test exercises a $200 labor appointment with the provider fixture’s $52.99 deposit-plus-protection collection and $150.00 final balance. The first settled release pays the stylist $48.26 while the balance remains pending. The final installment deducts the $30.00 commission and $4.65 processing fee after it settles, releasing $115.35. Platform and seller allocations stay in whole cents.

## Trust and support

| Area | Implemented behavior |
| --- | --- |
| Professional checks | The professional can submit a reference for human review. Public profiles show separate identity, license, registration or exemption, and insurance states. Status and public scope reflect staff decisions and expiry. Insurance verification requires a future expiry. Private verification references and staff reasons stay out of the public projection. |
| Payment readiness | The professional workspace shows sandbox connection, restrictions, and review cases separately from verification. Before new hosted checkout, the server checks that the connected test account is still eligible for payouts and transfers. Unverified professionals can still use scheduling on published profiles. No test credential creates a public identity badge. |
| Messages and agreements | Booking conversations are restricted to the customer and business owner. Messages are append-only and retry-safe. A message can include a private PNG or JPEG up to 200 KB. Downloads are authorized per booking and sent as attachments. Accepted quote versions and booking events remain immutable, with the earlier accepted terms available in booking history. |
| Reports and reviews | Customers and stylists can submit support, safety, dispute or refund reports from their booking. Safety and service reports are private to the reporter and support staff. Signed-in visitors can report impersonation on a public profile without booking. A customer can publish one review for a completed booking. Public reviews reveal no account ID. |
| Cases and evidence | Participants can add timestamped evidence to a shared financial case. Staff can review case evidence and a timeline of booking events, cancellations, no-shows, captured amounts, refund transitions and chargeback transitions. Stripe remains authoritative for posted outcomes. Dedicated references and the in-app notification outbox make acknowledgement and status changes visible. |
| Payout restrictions | An open financial case restricts new transfer and payout activity for that booking. The worker rechecks at dispatch under the same per-booking lock used for human decisions. Other booking lots remain eligible subject to the existing provider checks. Earnings shows the case link and reason, provider chargebacks and refunds, and account-wide provider pauses separately. |
| Staff permissions and audit | Support can view and resolve non-financial cases. Verification staff can decide pending verification requests. Finance can review financial cases, exclude uncollected attribution, and authorize one scoped refund through the existing sandbox outbox. An independent human actor and written reason are required. Sensitive case and queue reads and reviewer actions are audited. Roles are assigned through local database administration. |

The app does not use AI to decide or submit contested money actions. It retains the existing sandbox reconciliation rules for uncontested cancellations, expired or duplicate captures, and processor-final outcomes. A case approval is recorded as queued until the processor confirms the refund. A failed or uncertain refund is flagged for review. The workflow currently authorizes at most one refund operation per charge. Partial follow-ups, reversals of prior commission collections and processor dispute submissions require separate manual reconciliation.

## Verification

- Full local suite on Node.js 24: 30 unit tests, 40 recorded PostgreSQL checks and 9 Playwright browser regressions. The browser flow includes messaging, a private service report and blocked staff access for a regular customer.
- Pass D database tests cover participant and cross-account isolation, private image access, one-time review eligibility, expired-state handling by stored check expiry, approval roles, idempotent case decisions, booking-scoped holds and commission collection order. A mocked Stripe client exercised the actual worker’s handling of a human-authorized refund, provider status history and receipt notifications.
- Both migrations applied to the existing local Supabase database and to a fresh named local stack. PostgreSQL regression checks also ran against the fresh stack. Lint, type checking, the production build, Supabase warning-level advisors and npm audit passed.
- The previous real Stripe sandbox run remains documented in Pass C2. Pass D verification used local fixtures for the new human-decision and provider-transition paths. No new real or sandbox payment was submitted in this pass.

## Decisions before live work

Confirm the service- and jurisdiction-specific verification standards, secure external evidence review and retention policy, production staff assignment and stronger authentication, and notification delivery policy. The local attachment flow uses private PostgreSQL storage, access checks and download headers. Production storage, malicious-file scanning and retention remain rollout decisions. The notification outbox delivers in-app updates. Email and SMS dispatch are outside this pass.

The original Pass C2 sandbox balance is still subject to Stripe’s settlement schedule. Live payments, marketplace discovery, group bookings and deployment remain gated. [Review handoff](NEXT_STEPS.md)
