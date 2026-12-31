# Favored completion and loyalty acceptance report

## Release

| Item | Result |
| --- | --- |
| Starting commit | `18c00957db22ebd74c375a5d5eaa843c5187fce2` |
| Final commit | `e46c89e` |
| Application change | `20261231010000_completion_loyalty_acceptance.sql` plus Favored completion and rewards copy |
| Hosted baseline | [beauty-booking-staging-beta.vercel.app](https://beauty-booking-staging-beta.vercel.app) |
| Vercel deployment | `dpl_Dv2KjX7mYEh4cop3SQUu4DkLM4X2` · `READY` · production |
| Hosted database | Supabase project `yexvdwjftmwnykexmgda` |
| Demo Test merchant | `acct_1UsRAIPVE00Wpbwl` |

## Newly executed acceptance evidence

- `pg_dump` was present at `/opt/homebrew/opt/libpq/bin/pg_dump`; the failure was an omitted PATH entry, not a database defect. With that path restored, the complete `npm run test:db` suite passed: foundation 12, booking 14, payments 5, isolated Stripe worker 14, Favored Pass 2 1, trust 6, group 9, group-pay 24, group-policy 7 and F2 hardening completed successfully.
- The local isolated Favored fixture now verifies the expanded lifecycle read, deposit charge evidence, qualification timestamp and invalidation reason. This is local integration evidence and is not being represented as a hosted browser completion.
- The authoritative platform Stripe balance is sandbox `livemode=false`, USD, available `$0.00`, pending `$641.91`. The Demo Test connected-account balance is sandbox `livemode=false`, USD, available `$0.00`, pending `$512.08`. The connected balance includes the previously verified direct charges and is not available funding.
- Demo Test account inspection returned `type=standard`, controller `type=application`, Full Dashboard, `fees.payer=account`, `losses.payments=stripe`, `charges_enabled=true`, `payouts_enabled=true`, and active `card_payments` and `transfers` capabilities. No controller or merchant settings were changed.
- A non-mutating Candidate B transfer probe (`amount=201`, `currency=usd`, destination `acct_1UsRAIPVE00Wpbwl`) produced a valid Stripe API request in sandbox dry-run mode. No transfer was created. `stripe transfers list --destination acct_1UsRAIPVE00Wpbwl` remains empty.
- The queued `$32.99` refund is still job `d57f657e-955f-4ad8-994e-ac0b5d516812`, charge `ch_3UsVaAPVE00Wpbwl2v2VgkHx`, status `queued`, provider result `null`, and last error `SandboxMerchantRefundUnfunded`. Stripe currently reports merchant available balance `$0.00`, so the worker was not forced to retry.

### Authorized sandbox funding execution

- Before each financial operation, Stripe CLI reported the platform context as `acct_1PPZAoBVjclNS2jy` in sandbox with `livemode=false`.
- The documented synthetic US bank account was used to create and confirm SetupIntent `seti_1UscFcBVjclNS2jyTpvar9eA`. Stripe returned `status=succeeded`, `livemode=false`, inbound flow, and PaymentMethod `pm_1UscFcBVjclNS2jy8sJcgYGu`; no live or real bank details were used.
- The authorized `$25.00` platform top-up was then created as `tu_1UscHCBVjclNS2jyyL497baa` (`amount=2500`, `currency=usd`, `livemode=false`, PaymentMethod `pm_1UscFcBVjclNS2jy8sJcgYGu`). Stripe returned `status=pending`, `balance_transaction=null`, and `expected_availability_date=1798696310` (`2026-12-30 21:51:50 PST`). A follow-up retrieve returned the same pending state and the platform balance remained `$0.00` available. This is an actual provider operation, not a dry run.
- Because the top-up is not available, the approved Candidate B `$2.01` supplemental transfer was **not** executed. No transfer ID or balance transaction exists, and reward redemption remains disabled. The existing `$32.99` merchant refund was also not funded or retried from the platform balance.

### Official sandbox funding findings

Stripe's official sandbox guidance identifies two relevant mechanisms:

1. Successful test card payments simulate charges but do not move real funds. They increase the normal pending balance and settle on the provider's availability schedule; they are not an instant balance top-up.
2. A platform sandbox can use the official Top-ups API with a SetupIntent and an inbound US bank-account PaymentMethod. Stripe documents test routing `110000000` with account `000123456789` for a successful top-up, plus failure fixtures. This pass completed that SetupIntent and created the authorized top-up, but Stripe has not made the funds available yet.

The latest connected-account balance transactions show `available_on=1799193600`, which is **January 5, 2027 at 16:00 PST**. Until that availability time, the `$512.08` connected balance remains pending. The platform's `$641.91` pending balance has the same availability date in the inspected transactions. Stripe's direct-charge refund rules debit the connected account balance and leave card refunds pending when that balance is insufficient. The existing refund worker therefore remains the correct path and must not be funded from Favored's platform balance.

Official references used: [Stripe sandbox testing](https://docs.stripe.com/testing), [platform top-ups with a payment method](https://docs.stripe.com/connect/top-ups-with-payment-method), [Connect charges and refund behavior](https://docs.stripe.com/connect/charges), and [Connect testing](https://docs.stripe.com/connect/testing).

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
| Cancelled, no-show, group, manual and off-platform exclusions | Local integration verified; hosted browser not executed | Authoritative route, status and completion predicates fail closed |
| Concurrent redemption and abandoned Checkout | Blocked | Customer-facing redemption remains disabled because provider supplemental funding is not approved |
| Stripe supplemental funding | Blocked | Candidate B is approved, but the actual `$25` top-up `tu_1UscHCBVjclNS2jyyL497baa` remains pending with no balance transaction; no transfer was created |
| Rewarded customer payment | Blocked | Must not be advertised or collected before the pending top-up settles, the `$2.01` transfer is provider-verified and financial reconciliation passes |
| Reward refund and restoration | Local integration verified for the existing fixture ledger | Actual provider reward settlement was not performed |
| Previous `$32.99` electronic refund | Blocked | Current Stripe balance still has `$0.00` available card funds, job remains queued with no Stripe refund reference |
| Responsive customer/professional completion views | Implemented; prior Favored responsive review retained | Satoshi/Favored components reused; new copy is additive |

## Settlement feasibility and owner decision

The existing architecture uses direct charges on the professional connected account with Stripe collecting processing fees. This pass does not change controller settings, payout configuration, merchant enrollment or fee routing.

Candidate A preserves the `$2.99` application fee on a rewarded `$47.99` charge and requires a separate `$5.00` Favored supplement. Candidate B waives the application fee and requires a `$2.01` supplement. Both preserve `$50.00` of professional deposit principal before ordinary processing fees only if the supplemental transfer is provider-supported and successfully funded. Neither candidate is activated. Owner approval and a provider-confirmed sandbox transfer with charge, fee, transfer, balance-transaction and connected-account evidence are required before redemption can be enabled.

## Hosted completion status and remaining blockers

The three prior invoice appointments remain historical invoice evidence only. They were not marked performed early. A new hosted professional session and a clock-valid appointment whose scheduled service window has elapsed were not available in this stopped pass, so electronic, cash-only, mixed, outstanding-balance and dispute completion scenarios are not claimed as newly hosted browser verification. The controlled local suite is the acceptance evidence for those gates.

1. The owner has approved Candidate B for sandbox testing; the next actionable step is to wait for Stripe top-up `tu_1UscHCBVjclNS2jyyL497baa` to leave `pending` and expose an available platform balance.
2. Platform and connected merchant funds currently remain unavailable. Do not use the platform balance for the existing `$32.99` merchant refund.
3. Once funds are available, execute exactly one idempotent `$2.01` transfer and capture transfer ID, platform balance transaction, connected-account balance transaction and net principal reconciliation before any redemption test.
4. Hosted synthetic completion still requires an authorized professional session and a valid elapsed appointment window. No future appointment was marked performed prematurely.
5. Reward redemption remains disabled.

## Reproduction

Run `PATH="/opt/homebrew/opt/libpq/bin:$PATH" npm run test:db`, `npm test`, `npm run typecheck`, `npm run build`, and changed-file ESLint. Inspect `public.favored_v1_completion(booking_id,'read')` for lifecycle state and `platform_ops.welcome_reward_progress` for deposit reference, qualification timestamp and invalidation reason. Do not call fixture reward reservation functions from hosted customer code.
