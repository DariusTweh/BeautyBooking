# Individual booking and sandbox payment lifecycle

| Stage | Authoritative record and transition | Where it is displayed |
| --- | --- | --- |
| Request | Public and invite-only booking routes create a `booking_requests` row through the booking RPC. An unquoted request does not hold a slot. | Customer account and booking detail, stylist Calendar Requests and appointment detail. |
| Quote and hold | The stylist writes a versioned `booking_quotes` row and a timed `booking_reservations` hold. `bookingStatus` derives expiry from the same hold deadline for each role. | Both details show service price and hold. Payment-required quotes show the service deposit, protection fee and later balance. |
| Checkout | The sandbox action creates or reuses a frozen `stripe_sandbox.snapshots` obligation and a Checkout attempt. An open attempt resumes the same Stripe Session. A replaced quote waits for the earlier attempt to close. | The quote and Checkout use integer USD cents. The protection fee is charged with the deposit once. |
| Deposit and confirmation | The signed webhook stores a provider event by ID. The worker verifies the Session, PaymentIntent and card charge. One accepted deposit advances the held booking and emits its confirmation event. Recovery uses the original accepted quote and keeps the confirmed time. | Both detail pages and role lists use the reconciled booking and charge records. The success redirect displays verification progress while the persisted attempt remains open. |
| Alternate time | A stylist places a hold on the proposed alternate. The customer can accept it or keep the original. Acceptance swaps the reservation and active scheduling quote. The original payment snapshot stays attached to the booking. | The active proposal is visible on both details and in the role lists. |
| Completion and balance | The stylist starts and completes the appointment. A remaining service balance becomes payable from the original snapshot. The worker records at most one accepted balance charge. | The two details and role lists reflect the same captured and remaining amounts. |
| Refund and payout | The worker queues refunds from the original charge, uses one transfer job per charge, and reserves payouts against unspent, settled transfer lots. A provider payout must reach `paid` to count as paid out. | Both appointment views show refunds. Earnings shows gross customer collections after refunds, service funds held or pending, released funds and payout history. Protection fees are included in customer collections. |
| Notifications | Booking-event IDs and accepted charge IDs identify the customer and stylist outbox entries. Retries reuse those keys. | Notification delivery is tracked separately from booking confirmation and payment capture. |

Before this work, both detail routes shared their booking status helper. Customer history and stylist Requests omitted payment amounts. The payment detail recomputed the deposit and fee from the displayed quote, Earnings aggregated the Stripe records, and a sandbox-enrolled stylist's alternate offer was missing its accept action. Checkout deduplication was scoped to a quote snapshot, which could leave the old and revised quote payable together.

The pre-confirmation preview uses the existing sandbox pricing policy. For a $200 service, the deposit is $50.00, the protection fee is $2.99, and the later service balance is $150.00. The customer pays $202.99 in total when both installments settle. Transferable and payout amounts reflect processor fees and the existing commission policy.

## Local browser verification

Run the booking Playwright spec against local Supabase and Mailpit. The provider journey is opt-in through `PASS_B_STRIPE_TEST_ACCOUNT` and needs a dedicated Stripe test connected account with transfers and payouts enabled. Start a Stripe CLI test listener forwarding supported events to the local Next webhook. Use its webhook signing secret in the local app. Each fixture enrollment requires an account that is unused in the local seller table.

The browser journey checks real sandbox Checkout, interruption and retry, confirmation, alternate time acceptance, completion, balance, event replay and recovery cancellation. The local fixture moves only the test appointment's clock to exercise the normal start and completion actions. The database suite covers deterministic settlement and payout scenarios separately.

## Verification results

| Check | Result |
| --- | --- |
| Build, lint, typecheck and unit tests | Passed. 45 unit tests. |
| Local booking browser suite | Three existing tests passed. The opt-in Stripe journey passed on the resumed test fixture after updating its Checkout iframe selectors. |
| Individual payment database suite | Nine tests passed. Includes a superseded quote with a lost Checkout response, duplicate events, recovery across a reschedule, refund, transfer, simulated standard and instant payout, and reversal. |
| Full database suite | Passed after restoring the canonical group-payment trigger in the local database. The grouped replacement regression and group policy checks passed. The local database lacks the Storage schema, so the hardening script skipped the bucket checks. |
| Stripe test-mode browser journey | The $200 fixture resumed the same Checkout Session, captured $52.99 and $150.00, and showed the resulting payment state to both signed-in accounts. The stylist offered a new time and the customer accepted it without a new payment. |
| Duplicate delivery | Each Checkout event had one inbox row after replay. The completed booking had one confirmation event, one charge and one transfer per installment, and one outbox entry per recipient for each confirmation or charge. |
| Recovery and refund | A seeded unpaid legacy confirmation resumed one recovery Checkout. A $52.99 test refund succeeded after the customer cancelled. The cancelled booking generated no transfer. |
| Settlement and standard payout | The $50 service deposit was held before completion. After completion, Earnings showed pending release and then $193.61 released. The $193.61 standard payout used the $48.26 and $145.35 transfer allocations. The provider and local ledger both reached `paid` for `po_1UqjYeAxg2118LBiTXeBmxRq` in test mode. The run advanced the local fixture's payout schedule and reconciled the provider state with the worker. |

Screenshots are in `.local/booking-evidence/`, including `customer-booking-detail.png`, `stylist-appointment-detail.png`, `customer-refunded.png`, and the held, pending/release, available, payout reserved and payout paid Earnings screens.

Remaining manual checks include hosted Edge webhook delivery and outage retries, external email delivery through Resend, instant payout on a configured eligible destination, and onboarding a new connected account. This run used an existing test connected account, the local Next.js webhook and Stripe CLI forwarding. It kept all changes local.

## Files changed in this worktree

The branch started with the existing uncommitted edits from the original workspace. These files were added or edited further during this task.

- `docs/BOOKING_PAYMENT_LIFECYCLE.md`
- `scripts/test-stripe-sandbox-db.mjs`
- `src/app/account/page.tsx`
- `src/app/api/stripe-sandbox/webhook/route.ts`
- `src/app/pro/calendar/page.tsx`
- `src/app/pro/earnings/page.tsx`
- `src/components/booking-detail.tsx`
- `src/components/sandbox-booking.tsx`
- `src/lib/stripe-sandbox/booking-payment.ts`
- `src/lib/stripe-sandbox/checkout.ts`
- `src/lib/stripe-sandbox/provider-sync.ts`
- `src/lib/stripe-sandbox/worker.ts`
- `supabase/migrations/20261225220000_guard_booking_payment_obligations.sql`
- `tests/e2e/booking.spec.ts`


## Group quote replacement and local schema repair

The organizer accepts a replacement through `public.group_write('accept', ...)`. The acceptance replaces the held reservation and sets `group_ops.events.accepted_quote`. The payment plan trigger supersedes the previous plan and freezes obligations for the new version. The reconciliation trigger queues excess payments for refund or review and calls `group_pay.refresh` to check whether the retained guests' deposits and protection fee are funded. Fully funded plans immediately move from `provisional` to `confirmed`. A shortfall keeps the plan provisional while deposit collection remains open.

For the seven-to-six guest regression, six $50 deposits and $12.99 of the original $19.99 protection fee cover the revised obligations. The $7.00 difference queues for refund and the removed guest's $50 deposit goes to review. Confirmation requires no additional capture or refund settlement.

The local database recorded migration `20261223091500`, but `pg_get_functiondef('group_pay.queue_event_adjustments()'::regprocedure)` showed the older trigger body without the refresh call. The existing migration has the correct function definition. Reapplying its idempotent function definitions to local Supabase repaired the drift. The test still requires `confirmed`; it also checks the superseded plan and the funding of each retained obligation.

## Seller dashboard inside Earnings

Set `STRIPE_SANDBOX_PUBLISHABLE_KEY` to the test publishable key for the configured sandbox platform. A connected stylist can open **Earnings** from the professional navigation. The page retains the booking ledger and shows Stripe payout details and account management inline. The app issues fresh Account Sessions to the signed-in owner of the connected business. Stripe handles verification for sensitive account changes.
