# Staging booking lifecycle QA

Run this only against the isolated staging app and Stripe sandbox. Use a dedicated
stylist and customer whose email addresses you control. Use the app to set up an
invite-only QA stylist, link its sandbox connected account, and add a short
appointment with a $200 service price and availability today. Pick the next
bookable start with enough time to finish the deposit before the hold closes.
Wait for that real start time before marking it in progress. This fixture uses
ordinary time and authorization checks and requires no changes to existing bookings.

For staging rollout, apply the lifecycle notification migration. On the staging
webhook function set `STRIPE_SANDBOX_WORKER_ORIGIN` to the protected staging app
origin and configure a dedicated
`STRIPE_SANDBOX_WORKER_WAKE_SECRET` in both the staging app and the Edge function.
The recovery workflow keeps its existing credential. If Deployment Protection requires a bypass, provision the staging-only
automation bypass as `STRIPE_SANDBOX_WORKER_PROTECTION_BYPASS` in the Edge
function environment. The app route still independently requires its worker
credential. Keep the scheduled workflows as recovery. Do not publish to production.

1. As customer, request the near-term slot. Verify outbox submission to Resend
   for the booking without an Actions run. As stylist, offer a $200 quote and
   verify its submission the same way.
2. As customer, pay $52.99 once using sandbox Checkout. On return, check for the
   verification status and absence of a second deposit button while verification
   is pending. Watch the page refresh into confirmation without a manual reload
   or workflow run. Check both accounts and both payment/confirmation email records.
3. At the booked start, go to the stylist's calendar and click **Mark in
   progress**. When finished, click **Mark completed**. Verify the completion
   email and the balance due on both accounts.
4. As customer, use **Pay remaining balance** for $150 in sandbox Checkout.
   Confirm automatic verification ends at **Fully paid**. Verify the accepted
   charge, its linked ledger rows, and the payment email.
5. Check the stylist ledger for captured and held funds, pending release, and
   available or payout-reserved funds as the sandbox balance transactions settle.
   Track the charge-linked payout allocation when eligible.
6. Resend the original signed Stripe events and verify one inbox identity and
   one accepted charge per installment. In an isolated test configuration,
   temporarily make the worker wake unavailable and verify Stripe retries the
   stored event after recovery. Check outbox retries and provider idempotency
   without generating another payment.

Record the Stripe delivery status and body, booking and charge IDs, Resend
submission timestamps, and transfer and payout state. A local test or scheduled
recovery run is insufficient evidence for the normal hosted path.
