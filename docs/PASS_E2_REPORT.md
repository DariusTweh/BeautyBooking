# Pass E2 implementation report — sandbox group payments

## Scope and result

Pass E2 adds payment collection to accepted single-business group quotes. It remains local and Stripe sandbox only. Marketplace discovery, live keys, deployment, subscriptions and multi-business groups remain disabled. Existing Pass A–E1 routes and tests continue to pass.

The two modes are organizer-funded deposits and guest-funded deposits through E1's recipient-bound invitations. The organizer alone pays one event protection line. The accepted quote and each guest's deposit/final service balance are stored in integer USD cents. There is no automatic organizer liability for unpaid guests: coverage requires an explicit per-place authorization and a separate Checkout confirmation. The accepted quote, checkout lines, provider charge, allocations and adjustments are retained as separate records.

## Payment model and controls

| Area | Implementation |
| --- | --- |
| Group fee | One immutable event-level obligation: $12.99 for 2–6 guests or $19.99 for 7–12. A tier change on an accepted quote queues an exact-cent adjustment. |
| Deposit | Per-guest obligation is the lesser of $50 and that guest's service price. The remaining service price is a distinct final obligation. A payer's Checkout contains only authorized current lines. |
| States and deadlines | A quote starts provisional. All required guest deposits and the fee confirm it. The business may configure a 30–4320 minute deposit deadline (default 24 hours, also before event start). At expiry an unpaid event releases its hold; a partly paid event enters review and retains financial records. Final balance Checkout has a separate seven-day window after the accepted service end and requires that specific guest to be marked complete. |
| Partial payment | The stylist can reject or revise unpaid places through E1's versioned quote workflow. The existing paid agreement remains until the organizer accepts the replacement. Paid lines carry forward as credit; reductions queue guest-specific refund jobs. |
| Refunds | A cancelled event queues its captured guest deposits and the organizer fee for refund. Approved quote reductions queue the difference by original charge, guest and phase. A transferred or disputed charge enters manual review instead of automatic refund. Provider refund IDs, outcomes and charge totals are reconciled. Customer-cancellation fee treatment is conservatively full refund in this sandbox pass and needs final policy review. |
| Release | A completed guest's settled service allocation can release separately from the other guests. The worker apportions the original Stripe fee in exact cents across charge lines and requires an available source balance, active transfer capability and no blocking refund/dispute. A revised quote keeps unchanged guests' original charge eligibility. |
| Acquisition | A single event snapshot can assess 15% of labor, capped at $40, only with trusted qualifying marketplace evidence. The existing direct/invite/exact-name/repeat/ambiguous paths assess $0. Collection is final-service-balance first and never advances pending funds. No guest-level duplicate commission. |
| Payout | Group transfers enter the existing C2 standard and optional instant payout allocation path only after connected-account availability. Failed or returned payouts restore eligible lots through the C2 worker. Pending provider balances cannot fund a transfer or payout. |
| Security | Private `group_pay` tables use RLS and a restricted worker role. Customer RPCs enforce organizer, stylist or joined guest scope; a guest sees only their own financial line and no aggregate or event fee. Checkout uses Stripe test keys, card-only hosted Checkout, idempotent attempt and capture IDs, and signed webhook verification. Polling reconciles when no local webhook listener is running. |

## Six-guest wedding rehearsal

1. A six-guest, $900 service quote produced six $50 deposits, six $100 final balances and one $12.99 fee. Organizer mode sent a $312.99 test Checkout; Stripe sandbox captured it. Its balance transaction showed $9.38 processing fee and $303.61 net. The charge reached `available` and the group confirmed.
2. A separate six-guest split-mode quote used an E1 invitation. Guest 1 paid $50 by test card; the charge reconciled to $1.75 processing and $48.25 net. Guest 2 requested cancellation without payment. The organizer requested a roster change, the stylist issued a five-guest quote, and the organizer accepted it. Guest 1's $50 remained credited and the cancelled unpaid guest incurred no refund.
3. The organizer explicitly authorized coverage for guest 3 and confirmed a $62.99 test Checkout: $50 for that guest plus the **one** $12.99 event fee. Stripe reported $2.13 processing and $60.86 net. Other guest places remain unpaid and the event remains provisional pending their deposits or stylist-reviewed changes.
4. The first organizer-paid group was cancelled as a separate sandbox refund exercise. Seven partial Stripe refunds succeeded: six × $50 plus $12.99, totaling **$312.99**. The local charge reports the same refunded amount and no transfer.

All provider calls above were Stripe sandbox (`livemode=false`) using test card data. The local reconciliation command reported three group charges, **$425.98 captured**, **$312.99 refunded**, **$13.26 original processing fees**, and **$412.72 original net balance transactions**. Original processing fees are not presented as refunded. No real customer card or identity document was used.

## Verification

- `npm test`: 31 unit tests passed, including final-balance-first commission and group fee apportionment.
- `npm run test:db`: 56 PostgreSQL checks passed across A–E2. E2 exercises duplicate Checkout/capture, strict guest access, organizer coverage, cancellation without erasing paid allocations, $19.99 seven-guest tier, a $57.00 accepted quote reduction ($50 guest line + $7.00 fee tier difference), late final balance after deposit deadline, and event cancellation refund allocation.
- `PASS_A_REUSE_SERVER=true PASS_A_BROWSER_CHANNEL=chrome npm run test:e2e -- --trace off`: all 10 Chrome browser tests passed, including the E2 group dashboard and guest financial privacy.
- TypeScript, ESLint and optimized Next.js build passed. A clean native Supabase stack applied the complete migration chain. The main stack's Supabase database advisor reported no issues.
- `npm run reconcile:group` checked the real sandbox charges against allocation totals, refund bounds and original Stripe balance transactions in exact cents.

## Remaining provider exercises and product decisions

- The real group appointments are in the future. No group guest was falsely marked service-complete, so **new E2 group transfers, standard payouts, instant cashouts, payout returns and post-transfer reversals were not executed against Stripe**. C2's deterministic and database tests cover those provider transitions, and E2 connects group lots to the same payout path. A dedicated completed-service sandbox fixture or time-controlled rehearsal is needed before claiming group payout end-to-end verification.
- Chargeback and payout-return handling for group lots is implemented by freezing source allocations and the shared payout worker, but no E2-specific real Stripe chargeback or returned payout was triggered. The approved C2 test suite passes; an E2 provider exercise remains a release gate.
- An approved revision with an already transferred/refunded/disputed guest line creates a `review` refund job. Support must decide the reversal and customer refund sequence; automation intentionally does not debit a stylist or advance funds. A partial refund on a shared source charge conservatively blocks remaining guest release from that charge until review.
- Finalize the group protection fee terms and customer-cancellation refund policy, the default 24-hour deposit deadline, the seven-day final payment window, whether a partly paid event may be re-held after deadline, and which support roles can resolve a post-transfer adjustment. The sandbox uses a full fee refund on complete cancellation.
- The Stripe dashboard and local database are separate. After a local stack reset, Stripe test objects persist but the local reconciliation rows do not; recreate a fresh local fixture rather than assuming old Stripe objects were imported.

The local demo organizer, two invited guests and stylist can now sign in. Credentials are provided in the review handoff, not stored in this document. The stylist demo login owns the local enrolled sandbox fixture business, allowing review of the split wedding in the professional group queue. [Next steps](NEXT_STEPS.md).
