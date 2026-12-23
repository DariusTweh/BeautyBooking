# Pass E2.5 report — local Stripe sandbox

## Result and scope

Pass E2.5 adds a frozen group cancellation rule, immediate final-balance due messaging, direct-client external-balance attestations, and broader group reconciliation. Controlled historical **test appointments** exercised real Stripe sandbox group transfers and both payout methods. The application still rejects live keys, remote worker databases and premature guest completion. Marketplace discovery and deployment remain disabled.

The existing future demo appointments were not marked complete. A separate, labeled, two-guest historical fixture was created locally with sequential accepted service times on December 22. The organizer was denied the completion RPC (`42501`); the professional completed each guest only after the stored service end through the normal authorization check. The fixture does not use a real card or identity document. Local test deadlines and an instant-cashout cap were overridden only for this controlled exercise and were restored or kept outside persistent configuration.

## Implementation

- `20261223154139_pass_e2_5_group_policy.sql` freezes a structured `pilot_24h` policy with each new quote and retains older quotes as `legacy_review` without inferring an undisclosed cutoff. The offered quote and accepted agreement now show the cutoff before and after consent. A stylist cancellation or timely organizer cancellation queues exact refunds for paid guest lines and the **one** event protection fee. Late organizer cancellation creates a human-review case with no automatic debit. Guest removal produces distinct timely, late or non-cancellation revision outcomes; disputed or already transferred amounts stay in review. The pilot's 24-hour cutoff and guest-specific treatment remain product-policy decisions before production.
- A final service balance is **due when that guest is marked complete**. The seven days after accepted service end are an overdue recovery and support window, not a payment due date. The existing checkout guard still requires guest completion and refuses a late or expired capture.
- A direct relationship may settle a final balance externally only after completion. The stylist reports the amount and the organizer confirms or contests it. A confirmed amount credits that guest's obligation, cannot become a Stripe transfer source, and prevents a duplicate on-platform checkout. A qualifying marketplace introduction blocks this option. The first marketplace acquisition commission remains 15% of labor, capped at $40 **once per event**, collected final-balance first from settled funds.
- The group dashboard shows the frozen cancellation rule, due-now status, recovery end, external payment status and scoped review outcomes. A guest sees only their own balance and no event fee or other guest's financial details.
- `reconcile-group-payments.mjs` now checks that released service plus commission never exceeds captured source net, payout allocations never exceed unreversed transfers, and acquisition commission never exceeds one $40 event cap. A separate E2.5 database suite covers stylist, timely customer, late customer, timely guest and late guest cancellation, premature completion and external-balance access denial. The existing six-guest suite now checks that a mocked failed group payout restores its original lot, with a reversal reducing the available amount, while a post-transfer refund is held for review.
- `20261223162859_pass_e2_5_trust_read_fix.sql` fixes an ambiguous alias in the existing professional trust dashboard RPC, which otherwise prevented the earnings page from loading. It does not change trust permissions.

## Stripe sandbox provider exercise

| Flow | Observed result |
| --- | --- |
| Group deposit | Hosted Checkout captured **$112.99**: two $50 guest deposits and one $12.99 fee. Charge `ch_3UpsM7BVjclNS2jy2cEiI48s` was available; actual processing fee **$3.58**, source net **$109.41**. |
| Guest-specific release | On completion of guest 1, settled deposit proceeds transferred **$48.42** (`tr_3UpsM7BVjclNS2jy2cQqIArj`). Guest 2's allocation stayed unreleased until their separate authorized completion, then transferred **$48.41** (`tr_3UpsM7BVjclNS2jy2tXu6aTf`). Neither transfer advanced pending funds. |
| Final balance | At guest 1 completion, hosted Checkout captured **$100.00**. Actual fee was **$3.20**, net **$96.80**, then a settled group transfer sent **$96.80** (`tr_3UpsRZBVjclNS2jy11S5cHSM`). The other guest's final balance was *reported and confirmed externally as a test attestation*, with no Stripe final charge or transfer for that $100. |
| Optional instant cashout | A test-only in-memory $1,000 daily cap permitted a fresh quote and explicit acceptance for guest 1's **$48.42** lot. Provider payout `po_1UpsQwB6cvPz8u7vtIIIrxce` was `paid`, `livemode=false`. Stripe's sandbox balance transaction deducted **$0.00** fee in this account. The regular local cap remains zero, so instant remains disabled in ordinary UI. |
| Standard payout | The controlled fixture temporarily made the seller's standard schedule due, then restored it. The settled final-balance lot produced a **$96.80** standard payout, `po_1UpsSNB6cvPz8u7vzLyqFNYL`, provider and local status `paid`, `livemode=false`. Observed sandbox balance transaction fee: **$0.00**. This does not establish next-day bank arrival. |
| Transfer reversal | A controlled operator test reversed **$10.00** of guest 2's unpaid-out deposit transfer: `trr_1UpsXkBVjclNS2jyEAHXyKsG`. The script required a test-labeled event, no payout allocation, a test transfer and sufficient connected balance. Stripe and the local `reversed_cents` both show 1,000 cents. This was a test-only provider exercise, not an automated customer refund or a production finance decision. |
| Insufficient payout funds | Stripe itself rejected a **$39.41** standard payout request against **$38.41** available with `balance_insufficient`; no payout was created. This is an immediate eligibility failure, not an asynchronous bank return. |

The prior E2 organizer event still has seven successful Stripe sandbox refunds totaling **$312.99**, including its one protection fee. The new E2.5 stylist/timely/late outcomes were exercised in PostgreSQL, not through new Stripe refunds. `npm run reconcile:group` now reports **five app group charges, $638.97 captured, $312.99 refunded, $20.04 original processing fees, and $618.93 original provider net**; original card fees were not treated as returned. Stripe-side economics samples below are separate charges and are not included in those app ledger totals. The C2 double-entry trial balance is zero; no queued jobs, unmatched cash, unsettled transfers or open payouts were found.

## Group unit economics

The comparison uses **$150 labor and a $50 deposit per guest**, domestic test Visa, one organizer-paid event fee, and each guest later paying a $100 final balance. The table's **deposit processing** amounts are measured from 23 actual Stripe sandbox PaymentIntent balance transactions (`.local/e2-5-unit-economics.json`). The extra fixed cost of split deposits is exactly $0.30 for 2 guests, $1.50 for 6, and $3.30 for 12 in this test account. The final balance estimate uses the observed $3.20 processing charge on one $100 group final payment, multiplied by guest count; that extrapolation is **modeled**.

The current ledger allocates processing cost across the fee and service lines in exact cents. Thus the **fee share** column is the observed deposit card fee allocated to the platform's protection line; the remaining card cost is deducted from stylist service proceeds. The **modeled contribution** is protection fee minus that fee share, assumed support ($2 organizer or $4 split), and assumed expected refund handling ($0.50 organizer or $1.50 split). It excludes taxes, fraud/chargebacks, acquisition expense, monthly overhead and any Connect contract bill. Direct events earn **$0 acquisition commission**.

| Guests | Deposit payer | One fee | Actual deposit card cost | Modeled final card cost | Fee's card-cost share | Assumed support + refunds | Modeled direct platform contribution |
| ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 2 | Organizer | $12.99 | $3.58 | $6.40 | $0.41 | $2.50 | **$10.08** |
| 2 | Split guests | $12.99 | $3.88 | $6.40 | $0.44 | $5.50 | **$7.05** |
| 6 | Organizer | $12.99 | $9.38 | $19.20 | $0.39 | $2.50 | **$10.10** |
| 6 | Split guests | $12.99 | $10.88 | $19.20 | $0.44 | $5.50 | **$7.05** |
| 12 | Organizer | $19.99 | $18.28 | $38.40 | $0.59 | $2.50 | **$16.90** |
| 12 | Split guests | $19.99 | $21.58 | $38.40 | $0.67 | $5.50 | **$13.82** |

The tested transfer and payout balance transactions showed **zero itemized Connect fee**. That is an observation of this sandbox account, not evidence that production Connect costs are zero. [Stripe's published US pricing](https://stripe.com/pricing) lists 2.9% + $0.30 for domestic cards and, if the platform handles connected-account pricing, **$2 per monthly active account plus 0.25% of payout volume and $0.25 per payout**. Stripe's alternative pricing arrangement and the actual platform contract need confirmation; those possible Connect charges are excluded from the contribution table. One payout of all service proceeds would add roughly $0.98, $2.43 or $4.61 for a 2, 6 or 12 guest event under that published rate, plus an unknown share of the monthly account fee. Additional payouts increase the fixed charge. Optional instant costs and price passed to the stylist need a separate agreed policy. A qualifying first marketplace event could add **at most $40** to contribution only when settled final-balance funds support it; no discovery event or marketplace commission was used in these samples.

## Verification and exact scope of provider tests

| Exercised against Stripe itself | Simulated, mocked or database-only |
| --- | --- |
| Hosted group deposit and final card Checkout; Stripe balance transactions and available source funds; guest-specific transfers; one standard and one optional instant payout; partial transfer reversal; immediate insufficient-balance payout rejection; prior E2 partial refunds including the event fee; 2/6/12 deposit card cost samples. | Asynchronous bank payout failure/return and lot restoration; chargeback/dispute freeze; post-transfer customer refund and fee clawback; delayed settlement; guest cancellation and late financial review; payment expiry, duplicate capture, tier revision and organizer coverage. Existing signed webhook verification is tested with mock events; the controlled E2.5 Checkout was reconciled by polling. |

No genuine `payout.failed` bank return was produced by Stripe for a group payout. Stripe marked both controlled payouts `paid`; the existing mocked failure/return handler and the new group-lot restoration test passed. A manual reversal was observed at Stripe but is **not** an implemented automatic post-refund reversal workflow. Do not present either path as provider end-to-end complete.

Regression gates: **31 unit tests passed**; all prior and new PostgreSQL suites passed on the current local stack and a fresh native stack replaying every migration; **10 Chrome browser tests passed** (including the pre-acceptance cancellation notice and guest privacy); `npm run typecheck`, `npm run lint` and `npm run build` passed. A later dashboard-label refinement passed TypeScript, lint and its targeted Chrome group test. The local Supabase security advisor found no issues. The clean test stack was stopped after verification. All activity stayed on loopback and Stripe test objects (`livemode=false`).

## Outstanding production risks and review decisions

1. Approve or change the provisional **24-hour full-refund cutoff** and precise late/guest cancellation outcomes. Older accepted quotes deliberately require manual review. A structured policy is frozen per new quote and visible before acceptance, but legal policy text, customer notice and jurisdiction review remain necessary.
2. Build a role-scoped **group finance review resolution** for late, contested and post-transfer refunds, including approval audit, connected-balance checks, reversal then refund sequencing, and handling where a payout has already left Stripe. Current review cases hold funds and do not automatically remove money from either party. The controlled transfer reversal script is a test harness only.
3. Observe a real Stripe sandbox `payout.failed`/return and a group chargeback if Stripe provides a supported trigger. Until then, those outcomes are validated only by mocks, database tests and shared C2 worker logic. A `paid` test payout does not prove final bank arrival.
4. Confirm the actual Connect pricing configuration and monthly active-account allocation. Validate support/refund rates from pilot data; the table's operating costs are assumptions. Reassess whether processor costs should reduce stylist service proceeds and whether split payments justify the added fixed fees.
5. Externally paid direct-client final balances rely on two-party attestation, not provider proof. Keep the marketplace first-appointment balance on-platform, preserve attribution evidence review, and never release a transfer from an external attestation.
6. A shared charge with any refund or dispute conservatively blocks other guest releases pending review. This protects against advancing unsettled or contested funds but may delay unaffected earnings. Production support needs a scoped release procedure.

[Next steps](NEXT_STEPS.md).
