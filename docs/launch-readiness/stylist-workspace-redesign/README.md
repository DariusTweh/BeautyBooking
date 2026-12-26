# Nyalune stylist workspace redesign

Implementation branch `dev/stylist-workspace-redesign`, based on `7aa0d1a`. The application changes are in `7e23ef2` and `a65cc58`. The original worktree and beta deployment remain separate from this work. [Route audit and prioritized backlog](audit-and-backlog.md) · [Protected Vercel Preview](https://beauty-booking-staging-bjeave19f-nyoni-desgin-agency.vercel.app/pro)

## What stylists can do

A new stylist can create a private draft, resume saved setup, add a textured-hair service from an editable template, set hours and exceptions, inspect example slots, configure booking terms, and preview the profile before publishing. A published stylist can copy a public booking link or issue a private invitation under the existing visibility rules.

An existing stylist can review today's appointments and outstanding quotes, search booking-linked clients, open any booking in a keyboard-accessible drawer, and use the same server-validated quote, reschedule, cancellation, completion, and payment workflows. Calendar has a month overview, desktop week and day grids, a selected-day agenda, and status and service filters. Earnings uses the recorded Stripe sandbox ledger and differentiates held, pending, released, in-transit, and provider-paid funds. The Stripe account panel and payout eligibility checks remain in place.

The directory currently identifies clients with their booking-linked references. The Calendar and Overview invite or share an existing booking page. See the backlog for the supported path to owner-entered booking, client names and contacts, private notes, portfolio, structured service options, and independent direct-link publication.

## Compatibility and files

- `src/app/pro/` holds the workspace shell, destination pages, responsive styles, and intercepted appointment route. The existing `/pro/calendar/[id]` address still opens the same detail. The new `/pro/appointments/[id]` address allows a drawer on in-app navigation without intercepting the static availability URL.
- `src/components/workspace/` holds the common controls, navigation, status and appointment rows, share action, and native dialog. `src/components/stylist-checklist.tsx` and `src/components/booking-detail.tsx` integrate them with existing setup and detail flows.
- `src/lib/stylist-bookings.ts` reads existing owner-authorized records. `src/lib/workspace-calendar.ts` formats the schedule, and `src/lib/stripe-sandbox/earnings.ts` reads the existing ledger. `src/app/booking-actions.ts` refreshes the new views after the existing mutations.
- `src/components/profile-preview.tsx` shares public profile and menu presentation with the owner preview. `src/app/p/[slug]/page.tsx` retains public lookup and its existing reporting controls.
- `tests/e2e/{booking,foundation,stylist-setup}.spec.ts` exercise the navigation changes, drawer focus, date modes, ownership, and preserved booking and setup flows.

There are no new dependencies, migrations, payment rules, or changes to Stripe configuration. The existing flat $2.99 individual customer booking fee and group workflows use the original server boundaries. [Payment lifecycle baseline](../../BOOKING_PAYMENT_LIFECYCLE.md)

## Screenshots

Local Chrome captures at 1440 and 390 pixels show the same private draft fixture before and after. The new screens use only authorized fixture records. The service fixture has no appointments or transactions, so the Overview, Clients, and Earnings captures show their real empty states.

| Screen | Before | After |
| --- | --- | --- |
| Overview | [Desktop](screenshots/before-overview-desktop.png) · [Mobile](screenshots/before-overview-mobile.png) | [Desktop](screenshots/after-overview-desktop.png) · [Mobile](screenshots/after-overview-mobile.png) |
| Calendar | [Desktop](screenshots/before-calendar-desktop.png) · [Mobile](screenshots/before-calendar-mobile.png) | [Desktop](screenshots/after-calendar-desktop.png) · [Mobile](screenshots/after-calendar-mobile.png) |
| Services | [Desktop](screenshots/before-services-desktop.png) · [Mobile](screenshots/before-services-mobile.png) | [Desktop](screenshots/after-services-desktop.png) · [Mobile](screenshots/after-services-mobile.png) |
| Settings | [Desktop](screenshots/before-settings-desktop.png) · [Mobile](screenshots/before-settings-mobile.png) | [Desktop](screenshots/after-settings-desktop.png) · [Mobile](screenshots/after-settings-mobile.png) |
| Requests | Calendar section | [Desktop](screenshots/after-requests-desktop.png) · [Mobile](screenshots/after-requests-mobile.png) |
| Clients | Appointment detail only | [Desktop](screenshots/after-clients-desktop.png) · [Mobile](screenshots/after-clients-mobile.png) |
| My Booking Page | Profile setting and public link | [Desktop](screenshots/after-booking-page-desktop.png) · [Mobile](screenshots/after-booking-page-mobile.png) |
| Earnings | Existing sandbox ledger | [Desktop](screenshots/after-earnings-desktop.png) · [Mobile](screenshots/after-earnings-mobile.png) |

A separate populated sandbox quote fixture shows [the desktop calendar](screenshots/after-calendar-booked-desktop.png), [the mobile agenda](screenshots/after-calendar-booked-mobile.png), and the appointment detail on [desktop](screenshots/after-appointment-desktop.png) and [mobile](screenshots/after-appointment-mobile.png).

## Verification

| Check | Result |
| --- | --- |
| Lint, TypeScript, optimized Next.js build | Passed. |
| Unit tests | 47 passed. |
| Local PostgreSQL | 69 assertions passed across the booking, payments, trust, and group suites. The hardening script passed the available checks. The native stack omits Storage, so the private-bucket policy check was skipped. |
| Local Chrome regression suite | 13 passed with one provider test gated behind the dedicated sandbox account. The browser journey covers customer request, owner quote, confirmation, alternate-time acceptance, cancellation, messaging, and the new drawer focus and navigation. Guided setup saves service choices and availability, and resumes under the same account. |
| Accessibility and layout | Eight primary screens passed automated WCAG A/AA axe checks and viewport-width assertions at 360, 390, 768, and 1440 pixels. The booking regression also checked the drawer's Escape behavior and restored focus. |
| Protected staging Preview | Ready. Confirmed the signed-out redirect and authenticated routes for Overview, Calendar, Availability, Requests, Clients, Services, My Booking Page, Settings, and Earnings. Two independent QA drafts showed their own businesses and services. The first draft returned 404 on its public profile URL. |
| Stripe-hosted test Checkout | Partial. Two fresh booking fixtures in a separate local Supabase stack opened a $52.99 deposit Checkout and resumed the same Session after interruption. Both headless and headed Chromium remained on Stripe after submitting the payment form. Stripe reported both Sessions as open and unpaid. The isolated ledger received zero charges and zero webhook events. Balance collection, email delivery, and a fresh provider payout therefore remain unverified for this branch. |

The local database suites cover duplicate-event safety, expired holds, cancellation refunds, transfer eligibility, and payout failures using deterministic provider fixtures. The callback and end-to-end delivery results in the earlier lifecycle report are historical evidence. [Earlier two-account sandbox verification](../../BOOKING_PAYMENT_LIFECYCLE.md)

## Implementation and test files

- `src/app/booking-actions.ts`
- `src/app/p/[slug]/page.tsx`
- `src/app/pro/@appointment/(.)appointments/[id]/page.tsx`
- `src/app/pro/@appointment/[...rest]/page.tsx`
- `src/app/pro/@appointment/default.tsx`
- `src/app/pro/@appointment/page.tsx`
- `src/app/pro/appointments/[id]/page.tsx`
- `src/app/pro/booking-page/page.tsx`
- `src/app/pro/calendar/page.tsx`
- `src/app/pro/clients/page.tsx`
- `src/app/pro/earnings/page.tsx`
- `src/app/pro/help/page.tsx`
- `src/app/pro/layout.tsx`
- `src/app/pro/more/page.tsx`
- `src/app/pro/notifications/page.tsx`
- `src/app/pro/page.tsx`
- `src/app/pro/requests/page.tsx`
- `src/app/pro/settings/page.tsx`
- `src/app/pro/workspace.css`
- `src/components/booking-detail.tsx`
- `src/components/profile-preview.tsx`
- `src/components/stylist-checklist.tsx`
- `src/components/workspace/booking-list.tsx`
- `src/components/workspace/drawer.tsx`
- `src/components/workspace/icon.tsx`
- `src/components/workspace/navigation.tsx`
- `src/components/workspace/share-link.tsx`
- `src/components/workspace/ui.tsx`
- `src/lib/booking-format.ts`
- `src/lib/stripe-sandbox/earnings.ts`
- `src/lib/stylist-bookings.ts`
- `src/lib/workspace-calendar.ts`
- `tests/e2e/booking.spec.ts`
- `tests/e2e/foundation.spec.ts`
- `tests/e2e/stylist-setup.spec.ts`
