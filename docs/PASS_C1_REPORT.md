# Pass C1 implementation report

**Status** · Ready for review. Pass C1 adds a deterministic USD financial simulator backed by an append-only PostgreSQL subledger. The public app still runs the approved Pass A and B booking flows in scheduling-only mode. There is no Stripe SDK, checkout endpoint, processor credential, account connection, transfer or payout call in the implementation. [Payment architecture and unresolved decisions](PAYMENT_ARCHITECTURE.md)

## What works

- **Frozen quote and collection.** Store the booking and quote references, labor, materials, deposit, fee and cancellation terms. The deposit counts toward the remaining service balance. Charge and settlement events are separate. The CLI can import an actual held Pass B quote without accepting or modifying that booking.
- **Fees and reconciliation.** Record the individual $2.99 protection fee separately. Apply the 15% labor-only acquisition fee with a $40 cap only after a trusted, qualifying first completed appointment. Prior, imported, repeat, direct, exact-name, invite and ambiguous relationships are waived. Record service processing recovery and protection-fee processing expense separately.
- **Refunds, cancellations and disputes.** Late, conflicted and genuinely duplicate captures become exact refund obligations without confirming. Refund attempts accept explicit service and fee allocations and can fail and retry. Won and lost chargebacks preserve principal, processor fees, transfer recovery and uncovered loss separately. Reviewed completion reversal removes commission. A separately funded reserve covers simulated deficits, not seller advances.
- **Standard and optional instant payouts.** Only matched, settled and released seller funds can move. Standard payouts use a provider schedule event without a platform cashout fee. Instant quotes disclose gross, incremental fee, net and estimated arrival, then require consent and a fresh eligible destination/balance. Simulated failure and full bank return independently restore the exact funds. Account status, daily cap and risk gates can stop a payout.
- **Durability and isolation.** The local store serializes each simulation, preserves delivery history and uses both delivery and object-level idempotency. Replay can resolve deferred events after their prerequisite arrives. The journal enforces balanced whole-cent postings in PostgreSQL. The application, anonymous, authenticated and service roles cannot access it.

The built-in result shows $52.99 collected at booking and $150.00 at completion for a $200.00 service. The eligible acquisition commission is $30.00 and simulated service processing totals $6.40. The resulting gross seller proceeds are $163.60. At completion only $18.25 is available because the balance is still pending and the deposit release collected the acquisition fee. After the balance settles, the example quotes a $100.00 instant cashout with a $1.00 incremental fee and $99.00 net. The journal trial balance is zero. Run `npm run simulate:payments` for a fresh local example. [Local setup](../README.md)

## Verification

Ran on macOS Apple Silicon with Node 24.24.0, Next.js 16.5.3, native Supabase CLI 3.7.0, PostgreSQL 17.12 and Google Chrome.

| Command or check | Actual result |
| --- | --- |
| `supabase migration up` | Applied the private financial migration to the existing local stack. |
| Clean native stack on alternate loopback ports | Applied all four migrations and both seed files without resetting the existing stack. All 27 database cases also passed on the clean stack. |
| `npm run lint` and `npm run typecheck` | Passed. |
| `npm test` | 24 passed, including 15 C1 cases and every earlier unit test. |
| `npm run test:db` | 27 passed, including 5 C1 cases on real PostgreSQL and 22 Pass A/B regressions. Verified append-only constraints, app-role exclusion, repeat replay, concurrent cashout, deferred delivery and an actual Pass B hold left unchanged by a late simulated capture. |
| `npm run build` | Production build passed. |
| `PASS_A_BROWSER_CHANNEL=chrome npm run test:e2e` | 9 Pass A/B tests passed against the production build, including mobile booking and private invites. |
| `npm run simulate:payments` | Stored the example with 13 balanced journal entries, zero net trial balance and no unresolved deliveries. |
| `supabase db advisors --level warn --fail-on warn` and `npm audit` | No database warning or error findings and zero known npm dependency vulnerabilities reported. |

Stripe Connect behavior was verified against official public documentation. Sources cover separate charges and transfers, source-based settlement, Instant Payouts eligibility and fees, payout schedules, bank returns, refunds and chargebacks. The Stripe connector required reauthentication and the CLI was unavailable. Verification used the public sources and required no Stripe account or sandbox provisioning. [Verified Stripe sources and implications](PAYMENT_ARCHITECTURE.md)

## Decisions and limitations

- C1 uses USD, a versioned simulator policy, one booking per frozen quote in each scenario, and a local operator as the trusted source of simulated events. Marketplace introduction fixtures do not enable marketplace discovery.
- Transfers, payout timing and costs are simulated facts. The split of the fixed card fee between the service and protection fee, refund policy, partial chargeback treatment and live payout pricing remain approval decisions. C1 covers full gross provider-confirmed payout returns. Partial returns and real provider balance-transaction reconciliation require C2.
- The simulator closes its own hold and never updates Pass B’s booking or reservation. Sandbox checkout, production authorization boundaries for financial commands, signed webhook handling, protected-funds policy and real processor eligibility checks remain next-pass work. Cross-browser and hosted behavior were outside the local verification.

Work stopped at Pass C1. [Unresolved architecture decisions](PAYMENT_ARCHITECTURE.md#unresolved-decisions) · [Pass C2 handoff](NEXT_STEPS.md)
