# Pass B implementation report

**Status** · Ready for review. The existing repository now supports public and private scheduling-only bookings with real Supabase Auth, PostgREST and PostgreSQL. The display name remains configurable. Pass B was verified locally with Node.js 24.24.0, Next.js 16.5.3, Supabase CLI 3.7.0, PostgreSQL 17.12 and Google Chrome on Apple Silicon macOS. [Approved v0.2 blueprint](Beauty_Marketplace_Product_Blueprint_v0.2.md) · [Pass A report](PASS_A_REPORT.md)

## Delivered and verified

| Area | Behavior |
| --- | --- |
| Public booking entry | A guest can open a booking link or find the professional through exact-name lookup. The guest can review services and available times, then sign in or confirm email to request a time. The auth flow returns the customer to the selected service and date in the same browser. |
| Invite-only booking | An owner can issue or revoke expiring links. Browsing or prefetching a link does not redeem it. The first confirmed account to open it can send one request. Ordinary profile and booking URLs, exact-name lookup and unrelated accounts remain closed to the private profile. |
| Availability and calendar | The professional manages weekday windows, overnight hours, date-specific hours, full-day closures and per-service buffers. The calendar includes a date agenda, open requests, upcoming appointments and closed requests. The picker uses studio-local time and distinguishes repeated daylight-saving times. |
| Request and quote | A request captures the selected service and optional private intake. The owner can approve with a quote, revise the quoted time, duration and price, or decline. Approval atomically holds the slot. A new quote version requires fresh acceptance. |
| Confirmation and conflict handling | The customer accepts a specific version. PostgreSQL prevents overlapping active ranges across requests, including service buffers. Concurrent offers for the same last slot produce one hold. A late acceptance cannot replace a newer hold. |
| Managing appointments | Both participants see booking status and history. Customers and professionals can cancel before the appointment starts. The professional can propose an alternate time, start or complete an appointment, or record a no-show after the appointment ends. Alternate rejection and expiry preserve the original reservation. Acceptance changes both reservations in one transaction. |
| Privacy | Verified identity is required for write commands. RLS protects requests, quotes, bookings, history and address snapshots. Only the participants can read the exact address while confirmed or in progress, and only when the quote explicitly offered it. Public data contains the studio’s city and region. |
| Pass A regression | Existing profile and service management, brand, regular sign-in, visibility rules, exact-name lookup, fictional demos and protected account modes passed their regression tests. |

## Implementation decisions

- All services use request-to-book in this pass. The stored instant booking preference continues to be editable for a later feature.
- Starts are offered every 15 minutes, up to 90 days ahead. Duration and buffer are elapsed minutes, and appointments store UTC instants with the studio timezone in the quote snapshot.
- Requests reserve no time and expire at the requested start or after 48 hours, whichever comes first. An initial or alternate quote holds time for 15 minutes by default. Owners can set 5 to 120 minutes. An alternate hold also ends at the original appointment’s start if sooner.
- The reservation constraint uses half-open ranges and permits overlap between an active booking and its own alternate hold. During rescheduling, both ranges remain exclusive against other bookings until acceptance, rejection or expiry.
- Expired holds stop blocking the slot picker immediately. The next authorized booking write or explicit status refresh releases expired rows and appends the expiration event. There is no background sweeper or appointment notification delivery in Pass B.
- Email confirmation is the guest verification step. Invites store a digest of an unguessable token and bind to the first verified account that redeems them. Already submitted requests remain accessible to their participants after invitation expiry or revocation.
- The new migrations apply to the existing local database. A second native stack on alternate loopback ports independently applied all three repository migrations and the seed. The prior local database was preserved. The existing native stack still uses the temporary RAM volume described in the Pass A report.

## Actual verification

| Command | Result |
| --- | --- |
| `supabase migration up` | Applied both Pass B migrations to the existing local stack. |
| `supabase stack start --stack pass-b-clean --runtime native --preparation on-demand --eager` | A clean native stack applied Pass A, both Pass B migrations and the fictional seed. Alternate ports were set via `SUPABASE_DB_PORT`, `SUPABASE_API_PORT` and `SUPABASE_LOCAL_SMTP_PORT` to preserve the original stack. |
| `supabase migration list --stack pass-b-clean` | All three migration versions matched. |
| `npm run lint` and `npm run typecheck` | Passed. |
| `npm test` | 9 passed, including all 6 Pass A unit tests. |
| `npm run test:db` | 22 passed on real PostgreSQL, including 10 Pass A and 12 new booking tests. New coverage included competing owners, parallel holds and confirmation, expiry, retries, quote versions, keeping existing holds after availability changes, invite replay, DST, overnight spans, and buffers. |
| `npm run build` | Production build passed. |
| `PASS_A_BROWSER_CHANNEL=chrome npm run test:e2e` | 9 passed against the production build, including all 7 Pass A regressions. New flows ran at 390 and 320 px, including local email confirmation, exact-name booking, quote acceptance, rescheduling, cancellation, private invites and cross-account denial. Public paths were also checked at 768 and 1440 px. Axe checks passed on the tested pages. |
| `supabase db advisors --level warn --fail-on warn` | No warning or error findings. |
| `npm audit` | Zero known dependency vulnerabilities reported. |

The database tests use real roles and committed disposable fixtures for the simultaneous operations. DST overlap and gap tests use fixed transition dates. Browser verification covered Chromium on macOS, with no Safari, Firefox, physical device or hosted-environment run. Automated accessibility checks cover the tested routes. [Local setup and test commands](../README.md)

## Review boundary

Pass C’s handoff carries forward standard payout without a platform cashout fee, the earliest supported standard schedule, and optional instant cashout at the disclosed incremental processor cost for eligible funds. Separate provider settlement and payout states, partial availability, payout retries and reconciliation are test-mode tasks after approval. Pass B includes no payments, Stripe integration, payouts, marketplace discovery, group booking, SMS or hosted deployment. [Updated Pass C handoff](NEXT_STEPS.md)
