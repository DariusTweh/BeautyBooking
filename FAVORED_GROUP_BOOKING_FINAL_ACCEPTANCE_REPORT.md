# Favored group booking acceptance

## Release and scope

The pass started at `f96c6e9f1b9984866c3f18a8c8a52b5c43a6f319` on `dpl_FXYskJMv8JVoLmPw3fAMgPAtQZQE`. The final tested application commit is `ed0aaa777f14bbf9dfc8aae44f5bec60c44bb737` on `dpl_7wtB4G1AD9xDQiNAfZTX9gwiMF6R`. Changes and reports are on `work/group-refund-acceptance`.

The release uses the existing Favored interface, catalog, group quote and reservation locks, independent participant policy consent, connected Stripe Checkout, retained original-payer ledgers, signed Stripe inbox, and notification outbox. Hosted Supabase project `yexvdwjftmwnykexmgda` was backed up before changes. All provider operations were sandbox operations on `acct_1UsRAIPVE00Wpbwl`.

| Hosted migration | Change |
|---|---|
| `20270101173000` | Authorizes ordinary refunds from frozen cancellation terms and records actionable worker states. |
| `20270101174000` | Covers earlier accepted group cutoffs and prioritizes current invitations and refund notices. |
| `20270101174819` | Releases only the cancelled participant's occupied interval and preserves the remaining ranges and original quote. |
| `20270101175112` | Lets an organizer pay their own accepted seat in independent mode without taking on another participant's payment. |

## Acceptance register

Statuses reflect the requested scope for each row. Local fixtures are identified where they supplement hosted evidence. A failed row may have passed individual steps.

| Scenario | Expected and actual evidence | Status |
|---|---|---|
| G1 | Two-person group from saved and reopened draft to invited participant, separately accepted consent, Stripe payment and confirmed schedule. Group `a3217e08-90bd-47da-8bf8-9a76efeccc37`, two $2.49 fees, sponsor charge `ch_3Usv7mPVE00Wpbwl1ugXaGZr` for $104.98. Signed Checkout event `evt_1Usv7nPVE00WpbwlWAhlhwBD`. Two separate four-hour dates. | VERIFIED |
| G2 | Three independent payers and $7.47 total fee. Hosted group `81ab2a9e-b990-4a0a-919f-17dad81c14dd` captured three $52.49 charges from three distinct payers and confirmed three appointments. Signed payment references are below. | VERIFIED |
| G3 | Hosted group `6089aedb-ca9d-4646-b3ca-46243834d400` confirmed six seats. The organizer covered three seats including their own, and three other adults paid separately. Four signed captures allocated exactly $9.99 across six seats. | VERIFIED |
| G4 | Fully sponsored two-person group paid $104.98 on one connected charge. Organizer payment obligations and individual participant consents were recorded separately. Confirmed hosted groups `a3217e08-90bd-47da-8bf8-9a76efeccc37` and `ad33ab8e-9de9-46fd-a68b-a1468335a6de`. | VERIFIED |
| G5 | Hosted group `dc213c78-5ae5-4950-9b85-bf8f20471199` saved and reopened a ten-seat draft, sent nine individually scoped invitations, recorded ten consents, and confirmed ten reservations on three dates. Two services and a duration-changing add-on were quoted. Stripe captured $449.99 with a $9.99 fee. | VERIFIED |
| G6 | Hosted rollback under an authenticated organizer rejected one and eleven participants with SQLSTATE `22023`. Local database tests accepted ten. | VERIFIED |
| G7 | Hosted fee function returned 498, 747, 996, 999, 999, 999, 999, 999 and 999 cents for sizes two through ten. The accepted quote splits cents by stable seat order and allocates the remainder to the first seats. Six splits 167/167/167/166/166/166 and ten splits nine 100-cent shares and one 99-cent share. Hosted two-person ledgers reconciled $2.49 per place. | VERIFIED |
| G8 | Unrelated authenticated customer got 404 on the group page before a valid invite. Authenticated hosted rollback rejected unrelated, expired, revoked and cross-account redeemed-link use. A legitimate replay retained one claim. | VERIFIED |
| G9 | Hosted sponsor and participant accepted separately. Local checkout and consent fixtures exclude an unaccepted place and verify that authority to fund another seat does not grant authority to consent. | VERIFIED |
| G10 | Local database tests reject a competing checkout when a sponsorship already reserves the same seat. Authenticated hosted probes rejected a second sponsor or participant checkout for the funded sponsored group. Its original charge count stayed at one. | VERIFIED |
| G11 | Group `c4363100-561c-40cb-9e09-7a9f18410cc7` used two independent $52.49 charges. Guest cancellation released only the guest's reservation in the hosted database and queued an original-payer refund. The organizer's slot and charge remained intact. See F3. | VERIFIED |
| G12 | Sponsored participant cancellation returned the deposit and exact $2.49 fee to the organizer. Pre-fix and post-fix paths are documented with their distinct evidence in the refund report. | VERIFIED |
| G13 | Two partial refunds on one provider charge returned $104.98 with $4.98 in exact fee reversals. The first run required independent finance approval on one pre-fix job. A fresh hosted retest returned two $52.49 refunds and reversed two $2.49 fees without finance approval, with both signed event pairs processed. | VERIFIED |
| G14 | Local case fixtures preserved the accepted forfeiture and left other places intact. The hosted agreement rejected a rollback attempt to change its frozen cutoff. No fresh hosted late participant settlement was completed. | FAILED |
| G15 | Professional cancelled the separately paid three-person group in the browser. Three reservations released and the worker returned $52.49 to each original payer, with $7.47 in total fee reversals and signed delivery evidence. | VERIFIED |
| G16 | A paid amendment can record participant consent. The acceptance suite shows the existing accepted quote and reservation remain in place after consent. A paid individual group move with a confirmed replacement and deposit carryover is incomplete. | FAILED |
| G17 | Professional and participant views expose proposed terms. A hosted organizer proposal with individual acceptance and coordinated appointment moves remains incomplete. | FAILED |
| G18 | Local tests cover replacement invitation scope and suppress the previous invitation. Paid replacement, new consent and original-payer financial reconciliation were not completed hosted. The owner still needs to decide whether a replacement uses the released seat’s frozen fee allocation and how refunds affect the remaining room under the $9.99 ceiling. | FAILED |
| G19 | Local paid amendment proposal and participant acceptance passed. The test preserves the prior quote and charge rather than exercising a revised participant invoice. Hosted invoice adjustment remains incomplete. | FAILED |
| G20 | The continuation added separate capped balance sponsorship and removed automatic balance liability from deposit sponsorship. Local database regression verifies separate organizer authorization, participant payment, partial sponsor coverage, and zero balance fees. The hosted migration is applied. Actual hosted Stripe Checkout for independent and separately sponsored balances, and mixed electronic/external settlement, were not completed. | FAILED |
| G21 | Controlled hosted rollback on the paid six-seat group completed one participant. The group remained confirmed, with one completion, six active places, and zero welcome reward records for the group. Local fixtures exercised completion authorization. | VERIFIED |
| G22 | Local operational regression covers individual reliability, dispute review and studio blocks. It does not establish the entire hosted participant-specific group dispute and appeal workflow. | FAILED |
| G23 | Reused the previously verified group invitation and original-payer refund delivery evidence below. Resend daily sending allowance is exhausted. Eight outstanding actual email cases are listed in the continuation addendum and are blocked; no queued message was marked delivered. | BLOCKED BY EXTERNAL DEPENDENCY |
| G24 | Two simultaneous hosted invitation requests produced one durable claim. Two simultaneous conflicting quote requests produced one hold and one capacity rejection. Synthetic groups `9032f797-a7bb-404d-a38e-7ce23615fdf8` and `bb1d884e-e643-490c-a511-a04f76a9dd53` were declined after the exercise and had zero active holds. | VERIFIED |
| G25 | Hosted browser returned 404 before invitation. Hosted rollback allowed a participant and their professional to read a synthetic private image and denied the sponsor, other participant and finance image access. Finance saw the $449.99 group total and a customer was denied the staff record. Local tests cover payer-scoped chargeback evidence and HQ authorization. Live group dispute and appeal scenarios remain under G22. | VERIFIED |
| G26 | Authenticated Favored wizard, funded organizer view, guest cancellation controls and professional management reviewed at 1440, 768 and 390 px. Satoshi was computed at each width and no horizontal overflow was measured. | VERIFIED |

## Three independent payers

Group `81ab2a9e-b990-4a0a-919f-17dad81c14dd` confirmed three separately scheduled appointments. Each payer paid $50.00 in service deposit and $2.49 in coordination fee. The total collected was $157.47. The subsequent professional cancellation and three automatic refunds are documented in the companion refund report.

| Payer | Sandbox charge | Signed Checkout event |
|---|---|---|
| `5cfbedc5-0df5-4d68-a5bf-600840406d7b` | `ch_3UtA61PVE00Wpbwl3bfDezgE` | `evt_1UtA62PVE00WpbwlHRKktqTf` |
| `af35d0dd-53c8-4b48-850b-b21ed92c875f` | `ch_3UtA60PVE00Wpbwl2h61UsL3` | `evt_1UtA61PVE00WpbwlOd3rv3gA` |
| `f54ee71e-8663-4c42-a283-85f9848ac3a9` | `ch_3UtA61PVE00Wpbwl3xknVut9` | `evt_1UtA62PVE00WpbwlaG6Fazim` |

## Six- and ten-participant payment and capacity evidence

Six-person group `6089aedb-ca9d-4646-b3ca-46243834d400` confirmed six places. Organizer charge `ch_3UtAI8PVE00Wpbwl2A85FohI` covered positions 1 through 3 for $125.01. Each share included $40 in principal and $1.67 in fees. The independently paid positions 4 through 6 used charges `ch_3UtAI8PVE00Wpbwl09XbXcaS`, `ch_3UtAIBPVE00Wpbwl1gHfJSkp` and `ch_3UtAI8PVE00Wpbwl0Saxz4Sj` for $41.66 each, including a $1.66 fee. All four signed Checkout deliveries processed. The final one followed the scheduled workflow reconciliation. Total principal was $240 and the fee was $9.99.

Ten-person group `dc213c78-5ae5-4950-9b85-bf8f20471199`, accepted quote `ed907011-b16b-4f2d-b846-f4343030e12f`, had ten confirmed slots across February 23–25. It combined 2 Braids and Box braids or twists. The invited adult selected Beads, adding 30 minutes and $15 to a 45-minute service. Accepted durations were 45, 75, 120, 45, 45, 45, 120, 45, 45 and 120 minutes. Nine participants had a $1 fee and the tenth had a $0.99 fee. The organizer captured $440.00 in deposits and $9.99 in fees on `ch_3UtAKbPVE00Wpbwl2URJHZ9V`, signed Checkout event `evt_1UtAKcPVE00Wpbwl03c9DMqV`. The total service value was $505.00 and the future service balance was $65.00.

## Hosted defects and retests

- The older group-cutoff path required finance approval for a timely cancellation. The migration reused the stored cutoff and immutable payer allocations for ordinary refunds. Historical review records were preserved.
- Cancelling a direct participant originally left their future slot occupied. After the fix, the hosted independent group had an active organizer reservation and a cancelled guest reservation that no longer held the guest's time.
- Independent mode originally required an organizer to record sponsorship for their own seat. After the fix, two independent parties each opened an eligible $52.49 Checkout. The organizer's own payment did not create sponsorship for the other participant.

## Notification and browser evidence

The second fixture invitation outbox `53cfb2e9-6a9b-4d81-8ca2-dda098e2e297` was delivered. Resend accepted it as `01a2d25f-1899-7a36-add6-95f6a45f3989`. Signed event `msg_3OIKjs7mVEYZB25AGfRdyE5fehj` and Gmail receipt `1a2d25f1a3799574` both verified delivery. Three original-payer group refund emails were also present in the controlled mailbox as `1a2d269ce40365dd`, `1a2d269ceab7770e` and `1a2d269cf7cb5d96`. The corresponding batch had signed Resend delivery records. The original test invitation was claimed from the shared link and its now-obsolete outbox notice was cancelled.

Restricted browser evidence is stored outside Git. Final screenshots include the organizer at [1440 px](/Users/dariustweh/.codex/favored-group-acceptance.jULjia/final-organizer-1440.png), [768 px](/Users/dariustweh/.codex/favored-group-acceptance.jULjia/final-organizer-768.png) and [390 px](/Users/dariustweh/.codex/favored-group-acceptance.jULjia/final-organizer-390.png), with matching wizard, guest and professional states. The group list empty state was captured before creating the synthetic groups.

## Cleanup

Six paid synthetic events were cancelled through participant or professional lifecycle actions. The two concurrency fixtures were declined. Hosted verification found zero active group reservations, zero usable invitation links, and zero active individual fixture reservations. The temporary direct group merchant enrollment was removed, and the synthetic lifecycle service returned to its prior inactive setting. The controlled individual cancellation deadline returned to its original value. Customer, provider, signed delivery and audit records were preserved.

Across the six paid groups, 12 sandbox charges totaled $1,172.39. The scheduled worker settled 25 original-payer refunds totaling $1,172.39, reversed all $42.39 in group fees, and processed a signed Stripe delivery for every refund. The restricted reconciliation ledger contains all charge, payer, refund, fee-reversal and event references. [Group provider evidence](/Users/dariustweh/.codex/favored-group-acceptance.jULjia/group-provider-reconciliation.json)

## Regression and release decision

All 66 unit tests and 92 database test cases passed, along with the standalone policy/recovery and hardening checks. The group payment suite contributed 25 database cases. Local regression includes instant and approval-required booking, invoices, partial payments, late fees, existing cancellation/no-show classifications, recovery, notifications, loyalty reversal, and HQ authorization. Type checking, changed-file lint and production build passed. The native local fixture did not provide Supabase Storage, so the database hardening run exercised its non-Storage branch. Private group reference access was separately tested by the group fixture.

The hosted pilot build is deployed and live-payment and commercial reward activation were left disabled. Commercial group activation remains gated by eight incomplete scenarios. They cover late group cancellation, paid participant rescheduling, group schedule proposals, replacement, price amendments and invoicing, balance settlement, reliability and appeals, and the full notification delivery matrix. Financial history, signed events and controlled evidence are retained.

## Continuation — 2027-01-01

Implemented G20 balance authority separation in migration `20270101180000_separate_group_balance_sponsorship` and added a distinct organizer balance sponsorship action. A deposit sponsor is no longer automatically eligible to pay a participant's balance. Local group payment regression passed 25/25. Hosted migration application succeeded; hosted balance rows were empty at application time. No hosted Stripe transaction was made in this continuation, so G20 remains FAILED under the hosted evidence standard.

Migration `20270101181000_pause_notifications_on_provider_quota` was applied. The hosted email channel is paused for 24 hours. A verification query found 428 email outbox records with no provider ID in queued or failed state, including 407 due records; the migration left their status, retry timestamps and delivery evidence untouched. Email claim suppression is verified locally and on the hosted database. Provider acceptance is never inferred from queue state.

Previously verified G23 email evidence is reused: the group invitation and original-payer refund messages documented above. The remaining actual delivery cases are each **BLOCKED BY EXTERNAL DEPENDENCY — Resend daily sending allowance exhausted**:

1. Participant acceptance or confirmation.
2. Sponsored deposit confirmation.
3. Independent deposit confirmation.
4. Outstanding deposit reminder.
5. Appointment preparation reminder.
6. Rescheduling proposal.
7. Accepted rescheduling confirmation.
8. Participant cancellation confirmation.

Local regression also verified that a quota pause suppresses invitation delivery while the secure invitation link remains usable and the undelivered notification remains queued. G14, G16, G17, G18, G19 and G22 still lack the required hosted lifecycle evidence. G18's replacement fee policy still requires owner resolution. No new synthetic hosted fixtures or refunds were created.
