# Pass B review and handoff

Pass A is a modular Next.js application backed by local Supabase. Server Actions validate input and check the signed session. Database constraints, grants and RLS independently authorize writes. Public routes use read-only RPCs with the anonymous client even when the visitor has an account, so owner access cannot make a hidden profile appear public. See [schema details](../supabase/README.md) and the [implementation report](PASS_A_REPORT.md).

## Decisions to carry forward

- A single Auth identity serves both modes. Pass A supports one professional owner per business and one business per owner. Business membership and calendars with multiple staff or resources are separate scope.
- Pricing uses integer USD cents, with separate labor and materials. Instant mode is stored as a preference for later; request-to-book remains the proposed default.
- Publication and visibility are independent. Invite-only pages remain unavailable at the public profile and booking URLs. Marketplace opt-in is stored while marketplace discovery is disabled.
- Owner-only exact addresses are stored separately. Pass B needs a narrowly scoped authorization rule for any later address disclosure.
- The working display name, logo and colors are configurable. The seeded names, service menus and editorial portrait are illustrative.
- This host needed a temporary RAM disk to unpack and run the native stack. Use the verified [setup and workaround](PASS_A_REPORT.md) if this constraint recurs.

## Pass B tasks after review

1. Model weekly local hours, date overrides, blackout periods and service buffers. Convert local times with the business's IANA zone, store appointment instants in UTC and test nonexistent and repeated local times plus cross-midnight intervals.
2. Replace the booking entry placeholder with a mobile request-to-book flow. Require a verified identity or a scoped one-time guest flow before a request can be confirmed or retrieved. Implement expiring, revocable invite-only access and test that ordinary public links and search stay closed for invite-only businesses.
3. Add request, quote, booking, reservation and append-only event tables with participant-specific RLS. Record actor, reason, timestamps and accepted immutable price, duration and policy details. Version changed quotes and require explicit acceptance.
4. Implement owner approval, revision and decline with server-side transactional commands. Create holds or exclusive confirmed reservations with half-open ranges and a database overlap constraint. Release expired holds and cover simultaneous confirmation and safe retry behavior.
5. Build the professional agenda and calendar and the customer's booking status page. Implement cancellation, expiration and atomic rescheduling that preserves the prior history. Restrict exact-address disclosure to authorized confirmed participants where appropriate.
6. Verify signed-out mobile entry from both direct link and exact search, complete the scheduling-only journey, and cover owner/customer isolation, invite replay, DST, concurrency, cancellations, reschedules and accessibility. Review the implementation and evidence before any money work.

Payment adapters, marketplace discovery and deployment remain later roadmap milestones.
