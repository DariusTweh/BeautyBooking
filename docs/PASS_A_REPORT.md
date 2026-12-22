# Pass A implementation report

**Status** · Ready for product review. The foundation passed local verification on real Supabase Auth, PostgREST and PostgreSQL 17.12. The production build uses Next.js 16.5.3, React 19.3.1 and TypeScript 5.9.3. The verification environment used macOS on Apple Silicon, Supabase CLI 3.7.0, Node.js 24.24.0 and Google Chrome.

## Delivered

| Acceptance area | Verified behavior |
| --- | --- |
| Identity and modes | Email/password signup sends a local confirmation. Sign-in before confirmation is denied. Confirmation creates a session, and the same identity can open customer and professional modes. Sign-out and subsequent sign-in work. |
| Business profile | An owner can create and resume a draft, edit name, professional name, unique slug, city, region, timezone, bio and visibility, then publish or return to draft. Suspended profile visibility and owner restrictions are enforced in the database. |
| Visibility | A published public or marketplace-opted-in profile has a canonical public page, exact-name result and booking entry. Draft, invite-only and suspended profiles return 404 on direct public and booking URLs and are absent from lookup. |
| Exact-name lookup | Case-insensitive equality for a complete professional or business name with outer-space trimming. The seed demonstrates multiple exact matches with distinct cities and professional names. Marketplace discovery stays disabled. |
| Service menu | Owners can create, read, edit and delete services. The database and server validate duration, separate labor and materials prices, status and request/instant preference. The signed-out menu shows only active services, with duration, total and components. |
| Privacy and authorization | The anonymous role has no access to base tables or the private-address command. Customer and other owner roles cannot read another owner's base rows, change their services or retrieve their private address. A second confirmed customer sees an empty professional workspace. |
| Booking entry | A published professional's public profile and direct URL lead to a mobile-ready booking entry. The entry identifies the professional and links to the menu. Scheduling is reserved for Pass B. |
| Brand and demos | `NEXT_PUBLIC_BRAND_NAME` sets the temporary display name. Theme and logo are configurable. Seeded results and profiles say “Fictional demo,” and the portrait is marked illustrative. |

The implementation uses confirmed Auth claims at server entry points and a publishable key. Server Actions validate and scope writes, and PostgreSQL enforces tenant boundaries and data invariants. Public requests always use an anonymous client, including when the current visitor is the owner. A separate limited database role and narrowly projected views prevent exposure of private fields through public reads. The [schema notes](../supabase/README.md) describe the grants, RLS, constraints and indexes.

## Verification results

| Command | Actual result |
| --- | --- |
| `supabase stack start --runtime native --preparation on-demand --eager` | Native Auth, PostgREST, PostgreSQL and Mailpit started on loopback. |
| `supabase db reset --yes` and `supabase migration list` | Fresh reset applied migration `20261222215700` and seed data. The database and repository migration versions matched. |
| `npm ci --prefer-offline --no-audit --no-fund` | Clean install from the lockfile in an empty directory. npm printed an ESLint 9 end-of-support warning. ESLint 9 satisfies the installed JSX accessibility plugin’s peer range. |
| `npm run lint` | Passed. |
| `npm run typecheck` | Passed with generated App Router types. |
| `npm test` | 6 passed. Coverage included slug, visibility, timezone, input bounds, whole-cent amounts and credential validation. |
| `npm run test:db` | 10 passed against PostgreSQL. Coverage included access by anonymous, customer, owner and other-owner database roles, publication states, private addresses, duplicate slugs, valid USD amounts and service permissions. |
| `npm run build` | Passed. Next.js built the production output and classified the authenticated and data-backed routes as dynamic. |
| `PASS_A_BROWSER_CHANNEL=chrome npm run test:e2e` | 7 passed against the production build. Chrome exercised public flows at 320, 390, 768 and 1440 px, keyboard navigation, 404 and sign-in gates, Axe WCAG A/AA checks on five public surfaces and profile settings, and a two-user real Auth flow. The responsive browser flows reported zero console or runtime errors. |
| `supabase db advisors --level warn --fail-on warn` | Passed with no warning or error findings. |
| `npm audit` | The npm registry reported zero known vulnerabilities after updating the TypeScript ESLint dependency. |

The Playwright flow creates disposable local accounts, including an owner and a second confirmed customer. Database tests roll back their fixtures. Browser coverage is Chromium on macOS. No Safari, Firefox, physical phone or hosted-environment run was performed. Automated accessibility checks cover the tested pages and do not establish full WCAG conformance.

## Local setup and decisions

The host had no working Docker daemon, and the existing global Supabase binary failed macOS signature verification. A project-local official CLI artifact worked, but unpacking the native PostgreSQL artifact hit `ENOSPC`. A temporary 2.5 GiB RAM volume supplied the CLI cache, stack data and temporary files. The setup commands above ran with `SUPABASE_HOME=/Volumes/BeautyBookingLocal/supabase` and `TMPDIR=/Volumes/BeautyBookingLocal/tmp`. The app's repository, npm lockfile, Supabase lockfile, migration and seed remain on disk. If the RAM volume disappears after shutdown, restart the stack following the [README](../README.md) on a host with sufficient disk space. Local test accounts on the RAM volume are disposable.

The design assumes one independently owned business per identity, USD for prices, and a private-by-default draft. Publishing does not require payment readiness or identity verification. Supabase Storage and uploads are deferred; the editorial asset is local to the repository. No user-facing admin registration or role exists in Pass A.

The [editorial portrait](../public/braids-editorial.jpg) was created with built-in image generation and saved as a web-sized JPEG. The prompt was “Photorealistic natural premium hair editorial photograph for independent beauty professionals, portrait orientation 4:5. Close crop from upper torso of a fictional Black woman with long neat medium dark knotless braids cascading over her shoulders, chin slightly lifted, gazing serenely off frame left, wearing a minimal dark espresso sleeveless top. Warm muted terracotta studio backdrop, warm directional window lighting and natural skin texture, some subtle film grain, quiet restrained independent beauty magazine photography. Show her braided hair starting at crown with adequate headroom, head centered slightly to right. No text, graphics, logos, or watermarks. One photograph only.”

## Review boundary

Pass B will add time selection, availability, real scheduling and secure invite access. Live payments, marketplace discovery, verification, group bookings, SMS, hosted account provisioning and deployment remain outside this delivery. Review the [Pass B handoff](NEXT_STEPS.md) before authorizing the next milestone.
