# Beauty Booking · Pass F1 staging readiness

A local Next.js and Supabase app for exact-name lookup, public professional profiles, and scheduling-only appointments. **Beauty Booking** is the temporary display name. [Product blueprint](docs/Beauty_Marketplace_Product_Blueprint.md)

## Local setup

Use Node.js 24 LTS and npm with the checked-in lockfile. Install the standalone Supabase CLI **3.7.0** used for verification. A Docker-compatible engine works with the managed stack. Apple Silicon macOS and supported Linux systems can start it with the native runtime. A hosted Supabase project and vendor credentials are unnecessary. [Supabase CLI release](https://github.com/supabase/cli/releases/tag/v3.7.0) · [Local runtime requirements](https://supabase.com/docs/guides/local-development/docker-and-native-runtimes)

Run these commands from the repository root.

```sh
npm ci
supabase stack start --runtime auto --preparation on-demand --eager
supabase stack status --env --output-format text | npm run --silent setup:env
npm run dev
```

Use `--runtime native` to explicitly select local processes on a supported host. Run the status command after switching stacks, since connection values belong to the stack. The environment helper writes the local URLs, public key and test-only database URL to ignored `.env.local`. Start with a copy of [the environment example](.env.example) if filling these values manually.

1. Open [http://127.0.0.1:3000](http://127.0.0.1:3000). Use this hostname and port for the app so confirmation cookies stay on the same origin.
2. Try **Desert Braid Studio** to see two fictional profiles in different cities, or **Mara Vale** to open the Las Vegas demo. Both studios have sample hours and default to tomorrow.
3. Create an account with an email reserved for local testing, such as `local-pro@example.test`. Open [the Mailpit inbox](http://127.0.0.1:54324), find the confirmation for that address and follow its link.
4. From your account, switch to professional mode. Create a draft, add a service, set the visibility to Public profile and publish.
5. Open **Calendar → Manage availability** to add weekly hours or a date exception. Customers can then pick a time from the booking page. Use a second confirmed local account to send a request. In the professional calendar, send a quote and switch back to the customer account to accept it.
6. For a private booking, publish an **Invite only** profile. Open **Calendar → Manage invitations** and create a link for the intended customer.

Set `NEXT_PUBLIC_BRAND_NAME` in `.env.local` and restart the app, or rebuild for `npm run start`. The [site config](src/lib/site.ts) also accepts an optional logo path. [CSS variables](src/app/globals.css) define the theme.

## Update an existing local stack

Run `supabase migration up` from this repository while the local stack is running. This applies pending migrations and keeps the existing local accounts, profiles and service data. The service buffer defaults to zero. For an existing database seeded before demo hours were added, run `supabase db query --file supabase/seeds/demo_availability.sql` to refresh the fictional schedules. Use the same `SUPABASE_HOME` if your stack was started on the temporary RAM volume described in the [Pass A report](docs/PASS_A_REPORT.md).

## Local financial simulator

The app’s booking pages default to scheduling-only mode. Run the deterministic C1 example after applying the local migrations.

```sh
npm run simulate:payments
npm run simulate:payments -- --read <simulation-id>
```

The first command runs a fictional booking from deposit through standard payout and instant cashout and prints a simulation ID. The second prints the stored event projection and balanced journal. To submit an ordered JSON array of simulated events, use `npm run simulate:payments -- --append <simulation-id> <file.json>`. Use a fresh UUID for a new scenario. To import a current Pass B held quote as a read-only snapshot, use `npm run simulate:payments -- --from-hold <request-id>`. All simulation commands require a loopback database and leave real booking state untouched. [Payment architecture and decisions](docs/PAYMENT_ARCHITECTURE.md)

Run `npm run compare:commission` to compare the existing allocation with final-balance-first in the simulator.

## Stripe Connect sandbox

Follow the local provider setup and verification checklist after selecting a Stripe sandbox platform and a test connected account. The integration requires a dedicated loopback database login, a sandbox API key and a matching webhook signing secret in ignored local environment files. Hosted staging keeps Stripe sandbox disabled until a separate staging database and explicit test configuration are approved. [Pass F1 report and next steps](docs/NEXT_STEPS.md)

## Verification commands

```sh
npm run lint
npm run typecheck
npm test
npm run test:db
npm run build
npx playwright install chromium
npm run test:e2e
supabase db advisors --level warn --fail-on warn
```

The database tests use real PostgreSQL. Most roll back transactions. The concurrent booking test commits disposable fixture accounts and removes them at teardown. The browser suite starts the production build on port 3000 and creates disposable local Auth users. Stop any running Next.js server on that port first. Set `PASS_A_BROWSER_CHANNEL=chrome` to use an existing Google Chrome installation. `supabase db reset --yes` recreates the **local** database from the migration and seed and clears any local accounts and businesses you created.

## Implementation notes

- [Schema and access rules](supabase/README.md)
- [Pass A implementation report and actual test results](docs/PASS_A_REPORT.md)
- [Pass B implementation report and actual test results](docs/PASS_B_REPORT.md)
- [Pass C1 implementation report](docs/PASS_C1_REPORT.md)
- [Pass C2 implementation report](docs/PASS_C2_REPORT.md)
- [Pass D implementation report](docs/PASS_D_REPORT.md)
- [Pass E1 implementation report](docs/PASS_E1_REPORT.md)
- [Pass E2 implementation report](docs/PASS_E2_REPORT.md)
- [Pass E2.5 implementation report](docs/PASS_E2_5_REPORT.md)
- [Pass F1 implementation report and staging status](docs/PASS_F1_REPORT.md)
- [Pass E1 review and E2 handoff](docs/NEXT_STEPS.md)
