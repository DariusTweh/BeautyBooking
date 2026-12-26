# Favored customer migration

The customer website uses the purchased Aveeya Next.js layouts and Satoshi fonts in the existing Favored repository. The migration covers the homepage, service categories and service details, professional directory and profiles, public and invite-only booking, appointment status and account, sign-in and registration, onboarding entry, and customer help and booking policies.

## Search and booking

- The directory lists published businesses that opted in and have an active service. Existing exact-name lookup still works for published public profiles. Draft, suspended, and invite-only profiles stay outside search. Demo profiles stay outside browsing and remain available through the existing exact-name lookup.
- The profile or booking link fixes the professional. Step 2 presents add-ons configured for the selected service. Existing add-ons are optional quote requests. The booking window uses the listed service duration and scheduling buffer. The professional sets the final price and duration when offering the quote.
- Service, add-ons, selected day, and time survive sign-in and local email confirmation. The customer sends a request. The appointment page shows the actual quote, applicable deposit and fees, confirmation, and remaining balance.
- Published service menus use pricing and duration from Supabase. General category photos are illustrative. A profile without a provider photo uses a placeholder.

## Visual comparisons

Open `.local/aveeya-migration/index.html` in this worktree to compare the original and integrated pages at 1440px and 390px. The purchased source has no customer account or sign-in page, so those rows show the Favored implementation only. Screenshots use local QA data and include no production fixtures.

## Release dependency

Apply `20261226194000_opt_in_directory.sql` through the destination Supabase project's migration path before releasing the site. The connected Vercel project, `beauty-booking-staging`, is the sandbox environment. This repository's connected GitHub remote is public. Deliver the licensed adaptation through a private source deployment to the approved production project.
