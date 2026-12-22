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
