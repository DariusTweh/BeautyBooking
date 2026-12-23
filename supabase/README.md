# Pass A schema

The [foundation migration](migrations/20261222215700_pass_a_foundation.sql) defines the application schema. The checked-in `supabase.lock` records the local service artifacts resolved by CLI 3.7.0. The [seed](seed.sql) contains fictional businesses, services and inert owner records.

| Relation | Purpose and access |
| --- | --- |
| `auth.users` | Supabase Auth owns identity and email confirmation. A verified identity can use both customer and professional modes. |
| `public.businesses` | One business per Auth user. Slugs are unique. Ownership comes from `auth.uid()`; RLS limits base-row reads and edits to that owner. Owners can create drafts, publish and return to draft. A suspended status requires privileged database access and blocks owner profile edits. |
| `public.business_private_details` | Optional exact address, separated from publication fields. Only the owner can read or write it through the app's API. The address command uses a single upsert governed by RLS. |
| `public.services` | Business-owned service CRUD with duration, price components, active status and a request or instant preference. Prices use integer cents and ISO USD. |
| `booking_internal.directory`, `booking_internal.menu` | Internal security-barrier views. A non-login role with limited column grants and RLS owns the views. Only published public or future-marketplace-opt-in profiles and their active services are projected. |
| `public.public_profile`, `public.public_profile_services`, `public.exact_name_lookup` | Parameterized, invoker-rights read API over the internal views. The internal schema is outside the Data API's exposed schemas. Exact name uses case-insensitive equality with outer-space trimming. |

The database applies RLS to every exposed table and requires explicit grants. It enforces ownership independently of Next.js and validates slug structure, time zones, price bounds and duration. Foreign keys cascade with deletion of the parent row. Partial indexes support public exact-name lookup and an index on `services.business_id` supports owner and public reads. There are no storage buckets in Pass A.

To regenerate the app's database types from the started stack, run:

```sh
supabase gen types --schema public > src/lib/database.types.ts
npx --yes prettier@3.8.1 --write src/lib/database.types.ts
```

The SQL tests connect to the local database as the local test runner, then assume `anon` or `authenticated` roles inside rolled-back transactions. The browser tests exercise the application and REST/Auth services using actual sessions. [Supabase RLS guidance](https://supabase.com/docs/guides/database/postgres/row-level-security) · [Supabase SSR guidance](https://supabase.com/docs/guides/auth/server-side/creating-a-client)

# Pass B booking schema

The [booking schema migration](migrations/20261223011541_pass_b_booking_schema.sql) adds the scheduling data. The [booking commands migration](migrations/20261223011542_pass_b_booking_commands.sql) defines the transactional RPCs and their explicit grants.

| Relations | Purpose and access |
| --- | --- |
| `public.booking_settings`, `public.availability_rules`, `public.availability_exceptions` | Owner-readable settings, recurring local windows and date overrides or closures. Mutations use the owner-scoped command. Service buffers are stored on the existing service. |
| `public.booking_invites` | Expiring, revocable, single-recipient links. The API returns a new token once and stores its hash. The owner can read dates and redemption status. A redeemed link can supply one request. |
| `public.booking_requests`, `public.booking_quotes`, `public.bookings` | Participant-only reads. The request snapshots the service, and the professional publishes immutable versioned quotes. The booking points to the currently accepted quote. |
| `public.booking_reservations` | Internal holds and confirmations. Individual reservation rows have no anonymous or authenticated table grants. The GiST exclusion constraint forbids overlap across different requests on the same calendar. |
| `public.booking_events` | Participant-readable history. App users have zero direct grants to insert, update or delete history and quotes. |
| `booking_engine.quote_addresses`, `public.booking_addresses` | Private quote address snapshot. The confirmed copy is readable only by the two participants while confirmed or in progress. |

Public and owner slot RPCs return UTC start instants. Availability is evaluated using the business’s IANA zone and local date, including overnight spans and daylight-saving transitions. A buffer extends the half-open occupied range after the appointment. Slots are offered at 15-minute intervals for the next 90 days. When an exception exists, it replaces weekly hours and overnight spill on that date. Rule changes preserve existing holds and confirmed times.

Booking writes lock the business row first. Quotes use an operation UUID, requests use a request UUID, and acceptance writes one unique event per accepted quote. Rescheduling holds the alternate time while the original booking stays in force and updates both reservations and the booking in one transaction on acceptance. Expired holds are excluded from slot reads and released before booking writes or on an authorized status refresh. Unanswered requests expire at the selected start or after 48 hours, whichever is earlier.

The only public scheduling reads are through narrow, parameterized RPCs. Each privileged implementation is in the unexposed `booking_engine` schema and has a fixed empty search path. Public wrappers use invoker rights and explicit execute grants. Privileged write functions check the actual confirmed Auth user and the relevant ownership or participant relationship. Read access on the exposed tables uses RLS. The same standard publishable key from Pass A is used by the app.

# Pass C1 private financial simulation

The [C1 migration](migrations/20261223014826_pass_c1_simulation_ledger.sql) adds an unexposed `finance_sim` schema for USD simulation runs, ordered deliveries and immutable balanced journals. All three tables use RLS and have no grants to application or service roles. The local CLI’s transaction locks the run, replays stored input, validates existing postings and appends new deliveries and postings atomically. Journal entries store numeric signed whole-cent legs, with a zero-sum database constraint. A per-run delivery key, journal ordinal and trigger-protected history make retries and reconciliation auditable. The web app has no simulator endpoint.

The optional hold snapshot reader joins only current Pass B quote and hold records. It does not copy intake or addresses and does not mutate appointments. [Payment architecture](../docs/PAYMENT_ARCHITECTURE.md)
