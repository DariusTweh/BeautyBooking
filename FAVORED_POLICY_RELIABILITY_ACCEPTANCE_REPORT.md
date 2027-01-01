# Favored policy enforcement and reliability acceptance

## Hosted financial closure register

This pass started from application `958ea8e` and hosted documentation release `433a1d7` (`dpl_Di6vemftvriEBqWdtWgnMKJhcXwg`). Stripe returned `livemode=false` for both balances. The platform had $25.00 available and $656.86 pending. Demo Test had −$1.69 available and $507.31 pending. No top-up was needed to start.

| Scenario | Expected | Evidence and result | Final status |
| --- | --- | --- | --- |
| AUTH-C | Reusable authenticated synthetic customer context | Hosted browser verified `/account` with the normal Supabase email OTP callback. Saved Playwright state outside Git with mode `0600`. | VERIFIED |
| AUTH-P, AUTH-HQ | Independent professional and HQ browser contexts | Verified Demo Test Calendar and the existing authorized independent HQ reviewer's synthetic case view. Separate Playwright state files, mode `0600`. Existing roles were used. | VERIFIED |
| FEE-1 | Late fee consolidated with outstanding service balance | Hosted customer authorized $105.00 Checkout after the $30.00 deposit and $30.00 confirmed cash. The charge included the $15.00 late fee and had $0.00 application fee. Actual signed capture. | VERIFIED |
| FEE-2 | Standalone fee after original balance settled | $30.00 deposit and $120.00 confirmed cash settled the $150.00 service. Hosted customer authorized a new $15.00 Checkout with $0.00 application fee. Actual signed capture. | VERIFIED |
| FEE-3 | Challenge, waiver, original-payment refund | The hosted customer challenged and saw collection pause. The professional waived the fee. The independent reviewer authorized through the existing finance RPC. Actual refund `re_3UssWMPVE00Wpbwl2XZ7mgN8` succeeded for $15.00 with two signed events processed. | VERIFIED |
| CANCEL-A | $32.99 timely refund, fee reversal and slot release | Customer used the hosted cancellation preview and confirmation. Original-payer refund `re_3Usqu5PVE00Wpbwl0ZwR01M5` succeeded. $2.99 fee reversed, zero active slot holds, two processed signed refund events. | VERIFIED |
| CANCEL-B | $30 refund from $80 deposit, $50 retained | Controlled hosted deadline with actual deposit `ch_3UsquLPVE00Wpbwl01cocyO2` and succeeded refund `re_3UsquLPVE00Wpbwl0ZSn9Kp7`. Booking fee retained. Slot released and signed refund processed. | VERIFIED |
| CANCEL-C | Professional cancellation and full refund | Professional submitted through the hosted UI. Refund `re_3UsquZPVE00Wpbwl3CdiX94V` returned $32.99, including the $2.99 fee. Zero active slot holds and two processed signed refund events. | VERIFIED |
| CANCEL-D | Prospective policy changes preserve accepted terms | Published 24 hours and a $10 fee for the synthetic service through the authorized hosted policy function. Accepted quote `208d6a30-cb3b-44b5-9bd9-834897efd3a4` retained its entire policy row, including the original deadline and $15 fee. | VERIFIED |
| REWARD-P | Incremental supplemental reversal and entitlement reconciliation | Actual hosted Checkout, signed capture and deployed-worker reconciliation across two partial refunds and final unwind. Financial references below. | VERIFIED |
| REWARD-C | Concurrent reservation and abandonment | Two simultaneous hosted requests for the same earned entitlement returned one reservation and one `22023 Earned reward required` rejection. Stripe expired the winner’s unpaid Checkout `cs_test_a0gQ8PcG2kaIS06OajO0WUz6Svvn6yY7wKcNZI26jiIPuIU5r0HuLadcwE`. The signed event released the reservation with zero charges or transfers. | VERIFIED |
| FEE-SAFETY | Boundary, pro delay, authorization, replay | Controlled hosted transactions denied a fee at the exact end of grace and for a professional-caused delay. A customer assessment attempt was denied. Repeating the authorized assessment produced one fee row and one payable charge per invoice. | VERIFIED |
| MIX | Actual electronic and cash completion with signed event replay and one qualification | Hosted customer confirmed $30 reported cash and confirmed service completion. A $105 Stripe balance charge settled the invoice. The existing reconciler replayed the originally signed inbox event and authoritative Stripe objects. Two repeated completion requests preserved one qualification and one balance charge. | VERIFIED |
| REL-INCIDENTS | First and second confirmed no-shows and a successful initial challenge | Three actual $7.99 deposits. Professional reported no-shows in the hosted browser. Independent HQ confirmed the first and second after controlled challenge deadlines and dismissed the third after the customer challenged it. The first produced zero restrictions and a $4.99 original-payer refund. The second produced one restriction. | VERIFIED |
| REL-RESTORE | Request-only enforcement and 30-day restoration | Hosted instant reservation failed with the request-only error. Three real sandbox paid appointment requests succeeded, with customer-confirmed completions. The hosted account rendered request-only and 3 of 3. Restricted clock transactions proved 30 days without three completions and three without 30 days both failed. All conditions together restored eligibility. | VERIFIED |
| REL-APPEAL | Appeal, role enforcement, incident reversal and restriction recalculation | Customer filed the appeal on `630d07a2-e5c6-476b-ac18-e460ce37c512`. Independent HQ reversed it. The persisted incident changed to dismissed, one audit decision was present, and no restriction remained. The account and HQ views rendered the outcome. Unauthorized reversal was denied in regression. | VERIFIED |
| REL-STALE | Pending instant Checkout cannot reopen under request-only | A controlled hosted rollback trial expired the pending deposit when request-only was added and got the correct refusal from the original Checkout preparation function. No provider operation was issued for that trial. | VERIFIED |
| BLOCK | Studio block, direct and instant request denial, group protection, preserved history and unblock | Demo Test blocked and unblocked in the hosted UI. Controlled hosted checks denied the booking request, instant reservation and another organizer’s genuine invitation for the blocked identity and accepted a request at a separately designated synthetic studio. The existing invoice and dispute remained visible in the browser. A new request succeeded after unblock. | VERIFIED |
| HQ | Authorized professional warning and unauthorized access rejection | An unrelated customer received 404 for a staff case, and the hosted warning RPC denied a customer mutation. HQ rendered and issued a warning on synthetic professional no-show case `0a973cf2-0220-46d3-8c51-09967a998d97`. One case event, one audit record and one outbox notice persisted. The separate unauthorized charge complaint `531c8113-2a67-4a47-9276-b1e2b5ab1fc5` was reviewed and resolved. | VERIFIED |
| VIEW | Three authenticated viewport sizes | Browser exercised cancellation, arrival confirmation, both late-fee invoices, cash and completion confirmations, HQ refund evidence, no-show reports, request-only status and studio blocking. No horizontal overflow on the measured 1440, 768 or 390 px views. | VERIFIED |

Application `2b26e79e577e59b1a57168e5aa210a9671d895ac` reached READY on deployment `dpl_Cz5GDeAa5CDwkzQSoR94YaphmEwB`. Before applying `20270101120000_cumulative_reward_refund.sql`, a restricted hosted backup was verified with 187 table-data entries. The new implementation computes the exact cumulative target, reconciles both sides of each reversal, and records a finance exception on mismatch or failure. Full unit (63), database regression, typecheck, changed-file lint, and production build passed.

Final application commit `0d2b6220255fe1ec7a4e5095f2a90bb44c947b6f` reached READY on `dpl_4Pnfj4y4pxTYvv994NJpma7fmRuN`. The intervening migrations added account reliability status and HQ appeal resolution, expired pending instant Checkouts at restriction, denied new blocked group claims outside the pilot, and enabled a single audited warning on a supported professional case. Restricted backups were verified before the hosted schema changes.

### Candidate B provider reconciliation

Appointment `7c30211d-0936-4889-b49c-8c2fb6fa0c1f`, settlement `7bcebf35-6344-4abb-8d4b-f49c1c026336`. Hosted Stripe Checkout `cs_test_a0yuGXkBqnyCOdSi8iRaOVtWV4pwmhfdh7CHHNQVNIArPVDYoFyf3nC2kz` collected $47.99, application fee $0. Charge `ch_3UsqsCPVE00Wpbwl0MVBxMEl`, cash transaction `txn_3UsqsCPVE00Wpbwl0R34sJPs`, supplement `tr_1UsqsFBVjclNS2jy2CwcuE4B` for $2.01.

| Refund | Original payer refund | Supplemental transfer reversal | Reconciled state |
| --- | --- | --- | --- |
| First $10.00 | `re_3UsqsCPVE00Wpbwl0Ze01WWj` | $0.42, `trr_1Usqu9BVjclNS2jyL6SdlS3L` | $39.58 remaining professional principal. Entitlement redeemed. |
| Second $1.08 | `re_3UsqsCPVE00Wpbwl0xNmYAah` | $0.04, `trr_1UssRfBVjclNS2jyDP1ikpHt` | $11.08 cumulative refund and $0.46 reversed. Isolated rounding on the second refund would yield $0.05. |
| Final $36.91 | `re_3UsqsCPVE00Wpbwl0ZwneR60` | $1.55, `trr_1UssSABVjclNS2jyUdjdINLQ` | $47.99 refunded and $2.01 returned. Original entitlement earned again. |

The supplement posted through platform transaction `txn_1UsqsGBVjclNS2jyNZ974K5Z` and connected payment `py_1UsqsFPVE00Wpbwloim4PzBe`. The three platform reversal transactions were `txn_1Usqu9BVjclNS2jyoXCMkkdP`, `txn_1UssRfBVjclNS2jy2AmSN6NS` and `txn_1UssSBBVjclNS2jy740ukfQs`. Six signed reward-refund events processed. All reconciliation used the same original settlement and entitlement.

### Late-fee financial evidence

| Flow | Appointment and capture | Gross, processing and professional net |
| --- | --- | --- |
| Consolidated late fee and mixed payment | `ae1fae81-e833-48e4-bbdd-718e53c78d7d`. Deposit `ch_3UssT6PVE00Wpbwl2WKsOoEN`. Balance `ch_3UssWCPVE00Wpbwl1cMa1c8U`, `txn_3UssWCPVE00Wpbwl1n3XisCw`. | $105.00 captured, $3.35 processing, $101.65 connected net, $0.00 additional Favored fee. $0.00 invoice outstanding. |
| Standalone and waived | `f0c718ed-ffe5-4431-a8a2-35843016cee7`. Deposit `ch_3UssTPPVE00Wpbwl3XPgQ6aE`. Fee `ch_3UssWMPVE00Wpbwl2qoYxvWv`, `txn_3UssWMPVE00Wpbwl2uAYcgqk`. | $15.00 captured, $0.74 processing, $14.26 connected net, $0.00 additional Favored fee. The original $15.00 card refund reconciled in `txn_3UssWMPVE00Wpbwl2iIJKKUJ`. The reported original service cash stayed external. |

The originally signed combined capture `evt_1UssWDPVE00WpbwlILIgqaHP` was replayed through the operator reconciler. Stripe CLI refused a connected-scoped manual redelivery with “You are not permitted to configure webhook endpoints on a connected account.” Reprocessing the original signed inbox delivery preserved its first processing timestamp and the single balance charge. This is reconciler replay evidence.

A controlled hosted rollback trial also assessed, recorded as cash, and waived a one-cent test fee. The existing external refund command linked the full amount to the original cash entry, cleared the invoice, and created zero Stripe refund jobs.

All three cancellation appointments had zero queued, failed or sending obsolete reminders and two cancellation outbox records. The original customer and professional appointment screens rendered cancellation confirmation. The cancellation refund cases show successful provider refunds. Outbox creation and suppression do not establish delivered mail.

The first confirmed no-show retained one cent of the $5.00 deposit and kept the $2.99 fee. Original-payer refund `re_3UssYiPVE00Wpbwl06ctSNDT` succeeded for $4.99. The appeal reverted the second incident's reliability determination. Its separate cancellation finance obligation was not executed as part of the appeal.

### Browser evidence and cleanup

Screenshots are in the local acceptance screenshots directory outside Git. Representative views include `timely-390.png`, `arrival-390.png`, `combined-balance-390.png`, `standalone-balance-390.png`, `hq-late-refund-390.png`, `reliability-390.png`, `appeal-hq-decision.png` and `blocking-390.png`. The matching desktop and tablet images use `1440` and `768` suffixes.

Local screenshot directory: `~/.codex/favored-hosted-acceptance/screenshots/`. The normal Supabase email-OTP callback was exercised through isolated Playwright browser contexts as the authorized synthetic customer, Demo Test professional, and existing independent HQ reviewer. The reusable authentication helper and mode-`0600` context state are kept separately from screenshots and Git. Screenshots of synthetic review pages show the test workflow, not a commercial customer case.

After the controlled tests, the original accepted start times and challenge deadlines were restored for the no-show fixtures. Zero harness controls or synthetic services remain active. The synthetic account has zero studio blocks, zero request-only restrictions and one authoritative entitlement. Browser sessions and refresh credentials are kept outside version control.

The final balance read showed $203.52 available and $505.25 pending on the platform, with $221.61 available and $507.31 pending on Demo Test. Both were USD and `livemode=false`. No platform balance covered a merchant refund.

## Prior policy pass

## Baseline and scope

GitHub main and the hosted Favored alias started at `ec9151a50c71073e9a28e0563afeac46599bddaf`. Vercel reported READY for `dpl_WuXsVZNij3BndXUxXCmRmeJG7ABc`. The hosted database is `yexvdwjftmwnykexmgda`.

Application changes are in `958ea8ebb02295d6a7b2066c9aa8959b90f38d6b`. Vercel reported READY for `dpl_16DA7Tm6JmYF4wFL6gjnn6QBXbm7` on the hosted alias. Supabase recorded the forward migration as `20261231191712`. Before applying it, a TLS-verified PostgreSQL backup was written outside the repository with file mode `0600`. Its restore catalog contained 187 table-data entries.

The tests start from the existing policy snapshots, booking commands, invoice and Checkout revision checks, original-payer refund obligations, notification outbox, HQ cases, professional blocks, group participation review, and loyalty qualification. The previous acceptance reports contain the historical Stripe transactions.

## Changes

- The cancellation form shows the accepted deadline in the appointment time zone and previews the deposit refund, booking fee refund and retained deposit for a standard paid appointment. The cancellation event still determines eligibility when submitted. Prior refunds, prepayments and rewarded deposits fall outside the preview.
- Professionals can record arrival at the current server time. A professional-recorded arrival requires customer confirmation before it can support a late assessment. A recorded arrival prevents automatic confirmation of a conflicting no-show report through the appointment command. The existing support path accepts challenges to arrival evidence.
- A confirmed no-show releases the confirmed slot and queues a deduplicated reliability notice with the first-warning or request-only guidance.
- Restoration requires three consecutive successful completions after the relevant restriction and confirmed-incident cutoff, the 30-day minimum, payment settlement and clearance of relevant disputes. The restoration and no-show decisions share the account lock.

Migration `20270101090000_appointment_protection_enforcement.sql` extends the existing authorization boundaries and invoice workflow. The interface changes reuse the existing Favored panels and forms.

## Evidence

| Scenario | Classification | Result |
| --- | --- | --- |
| A, B, N | Local integration verified | Frozen policy, booking-window grace, a timely $150 deposit plus $2.99 fee obligation, and a late cancellation with $50 retained on the fixture's accepted terms. The forfeiture function capped a $150 disclosure and deposit at $100 on a $200 service. These refund records are synthetic. |
| C, D, E, F | Local integration and provider fixtures verified | Arrival at exactly 15 minutes was ineligible. A customer-confirmed professional arrival beyond grace allowed one $15 assessment. The fixture invoice combined a $50 balance and $15 assessment. Challenge paused the assessment and waiver returned the payable balance to $50. The requested five price points produced caps of $4, $7, $17, $25 and $25. Actual Checkout collection of the late fee is outstanding. |
| H, I, J, K, L, Q | Local integration verified | Challenge and dismissal, confirmed reports, reservation release, one warning outbox record, request-only enforcement, business-scoped blocking, unauthorized access rejection, and restoration timing were exercised. Refund replay, signed event handling and group consent used the existing fixtures. |
| O | Local integration with mocked Stripe capture | Confirmed a mixed-payment invoice after reconciling $55 electronic and $10 cash, then replayed customer confirmation. Exactly one qualifying progress row resulted. |
| Q, hosted database | Controlled hosted synthetic lifecycle verification | On existing synthetic appointment `732c266b-3673-496e-af48-6ea493ccf313`, an authorized customer read returned the completed appointment and a professional-only arrival action was denied. The retired RPC granted no execute privilege to authenticated users. The transaction was rolled back and zero hosted harness designations were enabled. |
| P | Blocked on approved allocation | A partial refund on a $47.99 customer charge plus a $2.01 supplement needs an approved rule for retained principal, supplement recovery, rounding, and entitlement treatment. The settlement remains eligible for finance review under existing code. No partial provider refund was issued. |
| G, M and hosted browser scenarios | Unverified in this run | Professional-delay enforcement and HQ paths exist. New end-to-end professional accountability decisions, all entry-point replays, and 1440, 768 and 390 px browser checks remain open. |

Local verification passed all 62 unit tests, the full database regression command, changed-file lint, TypeScript and the production build. The database suite used a private loopback copy of the existing PostgreSQL 17 Supabase stack on port 55432 with later migrations applied. The final hardening script reported that its optional Storage bucket check was disabled for that copy.

To reproduce, use a loopback Supabase database with repository migrations and seed data. Put `/opt/homebrew/opt/libpq/bin` on `PATH`, set `PASS_A_TEST_DB_URL` to the loopback connection, and run `npm run test:db`. The focused policy and invoice cases are in `scripts/test-favored-pass2-db.mjs` and execute through the suite's isolated runner. Run `npm test`, `npm run typecheck`, and `npm run build` from the same checkout.

## Open acceptance from the prior policy pass

See the hosted financial closure register for the superseding evidence. Location assistance remains deferred. Commercial redemption remains disabled.
