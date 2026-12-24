"use client";

import { openSandboxCheckout, openSandboxRecoveryCheckout } from "@/app/stripe-sandbox-actions";
import { ActionForm, Submit } from "./forms";

export function SandboxCheckoutForm({ booking, quote, balance, total, recovery = false }: { booking: string; quote: string; balance: boolean; total: string; recovery?: boolean }) {
  const action = recovery ? openSandboxRecoveryCheckout.bind(null, booking, quote) : openSandboxCheckout.bind(null, booking, quote, balance ? "balance" : "deposit");
  return <ActionForm action={action}>
    {(_, pending) => <>
      <label className="check-label">
        <input type="checkbox" name="sandbox-consent" required />
        {balance ? `I accept this ${total} sandbox balance and the test refund terms.`
          : recovery ? `I accept this ${total} sandbox recovery deposit and the test refund terms.`
          : `I accept this quote and ${total} sandbox deposit, including the test refund terms.`}
      </label>
      <Submit pending={pending}>{recovery ? "Recover sandbox deposit checkout" : balance ? "Open sandbox balance checkout" : "Accept quote and pay deposit"}</Submit>
    </>}
  </ActionForm>;
}
