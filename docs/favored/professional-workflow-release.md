# Favored workspace and sign-in release

## Production

The redesigned customer and stylist sign-in and registration are live on the [production site](https://beauty-booking-staging-beta.vercel.app/sign-in?intent=stylist). The authenticated-workspace migration is implemented in this checkout. Its production rollout has a separate compatibility blocker.

The active local branch began at `f8cde8c`. Production was serving the customer redesign from `8fae5e7`, with public marketing routes, appointment sign-in continuation, a different professional route tree and payment presentation merged after the local baseline. The production sign-in release was built on `8fae5e7` and changes only the sign-in and registration presentation, shared Auth form, and Favored visual components used by those screens. The production build was staged without assigning domains, checked for home, registration, sign-in, booking continuation, and the protected workspace redirect, then promoted. The live alias was checked again after promotion. [Verified Vercel build](https://vercel.com/nyoni-desgin-agency/beauty-booking-staging/DpnSiQ1GKjFhGXKF4bd5weQkqDBU)

The hosted Supabase project `yexvdwjftmwnykexmgda` now has the three workspace migrations:

- `20261227081518_overnight_manual_calendar.sql`
- `20261227082154_overnight_service_and_booking_limits.sql`
- `20261227082404_overnight_booking_policy_reminders.sql`

The Supabase CLI connected using its authenticated session. The release migration directory included the two already-applied history files from the promoted customer branch and excluded the separate Stripe direct-payment migration. The matched-history native rehearsal passed all 19 appointment and booking regression cases. The production catalog confirmed row-level security on the four new tables and no anonymous read grant. The filtered dry run was clean after the push. No Vault secrets, roles, seeds, or Stripe payment migrations were applied.

The workspace frontend still needs to be reconciled with the deployed customer and payment source and verified against the hosted schema. Reminder settings default to disabled. Enabling them in production requires the compatible notification worker that rechecks delivery eligibility.

## Local verification

A fresh native Supabase stack on loopback restored Auth, PostgREST, PostgreSQL, and Mailpit. It used the migrations in this checkout plus the booking-payment obligations migration already present on the deployed branch. The initial local stack contained tables from an earlier sandbox run without their matching history, so the verification used a separate stack with independent test credentials.

The screenshots come from authenticated routes with disposable, fictional local accounts and records. The shared workspace loading and error boundaries were captured using a development-only fixture. An unavailable appointment was verified on the real protected route. Empty states apply to collections, draft or unconfigured businesses; a detail page without an authorized record uses the unavailable state.

## Screenshots

| Surface | 1440 px | 768 px | 390 px |
| --- | --- | --- | --- |
| Overview | [1440](../../.local/favored-workflow-review/overview-1440.png) | [768](../../.local/favored-workflow-review/overview-768.png) | [390](../../.local/favored-workflow-review/overview-390.png) |
| Calendar | [1440](../../.local/favored-workflow-review/calendar-1440.png) | [768](../../.local/favored-workflow-review/calendar-768.png) | [390](../../.local/favored-workflow-review/calendar-390.png) |
| Empty calendar | [1440](../../.local/favored-workflow-review/calendar-empty-1440.png) | [768](../../.local/favored-workflow-review/calendar-empty-768.png) | [390](../../.local/favored-workflow-review/calendar-empty-390.png) |
| Booking requests | [1440](../../.local/favored-workflow-review/requests-1440.png) | [768](../../.local/favored-workflow-review/requests-768.png) | [390](../../.local/favored-workflow-review/requests-390.png) |
| Empty requests | [1440](../../.local/favored-workflow-review/requests-empty-1440.png) | [768](../../.local/favored-workflow-review/requests-empty-768.png) | [390](../../.local/favored-workflow-review/requests-empty-390.png) |
| Online appointment | [1440](../../.local/favored-workflow-review/appointment-1440.png) | [768](../../.local/favored-workflow-review/appointment-768.png) | [390](../../.local/favored-workflow-review/appointment-390.png) |
| Appointment evidence | [1440](../../.local/favored-workflow-review/appointment-evidence-1440.png) | [768](../../.local/favored-workflow-review/appointment-evidence-768.png) | [390](../../.local/favored-workflow-review/appointment-evidence-390.png) |
| Create manual appointment | [1440](../../.local/favored-workflow-review/manual-create-1440.png) | [768](../../.local/favored-workflow-review/manual-create-768.png) | [390](../../.local/favored-workflow-review/manual-create-390.png) |
| Manual appointment details | [1440](../../.local/favored-workflow-review/manual-detail-1440.png) | [768](../../.local/favored-workflow-review/manual-detail-768.png) | [390](../../.local/favored-workflow-review/manual-detail-390.png) |
| Service menu and creation | [1440](../../.local/favored-workflow-review/service-menu-1440.png) | [768](../../.local/favored-workflow-review/service-menu-768.png) | [390](../../.local/favored-workflow-review/service-menu-390.png) |
| Empty service menu | [1440](../../.local/favored-workflow-review/services-empty-1440.png) | [768](../../.local/favored-workflow-review/services-empty-768.png) | [390](../../.local/favored-workflow-review/services-empty-390.png) |
| Weekly availability | [1440](../../.local/favored-workflow-review/availability-1440.png) | [768](../../.local/favored-workflow-review/availability-768.png) | [390](../../.local/favored-workflow-review/availability-390.png) |
| Empty availability | [1440](../../.local/favored-workflow-review/availability-empty-1440.png) | [768](../../.local/favored-workflow-review/availability-empty-768.png) | [390](../../.local/favored-workflow-review/availability-empty-390.png) |
| Cancellation policy | [1440](../../.local/favored-workflow-review/cancellation-1440.png) | [768](../../.local/favored-workflow-review/cancellation-768.png) | [390](../../.local/favored-workflow-review/cancellation-390.png) |
| Preparation and reminders | [1440](../../.local/favored-workflow-review/preparation-1440.png) | [768](../../.local/favored-workflow-review/preparation-768.png) | [390](../../.local/favored-workflow-review/preparation-390.png) |
| Earnings | [1440](../../.local/favored-workflow-review/earnings-1440.png) | [768](../../.local/favored-workflow-review/earnings-768.png) | [390](../../.local/favored-workflow-review/earnings-390.png) |
| Clients | [1440](../../.local/favored-workflow-review/clients-1440.png) | [768](../../.local/favored-workflow-review/clients-768.png) | [390](../../.local/favored-workflow-review/clients-390.png) |
| Empty clients | [1440](../../.local/favored-workflow-review/clients-empty-1440.png) | [768](../../.local/favored-workflow-review/clients-empty-768.png) | [390](../../.local/favored-workflow-review/clients-empty-390.png) |
| Client record | [1440](../../.local/favored-workflow-review/client-record-1440.png) | [768](../../.local/favored-workflow-review/client-record-768.png) | [390](../../.local/favored-workflow-review/client-record-390.png) |
| Guided onboarding | [1440](../../.local/favored-workflow-review/onboarding-1440.png) | [768](../../.local/favored-workflow-review/onboarding-768.png) | [390](../../.local/favored-workflow-review/onboarding-390.png) |
| Start onboarding | [1440](../../.local/favored-workflow-review/setup-empty-1440.png) | [768](../../.local/favored-workflow-review/setup-empty-768.png) | [390](../../.local/favored-workflow-review/setup-empty-390.png) |
| Booking page management | [1440](../../.local/favored-workflow-review/booking-page-1440.png) | [768](../../.local/favored-workflow-review/booking-page-768.png) | [390](../../.local/favored-workflow-review/booking-page-390.png) |
| Booking page preview | [1440](../../.local/favored-workflow-review/booking-preview-1440.png) | [768](../../.local/favored-workflow-review/booking-preview-768.png) | [390](../../.local/favored-workflow-review/booking-preview-390.png) |
| Profile settings | [1440](../../.local/favored-workflow-review/profile-settings-1440.png) | [768](../../.local/favored-workflow-review/profile-settings-768.png) | [390](../../.local/favored-workflow-review/profile-settings-390.png) |
| Payment settings | [1440](../../.local/favored-workflow-review/payment-settings-1440.png) | [768](../../.local/favored-workflow-review/payment-settings-768.png) | [390](../../.local/favored-workflow-review/payment-settings-390.png) |
| Trust and safety | [1440](../../.local/favored-workflow-review/trust-1440.png) | [768](../../.local/favored-workflow-review/trust-768.png) | [390](../../.local/favored-workflow-review/trust-390.png) |
| Invitations | [1440](../../.local/favored-workflow-review/invitations-1440.png) | [768](../../.local/favored-workflow-review/invitations-768.png) | [390](../../.local/favored-workflow-review/invitations-390.png) |
| Group bookings | [1440](../../.local/favored-workflow-review/groups-1440.png) | [768](../../.local/favored-workflow-review/groups-768.png) | [390](../../.local/favored-workflow-review/groups-390.png) |
| Help and support | [1440](../../.local/favored-workflow-review/help-1440.png) | [768](../../.local/favored-workflow-review/help-768.png) | [390](../../.local/favored-workflow-review/help-390.png) |
| Notifications | [1440](../../.local/favored-workflow-review/notifications-1440.png) | [768](../../.local/favored-workflow-review/notifications-768.png) | [390](../../.local/favored-workflow-review/notifications-390.png) |
| Workspace shortcuts | [1440](../../.local/favored-workflow-review/shortcuts-1440.png) | [768](../../.local/favored-workflow-review/shortcuts-768.png) | [390](../../.local/favored-workflow-review/shortcuts-390.png) |
| Sign in | [1440](../../.local/favored-workflow-review/sign-in-1440.png) | [768](../../.local/favored-workflow-review/sign-in-768.png) | [390](../../.local/favored-workflow-review/sign-in-390.png) |
| Stylist sign in | [1440](../../.local/favored-workflow-review/stylist-sign-in-1440.png) | [768](../../.local/favored-workflow-review/stylist-sign-in-768.png) | [390](../../.local/favored-workflow-review/stylist-sign-in-390.png) |
| Create an account | [1440](../../.local/favored-workflow-review/sign-up-1440.png) | [768](../../.local/favored-workflow-review/sign-up-768.png) | [390](../../.local/favored-workflow-review/sign-up-390.png) |
| Create a stylist account | [1440](../../.local/favored-workflow-review/stylist-sign-up-1440.png) | [768](../../.local/favored-workflow-review/stylist-sign-up-768.png) | [390](../../.local/favored-workflow-review/stylist-sign-up-390.png) |
| Shared loading | [1440](../../.local/favored-workflow-review/workspace-loading-1440.png) | [768](../../.local/favored-workflow-review/workspace-loading-768.png) | [390](../../.local/favored-workflow-review/workspace-loading-390.png) |
| Shared error | [1440](../../.local/favored-workflow-review/workspace-error-1440.png) | [768](../../.local/favored-workflow-review/workspace-error-768.png) | [390](../../.local/favored-workflow-review/workspace-error-390.png) |
| Unavailable appointment | [1440](../../.local/favored-workflow-review/appointment-unavailable-1440.png) | [768](../../.local/favored-workflow-review/appointment-unavailable-768.png) | [390](../../.local/favored-workflow-review/appointment-unavailable-390.png) |

### Sandbox financial states

| Surface | 1440 px | 768 px | 390 px |
| --- | --- | --- | --- |
| Earnings with a recorded payout | [1440](../../.local/favored-workflow-review/earnings-sandbox-1440.png) | [768](../../.local/favored-workflow-review/earnings-sandbox-768.png) | [390](../../.local/favored-workflow-review/earnings-sandbox-390.png) |
| Connected payment settings | [1440](../../.local/favored-workflow-review/payment-settings-sandbox-1440.png) | [768](../../.local/favored-workflow-review/payment-settings-sandbox-768.png) | [390](../../.local/favored-workflow-review/payment-settings-sandbox-390.png) |

The financial captures use the local sandbox database, a fictional seller and payout, and mocked Stripe reads.

## Regression results

- Next.js production build and TypeScript passed. ESLint passed.
- 48 unit tests and 74 database test cases passed on the local stack.
- 13 browser tests passed with sandbox collection disabled. The remaining checkout-entry test passed separately with sandbox collection enabled and Stripe responses mocked. The browser suite covers email confirmation and sign-in, setup, service editing, recurring and exception availability, private invites, requests and quotes, rescheduling and cancellation, group bookings, client records, manual scheduling, external payment recording, and sandbox payment presentation.
- Verified the 1440, 768 and 390 px captures in the matrices above, with signed-in local accounts for the professional paths. The shared loading and error boundary captures use the same components mounted by `/pro`. Payment UI tests did not submit a real Stripe transaction.

## Remaining legacy presentation

- The local professional tools and Auth pages no longer mount the legacy wrapper or load `src/app/pro/workspace.css`. Existing booking and form components retain their business behavior and render Favored markup in the workspace.
- In this checkout, the public and internal route group still uses `.legacy-ui` and its scoped compatibility rules in `src/app/globals.css`. Shared form and booking markup supports that downstream customer and operations presentation.
- Production still runs its previous professional navigation, calendar, request queue, appointment drawer, profile and payment surfaces pending the compatibility release above. The pre-existing production public site remains on its deployed Favored customer implementation.
