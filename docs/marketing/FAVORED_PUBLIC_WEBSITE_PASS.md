# Favored public website positioning, trust and conversion

## Baseline

The public production homepage led with “Your style. Book your way.” Its main action was customer discovery. The professional page explained account setup, but subscription costs, direct-client commission, practical booking safeguards, and the reasons to switch were hard to find.

This pass uses the existing Favored customer redesign worktree and its Aveeya components, starting at `cdcc899`. The live photo release used the earlier production baseline `e8f4a74`. This work is local.

## Routes and changes

| Route | Previous emphasis | Updated emphasis and actions |
| --- | --- | --- |
| `/` | Discovery and a generic booking description | A two-audience hero, separate customer and stylist benefits, practical trust details, professional economics, pricing preview, and eight decision FAQs. |
| `/for-professionals` | Setup instructions | Recruitment landing page with $0 mandatory subscription, 0% direct and repeat commission, real workspace captures, a subscription calculator, switching guidance, ten FAQs, and existing stylist account creation. |
| `/pricing` | Fee details mainly in quote, checkout and policy content | New public pricing page with separate customer and professional pricing and a $200 example. |
| `/trust-and-protection` | Trust details scattered through policies and help | New public page organized around documented prices, deposits, agreements, records and booking-specific support. |
| `/help`, `/booking-policies`, `/services` | Existing discovery and help pages | Clearer steps for request-based booking, links between related pages, and an explicit description of variable category availability. |
| Shared header and footer | Booking, search and separate account paths | Explore, How it works, For professionals and Pricing are first-level destinations. The footer and mobile menu surface trust and the footer links to booking help. Separate customer and stylist sign-in entry points remain available. |

The work reuses `CustomerPage`, `Section`, `PageHero`, `Button`, `FaqItem`, the existing service categories, and the approved Favored photography. The workspace images were captured from the existing Services, Calendar and My Booking Page screens of a disposable local test stylist, and contain only example data. No new analytics service or tagging was added. The project has no existing acquisition-event client integration.

## Claims inventory

| Claim | Evidence and public wording |
| --- | --- |
| $0 mandatory monthly subscription, $2.99 individual booking fee, 0% commission on direct and repeat clients | Approved launch pricing brief. The local payment model and checkout fixtures use a 299-cent individual booking fee. Public pricing explains customer fees and applicable processing costs separately. |
| Quotes, deposits, cancellation terms and appointment records | Existing request, quote, checkout and appointment-detail screens. The public copy tells customers to review the quote, pay any required deposit, and check the appointment for confirmation. |
| Workspace and shareable link | Existing services, availability, requests, calendar and booking-page routes. Setup requires an account, and sharing depends on the booking page's publication and access settings. |
| Earnings and payouts | Existing sandbox ledger and connected-account status. Release and payout timing depends on eligibility, payment configuration and holds. The preview uses test payments. |
| Help with changes and disputes | Existing appointment actions, support cases, booking policies and Help pages. The copy directs customers and stylists to those routes and avoids promises of a particular resolution. |
| Subscription savings | Current monthly cost multiplied by 12, compared with $0 mandatory annual subscription. Processing, booking fees and optional future services are outside the comparison. |
| Marketplace discovery and coverage | Category cards route to the existing category pages. Availability depends on listed professionals, and empty categories display the existing empty state. The supplied launch scope prioritizes professional-owned customer acquisition. |

Pricing and trust copy describe the approved launch model and supported workflows. The $200 example totals $52.99 due initially, a $150 remaining service balance, and $202.99 paid by the customer. The source calculation in the public example is independent of checkout.

## Screenshots

| Page | Desktop 1440 px | Mobile 390 px |
| --- | --- | --- |
| Homepage | [Full page](screenshots/homepage-1440.jpg) · [Hero](screenshots/homepage-hero-1440.jpg) | [Full page](screenshots/homepage-390.jpg) · [Hero](screenshots/homepage-hero-390.jpg) |
| For Professionals | [Full page](screenshots/for-professionals-1440.jpg) · [Hero](screenshots/for-professionals-hero-1440.jpg) | [Full page](screenshots/for-professionals-390.jpg) · [Hero](screenshots/for-professionals-hero-390.jpg) |
| Pricing | [Full page](screenshots/pricing-1440.jpg) | [Full page](screenshots/pricing-390.jpg) |
| Trust and Protection | [Full page](screenshots/trust-and-protection-1440.jpg) | [Full page](screenshots/trust-and-protection-390.jpg) |

## Validation

- Optimized Next.js build, ESLint and TypeScript passed.
- All 49 existing unit tests passed.
- Eight existing Chromium regressions passed. They covered customer and stylist sign-in, exact search and booking entry at desktop and mobile widths, request-to-quote cancellation and rescheduling, sandbox checkout entry, accessible public pages, private routes, and email-confirmed account onboarding.
- Checked the updated pages at 320, 375, 390, 768, 1024 and 1440 pixels. The hero actions stayed in the tested first viewport, page widths fit, category links and mobile navigation worked, and the four principal pages passed automated mobile WCAG A/AA checks.
- Calculator states covered blank, negative, invalid text, excess precision, zero, decimal, and positive values. $29.95 per month produced $359.40 in potential annual subscription savings.
- Verified the $52.99 initial payment and $202.99 total on the pricing example, existing sign-in and stylist sign-up routes, social metadata, and preview noindex tags. No payment provider transaction was initiated as part of the marketing checks.

## Deferred claims and decisions

- Marketplace-acquired commission is a future model, up to 15% capped at $40. It is excluded from active pricing copy.
- Assisted migration is exploratory. There is no verified automatic import or dedicated migration contact flow. The page shows how to set up and share a booking link using current features.
- Confirm live payment eligibility, provider processing rates, payout terms and refund-policy language before enabling live collection. The preview uses sandbox payments.
- The earlier hosted photo-pass smoke test encountered the existing sign-in rate limiter during repeated checks. This pass verifies account entry locally and makes no authentication or rate-limit changes.
- Policy-aware reminders, automated dispute evidence, loyalty, financing and guaranteed protections remain outside the public claims.
