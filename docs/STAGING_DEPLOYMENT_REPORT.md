# Pass F1 staging deployment report

Date: 2026-12-23

Status: **prepared, not deployed**

The separation plan follows [Supabase Branching](https://supabase.com/docs/guides/deployment/branching) and [Vercel environment variables](https://vercel.com/docs/environment-variables). Vercel Preview deployments are protected separately from Production, and Supabase branches/projects receive separate credentials.

## Vercel

- Confirmed access to the existing Hobby team `nyoni-desgin-agency`.
- Created a separate project named `beauty-booking-staging` (project ID `prj_MA2iS5XmENwiwv1aXgo42YwGe4cR`). It has no deployment, domain, or payment credentials.
- Vercel created the project with SSO deployment protection enabled. This is the intended staging access boundary.
- The connected Vercel identity could not create project environment variables (`403 forbidden`). No secrets or public Supabase values were entered. The CLI is not installed in this workspace, so the project is intentionally left undeployed for owner completion.

Required owner action in the Vercel dashboard or an authorized CLI session:

1. Set Preview-only values: `F1_DEPLOYMENT_ENV=staging`, `LIVE_PAYMENTS_ENABLED=false`, `MARKETPLACE_DISCOVERY_ENABLED=false`, `STRIPE_SANDBOX_ENABLED=false`, and a real `NEXT_PUBLIC_APP_ORIGIN` after the first preview URL exists.
2. Add only the dedicated staging Supabase URL and publishable key as public variables. Add `F1_NOTIFICATION_DATABASE_URL`, `F1_CRON_SECRET`, `RESEND_API_KEY`, `EMAIL_FROM`, and other provider credentials as encrypted server-only variables. Never add a service-role key to `NEXT_PUBLIC_*`.
3. The current Vercel Hobby staging project uses a daily notification cron because Hobby does not permit a five-minute schedule. Production must move this worker to an approved scheduler (or a plan that supports the required cadence).
4. Connect the repository branch used for staging, deploy a Preview deployment, and keep Production deployment disabled until the launch checklist is approved.

## Supabase

The local native stack `beauty-booking-local` was started and the Pass F1 migrations were applied with `supabase db push`; this preserved local accounts, fixtures and Stripe sandbox rows. After owner confirmation, hosted project `yexvdwjftmwnykexmgda` was linked and all 16 repository migrations were applied successfully. Hosted migration history now matches local. Supabase names this project `nyonisupport@gmail.com's Project`; keep it isolated from Nyoni Studios production operations.

Required owner action:

1. Keep `yexvdwjftmwnykexmgda` dedicated to this beauty staging deployment. Do not reuse it for Nyoni Studios production operations.
2. Prefer a persistent Supabase staging branch/project with separate Auth, Storage and database credentials. Apply the checked-in migrations through CI or `supabase db push` after reviewing the diff.
3. Set the staging project's Auth redirect URLs to the Vercel Preview origin and keep production redirect URLs separate.
4. Create a private `booking-attachments` Storage bucket (2 MB limit, PNG/JPEG allow-list) and schedule the retention purge function. The migration creates the local bucket and metadata path; hosted Storage policy verification remains required.

## Environment separation

| Environment | Database/Auth | Stripe | Discovery | Payment collection |
| --- | --- | --- | --- | --- |
| Local | `beauty-booking-local` | existing local sandbox only | disabled | disabled by default |
| Staging Preview | dedicated hosted staging project | disabled until a separately approved sandbox test configuration exists | disabled | disabled |
| Production | not configured in F1 | no key or account connected | disabled | disabled |

The application now fails closed if `LIVE_PAYMENTS_ENABLED=true`, `MARKETPLACE_DISCOVERY_ENABLED=true`, or a hosted deployment uses a non-HTTPS origin. The committed `.env.example` contains placeholders only. Any previously exposed test credentials must be rotated outside this repository before a hosted deployment.
