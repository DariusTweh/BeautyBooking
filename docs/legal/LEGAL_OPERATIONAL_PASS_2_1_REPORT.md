# Favored legal and operational Pass 2.1

**Release decision:** Continue local and isolated staging preparation. The full Pass 2.1 definition of done and paid pilot release gates remain open. January 3, 2027 remains conditional. See the [launch blocker register](PASS_2_1_LAUNCH_BLOCKERS.md) for responsibility, closing evidence and affected scope.

## Checkout and commits

- Branch: `sandbox/favored-v1-group`
- Worktree: `.local/favored-v1-pass3`
- Starting checkpoint: `94893a9`
- Ending implementation commit: `79b3f12`. The following documentation commit records launch evidence and the handoff. No remote push or deployment was made.

## Implementation by workstream

| Workstream | Implemented and verified locally | Remaining |
| --- | --- | --- |
| A. Financial integrity | Finance can authorize frozen individual cancellation obligations using an independent case. The worker verifies the original accepted payment, payer context, merchant, charge and original application fee. Prior confirmed principal reduces the amount due. One authorization is bound to one provider refund. Provider and fee records must reconcile before the case shows refunded. A merchant shortfall leaves the obligation outstanding. Two group cancellations sharing one payer and capture preserve separate deadlines, forfeiture and original fee allocations. | A remaining fee after prior partial refunds is routed to finance review. Complete case-specific fee adjustments, voluntary recovery refunds, full price-changing amendment reconciliation and actual merchant evidence. Shared-charge cases use fixture allocations and provider mocks. |
| B. Booking lifecycle | Adults can send a request for a minor at an enrolled studio. Intake stores first name or an appointment identifier, age band and authority timestamp. The signed-in guardian and assigned studio owner have access. Existing request, payment and account ownership remain with the adult. Group quote consent enforces the studio block and uses quote- and place-specific professional approval for restricted adults. Individual restoration uses distinct, finalized qualifying completions after the latest confirmed violation and a 30-day minimum. | Guardian instant booking and productized service-specific age and attendance rules remain outside the implemented request path. Complete replacement lifecycle, confirmed group no-show attribution, professional marketplace restriction review, and the remaining reschedule/completion callback and browser cases. |
| C. Trust, privacy and security | Individual priority cases and missed ordinary-quality professional responses escalate for review using existing cases, audit and outbox. Legal staff need an independent AAL2 session for privacy review, held-media preview and optional preference minimization. Requesters can withdraw during review. Recovery lasts at least 30 days. The hold-aware reference photo preview is read-only and the legacy worker grant for direct Storage metadata removal was revoked. | Group participant case escalation, broader privileged MFA, case-specific hosted acceptance, full account erasure and credential/Storage execution, and the full category retention matrix remain open. The remaining service-eligibility matrix needs scenario-specific evidence. |
| D. Notification and background work | Refund authorization, pending, confirmed, shortfall and review use the existing outbox with stable deduplication and the original case scope. Dispute escalation records a single transition using locked case rows. No customer notifications were dispatched. | Provider delivery and hosted scheduler evidence remain open. Remaining event coverage includes group replacement, reliability communication, appeal, privacy completion and voluntary recovery. |
| E. Regression and sandbox | Stripe and Pass 2.1 SQL test fixtures use a generated empty copy of the loopback schema. No aggregate test depends on preexisting treasury data. Browser exercises covered guardian intake, existing booking, group and HQ access, legal draft isolation and responsive layouts. | Stripe browser cases remain gated by approved configuration. Reward preview stays deferred. The complete requested matrix has additional scenario gaps listed in the blocker register. |
| F. Staging and recovery | Updated Phase 5 configuration, staged provider test instructions and compatible rollback procedure. A second isolated loopback database restored the schema and synthetic data with post-data constraints and scoped grants. | Managed Auth settings, private object bytes, hosted backup retention and recovery timing, and hosted callback/replay acceptance remain unverified. |

## Database migrations

1. `20261230100000_favored_refund_closure.sql` links refund obligations to finance approval, settlement and notifications.
2. `20261230103000_favored_guardian_and_restoration.sql` adds private guardian intake and uses finalized individual completions for restoration.
3. `20261230110000_favored_operational_safeguards.sql` adds bounded dispute escalation, hold-aware retention preview and worker protection.
4. `20261230113000_favored_group_participation_review.sql` adds scoped professional approval and a group consent guard.
5. `20261230120000_favored_privacy_review.sql` adds recovery, AAL2 review, blockers and optional preference minimization.
6. `20261230123000_favored_refund_reference_guard.sql` prevents a second provider reference from binding to the same cancellation refund.

The local Supabase CLI exited 137 when creating a migration. Timestamped files were written directly, applied in transactions to the loopback database and recorded in local migration history. The local verification found all six migrations, ten private Pass 2 legal drafts, no effective agreements and no operating entity. Browser legal publication fixtures were synthetic and removed on teardown.

## Verification

| Command | Result |
| --- | --- |
| `npm test` | 57 passed, 0 failed and 0 skipped. |
| `npm run test:db` | 91 TAP checks passed across eight suites, plus the operational smoke and Pass 2.1 transaction assertions. Managed Storage was absent from this local stack. |
| `npm run typecheck` and `npm run build` | Passed. |
| `npx playwright test --output .local/pass21-final` | 20 passed, 3 skipped, 0 failed. After a visual spacing correction, a fresh build reran guardian and legal/HQ browser cases and both passed. |
| `node scripts/run-isolated-favored-db.mjs --rehearse-recovery` | Passed. Restored 5 synthetic accounts, 1 agreement fixture, 1 legal hold, 2 privacy requests, 2 guardian intakes, 1 inline attachment, 3 refund obligations, 2 payment jobs, 65 outbox rows and 7,249 cents of group refund reservations. Verified restricted grants and removed both scratch databases. |
| `git diff --check` | Passed. |

Playwright used loopback Next.js and Mailpit with Stripe sandbox, hosted sandbox, live payments and notification dispatch disabled. Customer guardian and professional appointment screenshots, empty legal governance, and populated HQ were captured and inspected at 1440, 768 and 390 px. Artifacts are under `.local/pass21-final` and `.local/pass21-visual-final` in the worktree.

The initial database run reproduced the shared-ledger treasury assertion of 2,000 cents versus the expected 500. The mock financial and operational SQL fixtures now run in a disposable schema with synthetic seed records. An early browser run exposed a guardian availability check using a public client and an HQ fixture assuming an empty verification queue. Both were corrected and verified. An initial restore attempt could not disable PostgreSQL system triggers under the local migration role. The successful rehearsal instead restored schema definitions, data, then post-data constraints and grants.

## Provider evidence and skipped tests

| Evidence | Result |
| --- | --- |
| SQL | Synthetic refund positions, protection boundaries, role and MFA checks, replay, consent, restoration, and holds. |
| Mock provider and signed synthetic events | Connected charge scope, merchant shortfall, lost-response recovery, original application fee verification, refund and chargeback events, and no duplicate payout or refund behavior in the relevant fixtures. No Stripe requests were made. |
| Hosted-style sandbox payment UI | Skipped. The approved test key, platform account, platform signing secret and scoped sandbox worker connection were unavailable for the local run. |
| Actual Stripe test Checkout | Skipped. In addition to sandbox platform configuration, the verified connected test merchant, its associated synthetic studio, Connect signing secret, and `PASS_B_STRIPE_TEST_ACCOUNT` with a configured test event listener were unavailable. No provider identifiers exist for Pass 2.1. |
| Local reward preview | Skipped by its explicit preview gate. SQL verifies neither customer, service roles nor payment/notification workers can write fixture redemptions or call their reservation procedure. |
| Hosted staging | No authorized isolated project, protected origin or provider configuration was supplied. No hosted infrastructure, production records, provider account, real customer notification or legal publication was created. |

## Changed files

- Migrations are listed above.
- Database regression and recovery: `package.json`, `scripts/run-isolated-favored-db.mjs`, `scripts/test-favored-pass2-db.mjs`, `scripts/test-stripe-sandbox-db.mjs`.
- Server and workflow: `src/app/account/page.tsx`, `src/app/admin/governance/page.tsx`, `src/app/booking-actions.ts`, `src/app/operational-actions.ts`, `src/components/aveeya/BookingWizard.tsx`, `src/components/booking-detail.tsx`, `src/components/booking-entry.tsx`, `src/components/group-dashboard.tsx`, `src/components/trust-panels.tsx`.
- Types and workers: `src/lib/database.types.ts`, `src/lib/notification-dispatch.ts`, `src/lib/notification-message.ts`, `src/lib/stripe-sandbox/store.ts`, `src/lib/stripe-sandbox/worker.ts`.
- Browser: `tests/e2e/booking.spec.ts`, `tests/e2e/favored-hq.spec.ts`.
- Documentation: this report, the blocker register, approved decision and enforcement matrices, launch readiness, [Phase 5 staging](../launch-readiness/14_PHASE_5_STAGING.md) and [booking lifecycle QA](../STAGING_BOOKING_LIFECYCLE_QA.md).

## Release handoff

Keep live collection, automatic late-fee collection, redemption, SMS, public professional self-onboarding and unauthorized dispatch disabled. Keep all legal drafts private and gate all pilot services on verified eligibility. Engineering and Trust Operations should close the local feature gaps while the owner authorizes an isolated staging project. Finance, privacy operations and the infrastructure lead can then run the targeted acceptance and restore sequence against that project. The registered entity, tax, state eligibility, insurance, Stripe Managed Risk and final publication and production authorization require independent evidence. [Launch blocker register](PASS_2_1_LAUNCH_BLOCKERS.md)
