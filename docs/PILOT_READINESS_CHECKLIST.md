# Invitation-only Iowa/Minnesota pilot readiness checklist

Status: **Not enabled. Review and owner signoff required.**

This checklist is for a controlled staging/pilot gate only. It does not authorize live-money activation, live payouts, marketplace discovery or production deployment.

## Environment and access

- [ ] Confirm `beauty-booking-staging` is the only pilot target and that Supabase project `yexvdwjftmwnykexmgda` is isolated from Nyoni Studios operations.
- [ ] Rotate legacy Supabase API keys and revoke the Vercel automation-bypass secret.
- [ ] Verify Auth redirect allow-list contains only approved staging origins; test sign-in, confirmation and sign-out redirects.
- [ ] Configure encrypted server-only variables; confirm no service-role, Stripe secret, Resend or Redis token is in `NEXT_PUBLIC_*`.
- [ ] Keep `LIVE_PAYMENTS_ENABLED=false`, `MARKETPLACE_DISCOVERY_ENABLED=false`, `STRIPE_SANDBOX_ENABLED=false` and `SMS_ENABLED=false`.

## Pilot gates

- [ ] Approve the invitation roster and support owner for Iowa and Minnesota.
- [ ] Set `F2_PILOT_ENABLED=true` only after this checklist is approved.
- [ ] Set `F2_PILOT_INVITE_ONLY=true`, `F2_PILOT_REGIONS=IA,MN` and a conservative `F2_PILOT_BOOKING_CAP`.
- [ ] Confirm the cap is measured against recent bookings and that a wrong-region or non-invited request fails closed.
- [ ] Test `F2_PAYMENT_COLLECTION_SUSPENDED=true` as the emergency kill switch before inviting users; return it to the approved value only after the drill.
- [ ] Define the rollback trigger, operator and communication path before the first invitation.

## Notifications and monitoring

- [ ] Verify Resend domain, sender, API key, webhook secret and notification DB URL.
- [ ] Add GitHub Actions `NOTIFICATION_DISPATCH_URL` and `F2_CRON_SECRET`; manually run the worker and confirm one delivery, one retry and one duplicate suppression.
- [ ] Send provider test events for delivered, bounced, complained and failed messages; confirm outbox state, alert and audit entries.
- [ ] Configure Upstash Redis and verify the limiter from two concurrent instances.
- [ ] Configure error-ingest and alert routing; confirm an alert can be acknowledged and resolved by support.
- [ ] Keep SMS disabled until consent, STOP handling, sender identity and legal copy are approved.

## Financial safety

- [ ] Keep all Stripe activity in sandbox/test mode. No real customer funds or payouts.
- [ ] Run the human finance workflow for a refund, transfer reversal, post-payout deficit, dispute, chargeback and payout return.
- [ ] Verify finance review approval is required before queueing, exact cents reconcile, duplicate execution is idempotent and failures remain visible.
- [ ] Confirm no worker advances pending or unsettled funds and no AI or automated rule makes a contested final decision.
- [ ] Test payment suspension and rollback without silently cancelling paid guests or changing accepted prices.

## User acceptance and mobile

- [ ] Customer: invitation, sign-in, booking, quote acceptance, group privacy, cancellation, reschedule and payment-status messaging.
- [ ] Stylist: onboarding/readiness, calendar capacity, group quote review, completion, refund/review queue and payout restriction explanations.
- [ ] Accessibility: keyboard focus, skip link, labels, contrast, errors, loading states and screen-reader announcements.
- [ ] Real iPhone Safari and Android Chrome: 320–430 px widths, slow network, back/forward navigation, upload failure and offline/retry messaging.
- [ ] Record device/browser/version, issue severity, screenshots and owner for every UAT finding.

## Data protection and recovery

- [ ] Confirm `booking-attachments` is private, PNG/JPEG-only, 2 MB maximum and participant-scoped.
- [ ] Run an attachment expiry purge and verify object deletion plus metadata deletion; verify a retained object cannot be read by an unrelated guest.
- [ ] Perform a hosted backup/restore drill and record RTO/RPO, backup owner and last successful restore.
- [ ] Confirm audit logs cover pilot enrollment, notification delivery, finance decisions, payment suspension and rollback.

## Support and launch/rollback

- [ ] Publish support hours, escalation contacts, response targets and a human finance reviewer roster.
- [ ] Prepare templates for booking failure, unpaid guest place, refund pending, dispute, payout restriction and account verification.
- [ ] Monitor booking volume, failed notifications, payment failures, refunds, disputes, payout returns, rate-limit rejects and error alerts daily.
- [ ] Suspend invitations and set `F2_PAYMENT_COLLECTION_SUSPENDED=true` if reconciliation, provider integrity, security or support thresholds fail.
- [ ] Preserve database and audit evidence before rollback; document whether rollback is code-only, feature-flag-only or requires a reviewed migration.
- [ ] Obtain owner signoff for pilot start and a separate signoff before any live-money activation. Neither signoff is present in F2.
