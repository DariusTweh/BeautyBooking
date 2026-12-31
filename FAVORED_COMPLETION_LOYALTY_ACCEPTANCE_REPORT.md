# Favored completion and loyalty acceptance report

## Release

| Item | Result |
| --- | --- |
| Starting commit | `53a2ff010a81edb21319fd7a398e37b79ab79104` |
| Final commit | `18c00957db22ebd74c375a5d5eaa843c5187fce2` |
| Application change | `20261231010000_completion_loyalty_acceptance.sql` plus Favored completion and rewards copy |
| Hosted baseline | [beauty-booking-staging-beta.vercel.app](https://beauty-booking-staging-beta.vercel.app) |
| Vercel deployment | `dpl_Dv2KjX7mYEh4cop3SQUu4DkLM4X2` · `READY` · production |
| Hosted database | Supabase project `yexvdwjftmwnykexmgda` |
| Demo Test merchant | `acct_1UsRAIPVE00Wpbwl` |

## Reused infrastructure

This pass keeps the existing `booking_engine.v1_completion` record, booking status transition, invoice projection, signed Stripe event inbox, direct Checkout, external payment records, payment state function, notification outbox, `platform_ops.welcome_reward_progress`, `platform_ops.welcome_rewards`, treasury earmarks and HQ reporting. The local reward redemption tables remain an isolated fixture and are not exposed to customers or Stripe workers.

## Implemented changes

- Service performance is now recorded on the completion record with an immutable timestamp and a durable completion-summary notification key.
- Completion finalization requires service performance, a settled invoice, no unresolved dispute and either customer confirmation or the approved 48-hour response window. The finalizer remains idempotent and records whether confirmation was customer-driven or automatic.
- Completion reads expose the lifecycle state: appointment confirmed, service performed, financially settled, customer confirmation pending, completion finalized, completion disputed or loyalty qualified.
- Qualification evidence stores the deposit charge reference, service-performance timestamp, qualification timestamp and invalidation reason while preserving the existing one-row-per-appointment source of truth.
- Qualification keeps legacy appointments on their prior path and restricts new V1 credits to a captured Favored deposit and booking fee, performed and finalized service, settled invoice, no full deposit refund, no charge dispute, no financial hold and no unresolved relevant case. Group, manual and entirely off-platform appointments do not have the required direct route.
- Reward progress remains one-time at five qualifying appointments. The sixth appointment cannot create another entitlement. Customer copy explains that cash and supported external balance payments still qualify.
- Reward redemption remains disabled until a settlement mechanism receives owner approval and actual provider verification.

## Verification

| Scenario | Classification | Evidence |
| --- | --- | --- |
| Existing electronic, cash-only and mixed invoice settlement | Actual hosted browser and provider verified in the prior invoice acceptance report | Existing report remains authoritative; not unnecessarily repeated |
| Service-performed completion gate | Local integration verified | `scripts/test-favored-pass2-db.mjs` exercises the completion transition, invoice settlement, customer confirmation and qualification gate |
| Customer confirmation and summary state | Local integration verified | Completion read now returns lifecycle state and service-performance evidence; summary notification is idempotent |
| 48-hour automatic completion | Local integration verified | `booking_engine.finalize_due_v1_completions()` is worker-only, clock-gated and idempotent |
| Outstanding balance exclusion | Local integration verified | Finalization and qualification require `provider_verified`, `cash` or `external` paid state |
| Dispute exclusion and reevaluation | Local integration verified | Existing dispute tests plus durable `invalidation_reason` evidence |
| Five-appointment progression and one entitlement | Local integration verified | Existing reward regression covers five credits and no duplicate welcome reward |
| Sixth appointment | Local integration verified | One customer-primary-key entitlement prevents another welcome reward |
| Cancelled, no-show, group, manual and off-platform exclusions | Implemented but untested in a new hosted browser pass | Authoritative route, status and completion predicates fail closed |
| Concurrent redemption and abandoned Checkout | Blocked | Customer-facing redemption remains disabled because provider supplemental funding is not approved |
| Stripe supplemental funding | Blocked | No owner-approved, provider-confirmed platform-funded transfer was enabled in the existing direct-charge configuration |
| Rewarded customer payment | Blocked | Must not be advertised or collected before the funding mechanism is approved and verified |
| Reward refund and restoration | Local integration verified for the existing fixture ledger | Actual provider reward settlement was not performed |
| Previous `$32.99` electronic refund | Blocked | Prior report recorded merchant card balance `$0` and no Stripe refund reference; no balance manipulation was performed |
| Responsive customer/professional completion views | Implemented; prior Favored responsive review retained | Satoshi/Favored components reused; new copy is additive |

## Settlement feasibility and owner decision

The existing architecture uses direct charges on the professional connected account with Stripe collecting processing fees. This pass does not change controller settings, payout configuration, merchant enrollment or fee routing.

Candidate A preserves the `$2.99` application fee on a rewarded `$47.99` charge and requires a separate `$5.00` Favored supplement. Candidate B waives the application fee and requires a `$2.01` supplement. Both preserve `$50.00` of professional deposit principal before ordinary processing fees only if the supplemental transfer is provider-supported and successfully funded. Neither candidate is activated. Owner approval and a provider-confirmed sandbox transfer with charge, fee, transfer, balance-transaction and connected-account evidence are required before redemption can be enabled.

## Remaining blockers

1. Obtain owner approval for Candidate A or Candidate B.
2. Confirm the existing connected-account controller and transfer capabilities with Stripe for the Demo Test account.
3. Provide legitimate platform funding and complete an isolated sandbox supplemental transfer.
4. Capture provider evidence for customer charge, application fee, processing fee, transfer, merchant balance transaction and net principal.
5. Run hosted synthetic appointments through service performed, customer confirmation, 48-hour controlled completion, reward qualification and authorized refund/reversal scenarios.

## Reproduction

Run `npm test`, `npm run typecheck`, `npm run build`, and the changed-file ESLint check. With local Supabase running, run `npm run test:db` and `node scripts/test-favored-pass2-db.mjs`. Inspect `public.favored_v1_completion(booking_id,'read')` for lifecycle state and `platform_ops.welcome_reward_progress` for deposit reference, qualification timestamp and invalidation reason. Do not call fixture reward reservation functions from hosted customer code.
