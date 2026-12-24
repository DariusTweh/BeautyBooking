# Hosted Stripe sandbox integration report

## Scope

This pass prepares the existing C2/E2.5 payment engine for isolated hosted staging. It does not enable live payments, marketplace discovery, external pilot access, or live payouts. The Vercel Preview project remains the staging target and the approved Stripe test account is used only after the owner supplies sandbox credentials.

## Implemented

- Added an explicit hosted-staging gate (`F1_DEPLOYMENT_ENV=staging` plus `STRIPE_SANDBOX_HOSTED_ENABLED=true`). Production and live payment flags still fail closed.
- Added strict Supabase TLS handling for the dedicated `beauty_sandbox_worker` login (including the Supabase pooler username form), certificate validation, HTTPS origin validation, and removal of connection-string SSL query options before passing the CA to `pg`.
- Added a protected Vercel worker route at `/api/internal/stripe-sandbox/worker`. It requires a dedicated bearer secret, validates the sandbox platform account and `livemode=false`, then runs the existing idempotent C2/E2.5 worker. It returns only a sanitized JSON worker contract.
- Added a separate public Supabase Edge Function at `https://yexvdwjftmwnykexmgda.supabase.co/functions/v1/stripe-sandbox-webhook`. It verifies Stripe's raw-body signature and timestamp, rejects live/unsupported/conflicting events, and inserts only an idempotent event identity into the private inbox through a service-role RPC. Stripe never needs a Vercel Deployment Protection bypass.
- Added the hosted customer and professional payment surfaces without creating a second payment engine. Professionals can link an existing Stripe test connected account from Trust and payment readiness, open hosted Connect onboarding, refresh capability status, and review earnings, transactions, receipts, standard payout state and instant-cashout eligibility. Customers can see the service/deposit/protection-fee/balance breakdown, open the existing sandbox Checkout, see pending verification and retry states, and distinguish scheduling acceptance from financial confirmation.
- Added `20261224150000_hosted_stripe_sandbox_ui.sql`. It exposes only owner-scoped, authenticated RPCs to register a test seller and refresh its readiness; it does not expose `auth.users`, service-role access or arbitrary seller updates. Charge receipt URLs are stored only after this migration is applied.
- Added GitHub Actions OIDC dispatch for the worker using the existing Vercel Trusted Sources configuration. Redirects, non-2xx responses, HTML, invalid JSON, and contract mismatches fail the job.
- Added the restricted-role/RPC migration `20261224120000_hosted_stripe_sandbox_receiver.sql` and the Supabase function configuration. Existing ledger, settlement, commission, refund, transfer, payout, and idempotency code was not bypassed or rewritten.
- Published commit `1a34ca4` as Vercel deployment `dpl_En5eh6JfkUUU4R6RHz5yVREDWJDC`; `beauty-booking-staging-preview.vercel.app` points to that protected deployment. The documentation follow-up is commit `6539297`.
- The payment-UI repair is deployed in ready staging deployment `dpl_BKnpre42vnjSXpas16DCmhqy2Wbw`; the stable protected alias now points there.

## Verification

- `npm test`: 37 passing, including hosted configuration, signature, ledger, settlement, refund, dispute, payout and exact-cent tests.
- `npm run lint`: passing.
- `npm run typecheck`: passing.
- `git diff --check`: passing.
- `npm run test:e2e`: 12 passing, including the mobile hosted-style quote-breakdown/checkout-entry journey, booking regression, invite privacy, accessibility and Android Chrome responsive coverage. This is a local browser test of the hosted-shaped UI; it is not a claim that a hosted Stripe charge completed.
- An unauthenticated request to the stable staging worker returned the expected Vercel Deployment Protection `401` JSON. A Vercel CLI probe briefly created an automation-bypass secret automatically; it was revoked immediately and the project was rechecked with zero bypass secrets. The authenticated OIDC workflow cannot be claimed successful until the owner applies the migration/function and supplies the staging secrets below.

## Hosted worker authentication incident resolved

The failed run returned an empty `401` with no content type. That response shape is the application route's deliberate unauthenticated response, not Vercel Deployment Protection (which returns a JSON protection document). The GitHub OIDC claims and Trusted Sources rule were already correct. The stable custom alias was pinned to an older deployment created before `STRIPE_WORKER_CRON_SECRET` was added, so that deployment saw no configured secret and rejected every request.

The stable alias was moved to the current protected deployment, and the worker script now reports sanitized `content-type`, `x-vercel-error`, `x-vercel-id`, `x-matched-path`, redirect presence and response body diagnostics on failures. The hosted workflow was rerun successfully:

```text
Stripe sandbox worker completed: {"status":"ok","busy":false,"inbox":0,"submitted":0}
```

The run also verified the exact Trusted Sources claims: issuer `https://token.actions.githubusercontent.com`, audience `https://github.com/DariusTweh`, repository `DariusTweh/BeautyBooking`, main-branch subject, and workflow ref `.github/workflows/stripe-sandbox-worker.yml@refs/heads/main`.

## Owner configuration required

1. Apply all migrations to project `yexvdwjftmwnykexmgda`, including `20261224120000_hosted_stripe_sandbox_receiver.sql` and `20261224150000_hosted_stripe_sandbox_ui.sql`. The second migration is required before Connect registration/readiness refresh can work in the hosted UI.
2. In Supabase SQL Editor, generate a strong password locally and set the restricted worker login (never commit the password):

   ```sql
   alter role beauty_sandbox_worker login password '<generated-password>';
   alter role beauty_sandbox_worker set statement_timeout = '15000';
   ```

   Use the session pooler URI with `beauty_sandbox_worker.yexvdwjftmwnykexmgda` as the username, port 5432, `sslmode=verify-full`, and the official Supabase root CA. Percent-encode the password. Put the URI in Vercel's encrypted `STRIPE_SANDBOX_DATABASE_URL`; put the PEM in `STRIPE_SANDBOX_DATABASE_CA` unless the existing `F1_NOTIFICATION_DATABASE_CA` is intentionally reused.
3. Deploy the receiver and set only Edge-function secrets:

   ```bash
   supabase functions deploy stripe-sandbox-webhook --project-ref yexvdwjftmwnykexmgda
   supabase secrets set \
     STRIPE_SANDBOX_WEBHOOK_SECRET=whsec_... \
     STRIPE_SANDBOX_PLATFORM_ACCOUNT=acct_... \
     SUPABASE_SERVICE_ROLE_KEY=... \
     --project-ref yexvdwjftmwnykexmgda
   ```

4. In Stripe Dashboard sandbox Workbench → Webhooks, create the endpoint above on the approved sandbox account and subscribe to the existing checkout, payment-intent, refund, dispute, transfer and payout events. Copy its `whsec_...` signing secret to the Edge function and Vercel encrypted environment; do not use a live endpoint or key.
5. Add the remaining encrypted Vercel Preview/Production-target variables: `STRIPE_SANDBOX_ENABLED=true`, `STRIPE_SANDBOX_SECRET_KEY=rk_test_...` (or `sk_test_...`), `STRIPE_SANDBOX_WEBHOOK_SECRET`, `STRIPE_SANDBOX_PLATFORM_ACCOUNT`, `STRIPE_SANDBOX_DATABASE_URL`, optional `STRIPE_SANDBOX_DATABASE_CA`, `STRIPE_SANDBOX_INSTANT_DAILY_CAP_CENTS=0`, and a random `STRIPE_WORKER_CRON_SECRET` of at least 24 characters. Keep `LIVE_PAYMENTS_ENABLED=false`, `MARKETPLACE_DISCOVERY_ENABLED=false`, `F2_PILOT_ENABLED=false`, and SMS disabled.
6. Add the same worker URL and secret as GitHub repository secrets:
   `STRIPE_WORKER_URL=https://beauty-booking-staging-preview.vercel.app/api/internal/stripe-sandbox/worker` and `STRIPE_WORKER_CRON_SECRET=<same value>`. Keep Vercel Trusted Sources restricted to the repository, `refs/heads/main`, the exact workflow names, and the existing `https://github.com/DariusTweh` audience.

## Manual walkthrough after configuration

1. Professional: sign in, open **For professionals → Trust and payment readiness** (or **Sandbox earnings**), enter the existing `acct_...` test connected-account ID, choose **Open Stripe sandbox onboarding**, complete only Stripe's test onboarding prompts, return to the app and choose **Refresh payment readiness**. Open **Sandbox earnings** to see pending/available/paid amounts, transaction history, receipt links and payout restrictions.
2. Customer: use the invitation-only staging booking, request the appointment and wait for the stylist quote. Open the booking from the customer workspace, review **Payment breakdown before confirmation**, and choose **Open sandbox deposit checkout**. Use `4242 4242 4242 4242` with any future expiry/CVC/ZIP. Return through Stripe's success link; the booking remains in pending verification until the signed webhook/worker reconciles it, then becomes financially confirmed. A failed or expired Checkout can be retried from the same booking without duplicating the ledger entry.
3. Complete the appointment through the normal authorization path. The customer then opens **Pay remaining balance** and uses a second test Checkout. Run the protected `Stripe sandbox worker` workflow after each event and require its sanitized JSON response (`status=ok`, integer `inbox` and `submitted`). Verify the existing ledger's exact cents, settlement delay, commission policy, transfer eligibility and payout restrictions. No pending balance may be advanced.

## Blockers and non-claims

The hosted Stripe path has not been declared end-to-end successful yet: the new UI migration, Edge deployment, Stripe sandbox webhook endpoint, restricted key, worker URI/password and worker secret are owner-controlled configuration. The protected worker's JSON health response proves worker reachability only; it does not prove a Checkout charge, transfer or payout. Until the owner completes the walkthrough above and a real hosted test-card event is reconciled, no hosted transaction is claimed. Stripe official guidance requires raw-body signature verification and webhook-driven fulfillment; the implementation follows those constraints.
