# Favored completion and loyalty acceptance report

## December 31, 2026 execution

Continued from `83e9cbb` (the report follow-up to `e6d67ca`). Candidate B received actual sandbox payment, supplement, full refund and reversal verification in this pass. Commercial redemption and live payments remain disabled.

This report records newly executed evidence. Earlier database regression results remain in Git history and are not counted as new tests.

## Controlled hosted lifecycle acceptance

Target: hosted Supabase `yexvdwjftmwnykexmgda`; Demo Test business `70a941d1-d0ed-4975-9ada-1c7b7e642a66`; professional `59915b6e-b6f2-41a3-9ca5-541aa3f458f5`; designated customer `5cfbedc5-0df5-4d68-a5bf-600840406d7b`.

An operator-only private-schema harness designates individual synthetic requests and records their original and synthetic service windows. It changes only synthetic booking/reservation schedule fields, then invokes the existing professional start/complete functions. Original quotes, Stripe timestamps, confirmation timestamps, booking-event timestamps and qualification audit timestamps retain actual values. This is **controlled hosted synthetic lifecycle testing**, not naturally elapsed service or a professional browser walkthrough.

Each request and quote was created through the existing booking functions. Actual Stripe Checkout collected a $5 deposit plus the normal $2.99 application fee. The first three quotes were $10 services with $5 balances; replacements used $5 quotes with no remaining balance. Cash and Zelle payments used the invoice report/customer-confirmation functions. The final three qualifying appointments were fully electronically paid.

| Progress | Appointment | Actual deposit charge | Balance treatment |
| --- | --- | --- | --- |
| 1/5 | `895f972f-1844-49a2-8ca0-58a7d01c1919` | `ch_3UsjLXPVE00Wpbwl2iogOQcA` | $5 cash, customer confirmed |
| 2/5 | `86caab5d-1516-4186-b2f3-ec58cf2f472c` | `ch_3UsjRBPVE00Wpbwl1n9MTgZd` | $5 Zelle, customer confirmed after accepted method change |
| 3/5 | `99ba7406-b411-41c1-aced-c57b8ec770c2` | `ch_3UsjSUPVE00Wpbwl0AKWsj18` | $5 cash, customer confirmed |
| 4/5 | `80676f43-880a-488a-8808-87ac5b05051f` | `ch_3UsjX8PVE00Wpbwl0wdv3lKs` | Fully electronic $5 service |
| 5/5 | `60c04ccc-b91f-4036-9322-b7e2f03f6c82` | `ch_3UsjXpPVE00Wpbwl3gWkKorg` | Fully electronic $5 service |
| Sixth | `732c266b-3673-496e-af48-6ea493ccf313` | `ch_3UsjgaPVE00Wpbwl3gPOU7hJ` | Fully electronic $5 service |

All six have one completion record, customer confirmation, finalization and exactly one qualifying progress row. The entitlement's existing primary key is the customer UUID above; there is exactly **one** authoritative $5 welcome reward row. No entitlement was inserted manually. The sixth service-performance transition left progress at five until customer confirmation, then produced six qualification rows with still one entitlement. Repeated customer confirmation is now idempotent and was executed.

Acceptance exposed a trigger-order bug: the status trigger could enter legacy qualification before the V1 completion event inserted its record. The additive guard now prevents that fallback for V1 terms. Qualification timestamps that were initially null were populated through the qualification engine at actual reevaluation time; no historical audit time was invented.

Three other synthetic captures arrived after their original quote deadlines. The safeguards correctly classified them `refund_due`, prevented qualification and required replacement appointments. Their original captures were fully refunded:
- `ch_3UsjTlPVE00Wpbwl0AK2Fe0m` → `re_3UsjTlPVE00Wpbwl0VFWQaxu`, $7.99, succeeded.
- `ch_3UsjUPPVE00Wpbwl0RwUeC2J` → `re_3UsjUPPVE00Wpbwl0IHPpw1P`, $7.99, succeeded.
- `ch_3UsjV1PVE00Wpbwl1CehP4Ui` → `re_3UsjV1PVE00Wpbwl1DEJxVhh`, $7.99, succeeded.

## Actual Candidate B settlement

Platform funding was already available: $25.00 USD, sandbox `livemode=false`. No additional top-up was created. Existing top-up `tu_1UscHCBVjclNS2jyyL497baa` had succeeded with `txn_1UscIABVjclNS2jy5GE9lujk`.

The initial actual transfer failed because Accounts v2 had only the merchant configuration. The recipient configuration and requested `stripe_balance.stripe_transfers` capability were added to the **same sandbox account**, became active, and allowed the supplement. Dashboard remained `full`; fee collector, loss collector and requirements collector remained `stripe`; application controller remained `self`. No payout settings or controller settings changed. A fresh stable transfer idempotency key was used only after confirming the failed request had created no transfer.

| Record | Actual provider/database reference |
| --- | --- |
| Rewarded future appointment | `c5a516c7-4b96-4d57-8526-2a8f4b7daaa0` |
| Quote | `e3dd9de6-0778-4e00-8c34-cf92abade42f` |
| Entitlement | Customer primary key `5cfbedc5-0df5-4d68-a5bf-600840406d7b` |
| Settlement/redemption | `40f85f61-fe07-41b3-955d-cdfc0e9cdcd4` |
| Checkout attempt | `9724d932-4b05-4e98-9fc5-2c945910703f` |
| Checkout session | `cs_test_a0vHn73wl2OBMHEoasLQrq4MmwvGUgYPZZCpCtmQN7bJV2usldNGHJYuh8` |
| PaymentIntent | `pi_3UsjcIPVE00Wpbwl0DgDR0AM` |
| Customer charge | `ch_3UsjcIPVE00Wpbwl0yBlFssH` |
| Customer charge balance transaction | `txn_3UsjcIPVE00Wpbwl0tz3rDDr` |
| Supplement transfer | `tr_1UsjeIBVjclNS2jytX1Z5Ewq` |
| Platform debit | `txn_1UsjeIBVjclNS2jyx8YVCogj` |
| Connected receipt | `py_1UsjeIPVE00WpbwlrMl8LV4v` |
| Connected receipt balance transaction | `txn_1UsjeIPVE00WpbwlWSOnMq66` |

Stripe Checkout visibly collected **$47.99**, with **$0 application fee**, using Stripe's documented immediate-availability sandbox card. Stripe processing was **$1.69**, so the charge net was **$46.30**. The separate supplement credited **$2.01**, with **$0 transfer fee** observed. Professional principal was **$47.99 + $2.01 = $50.00** and net earnings before refund were **$48.31**. The $150 service retained a **$100 remaining balance** before the unwind. Platform available funds moved from **$25.00 to $22.99**.

Checkout and PaymentIntent metadata bind the settlement to the durable attempt; transfer metadata additionally binds appointment, charge and entitlement customer. This was one connected direct charge plus one platform-funded supplement, not a destination charge.

## Signed events and authoritative reconciliation

The existing signed webhook receiver populated the provider inbox. The updated provider reconciler retrieved authoritative Stripe objects and reused the existing capture/cash functions. Operator execution of that same reconciler was needed before deployment because the old worker expected a $2.99 fee.

Observed signed events include:
- Checkout completed: `evt_1UsjcJPVE00Wpbwl7G4lLPN2`.
- Transfer created: `evt_1UsjeJBVjclNS2jyJo8otTjb`.
- Transfer reversed: `evt_1UsjfRBVjclNS2jysY2C7Ej5`.
- Refund created/updated: `evt_3UsjcIPVE00Wpbwl0qj1GUad`, `evt_3UsjcIPVE00Wpbwl0EkTuCNR`.

Capture and unwind were replayed through the updated provider reconciler without another charge, transfer or entitlement. The new regular worker integration reconciles reward captures, settlement exceptions, full unwinds and signed Checkout expirations. Customer-facing reward submissions are still rejected.

Deployment `dpl_5ymmKRBJk4Gzb5r2R2Vve5DxNz47`, commit `78609f67418258f5244715e5ffb2bcd6937befdc`, is READY on the existing hosted alias. The deployed worker processed the signed refund-created and refund-updated events at **2026-12-31 19:03:58–59 UTC**, with non-null `processed_at` and no reconciliation error. This verifies deployed worker reconciliation in addition to the earlier operator execution.

## Actual refund and reversal

The linked supplement was fully reversed:
- Reversal `trr_1UsjfRBVjclNS2jy632uxHK3`, $2.01.
- Platform return transaction `txn_1UsjfRBVjclNS2jyZcKAdwsN`, +$2.01.
- Connected payment refund `pyr_1UsjfRPVE00WpbwlZnkairQB`.

The original customer charge was fully refunded:
- Refund `re_3UsjcIPVE00Wpbwl0I1hb7hq`, **$47.99, succeeded**.
- Connected refund transaction `txn_3UsjcIPVE00Wpbwl0SBlcb0i`, -$47.99.

Stripe's reversal balance transaction uses the original transfer as its source. The reconciler verifies that relationship and the actual reversal object. After both sides reconciled, settlement state became `reversed`, and the same entitlement returned to `earned`. No additional entitlement was issued. The invoice now credits zero deposit after the full unwind. Stripe's $1.69 processing cost remains a merchant processing cost; no platform transfer covered it.

The previously queued $32.99 refund was also processed by the existing worker:
`d57f657e-955f-4ad8-994e-ac0b5d516812` → **`re_3UsVaAPVE00Wpbwl2zR4nCvH`, succeeded**, with `txn_3UsVaAPVE00Wpbwl2jeQ6Z9b`. The original charge and payer were preserved. No transfer funded that obligation; the only platform supplement was the linked $2.01 reward transfer and it was reversed.

## Safeguards exercised

- **Concurrent hosted reservations:** two simultaneous requests against separate synthetic appointments produced exactly one reservation; the other failed with “Earned reward required.” Unique active-customer and active-booking indexes also enforce the invariant.
- **Insufficient funding:** a controlled hosted reservation with zero eligible available cents failed before Checkout preparation.
- **Transfer failure:** the actual capability rejection retained the captured reservation, recorded the error and did not mark the reward settled. Recovery created one transfer.
- **Abandonment:** session `cs_test_a0AlJunGYHFWqpc7E3thqH0xBqHi1Pfe4fxUaDhsjbf171EXNlV5hePzvj` was created unpaid, actually expired in Stripe, and released settlement `c23c4da2-9a37-4585-a785-c4c7275801a8` after expiration reconciliation. No customer charge or supplement was created.
- **Sixth appointment and repeat completion:** six qualifications, one entitlement, repeated confirmation succeeded without a second credit.
- **Hosted dispute exclusion and resolution:** the designated customer's supported `trust_ops.write('report', ...)` command opened synthetic case `94fb895a-8620-4cf9-b5dd-3b0ca23fde26` on appointment `895f972f-1844-49a2-8ca0-58a7d01c1919`. Qualification refresh excluded it while unresolved. The existing independent staff identity used the supported `case_decide` command; the case became `resolved` / `review_completed`, and qualification refresh restored it. Transaction assertions verified both transitions. This was controlled hosted function execution, not a staff browser walkthrough or an actual service allegation. Final counts remained six qualifications and one entitlement.
- **Access controls:** ordinary authenticated users cannot execute the lifecycle harness or reserve settlement; the sandbox worker cannot invoke the harness or write the isolated fixture redemption ledger.
- **Local tests:** 62 unit tests, typecheck and production build passed; changed-file ESLint and diff checks passed. The prior full database regression was not rerun or represented as newly executed.

## Remaining acceptance boundaries

The payment, full refund and full supplement reversal above are actual Stripe sandbox operations. Completion was exercised through controlled hosted service windows and authorized database functions; it was not a naturally elapsed browser service visit. Cash and external balances are synthetic reports, not provider money movement.

A new mixed card/cash completion and partial reward refund policy were not executed in this pass. Partial refunds or disputes keep reward settlement in review; commercial activation remains blocked on those acceptance cases and broader rollout approval. This report does not claim them passed.

Final authoritative Stripe balance retrieval on **2026-12-31** returned platform **$25.00 available / $656.86 pending USD**, and connected merchant **-$1.69 available / $507.31 pending USD**, both `livemode=false`. The platform's $2.01 supplement has returned after reversal. The merchant's negative available balance reflects retained processing cost after refunds and was not covered by platform funding. No additional top-up was created. The disabled synthetic harness had **zero** currently enabled appointments.

Temporary harness access expires and is explicitly disabled after execution; acceptance services are deactivated. No public testing endpoint was added. Original completion safeguards remain in force for ordinary appointments. Live payments and commercial reward redemption remain disabled.
