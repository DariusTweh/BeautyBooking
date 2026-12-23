# Beauty Booking Platform — Product Blueprint & Codex Build Plan

**Version:** 0.2 · December 22, 2026  
**Working names:** Nyalune / LookVouch (not final; keep the name configurable)  
**Owner:** Darius Tweh  
**Status:** Pass A returned by Codex and ready for product review; Pass B is next. Local verification is reported by Codex, not independently rerun here. Live payments and booking protection are not approved or validated.

## 1. Product thesis

Build the default trusted way to book an independent beauty professional. Start with African braiders, natural-hair specialists, wig installers and independent hairstylists, with room for barbers, makeup artists, lash and nail professionals. Compete on trust, client ownership, straightforward pricing and ease of booking, not on having the largest initial directory.

**Two independently useful products in one platform:**
- Booking software: any eligible professional can sign up, publish a profile, schedule their own clients and manage appointments even when marketplace discovery is disabled.
- Marketplace: opt-in service/location discovery, activated locally only after there is sufficient supply and operational support. Exact-name profile lookup is part of the booking software, not marketplace discovery.

A customer must be able to find a known professional by name without needing a booking link, and access a booking page directly from Instagram without installing an app. A professional acquires useful software regardless of whether the platform sends them business.

Iowa and Minnesota are the agreed initial target states, prioritizing natural braiding and known community connections. Pennsylvania (Philadelphia) and South Dakota (Sioux Falls if that is the intended city) are additional candidate markets because Darius knows people in those communities. Nevada is a later expansion candidate. Do not equate software availability or a natural-braiding licensing exemption with legal eligibility to take payments, operate at home, or offer other cosmetology services. Confirm service-specific licensing/registration, local zoning/business permits, taxes, and insurance coverage before the paid pilot. Expand discovery geographically only after verification, dispute support, payment eligibility and local supply are ready.

### Non-negotiables agreed in conversation
- No mandatory subscriptions, listing fee, forced promotion, or commission on the professional's own clients and repeat appointments.
- Marketplace acquisition commission is earned only on the first completed appointment genuinely sourced by the marketplace. Transparent attribution and appeals.
- Protected booking deposits with fair cancellation/refund rules for both parties. No automatic late-arrival fines.
- Customer booking protection fee is separate from stylist commission; clear total before consent.
- Public profiles, personal links, and booking management work without marketplace activation.
- One group booking and one group-level protection fee, not individual protection charges for every guest.
- Mobile-first web; no app download required. One account can be both customer and professional.
- Brand name remains undecided.
- Fast access to earned funds is a core stylist experience. Standard payouts have no additional platform-imposed cashout fee; optional instant cashout is offered when the processor supports it. No arbitrary platform hold or unverified next-day guarantee.

## 2. Pricing and business rules

| Component | Launch hypothesis |
|---|---|
| Account, booking page, scheduling, public profile | Free |
| Stylist-owned or repeat client commission | 0% |
| First genuinely marketplace-acquired completed appointment | 15% of labor only, capped at $40 |
| Standard individual booking protection | $2.99 per appointment |
| Basic party booking protection | From $12.99 per group; final tiers pending risk testing |
| Card processing | Actual, separately disclosed service payment processing cost passed through to professional, where supported |
| Standard payout | No added platform cashout fee; actual processor costs tracked |
| Optional instant cashout | Pass C test-mode design; enable in paid pilot only after eligibility, risk, fee and timing validation. Initially pass through actual incremental cost, clearly disclosed before confirmation |
| Optional promoted listing | Deferred; opt-in only; terms and pricing TBD |

For a $200 labor-only appointment and $50 deposit: $52.99 at booking, $150 service balance at completion, $202.99 undiscounted total before tax/tip. New marketplace acquisition commission is $30, repeat/own-client commission $0. With two domestic-card transactions at the illustrative 2.9% + $0.30 rate, service processing is $6.40; the professional receives $163.60 on a qualifying first visit or $193.60 otherwise, before any other separately disclosed costs. The platform's $2.99 fee has processing costs too.

The earlier margin model estimates about $1 contribution per repeat and $31 on a qualifying $200 first visit before ads, taxes and fixed expenses, assuming a $1.25 support/risk allowance and $0.65 estimated Connect allocation. These are hypotheses, not measured contribution. Payout cadence, provider activity, refund/chargeback loss, processing rates, payment flow and support cost may change results; record actual amounts. No guarantee of next-day bank settlement.

**Attribution precedence (proposed implementation):** pre-existing/imported relationship or completed prior visit > self-sourced/private invite/direct link or exact-name search with no qualifying marketplace introduction > verified first marketplace introduction. Attribution must be server recorded from explicit marketplace discovery events and assessed against evidence and relationship history; a user-provided URL parameter alone must not create a fee. An ambiguous or disputed source defaults to no commission until resolved. No fee for cancelled, declined, no-show, spam, duplicate, or reverted completion; never re-charge on retry. First-visit fee is unique per client-professional/business relationship; a group is assessed once, not per attendee. Capture on-platform balance for qualifying first appointments to settle commission correctly; off-platform balance and exceptions require an approved policy before production.

All fee rules are versioned. At confirmation persist immutable amounts, labor/material split, displayed cancellation terms, attribution and pricing version. Changes require a new quote and customer acceptance. No surprise add-ons.

## 3. Users, roles and permissions

- Customer: discover known public profiles, request a booking, accept quote, pay, manage their own appointments and disputes, message their professional, leave eligible reviews.
- Professional owner: manage their business, services, portfolios, availability, invites, clients, booking requests, quotes, policies and earnings. Can also book as a customer using the same identity.
- Future business staff: scoped calendar access; do not implement complex salon permissions in the initial release.
- Support agent/admin: role-scoped case management and verification; audit log for access and actions; financial actions have explicit reason and permission, no silent balance editing.
- Signed-out visitor: read exposed profile/service information and start a booking. Verify email/phone or use a secure one-time flow before confirming a request or accessing personal details. No public exposure of private contacts or client lists.

### Professional visibility
| Mode | Canonical link | Exact-name directory | Service/location marketplace |
|---|---|---|---|
| Invite-only | Secure invite only | No | No |
| Public profile | Yes | Yes | No |
| Marketplace opt-in | Yes | Yes | Yes, only in active region |

Draft or suspended profiles are not publicly bookable. Publishing and payment readiness are separate statuses: non-payment scheduling should function while identity/payment checks are pending, but do not accept money unless payment gates pass. Pre-verification UI must not imply identity verification or deposit protection. Show only approximate service area publicly for home-based professionals; never index exact private addresses. Reveal exact appointment address only to authorized confirmed participants when appropriate.

## 4. Core experiences

### Customer
1. Home / search: exact professional or business name works everywhere the booking software is supported. Show disambiguating city, photo and business name; no marketplace suggestions when that region is disabled.
2. Professional page: portfolio, truthful verification status, services and starting/final pricing, materials and preparation, durations, policies, availability.
3. Guided booking: desired style, size/length, hair included or bring-your-own, prep needed, inspiration/current hair photos (optional and private), appointment time and contact verification.
4. Quote and checkout: stylist can approve or revise requirements, price and duration; customer accepts final terms. Instant booking only for services with complete fixed rules. Itemized fee and deposit credited against service total.
5. Appointment: live status, reminders, conversation, cancel/reschedule, balance and receipt. Rebook easily.
6. Trust: verified completed-appointment reviews, report impersonation, help with cancellation/refund/dispute, transparent status. Never market guaranteed service quality. Customers who did not transact may submit safety/fraud reports; distinguish them from verified reviews.

### Professional
- Home: today's agenda, actionable pending requests, next appointments, clear payment and verification status. Earnings view shows pending and available balances, standard payout estimate, optional eligible instant cashout, disclosed fees and payout history in the money milestone.
- Calendar: recurring business hours, exceptions, blocked times, time zone, requested durations, reservations, rescheduling, party time blocks.
- Clients: opt-in/imported contacts, visit history, private notes and intake; export and remove access subject to approved retention rules. No competitor marketing to a stylist's client list.
- Messages: booking-scoped conversations, attachments, timestamped agreements.
- Business: profile/slug and visibility, services/add-ons, portfolio, policies, payment onboarding, ledger/fees, share link or QR. Ability to change availability without invalidating existing bookings.
- Onboarding goal: profile and service schedule ready within 10 minutes excluding verification delays. Save draft and resume. Never require promotional listing to proceed.

### Internal operations
- Verification queue; identity status, evidence where authorized, impersonation reports.
- Booking overview and audit timeline; case queue, reason codes, evidence, response and decision timestamps.
- Payment reconciliation, refunds, transfers, chargebacks, failed payouts and held/review statuses; safe retries.
- Attribution appeals, support, region-level feature flags and audit log.
- Analytics: acquisition channel, first-visit conversion, repeat booking margin, cancellations, disputes, attribution and leakage, revenue vs. processing/refunds/support.

## 5. Booking engine and protection

Model scheduling independently from payment; unpaid bookings can be supported in a clearly labeled scheduling-only mode.

**Appointment state machine (proposed):** requested → quoted/approved → awaiting_confirmation → confirmed → in_progress → completed. Additional terminal states: declined, expired, cancelled_customer, cancelled_professional, no_show. Record actor, reason, timestamps and state changes. Rescheduling proposes an alternative and changes the reservation atomically after acceptance; preserve prior quote/policy and event history. Request-to-book by default; instant-book fixed services opt-in.

**Payment state machine:** not_required / not_started → pending → partially_paid → paid → payout_eligible → payout_sent. Separate refund and dispute records with pending/succeeded/failed and open/under_review/resolved states; derive display status from provider-verified events. Never mark a charge paid from a browser redirect; never treat a fake payment as real.

Booking request alone need not exclusively reserve time. On approval, atomically allocate a temporary hold with configurable expiry (initial dev assumption: 15 minutes after checkout starts). Prevent overlapping confirmed/held reservations in the database, not only UI. Expired holds release; payment arriving after expiry/conflict enters reconciliation/refund path; never silently confirm two slots. Record business timezone and UTC timestamps; DST, cross-midnight and buffers are explicit test cases. For scheduling-only bookings, confirmation creates an exclusive reservation without pretending payment protections apply.

### Deposit and cancellation policy
- Proposed default deposit $50; stylist can set a reasonable service-specific flat amount or percentage capped by total and platform policy (exact limits to validate). Clearly show deposits credited to final price, not an extra service charge.
- Stylist cancellation or substantiated no-show: initiate full refund of the protected deposit and protection fee; disclose processing/bank timing; do not promise instant bank settlement.
- Customer cancellation within published window: return deposit under accepted terms; customer protection fee refund treatment pending final policy review. No automatic late-arrival penalties.
- Late customer cancellation or verified no-show: eligible deposit goes to stylist under accepted terms, subject to evidence, payment network dispute rights and review; no guaranteed chargeback victory.
- Service completion: deposit applies to balance; calculate fee only for completed qualified marketplace bookings. Tips (if supported later) excluded from commission.
- Dispute: open case, preserve policy snapshot and evidence, pause unresolved settlement only as permitted by payment arrangement; notify both parties and provide human response with appeal. No blanket reimbursement of all off-platform payments, no automatic service-quality guarantee.
- Materials bought in advance: disclose in quote; any separate non-refundable materials charge or early release requires approved policy; leave disabled in initial protected deposit pilot.

**Live-money gate:** Stripe Connect is the candidate payment infrastructure, not an approved escrow service or guarantee. Before production, confirm with Stripe and qualified counsel the permissible funds flow, merchant responsibilities, payment/payout control, refunds, negative balances, chargeback liability, account verification, state-specific requirements, consumer disclosures, tax/receipt obligations, and support/refund reserve. Do not hold customer money in a personal bank account, implement an unlicensed stored-value wallet, describe funds as escrow without approval, promise unlimited protection or hardcode a payout SLA. Build test-mode adapter and booking protections as explicit pending capabilities first. During a pilot, verify actual approval, refund/reversal and payout timing before marketing protection.

### Stylist earnings and payouts — approved product direction (December 22, 2026)

**Principle:** The professional should have the fastest practical access to earned money after service completion, without forcing a premium fee or requiring the platform to advance unsettled customer funds. Build this as a core experience, not a later upsell.

- Standard payout: automatically release eligible earned funds on confirmed completion and send them on the earliest supported standard schedule. No added platform cashout fee; underlying processor/Connect charges still affect unit economics. Show the processor-reported arrival estimate, not a fixed next-day promise.
- Instant cashout: allow an eligible professional to optionally cash out eligible earnings to a supported bank account or debit card. Stripe Connect advertises typical arrival within 30 minutes, including weekends and holidays; not guaranteed. Show actual available amount, incremental fee, net receipt and estimated timing before consent. Initially pass through the incremental cost, not a convenience markup. Stripe's published Connect instant payout rate is 1% of payout volume as of this discussion; other applicable Connect charges may apply. Example: $250 eligible earnings minus an illustrative $2.50 instant fee = $247.50 net. Recheck actual fee treatment at integration.
- New accounts may have an initial payout delay. Onboard and verify providers before their first paid appointment; check individual eligibility, supported destination, instant-available balance, platform daily cap, risk restrictions and provider outages before displaying the option. Never bypass the processor's settlement or verification requirements.
- Keep the accepted deposit protected until release is authorized under policy. If advance collection has settled, release that eligible amount on completion; a newly charged balance may still be pending. Support transparent partial availability. Do not advance unsettled payouts using platform capital or unrelated customer funds.
- The proposed separate-charges-and-transfers configuration requires transferred funds to be available in the connected account before cashout; a source-linked transfer is not a guarantee of instant availability. Confirm the actual funds flow with Stripe. Evaluate suitable alternatives only at the Pass C architecture review; do not sacrifice legitimate booking protection or alter the liability model silently.
- Separate booking completion, payment collection, settlement availability, release/transfer and external bank payout. Display pending settlement, available for standard/instant cashout, initiated, paid, failed, and restricted/under review distinctly. Provider events and reconciled balance data are authoritative; do not mark money received from a client redirect or an initiated payout alone.
- Use idempotent provider operations and signed webhooks; block double payout and handle failures, retries, reversals, refunds, disputes and insufficient funds. Case-specific review restrictions must be permitted, documented and communicated; no routine blanket multi-day platform hold. Maintain separately funded reserves for chargebacks, refunds and approved protection claims; early payout is not immunity from chargeback liability.
- Pass C: design and test the payout ledger, eligibility and cashout UI using test-mode/simulated provider responses. Test ineligible first payouts, weekends, pending/partial funds, unavailable instant payout, fee calculation, daily volume limits, failed/retried payouts and duplicate/out-of-order events. Do not present simulated transactions as real.
- Before paid pilot (Pass F): confirm processor approval, exact charge/transfer configuration, fees, liability and reserve sizing; verify real payout timing under authorized limited live tests. Never market guaranteed next-day or instant arrival without support. Keep instant cashout disabled until these gates pass.

References: https://docs.stripe.com/connect/instant-payouts ; https://stripe.com/connect/pricing ; https://docs.stripe.com/connect/manage-connected-account-payouts ; https://docs.stripe.com/connect/separate-charges-and-transfers ; https://docs.stripe.com/payouts.

## 6. Group booking — limited initial scope

Example: six bridesmaids x $150 = $900 service quote. One organizer makes one request, selects guest count, desired services, event date, ready-by time, location and inspiration. Professional proposes sequence, durations, capacity, attendance cutoff, deposit per guest and total. Organizer accepts.

- Single professional/business in MVP; sequential time block with optional defined per-guest sub-slots. Concurrent services only if capacity/resource assignment is explicitly supported in a later release.
- Organizer can pay total or invite guests to pay their share using short-lived, guest-specific links. One overall group-level protection fee; organizer pays it by default. No repeated individual protection charge. Show per-guest status and aggregate outstanding amount.
- Explicit per-guest service/deposit allocation; no single guest sees another guest's payment details. No guest is charged automatically because another guest misses payment.
- Group remains provisional until required deposits and confirmation deadline met. Changes to headcount or quote require updated acceptance and a safe reservation update. Partial-payment cancellation/refunds and guest replacement need documented terms.
- For an eligible new marketplace group acquisition, calculate one 15%-of-labor commission capped at $40 for that booking; no commission per guest. Prevent subsequent per-guest attribution from double charging this acquisition. Validate edge cases before launch.
- No guaranteed backup professional in initial scope. Best-effort replacement can be later support feature. Multi-provider weddings and automatic split payouts are later, not MVP.

## 7. Architecture

**Stack:** Next.js App Router + TypeScript; Supabase Postgres, Auth, Storage; Stripe Connect test adapter (production pending); Vercel for approved deployment; email notifications first, SMS later once consent, deliverability and cost are understood. Use a responsive web app, not native apps initially. Verify current compatible versions, lock dependencies and document local setup. A modular monolith is enough.

Suggested routes (exact route names may be adjusted):
- `/`, `/find`, `/p/[slug]`: public discovery/known-professional lookup and profile.
- `/book/[slug]`, `/bookings/[id]`, `/account`: booking flow and customer account.
- `/pro`, `/pro/calendar`, `/pro/services`, `/pro/clients`, `/pro/settings`: pro mode.
- `/admin`: internal, role-protected; no public admin registration.
- Internal commands/actions for publish, availability, create/approve/decline requests, quote acceptance, booking transition, cancellation, payments and claims. Use server-side authorization and validation. Avoid exposing unrestricted table CRUD for business-critical transitions.

Use app configuration for display name, logo, theme, regional marketplace activation and feature flags. No final brand/logo, purchased domain, production secrets or vendor accounts presumed. Original premium editorial visual design: warm neutral palette, clear typography, real portfolio images, accessible contrast and keyboard/focus states, phone-first layout. No copying a competitor. When using demo photos, use rights-cleared placeholders and explicitly fake people/reviews.

### Conceptual data model (not executed migrations)

All primary IDs UUID; monetary amounts integer cents + ISO currency; foreign keys, NOT NULLs and positive amount/duration checks as applicable. Keep public and private attributes deliberately segregated.

| Table/domain | Key fields and invariants |
|---|---|
| profiles | auth user id, display name, private contact preference; same identity across modes |
| businesses / business_memberships | owner, slug unique, display name, city/region, IANA timezone, publish/visibility status, roles; unique membership |
| business_private_details | address and sensitive details, owner/authorized participant access only |
| professional_verifications | business, provider reference, verification type/status, reviewed_at, limited metadata; no raw ID/bank/card documents in app DB |
| service_categories / services / service_options | business, name, labor_cents, materials_cents, duration, buffer, options, active, request/instant mode |
| portfolio_assets | business, consent/source, storage key, approved/public status, alt text |
| availability_rules / availability_exceptions | weekday local times, buffers, blackout/override periods, timezone |
| client_relationships | business + customer unique, source, first_seen, first_completed, imported flag, permitted private notes |
| invitations | business, scoped recipient or hashed token, expires_at, use/revoke |
| booking_requests / quotes | customer, business, selected service, proposed timestamps, intake; quote version, labor/materials/total/deposit/fee and terms snapshot |
| bookings / reservations | accepted quote, customer/group, status, start/end UTC, hold deadline; active resource overlaps forbidden |
| booking_events | append-only state event, actor, reason, old/new state, correlation id |
| booking_groups / group_members | organizer, accepted quote, count/capacity, per-guest selection, share and secure invitation status |
| attribution_events / fee_assessments | business/customer/booking attribution evidence; immutable approved pricing version; unique acquisition charge per relationship |
| payment_transactions / transaction_allocations | provider IDs unique, idempotency key, booking/guest, charge/refund type, currency, amount, processing amounts, status; append financial history, reconcile |
| payout_records / payment_webhook_events | provider payout/event unique IDs, status, timestamps, attempt metadata; webhook receipt + processed state |
| conversations / messages / message_attachments | booking-scoped participants and timestamps; private signed file access |
| reviews / reports | unique eligible completed-appointment review, author, moderation/report status; unverified fraud reports separate |
| disputes / dispute_events | booking/payment references, evidence access, status and audited resolution |
| notifications / audit_events | outbox dedupe, delivery status, purpose, admin actions without leaking secrets |
| region_feature_flags / pricing_versions | explicit region, activation, effective date; defaults off for marketplace and live payments |

**Data integrity/security:** Use migrations checked into source control. Index business/slug/directory lookup, membership and FK columns used by policies, reservations, time/status filters, booking and financial references; inspect query plans before premature optimization. Enable RLS and least-privilege grants on every exposed table and storage bucket; publish narrow directory/profile projections only. Test both allow and deny paths with anon, authenticated customer, different customer, owner, other owner and staff/admin. Server-only service credentials and admin checks. Store no raw payment details or raw identity documents. Redact logs and protect private uploads; retention/export/delete requirements must be finalized.

Enforce overlapping active time ranges using a database constraint or equivalently transactional resource locking; use half-open intervals with buffers, and clean expired holds explicitly (do not use volatile current-time expressions as index predicates). Serialize client relationship/fee creation and booking changes. Integrate an outbox for notifications/financial operations, idempotent commands, unique provider event IDs and reconciliation. Verify webhook signatures and safely handle duplicate/out-of-order events; money movement authoritative from provider. No client-supplied amount, privilege, attribution or completion blindly trusted.

## 8. Implementation roadmap and exit gates

Do not hand Codex the whole build as one executable task. Each milestone has a separate review, tests and a short handoff. Build locally in a new repo, never modify Nyoni or Rx projects.

| Pass | Scope | Exit evidence |
|---|---|---|
| A — Foundation | project scaffold, brand config, customer/pro account modes, local Supabase/auth, business draft, public profile visibility, own services, name search, demo data | app runs locally; tests prove visibility, tenant isolation, sign-in and service/profile persistence; no marketplace or payment |
| B — Booking core | hours/exceptions, request/approval, quote snapshot, calendar, holds and confirmations, guest web flow | customer books via link OR exact search; race, DST, role, cancellations/reschedules tested; no money |
| C — Money, test mode | checkout mock/test provider, deposit/balance workflow, fee/attribution, payment events, receipts, refunds, standard payout and optional instant cashout eligibility simulator | scenarios with cents-exact reconciliation, replay/duplicate/failed callbacks, fee cap, customer/stylist cancellation; explicit live-money gate |
| D — Trust operations | identity/payment readiness gates, messaging, reports, reviews, admin disputes/refunds, notification outbox | no false verified claims; case and evidence isolation, authorized actions, refund reconciliation, support process rehearsed |
| E — Group basics | group request, single business quote, guest allocation and one party fee, test payments and refund scenarios | 6-person scenario, partial payment, timeout, guest privacy, no duplicate fees, reservation safety |
| F — Pilot | production readiness/security/legal and processor approvals; monitoring, backup, incident playbook, consent; recruit 20–30 pros as a target | real test-mode rehearsals first; authorized limited live pilot only; collect feedback and unit economics |
| G — Marketplace | opt-in regional/service discovery, attribution events, favorites, availability search, search quality, activation flags | discovery disabled means own-client booking and exact-name search continue; attribution audits; sufficient local supply and support |

Defer BNPL, promotions, loyalty, referral credits, AI matching, native apps, multi-stylist event teams, chair rentals and social-platform automation until booking and trust economics are proven. Instant cashout is now a core payment feature to design and validate in Pass C, not a separate post-marketplace upsell; live enablement remains gated by Pass F.

### Acceptance test examples across roadmap
1. With all marketplace flags disabled, a new business creates a public profile and service, a guest finds that business by exact name and completes booking from a mobile browser. Direct booking link works; invite-only business hidden. Own-client commission is zero (when fees added).
2. A customer cannot read another customer's bookings, messages, photos, private notes, or exact home address. A professional cannot edit a competing business. Anonymous and regular users cannot access admin functions.
3. Two customers requesting the same last slot cannot both obtain active overlapping reservations, even under simultaneous confirmation; expired hold and late webhook are reconciled safely.
4. Changing price or policies leaves an existing quote unchanged; customer explicitly accepts new quotes.
5. Marketplace $200 labor + $50 hair first visit: gross acquisition fee $30; $350 labor capped at $40; repeat/direct/imported/cancelled/no-show $0. Same first-visit fee assessed once despite concurrent bookings/retries. Protection fee and processing separate.
6. Professional cancellation initiates correct deposit/protection refund; request duplicate and failed refund cannot result in double refund or false success. Late arrival causes no automatic penalty. Published timely cancellation and no-show rules applied consistently.
7. Group: six guests, one $900 service quote, one group protection fee, per-guest allocations sum exactly, one maximum $40 new-acquisition fee, one capacity-safe block, no cross-guest payment visibility.
8. Signed-out view and mobile booking are accessible at common phone widths, keyboard navigable, no console/runtime errors, meaningful empty/loading/error states.
9. Verification/payout gates do not block scheduling-only mode; no live payments accepted unless approved feature/account gates are enabled.
10. Payout simulation verifies completion and authorized release, pending vs available funds, standard vs instant eligibility, exact disclosed fees, partial availability, failure/retry and webhook deduplication. No fake arrival guarantee, advance from unsettled customer funds, or double cashout.

## 9. Pilot measurement and decisions

Measure real bookings, not just signups. Track verification/publish conversion, time to publish, active professionals, bookings from direct links/exact search vs discovery, time-to-book, request acceptance, cancellations, processing and support cost, protection losses/claims and resolution time, repeat usage, contribution per booking (settled fees less direct costs and losses), acquisition cost and attribution appeals. Never present estimated unit economics as observed profit.

Suggested pilot decision targets (not promises): recruit 20–30 local professionals, prioritize existing relationships; validate at least 100 completed bookings and obtain feedback from both sides before scaling paid acquisition. Set thresholds with Darius and actual pilot data. Stop or revise if repeat booking contribution remains negative, dispute handling is unreliable, or customer protection/settlement promises cannot be honored. Expand discovery in a city only when enough active opted-in professionals have real availability across relevant services.

Open decisions: brand/trademark/handles; final geographical eligibility; specific Stripe Connect configuration and liability model; verification proof standard/licensing by local service; group fee tier and refund terms; customer-cancel fee treatment; deposit limits; payouts/chargeback reserves; contact consent and data retention; operational support and refund SLAs. These are approval gates, not implied commitments.

## 10. Implementation checkpoint — Pass A returned; Pass B next

Source: Codex's supplied PASS_A_REPORT.md and NEXT_STEPS.md (December 22, 2026). These are reported results, not an independent execution of the repo by MIGO.

Pass A reports a working Next.js/Supabase foundation: confirmed-email Auth, shared customer/pro identity, draft and published profile management, exact-name search, public service menus, tenant isolation, responsive booking entry, configurable branding, and fictional demos. Reported checks: 6 unit, 10 database/RLS and 7 browser tests passed (23 total), plus lint, typecheck, build, database advisors and npm audit. Browser tests used Chromium only; physical device, Safari/Firefox and hosted verification are outstanding. The local stack used temporary RAM storage because of disk constraints; application source and migrations remain on disk, but local test accounts are disposable. Do not start a second repo or rerun Pass A by default.

**Next handoff (authorize Pass B only after product review):**

> Read the revised blueprint and your existing docs/PASS_A_REPORT.md and docs/NEXT_STEPS.md. Continue in the existing repo; preserve Pass A behavior, auth/RLS and privacy. Implement Pass B only as specified in NEXT_STEPS.md: weekly hours, exceptions and buffers with IANA timezone/DST handling; secure request-to-book from link or exact-name search and expiring/revocable invite-only access; requests, versioned immutable accepted quotes, bookings, exclusive reservations and append-only events; transactional approval/revision/decline, conflict-free confirmation, expiry, cancellation and atomic rescheduling; pro agenda/calendar and authenticated customer booking status. Protect exact private addresses; test concurrent confirmations, role isolation, invite replay, retry safety, DST/cross-midnight cases and accessible mobile flows. For scheduling-only bookings do not recreate a payment checkout or imply booking protection. Do not implement any money movement, live or test Stripe integration, actual payouts, marketplace discovery, group booking, SMS, hosted services or deployment in this pass. Carry the approved fast-payout requirements forward to Pass C. Run all previous regression checks plus the Pass B tests, report actual results and known gaps, update the handoff, and stop for review.

## Reference notes

- Muse's Beauty Marketplace Investigation (Dec 22, 2026), user Library file: foundational qualitative research, not a measured fraud or demand forecast. Its original no-customer-fee recommendation was changed by Darius's subsequent approval of the $2.99 pilot hypothesis.
- Stripe public standard pricing: https://stripe.com/pricing and https://stripe.com/connect/pricing (rates and availability must be rechecked when integrating).
- Supabase data security and RLS: https://supabase.com/docs/guides/database/secure-data and https://supabase.com/docs/guides/database/postgres/row-level-security.
- PostgreSQL constraints: https://www.postgresql.org/docs/current/ddl-constraints.html.
- Stripe Connect developer documentation: https://docs.stripe.com/connect. Confirm exact current product capabilities, fees, limitations and responsibilities before implementing the live arrangement.
