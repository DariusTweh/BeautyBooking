# Pass C2 implementation report

## Review status

The Stripe Connect sandbox adapter is implemented and tested against `nyoni.studio`. Express test seller `acct_1UpikNB6cvPz8u7v` completed hosted sandbox onboarding and Stripe enabled transfers and payouts on a manual schedule. A booking-linked test deposit and final balance were captured through Stripe Checkout. Stripe reported the deposit-funded stylist transfer and standard payout complete. The balance remains pending settlement, so its transfer has not been sent. A separate booking used Stripe’s immediate-availability test card and completed a $48.26 instant sandbox payout against its own settled funds. [Remaining provider checks](NEXT_STEPS.md)

## Implementation

| Area | Behavior |
| --- | --- |
| Checkout | A verified customer explicitly starts Stripe-hosted, USD card-only test Checkout from the current Pass B quote of an enrolled local business. The database freezes the service price, deposit credit, $2.99 booking protection fee, consent and hold deadline. The remaining balance is a separate checkout after completion. The deposit is capped at $50 and can be reduced slightly to leave a valid $0.50 card balance. |
| Hold and replay | Supabase remains authoritative for the booking hold. Stripe-hosted Checkout requires at least 30 minutes, so the adapter creates a hosted deadline of about 31 minutes and the worker explicitly expires open sessions at the actual booking deadline. A matching capture must reconcile while the hold is valid to confirm the booking. Captures discovered after expiry and verified extra captures are refunded. The scheduling-only route still works for quotes that have not entered sandbox checkout. |
| Webhooks and storage | The route verifies the raw body, timestamp and Stripe SDK signature. It rejects live events and accepts connected-account payout events only for mapped accounts. A private PostgreSQL inbox deduplicates event IDs and a durable outbox identifies operations. The worker rereads provider objects and verifies account, reference, mode and exact cents before applying money events. The dedicated local login has no access through PostgREST and limited grants on the payment schema. |
| Refunds and disputes | Sandbox cancellations, no-shows and expired holds route applicable captures to a full test refund. The worker avoids sending a refund on a disputed charge and records the processor’s fee, dispute debit and reinstatement evidence separately. A full refunded or lost charge can trigger recovery only from unspent funds on its original transfer. Partial external losses require review. Money already paid out can leave a platform loss. |
| Settlement and reconciliation | Each USD Stripe balance transaction keeps its gross, fee, net, availability, source and account reference. Journal lines balance in integer cents per account and transaction. The worker debits an actual proportional processing-cost share by installment with half-up cent rounding. It keeps protection out of seller releases and charges the approved 15% labor-only acquisition commission once per eligible buyer–professional relationship, capped at $40, with trusted introduction evidence. The inspection command reports unlinked captured cash, unsettled transfers and open payouts. |
| Standard payout | Completion, verified platform settlement and availability in the connected balance are separate gates. The worker links each seller transfer to a settled source charge. It reserves and pays at most the lesser of unused eligible lots and the current connected USD card balance, after checking the account’s manual schedule and earliest eligibility time. It applies no platform standard cashout fee. A provider failure pauses the account for review and only verified available returns release previously debited allocations. |
| Instant cashout | Defaults to disabled. An enrolled destination must be eligible and return a card-funded USD gross and net estimate that matches the approved incremental cost. The offer discloses gross, fee, net and the destination’s last four digits when available. It expires after two minutes and requires affirmative consent. Before sending, the worker checks current terms again. Instant payouts use only settled and released lots and are subject to an application-wide cap that resets at midnight Central Time. The current implementation quotes the full eligible Stripe amount. |
| Operator workflow | The local CLI provisions the restricted worker login, enrolls a verified test seller, runs one worker iteration per command and inspects reconciliation. Bounded retries reuse the same operation key. Ambiguous failures beyond the conservative retry window enter review. Pending payouts are also checked by polling. |

The provider adapter uses Stripe SDK 23.4.0 and API `2026-12-16.endive`. Its endpoints accept explicit test credentials and loopback addresses only. Checkout and earnings screens are gated, and Pass A and B use their existing entry points.

## Stripe architecture checked against official documentation

- **Separate charges and transfers.** The platform creates the card charge. A later transfer supplies the charge as `source_transaction`. Stripe can link an earlier transfer to future settlement, but this implementation waits for the source balance transaction to become available. Refunds do not automatically recover related separate transfers. Stripe charges the platform balance for applicable processor fees, refunds and disputes. [Stripe-hosted separate charges and transfers](https://docs.stripe.com/connect/separate-charges-and-transfers.md?platform=web&integration=checkout&ui=stripe-hosted)
- **Standard timing.** Manual scheduling gives the platform control over initiation, subject to connected-account configuration and balance availability. Bank arrival is separate from settlement and shown only from Stripe’s estimate after submission. The schedule and account evidence are required before offering any timing commitment. [Manual payouts](https://docs.stripe.com/connect/manual-payouts) · [Payout schedules and settlement](https://docs.stripe.com/connect/manage-payout-schedule)
- **Instant eligibility and fees.** Stripe exposes eligibility on each external destination. Expanded `instant_available.net_available` reflects a destination’s dashboard-configured application fee when monetizing instant payouts. Fees and payout access depend on the account and its pricing settings. The sandbox sends the verified net amount under that model and reconciles the application fee against consent. Timing depends on the destination and processor. [Instant Payouts for Connect](https://docs.stripe.com/connect/instant-payouts)
- **Checkout and duplicate requests.** Stripe imposes limits on hosted expiry and can prune idempotency keys after at least 24 hours. The worker uses a 20-hour automatic retry window and then holds uncertain mutations for review. [Checkout Session create](https://docs.stripe.com/api/checkout/sessions/create) · [Expire a Checkout Session](https://docs.stripe.com/api/checkout/sessions/expire) · [Idempotent requests](https://docs.stripe.com/api/idempotent_requests) · [Webhook signatures](https://docs.stripe.com/webhooks/signatures)

## Booking-linked sandbox results

| Check | Result |
| --- | --- |
| Deposit and booking hold | Stripe captured $52.99. The signed event confirmed the existing booking once. The deposit credited $50.00 of service and included $2.99 of booking protection. |
| Settlement and stylist transfer | Stripe reported the deposit available. After the fixture appointment was marked complete, the adapter transferred $48.26 from its original charge. The processor fee was $1.84, of which $1.74 was allocated to the stylist’s service. The connected account reported the transferred funds available. The direct booking generated zero acquisition commission. |
| Standard payout | Stripe and the local database both report the $48.26 sandbox payout as paid. The worker reserved and paid only the released deposit lot. Stripe’s payout status was reconciled through the worker’s polling path. |
| Final service balance | Stripe captured the $35.00 balance via a card wallet. It reported a $1.32 fee and $33.68 net, pending with an estimated availability date of December 30, 2026 UTC. No transfer was submitted against the pending charge. |
| Instant cashout | A fresh $52.99 sandbox deposit paid with Stripe’s immediate-availability test card funded a separate $48.26 connected transfer. The app quoted $48.26 gross, $0.00 deducted and $48.26 net under the test configuration. Replaying consent returned the same reservation. Stripe reports the resulting payout as `instant` and `paid`. Its connected-account balance debit was $48.26 and matched the local journal. This exercised the zero-deduction path, separately from any production fees. |
| Exact-cent reconciliation | Captures totaled $87.99, actual processor capture fees totaled $3.16 and processor net was $84.83. Both recorded cash accounts balance to zero cents in the local journal, and the inbox has no pending events. |

The user completed the hosted Checkout screens with the sandbox badge visible. Returning to the sign-in screen was expected for the signed-out test buyer. The worker verified the payments from signed Stripe events and provider reads. No real funds moved.

## Stylist-friendly commission comparison

The C1 simulator ran both allocations with a $200 qualifying service, $50 deposit, $150 remaining balance, $30 commission and $1.75 in deposit service processing costs. The same simulated booking completes under both policies. The $2.99 protection fee is excluded from seller service earnings.

| Scenario | Approved earliest-settled policy | Final-balance-first alternative |
| --- | ---: | ---: |
| Seller funds after deposit settlement and service completion, while the balance is pending | $18.25 | $48.25 |
| Commission collected at that point | $30.00 | $0.00 |
| Total seller proceeds once both installments settle | $163.60 | $163.60 |
| Commission collected when the final balance is permanently uncollectible | $30.00 | $0.00 |

The stylist can access $30 more from settled proceeds in this example. The platform defers $30 until the final balance settles, and loses that amount if it becomes uncollectible without recovery. The incremental commission exposure is bounded by what the baseline would actually have recovered from the deposit. It cannot exceed the $40 commission cap. An unrecoverable final-balance rate of 2%, 5% or 10% implies incremental expected loss of $0.60, $1.50 or $3.00 per qualifying booking, or $600, $1,500 or $3,000 per 1,000 such bookings. These are scenarios, with no measured failure rate assumed. The processor’s dispute principal and fees remain payable on affected charges. Either allocation can leave a separate recovery loss after payout.

The alternative stayed inside the simulator, collected from the final service balance only after settlement and never used pending funds. Tests covered successful settlement, an unrecovered balance failure and exact reconciliation. The production policy and C2 sandbox provider allocation retain the earliest-settled rule. Reproduce the comparison with `npm run compare:commission`.

## Verification

| Check | Result |
| --- | --- |
| Unit tests | 30 passed, including signed raw events, stale and live event rejection, exact checkout amounts, fee and payout math, and the alternative commission allocation. |
| PostgreSQL tests | All 34 recorded checks passed on a separate local test stack. The C2 suite exercised the actual Pass B booking transaction and restricted worker role, duplicate captures and events, expiration refunds, cancellation refunds, partial availability, payout eligibility, failed payouts, instant consent, chargebacks, transfer reversals and per-transaction cent reconciliation. |
| Browser regressions | All 9 Playwright tests passed on the local production build in Chrome, including Pass A and B booking, private invitations, account and professional flows, and accessibility coverage. |
| HTTP smoke | A local Next.js instance accepted a correctly signed synthetic test event, stored duplicate deliveries once, and rejected unsigned, modified and live events. It used the real local worker login with fixture-only credentials. |
| Build and static checks | Lint, route generation, type checking and the production build passed. Supabase reported no warning-level advisor findings. npm audit reported zero vulnerabilities. |
| Stripe sandbox provider trace | Booking-linked deposit and balance captures, deposit transfer, standard payout and exact-cent reconciliation passed. A separate booking-funded instant payout was submitted, reached paid status and reconciled. The original booking’s final transfer awaits settlement. Standalone sandbox refund and hosted Checkout expiry had already passed. |

The original development stack was replaced after a reboot removed its temporary RAM volume. The new local stack stores its database on disk and applies the same migrations and seed. The app remains local and is configured for the sandbox. No subsequent pass was started. [Review decisions and remaining provider steps](NEXT_STEPS.md)
