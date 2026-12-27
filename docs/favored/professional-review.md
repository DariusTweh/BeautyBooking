# Favored professional workspace visual review

## Source and routing audit

- The purchased package is `~/Downloads/Aveeya-UI-Kit`. Its original design file is `01 Figma/Beauty & Wellness Clinic UI Kit - Aveeya.fig`. Its Next.js source is `02 Code/aveeya-nextjs`, with tokens in `src/app/globals.css`, original components in `src/components`, photo references in `src/lib/photos.ts`, and a Satoshi Fontshare stylesheet reference in `src/app/layout.tsx`. The kit lists 14 pages across desktop, tablet and mobile. Its source routes include the booking wizard and clinic marketing pages. There is no authenticated operations dashboard.
- The adapted customer frontend is in the sibling `favored-customer-redesign` worktree on `dev/favored-customer-redesign` at `0218bad`. Its `src/components/aveeya` contains the adapted Navbar, PageHero, Container, Button, Service Categories, Booking Wizard and form controls. Favored colors and wordmark styling live in `src/app/customer-tokens.css`. Its local screenshot archive includes both the original kit and the adapted frontend.
- The active checkout for this work is `beauty-booking-platform`, branch `main` at `f8cde8c`, with pre-existing overnight work in the working tree. The branch with Aveeya customer pages is a separate worktree. No Next.js development server was listening at the start of the audit. The review ran this checkout on loopback port 3246 with Next.js 16.5.3.
- Previously, the root layout unconditionally mounted the public chrome for `/pro`. It loaded the legacy Instrument Serif and DM Sans styles. The nested professional layout wrapped the old navigation and content, and `workspace.css` restyled their existing structure. The current app uses route groups for public chrome and an authenticated layout for the professional shell. Existing links, build routing and proxy paths remain addressable.
- The new overview begins with a split editorial banner and two booking actions. The agenda and earnings take the first row, and requests and upcoming appointments take the second. The mobile menu is a separate touch overlay. Compare the [rejected overnight desktop dashboard](../overnight/dashboard-after-desktop.png) with the review captures below.

## Screenshot index

All new screenshots show synthetic fixtures. Original and customer references are earlier browser captures from the sibling worktree.

| State | Desktop 1440 px | Tablet 768 px | Mobile 390 px |
| --- | --- | --- | --- |
| Populated | [Desktop](../../.local/favored-workspace-review/populated-desktop-1440.png) | [Tablet](../../.local/favored-workspace-review/populated-tablet-768.png) | [Mobile](../../.local/favored-workspace-review/populated-mobile-390.png) |
| Empty and draft | [Desktop](../../.local/favored-workspace-review/empty-desktop-1440.png) | [Tablet](../../.local/favored-workspace-review/empty-tablet-768.png) | [Mobile](../../.local/favored-workspace-review/empty-mobile-390.png) |
| Mobile navigation | | | [Open menu](../../.local/favored-workspace-review/mobile-menu-390.png) |

| Reference | Desktop 1440 px | Mobile 390 px |
| --- | --- | --- |
| Original Aveeya home | [Desktop](../../../favored-customer-redesign/.local/aveeya-migration/home-1440-aveeya.png) | [Mobile](../../../favored-customer-redesign/.local/aveeya-migration/home-390-aveeya.png) |
| Original Aveeya booking | [Desktop](../../../favored-customer-redesign/.local/aveeya-migration/step-1-1440-aveeya.png) | [Mobile](../../../favored-customer-redesign/.local/aveeya-migration/step-1-390-aveeya.png) |
| Approved Favored customer home | [Desktop](../../../favored-customer-redesign/.local/asset-review/production/homepage-1440.png) | [Mobile](../../../favored-customer-redesign/.local/asset-review/production/homepage-390.png) |
| Approved Favored professional marketing | [Desktop](../../../favored-customer-redesign/.local/asset-review/production/for-professionals-1440.png) | [Mobile](../../../favored-customer-redesign/.local/asset-review/production/for-professionals-390.png) |

See the [component mapping](professional-design-system.md#component-mapping) for source paths and adaptations.

## Verification

The production build, lint, all 48 unit tests, and the visual Playwright run passed. Playwright checked the three widths, axe accessibility, clipboard feedback, keyboard dismissal and focus return, public chrome, and signed-out access to professional routes. The local Supabase service was offline, so the authenticated database-backed flows were outside this review run. The production build route table excludes the temporary fixture.
