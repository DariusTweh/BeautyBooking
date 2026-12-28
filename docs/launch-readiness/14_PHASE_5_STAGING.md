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
