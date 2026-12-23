# Pass E1 implementation report

Pass E1 adds single-business group scheduling. An organizer can request an event from a professional’s booking page, name guests, select services, enter intake notes, and specify a requested start and optional ready-by time. The stylist can offer an event-level quote with a sequence, custom labor and materials prices, durations, buffers, prep instructions, and terms. The organizer accepts the complete agreement.

## Scheduling and changes

- **One staffed appointment at a time.** The system treats the business as a single scheduling resource. Guest appointments run sequentially, with a buffer after each guest. The full event block, including the last buffer, must fit the business’s opening hours. The last service must finish by the organizer’s ready-by time. The selected business time zone is used to resolve missing and repeated local times.
- **Shared capacity.** Group requests do not reserve time. A stylist’s quote creates a time-limited hold. Existing individual and group reservations use the same business-row lock and reciprocal overlap checks. Group and individual reservation constraints also protect their respective tables. The confirmed block stays in place while an alternate is offered. Accepting the current offer swaps the original and replacement atomically.
- **Versioned agreements.** Every offered quote and its per-guest lines are immutable. Revising the roster, services or time invalidates the open offer without changing the accepted agreement. The stylist can decline a first request or reject changes while the current agreement stays in effect. Expired offers cannot be accepted.
- **Cancellations.** A guest or organizer can request changes before the event starts. A guest cancellation removes the guest from the requested roster and releases only the superseded offer. The booking’s agreed capacity and price change when the organizer accepts a revised quote. The organizer or stylist can cancel the whole event before it starts and release reservations. The stylist can mark the event complete after service ends.
- **Dashboards.** The organizer and stylist can see the roster, quote totals, appointment sequence, history, and status. Professionals can find their events in the calendar and group queue. Guests access their own service, schedule, quote line and intake only.

## Privacy and business rules

- Organizers can invite named guests with a revocable, single-recipient link tied to a confirmed email. The database stores a token hash and an expiration. A redeemed business invitation still controls access to invite-only businesses. Joining a group does not grant access to the business’s other bookings or any other guest’s data.
- The organizer’s intake notes are visible to the organizer and stylist. A guest’s separately submitted private intake is available only to that guest and the stylist. The group RPCs return role-specific projections. Group tables are private and use RLS. Quote, item and action history cannot be rewritten.
- Each quote includes **one proposed $12.99 group protection line** at the event level. That is the blueprint’s starting assumption for review. The UI makes clear that this scheduling pass collects no payment and activates no protection. The six-guest fixture totals **$900.00 service + $12.99 proposed protection = $912.99**.
- E1 requests are direct bookings and carry $0 acquisition commission. The earlier pilot rule remains **15% of labor only, capped at $40, final balance first** for eligible first marketplace appointments. A completed group can establish a prior relationship for the organizer and participating linked guests, so they are not later treated as newly acquired clients by the existing individual payment worker. Cancelled guest places are excluded.
- No subscriptions, discovery activation, Stripe requests, new charges, or split-payment operations were added. Pass A–D payment and trust flows remain separate.

## E2 data model handoff

The immutable quote ID and guest item IDs provide stable keys for future payer allocations. Each item records labor and materials in integer cents, along with the booked time and guest. The protection line is on the quote header and can be assigned once to the organizer. E2 can add allocations keyed to the accepted quote version, with the organizer as the payer for unclaimed guest amounts if approved. Reconcile allocation totals to the immutable quote total. Preserve prior allocations when an amendment is approved and record explicit adjustments. Electing a guest payer must never expose another payer’s payment details.

A future acquisition assessment belongs to the event and qualifying organizer relationship, with an event-level uniqueness guard. Guest allocations cannot create separate acquisition assessments. Stripe confirmation, partial payment, timeouts, payment-related cancellations, and final-balance release belong to E2 review.

## Verification

- 30 unit tests, 49 PostgreSQL checks, and 10 Chrome Playwright browser tests. The final browser suite ran with trace recording disabled because local disk space was tight. The database coverage includes group-versus-individual overlaps in both directions, two concurrent sessions sharing a business lock, buffer boundaries, a six-guest quote, DST, expired alternates, agreement immutability, guest access and revoked invitations.
- The browser exercise covered the organizer’s request, stylist quote, organizer acceptance, guest link redemption, guest price privacy, and private intake visibility at mobile width. Pass A–D browser regressions ran in the same suite.
- The E1 migration was applied to the existing data and independently against a separate local Pass D stack. Targeted E1 database tests also ran on that stack. Lint, TypeScript, production build, Supabase warning-level advisor checks and npm audit passed.

## Decisions for review

Approve or revise the proposed $12.99 event fee, roster limit of 12, one-stylist capacity, and cancellation cutoff at the event start. Decide how to handle guest substitutions or late changes after the event has begun, which organizers may cover guest shortfalls, and deposit and refund treatment if only some guests pay. No work began on E2. [Review handoff](NEXT_STEPS.md)
