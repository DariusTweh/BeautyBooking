# Favored legal and operational implementation report

The work ran locally on branch sandbox/favored-v1-group, starting from bd2b1fd with the prior Legal Center work uncommitted. The implementation commit is 2eb1d9f. The ending validation commit adds this report and the shared-charge V1 regression fixture.

## Implemented

- The ten agreements were updated and loaded as private Pass 2 drafts. Effective publication requires an owner-approved clean version and a versioned operating entity. Historical agreement and acceptance evidence retain their entity reference.
- Controlled pilot service eligibility is independently reviewed against the service, add-ons, jurisdiction, venue, identity and license, registration or exemption scope. New covered booking, quote, payment initiation, group change and manual entry paths apply the database guards. Existing agreements retain prior policy versions.
- New pilot individual and group snapshots freeze cancellation terms and deadlines. Individual refund obligations and group original-payer jobs separate service principal, fee and forfeiture. Independent finance and provider confirmation remain part of execution.
- Individual reliability reports use a 48-hour challenge opportunity and reviewed confirmation. Customer-studio blocks apply to new individual requests. Arrival check-in is manual, with disclosed late assessments, challenge, waiver and professional-delay evidence. Collection stays disabled.
- The first timely compatible individual reschedule can use the existing reservation locks. Later requests retain their original appointment pending agreement. Opted-in same-stylist recovery uses the existing outbox and rechecks eligibility at dispatch.
- Completion records distinguish provider-verified, cash, external and outstanding balances. Customer confirmation and worker finalization can advance the approved pilot reward qualification. The one-time entitlement and treasury accounting are reused.
- HQ adds service and entity governance, tax records, legal holds, privacy deletion intake, no-show review and typed disputes with response targets and appeals. Service credential reminders use 30-, 14- and seven-day windows.
- Notification dispatch honors the pause in the shared dispatcher, including booking-triggered wakeups. Browser tests used local Mailpit for authentication and a paused provider dispatcher.

## Migrations and rollback

Apply in timestamp order.

1. 20261229160000_legal_center.sql establishes the Pass 1 legal ledger and role model.
2. 20261229170000_favored_operational_policies.sql adds versioned entity configuration, controlled service enrollment, booking and group policy evidence, finance obligations, privacy controls, arrival and reliability records, completion and rescheduling.
3. 20261229171500_favored_slot_recovery.sql adds opt-in recovery and outbox eligibility and updates reward qualification when trust cases change.
4. 20261229173000_favored_operational_reviews.sql adds structured dispute details and credential reminders.

Pause workers and preserve open cases, signed events, approval records, original payment routes and private objects before any rollback. Prefer an application rollback against the additive schema after checking compatibility. Hosted restore must preserve managed ownership/grants, Auth configuration and Storage object bytes. Schema-only local restore was sufficient to isolate mocked payments and is not a hosted recovery drill.

## Verification

| Check | Result |
| --- | --- |
| Next.js build, typecheck, changed-file ESLint and Git whitespace checks | Passed locally. |
| Unit tests | 57 passed. |
| Foundation, booking and payment simulation database suites | 12, 14 and 5 passed on the existing local database. |
| Stripe sandbox database suite | 14 passed in an isolated local schema with synthetic provider responses and signed-event fixtures. The initial shared database run hit unrelated treasury fixture data. |
| Trust, group, group payments and group policy database suites | 6, 9, 24 and 7 passed. |
| Phase 5 operational database smoke | Passed after fixing the retention query. The local database did not contain the managed Storage tables for verifying hosted object storage. |
| Legal and Pass 2 targeted database suites | Passed. Covered approval and entity linkage, role scope, frozen deadlines, integer fee limits, charge obligations, idempotency, first reschedule, original-payer group allocation, review and challenge, no-show restriction, studio block, credential reminders, cash completion, loyalty pause and deletion request. |
| Responsive browser and accessibility | 19 passed, 3 skipped, 0 failed in the final isolated browser run. The skips were hosted-style sandbox payment UI, actual Stripe test Checkout, and local reward preview. Reviewed the Legal Center and HQ at 1440, 768 and 390 px. |

The nine database steps were exercised individually because the initial combined run stopped at the shared treasury fixture mismatch. Temporary booking and payment fixtures were rolled back or removed. The full mandatory scenario matrix has remaining gaps. The actual connected Stripe browser flow, sandbox quote payment UI and local reward preview tests require their configured environments. Hosted staging, commercial Stripe behavior, provider-side notification delivery and production controls remain unverified. No provider payments or refunds were initiated by this pass.

## Remaining launch gates

- Exact Nyoni legal entity and contacts, registration, DBA, Iowa and Minnesota tax and license determinations, insurance, terms review, and publication authorization.
- Commercial Stripe authorization and funding/risk responsibilities, particularly later late-fee collection, refunds with merchant shortfalls, and future reward settlement.
- Individual guardian intake, group participant replacement and reliability, more complete professional incident escalation and restoration QA, account deletion execution, retention across all record categories and actual hosted backups.
- Further verification of partial-refund exceptions and handling, approved price-changing amendments, and every endpoint in the mandatory group, dispute, notification and completion matrices.
- Authorized hosted staging infrastructure, MFA, scoped workers, private object-storage recovery, provider event isolation and final release authorization.

See [approved decisions](APPROVED_POLICY_DECISION_MATRIX.md), [enforcement status](LEGAL_ENFORCEMENT_MATRIX.md), [publication requirements](LEGAL_FINALIZATION_REVIEW.md), [Stripe dependencies](STRIPE_COMMERCIAL_DEPENDENCIES.md) and [launch checklist](FAVORED_V1_LAUNCH_READINESS.md).

## Recommended next action

Resolve the recorded entity and scoped Iowa/Minnesota provider roster, close the remaining local product and test gaps, then authorize the isolated hosted staging review. Keep publication and commercial activation separate from that review.

## Feature status

Live payments, automatic late-fee collection, loyalty redemption and public professional self-onboarding were not activated. No new services were purchased. Production infrastructure, production Supabase and Stripe connected-account settings were outside this pass. The local Legal Center has zero effective agreements, zero configured operating entities, zero enrolled pilot studios and ten private Pass 2 drafts.

## Changed files

The implementation includes the uncommitted Pass 1 legal groundwork from the starting worktree. The following list is from the implementation commit. This report and the additional synthetic shared-charge test are its validation follow-up.

<details>
<summary>Implementation paths</summary>

- `.env.example`
- `docs/launch-readiness/13_V1_LAUNCH_CHECKLIST.md`
- `docs/legal/APPROVED_POLICY_DECISION_MATRIX.md`
- `docs/legal/FAVORED_V1_LAUNCH_READINESS.md`
- `docs/legal/INCIDENT_RESPONSE.md`
- `docs/legal/LEGAL_ENFORCEMENT_MATRIX.md`
- `docs/legal/LEGAL_FINALIZATION_REVIEW.md`
- `docs/legal/LEGAL_FRAMEWORK_V1.md`
- `docs/legal/OWNER_DECISIONS.md`
- `docs/legal/REGULATORY_SOURCES.md`
- `docs/legal/STATE_ELIGIBILITY_MATRIX.md`
- `docs/legal/STRIPE_COMMERCIAL_DEPENDENCIES.md`
- `docs/legal/drafts/community-standards.v1.md`
- `docs/legal/drafts/customer-protection.v1.md`
- `docs/legal/drafts/customer-terms.v1.md`
- `docs/legal/drafts/electronic-communications-content.v1.md`
- `docs/legal/drafts/group-guardian-terms.v1.md`
- `docs/legal/drafts/independent-stylist-agreement.v1.md`
- `docs/legal/drafts/loyalty-rewards.v1.md`
- `docs/legal/drafts/payment-cancellation-refunds.v1.md`
- `docs/legal/drafts/privacy-cookies.v1.md`
- `docs/legal/drafts/stylist-protection.v1.md`
- `scripts/test-favored-pass2-db.mjs`
- `scripts/test-legal-db.mjs`
- `scripts/trust-staff.mjs`
- `src/app/account/page.tsx`
- `src/app/admin/governance/page.tsx`
- `src/app/admin/legal/actions.ts`
- `src/app/admin/legal/evidence/[account]/route.ts`
- `src/app/admin/legal/forms.tsx`
- `src/app/admin/legal/page.tsx`
- `src/app/admin/page.tsx`
- `src/app/auth/actions.ts`
- `src/app/booking-actions.ts`
- `src/app/group-actions.ts`
- `src/app/group-payment-actions.ts`
- `src/app/legal/[slug]/[version]/download/route.ts`
- `src/app/legal/[slug]/[version]/page.tsx`
- `src/app/legal/page.tsx`
- `src/app/legal/requirements/route.ts`
- `src/app/operational-actions.ts`
- `src/app/pro/actions.ts`
- `src/app/pro/policy-actions.ts`
- `src/app/stripe-sandbox-actions.ts`
- `src/components/auth-form.tsx`
- `src/components/aveeya/BookingWizard.tsx`
- `src/components/aveeya/CustomerPage.tsx`
- `src/components/aveeya/Footer.tsx`
- `src/components/booking-detail.tsx`
- `src/components/booking-forms.tsx`
- `src/components/group-dashboard.tsx`
- `src/components/group-forms.tsx`
- `src/components/group-payment-panel.tsx`
- `src/components/legal-consent.tsx`
- `src/components/operational-appointment.tsx`
- `src/components/operational-forms.tsx`
- `src/components/pro-forms.tsx`
- `src/components/sandbox-checkout-form.tsx`
- `src/components/setup-controls.tsx`
- `src/components/stylist-policy-editor.tsx`
- `src/components/stylist-setup-form.tsx`
- `src/components/trust-panels.tsx`
- `src/lib/database.types.ts`
- `src/lib/legal-server.ts`
- `src/lib/legal.ts`
- `src/lib/notification-dispatch.ts`
- `src/lib/notification-message.ts`
- `src/lib/operational-disputes.ts`
- `src/lib/stripe-sandbox/worker.ts`
- `src/lib/stylist-policy.ts`
- `supabase/migrations/20261229160000_legal_center.sql`
- `supabase/migrations/20261229170000_favored_operational_policies.sql`
- `supabase/migrations/20261229171500_favored_slot_recovery.sql`
- `supabase/migrations/20261229173000_favored_operational_reviews.sql`
- `tests/e2e/auth.ts`
- `tests/e2e/legal.spec.ts`
- `tests/e2e/stylist-setup.spec.ts`

</details>
