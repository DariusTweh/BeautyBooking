# Phase 5 staging and acceptance

## Environment configuration

| Scope | Application | Database and providers |
| --- | --- | --- |
| Local | Next.js on HTTP loopback with `F1_DEPLOYMENT_ENV=local` | Native Supabase and Mailpit on loopback, independently scoped Stripe test credentials when needed |
| Hosted staging | Protected Vercel Preview with `F1_DEPLOYMENT_ENV=staging` and canonical HTTPS `NEXT_PUBLIC_APP_ORIGIN` | Dedicated Supabase project or branch, isolated Auth and private storage, Stripe test and Resend staging destinations |
| Production | Existing public release | Existing hosted Supabase `yexvdwjftmwnykexmgda`. Live payment and redemption remain gated. |

The named Supabase project is the backend documented for the [live workspace release](../favored/professional-workflow-release.md). The Phase 5 configuration rejects it as the staging database. Hosted migration history was inspected without applying Phase 5 migrations. The existing Vercel project `beauty-booking-staging` has Preview protection enabled and also carries the production alias. No Phase 5 Preview URL has been issued.

## Hosted setup once a distinct Supabase target is authorized

1. Keep the isolated database empty of production records. Before applying migrations, confirm the Supabase project reference against the Preview environment and inspect its migration history. Apply the branch migrations in order and inspect extension, RLS, private storage, and worker grants. Seed synthetic records only. Configure the Supabase Auth site origin and the exact Preview callback URL. Keep Auth's built-in restricted sender or use a separate test mail transport that enforces the same inbox restriction at the transport. Supabase Auth handles its own email, separately from the app outbox.
2. Scope credentials to the intended staging branch in Vercel. Set `FAVORED_STAGING_SUPABASE_REF`, the matching `NEXT_PUBLIC_SUPABASE_URL`, the project's publishable key and any separately scoped server key. Configure the notification and sandbox URLs with their dedicated `beauty_notification_worker` and `beauty_sandbox_worker` logins. Use the matching project reference in the session-pooler username, port 5432, and the provider CA with certificate verification. Keep renewal and login passwords in the hosting secret store. Leave SMS, live payments and reward redemption disabled.
3. Configure an approved synthetic stylist and appointment data. Match the sandbox merchant in the database to `STRIPE_SANDBOX_DIRECT_ACCOUNT` and the approved business UUID to `STRIPE_SANDBOX_DIRECT_BUSINESS`. The sandbox flags require test-mode credentials, a canonical origin, and a separate Connect signing secret. Verify the existing merchant association, Stripe-managed fee and loss responsibilities and capabilities before using Checkout. Use the existing verified test merchant where appropriate. Keep self-onboarding disabled on Preview.
4. Register sandbox-only Stripe platform and Connect webhook destinations and a staging Resend destination using their distinct signing secrets. Keep the Preview protected. Route provider requests to the signed receiver paths through a scoped ingress, or use Vercel's credential-based automation access with an isolated staging-only Vercel project before sharing its bypass credential with providers. The bypass on a shared Vercel project applies to other deployments too. Keep worker access separately authenticated with `F1_CRON_SECRET` or `STRIPE_WORKER_CRON_SECRET`. Use the existing worker entry points in a separately scoped staging scheduler.
5. Set `FAVORED_STAGING_NOTIFICATION_INBOX` to the owner-approved inbox. Without it the outbox worker leaves staging jobs queued. When configured, it dispatches only email addressed to that inbox and labels the message as a staging test. Verify real receipt and match the signed provider event to its outbox row.

[Supabase billing and free project limits](https://supabase.com/docs/guides/platform/billing-on-supabase) · [Vercel Preview protection and provider access](https://vercel.com/docs/deployment-protection/automated-agent-access)

## Acceptance evidence

| Check | State |
| --- | --- |
| Production baseline | Home and sign-in returned HTTP 200. Hosted migration history is reachable. |
| Fresh local migrations | 61 of 61 recorded through the Phase 5A checkpoint. |
| Local payment and notification guards | Unit tests verified test-only credentials, separate Preview configuration, origin matching and rejection of mismatched database references. The database regression verified suppression of a current claim, preservation of a newer claim, and the restricted worker grant. |
| Local schema | Consolidated database suite passed 83 tests plus operational checks. The native stack used for the first run has Storage disabled. Group photo isolation is checked through the app's private PostgreSQL-backed path. |
| Hosted acceptance | Protected URL, isolated hosted schema, Auth callbacks, managed private storage, provider delivery, scheduled jobs and payment evidence are pending. |

The production and live-payment go/no-go stays closed until the distinct staging environment passes the hosted checks and the owner authorizes release.

## Owner handoff for the independent pass

1. Create an isolated Supabase project with no production data. Share the project reference, region, and the protected Preview domain. Put the publishable key and any required server-only credential in the Preview environment. Keep the existing project `yexvdwjftmwnykexmgda` out of the staging configuration and leave the production environment untouched.
2. Set `F1_DEPLOYMENT_ENV=staging`, `FAVORED_STAGING_SUPABASE_REF`, `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `NEXT_PUBLIC_APP_ORIGIN`, and `STRIPE_SANDBOX_APP_ORIGIN` to the isolated project and the canonical Preview HTTPS origin. Apply the checked-in migrations to the isolated project once its connection and migration history are verified. Configure distinct strong login passwords for the migration-created worker roles and use the dedicated `F1_NOTIFICATION_DATABASE_URL` and `STRIPE_SANDBOX_DATABASE_URL` session-pooler users. Supply `F1_NOTIFICATION_DATABASE_CA` and `STRIPE_SANDBOX_DATABASE_CA` if the system trust store does not cover the provider certificate. Use `SUPABASE_SERVICE_ROLE_KEY` only for the server features that require it.
3. Set Supabase Auth Site URL to the same Preview origin and allow that exact origin’s `/auth/confirm` redirect. Install the repository confirmation template from `supabase/templates/confirmation.html`. Confirm a new synthetic customer and stylist through their controlled email. Verify that the migrations created the private `booking-attachments` bucket with its 2 MB JPEG/PNG limit and participant read policy. Exercise authorized reads and deny anonymous reads and unrelated customer reads. Group reference photos use the existing private application path.
4. Finish identity and payout verification for the fresh Stripe **sandbox** merchant. Share its account ID and the approved synthetic Favored business UUID. Confirm Full Dashboard, active card and payout capabilities, and Stripe-managed fees and losses. Configure the matching `STRIPE_SANDBOX_DIRECT_ACCOUNT`, `STRIPE_SANDBOX_DIRECT_BUSINESS`, `STRIPE_SANDBOX_PLATFORM_ACCOUNT`, test key, and distinct platform and Connect signing secrets. Keep collection suspended until hosted checks are ready.
5. Configure the endpoints below on the protected staging origin. Add the existing Resend sender and server-only `RESEND_API_KEY`, `EMAIL_FROM`, `EMAIL_REPLY_TO` if used, and `RESEND_WEBHOOK_SECRET`. Set `FAVORED_STAGING_NOTIFICATION_INBOX` to the approved synthetic recipient. Keep `FAVORED_NOTIFICATION_DISPATCH_PAUSED=true` until the scheduler and inbox are confirmed. The worker discovers unopened group obligations when it runs, so schedule it at least every five minutes during the pilot.
6. Leave `LIVE_PAYMENTS_ENABLED`, `FAVORED_REWARDS_LIVE`, `FAVORED_REWARD_CHECKOUT_PREVIEW`, `SMS_NOTIFICATIONS_ENABLED`, and Stripe merchant self-onboarding false. Verify the Stripe reward settlement route and approve its refund/dispute rules before authorizing even a sandbox supplement. Start hosted acceptance after the project, merchant, and provider ingress are ready.

| Provider or scheduler | POST path | App credential |
| --- | --- | --- |
| Stripe sandbox platform events | `/api/stripe-sandbox/webhook` | `Stripe-Signature` using `STRIPE_SANDBOX_WEBHOOK_SECRET` |
| Stripe sandbox Connect events | `/api/stripe-sandbox/connect-webhook` | `Stripe-Signature` using `STRIPE_SANDBOX_CONNECT_WEBHOOK_SECRET` |
| Resend staging receipts | `/api/internal/notifications/resend-webhook` | Resend signing headers using `RESEND_WEBHOOK_SECRET` |
| Email outbox scheduler | `/api/internal/notifications/dispatch` | `x-notification-authorization: Bearer <F1_CRON_SECRET>` |
| Stripe sandbox scheduler | `/api/internal/stripe-sandbox/worker` | `x-stripe-worker-authorization: Bearer <STRIPE_WORKER_CRON_SECRET>` |

Keep deployment protection enabled. Use scoped provider ingress or staging-only automation access. Confirm unsigned provider requests and invalid scheduler credentials fail, then verify matching signed events, no delivery outside the staging inbox, a replaced invitation, a payment reminder before Checkout exists, and a cancelled or rescheduled reminder. Before considering a new sandbox card attempt, inventory earlier successful receipts and exercise only gaps that require the fresh merchant or isolated deployment.
