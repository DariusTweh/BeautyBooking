import { continueSandboxStripeSetup } from "@/app/stripe-sandbox-actions";

export function ContinueStripeSetup({ kind }: { kind: "seller" | "merchant" }) {
  return <form action={continueSandboxStripeSetup.bind(null, kind)}>
    <button type="submit" className="fv-action fv-action--secondary">Continue Stripe setup</button>
  </form>;
}
