"use client";

import { LegalConsent } from "@/components/legal-consent";
import { openSandboxCheckout, openSandboxRecoveryCheckout } from "@/app/stripe-sandbox-actions";
import { ActionForm } from "./forms";
import { Button } from "./aveeya/Button";

export function SandboxCheckoutForm({ booking, quote, balance, total, recovery = false, invoiceRevision, methods }: { booking: string; quote: string; balance: boolean; total: string; recovery?: boolean; invoiceRevision?: string; methods?: string[] }) {
  const action = recovery ? openSandboxRecoveryCheckout.bind(null, booking, quote) : openSandboxCheckout.bind(null, booking, quote, balance ? "balance" : "deposit");
  return <ActionForm action={action}>
    {(_, pending) => <>
      {methods?.map(method => <input key={method} type="hidden" name="balance-method" value={method} />)}
      {invoiceRevision && <input type="hidden" name="invoice-revision" value={invoiceRevision} />}
      <LegalConsent scope="individual-payment" />
      <label className="check-label">
        <input className="size-[18px] shrink-0 accent-[var(--gray-950)]" type="checkbox" name="sandbox-consent" required />
        {balance ? `I accept this ${total} sandbox balance and the test refund terms.`
          : recovery ? `I accept the test refund terms and the ${total} total due, including the booking fee.`
          : `I accept this quote, the test refund terms, and the ${total} total due, including the booking fee.`}
      </label>
      <Button submit fullWidth disabled={pending}>{pending ? "Opening Stripe…" : recovery ? "Recover sandbox deposit checkout" : balance ? "Open sandbox balance checkout" : "Accept quote and pay deposit"}</Button>
    </>}
  </ActionForm>;
}
