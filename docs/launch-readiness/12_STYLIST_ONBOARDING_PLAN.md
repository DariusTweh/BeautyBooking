# Nyalune stylist onboarding audit and implementation plan

## A. Executive summary

Nyalune already gives a signed-in user a professional workspace. The user creates a draft in Profile settings, then separately configures services, availability, and quote terms. Profile settings can publish the draft immediately. The professional can connect Stripe from Trust or Sandbox earnings. Stripe onboarding is **Stripe-hosted Connect Account Links with an Express Dashboard**, using Accounts v2 for newly created sandbox recipients and supporting existing v1 accounts. The application has no guided checklist or owner-only booking preview. The Stripe return prompts a manual refresh, and Earnings and Trust can show different readiness because one reads the seller row and the other also reads Stripe.

Give the stylist a useful draft workspace after account confirmation and a short business type and specialty step. Lead with an editable service menu and a resumable checklist. Let stylists preview their booking page privately, explicitly publish a direct link, and opt into marketplace discovery separately when eligible. Keep profile readiness, ability to take requests, platform deposit eligibility, transfers and bank payout capability visible as separate facts.

**Commercial and payment baseline.** Keep no subscription and the existing **$2.99 individual booking fee**. Onboarding introduces no paid plan, new commission, or pricing change. Preserve the established sandbox lifecycle from deposit, verified confirmation, appointment completion, remaining-balance payment and emails through stylist transfer and payout. Darius supplied the latest sandbox evidence of **$193.61 in transit to the stylist’s test bank account**. That is an in-transit payout, with no settled bank delivery asserted here. The checkout code and QA runbook support tracing the lifecycle. The result is owner-supplied evidence and was not independently replayed in this audit. The older blueprint’s illustrative $193.60 uses assumed processing costs and differs from the reported sandbox result. [Hosted lifecycle QA](../STAGING_BOOKING_LIFECYCLE_QA.md) · [Payment architecture](../PAYMENT_ARCHITECTURE.md) · [Revised blueprint](../Beauty_Marketplace_Product_Blueprint_v0.2.md)

**Inspection boundary.** Active worktree `/Users/dariustweh/Documents/Code/beauty-booking-platform`, branch `main`, HEAD `69d39099b5e335b22c83bf5abfd04416756d4b6f`. The initial tree had 27 modified or untracked entries, including lifecycle fixes, tests, migrations and the staging QA runbook. This audit reads the active tree including those changes. A separate worktree, `beauty-booking-lifecycle`, is on `dev/booking-payment-lifecycle` at `f1774e1`. The root agent instructions require reading the installed Next.js guides before code changes and following CLI agent-upgrade reminders during dev/build. This pass wrote only this plan. No tests, build, deployment, provider API mutations or account/data changes were performed. References describe inspected behavior and do not establish deployment configuration. [Agent instructions](../../AGENTS.md) · [Staging readiness](../PILOT_READINESS_CHECKLIST.md) · [Hosted journey repair](../HOSTED_PAYMENT_JOURNEY_REPAIR_REPORT.md)

## B. Current architecture map

Next.js 16.5.3 App Router and React 19 render server pages from `src/app` and use client forms in `src/components`. Server Actions validate with Zod and call session-scoped Supabase clients/RPCs or the restricted sandbox database connection. `src/lib` contains auth, booking and payment adapters. SQL policies, commands and schemas live under `supabase/migrations`. Hosted provider receivers live under `supabase/functions`. Browser, unit and database fixtures live under `tests` and `scripts`. [Package manifest](../../package.json) · [Supabase README](../../supabase/README.md)

| Entry and UI | Server boundary | Data and authorization |
| --- | --- | --- |
| Home/header/account → `/pro` → `/sign-in` and email confirmation | `AuthForm`, `signUp`, `signIn`, `GET /auth/confirm`, `requireIdentity` | Supabase Auth users and session claims. One identity can be both customer and professional. Ownership is `businesses.owner_id = auth.uid()`. Verification/finance/support staff are separately authorized. [Auth actions](../../src/app/auth/actions.ts#L9) · [Session](../../src/lib/session.ts#L6) · [Trust migration](../../supabase/migrations/20261223065139_pass_d_trust_operations.sql) |
| `/pro` and `/pro/settings` | `BusinessForm`, `PublicationForm`, private details form → `saveBusiness`, `changePublication`, `savePrivateDetails` → `set_business_address` | `businesses` with one owner and unique slug, `business_private_details` owner RLS, status/visibility and a separate exact address. [Settings](../../src/app/pro/settings/page.tsx) · [Actions](../../src/app/pro/actions.ts#L8) · [Foundation SQL](../../supabase/migrations/20261222215700_pass_a_foundation.sql#L1) |
| `/pro/services` and `/pro/calendar/availability` | Service forms → `saveService/deleteService`. Schedule forms → `changeSchedule` → `booking_schedule_change` | Owner-scoped `services`, `availability_rules`, `availability_exceptions`, `booking_settings`. Commands check owner and suspension where applicable. [Service page](../../src/app/pro/services/page.tsx) · [Schedule actions](../../src/app/pro/scheduling-actions.ts#L10) · [Booking schema](../../supabase/migrations/20261223011541_pass_b_booking_schema.sql) |
| `/find`, `/p/[slug]`, `/book/[slug]`, `/book/private/[slug]`, `/pro/invites` | Directory RPCs, `BookingEntry` → `booking_menu/slots`, invitations → create/redeem, booking forms → request/quote/transition RPCs | Public directory/menu projection for published public or marketplace-opt-in profiles. Separate participant/owner policies for requests, immutable quotes, reservations, bookings, events and confirmed addresses. Invite-only uses expiring, revocable, recipient-bound redemption. [Directory](../../src/lib/directory.ts) · [Booking entry](../../src/components/booking-entry.tsx#L16) · [Commands](../../supabase/migrations/20261223011542_pass_b_booking_commands.sql#L27) |
| `/pro/trust`, `/pro/earnings` | `SandboxConnectPanel` → start/refresh/dashboard actions → Stripe Accounts and Account Links. Trust also calls `trust_read` | `stripe_sandbox.sellers` maps business to connected account in a restricted schema. `trust_ops.verifications` models Nyalune identity, license and insurance review. [Connect actions](../../src/app/stripe-sandbox-actions.ts#L99) · [Trust page](../../src/app/pro/trust/page.tsx) · [Earnings](../../src/app/pro/earnings/page.tsx) |
| Booking detail → Stripe Checkout → signed event → worker → earnings and notifications | `openSandboxCheckout`/recovery → `ensureCheckout`; hosted Edge `stripe-sandbox-webhook` or local Next receiver → inbox → worker, provider sync and booking commands → notification outbox and Resend | Private sandbox snapshots, checkouts, inbox, jobs, charges, transfers and payouts. Existing booking records and policy snapshots remain the appointment authority. [Checkout](../../src/lib/stripe-sandbox/checkout.ts) · [Hosted receiver](../../supabase/functions/stripe-sandbox-webhook/index.ts) · [Local receiver](../../src/app/api/stripe-sandbox/webhook/route.ts) · [Worker](../../src/lib/stripe-sandbox/worker.ts) · [Lifecycle notification migration](../../supabase/migrations/20261225213149_booking_lifecycle_notifications.sql) |

## C. Current user journey

| Step | Implemented path, validation and recovery | Present gate |
| --- | --- | --- |
| 1. Entry and account | Home and header link to `/pro`. The pro layout sends a signed-out user to `/sign-in`. Email/password registration requires a valid email and a 12-character password, then prompts email confirmation. Sign-in and OTP confirmation default to `/account`, except for a safe customer booking continuation. Invalid/expired confirmation returns to sign-in with an error. Booking continuation is browser-bound and short-lived. The user can manually switch back to professional mode. [Entry](../../src/app/page.tsx#L25) · [Auth](../../src/app/auth/actions.ts#L9) · [Confirm](../../src/app/auth/confirm/route.ts#L5) · [Continuation](../../src/lib/booking-continuation.ts) | Sign-in required. No stylist-specific signup, return target or separate stylist role. |
| 2. Workspace identity | `/pro` shows “Create your booking profile” for an identity without a business. After creation it shows raw publication status, settings, service menu, agenda and trust links. Earnings link is sandbox-flag dependent. Business load errors throw into the app error boundary. Code selects the owner’s business each time. [Dashboard](../../src/app/pro/page.tsx) · [Layout](../../src/app/pro/layout.tsx) · [Session](../../src/lib/session.ts#L17) | Workspace is available before profile or Stripe setup. Existing customers can enter professional mode. |
| 3. Business profile | `/pro/settings` requires business name, professional name, slug, city, region, IANA time zone and visibility. Bio can be empty. Draft status is default. Slug collisions receive field guidance and duplicate owner insert tells the user to reload. Private details save separately after creation and can be empty. A suspended profile is restricted in settings. [Validation](../../src/lib/validation.ts#L14) · [Profile actions](../../src/app/pro/actions.ts#L8) | Existing fields are required to insert even a draft. No type, specialty, portfolio, geography-specific eligibility or cross-step draft form. |
| 4. Services | `/pro/services` directs users without a business to create one. Existing menu is owner-scoped. The form supports name, description, labor/material cents, duration 5–1440 minutes, buffer 0–180 minutes and active status. Instant mode is labeled preview. Validation is field-level. Load or save failures have recovery copy or the error boundary. Saved rows survive sign-out. [Service page](../../src/app/pro/services/page.tsx) · [Forms](../../src/components/pro-forms.tsx#L56) · [Actions](../../src/app/pro/actions.ts#L60) | No required template, structured options or per-service deposit control. Publishing does not check menu readiness. |
| 5. Availability | Calendar availability has weekly hours, date exceptions and a time zone, with server-side time validation, slot fit, buffers, occupancy and DST. Empty hours are explicitly shown. It handles saved schedules on return and points missing/suspended businesses to settings. [Availability](../../src/app/pro/calendar/availability/page.tsx) · [Slot engine](../../supabase/migrations/20261223011542_pass_b_booking_commands.sql#L87) | Bookable slots require hours that fit the service. Publication does not require workable hours. |
| 6. Policy | The same Availability page saves quote hold duration and cancellation text. Booking commands handle cancellation, rescheduling and no-show transitions. Terms are copied into quotes. There is no guided policy or general structured enforcement for an arbitrary policy written in text. Save errors return through the same action feedback. [Policy form](../../src/components/scheduling-forms.tsx#L45) · [Booking commands](../../supabase/migrations/20261223011542_pass_b_booking_commands.sql#L191) | Terms setup is separate from publication. Preserve the existing mechanics and accepted snapshots. |
| 7. Connect account | Start in Trust or Earnings. Start action resolves the signed-in owner, checks sandbox config, reuses the seller mapping, searches provider metadata after interrupted creation, or creates an Express v2 recipient. If no email or Stripe/DB call fails, the user is returned to Earnings with generic retry copy. [Connect action](../../src/app/stripe-sandbox-actions.ts#L120) · [Adapter](../../src/lib/stripe-sandbox/connect.ts#L71) | Business and configured sandbox required. Already-ready account goes back to Earnings. |
| 8. Handoff | A non-ready mapped account gets a server-created Account Link and redirect to Stripe. v2 then v1 fallback. Express Dashboard link is separate and gated. Stripe can be opened outside a guided path. [Link helpers](../../src/lib/stripe-sandbox/connect.ts#L110) · [Panel](../../src/components/sandbox-connect-panel.tsx) | Stripe-hosted with link generated on demand. No embedded components. |
| 9. Return and refresh | Configured origin returns to `/pro/earnings?connect=return`; expired, reused or invalid link can land at `?connect=refresh`. Return text requests a manual readiness refresh. Panel has no dedicated refresh-query branch or automatic regeneration. Start/Continue can issue a fresh link when the button is present. A signed-out visitor is redirected to generic sign-in without restoring the Stripe context. [Links](../../src/lib/stripe-sandbox/connect.ts#L110) · [Panel](../../src/components/sandbox-connect-panel.tsx) · [Pro layout](../../src/app/pro/layout.tsx) | Browser return is a display notice. Query-based success wording can be misleading even though the query itself cannot enable payment. |
| 10. Status sync | Start and explicit refresh fetch Stripe and write seller `active/paused_reason`. Trust fetches Stripe at render and can disagree with cached Earnings. Seller flags affect enrollment and can remain stale. Failed checks show generic unavailable or restricted text. See Connect audit below. [Refresh](../../src/app/stripe-sandbox-actions.ts#L162) · [Trust status](../../src/app/pro/trust/page.tsx#L13) · [Earnings status](../../src/app/pro/earnings/page.tsx#L44) | Provider facts and local flags are blended into a single readiness label. |
| 11. Dashboard and interruption | Saved records reopen from navigation after another sign-in. Unsaved forms and intended setup step have no durable recovery. No unified complete/incomplete, optional, error or actionable checklist. Some pages have empty states, action errors or global boundary. [Dashboard](../../src/app/pro/page.tsx) · [Error boundary](../../src/app/error.tsx) | No sequential setup lock. |
| 12. Publication and discovery | `changePublication` matches owner and prior status, then updates status. A published public or marketplace-opt-in profile can load by slug and match exact name. Drafts and invite-only profiles stay out of public reads. A published invite-only profile works through redemption. Missing profiles use a generic unavailable/not-found surface. [Mutation](../../src/app/pro/actions.ts#L31) · [Public RLS/projection](../../supabase/migrations/20261222215700_pass_a_foundation.sql#L103) · [Booking entry](../../src/components/booking-entry.tsx) | No publication readiness gate or unlisted reusable direct-link mode. The marketplace setting shares existing public projection. Broad marketplace discovery is outside the current launch path. |
| 13. Deposit eligibility | Non-enrolled booking can use scheduling-only quote acceptance. Sandbox booking loads seller and booking context. Standard Checkout checks feature/config, customer/quote/consent, active seller without pause, financial hold and live reads of test account payouts/transfers. SQL freezes the installment and $2.99 fee, and prevents bypass once a payment-required snapshot exists. Recovery uses its own constrained checkout path. Signed capture confirms the relevant held booking. [Booking panel](../../src/components/sandbox-booking.tsx) · [Checkout actions](../../src/app/stripe-sandbox-actions.ts#L15) · [C2 SQL](../../supabase/migrations/20261223021057_pass_c2_stripe_sandbox.sql#L213) · [Recovery migration](../../supabase/migrations/20261224223604_fix_sandbox_recovery_checkout.sql) | This is a platform charge with a seller transfer and payout gate. Provider readiness alone cannot authorize a given booking. |
| 14. Release and payouts | Completion and settled source charge plus no financial hold feed worker release. The worker links transfers to source charges. Standard payout requires eligible connected-balance funds and account/payout checks. Instant test payout uses an explicit fee quote and consent. Earnings shows transaction and payout status. Configuration, insufficient funds and restrictions have separate technical guards but coarse Connect copy. [Worker](../../src/lib/stripe-sandbox/worker.ts#L70) · [Payouts](../../src/lib/stripe-sandbox/payouts.ts#L75) · [Earnings](../../src/app/pro/earnings/page.tsx) | Connection, transfer eligibility, payout capability, available settled money and delivery are distinct. |

### Connect audit and evidence conflicts

- **Account creation and ownership.** New v2 accounts are US/USD, Express, recipient configuration with requested Stripe balance transfers and application fee/loss responsibilities. v1 retrieval also checks manual payout schedule. Actions derive business from the session and take no browser-supplied provider account ID. Stored mapping is unique by business/account; recovery searches Nyalune business metadata and checks email on the v1 path. The advisory transaction lock encloses the seller write and prevents mapping replacement, while the network create runs outside that lock with no explicit idempotency key. Two concurrent starts or a lost create response can still leave an orphan provider account. Confirm permission for suspended owners at each Connect action because owner resolution itself does not reject suspension. [Connect](../../src/lib/stripe-sandbox/connect.ts#L36) · [Owner actions](../../src/app/stripe-sandbox-actions.ts#L99) · [Seller schema](../../supabase/migrations/20261223021057_pass_c2_stripe_sandbox.sql#L14)
- **Current facts.** v2 considers transfers and payouts active and blocks any included requirement whose deadline status is other than eventually due. Its generic “details submitted” approximation and hard-coded false connected charges field are not product readiness facts. v1 reads `charges_enabled`, `payouts_enabled`, transfers and `details_submitted`, but aggregate ready uses payout, transfer, country, currency and manual schedule and does not separately classify due vs pending. v2 retrieval and Account Links currently catch broadly before falling back to v1. Distinguish provider outage from known legacy version in the planned status handling. The normal Checkout guard reads v1 account-shaped capability fields even though hosted onboarding can create v2 recipients. New-v2 full booking parity is a regression target, not established by the existing successful sandbox lifecycle. [Readiness adapter](../../src/lib/stripe-sandbox/connect.ts#L13) · [Checkout guard](../../src/app/stripe-sandbox-actions.ts#L28)
- **Webhook synchronization.** Hosted verifies raw-body signature and timestamp, rejects live events, inserts a deduplicated identity through the service-role-only RPC, and can wake the protected worker. The local Next route verifies the raw body using the Stripe SDK. The allowlists and provider dispatch cover checkout/payment/refund/dispute/transfer/payout, with no `account.updated` or v2 requirements/capabilities consumer located. Checkout events and payout events do not update Connect onboarding readiness. The checked-out latest ingest migration qualifies the seller account lookup. Deployment of that migration was not verified here. [Hosted signature](../../supabase/functions/stripe-sandbox-webhook/verify-signature.ts) · [Hosted ingest](../../supabase/migrations/20261225153438_fix_stripe_sandbox_ingest_account_reference.sql) · [Local allowlist](../../src/lib/stripe-sandbox/webhook.ts) · [Provider dispatch](../../src/lib/stripe-sandbox/provider-sync.ts#L205)
- **Docs versus code.** The root README calls the product local/scheduling-only and the C2 architecture describes a loopback worker. Those descriptions apply to earlier modes or the baseline scheduling branch. The current checkout includes hosted staging enrollment and a protected worker and Edge ingress. Use `sandboxConfig`, the booking/Connect actions, latest migration definitions and hosted receiver as authority for the conditional behavior. The blueprint’s proposed marketplace model does not establish current browse/discovery or eligibility. The checked-out public RPCs and booking predicates determine current visibility. Older operator registration instructions also predate the hosted UI and the migration revoking browser-facing seller registration. [README](../../README.md) · [Payment architecture](../PAYMENT_ARCHITECTURE.md) · [Hosted UI](../HOSTED_PAYMENT_UI_REPORT.md) · [Config](../../src/lib/stripe-sandbox/config.ts) · [Registration grant repair](../../supabase/migrations/20261224170000_hosted_payment_journey_repair.sql#L1)
- **Minimal reliable change.** Keep the hosted Account Link and Express Dashboard flow. Use an owner-authorized return/status endpoint that reads current Stripe facts and shares one result across dashboard, checklist and Earnings. Treat expired/reused links as a recovery state with authenticated fresh-link generation. Add a stable per-business sandbox account-create idempotency key and serialize creation/recovery, with reconciliation after unknown outcomes before trying again. Keep current payment safety checks. If a pilot needs unattended rechecks, add small reconciliation for already mapped sellers, or consume authenticated v1/v2 account events as invalidation signals and re-fetch. Do not adapt the working transaction inbox solely to launch the onboarding UX. [Stripe-hosted return, refresh and requirement handling](https://docs.stripe.com/connect/hosted-onboarding?accounts-namespace=v2)

## D. Nyalune and Stripe responsibilities

| Owner | Collect and validate | Display and enforce |
| --- | --- | --- |
| Nyalune | Public business/display names, slug, specialty, service location type and service area, time zone, optional bio/contact preference, service details and cents, availability, terms, optional profile photo/portfolio, privacy choices, publication/discovery choices. Validate eligibility against approved jurisdiction and service rules. Current owner fields, basic menu, availability, terms and private address can be reused. | Owner-only preview, public-safe projection, request-to-book eligibility, confirmation address access, discovery opt-in and verified claims. Nyalune Trust is the authority for approved evidence references and license/registration/exemption status when a scoped review is required. |
| Stripe | Account business/representative identity, business and bank details, agreement, requirements, capabilities and payout destination. Nyalune passes only minimal existing prefill (business display name and owner contact email) and internal business reference from the authorized action. | Stripe owns verification requirements and financial capabilities/delivery state. In Nyalune, show coarse actionable states and deep-link to Stripe. Do not request bank credentials, tax identifiers, IDs or Stripe verification documents in Nyalune. [Stripe-hosted collection](https://docs.stripe.com/connect/hosted-onboarding?accounts-namespace=v2) |
| Nyalune payments | Existing platform checkout consent, quoted cents, booking protection fee, order state, seller mapping, methods and eligible balances. | Maintain deposit/confirmation/balance, settlement, transfer, payout and financial-hold enforcement. Use provider facts for readiness and transaction evidence for money state. [Payment architecture](../PAYMENT_ARCHITECTURE.md) |

## E. Gap matrix

**Evidence labels.** VERIFIED means supported by the specified evidence type. Static verification proves only the named code fact. PARTIAL means the existing behavior covers part of the requirement. IMPLEMENTED—UNVERIFIED means code and/or coverage exist and runtime proof is outstanding. BROKEN means the inspected condition has a concrete failing contract. MISSING means the required behavior is absent from inspected paths. BLOCKED needs an external approval or prerequisite. DEFERRED is outside the launch cut. P0 protects launch readiness, privacy or payments, P1 completes core onboarding, P2 improves optional setup, and P3 is later scope.

| Requirement | Status | Evidence and user impact | Priority and dependency |
| --- | --- | --- | --- |
| One customer/pro account with owner scope | VERIFIED (static) | `requireIdentity` and owner-unique RLS support switching surfaces. [Session](../../src/lib/session.ts) · [RLS](../../supabase/migrations/20261222215700_pass_a_foundation.sql#L46) | P0 preserve customer continuations |
| Stylist entry, save/resume, checklist | PARTIAL | Auth and existing resource saves work as code paths. Email confirmation returns to Account. Users reconstruct progress manually. [Auth](../../src/app/auth/confirm/route.ts) · [Dashboard](../../src/app/pro/page.tsx) | P1 draft bootstrap |
| Type, specialty, privacy preference and scoped eligibility | PARTIAL | Exact address is private and participant gates exist. Geographic scope and at-home/salon/mobile meaning are absent from profile inputs. [Validation](../../src/lib/validation.ts#L14) · [Address policies](../../supabase/migrations/20261223011541_pass_b_booking_schema.sql#L203) | P0 approved launch footprint and disclosure rules |
| Editable templates and options | MISSING | Basic service form exists. Stylists manually create each service, with no dimensions or real add-ons. [Service form](../../src/components/pro-forms.tsx) | P1 starter specialties and quote mapping |
| Availability and policy guidance | PARTIAL | Existing hours, exceptions and policy text are scattered, and no ready check precedes publication. [Availability](../../src/app/pro/calendar/availability/page.tsx) | P1 reuse slot and quote rules |
| Portfolio and owner preview | MISSING | Owner settings and public profile have no guided upload or private preview path. Booking evidence uploads serve a different audience. [Settings](../../src/app/pro/settings/page.tsx) · [Profile](../../src/app/p/[slug]/page.tsx) | P2 optional portfolio, P1 preview |
| Hosted Connect handoff | VERIFIED (static) | v2/v1 link creation and redirect are present. Express dashboard links are distinct. [Connect links](../../src/lib/stripe-sandbox/connect.ts#L110) | P0 preserve both account types |
| Stripe automatic return reconciliation | MISSING | Return notice asks for a manual refresh and can be URL-authored. Earnings reads local seller. [Panel](../../src/components/sandbox-connect-panel.tsx) | P0 shared status read |
| Expired/reused Stripe link recovery | BROKEN (configured refresh contract) | Refresh URL lands on Earnings without generating a new link or a refresh-specific message. User must infer how to continue and may only see Refresh readiness for a stale ready seller. [Refresh URL](../../src/lib/stripe-sandbox/connect.ts#L110) · [Panel](../../src/components/sandbox-connect-panel.tsx) | P0 authenticated link retry |
| Provider verification changes and duplicate prevention | PARTIAL | Manual refresh and mapping uniqueness exist. No account status event consumer. Advisory lock is after remote create. [Actions](../../src/app/stripe-sandbox-actions.ts#L99) · [Event allowlist](../../supabase/migrations/20261225153438_fix_stripe_sandbox_ingest_account_reference.sql#L16) | P0 status freshness and single account |
| Direct publication independent of discovery | PARTIAL | Status toggle and public/invite-only projection exist. Public link and exact-name lookup are coupled. Draft can publish with empty menu. [Publication action](../../src/app/pro/actions.ts#L31) · [Directory projection](../../supabase/migrations/20261222215700_pass_a_foundation.sql#L107) | P0 server gate and migration of existing visibility |
| General marketplace | DEFERRED | Existing exact lookup is a known-professional feature. Discovery enablement requires consent, scoped verification, operational readiness and separate launch authorization. [Pilot checklist](../PILOT_READINESS_CHECKLIST.md) | P3 preserve current staging boundary |
| Verified sandbox lifecycle and commercial baseline | VERIFIED (owner evidence for lifecycle, static fee) | Owner supplied latest $193.61 in transit. QA runbook describes verification method and SQL fixes fee at 299 cents. New-account v2 parity is IMPLEMENTED—UNVERIFIED. [QA](../STAGING_BOOKING_LIFECYCLE_QA.md) · [C2 snapshots](../../supabase/migrations/20261223021057_pass_c2_stripe_sandbox.sql#L29) | P0 regression gate, no payment rebuild |
| Launch-state regulatory and live readiness | BLOCKED | Launch jurisdictions and the approved rules/review process need owner sign-off and current official references. Live activation is outside this plan. [Pilot checklist](../PILOT_READINESS_CHECKLIST.md) | P0 before external launch |

## F. Proposed user flow

1. **Create an account or sign in.** Use Nyalune’s existing authentication flow with an allowlisted stylist intent. After confirmation or sign-in, return to the stylist entry when intent is available, including a deliberate “Open stylist workspace” fallback after cross-device confirmation. Preserve pending customer booking continuations and use explicit entry intent to resolve conflicts. An existing business goes straight to its workspace.
2. **Choose business type and specialty.** Ask “Where do you work?” with At home, Salon and Mobile, then “What do you offer?” with specialty choices and “Other.” Ask for working state/city or area to start checking eligibility. Let the stylist pick one primary location model for V1, with proposed expansion later. Collect a draft display name only if needed to create the workspace. Suggest a provisional slug and derive a time zone from the area with explicit confirmation before scheduling. If those details cannot be safely defaulted, store a small owner-scoped bootstrap draft until a valid business row can be created. Explain that public naming, policies and payment details can be finished in the workspace.
3. **Land in the draft dashboard.** Put “Add a service” and the persistent checklist beside empty agenda and menu cards. Calendar, profile and services are usable immediately. Let “Continue setup” reopen the next unfinished required item or the stylist’s last unfinished step from any device. Each row shows Done, To do, Optional, In review, Needs attention or Unavailable with a specific action. “Saved” means the server acknowledged it. Back and Save and exit preserve saved sections. On failed submissions, keep editable entries, say what failed and allow retry. Show an in-page conflict prompt if another session changed that section. Closing the browser retains the last server save.
4. **Build the service menu.** Recommend editable templates by specialty with a blank option. Start natural braiding with knotless or box braids, or another approved category within the launch scope. For “Medium knotless braids,” prefill an editable service name and description, size (small/medium/large), length (shoulder/mid-back/waist), hair inclusion (client brings it / included / optional), labor price, materials, duration, buffer, and possible add-ons such as extra length or curly ends. Example only, `$180 labor + $20 materials · 240 minutes · 15-minute buffer`. Let stylists review each value and save as a draft or activate it. Initially materialize each sellable combination as an ordinary service with a fixed price and duration. Show add-ons as part of a priced variant or as “request with your quote” if the existing quote can capture the actual price and duration. A selectable add-on is eligible only when the validated server quote, slot fit and immutable consent can carry it. Keep fixed V1 templates editable and centrally versioned. Template changes leave existing stylist choices and accepted bookings intact. Provide a custom-service option and keep deposits on the current rule.
5. **Set availability, then review policies.** Confirm time zone, choose recurring days/hours and optional date exceptions, and show a sample slot for a selected service. Reuse scheduling validation and quote policy settings. Offer copy for cancellation, rescheduling and no-show terms consistent with existing behavior. Use explicit review before publishing. Keep text-only terms separate from enforceable rules, and apply changes to future quotes. Show an actionable message when no service fits the chosen hours.
6. **Add optional profile and portfolio details.** An optional intro, profile photo and small portfolio can be skipped. If uploads ship, require permission to share, accessible alt text, size/type limits, metadata stripping, owner-only draft storage, and explicit inclusion in the public view. Prohibit addresses or identifying details in images and descriptions where privacy is required. Retrying an upload preserves other saved work. Use the default empty profile treatment when skipped.
7. **Set up payments.** Explain what Stripe collects and that the stylist can return to Nyalune. In sandbox, clearly label test payments and payouts. “Continue to Stripe” goes to the owned account’s new hosted link whenever input is needed. “Do this later” preserves draft work and routes back to the dashboard. An expired or already-used link lands on a recovery page with “Get a new Stripe link.” On return, show “Checking Stripe status,” retrieve the mapped account on the server, and show the result. Use “Continue at Stripe” for action due, “Check again” for pending review or temporary lookup failure, and “Manage in Stripe” for ready accounts. Supply safe category-level hints only when Stripe provides verified fields, for example “Update payout details in Stripe.” Never show raw provider error strings, IDs or documents.
8. **Preview privately and publish explicitly.** Render the same public-safe view model as the booking page, with watermarked preview context, no real booking submission and an address disclosure explanation in the owner UI. For the proposed direct-link default, show the link, service area, menu, policies and request/payment mode. List any blockers and jump to the offending step. Ask the stylist to confirm the intended audience and mode, and publish only on explicit submission. On success, show the share link and dashboard actions, including unpublish. Invite-only remains an explicit choice with existing invitation mechanics. Discovery is a separate opt-in with its own criteria and may remain unavailable in the launch environment.

### Location, address and jurisdiction rules

| Location type | Public and booking-page display | Exact location and eligibility |
| --- | --- | --- |
| At home | City/region and “At-home studio.” Street, unit, map pin, directions and geocodes are excluded from public responses, previews of customer data, sharing metadata and search. | Keep the service address in owner-scoped private storage. Proposed disclosure to confirmed booking participants through the existing participant gate, with clear advance notice. Where checks apply, distinguish individual scope, residential establishment rules and local permission. |
| Salon | Salon name if provided and approximate area by default. Offer an explicit, reversible “Show salon address publicly” choice for a commercial venue. | Keep a separately approved public commercial projection. Default to confirmed-customer access for the private address. Evaluate stylist scope and establishment approval separately, including booth/room arrangements where applicable. |
| Mobile | Public service area by locality or approved ZIP coverage and “Travels to you.” | Keep the stylist’s home/base address private. Collect customer service location via a participant-scoped booking field only when needed for travel/quote feasibility. Show it only to participants with access, with restricted retention. Distinguish travel to a client from operating a mobile establishment/vehicle. Evaluate rules for each offered location and service. Preserve existing quote-time location snapshots. |

Use an owner-approved, versioned eligibility matrix keyed by service scope, work state, locality where relevant, and delivery model. Record the source, review date, effective period, rule result and permitted evidence. A specialty is a routing hint. Evaluate the actual service and add-ons, including activities such as chemical treatment or cutting if offered. Distinguish **eligible under exemption**, **registration required or confirmed**, **license/establishment review required**, **under review**, **out of approved scope**, and **unknown**. For unknown or outstanding requirements, allow draft setup and owner preview, but block the affected service from new bookable publication until resolved. Offer “Change service scope” or “Request review.” Geography or scope changes re-evaluate only affected offerings. If exempt, require no license number and use any public exemption badge only after scoped review. A Stripe identity outcome never establishes occupational or establishment eligibility.

Example for rule design only. California’s board materials distinguish natural braiding from regulated services that may be bundled with it and publish separate guidance for licensed home salons and personal service permits. Texas’s regulator distinguishes natural braiding from services using chemicals or adhesives and distinguishes a mobile establishment from certain remote services. These are illustrations, with no assumption that either state or business model is approved for this pilot. Before release, record current official sources and validate city/zoning, permits and insurance requirements for the approved pilot scope. [California Board Act and Regulations](https://barbercosmo.ca.gov/laws_regs/act_regs.pdf) · [California Board FAQs](https://barbercosmo.ca.gov/forms_pubs/publications/faqs.shtml) · [Texas TDLR service scope](https://sftp.tdlr.texas.gov/barbering-and-cosmetology/who-regulates-what.htm) · [Texas home establishments](https://www.tdlr.texas.gov/barbering-and-cosmetology/establishments/home-businesses.htm) · [Texas mobile FAQ](https://www.tdlr.texas.gov/barbering-and-cosmetology/establishments/mobile-faq.htm)

### Publication and action rules

| Action | Profile and verification | Payment requirement |
| --- | --- | --- |
| Work in draft, edit, owner preview | Authenticated owner. Profile, legal reviews and portfolio may be incomplete. Suspensions follow operator restrictions. | None |
| Publish an unlisted, shareable direct booking page or issue an invite from a published invite-only profile | Complete minimum business profile and at least one eligible active request-to-book service with workable hours, approved/compliant location handling, and confirmed terms. Required service/location verification must be eligible or resolved. Optional portfolio and marketplace review are independent. | Proposed V1 default allows explicitly labeled scheduling-only requests without Stripe when policy permits. If the business selects payment-required mode, require sandbox payment readiness before initial publication in that mode. |
| Accept a new direct booking request | Authorized audience, explicitly published, service and slots eligible, current safeguards. A temporarily paused paid page can explain the issue and pause new paid requests while preserving public-safe view and ongoing obligations. | Scheduling-only mode has no collection. Paid mode checks payment enrollment/readiness server-side. Never silently downgrade a payment-required quote or bypass its snapshot. |
| Appear in exact-name lookup or marketplace discovery | Preserve existing public stylists’ exact-name behavior during migration. New unlisted direct pages are excluded from exact-name search and indexed discovery. Proposed marketplace requires explicit opt-in, published and complete eligible profile, approved launch geography, operator review and applicable scoped checks, with a separate environment enablement. | Require current payment readiness for the proposed paid marketplace, plus platform/operational approval. No launch activation in this pass. |
| Collect deposit and confirm a payment-required booking | Confirmed customer identity, valid current quote and hold, consent, no relevant restriction, and verified captured payment for confirmation. | Sandbox config, seller enrollment, fresh provider capability facts compatible with the current transfer/payout gate, payment controls enabled and no financial hold. Use platform collection status. |
| Transfer released money and pay out to bank | Existing booking completion, settlement and holds continue to govern applicable release. Owner can view earnings even if new publication or payments are paused, subject to existing access restrictions. | Transfer capability and current provider/job rules for release. Payout capability plus available funds, destination and policy/hold rules for bank payout. “In transit” and “paid” use provider reconciliation. |

Recommended minimum profile is display/business name, professional name, public slug, specialty, approved work type/area and time zone, at least one active eligible service with clear price/duration and fitting hours, acknowledged policy, and correct location disclosure. Use an eligible published subset if another draft service needs review. Keep booking links explicitly unlisted by default and preserve invite-only for stronger access control. Explain that an unlisted link can be forwarded and that a noindex directive limits indexing without enforcing access control.

### Annotated wireframes

Low-fidelity planning wireframes. Each pair uses a 1280px desktop viewport and a 390px mobile viewport. Desktop uses a centered content area up to 1120px, with a ~260px setup/navigation rail for signed-in setup and a primary pane. Mobile uses 16px side gutters, a 358px content column, a collapsible setup navigation after sign-in, and stacked actions. Preview and status screens use the same responsive shell. Bracketed labels represent controls, and the annotations name behavior that must be implemented. Rows after an ellipsis remain available through normal vertical scrolling.

**1. Account creation and email confirmation**

```text
DESKTOP 1280                              MOBILE 390
┌ Nyalune ─────────────────────────┐      ┌ Nyalune ──────────────────┐
│ Set up your stylist workspace   │      │ Set up your workspace     │
│ Create account │ [Email        ] │      │ Email [                   ]│
│ [Sign in]      │ [Password     ] │      │ Password [                ]│
│                │ [Create account]│     │ [Create account]          │
│                │ Or: Check email │      │ [Sign in]                 │
│                │ [Resend email]  │      │ Or: Check your email      │
└──────────────────────────────────┘      │ [Resend] [Change email]   │
                                          └───────────────────────────┘
```

Use separate account and check-email views. Focus their headings on transition. Invalid or expired confirmation offers resend or sign-in while preserving the safe stylist destination. Account creation starts no payment operation.

**2. Business type and specialty**

```text
DESKTOP 1280                              MOBILE 390
┌ Nyalune ─────────────────────────┐      ┌ Nyalune ──────────────────┐
│ Your workspace │ Where you work  │      │ Where you work            │
│                │ ( ) At home     │      │ ( ) At home               │
│                │ ( ) Salon      │      │ ( ) Salon                 │
│                │ ( ) Mobile     │      │ ( ) Mobile                │
│                │ Specialty [▼]  │      │ Specialty [▼]             │
│                │ State [▼] City │      │ State [▼]  City [        ]│
│                │ [Open workspace]│     │ [Open workspace]          │
└──────────────────────────────────┘      └───────────────────────────┘
```

Location choice changes the next privacy/area prompt. Display draft-only status and any clear scope issue without delaying workspace access. Use a first business name field only when required by the chosen bootstrap.

**3. Draft dashboard and resume states**

```text
DESKTOP 1280                              MOBILE 390
┌ Nyalune · Workspace ─────────────┐      ┌ Nyalune · Workspace ──────┐
│ Overview       Draft workspace   │      │ Draft workspace          │
│ Calendar       [Continue setup]  │      │ [Continue setup]          │
│ Services       Setup checklist   │      │ [Setup checklist ▾]       │
│ Settings       ✓ Business info   │      │ Business info · Done      │
│                · Services [Add]  │      │ Services · To do [Add]    │
│                · Hours [Set]     │      │ Hours · To do [Set]       │
│                · Policies [Review]│     │ Policies [Review]         │
│                · Portfolio Optional│    │ Portfolio · Optional      │
│                · Payments [Set up]│     │ Payments [Set up]         │
│                · Preview [Open]  │      │ Preview [Open]            │
│ Agenda: no bookings | Menu: empty│      │ [Calendar] [Services]     │
└──────────────────────────────────┘      │ Agenda · No bookings      │
                                          └───────────────────────────┘
```

No-business data load and database failure have distinct screens. A returning draft shows saved services and counts, with incomplete rows linked individually. Stripe due/pending/unavailable rows link to the applicable action. Published existing owners see a setup card without a blocking wizard.

**3a. Business details, address privacy and eligibility**

```text
DESKTOP 1280                              MOBILE 390
┌ Nyalune · Business details ──────┐      ┌ Nyalune · Business ───────┐
│ Checklist      Name / link [   ]│      │ Name [                   ]│
│                Public city [   ]│      │ Booking link [           ]│
│                Work type [▼]    │      │ Public city / state [    ]│
│                At home: private │      │ Work type [▼]             │
│                street [        ]│      │ Private street [         ]│
│                Show after       │      │ Shared after confirmation │
│                confirmation     │      │ Eligibility · In review   │
│                Eligibility card │      │ [See what’s needed]       │
│                [Save details]   │      │ [Save details]            │
└──────────────────────────────────┘      └───────────────────────────┘
```

At home shows a locked private disclosure policy. Salon shows a separate commercial-address publication control and the resulting public projection. Mobile shows service area in place of the stylist address field and explains when the customer supplies an appointment location. The scope card identifies the affected service, locality, check and one next action. Save remains available during review. Preview badges and customer copy follow the approved outcome, and exact addresses respect the owner/participant access rules.

**4. Service template and editable variant**

```text
DESKTOP 1280                              MOBILE 390
┌ Nyalune · Services ──────────────┐      ┌ Nyalune · Services ───────┐
│ Checklist      Template [▼]     │      │ Template [Knotless ▼]      │
│                Size [▼] Length [▼]│     │ Size [▼]                  │
│                Hair included [▼]│      │ Length [▼]                │
│                Labor $[ ] Hair $[ ]│    │ Hair included [▼]         │
│                Duration [ ] Buffer│     │ Labor $[ ] Materials $[ ] │
│                Add-ons [Edit]    │      │ Duration [ ] Buffer [ ]   │
│                [Save service]    │      │ Add-ons [Review]          │
│                [Save and exit]   │      │ [Save service]            │
└──────────────────────────────────┘      │ [Save and exit]           │
                                          └───────────────────────────┘
```

Show total and duration from the selected variant. Give explicit field errors for blank price or invalid duration, and allow the user to keep editing on save failure. List existing services after save and show “Add another” without resetting previous entries.

**5. Availability**

```text
DESKTOP 1280                              MOBILE 390
┌ Nyalune · Availability ──────────┐      ┌ Nyalune · Availability ───┐
│ Checklist      Time zone [▼]    │      │ Time zone [▼]             │
│                Tue [Open] [Close]│     │ Tuesday [On]              │
│                [Add day]        │      │ Opens [   ] Closes [   ]  │
│                Exceptions [Add] │      │ [Add day]                 │
│                Example slot or  │      │ Exceptions [Add]          │
│                “No service fits”│      │ Example bookable slot     │
│                [Save hours]     │      │ [Save hours]              │
└──────────────────────────────────┘      └───────────────────────────┘
```

Name the selected time zone and disclose overnight behavior. If no service fits, offer “Edit hours” and “Edit service duration.” Date exceptions are optional.

**6. Policies**

```text
DESKTOP 1280                              MOBILE 390
┌ Nyalune · Booking policies ──────┐      ┌ Nyalune · Policies ───────┐
│ Checklist      Cancellation [  ]│      │ Cancellation [           ]│
│                Rescheduling [  ]│      │ Rescheduling [           ]│
│                No-show terms [ ]│      │ No-show [                ]│
│                Quote hold [▼]   │      │ Quote hold [▼]            │
│                [Review and save]│      │ [Review and save]         │
└──────────────────────────────────┘      └───────────────────────────┘
```

Use the current versioned quote terms after review. Annotate which terms customers see and which behavior the current booking engine enforces. Keep accepted quotes intact when policies change.

**7. Portfolio and introduction**

```text
DESKTOP 1280                              MOBILE 390
┌ Nyalune · Portfolio ─────────────┐      ┌ Nyalune · Portfolio ──────┐
│ Checklist      Optional          │      │ Optional                  │
│                Short intro [   ]│      │ Short intro [            ]│
│                [Add photo]      │      │ [Add photo]               │
│                [Photo] Alt [   ]│      │ [Photo] Alt text [       ]│
│                [Save] [Skip]    │      │ [Save] [Skip for now]      │
└──────────────────────────────────┘      └───────────────────────────┘
```

Use a keyboard-operable file picker with upload progress and Retry/Remove controls. Show draft visibility before publication. If portfolio upload is deferred from the first rollout, retain the optional intro and a valid preview layout without images.

**8. Nyalune payments handoff and expired link**

```text
DESKTOP 1280                              MOBILE 390
┌ Nyalune · Payments ──────────────┐      ┌ Nyalune · Payments ───────┐
│ Checklist      Continue on Stripe│      │ Continue on Stripe        │
│                Identity + payout│      │ Identity and bank details │
│                details in Stripe│      │ are entered in Stripe.    │
│                [Continue to Stripe]    │ [Continue to Stripe]      │
│                [Do this later]  │      │ [Do this later]           │
│ Expired view   [Get a new link] │      │ Expired view [New link]    │
│                [Back to checklist]     │ [Back to checklist]       │
└──────────────────────────────────┘      └───────────────────────────┘
```

One action creates a fresh owner-bound link just in time. Redirect in the same tab. Stripe renders its own hosted form. If the login session expired, sign in first and return to a safe Nyalune recovery route. No saved link is emailed or put in the checklist.

**9. Stripe return and status variants**

```text
DESKTOP 1280                              MOBILE 390
┌ Nyalune · Payments ──────────────┐      ┌ Nyalune · Payments ───────┐
│ Checklist      Checking Stripe… │      │ Checking Stripe…          │
│                Collection [state]│     │ Deposits [state]          │
│                Payouts    [state]│      │ Payouts [state]           │
│                One next action  │      │ [Next action]             │
│                [Back to setup]  │      │ [Back to setup]           │
└──────────────────────────────────┘      └───────────────────────────┘
```

| Server result | Copy and action on both layouts |
| --- | --- |
| Checking | “Checking your Stripe status” with a polite status announcement. |
| Requirements due | “Stripe needs more information” plus a safe detail hint when supplied. **Continue at Stripe**. |
| Pending verification | “Stripe is reviewing your information.” **Check again** and **Back to setup**. |
| Restricted | “Payments or payouts need attention.” Show which capability is affected and offer **Continue at Stripe** or support as appropriate. |
| Ready | Show independent deposit and payout states. **Back to setup** and **Manage in Stripe**. |
| Status unavailable | “We couldn’t check Stripe right now.” **Try again**. If a last result is shown, mark it out of date. |

**10. Private preview, publication and discovery**

```text
DESKTOP 1280                              MOBILE 390
┌ Nyalune · Booking page ──────────┐      ┌ Nyalune · Booking page ───┐
│ Draft preview  Preview content  │      │ Draft preview             │
│ [Edit profile] Name · Local area│      │ Name · Local area         │
│ [Fix blockers] Menu · Rates     │      │ Menu · Rates · Policies   │
│                Requests · Terms │      │ Requests [Preview only]   │
│                Direct link only │      │ Direct link only          │
│                [Review & publish]│     │ [Review & publish]        │
│ Published      [Copy link]      │      │ Published [Copy link]      │
│                [Unpublish]      │      │ [Unpublish]               │
│ Discovery      [Eligibility]    │      │ Discovery [Eligibility]    │
└──────────────────────────────────┘      └───────────────────────────┘
```

Use separate preview, publication confirmation and published states. Confirm audience, listing mode, address display and whether deposit collection is available. When blocked, show a list with direct editing links. Keep disabled discovery with a reason and the path to eligibility, or omit its controls where discovery is outside the approved scope. Status stays stable on repeated publish/unpublish requests and errors retain the draft.

### Accessibility acceptance criteria

- Meet WCAG 2.2 AA on Nyalune-owned surfaces. At 390px and a 320 CSS px reflow viewport, complete every step without horizontal page scrolling. Check 200% text resizing and 400% zoom where applicable. Use a single coherent reading order on both layouts and make all setup actions keyboard-accessible.
- Use persistent labels, appropriate email/password autocomplete, grouped controls and help text associated with inputs. Support password managers and paste. Use at least 24×24 CSS px targets per WCAG where applicable, with a 44×44 px target for primary mobile actions. Meet 4.5:1 normal text, 3:1 large text and 3:1 relevant input/focus indicator contrast.
- Move focus to a new step heading or error summary on submission as appropriate and link errors to fields. Keep visible focus unobscured, including any sticky controls. Mark current step with text and semantics. Announce save status, checking, completion and failures with appropriately scoped live regions. Do not rely on color or disabled controls to communicate prerequisites.
- Verify desktop keyboard, mobile touch, VoiceOver on iOS and a desktop screen reader. Check departure and return focus, link recovery, upload errors, draft/published messaging, screen-reader access to copied-link feedback and confirmation dialogs. Test Stripe’s hosted transition in sandbox as an external handoff. [WCAG 2.2](https://www.w3.org/TR/WCAG22/)

## G. Data and state plan

### Persistence and authority

- Keep `businesses`, `services`, `availability_rules`, `availability_exceptions`, `booking_settings` and private address tables authoritative for existing facts. Add the minimum owner-scoped attributes for work type, specialty, service jurisdiction and applicable privacy preferences. Use an owner-unique setup record only for data the existing draft cannot yet represent, such as a bootstrap preceding a valid profile, optional skips and last-step pointer. Create or resume the same draft transactionally after concurrent tab/confirmation attempts. Store no Stripe redirect URL or document. Distinguish drafts saved on the server from in-form unsaved content. Use a version or update timestamp on concurrent writes where lost edits matter.
- Compute checklist state and blockers from committed fields, eligible active services and the existing schedule fit engine. Persist explicit setup choices that cannot be inferred, such as skipped optional setup and policy acknowledgement/version. Compute slot availability at read time to avoid treating a fully booked week as an invalid profile. Use a stable structural readiness check at publish and current slot availability when processing a request.
- Reuse `businesses.status` for explicit publication and keep operator suspension authoritative. Introduce an unlisted direct audience and a separate discovery preference/approval. Document migration with current public exact-name and invite-only behavior preserved. Existing published profiles remain published. Introduce the new gate prospectively for new profiles and explicit republish or newly eligible offerings, with a separately approved handling policy for existing safety issues. Treat setup changes prospectively, leave existing quote snapshots, confirmed bookings and financial obligations intact, and show impact before changing a public audience. Enforce publication and booking predicates through constrained server/database commands and projections, including replacing direct owner status mutation permissions when the new command is authoritative.
- Reuse `stripe_sandbox.sellers` for ownership mapping and current compatibility gating. Read authoritative Stripe facts at explicit start, return and refresh, and enforce existing server-side gates for collection and payout. If a cached summary is needed, store only normalized capabilities, coarse next action, checked-at time and a provider mode/version marker. Use “Unknown” for missing provider facts. Never derive application status from URL parameters, and keep operational holds independent from Stripe capability status. A refresh should neither clear administrative holds nor turn a transient lookup failure into a false Stripe restriction. Define a freshness window and bounded retries before enabling money-moving actions from a new surface.
- Add a scoped eligibility decision only where the data model needs it. Existing business-level Trust checks can support manual review, but a service/state/location combination needs a scoped record or rule outcome with expiry and provenance. Re-run affected checks after a relevant edit, expiry or policy update. Sparse owner-only audit events for publication, account association and state transitions can capture actor, outcome and reason category without logging addresses, payment data or credentials.

### Readiness and recovery states

Public availability means a customer can see the permitted page or submit new requests under the selected audience/mode. Existing appointments and already incurred financial obligations remain governed by their own records. For Stripe states, ordinary scheduling-only booking stays eligible where publication and business scope allow it.

| Nyalune state | Source and storage | Wording and stylist actions | Public / deposit / payout impact and transition |
| --- | --- | --- | --- |
| Profile not started | Derived from no owned setup/business record | “Set up your stylist workspace.” Start with location and specialty. | No public page or deposits. No new payout eligibility. First saved details create/resume draft. |
| Draft setup in progress | Persisted draft and saved data, derived blockers | “Your workspace is ready. Finish your booking setup.” Edit, preview, save and exit. | Draft stays private. No new deposits via draft. Existing earnings, if any, follow payment state. Fix missing data or relevant scoped reviews. |
| Profile ready | Derived minimum data and eligibility, status still draft | “Ready to publish.” Review audience and mode. | Private until explicit publication. No new booking/deposit from draft. Independent existing payout eligibility. |
| Direct page published and bookable | Persisted status and audience plus derived current service and slot eligibility | “Booking link published.” Copy, preview, set availability or unpublish. | Allowed customers may request. Scheduling-only or paid as configured. Deposit and payout gates apply independently. |
| Published with no bookable slots or affected service paused | Persisted publication, derived schedule, scope or payment restriction | “No times available” or the relevant “Service needs review”/“Payments need attention.” Edit hours, scope, add another eligible service, or recover payment. | Permitted safe view can remain. Suppress newly ineligible requests/collection. Existing eligible payouts governed separately. Resolve cause without silently flipping mode. |
| Discovery opted in / discoverable | Persisted intent, derived approved verification, publication, payment and environment gate | “Discovery requested” or “Listed in marketplace.” View review reason or opt out. | Discovery is independent of direct link. Deposit and payouts still use booking/provider gates. Re-evaluate on removal, expiry or outages per approved policy. |
| Suspended | Persisted business/operator restriction | “Workspace restricted.” Contact support. | Stop new public requests and payments. Existing financial cases or payout obligations follow operator controls. Only authorized review can restore. |

| Stripe state or independent capability | Source and storage | Wording and stylist actions | Public / deposit / payout impact and transition |
| --- | --- | --- | --- |
| Connect not started | Derived from absence of seller mapping and no known pending creation | “Set up payments.” Start the owned hosted flow. | Scheduling-only allowed when ready. No new paid mode or payouts. Create/recover mapping. |
| Started, needs onboarding | Persisted mapping with incomplete provider facts. Link use itself is transient. | “Continue Stripe setup.” Request a fresh link or return to checklist. | Scheduling-only remains available. No paid eligibility from a mapping alone. Return/refresh reads Stripe. |
| Action due | Derived current/past due requirements normalized from v1/v2 facts, cached only if needed | “Stripe needs more information.” Continue in Stripe. | Honor current conservative readiness gate for new deposits. Show actual affected payout capability and enforce independent holds. Re-read after input. |
| Verification pending | Derived from provider review/status only where supported | “Stripe is reviewing your information.” Check again or return to setup. | Scheduling-only unaffected. Hold new paid activation until current rules pass. Payout per fresh provider capability and payout-job checks. Re-read on return or later reconciliation. |
| Platform collection and recipient transfers ready | Derived from sandbox platform/config and appropriate account API facts plus Nyalune controls and booking context | “Deposits available” when full gate passes. When supported, show recipient transfer status separately. | In this architecture payments are platform charges. A v1 connected `charges_enabled` fact may be known and v2 recipient direct charges may be inapplicable. Neither proves platform checkout eligibility. Preserve current payout-dependent deposit guard. |
| Payout capability enabled | Derived payout status plus existing account checks. Provider settlement, funds and delivery persist as transaction facts. | “Payouts enabled” with balance or “No available funds yet.” Use existing earnings tools. | Does not publish or independently authorize deposits. Pay out only eligible available money. In-transit and paid delivery states follow reconciliation. |
| Charges available while payouts disabled | Derived from independent provider facts, when applicable | “Payouts need attention.” Continue in Stripe or check again. | Scheduling-only stays available. Current Nyalune sandbox gates pause new eligible paid checkout when payouts are disabled. No bank payouts while disabled. Preserve pending obligations. |
| Restricted or manually paused | Provider disabled capability/reason and separate Nyalune restriction/financial hold data | “Payments paused” or “Payouts paused.” Stripe flow or support based on source. | Restrict affected paid actions. Preserve safe public page/scheduling as policy allows. Resolve correct source and refresh. |
| Check failed or unavailable | Derived from current fetch/config error and age of last verified result | “We couldn’t check payments right now.” Retry later. | Pause new paid activation as required by freshness. Preserve saved work and show known booking/earnings records with accurate labels. Retry bounded, surface support after repeated failure. |

### Edge case review

| Scenario | Current classification and evidence | Planned behavior |
| --- | --- | --- |
| Leaves midway or returns on another device | Partially handled. Existing records are stored; intended step and unsaved inputs are not. | Server-saved sections and a durable resume destination. Recover from direct sign-in, workspace navigation and confirmation fallback. |
| Expired/reused Account Link | Partially handled. Refresh URL exists, but lacks a regeneration branch. | Fresh owner-bound link from a clear recovery screen with auth and retry. |
| Stripe requests more information later | Partially handled through manual Start/Refresh and fresh Trust read. | Recheck at status entry/return/refresh, age cached data and optionally reconcile independently before paid rollout. |
| Webhook before/after browser return, delayed or duplicated | Booking payment event inbox/dedup is implemented and inspected. Account status events are missing. | Return checks current Stripe facts regardless of event order. If added, account events only invalidate/refetch from authoritative Stripe; duplicates and late events are harmless. Keep existing payment event handling. |
| Concurrent or interrupted account creation | Partially handled with local unique mapping, late write lock and provider metadata search. | Serialize owner business creation, use deterministic provider request idempotency and reconcile unknown outcomes within provider semantics. Escalate ambiguous duplicates to support. |
| Business details edited after verification began | Partially handled. Nyalune profile and Stripe account are already separate. Automatic scoped legal re-evaluation is missing. | Re-evaluate changed Nyalune scope. Route legal/payment account edits to Stripe. Preserve local business mapping and unaffected appointments. |
| Ready profile with payouts disabled; charges enabled without payouts | Partially handled. Existing combined gating protects payments; product copy cannot show independent causes. | Show both facts, allow approved scheduling-only behavior, preserve current automated payment restriction. |
| Public URL opened before setup is usable | Partially handled. Draft hidden; premature publication with incomplete services/hours possible. | Owner-only preview and transactional minimum readiness before new publish. |
| Existing connected stylist | Existing reuse path implemented; full migration compatibility unverified. | Detect and reuse before link creation. No forced reconnect or forced re-onboarding. Test legacy v1 and new v2 separately. |
| Stripe or database unavailable | Partially handled through generic panel messages and boundary. | Retain known state, prevent false ready, allow retry without losing saved sections, and keep payment actions gated. |
| No progress for a long period | Unverified retention policy; no dedicated reminder or expiry for a draft located. | Keep drafts resumable under approved retention policy. Recheck eligibility and Stripe when they resume. No automatic publication or payment enrollment. |

## H. Implementation passes and future verification

### Existing tests inspected

| Coverage | What the source covers and where it stops |
| --- | --- |
| Foundation and auth | `foundation.spec.ts` has a 390px real email confirmation → create → publish → service management scenario, anonymous/private restrictions and axe checks. `auth.ts` and the local mail capture fixture support sign-in/confirmation. Existing publish-before-menu flow is deliberate regression evidence for changed expectations. `test-db.mjs` covers owner RLS and private address/public projection, including grants that currently allow direct publication. [Foundation browser](../../tests/e2e/foundation.spec.ts) · [Database fixtures](../../scripts/test-db.mjs) |
| Scheduling and privacy | `booking.spec.ts` covers mobile guest booking, quote/reschedule/cancel and private invitation authentication/replay. `test-booking-db.mjs` covers slots, conflicts, schedule/time rules, participant addresses and invites. `test-trust-db.mjs` covers truthful review badges, staff boundaries and financial holds. [Booking browser](../../tests/e2e/booking.spec.ts) · [Booking DB](../../scripts/test-booking-db.mjs) · [Trust DB](../../scripts/test-trust-db.mjs) |
| Sandbox and payouts | `stripe-sandbox.test.ts` covers config, v2 deadline readiness, signed events, Checkout cents and payout math. Uncommitted signature and return-presentation tests cover verification and Checkout return safety. `test-stripe-sandbox-db.mjs` uses a fake provider to exercise signed inbox and reconciliation, exactly-once booking/capture, recovery, release, fees, payout and disputes. The browser payment test inspects offer breakdown and entry UI. These do not establish hosted Connect start/refresh/return or v2 end-to-end payout parity. [Sandbox unit](../../tests/unit/stripe-sandbox.test.ts) · [Signature](../../tests/unit/stripe-sandbox-webhook.test.ts) · [Checkout return](../../tests/unit/stripe-sandbox-presentation.test.ts) · [Sandbox DB](../../scripts/test-stripe-sandbox-db.mjs) |
| Mobile and operations | `mobile-f2.spec.ts` targets overflow on existing surfaces. F1/F2 tests and notification QA cover slices of outbox delivery, operational restrictions and playback. An onboarding-specific desktop/mobile matrix is missing. [Existing mobile](../../tests/e2e/mobile-f2.spec.ts) · [Lifecycle QA](../STAGING_BOOKING_LIFECYCLE_QA.md) |

### Dependency-ordered implementation

| Pass | Objective, existing foundation and expected source | Acceptance, later tests and definition of done | Complexity and regression risk |
| --- | --- | --- | --- |
| **1. Stylist entry, draft and resume** | Add a focused stylist auth intent, business type/specialty bootstrap, useful draft dashboard and persisted checklist links. Build on Auth, pro layout, settings and owner business constraints. Likely `src/app/auth`, `src/lib/session.ts`, `src/app/pro` and a minimal owner-scoped migration if required. | New owner reaches dashboard after a short setup and can use calendar/menu. Existing owners land in their own workspace. A saved draft resumes on another device, with actionable duplicate-save and DB failures. Add continuation unit, RLS and browser tests A1–A3 below. Done when the deployable draft-only slice and existing customer auth/booking regressions pass. | Medium. Auth continuation precedence, duplicate business/slug creation, accidentally gating existing users. |
| **2. Business, menu, address, hours and policy guidance** | Reuse Settings/Services/Availability forms and quote policy mechanics. Add scoped location/privacy and template UX, service readiness and explicit policy acknowledgement. Add only approved jurisdiction rules, and store optional skipped state. Likely pro forms/actions, existing slot SQL, public/private projections and Trust review. | Create, edit and reopen a fixed-price template variant. Show no-fit guidance, precise scope blockers and address disclosure preview. Existing records render safely. Add A4–A5 and scope/unit/RLS tests. Done when business readiness derives from saved data and privacy isolation passes for all location models. | Medium–high. Currency and duration math, address exposure, legacy blanks, scope and snapshot mutation. |
| **3. Connect handoff, status and recovery** | Reuse sandbox Connect adapter and seller mapping. Add shared normalized readiness, authenticated return/refresh, transient failure recovery and idempotent per-business creation. Inspect v1/v2 parity against existing payment checks before changing any eligibility behavior. Likely `connect.ts`, sandbox actions, panel and Earnings/Trust/setup views. | Tests A6–A8 cover expired links, signed-out return, due vs pending, inconsistent facts, partial outages and concurrent creation. Mock provider responses and contract-test return/refresh ownership. Run sandbox for one new v2 and an existing v1 recipient when approved. Done when returning users see authoritative separate states and payment regressions show no lifecycle change. | Medium. Stripe/Supabase failure ordering, stale writes, unexpected account recreation and naming confusion between platform and recipient capabilities. |
| **4. Private preview and explicit direct publication** | Reuse public profile/booking render pieces and directory/booking RPCs. Add owner-only preview, unlisted mode, enforceable publish command, paid/scheduling explanations and current request gating. Migrate existing public exact-name/invite-only behavior. Leave general marketplace disabled. | Tests A9–A12 verify projection and command-level guards, private preview, explicit publication/unpublication, stale readiness, backfill and existing paid booking continuity. Run lifecycle baseline A13. Done when direct publication works independently of discovery and bypassing the UI cannot publish or book an ineligible profile. | High. Projection confusion, RLS/grant bypass, existing link stability, conflating publication with payment. |
| **5. Optional portfolio and onboarding polish** | Add optional portfolio storage/projection with the existing public renderer and image validation concepts. Complete mobile/accessibility, support recovery copy and release metrics for saved draft, resume, publish and approved checkout states. | Run A14 plus upload isolation, retries, metadata stripping, screen-reader and keyboard checks. Done when portfolio can be skipped and profile, preview and booking remain useful. | Medium. Public image leakage, analytics identifiers, oversized media and keyboard/focus regressions. |
| **Later. Marketplace eligibility and rollout** | Build on direct publication, Trust, scoped rules and payment readiness with explicit consent and an environment gate. Use separate launch approval and marketplace work. | Discovery excludes absent consent/verification, unpublished or ineligible profiles and unsupported regions. Opt-out takes effect promptly while direct link behavior follows its own setting. Validate both positive/negative cases in an isolated authorized environment. | High. Regressions in attribution, privacy and public access. No fee change. |

Pass 1 adds checklist navigation with the draft workspace because the navigation alone is useful and can ship without changing public routes. Pass 2 establishes the business readiness inputs before UI offers publication. Pass 3 establishes accurate payment facts before Pass 4 uses them for public copy or paid mode. Optional media and marketplace work follow the minimum booking-page path.

### Future acceptance tests

All scenarios below are future work. Use app entry points with dedicated test identities and isolated fixtures. Compare public anonymous, unaffiliated authenticated, owner, and confirmed participant roles where applicable.

| ID | Scenario and expected outcome | Layer |
| --- | --- | --- |
| A1 | New stylist from the home CTA creates and confirms an account, picks type/specialty and reaches own draft with services and calendar available before Stripe. Generic customer signup and booking continuation still work, including invite context. | Browser and auth continuation unit |
| A2 | Existing published stylist signs in, sees current workspace and audience and existing business/Stripe mapping. No account recreation, forced setup, automatic unpublish or duplicate email. Existing draft shows a resume card. | Browser and DB migration fixture |
| A3 | Save a template or business section, leave and come back from another device, then reopen the exact unfinished section via dashboard. Simulate failed save, parallel create and edits. Saved data cannot disappear and the UI never falsely reports “Saved.” | Browser, concurrent API/DB and RLS |
| A4 | Braiding template validates price/duration, hair inclusion, variant length and add-on behavior. Slot calculation includes the chosen duration and buffer. A later edit leaves accepted terms and payable cents unchanged. | Unit, DB and browser |
| A5 | At-home address is absent from anonymous reads, draft preview payloads reflecting public content, metadata, invites before confirmation and unauthorized customer views. Correct confirmed participants get the address under approved policy. Salon explicit opt-in/revoke and mobile participant-only service address are verified. An exempt service passes the right scoped rules while a regulated addition is held for review. | RLS, projections, browser |
| A6 | Reuse or expire an Account Link. Refresh requires authentication, opens a fresh link for the same owned account and handles lost session with an allowlisted return. A forged return query or cross-owner access cannot mark readiness. | API, browser, Stripe sandbox |
| A7 | Requirements due, pending review, eventual requirements, provider restriction, unavailable Stripe and payout disabled with otherwise available charges each show accurate action and independent status. Verify both v1 and v2 adapters and out-of-order status reads. | Unit, mocked API and sandbox |
| A8 | Concurrent starts, remote timeout after creation and DB-write failure reuse one account or surface a reconciliation state. Delayed/duplicate provider events and return order do not flip readiness incorrectly. Existing connected account returns ready without a new link when applicable. | Mocked API/concurrency, sandbox |
| A9 | Owner preview displays intended public projection and cannot submit real bookings. Anonymous preview access and incomplete publication are denied. Action shows the first blocker and all missing checklist details. | Browser, RLS and command-level API |
| A10 | Explicitly publish complete direct page and copy the link. New unlisted profile can load by link, stays absent from search/discovery, and appointment requests honor mode. Repeated publish/unpublish and disabling discovery preserve the intended audience. Current public exact-name and private invite links retain their prior behavior. | Browser and DB |
| A11 | Marketplace opt in with finished profile and payment readiness still waits for applicable verification and environment approval. Publishing direct, controlling exact-name lookup and marketplace participation are separate. | Unit, projection DB and browser |
| A12 | Stripe is disabled or unavailable mid-setup. An approved scheduling-only page remains available. Paid mode cannot silently bypass the deposit gate. Outstanding verification pauses only the affected capability or service, and owner can return from dashboard to recover. | Browser, API and DB |
| A13 | Recheck established sandbox baseline with test clients and stylists. Deposit plus existing $2.99 fee, verified confirmation, appointment start/completion, remaining balance, emails, release to connected account and eligible bank payout. Reconcile exact cents and state with no duplicate charge, email, transfer or payout under retries. Exercise both legacy and newly connected accounts where fixtures permit. Confirm in-transit display and preserve Darius’s reported $193.61 historical evidence as a separate record from future fixture results. | Hosted test mode, provider ledger and notification/outbox QA |
| A14 | Complete all steps at desktop and 390px mobile, including partial draft, errors, expired link, all status variants and portfolio skip. Test reflow, keyboard and assistive tech per §F. | Browser, axe and manual accessibility |

## I. Decisions needed from Darius

1. **Pilot footprint and review scope.** Which states/localities, services and delivery models are eligible on day one, and who approves regulator/insurance inputs and handles uncertain cases? Recommended default is a narrow approved pilot scope with natural braiding only where the actual service, location and operating model have been checked. Keep other offerings draftable.
2. **Direct booking without Stripe.** Confirm whether eligible stylists can publish a clearly labeled scheduling-only page while Connect is incomplete. Recommended default is yes for direct clients, with explicit paid-mode activation and ready-payment requirements for later marketplace participation. This retains the existing scheduling path.
3. **Location disclosure.** Confirm at-home address disclosure to confirmed participants only, optional commercial salon address disclosure by explicit owner opt-in, and mobile customer location collection only for service feasibility and fulfillment. Approve any materially different disclosure or retention requirement before Pass 2.
4. **Marketplace and existing audiences.** Confirm that new direct pages default to unlisted and legacy exact-name/public or private invitation behavior is preserved. For later marketplace launch, approve which Nyalune checks are mandatory and who can approve discovery entry. Keep discovery disabled until that separate decision.

## J. Recommended next pass

**Approve Pass 1 for stylist entry, the draft workspace and save/resume.** A stylist can currently reach a workspace quickly, but the professional intent is lost at auth and saved setup is scattered. The first pass should prove that new stylists reach a useful, private workspace after the short business type and specialty step, and that returning stylists resume confidently from the dashboard. It can be delivered with existing owner authorization and without changing publication, payment collection, booking snapshots, transfers or provider settings. Accept it when the new, existing and interrupted onboarding scenarios pass and the customer auth/booking regression checks confirm continuity.
