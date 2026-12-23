"use client";

import { openSandboxCheckout } from "@/app/stripe-sandbox-actions";
import { ActionForm, Submit } from "./forms";

export function SandboxCheckoutForm({ booking, quote, balance, total }: { booking: string; quote: string; balance: boolean; total: string }) {
  return <ActionForm action={openSandboxCheckout.bind(null, booking, quote, balance ? "balance" : "deposit")}>
    {(_, pending) => <>
      <label className="check-label">
        <input type="checkbox" name="sandbox-consent" required />
        I accept this {total} sandbox installment and the test refund terms.
      </label>
      <Submit pending={pending}>{balance ? "Open sandbox balance checkout" : "Open sandbox deposit checkout"}</Submit>
    </>}
  </ActionForm>;
}
