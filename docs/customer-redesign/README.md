# Favored customer frontend

The local branch `dev/favored-customer-redesign` starts at `96eccdb`, the last deployed booking-flow change. The original `main` checkout contained unrelated uncommitted work. GitHub reports the connected repository as public, so this branch containing adaptations of licensed source is a local deliverable.

## Sources and approval

- Aveeya’s supplied `.fig` and Next.js source came from `~/Downloads/Aveeya-UI-Kit`. I read the packaged code, route tree, README, typography and color tokens, responsive utilities, and motion wrappers. A separate local checkout ran the template at 3226 and the previous Favored app ran at 3225. The template homepage and booking screen and the previous customer homepage, profile, and booking screen loaded at 390 and 1440 px without horizontal overflow.
- The template is a Next.js 15 static export with Tailwind, Motion, Lucide, and direct Pexels image URLs. Favored uses Next.js 16.5.3 App Router server routes, CSS, cookie-authenticated Supabase clients, Postgres RPCs, and Stripe handlers. I translated the selected layout utilities into scoped CSS and omitted the template’s static-export config, fake data, and motion dependencies.
- The package identifies UI8 as the license source. UI8’s current published terms allow modification and integration into a finished commercial site and restrict source redistribution. The packaged README points to Satoshi’s Fontshare license and Pexels’ license. Favored retained its existing DM Sans UI font and Instrument Serif headings after comparing them with the template’s layout. Manrope and Satoshi would add a second UI font without solving a spacing or readability issue in the current screens. The template photography and external font CDN were omitted. [UI8 terms](https://ui8.net/terms) · [Fontshare Satoshi](https://www.fontshare.com/fonts/satoshi) · [Pexels license](https://www.pexels.com/license/)
- The supplied Favored wordmark is displayed using the original image and its proportions. The standalone approved **f** icon is rendered from the supplied artwork at favicon size. The site uses the existing illustrative braids editorial, with a caption identifying it as inspiration. [Existing editorial image provenance](../PASS_A_REPORT.md)

## Route and component mapping

| Aveeya source | Favored route | Implementation |
| --- | --- | --- |
| `layout/Navbar.tsx`, `layout/Footer.tsx`, `ui/Section.tsx`, `ui/PageHero.tsx` | Customer layout and section headers | Adapted navigation hierarchy, desktop section spacing, stacked mobile navigation, and editorial page heading. Supplied logo and app icon. Centralized aubergine, ivory, mauve, text, border, focus and feedback tokens. |
| `home/Hero.tsx`, section layouts | `/` | Reused the editorial heading-and-copy composition and image band. Replaced clinic content with exact-name search, service categories, customer steps, booking terms, and a professional onboarding link. |
| `doctors/page.tsx`, `cards/DoctorCard.tsx` | `/find` | Adapted the provider card hierarchy. Server results use the existing exact-name RPC. Optional service and location filters narrow those authorized results, and listed prices come from the public service menu. |
| `doctors/[slug]/page.tsx`, `cards/TreatmentCard.tsx` | `/p/[slug]` | Adapted the professional profile and service-card presentation. Each service opens its own booking path. The mobile profile has a persistent booking action. The original public location and trust rules apply. |
| `booking/BookingWizard.tsx` | `/book/[slug]`, `/book/private/[slug]` | Adapted the progress track, date cells, summary rows, responsive summary and primary action placement. The stylist stays selected. Existing URL and sign-in continuation carry the service, extras, date and time. The server checks available slots and creates a request. |
| Clinic confirmation and payment demo | `/bookings/[id]`, account, checkout return | Omitted the mock confirmation. Customer detail uses the existing shared state-specific booking and Stripe components in Favored’s layout. Account separates open/upcoming and past appointments and keeps balance-due visits near the top. |
| No equivalent authenticated backend in kit | `/sign-in`, `/sign-up`, `/invite/[token]`, `/account`, `/support/[id]`, `/groups/*` | Shared styling and account presentation. Existing session claims, continuation, invite permissions, customer/stylist RLS, provider callbacks and group flow remain the authority. |

The Figma source, original template package, sample clinic data, and remote photos are outside the application. The files in `src/components/customer/` contain the adapted layout and booking pieces. The reusable implementation also includes the existing `BookingEntry`, `RequestForm`, `BookingDetail`, `SandboxBookingPanel`, and `ProfilePreview`.

## Deferred capabilities

- Marketplace-wide search by service, location or specialty needs an opt-in directory projection and a launch gate that applies server-side. Exact-name reads deliberately exclude private and draft profiles. A search that enumerates all published slugs would change that privacy contract. The homepage therefore sends customers to real lookup and preserves direct stylist links.
- Public professional headshots, portfolios, and searchable next availability need approved media and corresponding authorized data. The stylesheet and cards work with the present data. Public trust, reviews and address visibility still come from existing records.
- Inspiration photos can be sent in the existing participant-only conversation after request creation. The current upload boundary needs an authorized booking ID. The quote remains the place to review service terms and agree to a deposit.
- Footer help links lead to account and appointment support. Formal privacy and platform terms URLs and an approved public support contact were not supplied.
- No database migrations or payment changes are part of this redesign.

## Staging

1. Use a private repository or an approved private deployment workflow for the integrated template source. Keep the original UI kit and Figma archive out of deployment uploads.
2. Build with the existing staging Supabase and Stripe sandbox settings. Deploy to the protected staging environment and use dedicated fixture identities.
3. Verify signed-out discovery, service-specific links, selections after sign-in, the appointment request in the stylist workspace, quote acceptance, both Stripe return states, completion and balance payment. Check sandbox webhooks, mail delivery and the seller ledger with the existing [lifecycle runbook](../STAGING_BOOKING_LIFECYCLE_QA.md).

## Screenshots

The images use the public demo profile and the app’s sandbox configuration.

| Screen | Desktop | Mobile |
| --- | --- | --- |
| Homepage | [1440 px](screenshots/home-1440.png) | [390 px](screenshots/home-390.png) |
| Discovery | [1440 px](screenshots/discovery-1440.png) | [390 px](screenshots/discovery-390.png) |
| Stylist profile | [1440 px](screenshots/profile-1440.png) | [390 px](screenshots/profile-390.png) |
| Add-ons and date | [1440 px](screenshots/booking-date-1440.png) | [390 px](screenshots/booking-date-390.png) |
| Time and appointment summary | [1440 px](screenshots/booking-time-1440.png) | [390 px](screenshots/booking-time-390.png) |
| Sign-in | [1440 px](screenshots/sign-in-1440.png) | [390 px](screenshots/sign-in-390.png) |

## Verification

- The production build, lint, and typecheck passed. The local app restarted successfully after a machine shutdown, and its homepage and licensed-asset integration rendered with the approved icon.
- The unit suite passed 47 tests. The local database suites passed 69 assertions. The native Supabase stack lacks Storage, so the private bucket check was skipped.
- The browser suite passed 15 tests, including the cross-account booking request, extras and time carried through sign-in, quote and reschedule, private invite, group flow, and the local sandbox payment-state fixture. The opt-in Stripe-hosted Checkout test remained gated. A fresh provider deposit, balance payment, settlement, and external email delivery are still unverified for this redesign.
- Six customer screens passed automated WCAG A/AA and horizontal-width checks at 360, 390, 430, 768, and 1440 px. The browser also exercised date controls, the expandable appointment summary, and Escape on the mobile navigation.
