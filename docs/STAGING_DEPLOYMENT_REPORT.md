# Pass F1/F2 staging deployment report

Date: 2026-12-23

Status: **Preview deployed; F2 hardening applied to hosted Supabase; Production remains disabled**

The separation plan follows [Supabase Branching](https://supabase.com/docs/guides/deployment/branching) and [Vercel environment variables](https://vercel.com/docs/environment-variables). Vercel Preview deployments are protected separately from Production, and Supabase branches/projects receive separate credentials.

## Vercel

- Confirmed access to the existing Hobby team `nyoni-desgin-agency`.
- Created a separate project named `beauty-booking-staging` (project ID `prj_MA2iS5XmENwiwv1aXgo42YwGe4cR`). It has no Production deployment or payment credentials.
- Vercel created the project with SSO deployment protection enabled. This is the intended staging access boundary.
- Preview configuration is present: `F1_DEPLOYMENT_ENV=staging`, the hosted Supabase URL and publishable key, `NEXT_PUBLIC_APP_ORIGIN`, and explicit `false` gates for live payments, marketplace discovery, Stripe sandbox activation and SMS. F2 adds pilot, payment-suspension, distributed-rate-limit, Resend webhook and error-ingest variables; server-only provider credentials remain intentionally unset.
- Stable Preview alias: `https://beauty-booking-staging-preview.vercel.app`. Latest F2 ready Preview deployment: `https://beauty-booking-staging-9a02g5jsx-nyoni-desgin-agency.vercel.app` (protected by Vercel Authentication).

Remaining owner actions:

1. Add only the dedicated staging Supabase URL and publishable key as public variables. Add `F1_NOTIFICATION_DATABASE_URL`, `F1_CRON_SECRET`, `RESEND_API_KEY`, `EMAIL_FROM`, and other provider credentials as encrypted server-only variables. Never add a service-role key to `NEXT_PUBLIC_*`.
2. F2 removes the Vercel Hobby daily cron. The five-minute notification worker is now a GitHub Actions workflow and requires `NOTIFICATION_DISPATCH_URL` and `F2_CRON_SECRET`; production must move it to an approved durable scheduler if GitHub Actions is not acceptable.
3. Keep the Preview alias protected by Vercel Authentication and keep Production deployment disabled until the launch checklist is approved.

## Supabase

The local native stack `beauty-booking-local` was used for the previous migration/test runs; it is not required to be running for the hosted verification. After owner confirmation, hosted project `yexvdwjftmwnykexmgda` was linked and all 19 repository migrations, including the three F2 migrations, were applied successfully. Supabase names this project `nyonisupport@gmail.com's Project`; keep it isolated from Nyoni Studios production operations.

Required owner action:

1. Keep `yexvdwjftmwnykexmgda` dedicated to this beauty staging deployment. Do not reuse it for Nyoni Studios production operations.
2. Prefer a persistent Supabase staging branch/project with separate Auth, Storage and database credentials. Apply the checked-in migrations through CI or `supabase db push` after reviewing the diff.
3. Set the staging project's Auth redirect URLs to the Vercel Preview origin and keep production redirect URLs separate.
4. Hosted inspection verified a private `booking-attachments` Storage bucket (2 MB limit, PNG/JPEG allow-list), RLS and the F2 participant read policy. Schedule the retention purge worker and complete a backup/restore drill before pilot.

F2 hosted checks also verified RLS on finance executions, notification delivery events, operational alerts and trust attachments. The hosted security advisor now reports only the five intentional authenticated security-definer wrappers.

## Environment separation

| Environment | Database/Auth | Stripe | Discovery | Payment collection |
| --- | --- | --- | --- | --- |
| Local | `beauty-booking-local` | existing local sandbox only | disabled | disabled by default |
| Staging Preview | dedicated hosted staging project | disabled until a separately approved sandbox test configuration exists | disabled | disabled |
| Production | not configured in F1 | no key or account connected | disabled | disabled |

The application now fails closed if `LIVE_PAYMENTS_ENABLED=true`, `MARKETPLACE_DISCOVERY_ENABLED=true`, or a hosted deployment uses a non-HTTPS origin. The committed `.env.example` contains placeholders only. A local Supabase API-key diagnostic exposed a legacy service-role value in the terminal session; rotate the legacy Supabase API keys in the dashboard even though none were committed or sent to Vercel. The Vercel smoke check also created an automation-bypass secret; revoke that secret in Project Settings → Deployment Protection after verification. See `PASS_F2_REPORT.md` for the complete hardening and pilot-control report.
