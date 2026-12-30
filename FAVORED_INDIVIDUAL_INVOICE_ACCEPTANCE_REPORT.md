# Favored individual appointment invoice acceptance

## Release

| Item | Result |
| --- | --- |
| Starting GitHub main and Vercel release | `902fa164d1dc15580ff9e80b923053df37cf0f56` |
| Final application commit | `d4b4c7e1a2ecb69f47982501ba4a25d75e9385aa` on `main` |
| Hosted release | Vercel reported `READY` for `dpl_6wfYx699GxMxnL87VPoGxhPiByFj` at [the existing Favored sandbox](https://beauty-booking-staging-beta.vercel.app). |
| Hosted database migration | `20261230231933_individual_appointment_invoice.sql` applied to `yexvdwjftmwnykexmgda`. The dry run showed exactly one pending migration. |
| Pre-migration backup | Access-restricted schema and data dumps were captured locally on December 30, 2026, before the migration. Both completed successfully. The data dump contains 178 table copy sections. Retain the private backup outside the repository. |

## Implementation

- The invoice is a database projection over the original accepted booking and price snapshots, recorded adjustments, existing late-fee assessments, verified Stripe activity, and reported external payments. Adjustment and receipt history preserves earlier versions. Money uses integer cents.
- Professional payment settings appear in the public profile, booking review and confirmation, and appointment invoice. The deposit Checkout freezes the reviewed methods. Existing direct-payment snapshots received the baseline card and cash options. Later changes to an individual appointment require a customer-approved proposal.
- `appointment-invoice.tsx` and `invoice-actions.ts` integrate the shared invoice with the professional and customer appointment details. It supports custom charges, configured add-ons, digital approval and decline, reported verbal agreements, duration and conflict warnings, professional-funded discounts, external payments and refunds, and item-level challenges. The existing completion workflow still records whether service was performed. Its financial qualification uses the invoice.
- `checkout.ts`, the existing Checkout route, merchant enrollment, signed event inbox, provider reconciliation, finance cases, refund worker, notification outbox, and rewards infrastructure remain in use. Balance attempts bind to the invoice revision reviewed by the customer. A provider capture against an obsolete attempt is recorded for refund reconciliation.
- Professional earnings and Favored HQ expose reported external payments, verified balance payments, pending adjustments, outstanding amounts, disputes, and refunds. External amounts stay outside the Stripe payout totals.

## Acceptance evidence

| Scenario | Evidence |
| --- | --- |
| A · Existing $260 electronic booking | **Actual hosted browser and provider verified.** The $230 balance charge `ch_3UsWX1PVE00Wpbwl1vwcQ9tl` settled on Demo Test. Signed events were processed, the receipt was visible, and outstanding was $0. The original $32.99 deposit charge was `ch_3UsVXfPVE00Wpbwl3S2riI8J`. |
| B · Digitally approved amendment | **Actual hosted browser and provider verified.** The customer approved $20 for wash and preparation on a separate booking. It entered the invoice and was included in the consolidated payment in E. **Local integration verified** that the accepted terms remain immutable and the existing unchecked Checkout action cannot bypass invoice review. |
| C · Declined optional charge | **Actual hosted browser and database verified.** The customer declined a separate $20 styling proposal on the amendment booking. Its state remained declined and the payable amount remained $250 before the mixed payments. Decline leaves existing reliability rules intact. |
| D · Cash only | **Actual hosted browser, provider and database verified.** Booking review disclosed cash only. Stripe captured the $32.99 online deposit as `ch_3UsWZSPVE00Wpbwl3rdzix7W`. The stylist recorded a $20 verbal charge and $250 cash, and the customer confirmed the reported cash. The invoice reached $0 and had no Stripe balance charge. **Local integration verified** service completion and the 48-hour settlement gate. The hosted session is still scheduled for January 2 at 15:00 UTC. |
| E · Mixed payments | **Actual hosted browser and provider verified.** The $32.99 deposit `ch_3UsWWzPVE00Wpbwl0TL7JZSk` was separate from the $100 cash report and the actual $150 balance charge `ch_3UsWdAPVE00Wpbwl2WnOpne1`. Signed reconciliation brought the outstanding balance to $0. |
| F · Post-service verbal entry | **Local integration verified.** A verbal adjustment was entered after completion, with separate agreement and entry timestamps. The hosted cash booking verified the customer-facing reported agreement wording. On a supplemental verbal item, the customer opened support case `fd74bf44-9395-4996-9012-0561d3167b99`, and the professional waived the item. The support case remains open for staff review. Card collection requires the customer's Checkout review. |
| G · Late fee | **Local integration verified.** The accepted 15-minute grace period, inclusive boundary, $15 eligible assessment, caps, duplicate prevention, challenge, and waiver were exercised. Actual hosted late-fee Checkout was untested. The three hosted acceptance appointments were still scheduled when checked. |
| H · Completed service with a balance | **Local integration verified.** Service completion left the balance outstanding until a supported settlement. The hosted early payments left their service status confirmed, which also demonstrated that financial settlement and service status are independent. |
| I · Refund and credit | **Hosted database verified.** The cash booking recorded a $10 external refund and $10 professional-funded discount. Net reported cash was $240, the invoice was $0, and no Stripe refund job was created for that booking. **Blocked for actual electronic refund.** Stripe showed $0 available card funds. The earlier $32.99 refund remains queued with a merchant shortfall and no Stripe refund reference. Existing electronic refund sync was verified with a fake provider locally. |
| J · Authorization, replay and timing | **Hosted database and authorization verified.** An unrelated synthetic account was denied invoice reads, payment requests, and receipt access. The restricted worker grant and private table permissions were inspected. **Local integration verified** duplicate attempts, signed-event and capture replay, stale revisions, wrong-merchant rejection, and a disputed Checkout race routed to refund review. |

### Financial reconciliation

The two electronic balance payments went to `acct_1UsRAIPVE00Wpbwl`. Stripe returned `livemode: false` and $0 in Favored application fees for both. The $230 balance incurred $6.97 in Stripe fees and showed $223.03 merchant net. The $150 balance incurred $4.65 in Stripe fees and showed $145.35 merchant net. Each new hosted deposit preserved its $2.99 Favored booking fee. Demo Test's card and cash defaults were restored after the cash-only test, and that booking retained its accepted cash-only terms.

### Verification and responsive review

Local verification passed all 59 unit tests, the full database suite, type checking, the production build, and changed-file ESLint. The database suite includes the existing deposit, group booking, refund and signed-webhook regression tests.

On the final deployment, both customer and professional invoice views were checked at 1440, 768, and 390 px with electronic, mixed, and cash-only settlements. Browser assertions checked Satoshi, visible invoice bounds, and absence of horizontal overflow inside the invoice. Screenshot review confirmed aligned amount columns, visible status labels, and payment history access on mobile. Professional earnings displayed separate totals for Stripe balance payments and reported external payments. The captures are under `.local/hosted-invoice-screenshots/` in this worktree.

## Reproduction

1. **Electronic balance.** Open the customer appointment and locate **Appointment invoice**. Review the original service, deposit and fee, and remaining total. Select the consent checkboxes and choose **Open sandbox balance checkout**. Use a Stripe sandbox test card. The original acceptance invoice is `4b8843ca-3d0e-4eef-a601-13c2200125a4`. After signed reconciliation, reopen the invoice and check **Payment records and receipts**, the remaining balance, and the corresponding professional earnings.
2. **Optional work.** In the professional appointment, open **Add a custom service charge**, enter a description, amount and reason, then choose **Request digital approval**. In the customer appointment, approve or decline the item. To change approved terms, waive the original charge and submit the revised terms as a new proposal.
3. **Cash-only and mixed.** In **Professional settings → Payments**, select the methods before creating a synthetic appointment. Pay the deposit online. In the professional invoice, choose **Verbally agreed with customer** when appropriate, then **Record cash or external payment**. Confirm or challenge the entry from the customer’s payment records. For the mixed example, record $100 cash after approving the $20 increase, then authorize the remaining $150 in Stripe Checkout. The mixed test invoice is `20f36609-6e6b-4a29-9300-5aee14e05f3f`. The cash-only test invoice is `b8fe6057-4eb4-461e-afc2-1148999f85cf`.
4. **Late fee and dispute.** On an eligible appointment, use the existing appointment protection actions. An assessment enters the invoice. The customer can challenge it and the professional can waive it. Favored Finance uses the support case and its invoice evidence to review disputed items.
5. **Local verification.** Start the repository’s local Supabase stack and run `npm run setup:env` with its status output as documented in the README. Run `npm test`, `npm run test:db`, `npm run typecheck`, and `npm run build`. The invoice database cases are in `scripts/test-favored-pass2-db.mjs`. The fake-provider signed-event regression is in `scripts/test-stripe-sandbox-db.mjs`.

## Dependencies and follow-up

- Automatic off-session charges were left disabled. The existing direct Checkout integration has no merchant-scoped saved payment method plus charge-specific customer authorization record. Final and conditional charges use customer-authorized Checkout. [Stripe direct charges](https://docs.stripe.com/connect/direct-charges?platform=web&ui=stripe-hosted) · [Saving payment details in Checkout](https://docs.stripe.com/payments/checkout/save-during-payment?ui=full-page)
- The invoice covers individual Stripe direct bookings with an accepted deposit snapshot. Historical scheduling-only and manually entered appointments retain their existing workflows.
- Adjustment forms create a proposal, a reported agreement, or a credit when saved. Drafts are unsaved form entries. Invoice history preserves settlement versions, with payments reconciled at the invoice level.
- Payment requests use the existing outbox. Invoice updates cancel obsolete undelivered requests when the balance is resolved or disputed. Recurring balance reminders are outside the shipped workflow. Actual notification delivery was unverified.
- Routine financial edits wait until an open Checkout closes. Challenges and policy changes can make an open attempt obsolete. The worker reconciles captured obsolete attempts against the original merchant.
- Provider refund completion depends on original merchant funds and Stripe’s final status. There was no authorized synthetic finance account available for a hosted staff adjudication. Reported external payments and refunds are acknowledgments.
