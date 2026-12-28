"use client";

import { useId, useState } from "react";
import { money } from "@/lib/format";
import { rewardMethods, rewardQuote, type RewardMethod } from "@/lib/reward-pricing";

export function RewardCheckoutPreview({ service, deposit }: { service: number; deposit: number }) {
  const name = useId();
  const [method, setMethod] = useState<RewardMethod | "">("");
  const quote = method ? rewardQuote(service, deposit, method) : null;
  return <fieldset className="rounded-md border border-line p-4">
    <legend className="px-2 font-medium">Welcome reward preview</legend>
    <p className="mb-3 text-sm">Price preview only. Stripe Checkout uses the standard amount.</p>
    <div className="flex flex-col gap-2">
      <label className="flex items-center gap-2"><input type="radio" name={name} checked={!method} onChange={() => setMethod("")} />Standard price</label>
      {(Object.keys(rewardMethods) as RewardMethod[]).map(key => <label key={key} className="flex items-center gap-2">
        <input type="radio" name={name} checked={method === key} onChange={() => setMethod(key)} />Use $5 reward · {rewardMethods[key].title}
      </label>)}
    </div>
    {quote && <dl className="mt-4 grid grid-cols-[1fr_auto] gap-2 text-sm" aria-live="polite">
      <dt>Service deposit</dt><dd>{money(quote.deposit)}</dd>
      <dt>Favored booking fee</dt><dd>{quote.fee ? money(quote.fee) : "Waived"}</dd>
      <dt>Favored funds</dt><dd>{money(quote.supplement)}</dd>
      <dt>Customer savings</dt><dd>{money(quote.savings)}</dd>
      <dt>Customer total in preview</dt><dd>{money(quote.customer)}</dd>
      <dt>Remaining service balance</dt><dd>{money(quote.remaining)}</dd>
    </dl>}
  </fieldset>;
}
