# Favored public website positioning, trust and conversion

## Baseline

The public production homepage led with “Your style. Book your way.” Its main action was customer discovery. The professional page explained account setup, but subscription costs, direct-client commission, practical booking safeguards, and the reasons to switch were hard to find.

This pass uses the existing Favored customer redesign worktree and its Aveeya components, starting at `cdcc899`. The live photo release used the earlier production baseline `e8f4a74`. This work is local.

## Routes and changes

| Route | Previous emphasis | Updated emphasis and actions |
| --- | --- | --- |
| `/` | Discovery and a generic booking description | A two-audience hero, separate customer and stylist benefits, practical trust details, professional economics, pricing preview, and eight decision FAQs. |
| `/for-professionals` | Setup instructions | Recruitment landing page with $0 mandatory subscription, 0% direct and repeat commission, real workspace captures, a subscription calculator, switching guidance, ten FAQs, and existing stylist account creation. |
| `/pricing` | Fee details mainly in quote, checkout and policy content | New public pricing page with separate customer and professional pricing and a $200 example. |
| `/trust-and-protection` | Trust details scattered through policies and help | New public page organized around documented prices, deposits, agreements, records and booking-specific support. |
| `/help`, `/booking-policies`, `/services` | Existing discovery and help pages | Clearer steps for request-based booking, links between related pages, and an explicit description of variable category availability. |
| Shared header and footer | Booking, search and separate account paths | Explore, How it works, For professionals and Pricing are first-level destinations. The footer and mobile menu surface trust and the footer links to booking help. Separate customer and stylist sign-in entry points remain available. |

The work reuses `CustomerPage`, `Section`, `PageHero`, `Button`, `FaqItem`, the existing service categories, and the approved Favored photography. The workspace images were captured from the existing Services, Calendar and My Booking Page screens of a disposable local test stylist, and contain only example data. No new analytics service or tagging was added. The project has no existing acquisition-event client integration.

## Claims inventory

| Claim | Evidence and public wording |
| --- | --- |
| $0 mandatory monthly subscription, $2.99 individual booking fee, 0% commission on direct and repeat clients | Approved launch pricing brief. The local payment model and checkout fixtures use a 299-cent individual booking fee. Public pricing explains customer fees and applicable processing costs separately. |
| Quotes, deposits, cancellation terms and appointment records | Existing request, quote, checkout and appointment-detail screens. The public copy tells customers to review the quote, pay any required deposit, and check the appointment for confirmation. |
| Workspace and shareable link | Existing services, availability, requests, calendar and booking-page routes. Setup requires an account, and sharing depends on the booking page's publication and access settings. |
| Earnings and payouts | Existing sandbox ledger and connected-account status. Release and payout timing depends on eligibility, payment configuration and holds. The preview uses test payments. |
| Help with changes and disputes | Existing appointment actions, support cases, booking policies and Help pages. The copy directs customers and stylists to those routes and avoids promises of a particular resolution. |
| Subscription savings | Current monthly cost multiplied by 12, compared with $0 mandatory annual subscription. Processing, booking fees and optional future services are outside the comparison. |
| Marketplace discovery and coverage | Category cards route to the existing category pages. Availability depends on listed professionals, and empty categories display the existing empty state. The supplied launch scope prioritizes professional-owned customer acquisition. |

Pricing and trust copy describe the approved launch model and supported workflows. The $200 example totals $52.99 due initially, a $150 remaining service balance, and $202.99 paid by the customer. The source calculation in the public example is independent of checkout.

## Screenshots

| Page | Desktop 1440 px | Mobile 390 px |
| --- | --- | --- |
| Homepage | [Full page](screenshots/homepage-1440.jpg) · [Hero](screenshots/homepage-hero-1440.jpg) | [Full page](screenshots/homepage-390.jpg) · [Hero](screenshots/homepage-hero-390.jpg) |
| For Professionals | [Full page](screenshots/for-professionals-1440.jpg) · [Hero](screenshots/for-professionals-hero-1440.jpg) | [Full page](screenshots/for-professionals-390.jpg) · [Hero](screenshots/for-professionals-hero-390.jpg) |
| Pricing | [Full page](screenshots/pricing-1440.jpg) | [Full page](screenshots/pricing-390.jpg) |
| Trust and Protection | [Full page](screenshots/trust-and-protection-1440.jpg) | [Full page](screenshots/trust-and-protection-390.jpg) |

## Validation

- Optimized Next.js build, ESLint and TypeScript passed.
- All 49 existing unit tests passed.
- Eight existing Chromium regressions passed. They covered customer and stylist sign-in, exact search and booking entry at desktop and mobile widths, request-to-quote cancellation and rescheduling, sandbox checkout entry, accessible public pages, private routes, and email-confirmed account onboarding.
- Checked the updated pages at 320, 375, 390, 768, 1024 and 1440 pixels. The hero actions stayed in the tested first viewport, page widths fit, category links and mobile navigation worked, and the four principal pages passed automated mobile WCAG A/AA checks.
- Calculator states covered blank, negative, invalid text, excess precision, zero, decimal, and positive values. $29.95 per month produced $359.40 in potential annual subscription savings.
- Verified the $52.99 initial payment and $202.99 total on the pricing example, existing sign-in and stylist sign-up routes, social metadata, and preview noindex tags. No payment provider transaction was initiated as part of the marketing checks.

## Deferred claims and decisions

- Marketplace-acquired commission is a future model, up to 15% capped at $40. It is excluded from active pricing copy.
- Assisted migration is exploratory. There is no verified automatic import or dedicated migration contact flow. The page shows how to set up and share a booking link using current features.
- Confirm live payment eligibility, provider processing rates, payout terms and refund-policy language before enabling live collection. The preview uses sandbox payments.
- The earlier hosted photo-pass smoke test encountered the existing sign-in rate limiter during repeated checks. This pass verifies account entry locally and makes no authentication or rate-limit changes.
- Policy-aware reminders, automated dispute evidence, loyalty, financing and guaranteed protections remain outside the public claims.

## Launch addendum: policy-aware reminders, rewards and deposit protection

The website now has launch copy for policy-aware reminders on the homepage and For Professionals, and for Favored Rewards on the homepage. Local development and Vercel Preview show these sections as **Planned for launch**. The public production target hides the unapproved sections, including when that target uses the sandbox staging configuration. The implemented deposit and support messaging is distinct from these upcoming features.

### Reminder and rewards audit

| Capability | Status | Evidence and boundary |
| --- | --- | --- |
| Stylist policy model and accepted terms | Implemented and previously verified for quote acceptance | Booking settings and quote versions store cancellation text. Individual acceptance and booking events preserve the agreed quote. The group pilot also freezes a separate structured 24-hour rule. That group-only rule does not define individual deadlines. See [booking commands](../../supabase/migrations/20261223011542_pass_b_booking_commands.sql) and [group policy](../../supabase/migrations/20261223154139_pass_e2_5_group_policy.sql). |
| Appointment and service preparation | Partial | Service descriptions and notes, materials, customer intake and private messages can carry preparation instructions. There is no structured per-service wig drop-off or preparation deadline used to schedule reminders. See [service templates](../../src/lib/service-templates.ts) and [booking messages](../../src/components/trust-panels.tsx). |
| Cancellation and rescheduling | Implemented and verified for existing actions, partial for individualized policy automation | Cancellation and alternate-time actions use booking status, time and permissions. The payment worker handles eligible sandbox refunds. There is no generalized individual cancellation or rescheduling deadline engine driven by stylist-entered terms. See [booking commands](../../supabase/migrations/20261223011542_pass_b_booking_commands.sql) and [sandbox worker](../../src/lib/stripe-sandbox/worker.ts). |
| Late arrival and no-show | Partial | A professional can record a no-show through the existing status command. No structured late-arrival grace period or automatic fee is implemented for individual bookings. See [appointment detail](../../src/components/booking-detail.tsx). |
| Additional service charges | Partial | Professionals can quote labor and materials, and customers can request listed add-ons. No automatic extra payment is authorized by a message, missed reminder, deadline or stylist report. The preview illustrates a charge disclosed in advance by the professional, separate from the Favored booking fee. See [quote and intake forms](../../src/components/booking-forms.tsx). |
| Notification outbox and dispatch schedule | Implemented for booking events | Booking requests, quotes, confirmations, cancellation and reschedule events, and accepted sandbox captures enqueue transactional updates. The worker drains the queue and supports retry and deduplication. Its periodic dispatch schedule does not calculate per-appointment reminder dates. See [lifecycle notification triggers](../../supabase/migrations/20261225213149_booking_lifecycle_notifications.sql) and [the dispatcher workflow](../../.github/workflows/notification-worker.yml). |
| Resend delivery | Implemented integration, live delivery unverified in this pass | The dispatch adapter and signed delivery receiver exist. Provider configuration and real inbox delivery remain verification gates. See [integration hardening](../NOTIFICATION_INTEGRATION_HARDENING.md) and [payment lifecycle QA](../BOOKING_PAYMENT_LIFECYCLE.md). |
| Dynamic policy-aware reminders | Planned | No structured policy-to-notification scheduler, time-zone calculation or appointment-revision invalidation was found. Existing status emails are transactional. The examples cover wig drop-off, hair prep, cancellation and rescheduling deadlines, start time, late grace periods and disclosed extra fees. |
| Rewards and customer credit | Planned | No qualifying-appointment counter, rewards balance, issue or redemption ledger, or checkout credit application was found. Service deposit allocations and payment-simulation credits are separate mechanisms. |

### Deposit and two-sided trust audit

| Capability | Status | Evidence and public treatment |
| --- | --- | --- |
| Deposit payment records and confirmation | Available and previously sandbox-verified | A captured test deposit is tied to the booking and quote snapshot, with payment status and history on the appointment. The public site describes documented deposits and records. See [payment presentation](../../src/components/sandbox-booking.tsx) and [payment lifecycle QA](../BOOKING_PAYMENT_LIFECYCLE.md). |
| Booking policy acceptance and appointment history | Available and verified locally | Versioned quotes and booking activity expose acceptance, changes and completion events to the participants. Paid test checkout requires explicit consent. See [appointment detail](../../src/components/booking-detail.tsx) and [checkout consent](../../src/components/sandbox-checkout-form.tsx). |
| Refund workflows | Available in sandbox, live handling unverified | Eligible test captures can be routed for refund. Participants can request review, and authorized staff can queue supported sandbox refunds. Provider confirmation determines the recorded result. See [trust operations report](../PASS_D_REPORT.md). |
| Payment authentication | Partial | Stripe hosts card entry, Favored validates the Checkout Session and signed events, and access is scoped to the booking participant. This pass does not establish universal cardholder challenges, liability shift or fraud prevention. See [Favored Checkout integration](../../src/lib/stripe-sandbox/checkout.ts) and [Stripe Checkout documentation](https://docs.stripe.com/payments/checkout). |
| Dispute reporting and chargeback evidence | Available for local case records, partial for processor workflow | Participants can report a dispute, add case information and review the existing booking and payment timeline. Staff review is supported. No automated evidence packet or processor submission was found. See [case panels](../../src/components/trust-panels.tsx), [trust operations report](../PASS_D_REPORT.md), and [Stripe’s dispute response guide](https://docs.stripe.com/disputes/responding). |
| Stylist verification | Partial | Staff can review separate identity, credential or exemption, and insurance references with scope and status. Publication does not mean every check was completed or every stylist is verified. See [professional checks](../../src/app/pro/trust/page.tsx) and [public check presentation](../../src/components/trust-panels.tsx). |
| Fraud reporting and account restrictions | Partial | Existing support and profile reports and staff restrictions address specific cases. Payment eligibility and review holds restrict applicable test payments or releases. A general fraud detection or reimbursement program was not verified. See [trust operations report](../PASS_D_REPORT.md). |

### Customer checkout and release decisions

The pre-checkout appointment now shows the agreed service price, service deposit, **Favored booking fee**, total due now, remaining service balance and applicable sandbox cancellation and refund terms. The inline explanation defines what the flat fee supports: a documented appointment, payment records and booking support. The existing provider-hosted Checkout, line items, consent field, calculations, refund rules and Stripe behavior are unchanged.

The two independent server-side release gates are `FAVORED_POLICY_REMINDERS_LIVE` and `FAVORED_REWARDS_LIVE`. They default off. After engineering acceptance and approval of the applicable terms, set the corresponding flag to `true` for the launch build. The ready-to-publish copy is already included. The professional page is statically rendered, so changing either flag for a release requires a rebuild.

- **Reminders:** Unit- and browser-test structured, versioned policy fields, applicable time zones, scheduling off the accepted booking, deduplication, cancellation and reschedule invalidation, retries, consent and delivery. Validate actual provider delivery before marketing activation. Decide which professional fees and deadlines can be disclosed and enforced, and how customers explicitly agree to any revised terms.
- **Rewards:** Build and verify qualification, issuance, reversal and redemption before activation. Decide how refunds, disputes, partial payments, guest bookings and existing customers affect progress. Approve scope, exclusions, credit treatment and customer-facing eligibility and redemption terms. The proposed $5 credit after five qualifying completed appointments is for eligible future bookings, requires any mandated deposit to be paid through Favored, and cannot be withdrawn as cash. No expiry, minimum service value or additional redemption rule has been specified.
- **Deposit and disputes:** Confirm production refund terms, processor labels and any future evidence-sharing workflow during launch review. The individual booking fee is a platform fee for booking services and records. It does not establish an insurance, escrow or guaranteed reimbursement arrangement.

### Addendum screenshots

| Section | Desktop | Mobile |
| --- | --- | --- |
| Customer deposit trust | [Desktop](screenshots/deposit-trust-1440.jpg) | [Mobile](screenshots/deposit-trust-390.jpg) |
| Policy reminder examples | [Desktop](screenshots/policy-reminders-preview-1440.jpg) | [Mobile](screenshots/policy-reminders-preview-390.jpg) |
| Stylist deposit trust | [Desktop](screenshots/stylist-trust-1440.jpg) | [Mobile](screenshots/stylist-trust-390.jpg) |
| Favored Rewards preview | [Desktop](screenshots/favored-rewards-preview-1440.jpg) | [Mobile](screenshots/favored-rewards-preview-390.jpg) |

### Addendum verification

- Optimized build, lint, TypeScript and 52 unit tests passed. The three new release-gate tests cover default production hiding, preview labels and explicit activation.
- A local production-mode build with both flags off returned the ordinary deposit and support copy on the homepage, professional, pricing and trust routes without either launch offer. A separate local production-mode build with both flags enabled showed the launch versions on the homepage and professional page.
- Checked copy, layout and feature examples at 320, 390, 768, 1024 and 1440 pixels. Automated mobile accessibility audits passed on the four updated public pages.
- Four targeted existing browser regressions passed, covering the customer request and quote flow, sign-in entry, accessible public surfaces and sandbox payment preparation. The checkout regression asserts the $93.00 agreed price split across $82.00 labor and $11.00 materials, the $50.00 service deposit, the $2.99 fee, the $52.99 due today, and the $43.00 remaining service balance. It checks the inline fee explanation, refund terms, and preserved checkout controls. Payment verification uses a local ledger fixture.
- The release remains local. No hosted flags or payment-provider settings were changed.
