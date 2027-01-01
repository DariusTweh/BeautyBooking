# Favored worker scheduling acceptance

## Scope and result

The repository contains GitHub Actions workflows for the notification and Stripe sandbox workers. Both declare `*/5 * * * *`, request GitHub OIDC tokens for Vercel Trusted Sources, verify the workflow identity, and invoke protected worker endpoints. I preserved this authentication design. No static bypass credential or weaker authentication path was added.

**Unattended scheduling acceptance: FAILED.** The cron declaration is present, but observed GitHub schedule runs have multi-hour gaps. This does not meet the proposed five-minute invocation cadence, ten-minute ordinary job pickup, or the requirement to observe several consecutive scheduled executions over 30 minutes. No fresh Stripe refund or notification delivery was accepted as an unattended scheduled operation during this continuation.

## Observed scheduled invocations

GitHub Actions read-only run history for `DariusTweh/BeautyBooking` showed successful scheduled workflow runs on the current `main` commit `f96c6e9f1b9984866c3f18a8c8a52b5c43a6f319`. Representative adjacent runs in the returned history:

| Worker | Scheduled run | Previous returned run | Gap |
|---|---|---|---|
| Stripe sandbox | `53211845479` at 2027-01-01 22:49:14 UTC, success | `53171767553` at 17:15:53 UTC, success | 5h 33m |
| Notifications | `53178794823` at 2027-01-01 18:13:39 UTC, success | `53124099512` at 10:13:27 UTC, success | 8h |

Other returned scheduled runs also had multi-hour gaps. A successful workflow run establishes invocation success only; it does not by itself prove that a particular job was claimed, a Stripe refund was created, or a provider accepted a notification.

Prior F1–F8 refund acceptance records actual sandbox refunds initiated through protected worker workflow dispatches and signed Stripe reconciliation. The report accurately notes that scheduled workflow executions were observed separately, but it does not provide the required job-to-scheduled-run chain for an unattended refund. Those refunds therefore remain verified under their original acceptance standard, while unattended scheduler acceptance remains failed.

## Notification quota controls

The local and hosted quota pause was verified after Resend returned/was reported to have exhausted its daily allowance. Migration `20270101181000_pause_notifications_on_provider_quota` pauses email claims for 24 hours, does not rewrite existing queued/failed outbox retry timestamps, and leaves provider IDs unset. On a 429, the worker pauses the email channel, marks only the failed in-flight attempt failed, and defers any remaining already-claimed email rows. It continues non-email rows in the same batch. The dispatcher rechecks a pause before each send to cover concurrent worker claims.

Hosted post-migration counts: 428 email rows remain queued or failed with no provider ID; 407 were due at the verification query. A local database regression passed 1/1 and the group payment database regression passed 25/25. No queued message was marked delivered. The email channel is currently blocked by Resend quota.

The actual email cases still blocked are:

1. Participant acceptance or confirmation.
2. Sponsored deposit confirmation.
3. Independent deposit confirmation.
4. Outstanding deposit reminder.
5. Appointment preparation reminder.
6. Rescheduling proposal.
7. Accepted rescheduling confirmation.
8. Participant cancellation confirmation.

Previously verified group invitation and original-payer refund delivery evidence is reused in the group acceptance report. No further email sends should be made until the quota is available.

## Deployment and remaining evidence

The local production build succeeded. The current Vercel baseline remains `dpl_7wtB4G1AD9xDQiNAfZTX9gwiMF6R`. A branch deployment at the unchanged base commit, `dpl_FV5KVSmDWGP4svjjpXGNx5Q9koZu`, and the current implementation deployment `dpl_BeFMgigM8vsiMzoEugMTApuwtQNt` both failed during `/account` static rendering because the build environment lacks the required staging-specific Supabase project pin. The Vercel environment-variable listing endpoint returned 403, and the mapped CLI fallback is not installed. The modified code has not been deployed; staging environment configuration and a successful deployment must be established before hosted application acceptance.

Still outstanding: at least one refund created by an unattended scheduled invocation with the complete job/provider/signed-event timestamps; one controlled notification delivered by an unattended scheduled invocation after quota reset; multiple consecutive scheduled runs; and a 30-minute minimum cadence observation. Do not change the established OIDC protection to make the scheduler pass.
