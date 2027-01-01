# Favored refund automation acceptance

## Release and scope

The public staging baseline was commit `f96c6e9f1b9984866c3f18a8c8a52b5c43a6f319`, Vercel deployment `dpl_FXYskJMv8JVoLmPw3fAMgPAtQZQE`. The final tested application commit is `ed0aaa777f14bbf9dfc8aae44f5bec60c44bb737`, promoted as `dpl_7wtB4G1AD9xDQiNAfZTX9gwiMF6R` on the existing staging project. The first refund worker release was `dpl_52j7di4m6y4Ti9X4Uyy2owDQUbzf`.

Hosted database `yexvdwjftmwnykexmgda` contains migrations `20270101173000`, `20270101174000`, `20270101174819`, and `20270101175112`. The initial TLS-verified backup was restricted to the application schemas and had 153 table-data entries. Later migrations had separate restricted archives for their affected group and finance schemas. Financial history and signed deliveries remain in place.

All provider operations used the designated Stripe sandbox merchant `acct_1UsRAIPVE00Wpbwl`. Refund requests ran through the protected Stripe worker using the existing GitHub workflow. The fresh acceptance runs used workflow dispatch through the same endpoint and authorization as the scheduled runs. Scheduled workflow executions were also observed. The nominal five-minute schedule had gaps of several hours in the hosted run history.

## Earlier execution failures

- The set of historical records confirms two failed worker attempts followed by operator-created refunds. The voluntary job `e354f534-ab5b-4b63-b84a-021200fe53bb` began at 01:20:16 UTC. The $0.01 sandbox refund `re_3UsuHkPVE00Wpbwl3dWIPtWP` was created at 01:20:57 UTC and reconciled from signed event `evt_3UsuHkPVE00Wpbwl3jL5cmxe`. The cleanup job `b020f8d4-fd9c-4e17-aec4-41a18fe4befb` began at 01:25:22 UTC. The $7.99 refund `re_3UsuQlPVE00Wpbwl1UVr7rNe` was created at 01:25:55 UTC, reversed $2.99 in fees, and reconciled from `evt_3UsuQlPVE00Wpbwl1QfAPrtO`.
- The Stripe scheduler alias still targeted the December 27 deployment `dpl_E3oUjvCQuUbipoJzpnoLMgtTDSbQ` at the start of this pass. Its code predated the current refund basis checks and legacy-job guard. The separate stale direct-charge cancellation job had been archived in the prior pass. I repointed the protected alias to the tested worker and verified its GitHub OIDC invocation.
- The historical error was recorded only as `StripeInvalidRequestError`. Reconciliation subsequently cleared the job error field. The original Stripe error code, parameter, and request ID could not be recovered from the available evidence. Stale worker routing is confirmed. The exact Stripe rejection is unresolved.
- The worker now persists a safe provider error type, code, parameter and request ID when present. It distinguishes funding shortfalls, rate limits, transient errors and permanent review. It rechecks the original merchant, charge, approved allocation and provider refund references. Existing idempotency keys are unchanged. The group worker keeps separate keys for the payer refund and exact fee refund. [Stripe refund API](https://docs.stripe.com/api/refunds/create) and [application fee refunds](https://docs.stripe.com/api/fee_refunds/create).

## Acceptance register

| Scenario | Expected and actual evidence | Status |
|---|---|---|
| F1 | Hosted customer timely cancellation. Charge `ch_3Usv7iPVE00Wpbwl2Tur8nu7` on booking `01d2168a-dba2-4fbb-a9f1-2122ea53b48a`. Policy job `3b6b8421-d9b1-4e55-a291-6c5f435481be` dispatched at 02:02:43 UTC in workflow `53073057879`. Stripe refund `re_3Usv7iPVE00Wpbwl2e6C8GZa` returned $32.99. Signed events `evt_3Usv7iPVE00Wpbwl2i1KN9VY` and `evt_3Usv7iPVE00Wpbwl29UNsL5t` processed. Signed application fee event `evt_1UsvB3BVjclNS2jyuN1PDMjv` confirmed $2.99 reversed. The earlier app wake deferred the job during rollout without making a provider call. | VERIFIED |
| F2 | Hosted professional cancellation. Charge `ch_3UsvBhPVE00Wpbwl1TfPLjxi` on booking `dc5896b2-a241-4dff-9f37-a48bc8386512`. Policy job `50e25c1a-393c-440c-ab3c-706e7f7c2024` dispatched at 02:05:15 UTC in workflow `53073293106`. Refund `re_3UsvBhPVE00Wpbwl1F4TEQgk` returned $32.99 with $2.99 reversed. Signed events `evt_3UsvBhPVE00Wpbwl1QbPtMRt` and `evt_3UsvBhPVE00Wpbwl1L3T68T6` processed. | VERIFIED |
| F3 | Independent participant refunded $52.49 on `ch_3UtA1FPVE00Wpbwl0bEiTFYI`. Policy job `384f6a97-5e65-43c8-9afc-31712c4d5abd` dispatched at 17:54:52 UTC in workflow `53176483701`. Provider refund `re_3UtA1FPVE00Wpbwl0ovWa0BE` and exact $2.49 fee reversal `fr_1UtA2UPVE00WpbwlKNVhaJI1`. Other participant's payment and calendar reservation were unaffected. Signed events `evt_3UtA1FPVE00Wpbwl0rBCYLfz` and `evt_3UtA1FPVE00Wpbwl0aiO018M` processed. | VERIFIED |
| F4 | Sponsored participant cancelled on the post-fix retest charge `ch_3UtA0lPVE00Wpbwl3OkLjtwE`. The worker returned $52.49 to the organizer and reversed $2.49 of fees without finance approval. See the automatic retest. | VERIFIED |
| F5 | Two separately authorized cancellations returned $104.98 on the same charge, reversed $4.98 in exact fees, and left zero refundable charge balance. Both were dispatched by the deployed worker. See the automatic retest. | VERIFIED |
| F6 | Controlled late cancellation retained the disclosed $0.01. The normal browser booked and paid the recovered opening. The professional requested the retained-cent refund and HQ authorized the voluntary disbursement. The deployed worker created the $0.01 refund on its first attempt. See evidence below. | VERIFIED |
| F7 | Stripe resent the original signed F1 `refund.created` delivery to the sandbox Connect endpoint. Hosted storage retained one signed inbox row, one durable job and one refund. The local mocked-provider test throws after provider acceptance and recovers by looking up the existing job metadata without creating a second refund. | VERIFIED |
| F8 | Controlled local fixture sets available merchant card funds below the authorized amount. No refund API call is made, the group job retains a funding shortfall and retries once merchant funds are available. Successful mocked refund and exact fee reversal were reconciled. Hosted Stripe balance was left funded for acceptance. | VERIFIED |

## Shared-charge reconciliation

The first hosted $104.98 organizer payment `ch_3Usv7mPVE00Wpbwl1ugXaGZr` split into two $50.00 deposits and two $2.49 fees. The first cancellation exposed a legacy grouped-policy fallback that still required review. Independent synthetic finance authorized that pending job once for cleanup. The deployed worker executed it. Migration `20270101174000` added automatic authorization from the already accepted group cutoff for new eligible cancellations. The organizer's subsequent cancellation on the same charge used automatic authorization.

| Job | Original payer refund | Fee reversal | Signed processed refund events |
|---|---|---|---|
| `4fb9ba2d-06ed-4860-9233-840a3f0a1426` at 02:05:04 UTC | `re_3Usv7mPVE00Wpbwl1lJgpGl7`, $52.49 | `fr_1UsvDKPVE00WpbwlDaAgrdhK`, $2.49 | `evt_3Usv7mPVE00Wpbwl1ut0VBWd`, `evt_3Usv7mPVE00Wpbwl1GbtQygd` |
| `8f5238f2-e303-4bc9-a3c8-5fcaeb368abf` at 02:09:39 UTC | `re_3Usv7mPVE00Wpbwl1dskgyCC`, $52.49 | `fr_1UsvHlPVE00WpbwlPTVDgQAQ`, $2.49 | `evt_3Usv7mPVE00Wpbwl1SI0pys8`, `evt_3Usv7mPVE00Wpbwl1xHckpfF` |

Total returned to the original payer was $104.98. Total fee reversal was $4.98 and the remaining refundable charge amount was zero.

### Automatic retest

For group `ad33ab8e-9de9-46fd-a68b-a1468335a6de`, the invited guest and organizer cancelled separately. Both $52.49 refunds returned to payer `5cfbedc5-0df5-4d68-a5bf-600840406d7b`. The first run `53176664328` left $52.49 refundable and $2.49 of fees intact. The second run `53177080423` brought the totals to $104.98 returned and $4.98 of fees reversed. Both jobs used the accepted policy without a finance review.

For professional cancellation of the independently paid three-person group `81ab2a9e-b990-4a0a-919f-17dad81c14dd`, the same scheduler returned $52.49 and reversed $2.49 in fees for each original payer. The five rows below are actual connected-account provider operations with processed signed deliveries.

| Original charge | Worker job and start | Provider refund | $2.49 fee reversal | Signed processed refund events |
|---|---|---|---|---|
| `ch_3UtA0lPVE00Wpbwl3OkLjtwE` | `77bd6f71-818a-431a-b8ae-ea0212437e0d` at 17:56:22 UTC | `re_3UtA0lPVE00Wpbwl3vdCcJ3r` | `fr_1UtA3wPVE00Wpbwlng2DbqG3` | `evt_3UtA0lPVE00Wpbwl3iyBB2mp`, `evt_3UtA0lPVE00Wpbwl3Yz3TWJx` |
| `ch_3UtA0lPVE00Wpbwl3OkLjtwE` | `894fcbff-94b3-4f48-9b63-f90dabe71902` at 18:00:16 UTC | `re_3UtA0lPVE00Wpbwl3Ypu2IDN` | `fr_1UtA7iPVE00Wpbwlz7WL81kB` | `evt_3UtA0lPVE00Wpbwl3WYQv0mi`, `evt_3UtA0lPVE00Wpbwl3srEMIee` |
| `ch_3UtA61PVE00Wpbwl3xknVut9` | `2b4b61b9-207f-4b6d-9efc-882c6750b248` at 18:00:02 UTC | `re_3UtA61PVE00Wpbwl3wQ3U9uZ` | `fr_1UtA7UPVE00WpbwlRhz2ZFvq` | `evt_3UtA61PVE00Wpbwl3nHGOSHh`, `evt_3UtA61PVE00Wpbwl3e3tYVwY` |
| `ch_3UtA60PVE00Wpbwl2h61UsL3` | `2d095c10-6d71-4b36-94ae-0bc7877df653` at 18:00:05 UTC | `re_3UtA60PVE00Wpbwl2tUCVgtI` | `fr_1UtA7YPVE00WpbwlwQtwlfPX` | `evt_3UtA60PVE00Wpbwl2DBH8Aq4`, `evt_3UtA60PVE00Wpbwl2ALUiDRl` |
| `ch_3UtA61PVE00Wpbwl3bfDezgE` | `3224dbb1-848c-4ed2-897f-edd8c7df42ab` at 18:00:09 UTC | `re_3UtA61PVE00Wpbwl3pHOLWZo` | `fr_1UtA7bPVE00Wpbwl5ikw9cQp` | `evt_3UtA61PVE00Wpbwl3fj7NTzS`, `evt_3UtA61PVE00Wpbwl35qi6MyS` |

## Voluntary recovery and replacement cleanup retests

Original appointment `3e58250c-f17a-4b8f-8237-260816ba5924` captured $7.99 on `ch_3UtAA0PVE00Wpbwl0QSAPIDd`. The accepted policy disclosed a one-cent late forfeiture. The synthetic deadline alone was moved to exercise that branch, then restored to January 10 at 15:00 UTC. The authorized $4.99 refund `re_3UtAA0PVE00Wpbwl0ipqEooV` ran on worker job `0404310c-73be-4d46-9cc5-6f5286a9108a` at 18:04:18 UTC.

A separate authenticated payer booked the opening `4d5fb6ba-0b93-480f-9d8c-25a77d6e2e89`. Replacement appointment `8a327096-0aa0-4ca0-bd51-8856688b1a77` paid $7.99 on `ch_3UtABhPVE00Wpbwl2wa0W9tF`. The professional offered the retained cent in the hosted UI, decision `6cc03361-1801-4942-9e54-b45195f68a42`. After independent authorization in case `72d3f967-8a2c-4118-b1cb-64ca75053ce4`, workflow `53177845251` ran job `aaa809a4-310a-40da-b87c-01c97928c650` at 18:06:13 UTC. Stripe refund `re_3UtAA0PVE00Wpbwl0rkO9j2X` returned $0.01 to the original payer. Signed event `evt_3UtAA0PVE00Wpbwl0Qu9x4HL` processed. The original $2.99 fee remained intact. No operator initiated a Stripe refund.

The professional then cancelled the paid replacement. Workflow `53178046152` ran job `7cdb89fa-bbb2-414f-ace3-d5ff396e52a8` at 18:07:47 UTC. Stripe refund `re_3UtABhPVE00Wpbwl2SzcB4Gg` returned $7.99 and reversed $2.99 in fees. Signed events `evt_3UtABhPVE00Wpbwl2tR7SoJ8` and `evt_3UtABhPVE00Wpbwl2UDx0vkk` processed. The synthetic service was returned to its inactive setting.

## Notifications, cleanup and readiness

The F1 cancellation refund email reached the controlled mailbox, Gmail receipt `1a2d0bd9efe02d01`. Resend originally throttled the refund confirmation requests with HTTP 429, then accepted them on retry. The two relevant provider IDs are `01a2d0bd-9b7f-7d86-9f41-2068b5a017ae` and `01a2d0bd-9bb2-717b-a9a9-6edce469aa7f`. Six paid groups reconciled $1,172.39 across 25 refunds and $42.39 in fee reversals, with a processed signed delivery for every refund. All synthetic group and individual reservations were cleared, historical payment and audit records were retained, and temporary enrollment and service settings were restored. [Group provider evidence](/Users/dariustweh/.codex/favored-group-acceptance.jULjia/group-provider-reconciliation.json)

Ordinary eligible cancellations exercised here no longer require an operator to create the refund in Stripe. Complete notification delivery coverage and predictable schedule cadence still need acceptance before commercial activation. The earlier Stripe request rejection remains unresolved at the parameter level despite successful fresh worker executions for both amounts.

## Continuation — 2027-01-01

No new payment, refund, or unattended scheduled refund was created in this continuation. The prior F1–F8 evidence remains unchanged. GitHub Actions schedule runs were rechecked: the Stripe and notification workflows are configured for every five minutes with GitHub OIDC and Vercel Trusted Sources, but observed hosted runs have gaps of multiple hours. This does not satisfy the unattended cadence target or prove a fresh refund was initiated by a scheduled invocation. See `FAVORED_WORKER_SCHEDULING_ACCEPTANCE_REPORT.md`.
