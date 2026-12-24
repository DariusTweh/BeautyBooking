# Notification integration hardening

Status: **Code and hosted SQL migration prepared; owner configuration required.**

No live Stripe settings were changed and Vercel Deployment Protection remains enabled.

## 1. Restricted notification database role

Migration `20261224033113_f2_notification_worker_rpcs.sql` creates `beauty_notification_worker` as `NOLOGIN`, `NOINHERIT`, `NOBYPASSRLS`. It has no table access to `auth.users`, `platform_ops.notification_outbox` or notification preferences. It can execute only four security-definer RPCs:

- `platform_ops.notification_claim(integer)` — atomically claims rows and returns only the recipient email/phone and message fields needed by the dispatcher.
- `platform_ops.notification_mark_sent(uuid,text)`
- `platform_ops.notification_mark_failed(uuid,text)`
- `platform_ops.notification_apply_delivery(text,text,text,jsonb,timestamptz)`

The Vercel dispatcher now uses those RPCs, so it no longer needs broad table grants or direct `auth.users` access. Hosted verification confirmed the role exists, has the four function grants, and has no direct table privileges.

### Owner: generate the login password

Run this locally against the Supabase database connection URI as an administrative database user. Do not paste the password or URI into chat or commit them.

```bash
export NOTIFICATION_WORKER_PASSWORD="$(openssl rand -base64 32 | tr -d '\\n')"

psql "$SUPABASE_ADMIN_DATABASE_URL" -v ON_ERROR_STOP=1 \\
  --set=worker_password="$NOTIFICATION_WORKER_PASSWORD" <<'SQL'
alter role beauty_notification_worker
  login password :'worker_password'
  nosuperuser nocreatedb nocreaterole noinherit nobypassrls;
SQL
```

Create the Vercel value from the Supabase transaction-pooler connection details (Dashboard → Connect → Transaction pooler), URL-encoding the generated password:

```bash
export NOTIFICATION_WORKER_PASSWORD_ENCODED="$(node -p 'encodeURIComponent(process.argv[1])' "$NOTIFICATION_WORKER_PASSWORD")"
printf 'postgresql://beauty_notification_worker:%s@POOLER_HOST:6543/postgres?sslmode=require\\n' "$NOTIFICATION_WORKER_PASSWORD_ENCODED"
```

Set the resulting URI as the server-only Vercel Preview variable `F1_NOTIFICATION_DATABASE_URL`. Do not use a Supabase HTTPS URL, publishable key, anon key or service-role key for this variable.

## 2. GitHub Actions → protected Vercel Preview

Vercel Trusted Sources are available on Hobby plans. The workflow now requests a short-lived GitHub OIDC token (`id-token: write`) with the explicit audience `https://github.com/DariusTweh` and sends it as `x-vercel-trusted-oidc-idp-token`, while retaining `Authorization: Bearer F2_CRON_SECRET` as the application-level check. It verifies the token audience, repository and workflow reference without printing the token. This avoids a project-wide Vercel bypass secret.

The worker uses `redirect: "manual"`, requires a 2xx `application/json` response, rejects HTML, redirects, non-2xx responses and invalid JSON, and logs only `{status, claimed, dispatched}`. A Vercel authentication page can no longer be recorded as a successful dispatch.

The workflow uses `actions/checkout@v5` and `actions/setup-node@v5` with Node 24. It does not use the deprecated Node 20 `actions/github-script` action.

Owner dashboard steps:

1. Vercel → `beauty-booking-staging` → Settings → Deployment Protection → Trusted Sources.
2. Add an External Service using the GitHub Actions template.
3. Scope it to repository `DariusTweh/BeautyBooking`; target environment `Preview` only.
4. Set the Trusted Source audience to `https://github.com/DariusTweh`. If claim restrictions are available, restrict `repository` to `DariusTweh/BeautyBooking` and `workflow_ref` to `.github/workflows/notification-worker.yml` on `refs/heads/main`.
5. Do not enable Protection Bypass for Automation for this integration and do not put a bypass token in any URL.
6. In GitHub → repository Settings → Secrets and variables → Actions, set `NOTIFICATION_DISPATCH_URL` to `https://beauty-booking-staging-preview.vercel.app/api/internal/notifications/dispatch` (no query string) and `F2_CRON_SECRET` to the exact same random value of at least 24 characters used by the encrypted Vercel `F1_CRON_SECRET` variable in the target deployment environment. A mismatch returns 401 by design.

## 3. Resend webhook receiver

Resend cannot present Vercel OIDC. A Vercel protection-bypass query parameter would work technically, but it is project-wide and would make the entire staging deployment reachable by anyone who obtains that URL. It is intentionally not used.

The hardened receiver is a dedicated Supabase Edge Function:

```text
https://yexvdwjftmwnykexmgda.supabase.co/functions/v1/resend-webhook
```

It has `verify_jwt=false` only for this function, validates the Resend/Svix signature itself, enforces a five-minute timestamp window, and calls a `service_role`-only database wrapper. It does not expose the Next.js staging application. The existing Vercel webhook route remains protected for internal/legacy use; it is not the Resend dashboard target.

Owner deployment steps:

```bash
supabase functions deploy resend-webhook --project-ref yexvdwjftmwnykexmgda
supabase secrets set RESEND_WEBHOOK_SECRET='whsec_...' --project-ref yexvdwjftmwnykexmgda
```

Supabase injects `SUPABASE_URL` and its managed secret-key values into the function environment. The receiver accepts the legacy `SUPABASE_SERVICE_ROLE_KEY` or the `default` entry from `SUPABASE_SECRET_KEYS`. If neither is present, add a server-only function secret using the current secret key from Supabase Settings → API Keys; never expose it in Vercel or the browser.

In Resend → Webhooks → Add endpoint, enter the Edge Function URL and subscribe to delivery, bounce, complaint and failure events. Copy the generated `whsec_...` signing secret only into the Supabase function secret. Do not add a Vercel bypass parameter.

## 4. Vercel Preview variables

Set these only in Vercel Preview, all as encrypted server-only variables:

```text
F1_NOTIFICATION_DATABASE_URL=postgresql://beauty_notification_worker:...@...:6543/postgres?sslmode=require
F1_CRON_SECRET=<same value used by GitHub Actions>
RESEND_API_KEY=re_...
EMAIL_FROM=verified-sender@your-domain.example
EMAIL_REPLY_TO=optional-reply-address@your-domain.example
UPSTASH_REDIS_REST_URL=https://...
UPSTASH_REDIS_REST_TOKEN=<token>
```

Keep these gates unchanged: `LIVE_PAYMENTS_ENABLED=false`, `MARKETPLACE_DISCOVERY_ENABLED=false`, `STRIPE_SANDBOX_ENABLED=false`, `SMS_NOTIFICATIONS_ENABLED=false`, `F2_PILOT_ENABLED=false`.

## 5. Free/Hobby compatibility

- Vercel Trusted Sources are available on all plans, so GitHub OIDC does not require a paid Vercel plan.
- GitHub Actions uses a standard Ubuntu runner and consumes the account's included minutes/quota.
- Supabase Edge Functions include 500,000 invocations on the Free plan.
- Resend Free includes 3,000 transactional emails per month, capped at 100 per day. The pilot must stay within that quota or the owner must approve a paid Resend plan.

## 6. Verification after owner configuration

- Run the GitHub workflow manually and confirm Vercel Trusted Sources allows the OIDC request while anonymous browser access still receives Vercel Authentication.
- Send one Resend test event and confirm the Edge Function returns 200, the delivery event is idempotent, and the outbox status changes.
- Send the same provider event twice and confirm only one delivery event is recorded.
- Send a stale or altered signature and confirm 401.
- Confirm Vercel Preview remains protected and no `x-vercel-protection-bypass` URL is stored anywhere.
