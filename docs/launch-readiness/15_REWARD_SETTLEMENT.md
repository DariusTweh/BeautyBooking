# Welcome reward settlement

The customer can earn one $5 welcome reward after five qualifying appointments under the existing eligibility rules. Favored treasury funds the promotion. Sandbox accounting now records versioned internal earmarks of $1 per qualifying completion up to $5, with adjustments when a visit stops qualifying. The earmark and the earned obligation can refer to the same customer and must never be added together as separate spending commitments.

## Exact application example

| Entry | Cents | Treatment |
| --- | ---: | --- |
| Service quote | 15,000 | Original merchant owns the service charge. |
| Deposit principal | 5,000 | Amount the merchant receives before agreed processing fees. |
| Favored application fee | 299 | Charged once on the deposit. |
| Customer direct Checkout | 4,799 | $45 of service principal and the $2.99 application fee. |
| Favored-funded supplement | 500 | Required separate settlement to the same merchant, from settled Favored funds. |
| Remaining service balance | 10,000 | Original merchant collects the balance with zero additional Favored fee. |

The proposed supplement gives the merchant $50 of deposit principal before fees. Stripe's fee on the $47.99 direct charge is measured from the merchant-scoped balance transaction. Any supplement fee or difference from the original processing costs requires written treatment and actual reconciliation. Gross application fee revenue stays $2.99 and reward expense is $5.

## Stripe capabilities and outstanding decisions

- A Stripe Checkout discount reduces the charge. The direct charge credits the merchant after the positive application fee and processing costs. A negative application fee cannot make up the $5. [Direct charges](https://docs.stripe.com/connect/direct-charges?platform=web&ui=stripe-hosted) · [Checkout discounts](https://docs.stripe.com/payments/checkout/discounts?ui=full-page)
- Stripe documents balance funding for paying connected accounts and transfers funded from an available platform balance. The candidate is a $5 platform-funded transfer to the original merchant after accepted customer capture, with a separately reserved $5 of settled funds. It requires confirmation that the platform profile, region and recipient capability support this use case while keeping the existing full Dashboard and Stripe fee and loss responsibilities. Eligibility, transfer and payout timing, restrictions, fees and commercial terms remain unverified for Favored. A merchant-owned charge should not be treated as the platform's transfer funding source. [Adding funds to the platform balance](https://docs.stripe.com/connect/top-ups) · [Transfers API](https://docs.stripe.com/api/transfers/create) · [Accounts v2 responsibilities](https://docs.stripe.com/connect/accounts-v2/connected-account-configuration)
- Full and partial customer refunds remain tied to the original payer and charge. The card refund cannot exceed the customer's captured amount. Fee reversal remains on the separate approved refund path. Any supplement reversal requires its own approved policy, provider capability and funds check. Stripe can reject a transfer reversal when the connected account lacks sufficient balance. A dispute must preserve the original merchant and records for the capture and supplement. [Direct-charge refunds](https://docs.stripe.com/connect/direct-charges?platform=web&ui=stripe-hosted) · [Transfer reversals](https://docs.stripe.com/api/transfer_reversals)

The read-only Stripe sandbox check on the previously verified merchant found active card and payout capabilities with the full Dashboard and Stripe as fee and loss collector. The merchant had no applied Recipient configuration and returned no transfer capability. Confirmation from Stripe is required before changing that configuration or attempting supplement settlement.

## Accounting and acceptance gates

The sandbox summary reads application fee records and reconciles them against matching Stripe platform balance transactions. It exposes unmatched and pending gross fees, observed settled fee net after recorded fee reversals, internal earmarks, and reward obligations. These are sandbox ledger figures. Determining spendable cash requires a current verified platform balance, adjustments for payouts, approved allocations, and other obligations. A fee balance transaction being available at one point does not establish current treasury liquidity.

Before Checkout application can ship even in sandbox, confirm the mechanism with Stripe and authorize the commercial and refund terms. Require atomic reservation of the reward and treasury funds, separate customer charge and supplement references, idempotent provider confirmation, and controlled compensation or staff review when settlement fails. Verify abandoned Checkout, insufficient funds, simultaneous redemption, duplicate and late events, full and partial refund, appointment reversal, disputes and transfer failure. No provider operation has verified the $5 supplement for this account configuration. Reward redemption remains disabled.

## Funding comparison for the same $50 deposit

| Method | Customer pays | Application fee | Favored cash supplement | Merchant deposit principal | Remaining balance |
| --- | ---: | ---: | ---: | ---: | ---: |
| Keep the booking fee | $47.99 | $2.99 | $5.00 | $50.00 | $100.00 |
| Waive the booking fee | $47.99 | $0.00 | $2.01 | $50.00 | $100.00 |

The waiver reduces pre-funded cash by $2.99 and forgoes $2.99 of fee revenue. Both methods cost Favored $5 relative to an undiscounted booking before any transfer or processing changes. Stripe sees the same customer card amount under either method. Confirm that per-payment fee omission actually collects $0 with Favored’s pricing configuration. Obtain approval for the recipient capability, transfer funding source and commercial terms while retaining Stripe-managed fees and losses. Any provider assessment attributable to Favored’s supplement belongs to Favored. [Direct charges](https://docs.stripe.com/connect/direct-charges?platform=web&ui=stripe-hosted) · [Transfer creation](https://docs.stripe.com/api/transfers/create)

The local fixture ledger uses synthetic settled funds. It serializes reservation attempts, records both model amounts, rejects duplicate bookings and insufficient funds, and holds captured or disputed rewards for reconciliation. A verified full unwind can restore the same entitlement if the five qualifying visits remain valid. A partial refund stays in review. `FAVORED_REWARD_CHECKOUT_PREVIEW=false` is the default. A local preview can change the displayed amount only. The payment action rejects reward submissions and the Stripe worker lacks access to the fixture commands.
