# Stripe commercial dependencies

The implementation preserves merchant-owned direct charges in the existing sandbox architecture. Obtain written confirmation with the actual Nyoni contracting entity before commercial activation.

| Dependency | Required confirmation |
| --- | --- |
| Marketplace authorization | Favored’s business model, entity, jurisdictions and beauty-service scope. |
| Merchant setup | Controller settings, direct-charge capabilities, full dashboard, applicable fee and loss collectors, processing expenses. |
| Risk | Managed Risk applicability, chargeback handling, reserves, payouts, negative balances and associated responsibilities. |
| Refunds | Merchant funding, fee reversal, pending or failed refunds, original payer routing, webhook reconciliation and escalation. No Favored treasury advance. |
| Late fees | Separate authorization, disclosure, dispute workflow and permissible collection. Automatic collection remains disabled. |
| Rewards | A Stripe-supported settlement method preserving the provider’s principal. See [reward settlement](../launch-readiness/15_REWARD_SETTLEMENT.md). |
| Capabilities | Verification, connected account references, signed webhook scopes and reconciliation checks. |
| Entity transition | Separate onboarding and disclosure for a future LLC, with existing payment, refund and liability context preserved. |

[Stripe direct charges](https://docs.stripe.com/connect/direct-charges)
